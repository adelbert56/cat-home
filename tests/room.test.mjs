import test from 'node:test';
import assert from 'node:assert/strict';
import { world, ID } from './sim.mjs';
import { randomHex } from '../js/hash.js';

const names = (n) => n.room.s.players.map((p) => p.name);
const same = (nodes) => {
  const d = nodes.map((n) => n.room.result.digest);
  assert.equal(new Set(d).size, 1);
  nodes.forEach((n) => assert.equal(n.room.fault, null));
};
const counts = (n) => {
  const v = Object.values(n.room.result.outcome.prizes);
  return [v.filter((x) => x === 0).length, v.filter((x) => x === 1).length];
};

for (const n of [2, 3, 12]) {
  test(`${n} 人走完多回合，各裝置結果一致、名額正確（時鐘各差幾分鐘）`, () => {
    const w = world({ turns: 3 });
    const all = w.party(n, { skew: Array.from({ length: n }, (_, i) => (i % 3 - 1) * 200000) });
    assert.equal(names(all[n - 1]).length, n);
    assert.ok(all[0].room.begin());
    for (let t = 0; t < 3; t += 1) {
      w.until(() => all.every((x) => x.room.s.phase === 'pick' && x.room.turn() === t));
      all.forEach((x, i) => assert.ok(x.room.move({ n: 1 + (i % 5) })));
      w.until(() => all.every((x) => x.room.turn() === t + 1));
      all.forEach((x) => all.forEach((_, i) => assert.equal(x.room.result.turns[t].moves[ID(i)].n, 1 + (i % 5))));
    }
    w.done();
    same(all);
    assert.deepEqual(counts(all[0]), [Math.ceil(n / 2), Math.floor(n / 2)]);
  });
}

test('揭曉前，網路上只看得到「已出招」，看不到內容', () => {
  const w = world({ turns: 1 });
  const [a, b] = w.party(2);
  a.room.begin();
  w.run(1000);
  w.log.length = 0;
  b.room.move({ n: 4 });
  w.run(600);
  assert.ok(a.room.s.placed.includes(b.id));
  assert.ok(w.log.length > 0 && !JSON.stringify(w.log).includes('"n":4') && !JSON.stringify(w.log).includes('"seed"'));
  w.done();
  assert.equal(a.room.result.turns[0].moves[b.id].n, 4);
});

test('出招後不能反悔；不合法的招式不收', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  all[0].room.begin();
  w.run(1000);
  assert.equal(all[1].room.move({ n: 9 }), false);
  assert.equal(all[1].room.move({ n: 5 }), true);
  w.run(300);
  assert.equal(all[1].room.move({ n: 2 }), false);
  w.done();
  assert.equal(all[0].room.result.turns[0].moves[ID(1)].n, 5);
  same(all);
});

test('名額：跟著人數平均分；手動改過就保留並擋住開始，按平均分配可恢復', () => {
  const w = world();
  const all = w.party(5);
  const host = all[0].room;
  const q = () => host.s.items.map((x) => x.count);
  assert.deepEqual(q(), [3, 2]);
  all[1].room.setCount(0, 5);
  assert.deepEqual(q(), [3, 2]);
  w.items(all[0], [1, 4]);
  all[4].room.leave();
  w.run(500);
  assert.deepEqual(q(), [1, 4]);
  assert.deepEqual(host.problems().map((p) => p.text), ['名額多了 1 個']);
  assert.equal(host.begin(), false);
  host.setCount(1, 2);
  assert.deepEqual(host.problems().map((p) => p.text), ['名額還少 1 個']);
  host.splitEvenly();
  assert.deepEqual(q(), [2, 2]);
  w.items(all[0], [1, 3]);
  assert.ok(host.begin());
  w.done();
  assert.deepEqual(counts(all[1]), [1, 3]);
});

test('進不去的情況：找不到房間、暱稱重複、額滿、已開始', () => {
  const lone = world();
  const x = lone.add(3);
  lone.run(6000);
  assert.ok(x.notes.includes('no-room'));

  const w = world();
  const all = w.party(12);
  const dup = w.add(20, 'join', { name: '玩家3' });
  const extra = w.add(21, 'join', { name: '新人' });
  w.run(2000);
  assert.ok(dup.notes.includes('full') && extra.notes.includes('full'));
  all[11].room.leave();
  w.run(1000);
  dup.room.play('玩家3');
  w.run(1000);
  assert.ok(dup.notes.includes('name'));
  dup.room.play('換個名字');
  w.run(1000);
  assert.ok(names(all[0]).includes('換個名字'));
  all[0].room.begin();
  w.run(500);
  const late = w.add(22, 'join', { name: '遲到' });
  w.run(1500);
  assert.ok(late.notes.includes('started'));
  assert.equal(late.room.isPlayer(), false);
  w.done();
  same([...all.slice(0, 11), late]);
});

