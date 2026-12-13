// Emberfall sound: every effect is synthesized with Web Audio — no audio files, works offline.
let ctx = null;
let muted = false;
let padNodes = null;

export function setMuted(m) { muted = m; if (m) stopPad(); }
export function isMuted() { return muted; }

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.16, slideTo = null, delay = 0) {
  if (muted) return;
  try {
    const a = ac(), t = a.currentTime + delay;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { /* audio is decoration; never break the game for it */ }
}

function noise(dur, gain = 0.2, freq = 900, delay = 0) {
  if (muted) return;
  try {
    const a = ac(), t = a.currentTime + delay;
    const len = Math.max(1, (a.sampleRate * dur) | 0);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
    const g = a.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
  } catch (e) { /* ignore */ }
}

export const sfx = {
  click()  { tone(660, 0.07, 'triangle', 0.1); },
  card()   { noise(0.12, 0.12, 2400); tone(520, 0.1, 'triangle', 0.08, 760); },
  hit()    { noise(0.16, 0.3, 700); tone(160, 0.18, 'sawtooth', 0.14, 60); },
  bigHit() { noise(0.3, 0.4, 420); tone(110, 0.34, 'sawtooth', 0.2, 42); },
  block()  { tone(300, 0.14, 'square', 0.07, 210); noise(0.08, 0.1, 1600); },
  hurt()   { tone(220, 0.22, 'sawtooth', 0.16, 90); },
  poison() { tone(880, 0.3, 'sine', 0.1, 300); noise(0.2, 0.08, 3000); },
  coin()   { tone(1320, 0.09, 'square', 0.07); tone(1760, 0.16, 'square', 0.07, null, 0.08); },
  power()  { tone(392, 0.3, 'triangle', 0.14); tone(587, 0.34, 'triangle', 0.14, null, 0.12);
             tone(784, 0.44, 'triangle', 0.14, null, 0.24); },
  death()  { tone(320, 0.6, 'sawtooth', 0.14, 40); noise(0.5, 0.18, 300); },
  win()    { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.42, 'triangle', 0.15, null, i * 0.14)); },
  lose()   { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.5, 'triangle', 0.14, null, i * 0.2)); },
  turn()   { tone(440, 0.1, 'triangle', 0.09, 560); },
};

// A quiet two-oscillator drone under the run; started on first user gesture.
export function startPad() {
  if (muted || padNodes) return;
  try {
    const a = ac();
    const g = a.createGain(); g.gain.value = 0.028; g.connect(a.destination);
    const o1 = a.createOscillator(); o1.type = 'sine'; o1.frequency.value = 110;
    const o2 = a.createOscillator(); o2.type = 'sine'; o2.frequency.value = 164.8;
    const lfo = a.createOscillator(); lfo.frequency.value = 0.07;
    const lg = a.createGain(); lg.gain.value = 0.012;
    lfo.connect(lg).connect(g.gain);
    o1.connect(g); o2.connect(g);
    o1.start(); o2.start(); lfo.start();
    padNodes = { o1, o2, lfo, g };
  } catch (e) { /* ignore */ }
}
export function stopPad() {
  if (!padNodes) return;
  try { padNodes.o1.stop(); padNodes.o2.stop(); padNodes.lfo.stop(); padNodes.g.disconnect(); } catch (e) {}
  padNodes = null;
}
