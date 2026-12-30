import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from '../js/games/cats/rules.js';
import { awards, DOOR_TURN, FLOORS, MOVES, beats, can, feed, fits, forecast, forecastDuel, honest, judge, lay, reveals, rules, tally, validSay, walk } from '../js/games/wits/rules.js';
import { makeRng } from '../js/fair.js';
import { ID } from './sim.mjs';
import { randomActs } from './wits-bot.mjs';

const ids = (n) => Array.from({ length: n }, (_, i) => ID(i));
const P = (d) => ({ k: 'plank', d });
const F = (d) => ({ k: 'fake', d });
const SAW = { k: 'saw', d: 0 };
const SLEEP = { k: 'sleep', d: 0 };
const FISH = (d) => ({ k: 'fish', d });
const O = ['a', 'b', 'c', 'd'];

/** 一層從頭走完；fights 是 [第 0 側的選擇, 第 1 側的選擇]。 */
function floor(base, order, acts, { duels = false, fights = [] } = {}) {
  const laid = lay(base, order, acts);
  let step = walk({ floor: 2, now: order, side: 0, duels, built: laid.built, live: laid.live, fakes: laid.fakes });
  const events = [...step.events];
  const met = [];
  while (step.duel) {
    met.push(step.duel);
    step = walk(step.mid, fights[step.mid.side] ?? {});
    events.push(...step.events);
  }
  const fish = feed(order, step.mid.now, acts);
  return { order: fish.at(-1)?.order ?? step.mid.now, events, met, laid, fish };
}
test('猜拳：剪刀、石頭、布 9 種組合', () => {
  // 手算：0 剪刀、1 石頭、2 布
  assert.deepEqual([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2]].map(([x, y]) => beats(x, y)), [0, -1, 1, 1, 0, -1, -1, 1, 0]);
});

test('對決：贏的人決定；平手或都沒選照規則過橋；只有一方選就算他贏', () => {
  assert.deepEqual(judge({ h: 1, go: false }, { h: 0, go: true }), { side: 1, cross: false });
  assert.deepEqual(judge({ h: 1, go: false }, { h: 2, go: true }), { side: -1, cross: true });
  assert.deepEqual(judge({ h: 1, go: false }, { h: 1, go: false }), { side: 0, cross: true });
  assert.deepEqual(judge(null, null), { side: 0, cross: true });
  assert.deepEqual(judge(null, { h: 0, go: false }), { side: -1, cross: false });
  assert.deepEqual(judge({ h: 2, go: true }, null), { side: 1, cross: true });
});

test('沒有假橋與對決時，結果和快速模式完全相同（6 隻貓 20000 個隨機局面）', () => {
  const rng = makeRng('same');
  const kinds = [null, ...MOVES.filter(([k]) => k !== 'fake')];
  for (let i = 0; i < 20000; i += 1) {
    const order = rng.shuffle(['a', 'b', 'c', 'd', 'e', 'f']);
    const base = rng.shuffle([0, 1, 2, 3, 4]).slice(0, rng.int(4));
    const pick = Object.fromEntries(order.map((c) => { const k = kinds[rng.int(kinds.length)]; return [c, k && { k: k[0], d: k[1] }]; }));
    const mine = floor(base, order, Object.fromEntries(order.map((c) => [c, pick[c] ? [pick[c]] : []])));
    assert.deepEqual(mine.order, resolve(base, order, pick).order);
  }
});

