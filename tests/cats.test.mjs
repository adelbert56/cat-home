import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, rules, can, timeline, MOVES, FLOORS } from '../js/games/cats/rules.js';
import { makeRng, replay } from '../js/fair.js';
import { hashText } from '../js/hash.js';
import { world, ID } from './sim.mjs';

const ids = (n) => Array.from({ length: n }, (_, i) => ID(i));
const opened = (n, seed = 'a', quota = [Math.ceil(n / 2), Math.floor(n / 2)]) => rules.apply(
  rules.init({ players: ids(n), quota }), { turn: 0, moves: {}, rng: makeRng(seed) });
const randomActs = (board, rng) => Object.fromEntries(board.order.map((id) => {
  const ok = MOVES.filter(([k, d]) => can(board, id, k, d));
  const pick = rng.int(ok.length + 1);
  return [id, pick === ok.length ? null : { k: ok[pick][0], d: ok[pick][1] }];
}));

test('與試玩樣本的 resolve() 逐案比對：6 隻貓 20000 個隨機局面', () => {
  // 樣本原文存在 tests/fixtures，只把全域變數 base 換成參數
  const src = readFileSync(new URL('./fixtures/sample-resolve.js', import.meta.url), 'utf8');
  const sample = new Function('base', `${src};return resolve;`);
  const rng = makeRng('compare');
  const kinds = [null, ...MOVES.map(([k, d]) => ({ k, d }))];
  for (let i = 0; i < 20000; i += 1) {
    const order = rng.shuffle([0, 1, 2, 3, 4, 5]);
    const base = rng.shuffle([0, 1, 2, 3, 4]).slice(0, rng.int(4));
    const acts = Object.fromEntries(order.map((c) => [c, kinds[rng.int(kinds.length)]]));
    const a = resolve(base, order, acts);
    const b = sample([new Set(base)])(0, order, acts);
    assert.deepEqual(a, { built: [...b.built], all: [...b.all], live: [...b.live], steps: b.steps, fish: b.fish, order: b.order });
  }
});

test('手算案例：搭橋、拆橋、裝睡、魚乾、兩側先後', () => {
  const o = ['a', 'b', 'c', 'd'];
  assert.deepEqual(resolve([], o, { a: { k: 'plank', d: 1 } }).order, ['b', 'a', 'c', 'd']);
  // 0 號橋先走、1 號橋後走：a 連過兩座
  assert.deepEqual(resolve([0, 1], o, {}).order, ['b', 'c', 'a', 'd']);
  assert.deepEqual(resolve([0, 1], o, { a: { k: 'saw', d: 0 } }).order, ['a', 'c', 'b', 'd']);
  assert.deepEqual(resolve([1], o, { b: { k: 'sleep', d: 0 } }).order, o);
  assert.deepEqual(resolve([], o, { a: { k: 'fish', d: 1 } }).order, ['c', 'b', 'a', 'd']);
  const blocked = resolve([], o, { a: { k: 'fish', d: 1 }, c: { k: 'sleep', d: 0 } });
  assert.deepEqual([blocked.order, blocked.fish[0].other], [o, null]);
  // 兩人搭同一座只算一座
  assert.deepEqual(resolve([], o, { a: { k: 'plank', d: 1 }, b: { k: 'plank', d: -1 } }).built, [0]);
});

for (const n of [2, 3, 6, 7, 12]) {
  test(`${n} 人：路線永遠一對一，整場走完名額正確`, () => {
    const rng = makeRng(`walk${n}`);
    for (let i = 0; i < 300; i += 1) {
      const a = 1 + rng.int(n);
      let b = opened(n, `s${i}`, [a, n - a]);
      assert.deepEqual([...b.order].sort(), ids(n));
      b.base.forEach((g) => assert.ok(g.every((x) => x >= 0 && x < n - 1) && new Set(g).size === g.length));
      for (let t = 1; t <= FLOORS; t += 1) {
        const acts = randomActs(b, rng);
        Object.entries(acts).forEach(([id, m]) => assert.ok(m === null || rules.validMove(b, id, m)));
        b = rules.apply(b, { turn: t, moves: acts, rng });
        assert.deepEqual([...b.order].sort(), ids(n));
        assert.ok(timeline(b.last, n).seconds < 30);
        assert.equal(b.lamp !== null, t >= 3);
      }
      const { dealt, doors } = rules.finish(b, { rng, quota: b.quota });
      assert.equal(doors.filter((x) => x === 0).length, a);
      assert.equal(doors[b.lamp.door], b.lamp.prize);
      b.order.forEach((id, l) => assert.equal(dealt[id], doors[l]));
    }
  });
}

