/* =========================================================================
   SPRINGFIELD CHAOS - game.js
   Multiplayer online (relay MQTT su broker pubblici, senza server nostri) di corse
   e inseguimento cittadino a scorrimento verticale.

   Indice:
     1. Costanti e utilità
     2. Audio (Web Audio API, tutto sintetizzato)
     3. Disegno (auto, oggetti, scenari) in stile cartoon
     4. Stato globale
     5. Rete (MQTT)
     6. Interfaccia (menu, lobby, chat rapida, risultati)
     7. Mondo di gioco (generazione deterministica dalla seed)
     8. Gameplay (fisica, collisioni, oggetti, polizia)
     9. Rendering
    10. Input (tastiera, touch, trascinamento)
    11. Avvio
   ========================================================================= */
'use strict';

/* =========================================================================
   1. COSTANTI E UTILITÀ
   ========================================================================= */
const W = 480, H = 800;                 // dimensioni logiche del canvas
const ROAD_L = 70, ROAD_R = 410;        // bordi della strada
const LANES = 4;
const LANE_W = (ROAD_R - ROAD_L) / LANES;
const REF = 600;                        // y di schermo corrispondente alla distanza "D"
const ROW = 130;                        // altezza di una riga di generazione
const INK = '#111';
const PEER_PREFIX = 'springfield-chaos-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // niente 0/O/1/I
const MAX_PLAYERS = 8;

const FONT = '"Comic Sans MS","Chalkboard SE","Comic Neue","Marker Felt",cursive,sans-serif';

/* Frasi della chat rapida (testo completo + etichetta breve per i pulsanti) */
const PHRASES = [
  { full: "D'oh! Chi ha messo quel palo?!",         short: "D'oh! Quel palo?!" },
  { full: "Ciambelle gratis all'arrivo!",            short: "Ciambelle gratis!" },
  { full: "Mangiati la mia polvere radioattiva!",    short: "Polvere radioattiva" },
  { full: "Freno io o freni tu?",                    short: "Freno io o freni tu?" },
  { full: "Saluta la centrale nucleare!",            short: "Centrale nucleare" },
  { full: "Sto arrivando, tenete caldo il divano!",  short: "Tenete caldo il divano" }
];

/* Le 4 auto giocabili (dimensioni in px logici, orientate verso l'alto) */
const CARS = {
  pink:   { name: 'Berlina rosa ammaccata',  w: 44, h: 82, color: '#ff5fa8' },
  wagon:  { name: 'Station wagon gialla',    w: 44, h: 94, color: '#ffd21f' },
  police: { name: 'Auto della polizia locale', w: 46, h: 84, color: '#2a64ff' },
  van:    { name: 'Furgone delle consegne',  w: 50, h: 98, color: '#ffffff' }
};
const CAR_KEYS = Object.keys(CARS);

const ITEMS = {
  barrel: { name: 'Barile Radioattivo' },
  donut:  { name: 'Ciambella Gigante' },
  smoke:  { name: 'Fumo Nero' }
};
const ITEM_KEYS = Object.keys(ITEMS);

const laneX = l => ROAD_L + LANE_W * (l + 0.5);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const $ = id => document.getElementById(id);

/* Generatore pseudo-casuale con seed (identico su tutti i client) */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}
/* Rettangoli centrati: collisione AABB */
function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return Math.abs(ax - bx) * 2 < aw + bw && Math.abs(ay - by) * 2 < ah + bh;
}
/* Pulisce stringhe provenienti dalla rete */
function cleanNick(s) {
  return String(s || '').replace(/[^\p{L}\p{N} _\-.!]/gu, '').trim().slice(0, 12) || 'Anonimo';
}
function safeStore(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { /* storage non disponibile */ }
  return null;
}
const isTouchDevice = (('ontouchstart' in window) || navigator.maxTouchPoints > 0) &&
                      window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

/* =========================================================================
   2. AUDIO - Web Audio API, nessun file esterno
   ========================================================================= */
const Sound = (() => {
  let ctx = null, master = null, muted = false;
  let sirenOsc = null, sirenGain = null;

  function init() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
  }
  function tone(o) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.f0, t0);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t0 + o.dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.2, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + o.dur + 0.05);
  }
  function noise(o) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const len = Math.max(1, Math.floor(ctx.sampleRate * o.dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = o.ftype || 'lowpass';
    f.frequency.setValueAtTime(o.f0 || 1000, t0);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t0 + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.vol || 0.3, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t0);
  }
  return {
    init,
    setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.5; if (m) this.siren(0); },
    isMuted: () => muted,
    /* "D'oh!": grugnito vocale sintetizzato (sostituisce il clacson).
       Sorgente a dente di sega con tono che cambia (voce) filtrata da due
       formanti che simulano la vocale "o", più un colpetto di rumore iniziale
       per la consonante "d". Ogni pressione sceglie una variante diversa
       (mai la stessa due volte di fila) con piccole variazioni casuali di
       tono e durata. Restituisce la scritta da mostrare nel fumetto. */
    honk(vol = 0.18) {
      if (!ctx || muted) return "D'OH!";
      // Una singola "voce": p0->p1 = tono (Hz), F1/F2 = formanti (Hz) di inizio e fine
      const voice = (delay, o) => {
        const t0 = ctx.currentTime + delay, dur = o.dur, v = vol * (o.gain || 1);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.exponentialRampToValueAtTime(v * 2.2, t0 + 0.04);
        env.gain.setValueAtTime(v * 2.2, t0 + dur * 0.4);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        env.connect(master);
        for (const detune of [0, 7]) {                                // due voci scordate = timbro "ruvido"
          const osc = ctx.createOscillator(); osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(o.p0 + detune, t0);
          osc.frequency.exponentialRampToValueAtTime(o.p1 + detune, t0 + dur);
          for (const [fa, fb, q, g0] of [[o.f1a, o.f1b, 5, 2.4], [o.f2a, o.f2b, 6, 1.6]]) {
            const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q;
            bp.frequency.setValueAtTime(fa, t0); bp.frequency.exponentialRampToValueAtTime(fb, t0 + dur);
            const g = ctx.createGain(); g.gain.value = g0 * 0.5;
            osc.connect(bp); bp.connect(g); g.connect(env);
          }
          osc.start(t0); osc.stop(t0 + dur + 0.05);
        }
        if (o.d) noise({ dur: 0.05, vol: vol * 1.4, f0: 900, f1: 300, delay });   // la "d" iniziale
      };
      const J = () => 0.92 + Math.random() * 0.16;                     // variazione casuale +-8%
      const variants = [
        { text: "D'OH!",   play: () => voice(0, { p0: 155 * J(), p1: 82 * J(), dur: 0.55 * J(), f1a: 560, f1b: 420, f2a: 980, f2b: 780, d: 1 }) },
        { text: "DOH!",    play: () => voice(0, { p0: 205 * J(), p1: 120 * J(), dur: 0.30 * J(), f1a: 650, f1b: 520, f2a: 1100, f2b: 900, d: 1 }) },
        { text: "DOOOOH!", play: () => voice(0, { p0: 135 * J(), p1: 58 * J(), dur: 0.95 * J(), f1a: 500, f1b: 330, f2a: 900, f2b: 650, d: 1 }) },
        { text: "OH!",     play: () => voice(0, { p0: 105 * J(), p1: 190 * J(), dur: 0.34 * J(), f1a: 480, f1b: 620, f2a: 820, f2b: 1000, d: 0, gain: 0.9 }) },
        { text: "D'OH! D'OH!", play: () => {                            // doppio d'oh, il secondo più grave
            voice(0, { p0: 175 * J(), p1: 105 * J(), dur: 0.28, f1a: 600, f1b: 480, f2a: 1000, f2b: 850, d: 1 });
            voice(0.34, { p0: 150 * J(), p1: 70 * J(), dur: 0.5, f1a: 540, f1b: 380, f2a: 950, f2b: 700, d: 1 }); } },
        { text: "NOOO... D'OH!", play: () => voice(0, { p0: 125 * J(), p1: 95 * J(), dur: 0.75 * J(), f1a: 420, f1b: 560, f2a: 1500, f2b: 800, d: 0, gain: 0.8 }) }  // lamento "noo", tono quasi fermo
      ];
      let i; do { i = Math.floor(Math.random() * variants.length); } while (i === this._lastHonk && variants.length > 1);
      this._lastHonk = i;
      variants[i].play();
      return variants[i].text;
    },
    /* Fumetto: "pop" comico */
    pop() {
      tone({ type: 'sine', f0: 280, f1: 1000, dur: 0.12, vol: 0.25 });
      tone({ type: 'triangle', f0: 600, f1: 300, dur: 0.1, vol: 0.12, delay: 0.1 });
    },
    /* Esplosione comica: rumore + caduta di tono + "boing" */
    boom() {
      noise({ dur: 0.7, vol: 0.55, f0: 2400, f1: 80 });
      tone({ type: 'sawtooth', f0: 150, f1: 28, dur: 0.6, vol: 0.35 });
      tone({ type: 'sine', f0: 200, f1: 700, dur: 0.25, vol: 0.18, delay: 0.5 });
    },
    thud() { noise({ dur: 0.18, vol: 0.4, f0: 600, f1: 90 }); tone({ type: 'square', f0: 120, f1: 60, dur: 0.15, vol: 0.2 }); },
    /* Morso di ciambella: due croc */
    bite() {
      noise({ dur: 0.06, vol: 0.35, ftype: 'bandpass', f0: 2200 });
      tone({ type: 'triangle', f0: 520, f1: 220, dur: 0.08, vol: 0.2 });
      noise({ dur: 0.07, vol: 0.3, ftype: 'bandpass', f0: 1700, delay: 0.09 });
    },
    ding() { tone({ type: 'sine', f0: 880, dur: 0.14, vol: 0.2 }); tone({ type: 'sine', f0: 1320, dur: 0.22, vol: 0.2, delay: 0.1 }); },
    whoosh() { noise({ dur: 0.35, vol: 0.3, f0: 400, f1: 3000, ftype: 'bandpass' }); },
    squeal() { tone({ type: 'sawtooth', f0: 1400, f1: 900, dur: 0.3, vol: 0.08 }); },
    beep(f = 520, vol = 0.2) { tone({ type: 'square', f0: f, dur: 0.16, vol }); },
    /* Sirena della polizia: oscillatore + LFO, volume regolato di continuo */
    siren(level) {
      if (!ctx) return;
      if (level > 0.01 && !sirenOsc && !muted) {
        sirenOsc = ctx.createOscillator(); sirenOsc.type = 'sawtooth'; sirenOsc.frequency.value = 800;
        const lfo = ctx.createOscillator(), lg = ctx.createGain();
        lfo.frequency.value = 1.7; lg.gain.value = 260; lfo.connect(lg); lg.connect(sirenOsc.frequency);
        sirenGain = ctx.createGain(); sirenGain.gain.value = 0;
        sirenOsc.connect(sirenGain); sirenGain.connect(master);
        sirenOsc.start(); lfo.start();
        sirenOsc._lfo = lfo;
      }
      if (sirenGain) sirenGain.gain.setTargetAtTime(Math.min(0.09, level * 0.09), ctx.currentTime, 0.08);
      if (level <= 0.01 && sirenOsc && sirenGain.gain.value < 0.003) {
        try { sirenOsc.stop(); sirenOsc._lfo.stop(); } catch (e) { /* già fermo */ }
        sirenOsc = null; sirenGain = null;
      }
    }
  };
})();

/* =========================================================================
   3. DISEGNO - tutto procedurale, linee nere marcate e colori saturi
   ========================================================================= */
function rr(c, x, y, w, h, r) { // rettangolo arrotondato (compatibile ovunque)
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}
function ink(c, lw = 3.5) { c.strokeStyle = INK; c.lineWidth = lw; c.lineJoin = 'round'; c.lineCap = 'round'; }