test('假橋：看起來和新橋一樣，走上去過不去；同一處有真橋就等於沒放；拆橋與裝睡也擋得掉', () => {
  const one = floor([], O, { a: [F(1)] });
  assert.deepEqual(one.laid.built, [0]);
  assert.deepEqual(one.order, O);
  assert.deepEqual(one.events, [{ floor: 2, kind: 'tricked', who: 'b', by: ['a'] }]);
  // b 往左搭真橋，蓋過 a 的假橋
  const real = floor([], O, { a: [F(1)], b: [P(-1)] });
  assert.deepEqual([real.order, real.laid.fakes], [['b', 'a', 'c', 'd'], []]);
  const cut = floor([], O, { a: [F(1)], b: [SAW] });
  assert.deepEqual([cut.order, cut.events, cut.laid.cut], [O, [], [{ g: 0, by: ['b'], fake: ['a'] }]]);
  assert.deepEqual(floor([], O, { a: [F(1)], b: [SLEEP] }).laid.fakes, []);
  // 兩個人在同一處放假橋，誰都沒有被騙
  assert.deepEqual(floor([], O, { a: [F(1)], b: [F(-1)] }).events, []);
});

test('處理順序：左右兩側先後、兩次對決、最後才是魚乾', () => {
  // 0 號與 2 號橋同時對決：a 贏並擋住，d 贏並過橋；接著 1 號橋由 b 遇到 d
  const r = floor([0, 1, 2], O, {}, { duels: true, fights: [
    { a: { h: 1, go: false }, b: { h: 0, go: true }, c: { h: 0, go: false }, d: { h: 1, go: true } },
    { b: { h: 2, go: true }, d: { h: 1, go: false } },
  ] });
  assert.deepEqual(r.met, [[{ g: 0, a: 'a', b: 'b' }, { g: 2, a: 'c', b: 'd' }], [{ g: 1, a: 'b', b: 'd' }]]);
  assert.deepEqual(r.order, ['a', 'd', 'b', 'c']);
  // 手算：a 先過橋到第 2 條，再用魚乾往右換第 2 隻（第 4 條的 d）
  assert.deepEqual(floor([0], O, { a: [FISH(1)] }).order, ['b', 'd', 'c', 'a']);
  // 同一人連出裝睡與魚乾：身邊的橋不能走，但自己的魚乾有效
  assert.deepEqual(floor([0], O, { a: [SLEEP, FISH(1)] }).order, ['c', 'b', 'a', 'd']);
  assert.deepEqual(floor([], O, { a: [FISH(1)], c: [SLEEP] }).fish[0].asleep, 'c');
});

test('宣告真假', () => {
  const t = (say, id, acts) => honest(say, id, acts, O);
  assert.deepEqual([t({ k: 'stay' }, 'a', []), t({ k: 'stay' }, 'a', [SLEEP]), t({ k: 'stay' }, 'a', [SAW])], [true, true, false]);
  assert.deepEqual([t({ k: 'left' }, 'b', [P(-1)]), t({ k: 'left' }, 'b', [P(1)]), t({ k: 'left' }, 'b', [F(-1)]), t({ k: 'left' }, 'b', [])], [true, false, false, false]);
  assert.deepEqual([t({ k: 'right' }, 'b', [SAW, P(1)]), t({ k: 'saw' }, 'b', [SAW]), t({ k: 'saw' }, 'b', [])], [true, true, false]);
  // 停戰：沒有衝著他去就是真的。b 往左搭橋碰 a，用魚乾往右碰 d
  assert.deepEqual([t({ k: 'truce', to: 'a' }, 'b', [P(-1)]), t({ k: 'truce', to: 'a' }, 'b', [P(1)]), t({ k: 'truce', to: 'd' }, 'b', [FISH(1)])], [false, true, false]);
  assert.deepEqual([t({ k: 'gang', to: 'd' }, 'b', [FISH(1)]), t({ k: 'gang', to: 'd' }, 'b', [P(1)])], [true, false]);
});

test('開獎：越後面翻越慢，整段約 8 秒以內', () => {
  for (let n = 2; n <= 12; n += 1) {
    const r = reveals(n);
    r.slice(1).forEach((x, i) => assert.ok(x >= r[i]));
    assert.ok(r.reduce((a, b) => a + b, 0) <= 6.41);
  }
});