test('魚乾和裝睡整場各 1 次；2 人時魚乾不能用', () => {
  let b = { ...opened(6), base: [[], [], [], [], []] };
  const me = b.order[2];
  for (const [k, d] of [['fish', 1], ['sleep', 0]]) {
    assert.ok(rules.validMove(b, me, { k, d }));
    b = rules.apply(b, { turn: 1, moves: { [me]: { k, d } }, rng: makeRng('x') });
    MOVES.filter((m) => m[0] === k).forEach((m) => assert.equal(can(b, me, k, m[1]), false));
  }
  const two = opened(2);
  two.order.forEach((id) => assert.ok(!can(two, id, 'fish', 1) && !can(two, id, 'fish', -1)));
  [{ k: 'fly', d: 0 }, { k: 'plank', d: 0 }, { k: 'saw', d: 0, x: 1 }, null, 5, {}].forEach((m) => assert.equal(rules.validMove(b, me, m), false));
});

test('亮燈的門與時段、每扇門的時段，機率都等於名額比例', () => {
  const N = 6000;
  const hit = Array(5).fill(0);
  const lampAt = Array(5).fill(0);
  let lampFirst = 0;
  const start = opened(5, 'q', [2, 3]);
  for (let i = 0; i < N; i += 1) {
    const b = rules.apply({ ...start, floor: 2 }, { turn: 3, moves: {}, rng: makeRng(`l${i}`) });
    lampAt[b.lamp.door] += 1;
    lampFirst += b.lamp.prize === 0 ? 1 : 0;
    rules.finish(b, { rng: makeRng(`f${i}`), quota: [2, 3] }).doors.forEach((p, d) => { hit[d] += p === 0 ? 1 : 0; });
  }
  // 手算：期望 0.4 與 0.2，標準差約 0.0063 與 0.0052，容許 4.5 個標準差
  [...hit, lampFirst].forEach((h) => assert.ok(Math.abs(h / N - 0.4) < 0.029, `${h / N}`));
  lampAt.forEach((h) => assert.ok(Math.abs(h / N - 0.2) < 0.024, `${h / N}`));
});

// ---- 接上連線層 ----

const play = (w, all, moves = true) => {
  const rng = makeRng('players');
  for (let t = 1; t <= FLOORS; t += 1) {
    w.until(() => all.every((x) => x.room.s.phase === 'pick' && x.room.turn() === t));
    if (moves) all.forEach((x) => assert.ok(x.room.move(randomActs(x.room.result.board, rng)[x.id])));
  }
};

for (const n of [2, 3, 6, 7, 12]) {
  test(`${n} 台裝置連線玩完整場，結果一致、名額正確`, () => {
    const w = world({ rules });
    const all = w.party(n);
    assert.equal(new Set(all[0].room.s.players.map((p) => p.cat)).size, n);
    all[0].room.begin();
    play(w, all);
    w.done();
    assert.equal(new Set(all.map((x) => x.room.result.digest)).size, 1);
    all.forEach((x) => assert.equal(x.room.fault, null));
    const v = Object.values(all[0].room.result.outcome.prizes);
    assert.equal(v.filter((x) => x === 0).length, Math.ceil(n / 2));
    assert.equal(v.length, n);
  });
}

test('沒人出招也會走完；每層剛好 15 秒截止', () => {
  const w = world({ rules });
  const all = w.party(3);
  all[0].room.begin();
  w.until(() => all[0].room.s.phase === 'pick' && all[0].room.turn() === 1);
  assert.equal(all[0].room.s.until - all[0].room.s.at, 15000);
  w.done();
  assert.equal(all[0].room.result.outcome.forfeits.length, 0);
});

test('主動選「不出招」也算出完，不必等到逾時', () => {
  const w = world({ rules });
  const all = w.party(3);
  all[0].room.begin();
  w.until(() => all.every((x) => x.room.s.phase === 'pick' && x.room.turn() === 1));
  const t = w.t;
  all.forEach((x) => assert.ok(x.room.move(null)));
  assert.equal(all[1].room.move({ k: 'saw', d: 0 }), false);
  w.phase('show', all[1]);
  assert.ok(w.t - t < 4000, `${w.t - t}`);
});

