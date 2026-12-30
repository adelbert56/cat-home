import test from 'node:test';
import assert from 'node:assert/strict';
import { DOOR_TURN, can, rules } from '../js/games/wits/rules.js';
import { makeRng, replay } from '../js/fair.js';
import { hashText } from '../js/hash.js';
import { makeCipher } from '../js/whisper.js';
import { world, ID } from './sim.mjs';
import { randomActs } from './wits-bot.mjs';

const SAW = { k: 'saw', d: 0 };
const SLEEP = { k: 'sleep', d: 0 };

/** 替每台裝置自動玩。skip(node, stage) 為 true 就不動作；meet 為 true 時盡量搭橋，一定會有對決。 */
function bot(w, all, { skip = () => false, seed = 'bot', meet = false } = {}) {
  const rng = makeRng(seed);
  const did = new Set();
  return (wait = () => false) => all.filter((x) => x.link && x.room.s && !x.room.fault).forEach((x) => {
    const r = x.room;
    const { board } = r.result ?? {};
    const key = `${r.s.round}/${r.turn()}/${x.id}`;
    if (!board || did.has(key) || skip(x, board.stage, board.floor) || wait(board)) return;
    if (r.canTalk()) {
      did.add(key);
      if (board.stage === 'wish') r.wish(rng.int(2));
      else r.talk({ say: { k: rng.int(2) ? 'stay' : 'saw' } }, true);
    } else if (r.canPlay() && r.turn() > 0) {
      did.add(key);
      assert.ok(r.move(board.stage === 'duel' ? { h: rng.int(3), go: !!rng.int(2) } : meet ? { a: [-1, 1].filter((d) => can(board, x.id, 'plank', d)).slice(0, 1).map((d) => ({ k: 'plank', d })) } : randomActs(board, rng)[x.id]));
    }
  });
}
const finish = (w, all, step, max = 600000) => w.until(() => { step(); return all.filter((x) => x.link).every((x) => x.room.s?.phase === 'done' || x.room.fault); }, max);
// 走到指定階段就停，先到的裝置不會搶先動作
const at = (w, all, step, stage, floorNo) => {
  const there = (board) => board.stage === stage && (floorNo === undefined || board.floor === floorNo);
  w.until(() => {
    if (all.filter((x) => x.link).every((x) => ['pick', 'talk'].includes(x.room.s.phase) && there(x.room.result.board))) return true;
    step(there);
    return false;
  }, 300000);
};
const agree = (all) => {
  all.forEach((x) => assert.equal(x.room.fault, null));
  assert.equal(new Set(all.map((x) => x.room.result.digest)).size, 1);
};

for (const n of [2, 3, 6, 7, 12]) {
  test(`${n} 台裝置連線玩完整場：結果一致、名額正確、願望賽後公開`, () => {
    const w = world({ rules });
    const all = w.party(n);
    all[0].room.begin();
    finish(w, all, bot(w, all));
    w.run(6000);
    agree(all);
    const v = Object.values(all[0].room.result.outcome.prizes);
    assert.equal(v.length, n);
    assert.equal(v.filter((x) => x === 0).length, Math.ceil(n / 2));
    all.forEach((x) => assert.equal(Object.keys(x.room.s.wishes).length, n));
  });
}

test('時限：前兩層 8 秒、許願 8 秒、放話 12 秒、出招 10 秒、對決 4 秒；沒人動作也會走完', () => {
  const w = world({ rules });
  const all = w.party(4);
  all[0].room.begin();
  const seen = {};
  w.until(() => {
    const { s, result } = all[0].room;
    if (['pick', 'talk'].includes(s.phase)) seen[`${result.board.stage}${result.board.floor}`] = s.until - s.at;
    return s.phase === 'done';
  }, 400000);
  assert.deepEqual([seen.act0, seen.act1, seen.wish2, seen.talk2, seen.act2, seen.act4], [8000, 8000, 8000, 12000, 10000, 10000]);
  Object.entries(seen).filter(([k]) => k.startsWith('duel')).forEach(([, ms]) => assert.equal(ms, 4000));
  agree(all);
  assert.deepEqual(all[0].room.result.outcome.forfeits, []);
});

test('全員說完就提早結束放話', () => {
  const w = world({ rules });
  const all = w.party(4);
  all[0].room.begin();
  const step = bot(w, all);
  at(w, all, step, 'talk');
  const t = w.t;
  all.forEach((x) => assert.ok(x.room.talk(null, true)));
  w.until(() => all.every((x) => x.room.result.board.stage === 'act'));
  assert.ok(w.t - t < 3500, `${w.t - t}`);
});

