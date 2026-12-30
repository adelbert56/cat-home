// 測試專用的最小玩法：每回合暗選一個號碼，每回合的亂數都影響獎項，沒有開局回合。
export const placeholder = {
  id: 'placeholder',
  name: '暫用抽籤',
  turns: () => 2,
  pickMs: () => 20000,
  showMs: () => 4000,
  init: ({ players }) => ({ choices: 5, history: [], players }),
  validMove: (board, id, move) => Number.isInteger(move?.n) && move.n >= 1 && move.n <= board.choices
    && Object.keys(move).length === 1,
  autoMove: (board, id, rng) => ({ n: 1 + rng.int(board.choices) }),
  apply: (board, { moves }) => ({ ...board, history: [...board.history, moves] }),
  finish: (board, { rng, quota, players }) => {
    const slots = rng.shuffle([...Array(quota[0]).fill(0), ...Array(quota[1]).fill(1)]);
    return { dealt: Object.fromEntries(players.map((id, i) => [id, slots[i]])) };
  },
};
