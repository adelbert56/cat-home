// 最忙的一秒：每個人每個階段都同時按，還一直連按嗆聲，任一秒收發都要低於 100 則。
// 亂數固定成種子，結果可以重現。預設只跑曾經出事的幾局；要大量跑時：
//   SEEDS=0-200 node --test tests/peak.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules } from '../js/games/wits/rules.js';
import { makeRng } from '../js/fair.js';
import { world } from './sim.mjs';
import { randomActs } from './wits-bot.mjs';

// 房間程式用的瀏覽器亂數也換成種子，跑完還原
function seeded(seed, run) {
  const real = [crypto.getRandomValues, Math.random];
  let x = seed >>> 0;
  const next = () => {
    x = (x + 0x6D2B79F5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i += 1) a[i] = next(); return a; };
  Math.random = () => next() / 2 ** 32;
  try { return run(); } finally { [crypto.getRandomValues, Math.random] = real; }
}

const game = (n, seed) => seeded(seed, () => {
  const w = world({ rules });
  const all = w.party(n, { skew: Array.from({ length: n }, (_, i) => (i % 3 - 1) * 70000) });
  const sent = [];
  w.tamper = (m) => { sent.push([w.t, m.t]); return m; };
  all[0].room.begin();
  const start = w.t;
  const rng = makeRng(`peak${seed}`);
  const did = new Set();
  w.until(() => {
    for (const { id, room: r } of all) {
      r.emote(1);
      const board = r.result?.board;
      const key = `${r.turn()}/${id}`;
      if (!board || did.has(key)) continue;
      if (r.canTalk()) {
        did.add(key);
        if (board.stage === 'wish') r.wish(rng.int(2)); else r.talk({ say: { k: rng.int(2) ? 'stay' : 'saw' } }, true);
      } else if (r.canPlay() && r.turn() > 0) {
        did.add(key);
        assert.ok(r.move(board.stage === 'duel' ? { h: rng.int(3), go: !!rng.int(2) } : randomActs(board, rng)[id]));
      }
    }
    return all.every((x) => x.room.s.phase === 'done' || x.room.fault);
  }, 600000);
  all.forEach((x) => assert.equal(x.room.fault, null));
  assert.equal(new Set(all.map((x) => x.room.result.digest)).size, 1);
  let peak = 0;
  let busy = [];
  sent.forEach(([t], i) => {
    let k = i;
    while (k < sent.length && sent[k][0] < t + 1000) k += 1;
    if ((k - i) * n > peak) { peak = (k - i) * n; busy = sent.slice(i, k).map(([, kind]) => kind); }
  });
  return { peak, busy, shouts: sent.filter(([, kind]) => kind === 'emote').length, seconds: (w.t - start) / 1000 };
});

const range = process.env.SEEDS?.split('-').map(Number);
const PICKED = { 6: [1], 7: [1], 8: [1], 9: [1], 10: [1], 11: [1], 12: [10, 18, 43, 77] };
for (const [size, list] of Object.entries(range ? { [process.env.SIZE ?? 12]: Array.from({ length: range[1] - range[0] }, (_, i) => range[0] + i) } : PICKED)) {
  const n = Number(size);
  test(`${n} 人同時按又連按嗆聲，任一秒收發都低於 100 則（${list.length} 局）`, () => {
    const all = list.map((seed) => ({ seed, ...game(n, seed) }));
    const top = all.reduce((a, b) => (b.peak > a.peak ? b : a));
    const mean = all.reduce((a, b) => a + b.seconds, 0) / all.length;
    console.log(`  ${n} 人 ${all.length} 局：最忙 1 秒 ${top.peak} 則（種子 ${top.seed}：${top.busy.join('、')}），平均一場 ${mean.toFixed(1)} 秒，超過的種子 [${all.filter((x) => x.peak >= 100).map((x) => x.seed)}]`);
    all.forEach((x) => assert.ok(x.shouts > n * 5, `種子 ${x.seed} 只嗆聲 ${x.shouts} 次`));
    assert.ok(top.peak < 100, `種子 ${top.seed}：${top.peak} 則`);
  });
}