test('房號已有人用時，開房間會要求換一個', () => {
  const w = world();
  w.party(2);
  const other = w.add(9, 'create');
  w.run(2000);
  assert.ok(other.notes.includes('code-used'));
  assert.equal(other.room.s, null);
});

test('一個人不能開始，非房主不能開始', () => {
  const w = world();
  const [a] = w.party(1);
  assert.equal(a.room.begin(), false);
  const b = w.add(1);
  w.run(1500);
  assert.equal(b.room.begin(), false);
  assert.equal(a.room.begin(), true);
});

test('逾時沒出招由系統代選，不卡流程', () => {
  const w = world({ turns: 2 });
  const all = w.party(3);
  all[0].room.begin();
  w.done();
  assert.equal(all[0].room.result.turns[1].auto.length, 3);
  same(all);
});

test('玩家中途斷線：流程照走，仍分到時段，回來後看到同樣結果', () => {
  const w = world({ turns: 2 });
  const all = w.party(4);
  all[0].room.begin();
  w.run(1000);
  w.link(all[2], false);
  w.phase('show', all[0]);
  w.link(all[2], true);
  w.done();
  same(all);
  assert.deepEqual(counts(all[2]), [2, 2]);
});

for (const phase of ['pick', 'seal', 'reveal', 'show']) {
  test(`玩家在 ${phase} 階段重新整理，回到原位且能驗算`, () => {
    const w = world({ turns: 2 });
    const all = w.party(3);
    all[0].room.begin();
    w.run(1000);
    all[1].room.move({ n: 2 });
    w.phase(phase, all[1]);
    w.kill(all[1]);
    w.run(900);
    const back = w.add(1, 'join', { disk: all[1].disk });
    w.done();
    same([all[0], back, all[2]]);
    assert.equal(back.room.isPlayer(), true);
    // 鎖定的瞬間不在線上，就不會被列入亂數提供者，那回合改由系統代選；其他時候原本的招式都要保留。
    if (phase !== 'seal') assert.equal(back.room.result.turns[0].moves[ID(1)].n, 2);
    assert.deepEqual(back.room.result.outcome.forfeits, []);
  });

  test(`房主在 ${phase} 階段消失，約 10 秒由最早加入的人接手，狀態不遺失`, () => {
    const w = world({ turns: 2 });
    const all = w.party(4, { skew: [0, 90000, -70000, 0] });
    all[0].room.begin();
    w.run(1000);
    all[2].room.move({ n: 3 });
    w.phase(phase, all[0]);
    w.run(100);
    const t = w.t;
    w.kill(all[0]);
    const rest = all.slice(1);
    w.until(() => rest.every((n) => n.room.s.host === ID(1)), 20000);
    assert.ok(w.t - t >= 7000 && w.t - t <= 13500, `${w.t - t}`);
    w.done();
    same(rest);
    assert.equal(rest[0].room.result.turns[0].moves[ID(2)].n, 3);
    assert.equal(rest[0].room.s.players.length, 4);
  });
}

test('第一順位也不在時由下一位接手；原房主回來變成一般玩家', () => {
  const w = world();
  const all = w.party(4);
  w.link(all[0], false);
  w.link(all[1], false);
  w.run(12500);
  assert.equal(all[2].room.s.host, ID(2));
  w.link(all[0], true);
  w.link(all[1], true);
  w.run(3000);
  all.forEach((n) => assert.equal(n.room.s.host, ID(2)));
  assert.equal(all[0].room.isHost(), false);
  assert.equal(all[0].room.isPlayer(), true);
});

test('房主離線期間不會自己往下推進；回來後不會誤報竄改', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  all[0].room.begin();
  w.run(1000);
  w.link(all[0], false);
  w.run(40000);
  assert.equal(all[0].room.s.phase, 'pick');
  w.link(all[0], true);
  w.done();
  same(all);
});

test('等候室：房主重新整理後仍是房主；斷線太久的人被移除，回來會自動加入', () => {
  const w = world();
  const all = w.party(3);
  w.kill(all[0]);
  w.run(1000);
  const host = w.add(0, 'join', { disk: all[0].disk });
  w.run(2500);
  assert.equal(host.room.isHost(), true);
  w.link(all[2], false);
  w.run(17000);
  assert.equal(names(host).length, 2);
  assert.deepEqual(host.room.s.items.map((x) => x.count), [1, 1]);
  w.link(all[2], true);
  w.run(2000);
  assert.equal(names(host).length, 3);
});