for (const n of [2, 3, 4, 6, 7, 9, 12]) {
  test(`${n} 人隨機玩 400 場：每次更新後都是一人一條路線，名額正確`, () => {
    const rng = makeRng(`wits${n}`);
    for (let i = 0; i < 400; i += 1) {
      const a = 1 + rng.int(n);
      let b = rules.init({ players: ids(n), quota: [a, n - a] });
      let steps = 0;
      while (!rules.ended(b)) {
        const step = rules.step(b);
        if (step.open) {
          const talk = {};
          if (b.stage === 'talk') {
            b.players.forEach((id) => {
              const say = { k: ['stay', 'left', 'right', 'saw'][rng.int(4)] };
              if (rng.int(2)) talk[id] = { say: rng.int(3) ? say : { k: rng.int(2) ? 'truce' : 'gang', to: b.players.find((x) => x !== id) } };
              if (talk[id]) assert.ok(rules.validTalk(b, id, talk[id]));
            });
          }
          b = rules.hear(b, talk);
        } else {
          let moves = {};
          if (b.stage === 'act') moves = randomActs(b, rng);
          if (b.stage === 'duel') {
            assert.equal(new Set(step.actors).size, step.actors.length);
            step.actors.forEach((id) => {
              if (rng.int(4)) moves[id] = { h: rng.int(3), go: !!rng.int(2) };
              const doors = [true, false].map((go) => forecastDuel(b, id, go));
              assert.ok(doors.every((d) => d >= 0 && d < n));
            });
          }
          if (b.stage !== 'open') Object.entries(moves).forEach(([id, m]) => assert.ok(rules.validMove(b, id, m), JSON.stringify(m)));
          b = rules.apply(b, { moves, rng, auto: [] });
          assert.ok(rules.showMs(b) < 30000, `${rules.showMs(b)}`);
        }
        assert.deepEqual([...b.order].sort(), ids(n));
        if (b.mid) assert.deepEqual([...b.mid.now].sort(), ids(n));
        assert.equal(b.doors !== null, steps >= DOOR_TURN);
        steps += 1;
      }
      assert.ok(steps <= rules.turns());
      const { dealt, doors } = rules.finish(b);
      assert.equal(doors.filter((x) => x === 0).length, a);
      b.order.forEach((id, l) => assert.equal(dealt[id], doors[l]));
      b.players.forEach((id) => assert.ok(b.used[id].filter((k) => k === 'fake').length <= 1));
      const t = tally(b.events, b.players);
      const sum = (k) => Object.values(t).reduce((x, y) => x + y[k], 0);
      assert.equal(sum('win'), sum('lose'));
      assert.equal(sum('swapped') % 2, 0);
    }
  });
}

test('次數：假橋整場 1 次；魚乾與裝睡在第 5 層前補回；第 5 層可出 2 招但要不同招', () => {
  let b = rules.apply(rules.init({ players: ids(6), quota: [3, 3] }), { moves: {}, rng: makeRng('u') });
  b = { ...b, base: [[], [], [], [], []] };
  const me = b.order[2];
  const go = (m) => { b = rules.apply(b, { moves: { [me]: { a: m } }, rng: makeRng('v'), auto: [] }); while (rules.step(b).open) b = rules.hear(b, {}); };
  assert.equal(rules.validMove(b, me, { a: [SAW, SLEEP] }), false);
  go([SLEEP]);
  assert.equal(can(b, me, 'sleep', 0), false);
  go([F(1)]);
  assert.equal(can(b, me, 'fake', 1), false);
  assert.equal(b.floor, 2);
  go([FISH(1)]);
  assert.equal(b.floor, 3);
  assert.equal(MOVES.some(([k, d]) => k === 'fish' && can(b, me, k, d)), false);
  go([]);
  assert.equal(b.floor, 4);
  assert.ok(can(b, me, 'sleep', 0) && can(b, me, 'fish', -1) && !can(b, me, 'fake', -1));
  assert.ok(rules.validMove(b, me, { a: [SLEEP, FISH(-1)] }));
  [[P(-1), P(1)], [SAW, SAW], [SAW, SLEEP, FISH(-1)], [F(1)]].forEach((a) => assert.equal(rules.validMove(b, me, { a }), false));
  assert.equal(fits([P(1), F(1)]), false);
  [null, 5, {}, { a: 1 }, { a: [{ k: 'saw', d: 0, x: 1 }] }, { a: [], b: 1 }].forEach((m) => assert.equal(rules.validMove(b, me, m), false));
});