/* Disegna un'auto centrata in (0,0), muso verso l'alto. */
function drawCarShape(c, type, t, color) {
  const d = CARS[type] || { w: 54, h: 96, color: color || '#3a8bff' };
  const w = d.w, h = d.h;
  const body = color || d.color;
  ink(c);
  // Ruote
  c.fillStyle = '#222';
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    rr(c, sx < 0 ? -w / 2 - 3 : w / 2 - 3, sy * h * 0.27 - 9, 6, 18, 2); c.fill(); c.stroke();
  }
  // Carrozzeria
  c.fillStyle = body; rr(c, -w / 2, -h / 2, w, h, 14); c.fill(); c.stroke();

  if (type === 'pink') {
    c.fillStyle = '#ff94c6'; rr(c, -w / 2 + 6, -h * 0.05, w - 12, h * 0.32, 8); c.fill();     // tetto
    c.fillStyle = '#9fe7ff'; c.beginPath();                                                    // parabrezza
    c.moveTo(-w / 2 + 6, -h * 0.07); c.lineTo(w / 2 - 6, -h * 0.07); c.lineTo(w / 2 - 9, -h * 0.28); c.lineTo(-w / 2 + 9, -h * 0.28); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#9fe7ff'; rr(c, -w / 2 + 8, h * 0.28, w - 16, 9, 3); c.fill(); c.stroke();  // lunotto
    ink(c, 2); c.beginPath();                                                                   // ammaccature sul cofano
    c.moveTo(-12, -h * 0.4); c.lineTo(-4, -h * 0.33); c.lineTo(-10, -h * 0.3); c.lineTo(2, -h * 0.26);
    c.moveTo(8, -h * 0.42); c.lineTo(14, -h * 0.36); c.stroke();
    ink(c); c.fillStyle = '#ffec6e';
    c.beginPath(); c.arc(-w / 2 + 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();             // fari
    c.beginPath(); c.arc(w / 2 - 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(w / 2 - 8, -h / 2 + 9); c.lineTo(w / 2 - 4, -h / 2 + 17); c.stroke(); // faro penzolante
    c.save(); c.translate(0, h / 2 - 3); c.rotate(-0.08);                                       // paraurti storto
    c.fillStyle = '#bbb'; rr(c, -w / 2 - 2, -3, w + 4, 7, 3); c.fill(); c.stroke(); c.restore();
  } else if (type === 'wagon') {
    c.fillStyle = '#c07a2c';                                                                    // pannelli finto legno
    rr(c, -w / 2 + 2, -h * 0.1, 6, h * 0.5, 2); c.fill(); rr(c, w / 2 - 8, -h * 0.1, 6, h * 0.5, 2); c.fill();
    c.fillStyle = '#ffe566'; rr(c, -w / 2 + 8, -h * 0.12, w - 16, h * 0.5, 6); c.fill(); c.stroke();
    ink(c, 3); c.strokeStyle = '#7a4a12';                                                       // barre portapacchi
    for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(-w / 2 + 6, -h * 0.08 + i * 12); c.lineTo(w / 2 - 6, -h * 0.08 + i * 12); c.stroke(); }
    ink(c); c.fillStyle = '#9fe7ff'; c.beginPath();
    c.moveTo(-w / 2 + 6, -h * 0.16); c.lineTo(w / 2 - 6, -h * 0.16); c.lineTo(w / 2 - 9, -h * 0.34); c.lineTo(-w / 2 + 9, -h * 0.34); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#9fe7ff'; rr(c, -w / 2 + 8, h * 0.4, w - 16, 7, 3); c.fill(); c.stroke();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(-w / 2 + 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(w / 2 - 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
  } else if (type === 'police') {
    c.fillStyle = '#fff'; rr(c, -w / 2, -h * 0.12, w, h * 0.34, 3); c.fill(); c.stroke();      // portiere bianche
    c.fillStyle = '#9fe7ff'; c.beginPath();
    c.moveTo(-w / 2 + 6, -h * 0.14); c.lineTo(w / 2 - 6, -h * 0.14); c.lineTo(w / 2 - 9, -h * 0.32); c.lineTo(-w / 2 + 9, -h * 0.32); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#9fe7ff'; rr(c, -w / 2 + 8, h * 0.3, w - 16, 8, 3); c.fill(); c.stroke();
    const f = Math.floor(t * 8) % 2;                                                            // barra luminosa lampeggiante
    c.fillStyle = f ? '#ff2a2a' : '#7a0f0f'; rr(c, -w / 2 + 4, -h * 0.05, w / 2 - 4, 9, 3); c.fill(); c.stroke();
    c.fillStyle = f ? '#0a2a7a' : '#3da0ff'; rr(c, 0, -h * 0.05, w / 2 - 4, 9, 3); c.fill(); c.stroke();
    c.fillStyle = '#ffec6e'; c.beginPath(); c.arc(-w / 2 + 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(w / 2 - 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
  } else if (type === 'van') {
    c.fillStyle = '#ff8a00'; rr(c, -w / 2, -h * 0.02, w, 10, 2); c.fill(); c.stroke();           // striscia arancione
    c.fillStyle = '#e8e8f0'; rr(c, -w / 2 + 4, -h * 0.05 + 12, w - 8, h * 0.45, 5); c.fill(); c.stroke(); // vano di carico
    ink(c, 2); c.beginPath();
    for (let i = 1; i < 4; i++) { c.moveTo(-w / 2 + 4, -h * 0.05 + 12 + i * 10); c.lineTo(w / 2 - 4, -h * 0.05 + 12 + i * 10); }
    c.stroke(); ink(c);
    c.fillStyle = '#9fe7ff'; c.beginPath();
    c.moveTo(-w / 2 + 6, -h * 0.1); c.lineTo(w / 2 - 6, -h * 0.1); c.lineTo(w / 2 - 8, -h * 0.28); c.lineTo(-w / 2 + 8, -h * 0.28); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#ffec6e'; c.beginPath(); c.arc(-w / 2 + 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(w / 2 - 8, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
  } else {
    // Furgone ostacolo (colore variabile)
    c.fillStyle = 'rgba(255,255,255,.35)'; rr(c, -w / 2 + 5, -h * 0.05, w - 10, h * 0.5, 6); c.fill(); c.stroke();
    c.fillStyle = '#9fe7ff'; c.beginPath();
    c.moveTo(-w / 2 + 6, -h * 0.1); c.lineTo(w / 2 - 6, -h * 0.1); c.lineTo(w / 2 - 9, -h * 0.28); c.lineTo(-w / 2 + 9, -h * 0.28); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#ffec6e'; c.beginPath(); c.arc(-w / 2 + 9, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.arc(w / 2 - 9, -h / 2 + 5, 4.5, 0, 7); c.fill(); c.stroke();
  }
}

/* Ciambella glassata rosa (pickup) */
function drawDonut(c, r, rot, giant) {
  c.save(); c.rotate(rot || 0); ink(c, giant ? 4 : 2.8);
  if (giant) { c.fillStyle = '#d9903a'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill(); c.stroke(); }
  c.fillStyle = '#ff7fc0'; c.beginPath();
  const R = giant ? r * 0.86 : r;
  for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2, rad = R * (1 + 0.07 * Math.sin(a * 6)); c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rad, Math.sin(a) * rad); }
  c.closePath(); c.fill(); c.stroke();
  c.fillStyle = giant ? '#5d5d6b' : '#6b6b7b'; c.beginPath(); c.arc(0, 0, r * 0.3, 0, 7); c.fill(); c.stroke();
  const cols = ['#fff', '#ffd90f', '#3aa0ff', '#7dff4a'];
  for (let i = 0; i < (giant ? 14 : 7); i++) {
    const a = i * 2.4, rad = r * (0.5 + 0.2 * ((i * 37) % 3) / 3);
    c.save(); c.translate(Math.cos(a) * rad, Math.sin(a) * rad); c.rotate(a * 3);
    c.fillStyle = cols[i % 4]; c.fillRect(-r * 0.12, -r * 0.035, r * 0.24, r * 0.07); c.restore();
  }
  c.restore();
}

function drawCrate(c, t) { // cassa misteriosa con punto interrogativo
  c.save(); c.rotate(Math.sin(t * 3) * 0.12); ink(c, 3.5);
  c.fillStyle = '#ffd90f'; rr(c, -16, -16, 32, 32, 6); c.fill(); c.stroke();
  c.fillStyle = '#c59a00'; rr(c, -16, -16, 32, 7, 4); c.fill();
  ink(c, 3.5); c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 4;
  c.font = `bold 26px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.strokeText('?', 0, 3); c.fillText('?', 0, 3);
  c.restore();
}

function drawCone(c) {
  ink(c, 3); c.fillStyle = '#ff8a00'; rr(c, -12, -12, 24, 24, 4); c.fill(); c.stroke();
  c.fillStyle = '#ff5b1f'; c.beginPath(); c.arc(0, 0, 9, 0, 7); c.fill(); c.stroke();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(0, 0, 5, 0, 7); c.fill(); c.stroke();
}

function drawPothole(c, seed) {
  ink(c, 3.5); c.fillStyle = '#2a2a33'; c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2, rad = (i % 2 ? 15 : 22) * (0.8 + hash2(seed, i) * 0.4);
    c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rad * 1.1, Math.sin(a) * rad * 0.75);
  }
  c.closePath(); c.fill(); c.stroke();
  c.fillStyle = '#111'; c.beginPath(); c.ellipse(0, 0, 11, 7, 0, 0, 7); c.fill();
}

function drawPuddle(c, t, seed) { // scia verde radioattiva
  const p = 1 + Math.sin(t * 4 + seed) * 0.06;
  c.save(); c.scale(p, p);
  c.fillStyle = 'rgba(120,255,60,.35)'; c.beginPath(); c.arc(0, 0, 30, 0, 7); c.fill();
  ink(c, 3); c.fillStyle = '#6dff2d'; c.beginPath();
  for (let i = 0; i <= 14; i++) { const a = i / 14 * 6.283, r = 20 + 4 * Math.sin(a * 3 + seed); c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r * 0.9); }
  c.closePath(); c.fill(); c.stroke();
  c.fillStyle = '#d6ff9a';
  c.beginPath(); c.arc(-6, -4, 4, 0, 7); c.fill(); c.stroke();
  c.beginPath(); c.arc(7, 5, 3, 0, 7); c.fill(); c.stroke();
  c.restore();
}

function drawBarrelIcon(c, s) { // barile radioattivo visto dall'alto
  ink(c, 3); c.fillStyle = '#7bff2e'; c.beginPath(); c.arc(0, 0, s, 0, 7); c.fill(); c.stroke();
  c.fillStyle = INK;
  for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, s * 0.7, i * 2.094 - 0.5, i * 2.094 + 0.5); c.closePath(); c.fill(); }
  c.fillStyle = '#ffd90f'; c.beginPath(); c.arc(0, 0, s * 0.18, 0, 7); c.fill(); c.stroke();
}
function drawSmokeIcon(c, s) {
  ink(c, 3); c.fillStyle = '#444';
  for (const [x, y, r] of [[-s * .4, s * .15, s * .45], [s * .3, s * .1, s * .5], [0, -s * .3, s * .5]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke(); }
}
function drawItemIcon(c, kind, s) {
  if (kind === 'barrel') drawBarrelIcon(c, s * 0.8);
  else if (kind === 'donut') drawDonut(c, s * 0.85, 0.5, true);
  else if (kind === 'smoke') drawSmokeIcon(c, s * 0.8);
}

/* Scenario ai lati della strada */
function drawScenery(c, kind, t) {
  ink(c, 3);
  if (kind === 0) { // albero
    c.fillStyle = '#1f9d3a'; c.beginPath(); c.arc(0, 0, 24, 0, 7); c.fill(); c.stroke();
    c.fillStyle = '#35c653'; c.beginPath(); c.arc(-6, -6, 12, 0, 7); c.fill();
  } else if (kind === 1) { // casetta con tetto rosso
    c.fillStyle = '#ff4b3a'; rr(c, -28, -26, 56, 52, 4); c.fill(); c.stroke();
    c.fillStyle = '#c42a1b'; c.beginPath(); c.moveTo(-28, -26); c.lineTo(0, -4); c.lineTo(28, -26); c.closePath(); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(0, -4); c.lineTo(0, 26); c.stroke();
  } else if (kind === 2) { // negozio di ciambelle
    c.fillStyle = '#ffd90f'; rr(c, -28, -24, 56, 48, 4); c.fill(); c.stroke();
    c.save(); c.translate(0, 0); drawDonut(c, 16, 0.3, true); c.restore();
  } else if (kind === 3) { // centrale nucleare (torre di raffreddamento)
    c.fillStyle = '#b5b5c0'; c.beginPath(); c.arc(0, 0, 26, 0, 7); c.fill(); c.stroke();
    c.fillStyle = '#8b8b98'; c.beginPath(); c.arc(0, 0, 16, 0, 7); c.fill(); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.85)';
    for (let i = 0; i < 3; i++) { const o = (((t * 0.6 + i / 3) % 1) + 1) % 1; c.beginPath(); c.arc(Math.sin(o * 6) * 6, -o * 14, 7 + o * 8, 0, 7); c.fill(); }
  } else { // cespuglio
    c.fillStyle = '#2fb84a'; for (const [x, y] of [[-10, 4], [8, 6], [0, -8]]) { c.beginPath(); c.arc(x, y, 12, 0, 7); c.fill(); c.stroke(); }
  }
}

/* Fumetto con coda, testo a capo automatico (usato in gara) */
function wrapText(c, text, maxW) {
  const words = text.split(' '), lines = []; let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (c.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  lines.push(line); return lines;
}
function drawBubble(c, text, x, y, alpha) {
  c.save(); c.globalAlpha = alpha;
  c.font = `bold 13px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const lines = wrapText(c, text, 130), lh = 16;
  let bw = 0; for (const l of lines) bw = Math.max(bw, c.measureText(l).width);
  bw += 18; const bh = lines.length * lh + 12;
  let bx = clamp(x - bw / 2, 4, W - bw - 4), by = y - bh - 14;
  if (by < 4) by = 4;
  ink(c, 3); c.fillStyle = '#fff'; rr(c, bx, by, bw, bh, 12); c.fill(); c.stroke();
  const tx = clamp(x, bx + 14, bx + bw - 14);              // coda del fumetto
  c.beginPath(); c.moveTo(tx - 7, by + bh - 1); c.lineTo(x, by + bh + 12); c.lineTo(tx + 7, by + bh - 1); c.closePath();
  c.fillStyle = '#fff'; c.fill(); c.stroke();
  c.fillStyle = '#fff'; c.fillRect(tx - 6, by + bh - 4, 12, 5);
  c.fillStyle = INK; lines.forEach((l, i) => c.fillText(l, bx + bw / 2, by + 6 + lh / 2 + i * lh));
  c.restore();
}