test('宣告立刻公開；願望、招式與拳在鎖定前網路上看不到內容', () => {
  const w = world({ rules });
  const all = w.party(4);
  all[0].room.begin();
  const step = bot(w, all);
  at(w, all, step, 'wish');
  all.forEach((x, i) => x.room.wish(i % 2));
  w.run(3000);
  all.forEach((x) => assert.ok(!JSON.stringify(w.log).includes(x.room.my.wish.salt)));
  at(w, all, step, 'talk', 2);
  assert.ok(all[1].room.talk({ say: { k: 'saw' } }, false));
  w.run(1500);
  assert.equal(all[3].room.s.talk[ID(1)].body.say.k, 'saw');
  all.forEach((x) => x.room.talk(x === all[1] ? { say: { k: 'left' } } : null, true));
  w.until(() => all.every((x) => x.room.result.board.stage === 'act'));
  assert.equal(all[3].room.result.board.says[ID(1)].k, 'left');
  w.log.length = 0;
  assert.ok(all[1].room.move({ a: [SAW] }));
  w.run(2000);
  assert.ok(all[0].room.s.placed.includes(ID(1)));
  assert.ok(w.log.length > 0 && w.log.every((m) => m.t !== 'reveal' && (m.t !== 'state' || Object.keys(m.s.reveals).length === 0)));
});

test('開獎前，任何裝置都推不出哪扇門是什麼', () => {
  const w = world({ rules });
  const all = w.party(4);
  all[0].room.begin();
  at(w, all, bot(w, all), 'act', 1);
  all.forEach((x) => x.room.move({ a: [] }));
  w.until(() => all[0].room.s.phase === 'reveal');
  const text = JSON.stringify(w.log.filter((m) => !(m.t === 'reveal' && m.turn === DOOR_TURN) && !(m.t === 'state' && m.s.phase === 'reveal' && m.s.log.length === DOOR_TURN)));
  assert.ok(text.length > 5000);
  all.forEach((x) => assert.ok(!text.includes(x.room.my.keys[DOOR_TURN])));
  all.forEach((x) => assert.equal(x.room.result.board.doors, null));
  // 1 號裝置把別人的未知亂數換成任意值：6 種排列都可能，機率相同
  const me = all[1].room;
  const seen = {};
  const N = 3000;
  for (let i = 0; i < N; i += 1) {
    const rng = makeRng(hashText(JSON.stringify([me.result.chain, me.my.keys[DOOR_TURN], i])));
    const key = rules.apply(me.result.board, { moves: {}, rng, auto: [] }).doors.join('');
    seen[key] = (seen[key] ?? 0) + 1;
  }
  assert.equal(Object.keys(seen).length, 6);
  Object.values(seen).forEach((c) => assert.ok(Math.abs(c / N - 1 / 6) < 0.035, `${c / N}`));
});

test('棄權：第 2 層的亂數、第 3 層起的招式鎖定後不公開就空出名額；第 1 層與對決不會', () => {
  for (const [stage, floorNo, forfeits] of [['act', 0, []], ['act', 1, [ID(3)]], ['act', 2, [ID(3)]], ['act', 4, [ID(3)]], ['duel', null, []]]) {
    const w = world({ rules });
    const all = w.party(4);
    w.tamper = (m, n) => (m.t === 'reveal' && n === all[3] && all[3].room.result.board.stage === stage
      && (floorNo === null || all[3].room.result.board.floor === floorNo) ? null : m);
    all[0].room.begin();
    finish(w, all, bot(w, all));
    assert.deepEqual(all[0].room.result.outcome.forfeits, forfeits, `${stage} ${floorNo}`);
    all.slice(0, 3).forEach((x) => assert.equal(x.room.fault, null));
  }
});

test('竄改：換掉別人說的話、公開的願望、開獎亂數都會被抓到', () => {
  const run = (mutate) => {
    const w = world({ rules });
    const all = w.party(3);
    w.tamper = (m, n) => { if (m.t === 'state' && n === all[0]) { mutate(m.s); m.s.digest = null; } return m; };
    all[0].room.begin();
    const step = bot(w, all);
    w.until(() => { step(); return all[1].room.fault || all[1].room.s.phase === 'done'; }, 400000);
    w.run(8000);
    return all[1].room.fault;
  };
  assert.equal(run((s) => s.log.forEach((e) => { if (e.talk?.[ID(1)]?.say) e.talk[ID(1)].say.k = 'left'; })), 'my-talk');
  assert.equal(run((s) => { if (s.wishes[ID(2)]) s.wishes[ID(2)].w = s.wishes[ID(2)].w === 0 ? 1 : 0; }), 'bad-wish');
  assert.equal(run((s) => { if (s.log.length > DOOR_TURN) s.log[DOOR_TURN].reveals[ID(1)].seed = 'b'.repeat(64); }), 'bad-reveal');
});

