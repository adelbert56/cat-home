// 確認過要公開亂數的人全部掉線時，不能永遠卡在亮招。
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules as wits } from '../js/games/wits/rules.js';
import { rules as cats } from '../js/games/cats/rules.js';
import { world, ID } from './sim.mjs';

// 走到決定獎項的那一回合：0、1 號（含房主）確認後、公開前一起掉線，2、3 號只知道要亮招了。
function stranded(rules, { leak = null } = {}) {
  const w = world({ rules });
  const all = w.party(4);
  const key = rules.keyTurns()[0];
  const cut = (m, n) => {
    const i = all.indexOf(n);
    if (m.t === 'ack' && i > 1) return null; // 2、3 號的回報沒送到，所以公開名單只有 0、1 號
    if (m.t === 'reveal' && m.turn === key) return null;
    return m.t === 'state' && m.s.log.length === key && Object.keys(m.s.reveals).length ? null : m;
  };
  all[0].room.begin();
  w.until(() => all.every((x) => x.room.turn() === key && x.room.s.phase === 'pick'));
  w.tamper = cut;
  w.until(() => all[2].room.s.phase === 'reveal');
  assert.deepEqual(all[2].room.s.contributors, [ID(0), ID(1)]);
  w.run(1500);
  if (leak) leak(w, all, key);
  w.link(all[0], false);
  w.link(all[1], false);
  w.tamper = null;
  return { w, all, key };
}
const ended = (nodes) => nodes.every((x) => ['done', 'void'].includes(x.room.s.phase) || x.room.fault);
const fine = (nodes) => {
  nodes.forEach((x) => assert.equal(x.room.fault, null));
  assert.equal(new Set(nodes.map((x) => x.room.result.digest)).size, 1);
};

for (const [name, rules] of [['鬥智模式', wits], ['快速模式', cats]]) {
  test(`${name}：確認者全掉線，新房主接手後重新封條並走完；原本的人之後回來不會誤報`, () => {
    const { w, all, key } = stranded(rules);
    const rest = all.slice(2);
    const t = w.t;
    w.until(() => rest.every((x) => x.room.turn() > key), 60000);
    assert.ok(w.t - t < 45000, `${w.t - t}`);
    const entry = rest[0].room.s.log[key];
    assert.deepEqual([entry.again, entry.contributors], [[[ID(0), ID(1)]], [ID(2), ID(3)]]);
    w.link(all[0], true);
    w.link(all[1], true);
    w.until(() => ended(all), 600000);
    w.run(3000);
    fine(all);
    assert.equal(all[0].room.s.phase, 'done');
    assert.deepEqual(all[0].room.result.outcome.forfeits, []);
    assert.equal(Object.keys(all[0].room.result.outcome.prizes).length, 4);
  });

  test(`${name}：確認者在重新封條途中回來（內容可能已送出過），這局作廢，不重抽`, () => {
    const { w, all } = stranded(rules);
    w.until(() => all[2].room.s.phase === 'seal' && all[2].room.s.again.length === 1, 60000);
    w.tamper = (m) => (m.t === 'ack' && !m.used ? null : m); // 讓封條晚一點完成，回來的人趕得上
    w.link(all[1], true);
    w.until(() => ended(all.slice(1)), 60000);
    all.slice(1).forEach((x) => assert.deepEqual([x.room.s.phase, x.room.fault], ['void', null]));
  });

  test(`${name}：有裝置看過公開內容就不重抽，作廢後可以再來一局`, () => {
    const { w, all } = stranded(rules, {
      leak: (_, all0, key) => {
        const { my, s } = all0[1].room;
        const mine = my.turns[key];
        all0[3].room.receive({ t: 'reveal', from: ID(1), id: ID(1), round: 1, turn: key, seal: mine.sealed, seed: mine.seed, move: mine.moves[s.commits[ID(1)]] });
        assert.ok(all0[3].room.my.turns[key].seen[ID(1)]);
      },
    });
    w.tamper = (m) => (m.t === 'reveal' ? null : m); // 轉送也送不到新房主
    w.until(() => ended(all.slice(2)), 90000);
    assert.equal(all[2].room.s.phase, 'void');
    w.tamper = null;
    w.link(all[0], true);
    w.link(all[1], true);
    w.run(3000);
    all.forEach((x) => assert.deepEqual([x.room.s.phase, x.room.fault], ['void', null]));
    all[2].room.again();
    w.run(1500);
    assert.ok(all[2].room.begin());
    w.until(() => ended(all), 600000);
    fine(all);
    assert.equal(all[0].room.s.phase, 'done');
  });
}

test('房主謊稱沒人公開想重抽：看過內容的裝置反對，房主硬要進行就顯示驗算失敗', () => {
  const w = world({ rules: wits });
  const all = w.party(3);
  const host = all[0].room;
  host.begin();
  const key = wits.keyTurns()[0];
  w.until(() => host.turn() === key && host.s.phase === 'reveal');
  // 房主收下別人的亂數卻裝作沒有，並忽略反對
  host.takeReveal = () => {};
  const real = host.rule.bind(host);
  host.rule = (m) => { if (!m.used) real(m); else { host.s.acks = [...new Set([...host.s.acks, m.from])]; host.touch(); } };
  w.until(() => all.slice(1).some((x) => x.room.fault), 90000);
  assert.ok(['seal-changed', 'reveal-hidden'].includes(all[1].room.fault ?? all[2].room.fault));
});

test('在場的人都沒有承諾過、也沒人回報：等一段時間後作廢，不會卡住', () => {
  const w = world({ rules: cats });
  const all = w.party(4);
  all[0].room.begin();
  w.until(() => all.every((x) => x.room.turn() === 3 && x.room.s.phase === 'pick'));
  // 2、3 號的承諾都沒送到，0、1 號送出承諾後在回報前掉線
  w.tamper = (m, n) => (['commit', 'ack'].includes(m.t) && (all.indexOf(n) > 1 || m.t === 'ack') ? null : m);
  w.until(() => all[2].room.s.phase === 'seal');
  w.link(all[0], false);
  w.link(all[1], false);
  w.until(() => ended(all.slice(2)), 120000);
  assert.equal(all[2].room.s.phase, 'void');
});
