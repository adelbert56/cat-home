// 音效：全部用 Web Audio 即時合成，不下載檔案。預設關閉，選擇會記住。
const KEY = 'ladderdraw:sound';
let ctx = null;
let out = null;
let on = false;
try { on = localStorage.getItem(KEY) === 'on'; } catch { /* 存不了就每次都從關閉開始 */ }

// 瀏覽器要使用者碰過畫面才准發聲
function wake() {
  if (!on || typeof AudioContext === 'undefined') return;
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createDynamicsCompressor();
    const master = ctx.createGain();
    master.gain.value = 0.5;
    out.connect(master).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

export const soundOn = () => on;
export function setSound(next) {
  on = next;
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* 同上 */ }
  if (on) wake(); else ctx?.suspend().catch(() => {});
}
addEventListener('pointerdown', wake);
addEventListener('keydown', wake);

// 一個音：頻率沿著 path 滑過去，音量快起慢收
function tone(type, path, length, volume, delay = 0) {
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(path[0], t);
  path.slice(1).forEach((f, i) => osc.frequency.exponentialRampToValueAtTime(f, t + (length * (i + 1)) / (path.length - 1)));
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.03, length / 4));
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(out);
  osc.start(t);
  osc.stop(t + length + 0.02);
}
function noise(length, cutoff, volume, delay = 0) {
  const t = ctx.currentTime + delay;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  src.buffer = buffer;
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(out);
  src.start(t);
}
const meow = (pitch, length = 0.42) => {
  tone('sawtooth', [pitch, pitch * 1.55, pitch * 1.35, pitch * 0.85], length, 0.16);
  tone('sine', [pitch * 2, pitch * 3.1, pitch * 2.6, pitch * 1.7], length, 0.1);
};

const SOUNDS = {
  meow: () => meow(430),
  taunt: () => { meow(300, 0.22); setTimeout(() => ctx && on && meow(360, 0.3), 200); },
  beg: () => meow(620, 0.7),
  clap: () => [0, 0.14, 0.28].forEach((d) => noise(0.08, 3800, 0.5, d)),
  shock: () => meow(760, 0.25),
  plank: () => { noise(0.09, 900, 0.8); tone('triangle', [210, 120], 0.12, 0.4); },
  crack: () => { noise(0.22, 1800, 0.7); tone('square', [180, 60], 0.2, 0.1); },
  punch: () => { noise(0.16, 700, 1); tone('sine', [170, 45], 0.22, 0.8); },
  door: () => { tone('sawtooth', [95, 130, 100], 0.28, 0.07); tone('sine', [780, 775], 0.5, 0.16, 0.22); },
  tick: () => tone('square', [880, 870], 0.06, 0.08),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', [f, f], 0.3, 0.25, i * 0.11)),
  lose: () => [392, 349, 294].forEach((f, i) => tone('triangle', [f, f * 0.98], 0.34, 0.2, i * 0.18)),
};
export function play(name) {
  if (!on || document.hidden || ctx?.state !== 'running') return;
  SOUNDS[name]?.();
}
