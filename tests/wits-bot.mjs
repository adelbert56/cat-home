// 測試共用：隨機但合法的出招。
import { MOVES, can, fits, maxActs } from '../js/games/wits/rules.js';

export const randomActs = (board, rng) => Object.fromEntries(board.order.map((id) => {
  const a = [];
  for (let i = rng.int(maxActs(board) + 1); i > 0; i -= 1) {
    const ok = MOVES.filter(([k, d]) => can(board, id, k, d) && fits([...a, { k, d }]));
    if (ok.length) { const [k, d] = ok[rng.int(ok.length)]; a.push({ k, d }); }
  }
  return [id, { a }];
}));
