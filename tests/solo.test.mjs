import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTERS, look } from '../js/solo/npc.js';
import { soloGame } from './solo-sim.mjs';

for (const mode of ['wits', 'cats']) {
  test(`${mode === 'wits' ? '鬥智' : '快速'}模式：1 到 5 隻電腦貓都走得完，名額正確、沒人棄權、驗算一致`, () => {
    for (let rivals = 1; rivals <= 5; rivals += 1) {
      const { w, first, npcs, gaps } = soloGame(rivals * 7, rivals, mode);
      w.nodes.forEach((n) => assert.equal(n.room.fault, null));
      assert.equal(new Set(w.nodes.map((n) => n.room.result.digest)).size, 1);
      const { prizes, forfeits } = first.room.result.outcome;
      assert.deepEqual(forfeits, []);
      assert.deepEqual(first.room.s.items.map((_, i) => Object.values(prizes).filter((x) => x === i).length), first.room.s.items.map((x) => x.count));
      npcs.forEach((n) => assert.ok(n.moves.length >= 5, n.who.id));
      // 每次換階段後，最快 0.9 秒、第一次出手最慢 4.3 秒（含時鐘刻度）
      assert.ok(Math.min(...gaps) >= 900, `${Math.min(...gaps)}`);
    }
  });
}

// 真人的暗招、拳換成別的，電腦貓在公開之前的每個決定都要一模一樣
const upTo = (stage, turnOf) => (w, npcs, first) => first.room.result?.board.stage === stage && first.room.s.phase === 'reveal' && turnOf(first.room);
for (const [label, seed, stage, change] of [
  ['出招', 11, 'act', (board, usual) => (board.stage === 'act' && board.floor === 2 ? { a: [] } : usual)],
  ['出招', 23, 'act', (board, usual) => (board.stage === 'act' && board.floor === 2 ? { a: [{ k: 'saw', d: 0 }] } : usual)],
  ['猜拳', 11, 'duel', (board, usual) => (board.stage === 'duel' ? { h: (usual.h + 1) % 3, go: !usual.go } : usual)],
]) {
  test(`偷看不到真人的${label}（種子 ${seed}）：換掉暗招，電腦貓的決定不變`, () => {
    let tried = 0;
    for (const s of [seed, seed + 1, seed + 2, seed + 3]) {
      const stop = upTo(stage, (r) => (stage === 'act' ? r.result.board.floor === 2 : true));
      const run = (human) => {
        const g = soloGame(s, 4, 'wits', { human, until: (w, npcs, all) => all.room.s.phase === 'done' || stop(w, npcs, all) });
        const { my, s: state } = g.first.room;
        return { moves: g.npcs.map((n) => n.moves), mine: JSON.stringify(my.turns.at(-1)?.move), phase: state.phase, turn: state.log.length };
      };
      const [a, b] = [run(null), run(change)];
      assert.deepEqual(b.moves, a.moves);
      assert.equal(a.turn, b.turn);
      if (a.phase === 'reveal' && a.mine !== b.mine) tried += 1;
    }
    assert.ok(tried > 0, '至少要有一局真的換掉了暗招');
  });
}

test('電腦貓看到的資訊裡，沒有還沒露餡的假橋、本層誰說謊、別人未公開的內容', () => {
  let checked = 0;
  for (let seed = 1; seed < 40 && checked < 3; seed += 1) {
    const { npcs, first } = soloGame(seed, 5, 'wits', { until: (w, n, all) => all.room.s.phase === 'done' || (all.room.result?.board.stage === 'duel' && all.room.result.board.mid.fakes.length > 0 && n[0].room.turn() === all.room.turn()) });
    const { board } = first.room.result;
    if (board.stage !== 'duel') continue;
    checked += 1;
    const seen = look(npcs[0].room);
    assert.deepEqual([seen.board.mid.fakes, seen.board.mid.verdicts, seen.board.last], [[], null, null]);
    assert.ok(!JSON.stringify(seen.board.mid.acts).includes('fake'));
    assert.ok(seen.board.events.every((e) => e.floor < board.mid.floor));
    assert.ok(!/"(commits|reveals|seed|salt|my)"/.test(JSON.stringify(seen)));
  }
  assert.ok(checked > 0);
});

test('個性：名字標明是電腦，愛騙人的說謊明顯比老實的多', () => {
  CHARACTERS.forEach((c) => assert.ok(c.name.startsWith('電腦') && [...c.name].length <= 8));
  assert.ok(new Set(CHARACTERS.map((c) => c.label)).size === 5);
  const lies = { honest: 0, liar: 0 };
  for (let seed = 100; seed < 108; seed += 1) {
    const { first, npcs } = soloGame(seed, 2, 'wits');
    for (const n of npcs) lies[n.who.id] += first.room.result.board.events.filter((e) => e.kind === 'lie' && e.who === n.room.me.id).length;
  }
  assert.ok(lies.liar >= 10 && lies.honest <= 3, JSON.stringify(lies));
});