test('玩完的紀錄重播：改掉任何一招都過不了', () => {
  const w = world({ rules });
  const all = w.party(4);
  all[0].room.begin();
  finish(w, all, bot(w, all));
  const { s } = all[0].room;
  assert.equal(replay(s, rules).digest, s.digest);
  const turn = s.log.findIndex((e, i) => i > DOOR_TURN && e.reveals && Object.keys(e.reveals).length);
  const bad = structuredClone(s);
  const who = Object.keys(bad.log[turn].reveals)[0];
  bad.log[turn].reveals[who].move = { a: [SLEEP, SAW] };
  assert.throws(() => replay(bad, rules));
  const more = structuredClone(s);
  more.log.push({ talk: {} });
  assert.throws(() => replay(more, rules));
});

test('悄悄話：對方讀得到，其他人與房主都解不開，網路上沒有明文', async () => {
  const w = world({ rules });
  const all = w.party(4);
  for (const x of all) x.room.cipher = await makeCipher();
  all[0].room.begin();
  at(w, all, bot(w, all), 'talk', 2);
  w.log.length = 0;
  const secret = { k: 'gang', to: ID(3) };
  assert.ok(await all[1].room.whisper(ID(2), secret));
  const settled = () => new Promise((ok) => { setTimeout(ok, 60); });
  w.run(2500);
  await settled();
  assert.deepEqual(all[2].room.heard.map((x) => [x.from, x.w]), [[ID(1), secret]]);
  [0, 1, 3].forEach((i) => assert.deepEqual(all[i].room.heard, []));
  const { body } = all[0].room.s.talk[ID(1)];
  assert.deepEqual(Object.keys(body), ['box']);
  assert.ok(!JSON.stringify(w.log).includes('gang'));
  // 就算知道寄件人與收件人，用自己的金鑰也解不開；換回合重放也不行
  const r = all[3].room;
  const { pubs } = r.result.board;
  const context = r.whisperContext(r.turn(), ID(1), ID(2));
  assert.equal(await r.cipher.open(pubs[ID(1)], context, body.box), null);
  assert.deepEqual(await all[2].room.cipher.open(pubs[ID(1)], context, body.box), secret);
  assert.equal(await all[2].room.cipher.open(pubs[ID(1)], all[2].room.whisperContext(r.turn() + 2, ID(1), ID(2)), body.box), null);
  // 長度固定，猜不出是哪一句
  const lens = await Promise.all([{ k: 'stay' }, secret].map((x) => all[1].room.cipher.seal(pubs[ID(2)], 'x', x)));
  assert.equal(lens[0].length, lens[1].length);
  // 重新整理後還讀得到
  w.kill(all[2]);
  const back = w.add(2, 'join', { disk: all[2].disk });
  back.room.cipher = await makeCipher(all[2].disk.data.box);
  back.room.listen();
  await settled();
  assert.deepEqual(back.room.heard.map((x) => x.w), [secret]);
});

for (const [stage, floorNo] of [['wish', 2], ['talk', 2], ['act', 2], ['duel', undefined]]) {
  test(`房主在 ${stage} 途中離線：由下一位接手並玩完，回來後結果相同`, () => {
    const w = world({ rules });
    const all = w.party(5);
    all[0].room.begin();
    const step = bot(w, all, { meet: stage === 'duel' });
    at(w, all, step, stage, floorNo);
    if (stage === 'talk') all[2].room.talk({ say: { k: 'saw' } }, true);
    w.run(300);
    w.link(all[0], false);
    const rest = all.slice(1);
    w.until(() => rest.every((x) => x.room.s.host === ID(1)), 20000);
    if (stage === 'talk') { w.run(3000); const r = rest[0].room; assert.equal((r.s.talk[ID(2)]?.body?.say ?? r.result.board.says[ID(2)])?.k, 'saw'); }
    w.link(all[0], true);
    finish(w, all, step);
    w.run(4000);
    agree(all);
    assert.equal(Object.keys(all[0].room.result.outcome.prizes).length, 5);
  });

  test(`玩家在 ${stage} 途中重新整理與斷線都能繼續`, () => {
    const w = world({ rules });
    const all = w.party(4);
    all[0].room.begin();
    const step = bot(w, all, { meet: stage === 'duel' });
    at(w, all, step, stage, floorNo);
    w.kill(all[1]);
    w.link(all[2], false);
    w.run(2000);
    const back = w.add(1, 'join', { disk: all[1].disk });
    w.link(all[2], true);
    const now = [all[0], back, all[2], all[3]];
    finish(w, now, bot(w, now, { seed: 'again' }));
    w.run(4000);
    agree(now);
    assert.equal(now[1].room.isPlayer(), true);
  });
}

