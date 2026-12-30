import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORDS, LOOP, MOTIF, SCENES, TUNE, VOICES, createMusic } from '../js/music.js';

test('曲子：旋律 32 小節、緊張版動機 16 小節，沒有任何兩小節相同', () => {
  assert.deepEqual([TUNE.length, new Set(TUNE.map(String)).size], [32, 32]);
  assert.deepEqual([MOTIF.length, new Set(MOTIF.map(String)).size], [16, 16]);
  [...TUNE, ...MOTIF].forEach((bar) => assert.ok(bar.length === 8 && bar.every((m) => m === 0 || (m >= 62 && m <= 86))));
  assert.equal(CHORDS.length, 16);
  assert.ok(Math.abs(LOOP - 76.8) < 1e-9);
});

// 用自相關找出週期，換算和標準音高差幾音分
function cents({ data, rate }, midi) {
  const want = (32000 * rate) / (440 * 2 ** ((midi - 69) / 12));
  let best = [0, -Infinity];
  const score = (one) => {
    const lag = one * 8; // 拉長 8 個週期，內插造成的偏差才不影響結果
    let s = 0;
    const k = Math.floor(lag);
    const f = lag - k;
    for (let i = 1500; i < 5500; i += 1) s += data[i] * (data[i + k] * (1 - f) + data[i + k + 1] * f);
    return s;
  };
  for (let lag = want * 0.965; lag < want * 1.035; lag += want / 4000) { const s = score(lag); if (s > best[1]) best = [lag, s]; }
  return 1200 * Math.log2(want / best[0]);
}
test('音準：撥弦、木琴、貝斯每個用到的音，誤差在 6 音分內', () => {
  const used = { pluck: new Set(CHORDS.flatMap(([c]) => c)), mallet: new Set([...TUNE, ...MOTIF].flat().filter(Boolean)), bass: new Set(CHORDS.map(([, r]) => r)) };
  for (const [kind, notes] of Object.entries(used)) {
    for (const midi of notes) assert.ok(Math.abs(cents(VOICES[kind](midi), midi)) < 6, `${kind} ${midi}：${cents(VOICES[kind](midi), midi).toFixed(1)}`);
  }
});

// 只記錄排程的假音訊環境
function fake() {
  const started = [];
  const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = (x = {}) => ({ connect: (n) => n, disconnect() {}, gain: param(), pan: param(), delayTime: param(), frequency: param(), playbackRate: param(), ...x });
  return {
    started,
    createGain: () => node(), createDelay: () => node(), createBiquadFilter: () => node(), createStereoPanner: () => node(),
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => { const n = node({ start(at) { started.push(at); }, stop() {} }); return n; },
  };
}
test('排程：只排到指定時間；換情境照樣在拍子上；分頁停很久不會一口氣補彈', () => {
  for (const name of SCENES) {
    const ctx = fake();
    const m = createMusic(ctx, {});
    m.scene(name);
    m.start(1);
    m.pump(3.4);
    assert.ok(ctx.started.length > 5 && Math.max(...ctx.started) < 3.45, name);
  }
  const ctx = fake();
  const m = createMusic(ctx, {});
  m.start(0);
  m.pump(2);
  m.scene('tense');
  m.pump(6);
  // 每個音都落在十六分音符的格子上，容許搖擺的 0.028 秒
  ctx.started.forEach((t) => { const off = t % 0.15; assert.ok(off < 0.03 || off > 0.149, `${t}`); });
  assert.equal(m.stats().scene, 'tense');
  const before = ctx.started.length;
  m.catchUp(600);
  m.pump(600.5);
  assert.ok(ctx.started.length - before < 40 && ctx.started.slice(before).every((t) => t >= 600));
  m.stop(601);
  m.pump(700);
  assert.equal(ctx.started.length - before < 40, true);
});