/* Testo "fumetto" a tratto spesso */
function comicText(c, text, x, y, size, fill, alpha) {
  c.save(); c.globalAlpha = alpha == null ? 1 : alpha;
  c.font = `900 ${size}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineJoin = 'round'; c.strokeStyle = INK; c.lineWidth = size / 4; c.strokeText(text, x, y);
  c.fillStyle = fill || '#ffd90f'; c.fillText(text, x, y); c.restore();
}

/* Anteprima auto per menu e lobby */
function drawCarPreview(canvas, type) {
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.save(); c.translate(canvas.width / 2, canvas.height / 2);
  const d = CARS[type]; const s = Math.min(canvas.width / (d.w + 16), canvas.height / (d.h + 10));
  c.scale(s, s); drawCarShape(c, type, 0); c.restore();
}

/* =========================================================================
   4. STATO GLOBALE
   ========================================================================= */
const S = {
  screen: 'menu',
  nick: '', car: 'pink',
  myId: null, hostId: null, isHost: false, roomCode: '',
  players: new Map(),       // id -> giocatore
  race: null,               // stato della gara corrente
  lastChat: 0
};

function newPlayer(id, nick, car) {
  return {
    id, nick: cleanNick(nick), car: CARS[car] ? car : 'pink',
    x: W / 2, y: 560, tx: W / 2, ty: 560, vx: 0, vy: 0, rot: 0,
    hp: 3, alive: true, score: 0, scoreF: 0, turbo: 50, turboOn: false,
    item: null, inv: 0, spinT: 0, skidT: 0, slowT: 0, shake: 0,
    trailT: 0, dropAcc: 0, smokeT: 0, hopT: 0, bvx: 0, bvy: 0, bumpCd: 0, wobT: 0, offCd: 0, kicks: [], kickT: 0, exhaust: 0, bubble: null, hasState: false,
    pothole: null, aliveTime: 0
  };
}
const me = () => S.players.get(S.myId);

/* =========================================================================
   5. RETE - relay MQTT su broker pubblici (WebSocket sicuro, nessun server nostro)

   Perché non il collegamento diretto (WebRTC/PeerJS)? Perché tra reti diverse
   (dati mobili, Wi-Fi diversi, VPN) spesso viene bloccato. Qui invece ogni giocatore
   si collega in uscita a un broker pubblico (porta 443/8884, come un normale sito)
   e i messaggi passano da lì: funziona da qualsiasi rete.

   Argomenti (topic) di una stanza con codice XXXXX:
     springfield-chaos-v1/XXXXX/host  messaggio "trattenuto" con l'id dell'host.
                                      Lo cancella il broker se l'host sparisce.
     springfield-chaos-v1/XXXXX/bus   tutti i messaggi della stanza.
   Ogni messaggio ha: t = tipo, from = id mittente, (to = destinatario, opzionale).
   L'host è solo un ruolo: decide lobby, avvio gara e classifica.
   ========================================================================= */
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://mqtt.eclipseprojects.io:443/mqtt',
  'wss://test.mosquitto.org:8081'
];
const TOPIC_ROOT = 'springfield-chaos-v2/';
const HOST_TYPES = new Set(['welcome', 'reject', 'lobby', 'start', 'results', 'left', 'closed']); // solo dall'host
const RELAY_TYPES = new Set(['s', 'ev', 'take', 'chat', 'dead']);                         // da tutti i giocatori
const Net = { clients: [], hostTopic: '', busTopic: '', timer: null, goneTimer: null, hostSeen: 0, stateTimer: 0, hb: null, watch: null, seen: new Map(), offlineSince: 0 };

/* Solo per prove in locale: ?broker=ws://127.0.0.1:PORTA */
function brokerList() {
  try {
    const b = new URLSearchParams(location.search).get('broker');
    const ok = u => /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/.test(u);
    if (b && b.split(',').every(ok)) return b.split(',');
  } catch (e) { /* ignora */ }
  return BROKERS;
}
const newId = () => 'p' + Math.random().toString(36).slice(2, 10);
function genCode() {
  let s = ''; for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
function setMsg(id, text, ok) { const e = $(id); e.textContent = text || ''; e.classList.toggle('ok', !!ok); }
function roomTopics(code) { const base = TOPIC_ROOT + code + '/'; Net.hostTopic = base + 'host'; Net.busTopic = base + 'bus'; }

/* Apre una connessione a un broker (con tempo massimo) */
function mqttOpen(url, opts, ms) {
  return new Promise((resolve, reject) => {
    let c, done = false;
    try { c = mqtt.connect(url, opts); } catch (e) { reject(e); return; }
    c.on('error', () => { /* gli errori si gestiscono col timeout */ });
    const t = setTimeout(() => { if (done) return; done = true; try { c.end(true); } catch (e) { /* ignora */ } reject(new Error('timeout')); }, ms);
    c.once('connect', () => { if (done) { try { c.end(true); } catch (e) { /* ignora */ } return; } done = true; clearTimeout(t); resolve(c); });
  });
}
const mqttOpts = (id, will) => ({ clientId: 'sc-' + id, keepalive: 30, reconnectPeriod: 2000, connectTimeout: 6000, clean: true, will });
/* L'host usa il primo broker raggiungibile; chi entra li prova tutti insieme */
async function connectFirst(urls, opts) {
  for (const url of urls) { try { return await mqttOpen(url, opts, 6500); } catch (e) { /* prova il prossimo */ } }
  throw new Error('nessun broker raggiungibile');
}

/* Chiude tutto: avvisa gli altri (e l'host libera la stanza) */
function netCleanup() {
  clearTimeout(Net.timer); clearTimeout(Net.goneTimer); Net.goneTimer = null; clearInterval(Net.hb); clearInterval(Net.watch);
  const list = Net.clients; Net.clients = []; Net.seen = new Map();
  for (const cl of list) {
    try {
      if (S.isHost && S.myId && Net.busTopic) cl.publish(Net.busTopic, JSON.stringify({ t: 'closed', from: S.myId }), { qos: 0 });   // chiusura volontaria
      if (S.myId && Net.busTopic) cl.publish(Net.busTopic, JSON.stringify({ t: 'bye', from: S.myId }), { qos: 0 });
    } catch (e) { /* ignora */ }
    setTimeout(() => { try { cl.end(true); } catch (e) { /* ignora */ } }, 400);
  }
}
addEventListener('pagehide', e => { if (e.persisted) return; try { netCleanup(); } catch (x) { /* ignora */ } });   // solo chiusura vera, non pausa dell'app

/* Battito, controllo presenze e controllo della connessione */
function startHeartbeats() {
  Net.hb = setInterval(() => pub({ t: 'hb' }), 3000);
  Net.watch = setInterval(() => {
    const now = performance.now();
    if (Net.clients.length && !Net.clients.some(c => c.connected)) {                       // connessione persa: aspetto, poi esco
      if (!Net.offlineSince) Net.offlineSince = now; else if (now - Net.offlineSince > 15000) { toMenu('Connessione persa.'); return; }
    } else Net.offlineSince = 0;
    if (!S.isHost) {
      if (S.screen !== 'menu' && Net.hostSeen && now - Net.hostSeen > 25000) toMenu('L\'host non risponde più: la stanza potrebbe essere chiusa.');
      return;
    }
    const lim = (S.race && S.race.active) ? 12000 : 40000;           // in lobby si può uscire un attimo (es. per mandare il codice)
    for (const id of [...S.players.keys()]) if (id !== S.myId && now - (Net.seen.get(id) || now) > lim) hostDrop(id);
  }, 2000);
}

/* ---- Invio messaggi ---- */
function pub(msg) {
  msg.from = S.myId; const str = JSON.stringify(msg);
  for (const cl of Net.clients) if (cl.connected) { try { cl.publish(Net.busTopic, str, { qos: 0 }); } catch (e) { /* ignora */ } }
}
const hostBroadcast = msg => pub(msg);
const netEmit = msg => pub(msg);
function lobbyList() {
  return [...S.players.values()].map(p => ({ id: p.id, nick: p.nick, car: p.car, host: p.id === S.hostId }));
}

/* ---- Crea stanza (host) ----
   La stanza si trova SENZA messaggi "trattenuti" (i server pubblici non li garantiscono):
   chi entra pubblica {t:'find'} e l'host risponde {t:'here'}.
   L'host si collega a TUTTI i server raggiungibili e fa da ponte tra loro: i messaggi che
   arrivano da un server vengono girati agli altri, così chi usa server diversi si vede lo stesso. */
function updateNetInfo() {
  const names = Net.clients.filter(c => c.connected).map(c => { try { return new URL(c.options.href || c.options.hostname).hostname.replace(/^(broker|mqtt)\./, ''); } catch (e) { return c.options && c.options.hostname || '?'; } });
  const el = $('lobby-net'); if (el) el.textContent = S.isHost && names.length ? 'Server collegati: ' + names.join(', ') : '';
}
function hostAttach(cl) {
  cl.on('message', (t, p) => {
    onMqtt(t, p);
    if (t === Net.busTopic && Net.clients.length > 1) {              // ponte verso gli altri server
      try {
        const m = JSON.parse(p.toString());
        if (m && !m._r && m.from !== S.myId) { m._r = 1; const str = JSON.stringify(m); for (const o of Net.clients) if (o !== cl && o.connected) o.publish(Net.busTopic, str, { qos: 0 }); }
      } catch (e) { /* ignora */ }
    }
  });
  cl.subscribe(Net.busTopic, { qos: 0 });
  cl.on('close', updateNetInfo); cl.on('connect', updateNetInfo);
  updateNetInfo();
}
async function createRoom(attempt = 0, custom = '') {
  if (typeof mqtt === 'undefined') { setMsg('menu-msg', 'Libreria di rete non caricata: controlla la connessione o l\'ad-blocker.'); return; }
  setMsg('menu-msg', 'Creo la stanza…', true); setMenuBusy(true);
  const code = custom || genCode(), myId = newId(); roomTopics(code);
  const opts = mqttOpts(myId, undefined);
  const urls = brokerList(); let first = null, started = false, lateOk = true; const late = [];
  // mi collego a tutti i server insieme; vado avanti appena il primo risponde, gli altri si aggiungono man mano
  await new Promise(resolve => {
    let pending = urls.length;
    urls.forEach(url => mqttOpen(url, opts, 6500).then(cl => {
      if (!started) { if (!first) { first = cl; resolve(); } else late.push(cl); }
      else if (lateOk && S.isHost && S.myId === myId) { Net.clients.push(cl); hostAttach(cl); }
      else { try { cl.end(true); } catch (e) { /* ignora */ } }
    }).catch(() => {}).finally(() => { if (--pending === 0) resolve(); }));
  });
  const cl = first;
  if (!cl) { setMenuBusy(false); setMsg('menu-msg', 'Non riesco a raggiungere i server di collegamento. Controlla internet, VPN o ad-blocker (usa "Problemi di connessione?").'); return; }
  // esiste già una stanza con questo codice? chiedo "c'è qualcuno?" e aspetto una risposta
  const taken = await new Promise(res => {
    let seen = false;
    const h = (t, p) => { if (t !== Net.busTopic) return; try { const m = JSON.parse(p.toString()); if (m && m.t === 'here' && m.to === myId) { seen = true; res(true); } } catch (e) { /* ignora */ } };
    cl.on('message', h);
    cl.subscribe(Net.busTopic, { qos: 0 }, () => { try { cl.publish(Net.busTopic, JSON.stringify({ t: 'find', from: myId }), { qos: 0 }); } catch (e) { /* ignora */ } });
    setTimeout(() => { cl.removeListener('message', h); res(seen); }, 1400);
  });
  if (taken) {
    started = true; lateOk = false; try { cl.end(true); } catch (e) { /* ignora */ } late.forEach(c => { try { c.end(true); } catch (e) { /* ignora */ } });
    if (custom) { setMenuBusy(false); setMsg('menu-msg', 'Il codice "' + custom + '" è già usato da un\'altra stanza: scegline un altro.'); return; }
    if (attempt < 4) { createRoom(attempt + 1); return; }
    setMenuBusy(false); setMsg('menu-msg', 'Errore nel creare la stanza. Riprova.'); return;
  }
  started = true;
  S.isHost = true; S.myId = myId; S.hostId = myId; S.roomCode = code;
  S.players = new Map(); S.players.set(myId, newPlayer(myId, S.nick, S.car));
  Net.clients = [cl]; hostAttach(cl);
  for (const c of late) { Net.clients.push(c); hostAttach(c); }   // server che avevano già risposto
  startHeartbeats(); setMenuBusy(false); setMsg('menu-msg', '');
  enterLobby(); updateNetInfo();
}

/* ---- Entra in stanza (client) ---- */
async function joinRoom(code) {
  if (typeof mqtt === 'undefined') { setMsg('menu-msg', 'Libreria di rete non caricata: controlla la connessione o l\'ad-blocker.'); return; }
  code = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 3 || code.length > 12) { setMsg('menu-msg', 'Il codice ha da 3 a 12 lettere o numeri.'); return; }
  setMsg('menu-msg', 'Cerco la stanza ' + code + '…', true); setMenuBusy(true);
  const myId = newId(); roomTopics(code);
  const opts = mqttOpts(myId, { topic: Net.busTopic, payload: JSON.stringify({ t: 'bye', from: myId }), qos: 0, retain: false });
  const urls = brokerList(); let winner = null, finished = false; const reached = [], open = [];
  // provo tutti i server insieme: su ognuno chiedo "c'è la stanza?" (più volte) e prendo il primo che risponde
  await new Promise(resolve => {
    let pending = urls.length;
    const one = () => { if (--pending === 0) resolve(); };
    urls.forEach(url => {
      mqttOpen(url, opts, 8000).then(cl => {
        reached.push(url);
        if (finished) { try { cl.end(true); } catch (e) { /* ignora */ } return one(); }
        open.push(cl);
        const h = (t, p) => {
          if (t !== Net.busTopic || winner) return;
          try { const m = JSON.parse(p.toString()); if (m && m.t === 'here' && m.to === myId && typeof m.from === 'string') { winner = { cl, id: m.from.slice(0, 24) }; resolve(); } } catch (e) { /* ignora */ }
        };
        cl.on('message', h);
        const ask = () => { try { cl.publish(Net.busTopic, JSON.stringify({ t: 'find', from: myId }), { qos: 0 }); } catch (e) { /* ignora */ } };
        cl.subscribe(Net.busTopic, { qos: 0 }, () => { ask(); let n = 0; const iv = setInterval(() => { if (winner || finished || ++n > 4) clearInterval(iv); else ask(); }, 1500); });
        setTimeout(one, 8000);
      }).catch(one);
    });
  });
  finished = true;
  for (const c of open) if (!winner || c !== winner.cl) { try { c.end(true); } catch (e) { /* ignora */ } }   // chiudo i server non usati
  if (!winner) {
    setMenuBusy(false);
    const names = reached.map(u => { try { return new URL(u).hostname.replace(/^(broker|mqtt)\./, ''); } catch (e) { return u; } }).join(', ');
    setMsg('menu-msg', reached.length ? 'Stanza non trovata (cercata su: ' + names + '). Controlla il codice e che l\'host abbia la pagina aperta e aggiornata (stessa "Versione" in basso).'
                                      : 'Non riesco a raggiungere i server di collegamento. Controlla internet, VPN o ad-blocker (usa "Problemi di connessione?").');
    return;
  }
  const cl = winner.cl;
  Net.clients = [cl]; S.myId = myId; S.isHost = false; S.hostId = winner.id; S.roomCode = code;
  cl.removeAllListeners('message'); cl.on('message', onMqtt);
  cl.on('connect', () => { if (!S.isHost && S.screen === 'lobby') pub({ t: 'join', nick: S.nick, car: S.car }); });   // dopo una riconnessione
  const fail = text => { setMenuBusy(false); netCleanup(); setMsg('menu-msg', text); };
  Net.timer = setTimeout(() => fail('Collegato, ma l\'host non risponde. Chiedi all\'host di tenere aperta la pagina.'), 10000);
  setMsg('menu-msg', 'Entro nella stanza…', true);
  startHeartbeats(); pub({ t: 'join', nick: S.nick, car: S.car });
}

/* ---- Ricezione di ciò che arriva dal server ---- */
function onMqtt(topic, payload) {
  if (topic !== Net.busTopic) return;
  let m; try { m = JSON.parse(payload.toString()); } catch (e) { return; }
  if (!m || typeof m !== 'object' || typeof m.t !== 'string' || typeof m.from !== 'string') return;
  if (m.from === S.myId) return;                                     // i miei stessi messaggi
  if (m._r && S.isHost) return;                                      // già ricevuto dal server originale (giro del ponte)
  if (m.to && m.to !== S.myId) return;                               // destinato a un altro
  Net.seen.set(m.from, performance.now());
  if (m.from === S.hostId) Net.hostSeen = performance.now();
  if (m.t === 'find') { if (S.isHost) pub({ t: 'here', to: m.from }); return; }   // "c'è la stanza?" -> "sì, sono qui"
  if (HOST_TYPES.has(m.t)) { if (m.from === S.hostId) handleNet(m); return; }     // solo l'host può comandare
  m.id = m.from;
  if (m.t === 'hb') return;
  if (m.t === 'join') { if (S.isHost) hostReceive(m); return; }
  if (m.t === 'bye') { if (S.isHost) hostDrop(m.id); return; }
  if (!RELAY_TYPES.has(m.t) || !S.players.has(m.id)) return;
  handleNet(m);
}

/* ---- Logica dell'host ---- */
function hostReceive(m) {
  const id = m.id;
  if (S.players.has(id)) { pub({ t: 'welcome', to: id }); pub({ t: 'lobby', players: lobbyList() }); return; }   // join ripetuto
  if (S.race && S.race.active && !S.race.over) { pub({ t: 'reject', to: id, reason: 'Gara in corso: riprova tra poco.' }); return; }
  if (S.players.size >= MAX_PLAYERS) { pub({ t: 'reject', to: id, reason: 'Stanza piena.' }); return; }
  S.players.set(id, newPlayer(id, m.nick, m.car));
  pub({ t: 'welcome', to: id });
  pub({ t: 'lobby', players: lobbyList() });
  renderLobby();
}
function hostDrop(id) {
  if (!S.players.has(id) || id === S.myId) return;
  const p = S.players.get(id);
  if (S.race && S.race.active && p && !S.race.results.has(id) && S.race.ids.includes(id)) hostRecord(id, p.score, Math.max(0, (performance.now() - S.race.startAt) / 1000));
  S.players.delete(id); Net.seen.delete(id);
  pub({ t: 'left', id });
  pub({ t: 'lobby', players: lobbyList() });
  if (S.screen === 'lobby') renderLobby();
  if (S.race && S.race.active) hostCheckEnd();
}

/* ---- Gestione comune dei messaggi (host e client) ---- */
function handleNet(m) {
  switch (m.t) {
    case 'welcome': Net.hostSeen = performance.now(); clearTimeout(Net.timer); setMenuBusy(false); setMsg('menu-msg', ''); break;
    case 'reject': toMenu(String(m.reason || 'Accesso rifiutato.').slice(0, 80)); break;
    case 'lobby': {
      const old = S.players; const next = new Map();
      for (const e of (Array.isArray(m.players) ? m.players : []).slice(0, MAX_PLAYERS)) {
        const p = old.get(e.id) || newPlayer(e.id, e.nick, e.car);
        p.nick = cleanNick(e.nick); p.car = CARS[e.car] ? e.car : 'pink'; next.set(e.id, p);
      }
      if (!S.isHost && S.screen === 'lobby' && !next.has(S.myId)) { pub({ t: 'join', nick: S.nick, car: S.car }); return; }   // ero stato tolto per assenza: rientro
      S.players = next;
      if (S.screen === 'menu') enterLobby(); else if (S.screen === 'lobby') renderLobby();
      break;
    }
    case 'start': beginRace(m); break;
    case 'chat': onChat(m.id, m.i | 0); break;
    case 's': onRemoteState(m); break;
    case 'ev': onRemoteEvent(m); break;
    case 'take': if (S.race && typeof m.oid === 'string') S.race.taken.add(m.oid); break;
    case 'dead': onRemoteDead(m); break;
    case 'left': { const p = S.players.get(m.id); if (p && S.race && S.race.active) p.alive = false; if (S.screen === 'lobby') { S.players.delete(m.id); renderLobby(); } break; }
    case 'results': showResults(m.list); break;
    case 'closed': if (!S.isHost && S.screen !== 'menu') toMenu('La stanza è stata chiusa dall\'host.'); break;
  }
}

/* ---- Gara: avvio e risultati (host) ---- */
function hostStartRace() {
  if (!S.isHost) return;
  const ids = [...S.players.keys()];
  const msg = { t: 'start', seed: (Math.random() * 2147483647) | 0, ids };
  hostBroadcast(msg); beginRace(msg);
}
function hostRecord(id, score, time) {
  if (!S.race || S.race.results.has(id)) return;
  S.race.results.set(id, { id, score: Math.floor(score), time: Math.floor(time) });
}
function hostCheckEnd() {
  const R = S.race; if (!R || !R.active || R.over) return;
  const live = R.ids.filter(id => S.players.has(id));
  if (live.every(id => R.results.has(id))) {
    const list = live.map(id => { const p = S.players.get(id), r = R.results.get(id); return { id, nick: p.nick, car: p.car, score: r.score, time: r.time }; })
      .sort((a, b) => b.score - a.score || b.time - a.time);
    hostBroadcast({ t: 'results', list });
    showResults(list);
  }
}

/* =========================================================================
   6. INTERFACCIA
   ========================================================================= */
function showScreen(name) {
  S.screen = name;
  for (const id of ['menu', 'lobby', 'game']) $('screen-' + id).classList.toggle('active', id === name);
  document.body.classList.toggle('in-game', name === 'game');
  if (name === 'game') { onResize(); Sound.init(); }
}
function setMenuBusy(b) { $('btn-create').disabled = b; $('btn-join').disabled = b; }

function toMenu(msg) {
  netCleanup(); Sound.siren(0);
  S.players = new Map(); S.race = null; S.isHost = false; S.myId = null;
  $('results').classList.add('hidden'); $('chat-game-touch').classList.add('hidden');
  setMenuBusy(false); showScreen('menu'); setMsg('menu-msg', msg || '');
}
function enterLobby() {
  showScreen('lobby'); $('room-code').textContent = S.roomCode;
  $('room-code').style.fontSize = S.roomCode.length > 9 ? '26px' : S.roomCode.length > 6 ? '34px' : '';
  keepAwake();
  $('btn-start').classList.toggle('hidden', !S.isHost);
  setMsg('lobby-msg', S.isHost ? 'Condividi il codice con gli amici (puoi uscire un attimo dalla pagina per mandarlo), poi avvia la gara!' : 'Aspetta che l\'host avvii la gara…', true);
  renderLobby();
}
function renderLobby() {
  const box = $('lobby-players'); box.textContent = '';
  for (const p of S.players.values()) {
    const card = document.createElement('div'); card.className = 'pcard' + (p.id === S.myId ? ' me' : ''); card.dataset.id = p.id;
    const cv = document.createElement('canvas'); cv.width = 72; cv.height = 100; drawCarPreview(cv, p.car);
    const name = document.createElement('div'); name.className = 'pname'; name.textContent = p.nick;
    if (p.id === S.hostId) { const tag = document.createElement('span'); tag.className = 'ptag'; tag.textContent = 'HOST'; name.appendChild(tag); }
    card.append(cv, name); box.appendChild(card);
  }
  $('btn-start').disabled = S.players.size < 1;
}

/* ---- Chat rapida: 6 pulsanti (anche tasti 1-6) ---- */
function buildChat(container) {
  container.textContent = '';
  PHRASES.forEach((ph, i) => {
    const b = document.createElement('button'); b.className = 'qbtn'; b.title = ph.full; b.type = 'button';
    const n = document.createElement('b'); n.textContent = String(i + 1);
    const t = document.createElement('span'); t.textContent = ph.short;
    b.append(n, t);
    b.addEventListener('pointerdown', e => { e.preventDefault(); Sound.init(); sendChat(i); });
    container.appendChild(b);
  });
}
function sendChat(i) {
  const now = performance.now();
  if (now - S.lastChat < 900 || !S.myId) return;       // anti-spam
  S.lastChat = now;
  netEmit({ t: 'chat', i });
  onChat(S.myId, i);
  $('chat-game-touch').classList.add('hidden');
}
function onChat(id, i) {
  if (i < 0 || i > 5) return;
  const p = S.players.get(id); if (!p) return;
  Sound.pop();
  if (S.screen === 'lobby') {
    const card = document.querySelector('.pcard[data-id="' + CSS.escape(id) + '"]'); if (!card) return;
    const old = card.querySelector('.pbubble'); if (old) old.remove();
    const b = document.createElement('div'); b.className = 'pbubble'; b.textContent = PHRASES[i].full; card.appendChild(b);
    setTimeout(() => b.remove(), 3500);
  } else {
    p.bubble = { text: PHRASES[i].full, until: performance.now() + 3200, start: performance.now() };
  }
}

/* ---- Risultati ---- */
function showResults(list) {
  if (!S.race) return;
  S.race.over = true; S.race.active = false; Sound.siren(0);
  const ol = $('results-list'); ol.textContent = '';
  const medals = ['🥇', '🥈', '🥉'];
  (Array.isArray(list) ? list : []).forEach((e, i) => {
    const li = document.createElement('li'); if (e.id === S.myId) li.className = 'me';
    const pos = document.createElement('div'); pos.className = 'pos'; pos.textContent = medals[i] || String(i + 1);
    const nm = document.createElement('div'); nm.textContent = cleanNick(e.nick);
    const sm = document.createElement('small'); sm.textContent = (CARS[e.car] || CARS.pink).name + ' · sopravvissuto ' + (e.time | 0) + 's'; nm.appendChild(sm);
    const sc = document.createElement('div'); sc.textContent = (e.score | 0) + ' pt';
    li.append(pos, nm, sc); ol.appendChild(li);
  });
  $('btn-again').classList.toggle('hidden', !S.isHost);
  setMsg('results-msg', S.isHost ? '' : 'Aspetta che l\'host scelga: gioca ancora?', true);
  $('results').classList.remove('hidden');
}

/* =========================================================================
   7. MONDO DI GIOCO - generazione deterministica dalla seed
   ========================================================================= */
/* Velocità di scorrimento (px/s) e distanza percorsa in forma chiusa:
   così tutti i client calcolano lo stesso mondo dal solo tempo di gara. */
function scrollSpeed(t) { return Math.min(300 + 4 * t, 620); }
function distAt(t) { return t <= 80 ? 300 * t + 2 * t * t : 36800 + 620 * (t - 80); }

function genRow(r) {
  const R = S.race, objs = [];
  if (r < 5) return objs;
  const rng = mulberry32((R.seed * 7919 + r * 104729) >>> 0);
  const diff = Math.min(1, (r - 5) / 170);
  const used = new Set();
  const z0 = r * ROW;
  let n = (rng() < 0.38 + 0.32 * diff ? 1 : 0) + (rng() < diff * 0.5 ? 1 : 0);
  for (let k = 0; k < n; k++) {
    let lane, tries = 0; do { lane = (rng() * LANES) | 0; tries++; } while (used.has(lane) && tries < 8);
    if (used.has(lane) || used.size >= LANES - 1) break;
    used.add(lane);
    const roll = rng(), z = z0 + rng() * ROW * 0.6, x = laneX(lane) + (rng() - 0.5) * 26;
    if (roll < 0.42) objs.push({ id: r + '.o' + k, type: 'cone', x, z, w: 22, h: 22 });
    else if (roll < 0.70 || r < 14) objs.push({ id: r + '.o' + k, type: 'pothole', x, z, w: 40, h: 26, seed: (rng() * 1000) | 0 });
    else objs.push({ id: r + '.o' + k, type: 'van', x, bx: x, z, w: 50, h: 92, color: ['#3a8bff', '#2fb84a', '#a64bff', '#ff8a00'][(rng() * 4) | 0], phase: rng() * 6.28, amp: 10 + rng() * 26 });
  }
  const block = Math.floor(r / 5);                               // scie di ciambelle lungo una corsia
  const dl = (hash2(R.seed, block) * LANES) | 0;
  if (!used.has(dl) && hash2(R.seed + 5, r) < 0.85) objs.push({ id: r + '.d', type: 'donut', x: laneX(dl) + Math.sin(r) * 10, z: z0 + ROW / 2, w: 24, h: 24 });
  if (r > 8 && rng() < 0.07) {
    const free = []; for (let l = 0; l < LANES; l++) if (!used.has(l) && l !== dl) free.push(l);
    if (free.length) objs.push({ id: r + '.c', type: 'crate', x: laneX(free[(rng() * free.length) | 0]), z: z0 + ROW * 0.3, w: 30, h: 30 });
  }
  return objs;
}
function getRow(r) {
  const R = S.race; let o = R.rows.get(r);
  if (!o) { o = genRow(r); R.rows.set(r, o); if (R.rows.size > 60) for (const k of R.rows.keys()) if (k < r - 8) R.rows.delete(k); }
  return o;
}
/* Posizione X di un oggetto (i furgoni sbandano a destra e sinistra) */
function objX(o, t) { return o.type === 'van' ? clamp(o.bx + Math.sin(t * 1.2 + o.phase) * o.amp, ROAD_L + 28, ROAD_R - 28) : o.x; }

/* Passaggi della polizia: avviso con sirena (2s), poi volata in corsia (1.3s) */
function getSweep(i) {
  const R = S.race;
  while (R.sweeps.length <= i) {
    const k = R.sweeps.length, prev = k ? R.sweeps[k - 1].t0 : 0;
    const gap = k === 0 ? 14 : Math.max(6.5, 12 - k * 0.4);
    const rng = mulberry32((R.seed + k * 977) >>> 0);
    const lanes = [(rng() * LANES) | 0];
    if (prev > 60 && rng() < 0.6) { let l2; do { l2 = (rng() * LANES) | 0; } while (l2 === lanes[0]); lanes.push(l2); }
    R.sweeps.push({ t0: prev + gap, lanes });
  }
  return R.sweeps[i];
}
function activeSweeps(t) {
  const R = S.race, out = [];
  while (getSweep(R.sweepIdx).t0 + 3.6 < t) R.sweepIdx++;
  for (let i = R.sweepIdx; ; i++) {
    const sw = getSweep(i); if (sw.t0 > t + 0.1) break;
    const ph = t - sw.t0;
    out.push({ lanes: sw.lanes, warn: ph < 2, y: ph < 2 ? null : H + 90 - ((ph - 2) / 1.3) * (H + 200) });
  }
  return out;
}
/* Auto della polizia che insegue dal basso */
function chaserState(t) {
  const k = clamp(t / 25, 0, 1), sm = k * k * (3 - 2 * k);
  return { x: W / 2 + Math.sin(t * 0.6) * 120, y: H + 110 - 120 * sm + Math.sin(t * 0.9) * 16 };
}

/* =========================================================================
   8. GAMEPLAY
   ========================================================================= */
const particles = [];
function spawnP(o) { particles.push(Object.assign({ vx: 0, vy: 0, life: 0.6, max: 0.6, size: 4, color: '#fff', type: 'c' }, o)); if (particles.length > 400) particles.shift(); }
function explosion(x, y, big) {
  for (let i = 0; i < (big ? 36 : 14); i++) {
    const a = Math.random() * 6.28, s = 60 + Math.random() * (big ? 280 : 140);
    spawnP({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.5, max: 1, size: 5 + Math.random() * 9, color: ['#ff4b3a', '#ffd90f', '#ff8a00', '#fff'][i % 4] });
  }
  spawnP({ x, y: y - 20, life: 0.9, max: 0.9, type: 't', text: big ? 'BOOM!' : 'CRASH!', size: big ? 40 : 28, color: '#ffd90f', vy: -30 });
}
/* Testa-coda con saltino (colpito da un oggetto lanciato): stelline e niente fiamme */
const HOP_TIME = 0.7;
function spinHop(p, word) {
  p.hopT = HOP_TIME;
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * 6.28, sp = 70 + Math.random() * 130;
    spawnP({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.6, max: 0.6, size: 4 + Math.random() * 4, color: ['#ffd90f', '#fff', '#ff7fc0'][i % 3] });
  }
  if (word) floatText(p.x, p.y - 56, word, '#ff7fc0', 24);
}
function floatText(x, y, text, color, size) { spawnP({ x, y, vy: -60, life: 0.9, max: 0.9, type: 't', text, size: size || 22, color: color || '#fff' }); }
function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* non supportato */ } }

function beginRace(m) {
  const ids = (Array.isArray(m.ids) ? m.ids : []).filter(id => S.players.has(id));
  S.race = {
    seed: m.seed | 0, ids, startAt: performance.now() + 3800, active: true, over: false,
    results: new Map(), taken: new Set(), puddles: [], donuts: [], rows: new Map(), sweeps: [], sweepIdx: 0, lastSweepWarn: -1
  };
  particles.length = 0;
  ids.forEach((id, i) => {
    const p = S.players.get(id), fresh = newPlayer(id, p.nick, p.car);
    fresh.x = fresh.tx = ROAD_L + (i + 1) * (ROAD_R - ROAD_L) / (ids.length + 1);
    fresh.y = fresh.ty = 430 + (i % 2) * 54;   // partenza alta: i pulsanti touch coprono il fondo schermo
    S.players.set(id, fresh);
  });
  $('results').classList.add('hidden'); $('chat-game-touch').classList.add('hidden');
  showScreen('game');
}

function gameTime() { return S.race ? (performance.now() - S.race.startAt) / 1000 : -1; }

/* ---- Eventi dalla rete ---- */
function onRemoteState(m) {
  const p = S.players.get(m.id); if (!p || p.id === S.myId || !p.alive) return;
  p.tx = clamp(+m.x || 0, 0, W); p.ty = clamp(+m.y || 0, -80, H + 80);
  if (!p.hasState) { p.x = p.tx; p.y = p.ty; p.hasState = true; }
  p.rot = clamp(+m.a || 0, -40, 40); p.hp = clamp(m.hp | 0, 0, 3);
  p.turboOn = !!m.tb; if (m.sp && !p.spinT && p.alive) { p.hopT = HOP_TIME; Sound.thud(); } p.spinT = m.sp ? 1 : 0; p.skidT = m.sk ? 1 : 0; p.inv = m.iv ? 1 : 0; p.score = +m.sc || 0;
}
function onRemoteEvent(m) {
  const R = S.race; if (!R || !R.active) return;
  if (m.k === 'drop') R.puddles.push({ x: clamp(+m.x, 0, W), z: +m.z, t0: gameTime(), owner: m.id, seed: Math.random() * 9 });
  else if (m.k === 'donut') R.donuts.push({ x: clamp(+m.x, 0, W), z0: +m.z, t0: +m.t0 || gameTime(), owner: m.id });
  else if (m.k === 'smoke') {
    const p = me(), x = +m.x, y = +m.y;
    for (let i = 0; i < 10; i++) spawnP({ x: x + (Math.random() - 0.5) * 30, y: y + 40, vx: (Math.random() - 0.5) * 80, vy: 40 + Math.random() * 60, life: 1.4, max: 1.4, size: 14 + Math.random() * 14, color: '#2a2a2a' });
    if (p && p.alive && m.id !== S.myId && Math.hypot(p.x - x, p.y - y) < 280) { p.smokeT = 3; floatText(p.x, p.y - 50, 'COF COF!', '#ccc', 22); }
  } else if (m.k === 'honk') Sound.honk(0.07);
}
function onRemoteDead(m) {
  const p = S.players.get(m.id); if (!p) return;
  if (m.id !== S.myId && p.alive) { p.alive = false; explosion(p.x, p.y, true); Sound.boom(); }
  p.score = +m.score || p.score;
  if (S.isHost && S.race && S.race.ids.includes(m.id)) { hostRecord(m.id, +m.score || 0, +m.time || 0); hostCheckEnd(); }
}

/* ---- Il mio giocatore ---- */
function killMe(reason) {
  const p = me(), R = S.race; if (!p || !p.alive) return;
  p.alive = false; p.hp = 0; explosion(p.x, p.y, true); Sound.boom(); vibrate([200, 60, 200]);
  p.deathReason = reason; p.shake = 0.6;
  const score = Math.floor(p.scoreF), time = p.aliveTime;
  netEmit({ t: 'dead', score, time });
  if (S.isHost) { hostRecord(S.myId, score, time); hostCheckEnd(); }
  R.myDeathAt = performance.now();
}
function hurt(p, n) {
  if (p.inv > 0) return false;
  p.hp -= n; p.inv = 1.6; p.shake = 0.35; vibrate(120); Sound.thud();
  if (p.hp <= 0) killMe('Distrutto!');
  return true;
}

function useItem() {
  const p = me(), R = S.race; if (!p || !p.alive || !p.item || gameTime() < 0) return;
  const t = gameTime(), D = distAt(t), kind = p.item; p.item = null;
  if (kind === 'barrel') { p.trailT = 5; Sound.whoosh(); floatText(p.x, p.y - 50, 'RADIOATTIVO!', '#7bff2e', 20); }
  else if (kind === 'donut') {
    const z0 = D + REF - (p.y - 70);
    R.donuts.push({ x: p.x, z0, t0: t, owner: S.myId });
    netEmit({ t: 'ev', k: 'donut', x: p.x, z: z0, t0: t });
    Sound.whoosh(); floatText(p.x, p.y - 60, 'GNAM!', '#ff7fc0', 22);
  } else if (kind === 'smoke') {
    p.smokeEmit = 1.5; netEmit({ t: 'ev', k: 'smoke', x: p.x, y: p.y });
    onRemoteEvent({ k: 'smoke', x: p.x, y: p.y, id: S.myId }); Sound.whoosh(); Sound.thud();
  }
}
function honk() {
  const p = me(); if (!p || !p.alive) return;
  const word = Sound.honk(); netEmit({ t: 'ev', k: 'honk' });
  floatText(p.x, p.y - 56, word, '#ffd90f', word.length > 8 ? 16 : 20);
}

/* Fuori strada: appena il centro dell'auto passa sul cordolo/erba parte un testa-coda
   e l'auto viene "sbattuta" a destra e a sinistra (spinte che si smorzano), poi torna in carreggiata. */
function offRoad(p, dt) {
  if (p.offCd > 0) p.offCd -= dt;
  const off = p.x < ROAD_L - 6 || p.x > ROAD_R + 6;
  if (off && p.offCd <= 0) {
    const inward = p.x < W / 2 ? 1 : -1;                                // verso la strada
    p.offCd = 1.8; p.spinT = Math.max(p.spinT, 1.0); p.slowT = Math.max(p.slowT, 1.0); p.shake = Math.max(p.shake, 0.3);
    p.kickT = 0; p.kicks = [{ at: 0, v: inward * 420 }, { at: 0.28, v: -inward * 240 }, { at: 0.56, v: inward * 180 }];
    Sound.squeal(); vibrate([60, 40, 60]);
    floatText(p.x + inward * 40, p.y - 40, 'FUORI STRADA!', '#ff8a00', 18);
    p.scoreF = Math.max(0, p.scoreF - 20);
  }
  if (p.kicks.length) {
    p.kickT += dt;
    while (p.kicks.length && p.kicks[0].at <= p.kickT) {               // ogni spinta: botto, polvere e scossa
      const k = p.kicks.shift(); p.bvx = k.v; p.shake = Math.max(p.shake, 0.18); Sound.thud();
      for (let i = 0; i < 7; i++) spawnP({ x: p.x, y: p.y + 20, vx: (Math.random() - 0.5) * 140 - Math.sign(k.v) * 40, vy: -20 + Math.random() * 60, life: 0.45, max: 0.45, size: 4 + Math.random() * 4, color: ['#c9a36b', '#8a6a3a', '#7bd35a'][i % 3] });
    }
  }
}

/* Urto tra auto: ogni client sposta SOLO la propria auto lontano da quella dell'altro.
   Le posizioni sono simmetriche, quindi i due rimbalzano uno via dall'altro. Niente danni. */
function bumpPlayers(p) {
  const a = CARS[p.car];
  for (const q of S.players.values()) {
    if (q.id === S.myId || !q.alive || !q.hasState) continue;
    const b = CARS[q.car];
    const dw = (a.w + b.w) * 0.5 * 0.92, dh = (a.h + b.h) * 0.5 * 0.9;      // zona di contatto un po' più stretta della sagoma
    const dx = p.x - q.x, dy = p.y - q.y;
    if (Math.abs(dx) >= dw || Math.abs(dy) >= dh) continue;
    const ox = dw - Math.abs(dx), oy = dh - Math.abs(dy);                  // quanto si sovrappongono sui due assi
    const strong = (p.turboOn || q.turboOn) ? 1.4 : 1;
    const sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1;
    if (ox * 1.6 < oy) { p.x += sx * ox * 0.6; p.bvx = sx * Math.max(Math.abs(p.bvx), 300 * strong); p.vx *= 0.3; }   // urto laterale
    else { p.y += sy * oy * 0.6; p.bvy = sy * Math.max(Math.abs(p.bvy), 230 * strong); p.bvx += sx * 90; }              // urto davanti/dietro
    if (p.bumpCd <= 0) {                                                   // effetti, senza ripeterli di continuo
      p.bumpCd = 0.35; p.wobT = 0.35; p.shake = Math.max(p.shake, 0.15); Sound.thud(); vibrate(35);
      const cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
      for (let i = 0; i < 8; i++) { const ang = Math.random() * 6.28, sp = 60 + Math.random() * 120; spawnP({ x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.35, max: 0.35, size: 3 + Math.random() * 3, color: ['#ffd90f', '#fff', '#ff8a00'][i % 3] }); }
      floatText(cx, cy - 30, ['BANG!', 'CLONK!', 'BONK!'][(Math.random() * 3) | 0], '#ffd90f', 22);
    }
  }
}

/* Aggiornamento di fisica e collisioni del mio giocatore */
function updateMe(dt, t) {
  const p = me(), R = S.race; if (!p || !p.alive) return;
  const D = distAt(t);
  p.aliveTime = t;
  // --- input (tastiera + touch + trascinamento) ---
  let ix = (inp('right') ? 1 : 0) - (inp('left') ? 1 : 0), iy = (inp('down') ? 1 : 0) - (inp('up') ? 1 : 0);
  if (drag.active) { ix = drag.ax; iy = drag.ay; }
  const wantTurbo = inp('turbo') && p.turbo > 0;
  p.turboOn = wantTurbo;
  if (wantTurbo) p.turbo = Math.max(0, p.turbo - 36 * dt);
  const boost = wantTurbo ? 1.55 : 1;
  const onGrass = p.x < ROAD_L + 12 || p.x > ROAD_R - 12;
  let mul = (onGrass ? 0.55 : 1) * (p.slowT > 0 ? 0.55 : 1) * boost;
  // --- stati speciali ---
  if (p.skidT > 0) { ix = ix * -0.5 + Math.sin(t * 16) * 0.9; p.skidT -= dt; if (Math.random() < dt * 4) Sound.squeal(); }
  if (p.spinT > 0) { ix *= 0.3; iy *= 0.3; p.spinT -= dt; p.rot += 14 * dt; if (p.spinT <= 0) p.rot = 0; }
  if (p.slowT > 0) p.slowT -= dt;
  if (p.inv > 0) p.inv -= dt;
  if (p.shake > 0) p.shake -= dt;
  if (p.smokeT > 0) p.smokeT -= dt;
  if (p.hopT > 0) p.hopT -= dt;
  // --- movimento ---
  const tvx = ix * 270 * mul, tvy = iy * 230 * mul;
  p.vx = lerp(p.vx, tvx, Math.min(1, dt * 9)); p.vy = lerp(p.vy, tvy, Math.min(1, dt * 9));
  p.x += (p.vx + p.bvx) * dt; p.y += (p.vy + p.bvy + 22) * dt;   // la macchina scivola lentamente indietro
  const damp = Math.exp(-6 * dt); p.bvx *= damp; p.bvy *= damp;   // la spinta dell'urto svanisce in fretta
  if (p.bumpCd > 0) p.bumpCd -= dt;
  if (p.wobT > 0) p.wobT -= dt;
  p.x = clamp(p.x, 24, W - 24); p.y = clamp(p.y, 70, H - 30);
  bumpPlayers(p);                                                  // urti con le auto degli altri giocatori
  p.x = clamp(p.x, 24, W - 24); p.y = clamp(p.y, 70, H - 30);
  offRoad(p, dt);                                                  // fuori strada: testa-coda e rimbalzi
  const wob = p.wobT > 0 ? Math.sin(performance.now() / 22) * 0.3 * (p.wobT / 0.35) : 0;   // scossone dopo l'urto
  if (p.spinT <= 0) p.rot = lerp(p.rot, clamp(p.vx / 700, -0.4, 0.4) + wob, Math.min(1, dt * 10));
  // --- punteggio ---
  p.scoreF += dt * 10 * (wantTurbo ? 2 : 1); p.score = Math.floor(p.scoreF);
  // --- scia del barile radioattivo ---
  if (p.trailT > 0) {
    p.trailT -= dt; p.dropAcc += dt;
    while (p.dropAcc > 0.16) {
      p.dropAcc -= 0.16; const z = D + REF - (p.y + 46);
      R.puddles.push({ x: p.x, z, t0: t, owner: S.myId, seed: Math.random() * 9 });
      netEmit({ t: 'ev', k: 'drop', x: p.x, z });
    }
  }
  if (p.smokeEmit > 0) { p.smokeEmit -= dt; spawnP({ x: p.x + (Math.random() - 0.5) * 20, y: p.y + 44, vx: (Math.random() - 0.5) * 60, vy: 60 + Math.random() * 40, life: 1.2, max: 1.2, size: 14 + Math.random() * 12, color: '#222' }); }
  // scarico normale
  p.exhaust -= dt; if (p.exhaust <= 0) { p.exhaust = wantTurbo ? 0.025 : 0.09; spawnP({ x: p.x, y: p.y + CARS[p.car].h / 2, vx: (Math.random() - 0.5) * 20, vy: 50, life: 0.5, max: 0.5, size: 5, color: wantTurbo ? '#ffb020' : '#ddd' }); }

  // --- collisioni con oggetti del mondo ---
  const hw = CARS[p.car].w * 0.68, hh = CARS[p.car].h * 0.78;
  const rMin = Math.floor((D - 220) / ROW), rMax = Math.floor((D + REF + 120) / ROW);
  let inPothole = null;
  for (let r = rMin; r <= rMax; r++) for (const o of getRow(r)) {
    if (R.taken.has(o.id)) continue;
    const ox = objX(o, t), sy = REF - (o.z - D);
    if (Math.abs(sy - p.y) > 90 || !overlap(p.x, p.y, hw, hh, ox, sy, o.w, o.h)) continue;
    if (o.type === 'donut') {
      R.taken.add(o.id); netEmit({ t: 'take', oid: o.id });
      p.scoreF += 100; p.turbo = Math.min(100, p.turbo + 20); Sound.bite();
      floatText(p.x, p.y - 44, '+100', '#ff7fc0', 24);
      for (let i = 0; i < 6; i++) spawnP({ x: ox, y: sy, vx: (Math.random() - 0.5) * 160, vy: (Math.random() - 0.5) * 160, life: 0.4, max: 0.4, size: 4, color: ['#fff', '#ffd90f', '#3aa0ff'][i % 3] });
    } else if (o.type === 'crate') {
      R.taken.add(o.id); netEmit({ t: 'take', oid: o.id });
      if (!p.item) { p.item = ITEM_KEYS[(Math.random() * ITEM_KEYS.length) | 0]; Sound.ding(); floatText(p.x, p.y - 44, ITEMS[p.item].name + '!', '#ffd90f', 18); }
      else { Sound.ding(); floatText(p.x, p.y - 44, 'Hai già un oggetto', '#fff', 14); }
    } else if (o.type === 'cone') {
      R.taken.add(o.id); netEmit({ t: 'take', oid: o.id });
      p.spinT = 0.8; p.slowT = 0.8; p.scoreF = Math.max(0, p.scoreF - 50); p.shake = 0.2; vibrate(60); Sound.thud(); Sound.honk(0.1);
      floatText(p.x, p.y - 44, 'BONK!', '#ff8a00', 26);
    } else if (o.type === 'pothole') {
      inPothole = o.id;
      if (p.pothole !== o.id) { p.slowT = 1.0; p.shake = 0.25; p.vy += 120; Sound.thud(); vibrate(40); floatText(p.x, p.y - 44, 'CLONK!', '#bbb', 22); }
    } else if (o.type === 'van') {
      if (hurt(p, 1)) { p.spinT = 0.7; p.vx = (p.x < ox ? -1 : 1) * 320; p.slowT = 1; explosion(p.x, p.y, false); Sound.honk(0.16); }
    }
  }
  p.pothole = inPothole;

  // --- scie radioattive ---
  for (const pu of R.puddles) {
    if (pu.owner === S.myId) continue;
    const sy = REF - (pu.z - D);
    if (Math.abs(sy - p.y) < 60 && overlap(p.x, p.y, hw, hh, pu.x, sy, 40, 40) && p.skidT <= 0.3) {
      p.skidT = 1.7; Sound.squeal(); floatText(p.x, p.y - 44, 'SBANDO!', '#7bff2e', 24);
    }
  }
  // --- ciambelle giganti lanciate ---
  for (const d of R.donuts) {
    if (d.owner === S.myId || d.hit) continue;
    const sy = REF - (d.z0 + 780 * (t - d.t0) - D);
    if (Math.abs(sy - p.y) < 70 && overlap(p.x, p.y, hw, hh, d.x, sy, 46, 46)) {
      d.hit = true;
      if (hurt(p, 1)) { p.spinT = 1.2; p.vx = (p.x < d.x ? -1 : 1) * 420; p.slowT = 1.2; spinHop(p, 'WHEEEE!'); floatText(p.x, p.y - 30, 'SPINTO FUORI!', '#ff7fc0', 18); }
    }
  }
  // --- polizia ---
  for (const sw of activeSweeps(t)) {
    if (sw.warn) continue;
    for (const l of sw.lanes) if (overlap(p.x, p.y, hw, hh, laneX(l), sw.y, 40, 86)) { killMe('Arrestato!'); return; }
  }
  const ch = chaserState(t);
  if (overlap(p.x, p.y, hw, hh, ch.x, ch.y, 46, 90)) killMe('Arrestato!');
}

/* Aggiornamento di tutto il resto (altri giocatori, oggetti lanciati, particelle) */
function updateWorld(dt, t) {
  const R = S.race, D = distAt(Math.max(0, t));
  for (const p of S.players.values()) {
    if (p.id === S.myId) continue;
    p.x = lerp(p.x, p.tx, Math.min(1, dt * 12)); p.y = lerp(p.y, p.ty, Math.min(1, dt * 12));
    if (p.spinT > 0) p.rot += 14 * dt;
    if (p.hopT > 0) p.hopT -= dt;
    if (p.alive && p.turboOn) spawnP({ x: p.x, y: p.y + 40, vy: 60, life: 0.3, max: 0.3, size: 5, color: '#ffb020' });
  }
  R.puddles = R.puddles.filter(pu => REF - (pu.z - D) < H + 80 && t - pu.t0 < 20);
  R.donuts = R.donuts.filter(d => { const sy = REF - (d.z0 + 780 * (t - d.t0) - D); return sy > -120 && !d.hit; });
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i]; q.life -= dt; if (q.life <= 0) { particles.splice(i, 1); continue; }
    q.x += q.vx * dt; q.y += q.vy * dt + (q.type === 'c' ? scrollSpeed(Math.max(0, t)) * dt * 0.3 : 0);
  }
  // sirena: più forte durante gli avvisi/passaggi e quando la polizia è vicina
  let lvl = 0;
  for (const sw of activeSweeps(t)) lvl = Math.max(lvl, sw.warn ? 0.7 : 1);
  const me_ = me(); if (me_ && me_.alive) lvl = Math.max(lvl, clamp(1 - (chaserState(t).y - me_.y - 90) / 220, 0, 0.8));
  Sound.siren(R.over ? 0 : lvl);
  // beep del conto alla rovescia
  const cd = Math.ceil(-t);
  if (t < 0 && cd !== R.lastCd) { R.lastCd = cd; if (cd > 0 && cd <= 3) Sound.beep(440, 0.2); }
  if (t >= 0 && !R.started) { R.started = true; Sound.beep(880, 0.25); Sound.honk(0.12); }
}

/* Invio periodico del mio stato (circa 15 volte al secondo) */
function sendState(dt) {
  const p = me(); if (!p || !p.alive || !S.race.active) return;
  Net.stateTimer -= dt; if (Net.stateTimer > 0) return; Net.stateTimer = 0.08;
  netEmit({ t: 's', x: Math.round(p.x), y: Math.round(p.y), a: +p.rot.toFixed(2), hp: p.hp, tb: p.turboOn ? 1 : 0, sp: p.spinT > 0 ? 1 : 0, sk: p.skidT > 0 ? 1 : 0, iv: p.inv > 0 ? 1 : 0, sc: p.score });
}

/* =========================================================================
   9. RENDERING
   ========================================================================= */
const canvas = $('game'), ctx = canvas.getContext('2d');
let dpr = 1;
function onResize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr; canvas.height = H * dpr;
  // Suggerimento di rotazione su telefono in orizzontale troppo basso
  const land = window.innerWidth > window.innerHeight && window.innerHeight < 420 && isTouchDevice;
  $('rotate-hint').classList.toggle('hidden', !(land && S.screen === 'game' && false)); // in landscape il layout è comunque giocabile
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 200));

function drawWorld(c, t) {
  const D = distAt(Math.max(0, t)), seed = S.race.seed;
  // Erba a strisce che scorrono
  c.fillStyle = '#4fd23a'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#46c533';
  const per = 180; for (let y = -per + (D % per); y < H; y += per) c.fillRect(0, y, W, per / 2);
  // Scenario ai lati
  const slot = 170;
  for (let k = Math.floor((D - 260) / slot); k <= Math.floor((D + REF + 120) / slot); k++) {
    const sy = REF - (k * slot - D);
    for (let side = 0; side < 2; side++) {
      const h = hash2(k * 3 + side, seed), kind = h < 0.3 ? 0 : h < 0.5 ? 1 : h < 0.65 ? 2 : h < 0.75 ? 3 : 4;
      const x = side ? W - 36 : 36;
      c.save(); c.translate(x + (hash2(k, side + 9) - 0.5) * 8, sy + (hash2(k + 7, side) - 0.5) * 50); c.scale(0.95, 0.95); drawScenery(c, kind, t); c.restore();
    }
  }
  // Asfalto
  c.fillStyle = '#6b6b7b'; c.fillRect(ROAD_L, 0, ROAD_R - ROAD_L, H);
  // Crepe
  for (let r = Math.floor((D - 200) / ROW); r <= Math.floor((D + REF + 100) / ROW); r++) {
    if (hash2(r, seed + 3) > 0.5) continue;
    const sy = REF - (r * ROW - D), x = ROAD_L + 20 + hash2(r, 5) * (ROAD_R - ROAD_L - 40);
    ink(c, 2); c.strokeStyle = '#4a4a58'; c.beginPath(); c.moveTo(x, sy); c.lineTo(x + 10, sy + 12); c.lineTo(x + 2, sy + 22); c.lineTo(x + 12, sy + 34); c.stroke();
  }
  // Corsie tratteggiate
  c.fillStyle = '#fff'; ink(c, 1.5);
  const dp = 76; for (let i = 1; i < LANES; i++) for (let y = -dp + (D % dp); y < H; y += dp) { c.fillRect(ROAD_L + i * LANE_W - 3, y, 6, 38); c.strokeRect(ROAD_L + i * LANE_W - 3, y, 6, 38); }
  // Cordoli rosso/bianchi
  const cp = 60; let toggle = 0;
  for (let y = -cp * 2 + (D % (cp * 2)); y < H; y += cp, toggle++) {
    c.fillStyle = toggle % 2 ? '#fff' : '#ff4b3a';
    c.fillRect(ROAD_L - 12, y, 12, cp); c.fillRect(ROAD_R, y, 12, cp);
  }
  ink(c, 4); c.beginPath(); c.moveTo(ROAD_L - 12, 0); c.lineTo(ROAD_L - 12, H); c.moveTo(ROAD_L, 0); c.lineTo(ROAD_L, H);
  c.moveTo(ROAD_R, 0); c.lineTo(ROAD_R, H); c.moveTo(ROAD_R + 12, 0); c.lineTo(ROAD_R + 12, H); c.stroke();
}

function drawObjects(c, t) {
  const R = S.race, D = distAt(Math.max(0, t));
  const rMin = Math.floor((D - 220) / ROW), rMax = Math.floor((D + REF + 140) / ROW);
  // scie sotto a tutto
  for (const pu of R.puddles) { const sy = REF - (pu.z - D); c.save(); c.translate(pu.x, sy); drawPuddle(c, t, pu.seed); c.restore(); }
  const vans = [];
  for (let r = rMin; r <= rMax; r++) for (const o of getRow(r)) {
    if (R.taken.has(o.id)) continue;
    const ox = objX(o, t), sy = REF - (o.z - D);
    if (sy < -80 || sy > H + 80) continue;
    c.save(); c.translate(ox, sy);
    if (o.type === 'pothole') drawPothole(c, o.seed);
    else if (o.type === 'cone') drawCone(c);
    else if (o.type === 'donut') { c.translate(0, Math.sin(t * 4 + o.z) * 2); drawDonut(c, 13, t * 1.5 + o.z); }
    else if (o.type === 'crate') drawCrate(c, t + o.z);
    else if (o.type === 'van') { c.restore(); vans.push([o, ox, sy]); continue; }
    c.restore();
  }
  for (const [o, ox, sy] of vans) { c.save(); c.translate(ox, sy); c.rotate(Math.cos(t * 1.2 + o.phase) * 0.12); drawCarShape(c, 'enemy', t, o.color); c.restore(); }
  // ciambelle giganti in volo
  for (const d of R.donuts) { const sy = REF - (d.z0 + 780 * (t - d.t0) - D); c.save(); c.translate(d.x, sy); drawDonut(c, 26, t * 8, true); c.restore(); }
}

function drawPolice(c, t) {
  // auto che insegue dal basso
  const ch = chaserState(t);
  c.save(); c.translate(ch.x, ch.y); drawCarShape(c, 'police', t); c.restore();
  // passaggi veloci con avviso
  for (const sw of activeSweeps(t)) for (const l of sw.lanes) {
    const x = laneX(l);
    if (sw.warn) {
      const f = Math.floor(t * 8) % 2;
      c.fillStyle = f ? 'rgba(255,40,40,.35)' : 'rgba(40,100,255,.35)'; c.fillRect(x - LANE_W / 2 + 2, 0, LANE_W - 4, H);
      c.save(); c.translate(x, H - 150 + Math.sin(t * 14) * 4); ink(c, 4);
      c.fillStyle = '#ffd90f'; c.beginPath(); c.moveTo(0, -30); c.lineTo(30, 24); c.lineTo(-30, 24); c.closePath(); c.fill(); c.stroke();
      c.restore(); comicText(c, '!', x, H - 144, 34, '#111'); c.fillStyle = INK;
      comicText(c, 'POLIZIA!', x, H - 100, 14, '#fff');
    } else { c.save(); c.translate(x, sw.y); drawCarShape(c, 'police', t); c.restore(); }
  }
}

function drawPlayer(c, p, t, isMe) {
  if (!p.alive) return;
  const d = CARS[p.car], now = performance.now();
  const hop = p.hopT > 0 ? Math.sin(Math.PI * clamp(1 - p.hopT / HOP_TIME, 0, 1)) : 0;   // 0..1..0
  if (hop > 0) {                                                       // ombra che resta a terra
    c.save(); c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.ellipse(p.x, p.y + 6, d.w * 0.55 * (1 - hop * 0.2), d.h * 0.4 * (1 - hop * 0.2), 0, 0, 7); c.fill(); c.restore();
  }
  c.save(); c.translate(p.x, p.y - hop * 26); c.scale(1 + hop * 0.28, 1 + hop * 0.28);
  if (p.inv > 0 && Math.floor(now / 80) % 2) c.globalAlpha = 0.4;
  c.rotate(p.rot);
  if (p.turboOn) { // fiamme del turbo
    for (let i = 0; i < 2; i++) { ink(c, 3); c.fillStyle = i ? '#ffd90f' : '#ff6a00'; const L = 24 + Math.random() * 16 - i * 10;
      c.beginPath(); c.moveTo(-8 + i * 4, d.h / 2 - 2); c.lineTo(0, d.h / 2 + L); c.lineTo(8 - i * 4, d.h / 2 - 2); c.closePath(); c.fill(); c.stroke(); }
  }
  if (p.skidT > 0) { c.rotate(Math.sin(now / 50) * 0.18); }
  drawCarShape(c, p.car, t);
  c.restore();
  // nickname
  c.save(); c.font = `bold 12px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  c.strokeStyle = INK; c.lineWidth = 4; c.fillStyle = isMe ? '#ffd90f' : '#fff';
  const label = (isMe ? '▼ ' : '') + p.nick; c.strokeText(label, p.x, p.y + d.h / 2 + 14); c.fillText(label, p.x, p.y + d.h / 2 + 14); c.restore();
  // fumetto della chat
  if (p.bubble) {
    const rem = p.bubble.until - now; if (rem <= 0) p.bubble = null;
    else drawBubble(c, p.bubble.text, p.x, p.y - d.h / 2 - 4, clamp(rem / 300, 0, 1) * clamp((now - p.bubble.start) / 120, 0.2, 1));
  }
}