test('丟訊息一成也走得完，不會誤報驗算失敗', () => {
  const w = world({ rules });
  let k = 7;
  w.tamper = (m) => { k = (k * 48271) % 2147483647; return k % 10 < 1 ? null : m; };
  const all = w.party(5);
  w.until(() => all[0].room.s?.players.length === 5, 30000);
  all[0].room.begin();
  finish(w, all, bot(w, all));
  w.run(8000);
  agree(all);
});

for (const n of [6, 7, 12]) {
  test(`${n} 人每個階段都同時按下，還一直連按嗆聲，任一秒收發都低於 100 則`, () => {
    const w = world({ rules });
    const all = w.party(n, { skew: Array.from({ length: n }, (_, i) => (i % 3 - 1) * 70000) });
    const sent = [];
    let shouts = 0;
    w.tamper = (m) => { sent.push(w.t); if (m.t === 'emote') shouts += 1; return m; };
    all[0].room.begin();
    const start = w.t;
    const step = bot(w, all);
    finish(w, all, () => { all.forEach((x) => x.room.emote(1)); step(); });
    let peak = 0;
    sent.forEach((t, i) => { let k = i; while (k < sent.length && sent[k] < t + 1000) k += 1; peak = Math.max(peak, (k - i) * n); });
    console.log(`  ${n} 人同時按：最忙 1 秒 ${peak} 則，整場 ${sent.length * n} 則（嗆聲 ${shouts} 次），${((w.t - start) / 1000).toFixed(0)} 秒`);
    assert.ok(shouts > n * 5, `${shouts}`);
    assert.ok(peak < 100, `${peak}`);
    agree(all);
  });
}

test('等候室選模式：只有房主能改，再來一局保留', () => {
  const w = world({ rules });
  const all = w.party(3);
  all.forEach((x) => { x.room.games = { game: rules, other: { ...rules, turns: () => 16 } }; });
  all[1].room.setGame('other');
  assert.equal(all[0].room.s.game, 'game');
  all[0].room.setGame('other');
  w.run(600);
  assert.equal(all[2].room.s.game, 'other');
  all[0].room.begin();
  finish(w, all, bot(w, all));
  all[0].room.again();
  w.run(600);
  assert.deepEqual([all[2].room.s.game, all[2].room.s.wishes], ['other', {}]);
});

test('嗆聲：2 秒最多 1 次；自己馬上看到，別人稍後看到；太密的偽造訊息不演；觀戰者不能按', () => {
  const w = world({ rules });
  const all = w.party(3);
  const seen = all.map(() => []);
  all.forEach((x, i) => { x.room.onEmote = (id, k) => seen[i].push([id, k]); });
  assert.equal(all[1].room.emote(0), false); // 等候室不行
  all[0].room.begin();
  at(w, all, bot(w, all), 'act', 0);
  assert.equal(all[1].room.emote(9), false);
  assert.equal(all[1].room.emote(2), true);
  assert.equal(all[1].room.emote(1), false);
  assert.deepEqual(seen[1], [[ID(1), 2]]);
  w.run(1500);
  assert.deepEqual([seen[0], seen[2]], [[[ID(1), 2]], [[ID(1), 2]]]);
  assert.equal(all[1].room.emote(1), false);
  w.run(700);
  assert.equal(all[1].room.emote(1), true);
  w.run(4000);
  const before = seen[0].length;
  for (let i = 0; i < 20; i += 1) all[0].room.receive({ t: 'emote', round: 1, k: 0, from: ID(2) });
  all[0].room.receive({ t: 'emote', round: 1, k: 0, from: ID(9) });
  assert.equal(seen[0].length, before + 1);
  const late = w.add(8, 'watch', { name: '觀眾' });
  w.run(3000);
  assert.equal(late.room.emote(0), false);
});
