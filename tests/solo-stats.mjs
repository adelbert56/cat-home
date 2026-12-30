// 大量自動玩單機版，列出各個性的如願率、說謊次數等。用法：node tests/solo-stats.mjs [起] [訖]
import assert from 'node:assert/strict';
import { CHARACTERS } from '../js/solo/npc.js';
import { tally } from '../js/games/wits/rules.js';
import { soloGame } from './solo-sim.mjs';

const [from, to] = [Number(process.argv[2] ?? 0), Number(process.argv[3] ?? 200)];
const sum = Object.fromEntries([...CHARACTERS.map((c) => c.label), '真人（隨機）'].map((k) => [k, { games: 0, wished: 0, got: 0, lie: 0, truth: 0, hurt: 0, win: 0, lose: 0 }]));
const modes = {};
for (let g = from; g < to; g += 1) {
  const rivals = 1 + (g % 5);
  const mode = g % 4 === 3 ? 'cats' : 'wits';
  const { w, first, npcs, seconds } = soloGame(g, rivals, mode);
  const { s, result } = first.room;
  w.nodes.forEach((n) => assert.equal(n.room.fault, null, `種子 ${g}`));
  assert.equal(new Set(w.nodes.map((n) => n.room.result.digest)).size, 1);
  const { prizes, forfeits } = result.outcome;
  assert.deepEqual([forfeits.length, s.items.map((_, i) => Object.values(prizes).filter((x) => x === i).length)], [0, s.items.map((x) => x.count)], `種子 ${g}`);
  const m = modes[`${mode}`] ??= { games: 0, seconds: 0, longest: 0 };
  m.games += 1; m.seconds += seconds; m.longest = Math.max(m.longest, seconds);
  if (mode === 'cats') continue;
  const t = tally(result.board.events, s.players.map((p) => p.id));
  for (const p of s.players) {
    const k = sum[npcs.find((n) => n.room.me.id === p.id)?.who.label ?? '真人（隨機）'];
    const x = t[p.id];
    const wish = s.wishes[p.id]?.w ?? -1;
    k.games += 1; k.lie += x.lie; k.truth += x.truth; k.hurt += x.trick + x.cut + x.fish + x.block; k.win += x.win; k.lose += x.lose;
    if (wish >= 0) { k.wished += 1; k.got += prizes[p.id] === wish ? 1 : 0; }
  }
}
console.log(JSON.stringify({ from, to, modes, sum }));