/* Nuvole di fumo nero che oscurano parzialmente lo schermo */
function drawSmokeOverlay(c, p, t) {
  if (p.smokeT <= 0) return;
  const k = clamp(Math.min(p.smokeT, 3 - p.smokeT + 0.3) / 0.8, 0, 1);
  for (let i = 0; i < 12; i++) {
    const bx = ((hash2(i, 1) * W + Math.sin(t * 0.8 + i) * 50) + W) % W, by = ((hash2(i, 2) * H * 0.9 + Math.cos(t * 0.6 + i * 2) * 40) + H) % H;
    const r = 90 + hash2(i, 3) * 90, g = c.createRadialGradient(bx, by, 0, bx, by, r);
    g.addColorStop(0, `rgba(10,10,10,${0.92 * k})`); g.addColorStop(0.65, `rgba(20,20,20,${0.7 * k})`); g.addColorStop(1, 'rgba(20,20,20,0)');
    c.fillStyle = g; c.beginPath(); c.arc(bx, by, r, 0, 7); c.fill();
  }
}

function drawParticles(c) {
  for (const q of particles) {
    const a = clamp(q.life / q.max, 0, 1);
    if (q.type === 't') comicText(c, q.text, q.x, q.y, q.size, q.color, Math.min(1, a * 2));
    else { c.globalAlpha = a; c.fillStyle = q.color; c.beginPath(); c.arc(q.x, q.y, q.size * (q.color === '#222' || q.color === '#2a2a2a' ? 1.3 - a * 0.3 : a), 0, 7); c.fill(); c.globalAlpha = 1; }
  }
}

