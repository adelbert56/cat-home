// 單機版自動對局：1 號位是假裝的真人（隨機出招），其他是真的電腦貓腦袋，用假時鐘跑。
import { rules as wits } from '../js/games/wits/rules.js';
import { can as quickCan, MOVES as QUICK, rules as cats } from '../js/games/cats/rules.js';
import { makeRng } from '../js/fair.js';
import { CHARACTERS, Npc } from '../js/solo/npc.js';
import { randomActs } from './wits-bot.mjs';
import { seeded, world } from './sim.mjs';

/** human(board, rng) 可以換掉真人這一手；until(w, npcs, all) 回傳 true 就提早停 */
export const soloGame = (seed, rivals, mode, { human = null, until = null } = {}) => seeded(seed, () => {
  const rules = mode === 'cats' ? cats : wits;
  const w = world({ rules });
  const first = w.add(0, 'create', { name: '真人' });
  w.run(2500);
  first.room.useItems(rivals > 2 ? ['甲', '乙', '丙'] : ['甲', '乙']);
  const npcs = CHARACTERS.slice(0, rivals).map((who, i) => {
    const node = w.add(i + 1, 'join', { name: who.name });
    return new Npc({ room: node.room, who, rng: makeRng(`npc${seed}/${i}`), now: () => w.t });
  });
  w.run(2500);
  w.nodes.forEach((n) => { n.room.games = { game: rules, [mode]: rules }; });
  first.room.s.game = mode; // 電腦貓依玩法名稱選策略
  first.room.touch(true);
  w.run(600);
  if (!first.room.begin()) throw new Error('不能開始');
  const start = w.t;
  const rng = makeRng(`human${seed}`);
  const did = new Set();
  const gaps = [];
  let opened = '';
  let openedAt = 0;
  const count = npcs.map(() => 0);
  const step = () => {
    npcs.forEach((n, i) => {
      const key = `${n.room.turn()}`;
      if (key !== opened) { opened = key; openedAt = w.t; }
      n.tick();
      if (n.moves.length > count[i]) { count[i] = n.moves.length; gaps.push(w.t - openedAt); }
    });
    const r = first.room;
    const board = r.result?.board;
    if (!board || did.has(r.turn())) return;
    if (r.canTalk()) { did.add(r.turn()); if (board.stage === 'wish') r.wish(rng.int(2)); else r.talk(null, true); } else if (r.canPlay() && r.turn() > 0) {
      did.add(r.turn());
      const legal = mode === 'cats' ? QUICK.filter(([k, d]) => quickCan(board, first.id, k, d)).map(([k, d]) => ({ k, d })) : null;
      const usual = mode === 'cats' ? legal[rng.int(legal.length)] ?? null : board.stage === 'duel' ? { h: rng.int(3), go: !!rng.int(2) } : randomActs(board, rng)[first.id];
      r.move(human?.(board, usual) ?? usual);
    }
  };
  w.until(() => { step(); return until?.(w, npcs, first) || w.nodes.every((n) => n.room.s.phase === 'done' || n.room.fault); }, 900000);
  if (!until) w.run(5000);
  return { w, first, npcs, seconds: (w.t - start) / 1000, gaps };
});