test('再來一局：清掉上一局的一切，亂數全部換新，觀戰者可加入', () => {
  const w = world({ turns: 2 });
  const all = w.party(3);
  w.items(all[0], [1, 2]);
  all[0].room.begin();
  w.run(500);
  const late = w.add(8, 'watch', { name: '觀眾' });
  w.done();
  const first = all[1].room.result.digest;
  const seeds = all[1].room.my.turns.map((t) => t.seed);
  all[1].room.again();
  assert.equal(all[1].room.s.phase, 'done');
  all[0].room.again();
  w.run(1000);
  for (const n of all) {
    const { s } = n.room;
    assert.deepEqual([s.phase, s.round, s.log, s.commits, s.placed, s.reveals, s.contributors, s.digest], ['lobby', 2, [], {}, [], {}, null, null]);
    assert.equal(n.room.result, null);
  }
  late.room.play('觀眾');
  w.run(1500);
  assert.deepEqual(all[0].room.s.items, [{ name: '2/4-7', count: 1 }, { name: '2/8-10', count: 2 }]);
  assert.equal(all[0].room.begin(), false);
  all[0].room.setCount(1, 3);
  all[0].room.begin();
  w.done();
  same([...all, late]);
  assert.notEqual(all[1].room.result.digest, first);
  all[1].room.my.turns.forEach((t) => assert.ok(!seeds.includes(t.seed)));
});

test('丟訊息三成也走得完', () => {
  const w = world({ turns: 2 });
  let k = 7;
  w.tamper = (m) => { k = (k * 48271) % 2147483647; return k % 10 < 3 ? null : m; };
  const all = w.party(5);
  w.until(() => all[0].room.s?.players.length === 5, 30000);
  all[0].room.begin();
  w.done();
  same(all);
});

// ---- 作弊 ----

test('鎖定後故意不公開：等 12 秒後棄權，不會重抽，其他人照常開獎', () => {
  const w = world({ turns: 1 });
  const all = w.party(4);
  w.tamper = (m, n) => (m.t === 'reveal' && m.id === ID(3) ? null : m);
  all[0].room.begin();
  w.phase('reveal', all[0]);
  const t = w.t;
  w.phase('show', all[0]);
  assert.ok(w.t - t >= 11000);
  w.done();
  same(all.slice(0, 3));
  const { outcome } = all[0].room.result;
  assert.deepEqual(outcome.forfeits, [ID(3)]);
  assert.equal(all[0].room.s.round, 1);
});

test('公開的內容和承諾不同：不採用', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  w.tamper = (m, n) => (m.t === 'reveal' && n === all[2] ? { ...m, seed: randomHex(32) } : m);
  all[0].room.begin();
  w.done();
  assert.deepEqual(all[0].room.result.outcome.forfeits, [ID(2)]);
});

const cheat = (label, mutate, expected) => test(label, () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  w.tamper = (m, n) => {
    if (m.t === 'state' && n === all[0]) mutate(m.s, all);
    return m;
  };
  all[0].room.begin();
  w.run(45000);
  all.slice(1).forEach((n) => assert.equal(n.room.fault, expected));
});
cheat('房主竄改結果摘要：其他裝置顯示錯誤', (s) => { if (s.log.length) s.digest = 'a'.repeat(64); }, 'digest');
cheat('房主竄改別人的亂數：其他裝置顯示錯誤', (s) => { if (s.log.length) s.log[0].reveals[ID(1)].seed = 'b'.repeat(64); }, 'bad-reveal');
cheat('開始後房主改名額：其他裝置顯示錯誤', (s) => { if (s.log.length) { s.items[0].count = 1; s.items[1].count = 2; } }, 'setup-changed');
cheat('開始後房主改項目名稱：其他裝置顯示錯誤', (s) => { if (s.log.length) s.items[0].name = '別的'; }, 'setup-changed');

test('房主把別人的承諾換掉：當事人拒絕公開並顯示錯誤', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  const host = all[0].room;
  const real = host.rule.bind(host);
  host.rule = (m) => real(m.t === 'commit' && m.from === ID(1) ? { ...m, commit: 'c'.repeat(64) } : m);
  host.begin();
  w.run(45000);
  assert.equal(all[1].room.fault, 'my-commit');
});

test('只有房主沒收到的公開內容，會由其他裝置轉送補上', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  const host = all[0].room;
  const real = host.receive.bind(host);
  host.receive = (m) => { if (!(m.t === 'reveal' && m.from === ID(1))) real(m); };
  host.begin();
  w.done();
  same(all);
  assert.deepEqual(host.result.outcome.forfeits, []);
});

test('房主謊稱某人沒公開：看過公開內容的裝置會抓到', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  const host = all[0].room;
  const real = host.takeReveal.bind(host);
  host.takeReveal = (m) => { if (m.id !== ID(1)) real(m); };
  host.begin();
  w.run(45000);
  assert.equal(all[2].room.fault, 'reveal-hidden');
});

test('房主看完大家的亂數後換一份名單想重抽：其他裝置拒絕並顯示錯誤', () => {
  const w = world({ turns: 1 });
  const all = w.party(3);
  const host = all[0].room;
  host.begin();
  w.phase('show', all[0]);
  // 倒回公開階段，剔除一位提供者後重新要求公開
  const e = host.s.log.pop();
  Object.assign(host.s, { phase: 'reveal', commits: e.commits, contributors: [ID(0), ID(1)], reveals: {}, until: w.t + 9000, digest: null });
  host.touch(true);
  w.run(5000);
  assert.equal(all[1].room.fault, 'seal-changed');
});
