import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, secureInt, replay, commitOf, startChain, lockHash, sealHash } from '../js/fair.js';
import { randomHex } from '../js/hash.js';
import { placeholder } from './placeholder.mjs';
import { ID } from './sim.mjs';

// 手工組一場合法的紀錄；chain 由已完成的部分重播取得。
function played({ n = 4, quota, turns = 1, missing = [], move = () => ({ n: 1 }) }) {
  const s = {
    room: 'AB2C', round: 1, game: 'placeholder', turns,
    items: (quota ?? [Math.ceil(n / 2), Math.floor(n / 2)]).map((count, i) => ({ name: `項目${i}`, count })),
    players: Array.from({ length: n }, (_, i) => ({ id: ID(i), name: `玩家${i}` })), log: [],
  };
  for (let turn = 0; turn < turns; turn += 1) {
    const e = { commits: {}, contributors: s.players.map((p) => p.id), reveals: {}, missing };
    for (const { id } of s.players) {
      const seed = randomHex(32);
      e.commits[id] = commitOf({ room: s.room, round: 1, turn, id, seed, move: move(id) });
      if (!missing.includes(id)) e.reveals[id] = { seed, move: move(id) };
    }
    s.log.push(e);
  }
  return s;
}
const code = (s) => { try { replay(s, placeholder); return null; } catch (e) { return e.code; } };

test('洗牌均勻：4 個元素的 24 種排列（卡方檢定）', () => {
  const rng = makeRng('uniform');
  const N = 48000;
  const seen = {};
  for (let i = 0; i < N; i += 1) { const k = rng.shuffle([0, 1, 2, 3]).join(''); seen[k] = (seen[k] ?? 0) + 1; }
  const e = N / 24;
  const chi = Object.values(seen).reduce((a, x) => a + (x - e) ** 2 / e, 0);
  assert.equal(Object.keys(seen).length, 24);
  assert.ok(chi < 49.7, `chi=${chi}`); // 自由度 23、p=0.001
});

test('亂數整數在範圍內，參數不合法會擋下', () => {
  const rng = makeRng('x');
  for (let i = 0; i < 2000; i += 1) assert.ok(rng.int(7) < 7 && secureInt(31) < 31);
  assert.throws(() => rng.int(0));
});

test('獎項分布接近均勻：每個人抽到 2/4-7 的比例等於名額比例', () => {
  const N = 4000;
  const hit = Array(5).fill(0);
  for (let i = 0; i < N; i += 1) {
    const { outcome } = replay(played({ n: 5, quota: [2, 3] }), placeholder);
    hit.forEach((_, k) => { hit[k] += outcome.prizes[ID(k)] === 0 ? 1 : 0; });
  }
  // 手算：期望 0.4，標準差 sqrt(0.4*0.6/4000)=0.00775，容許 4.5 個標準差
  hit.forEach((h) => assert.ok(Math.abs(h / N - 0.4) < 0.035, `${h / N}`));
});

test('2 到 12 人、所有名額組合都剛好分完', () => {
  for (let n = 2; n <= 12; n += 1) {
    for (let a = 0; a <= n; a += 1) {
      const { outcome } = replay(played({ n, quota: [a, n - a] }), placeholder);
      const v = Object.values(outcome.prizes);
      assert.deepEqual([v.filter((x) => x === 0).length, v.filter((x) => x === 1).length], [a, n - a]);
    }
  }
});

test('同一份紀錄重播結果相同；名單順序會進入亂數', () => {
  const s = played({ turns: 3 });
  assert.equal(replay(s, placeholder).digest, replay(structuredClone(s), placeholder).digest);
  assert.notEqual(startChain(s), startChain({ ...s, players: [...s.players].reverse() }));
});

test('竄改亂數、招式、承諾、名單都會被抓到', () => {
  const a = played({});
  a.log[0].reveals[ID(1)].seed = randomHex(32);
  assert.equal(code(a), 'bad-reveal');
  const b = played({});
  b.log[0].reveals[ID(1)].move = { n: 2 };
  assert.equal(code(b), 'bad-reveal');
  const c = played({});
  c.log[0].commits[ID(1)] = randomHex(32);
  assert.equal(code(c), 'bad-reveal');
  const d = played({});
  delete d.log[0].reveals[ID(1)];
  assert.equal(code(d), 'reveal-list');
  const e = played({});
  e.log[0].contributors.push('f'.repeat(16));
  e.log[0].missing.push('f'.repeat(16));
  assert.equal(code(e), 'unknown-player');
});

test('別回合的承諾不能拿來重用', () => {
  const s = played({ turns: 2 });
  s.log[1] = structuredClone(s.log[0]);
  assert.equal(code(s), 'bad-reveal');
});

test('不公開的人棄權：不配時段，名額列為空出', () => {
  const { outcome } = replay(played({ n: 4, missing: [ID(2)] }), placeholder);
  assert.equal(ID(2) in outcome.prizes, false);
  assert.deepEqual(outcome.forfeits, [ID(2)]);
  assert.equal(outcome.open[0] + outcome.open[1], 1);
  assert.equal(Object.keys(outcome.prizes).length, 3);
});

test('不合法或沒出的招式由系統代選，且每台裝置選的一樣', () => {
  const s = played({ n: 3, move: (id) => (id === ID(0) ? { n: 99 } : id === ID(1) ? null : { n: 3 }) });
  const r = replay(s, placeholder);
  assert.deepEqual(r.turns[0].auto, [ID(0), ID(1)]);
  assert.ok(r.turns[0].moves[ID(0)].n >= 1 && r.turns[0].moves[ID(0)].n <= 5);
  assert.deepEqual(r.turns, replay(s, placeholder).turns);
});

test('遊戲模組發錯名額會被擋下', () => {
  const bad = { ...placeholder, finish: (b, { players }) => ({ dealt: Object.fromEntries(players.map((p) => [p, 0])) }) };
  assert.throws(() => replay(played({}), bad), /quota/);
});

test('封條會隨承諾與提供亂數的名單改變', () => {
  const l = lockHash('c', 0, { a: '1' });
  assert.notEqual(l, lockHash('c', 0, { a: '2' }));
  assert.notEqual(sealHash(l, ['a']), sealHash(l, ['a', 'b']));
});