function drawHUD(c, t) {
  const p = me(); if (!p) return;
  // barra in alto
  ink(c, 3.5); c.fillStyle = '#ffd90f'; rr(c, 6, 6, 200, 62, 12); c.fill(); c.stroke();
  c.fillStyle = INK; c.font = `900 22px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
  c.fillText(String(p.score).padStart(5, '0'), 14, 22);
  c.font = `bold 11px ${FONT}`; c.fillText('PUNTI', 108, 24);
  for (let i = 0; i < 3; i++) { c.save(); c.translate(24 + i * 26, 50); c.globalAlpha = i < p.hp ? 1 : 0.25; drawDonut(c, 9, 0, false); c.restore(); }
  // turbo
  c.fillStyle = '#fff'; rr(c, 100, 42, 98, 16, 6); c.fill(); c.stroke();
  c.fillStyle = p.turboOn ? '#ff5b1f' : '#ff9a1f'; rr(c, 102, 44, Math.max(0, 94 * p.turbo / 100), 12, 4); c.fill();
  c.fillStyle = INK; c.font = `bold 10px ${FONT}`; c.textAlign = 'center'; c.fillText('TURBO', 149, 51);
  // oggetto
  const ix = 214; ink(c, 3.5); c.fillStyle = p.item ? '#fff' : 'rgba(255,255,255,.5)'; rr(c, ix, 6, 62, 62, 12); c.fill(); c.stroke();
  if (p.item) { c.save(); c.translate(ix + 31, 34); drawItemIcon(c, p.item, 22); c.restore(); c.fillStyle = INK; c.font = `bold 10px ${FONT}`; c.textAlign = 'center'; c.fillText(isTouchDevice ? 'USA!' : '[E]', ix + 31, 61); }
  else { c.fillStyle = 'rgba(0,0,0,.35)'; c.font = `bold 11px ${FONT}`; c.textAlign = 'center'; c.fillText('vuoto', ix + 31, 37); }
  // sopravvissuti
  const alive = [...S.players.values()].filter(q => q.alive).length;
  c.fillStyle = '#fff'; rr(c, ix + 70, 6, 56, 26, 10); c.fill(); c.stroke();
  c.fillStyle = INK; c.font = `bold 13px ${FONT}`; c.textAlign = 'center'; c.fillText('🚗 ' + alive + '/' + S.players.size, ix + 98, 20);
  // conto alla rovescia
  if (t < 0) { const n = Math.ceil(-t); if (n <= 3) comicText(c, String(n), W / 2, H / 2 - 40, 120, '#ffd90f'); else comicText(c, 'PRONTI?', W / 2, H / 2 - 40, 56, '#fff'); }
  else if (t < 1.2) comicText(c, 'VIA!', W / 2, H / 2 - 40, 90, '#7bff2e', 1 - t / 1.2);
  // eliminato
  if (!p.alive) {
    ink(c, 4); c.fillStyle = 'rgba(255,255,255,.92)'; rr(c, 40, 300, W - 80, 120, 18); c.fill(); c.stroke();
    comicText(c, p.deathReason || 'Eliminato!', W / 2, 340, 34, '#ff4b3a');
    c.fillStyle = INK; c.font = `bold 15px ${FONT}`; c.textAlign = 'center'; c.fillText('Punti: ' + p.score + '  ·  Aspetto gli altri…', W / 2, 385);
  }
}

function render(t) {
  const c = ctx, p = me(); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.save();
  if (p && p.shake > 0) c.translate((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
  drawWorld(c, t); drawObjects(c, t);
  drawPolice(c, t);
  for (const q of S.players.values()) if (q.id !== S.myId) drawPlayer(c, q, t, false);
  if (p) drawPlayer(c, p, t, true);
  drawParticles(c);
  c.restore();
  if (p) drawSmokeOverlay(c, p, t);
  drawHUD(c, t);
}

/* ---- Ciclo principale ---- */
let lastFrame = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
  if (S.screen !== 'game' || !S.race) return;
  const t = gameTime();
  if (t >= 0 && S.race.active) updateMe(dt, t);
  updateWorld(dt, t);
  if (t >= 0) sendState(dt);
  render(t);
}

/* =========================================================================
   10. INPUT - tastiera, pulsanti touch e guida a trascinamento
   ========================================================================= */
const kb = {}, vk = {};
const inp = k => !!(kb[k] || vk[k]);
const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', Space: 'turbo' };

window.addEventListener('keydown', e => {
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (S.screen === 'game' && (KEYMAP[e.code] || e.code === 'Enter')) e.preventDefault();
  Sound.init();
  if (KEYMAP[e.code]) kb[KEYMAP[e.code]] = true;
  if (e.repeat) return;
  if (S.screen === 'game') {
    if (e.code === 'KeyE' || e.code === 'Enter') useItem();
    if (e.code === 'KeyH') honk();
  }
  if ((S.screen === 'game' || S.screen === 'lobby') && /^Digit[1-6]$/.test(e.code)) sendChat(+e.code.slice(5) - 1);
});
window.addEventListener('keyup', e => { if (KEYMAP[e.code]) kb[KEYMAP[e.code]] = false; });
window.addEventListener('blur', () => { for (const k in kb) kb[k] = false; for (const k in vk) vk[k] = false; });

/* Pulsanti touch a pressione continua (frecce, turbo) */
document.querySelectorAll('.tb[data-k]').forEach(b => {
  const k = b.dataset.k;
  const on = e => { e.preventDefault(); Sound.init(); vk[k] = true; b.classList.add('on'); try { b.setPointerCapture(e.pointerId); } catch (x) { /* ok */ } };
  const off = e => { e.preventDefault(); vk[k] = false; b.classList.remove('on'); };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off);
  b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
  b.addEventListener('contextmenu', e => e.preventDefault());
});
function tap(id, fn) { $(id).addEventListener('pointerdown', e => { e.preventDefault(); Sound.init(); fn(); }); $(id).addEventListener('contextmenu', e => e.preventDefault()); }
tap('tb-item', () => useItem());
tap('tb-honk', () => honk());
tap('tb-chat', () => $('chat-game-touch').classList.toggle('hidden'));

/* Guida a trascinamento: trascina il dito sul canvas, l'auto segue la direzione.
   Il "joystick" è flottante: la sua origine segue il dito se si allontana troppo. */
const drag = { active: false, id: null, ox: 0, oy: 0, ax: 0, ay: 0 };
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  Sound.init(); drag.active = true; drag.id = e.pointerId; drag.ox = e.clientX; drag.oy = e.clientY; drag.ax = drag.ay = 0;
  try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* ok */ }
  $('chat-game-touch').classList.add('hidden');
});
canvas.addEventListener('pointermove', e => {
  if (!drag.active || e.pointerId !== drag.id) return;
  let dx = e.clientX - drag.ox, dy = e.clientY - drag.oy; const R = 70, m = Math.hypot(dx, dy);
  if (m > R) { drag.ox += dx * (m - R) / m; drag.oy += dy * (m - R) / m; dx = e.clientX - drag.ox; dy = e.clientY - drag.oy; }
  const dead = 6; // zona morta
  drag.ax = Math.abs(dx) < dead ? 0 : clamp(dx / 38, -1, 1); drag.ay = Math.abs(dy) < dead ? 0 : clamp(dy / 38, -1, 1);
});
const dragEnd = e => { if (e.pointerId === drag.id) { drag.active = false; drag.ax = drag.ay = 0; } };
canvas.addEventListener('pointerup', dragEnd); canvas.addEventListener('pointercancel', dragEnd);
// Impedisce scroll/zoom/menu contestuale durante il gioco
['touchmove', 'gesturestart'].forEach(ev => document.addEventListener(ev, e => { if (S.screen === 'game') e.preventDefault(); }, { passive: false }));
document.addEventListener('contextmenu', e => { if (S.screen === 'game') e.preventDefault(); });

/* Audio e schermo intero */
$('btn-mute').addEventListener('click', () => { Sound.init(); Sound.setMuted(!Sound.isMuted()); $('btn-mute').textContent = Sound.isMuted() ? '🔇' : '🔊'; });
$('btn-full').addEventListener('click', () => {
  const el = document.documentElement;
  try { if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen(); } catch (e) { /* non supportato (es. iPhone) */ }
});

/* Mantiene lo schermo acceso durante la gara (dove supportato) */
let wakeLock = null;
async function keepAwake() { try { if (navigator.wakeLock && S.screen === 'game') wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* ignora */ } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  keepAwake();
  if (!Net.clients.length || !S.myId) return;
  if (!S.isHost) { Net.hostSeen = performance.now(); if (S.screen === 'lobby') pub({ t: 'join', nick: S.nick, car: S.car }); }   // dopo una pausa dò tempo all'host
});

/* =========================================================================
   11. AVVIO - menu, lobby, pulsanti
   ========================================================================= */
function buildCarPicker() {
  const box = $('car-picker'); box.textContent = '';
  CAR_KEYS.forEach(k => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'car-card' + (k === S.car ? ' sel' : ''); b.dataset.car = k;
    const cv = document.createElement('canvas'); cv.width = 84; cv.height = 112; drawCarPreview(cv, k);
    const nm = document.createElement('div'); nm.textContent = CARS[k].name;
    b.append(cv, nm);
    b.addEventListener('click', () => { S.car = k; safeStore('sc_car', k); box.querySelectorAll('.car-card').forEach(x => x.classList.toggle('sel', x.dataset.car === k)); Sound.init(); Sound.honk(0.08); });
    box.appendChild(b);
  });
}
function readNick() { S.nick = cleanNick($('nick').value); $('nick').value = S.nick; safeStore('sc_nick', S.nick); return S.nick; }

const cleanCode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
$('btn-create').addEventListener('click', () => {
  Sound.init(); readNick();
  const custom = cleanCode($('room-name').value); $('room-name').value = custom;
  if (custom && custom.length < 3) { setMsg('menu-msg', 'Il codice scelto da te deve avere da 3 a 12 lettere o numeri (oppure lascialo vuoto).'); return; }
  safeStore('sc_room', custom); createRoom(0, custom);
});
$('room-name').addEventListener('input', e => { e.target.value = cleanCode(e.target.value); });
$('btn-join').addEventListener('click', () => { Sound.init(); readNick(); joinRoom($('join-code').value); });
$('join-code').addEventListener('input', e => { e.target.value = cleanCode(e.target.value); });
$('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });
$('btn-leave').addEventListener('click', () => toMenu());
$('btn-exit').addEventListener('click', () => toMenu());
$('btn-start').addEventListener('click', () => { Sound.init(); hostStartRace(); keepAwake(); });
$('btn-again').addEventListener('click', () => { Sound.init(); hostStartRace(); });
/* Invita: apre il menu di condivisione del telefono (WhatsApp ecc.) con il link già pronto */
$('btn-invite').addEventListener('click', () => {
  const url = location.origin + location.pathname + '?r=' + S.roomCode;
  const text = 'Vieni a giocare a Springfield Chaos! Codice stanza: ' + S.roomCode;
  if (navigator.share) navigator.share({ title: 'Springfield Chaos', text, url }).catch(() => { /* annullato */ });
  else fallbackCopy(text + ' ' + url, () => setMsg('lobby-msg', 'Link copiato: incollalo ai tuoi amici.', true));
});
$('btn-copy').addEventListener('click', () => {
  const code = S.roomCode, done = () => { setMsg('lobby-msg', 'Codice copiato: ' + code, true); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, () => fallbackCopy(code, done));
  else fallbackCopy(code, done);
});
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { /* ignora */ } ta.remove();
}

/* ---- Diagnosi della connessione: prova ogni server di collegamento ---- */
async function runDiagnostics() {
  const out = $('diag-out'), btn = $('btn-diag'); out.textContent = ''; btn.disabled = true;
  const line = (ok, text) => { const li = document.createElement('li'); li.textContent = (ok === null ? 'ℹ️ ' : ok ? '✅ ' : '❌ ') + text; out.appendChild(li); };
  try {
    if (typeof mqtt === 'undefined') { line(false, 'La libreria di rete non si è caricata (internet assente o bloccata da un ad-blocker).'); return; }
    line(true, 'Libreria di rete caricata.');
    line(null, 'Provo i server di collegamento, ci vogliono alcuni secondi…');
    const res = await Promise.all(brokerList().map(async url => {
      const t0 = performance.now();
      try {
        const c = await mqttOpen(url, { clientId: 'sc-test-' + newId(), reconnectPeriod: 0, connectTimeout: 6000 }, 7000); const ms = Math.round(performance.now() - t0);
        const topic = TOPIC_ROOT + 'test/' + newId();                      // provo davvero a mandare e ricevere un messaggio
        const echo = await new Promise(res => { const to = setTimeout(() => res(false), 4000); c.on('message', t => { if (t === topic) { clearTimeout(to); res(true); } }); c.subscribe(topic, { qos: 0 }, () => c.publish(topic, 'x', { qos: 0 })); });
        c.end(true); return { url, ok: true, ms, echo };
      } catch (e) { return { url, ok: false }; }
    }));
    let okN = 0;
    for (const r of res) {
      let host = r.url; try { host = new URL(r.url).hostname; } catch (e) { /* ignora */ }
      if (r.ok && r.echo) okN++;
      line(r.ok && r.echo, host + (!r.ok ? ' NON raggiungibile' : r.echo ? ' funziona (' + r.ms + ' ms)' : ' si collega ma NON scambia messaggi'));
    }
    if (!okN) line(false, 'Nessun server raggiungibile: la rete, una VPN o un ad-blocker blocca le connessioni sicure (WebSocket). Prova a disattivarli o a cambiare rete (es. dati mobili).');
    else line(true, okN + ' su ' + res.length + ' raggiungibili: puoi giocare anche da reti diverse.');
  } finally { btn.disabled = false; }
}
$('btn-diag').addEventListener('click', runDiagnostics);

/* Avvio: ripristina nick/auto, costruisce chat, legge ?r=CODICE dall'indirizzo */
(function init() {
  /* Controllo versione: se index.html e game.js non sono della stessa versione, avvisa */
  const GAME_VERSION = '7';
  try {
    const meta = document.querySelector('meta[name="sc-version"]');
    $('ver').textContent = 'Versione ' + GAME_VERSION;
    if (!meta || meta.content !== GAME_VERSION) setMsg('menu-msg', 'Attenzione: i file del gioco non sono tutti aggiornati. Carica su GitHub game.js, index.html e style.css dello stesso invio e ricarica la pagina.');
  } catch (e) { /* ignora */ }
  S.nick = cleanNick(safeStore('sc_nick') || ''); if (safeStore('sc_nick')) $('nick').value = S.nick;
  const car = safeStore('sc_car'); if (CARS[car]) S.car = car;
  buildCarPicker();
  buildChat($('chat-lobby')); buildChat($('chat-game-side')); buildChat($('chat-game-touch'));
  const savedRoom = safeStore('sc_room'); if (savedRoom) $('room-name').value = cleanCode(savedRoom);
  try { const r = new URLSearchParams(location.search).get('r'); if (r) $('join-code').value = cleanCode(r); } catch (e) { /* ignora */ }
  if (isTouchDevice) document.body.classList.add('force-touch');
  requestAnimationFrame(loop);
})();
