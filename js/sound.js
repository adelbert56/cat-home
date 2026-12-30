// 聲音總管：音效與背景音樂各有開關，都用 Web Audio 即時合成，不下載檔案。選擇會記住。
import { createMusic } from './music.js';

const KEYS = { sfx: 'ladderdraw:sound', music: 'ladderdraw:music' };
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const prefs = { sfx: read(KEYS.sfx) === 'on' };
// 以前就開著音效的人，音樂也預設開；第一次來的人兩個都關
prefs.music = (read(KEYS.music) ?? (prefs.sfx ? 'on' : 'off')) === 'on';
const AHEAD = 0.5; // 先排好這麼多秒的音
let ctx = null;
let out = null; // 音效的進口
let mix = null; // 音樂與音效會合的地方
let music = null;
let scene = 'calm';
let timer = 0;
let tell = () => {};

const wanted = () => prefs.sfx || prefs.music;
export const soundPrefs = () => ({ ...prefs });
/** off 都關著；locked 開著但瀏覽器還在等使用者碰畫面；on 真的有聲音 */
export const soundState = () => (!wanted() ? 'off' : ctx?.state === 'running' ? 'on' : 'locked');
export const onSound = (run) => { tell = run; };

function build() {
  ctx = new AudioContext();
  out = ctx.createDynamicsCompressor();
  const master = ctx.createGain();
  master.gain.value = 1;
  mix = ctx.createGain();
  mix.connect(ctx.destination);
  out.connect(master).connect(mix);
  ctx.onstatechange = () => { drive(); tell(); };
}
// 讓「想要的」與「正在放的」一致。排程看的是音訊時鐘，每 0.2 秒補一點，不跟著畫面更新跑。
function drive() {
  const go = prefs.music && ctx?.state === 'running' && !document.hidden;
  if (go) {
    music ??= createMusic(ctx, mix);
    music.scene(scene);
    music.start(ctx.currentTime + 0.06);
    if (!timer) timer = setInterval(beat, 200);
    beat();
  } else {
    clearInterval(timer);
    timer = 0;
    if (!prefs.music) music?.stop(ctx.currentTime);
  }
}
function beat() {
  music.catchUp(ctx.currentTime);
  music.pump(ctx.currentTime + AHEAD);
}
// 瀏覽器要使用者碰過畫面才准發聲，所以每次碰到都試一次
function wake() {
  if (!wanted() || document.hidden || typeof AudioContext === 'undefined') return;
  if (!ctx) build();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) addEventListener(type, wake);
// 切到別的分頁或鎖螢幕就停在原地，回來從同一個地方接著放
document.addEventListener('visibilitychange', () => {
  if (document.hidden) ctx?.suspend().catch(() => {});
  else wake();
  if (ctx) drive();
});

function set(kind, on) {
  prefs[kind] = on;
  try { localStorage.setItem(KEYS[kind], on ? 'on' : 'off'); } catch { /* 存不了就只記到關掉分頁 */ }
  wake();
  if (ctx) drive();
  // 兩個都關就讓音訊裝置休息，先等音樂淡出
  if (!wanted()) setTimeout(() => { if (!wanted()) ctx?.suspend().catch(() => {}); }, 700);
  tell();
}
export const setMusic = (on) => set('music', on);
export const setSfx = (on) => set('sfx', on);
/** 換音樂情境：calm、play、tense。同一個名字重複叫沒有影響 */
export function setScene(name) {
  scene = name;
  music?.scene(name);
}
/** 測試用：可以接一個量表在總輸出上 */
export function probe() {
  return { ctx, mix, stats: music?.stats() ?? null, state: soundState() };
}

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
  tone('sawtooth', [pitch, pitch * 1.55, pitch * 1.35, pitch * 0.85], length, 0.3);
  tone('sine', [pitch * 2, pitch * 3.1, pitch * 2.6, pitch * 1.7], length, 0.18);
};

const SOUNDS = {
  meow: () => meow(430),
  taunt: () => { meow(300, 0.22); setTimeout(() => prefs.sfx && meow(360, 0.3), 200); },
  beg: () => meow(620, 0.7),
  clap: () => [0, 0.14, 0.28].forEach((d) => noise(0.08, 3800, 0.5, d)),
  shock: () => meow(760, 0.25),
  plank: () => { noise(0.09, 900, 0.8); tone('triangle', [210, 120], 0.12, 0.4); },
  crack: () => { noise(0.22, 1800, 0.7); tone('square', [180, 60], 0.2, 0.1); },
  punch: () => { noise(0.16, 700, 1); tone('sine', [170, 45], 0.22, 0.8); },
  door: () => { tone('sawtooth', [95, 130, 100], 0.28, 0.12); tone('sine', [780, 775], 0.5, 0.3, 0.22); },
  tick: () => tone('square', [880, 870], 0.07, 0.22),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', [f, f], 0.3, 0.25, i * 0.11)),
  lose: () => [392, 349, 294].forEach((f, i) => tone('triangle', [f, f * 0.98], 0.34, 0.2, i * 0.18)),
};
export function play(name) {
  if (!prefs.sfx || document.hidden || ctx?.state !== 'running') return;
  music?.dip(ctx.currentTime);
  SOUNDS[name]?.();
}