test('試算：只算自己的招與底橋；對決試算不洩漏假橋', () => {
  let b = rules.apply(rules.init({ players: O.map((_, i) => ID(i)), quota: [2, 2] }), { moves: {}, rng: makeRng('f') });
  b = { ...b, order: ids(4), base: [[], [0], [], [], [2]], planks: [[], [], [], [], []] };
  // ID(0) 往右搭橋到第 1 條；第 2 層的 0 號底橋又把他帶回第 0 條
  assert.deepEqual(forecast(b, ID(0), [P(1)]), { next: 1, door: 0 });
  assert.deepEqual(forecast(b, ID(3), []), { next: 3, door: 2 });
  const duelAt = (fakes) => forecastDuel({ ...b, stage: 'duel', duel: [{ g: 0, a: ID(0), b: ID(1) }], mid: { floor: 2, now: ids(4), before: ids(4), side: 0, acts: {}, duels: true, built: [], live: fakes ? [0] : [0, 1], fakes: fakes ? [{ g: 1, by: [ID(3)] }] : [] } }, ID(0), true);
  assert.equal(duelAt(true), duelAt(false));
});

test('放話內容檢查', () => {
  const b = { players: ids(3), stage: 'talk' };
  assert.ok(validSay(b, ID(0), { k: 'gang', to: ID(1) }));
  [{ k: 'gang' }, { k: 'gang', to: ID(0) }, { k: 'gang', to: ID(9) }, { k: 'stay', to: ID(1) }, { k: 'x' }, '不動', null, { k: 'stay', text: '自由輸入' }]
    .forEach((s) => assert.equal(validSay(b, ID(0), s), false, JSON.stringify(s)));
});

test('頒獎：依事件統計，同分並列，沒發生不頒，最多 4 個', () => {
  const who = ['a', 'b', 'c'];
  const e = (kind, x) => ({ floor: 2, kind, ...x });
  assert.deepEqual(awards([], who), []);
  // 手算：a 放假橋騙到 b、拆 1 座橋，共 2；b 用魚乾換 c，c 猜拳贏 a 並擋住，各 1
  const events = [
    e('tricked', { who: 'b', by: ['a'] }), e('cut', { by: ['a'], g: 0 }), e('fish', { by: 'b', to: 'c' }),
    e('duel', { a: 'a', b: 'c', winner: 'c', cross: false }), e('blocked', { by: 'c', to: 'a' }), e('duel', { a: 'a', b: 'b', winner: null, cross: true }),
    e('lie', { who: 'a' }), e('lie', { who: 'b' }), e('truth', { who: 'c' }), e('truth', { who: 'a' }),
  ];
  const got = awards(events, who);
  assert.deepEqual(got.map((x) => [x.title, x.who]), [['搗蛋王', ['a']], ['貓拳王', ['c']], ['大騙子', ['a', 'b']], ['最倒楣的貓', ['a', 'b', 'c']]]);
  assert.match(got[0].text, /2 次/);
  // 說過謊的人不能當老實貓
  assert.deepEqual(awards([e('truth', { who: 'a' }), e('truth', { who: 'a' }), e('lie', { who: 'a' }), e('truth', { who: 'b' })], who).map((x) => [x.title, x.who]), [['大騙子', ['a']], ['老實貓', ['b']]]);
});
