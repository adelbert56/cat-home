// 把三種情境各輸出 40 秒的 wav，並量音量、爆音、靜音與循環接縫。
// 用法：node tests/music-render.mjs <輸出資料夾>
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';

const OUT = process.argv[2] ?? 'music';
const RATE = 44100;
mkdirSync(OUT, { recursive: true });
const site = await serve(0);
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const page = await browser.newPage();
await page.goto(site.url);

// plan：{ 秒數: 情境 }，離線合成後以 16 位元傳回
const render = async (seconds, plan) => {
  const text = await page.evaluate(async ([length, cues, rate]) => {
    const { createMusic } = await import('./js/music.js');
    const ctx = new OfflineAudioContext(2, length * rate, rate);
    const music = createMusic(ctx, ctx.destination);
    music.scene(cues[0]);
    music.start(0);
    for (const [at, name] of Object.entries(cues).map(([a, b]) => [Number(a), b]).sort((a, b) => a[0] - b[0])) { music.pump(at); music.scene(name); }
    music.pump(length);
    const audio = await ctx.startRendering();
    const [l, r] = [audio.getChannelData(0), audio.getChannelData(1)];
    const bytes = new Uint8Array(new Float32Array([...[l, r]].flatMap((x) => Array.from(x))).buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }, [seconds, plan, RATE]);
  const buf = Buffer.from(text, 'base64');
  const all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return [all.subarray(0, all.length / 2), all.subarray(all.length / 2)];
};
function wav(file, [l, r]) {
  const data = Buffer.alloc(44 + l.length * 4);
  data.write('RIFF', 0); data.writeUInt32LE(36 + l.length * 4, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22); data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(l.length * 4, 40);
  for (let i = 0; i < l.length; i += 1) [l, r].forEach((x, k) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 4 + k * 2));
  writeFileSync(file, data);
}
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
const rms = ([l, r], from, to) => { let s = 0; const [a, b] = [Math.floor(from * RATE), Math.floor(to * RATE)]; for (let i = a; i < b; i += 1) s += (l[i] ** 2 + r[i] ** 2) / 2; return Math.sqrt(s / (b - a)); };
// 相鄰取樣點的最大跳動，喀聲會是很大的一跳
const jump = ([l, r], from, to) => { let top = 0; for (let i = Math.max(1, Math.floor(from * RATE)); i < to * RATE; i += 1) top = Math.max(top, Math.abs(l[i] - l[i - 1]), Math.abs(r[i] - r[i - 1])); return top; };
function measure(audio, seconds) {
  let peak = 0;
  let clipped = 0;
  for (const c of audio) for (const x of c) { peak = Math.max(peak, Math.abs(x)); if (Math.abs(x) >= 0.999) clipped += 1; }
  let quiet = Infinity;
  for (let t = 0.3; t + 0.5 <= seconds; t += 0.1) quiet = Math.min(quiet, db(rms(audio, t, t + 0.5)));
  return { peak: db(peak), mean: db(rms(audio, 0, seconds)), clipped, quiet };
}

const { LOOP } = await page.evaluate(async () => ({ LOOP: (await import('./js/music.js')).LOOP }));
let ok = true;
const f = (x) => x.toFixed(1);
for (const name of ['calm', 'play', 'tense']) {
  const audio = await render(40, { 0: name });
  wav(`${OUT}/${name}.wav`, audio);
  const m = measure(audio, 40);
  // 循環接縫：多輸出一輪，比較接縫前後各 1 小節，並和曲中其他小節線比
  const long = await render(Math.ceil(LOOP + 6), { 0: name });
  const at = (t) => db(rms(long, t, t + 2.4)) - db(rms(long, t - 2.4, t));
  const others = Array.from({ length: 28 }, (_, i) => Math.abs(at((i + 2) * 2.4)));
  const seam = at(LOOP);
  const good = m.clipped === 0 && m.peak < -3 && m.quiet > -50 && Math.abs(seam) <= Math.max(...others) + 0.5;
  ok &&= good;
  console.log(`${name}：峰值 ${f(m.peak)} dBFS，平均 ${f(m.mean)} dBFS，爆音 ${m.clipped} 個取樣點，最安靜的半秒 ${f(m.quiet)} dBFS；`
    + `循環接縫（${f(LOOP)} 秒處）前後差 ${f(seam)} dB（曲中小節間差 ${f(Math.min(...others))} 到 ${f(Math.max(...others))} dB），接縫 0.1 秒內最大跳動 ${jump(long, LOOP - 0.05, LOOP + 0.05).toFixed(3)}，全曲最大 ${jump(long, 0, LOOP).toFixed(3)}${good ? '' : '  不合格'}`);
}
const plan = { 0: 'calm', 8: 'play', 16: 'tense', 24: 'play', 32: 'calm' };
const mix = await render(40, plan);
wav(`${OUT}/switch.wav`, mix);
const m = measure(mix, 40);
let dip = Infinity;
for (const t of [8, 16, 24, 32]) for (let x = t; x < t + 2; x += 0.1) dip = Math.min(dip, db(rms(mix, x, x + 0.5)));
ok &&= m.clipped === 0 && dip > -45;
console.log(`switch（依序換 5 次情境）：峰值 ${f(m.peak)} dBFS，爆音 ${m.clipped}，換情境後 2 秒內最安靜的半秒 ${f(dip)} dBFS`);
await browser.close();
site.close();
process.exitCode = ok ? 0 : 1;