for (const [turn, label] of [[3, '第 3 層'], [5, '第 5 層']]) {
  test(`${label}鎖定前，任何裝置都推不出尚未公開的獎項`, () => {
    const w = world({ rules });
    const all = w.party(4);
    all[0].room.setQuota(2);
    all[0].room.begin();
    w.until(() => all.every((x) => x.room.s.phase === 'pick' && x.room.turn() === turn));
    all.forEach((x) => x.room.move(null));
    // 直到收齊鎖定回報，網路上都不能出現這層要用的亂數
    w.until(() => all[0].room.s.phase === 'reveal');
    const opened = w.log.findIndex((m) => (m.t === 'reveal' && m.turn === turn) || (m.t === 'state' && m.s.phase === 'reveal' && m.s.log.length === turn));
    const before = JSON.stringify(opened === -1 ? w.log : w.log.slice(0, opened));
    assert.ok(before.length > 10000);
    all.forEach((x) => [3, 5].filter((k) => k >= turn).forEach((k) => assert.ok(!before.includes(x.room.my.keys[k]))));
    // 每台裝置手上沒有任何獎項
    const { board, outcome } = all[1].room.result;
    assert.equal(outcome, null);
    assert.equal(board.lamp !== null, turn === 5);
    assert.ok(!('doors' in board) && !('prize' in board));

    // 站在 1 號裝置的角度：它知道自己的亂數與全部公開紀錄，把別人的未知亂數換成任意值，
    // 每一種獎項排列都仍然可能，而且機率相同。
    const me = all[1].room;
    const { chain } = me.result;
    const seen = {};
    const N = 3000;
    for (let i = 0; i < N; i += 1) {
      const rng = makeRng(hashText(JSON.stringify([chain, me.my.keys[turn], `別人${i}`])));
      const b = turn === 3 ? rules.apply(board, { turn, moves: {}, rng }) : board;
      const key = turn === 3 ? `${b.lamp.door}${b.lamp.prize}` : rules.finish(board, { rng, quota: [2, 2] }).doors.join('');
      seen[key] = (seen[key] ?? 0) + 1;
    }
    // 第 3 層：4 扇門乘 2 種時段；第 5 層：扣掉亮燈的門，剩 3 扇門放 1 比 2，共 3 種
    const ways = turn === 3 ? 8 : 3;
    assert.equal(Object.keys(seen).length, ways);
    Object.values(seen).forEach((c) => assert.ok(Math.abs(c / N - 1 / ways) < 0.045, `${c / N}`));
  });
}

test('第 3、5 層的亂數在開局就承諾，之後換掉會被拒絕', () => {
  const w = world({ rules });
  const all = w.party(3);
  all[0].room.begin();
  w.until(() => all.every((x) => x.room.s.phase === 'pick' && x.room.turn() === 1));
  const { keys } = all[0].room.s.log[0].reveals[all[2].id].move;
  assert.equal(keys.length, 2);
  // 2 號裝置改用別的亂數參加第 3 層
  all[2].room.my.keys[3] = 'd'.repeat(64);
  w.done();
  assert.deepEqual(all[0].room.result.outcome.forfeits, [ID(2)]);
  // 房主就算硬收，別人重播時也會抓到
  const s = structuredClone(all[0].room.s);
  s.log[0].reveals[ID(1)].move.keys[1] = 'e'.repeat(64);
  assert.throws(() => replay(s, rules));
});

test('只有決定獎項的第 3、5 層不公開才棄權；其他層不亮招只算沒出招', () => {
  for (const [turn, forfeits] of [[2, []], [3, [ID(3)]], [4, []], [5, [ID(3)]]]) {
    const w = world({ rules });
    const all = w.party(4);
    w.tamper = (m) => (m.t === 'reveal' && m.id === ID(3) && m.turn === turn ? null : m);
    all[0].room.begin();
    w.done();
    assert.deepEqual(all[0].room.result.outcome.forfeits, forfeits, `第 ${turn} 層`);
    assert.equal(all[0].room.result.turns[turn].moves[ID(3)], null);
  }
});

test('等候室換貓：沒人用的可以換，被用走的不行', () => {
  const w = world({ rules });
  const all = w.party(3);
  const cats = () => all[0].room.s.players.map((p) => p.cat);
  const free = Array.from({ length: 12 }, (_, i) => i).filter((c) => !cats().includes(c));
  all[1].room.pickCat(free[0]);
  w.run(500);
  assert.equal(cats()[1], free[0]);
  all[2].room.pickCat(free[0]);
  all[0].room.pickCat(free[1]);
  w.run(500);
  assert.equal(new Set(cats()).size, 3);
  assert.equal(cats()[0], free[1]);
});
