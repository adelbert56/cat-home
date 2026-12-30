// 暫用玩法：只用來驗證「多回合、同時暗中出招、一起揭曉」的流程，等新規格定案後整個換掉。
// 每回合每人暗選一個號碼，揭曉後公布；最後的時段只由合併亂數洗牌決定，選號不影響機率。
export const placeholder = {
  id: 'placeholder',
  name: '暫用抽籤',
  turns: () => 2,
  pickMs: 20000,
  showMs: 4000,
  init: ({ players }) => ({ choices: 5, history: [], players }),
  validMove: (board, id, move) => Number.isInteger(move?.n) && move.n >= 1 && move.n <= board.choices
    && Object.keys(move).length === 1,
  autoMove: (board, id, rng) => ({ n: 1 + rng.int(board.choices) }),
  apply: (board, { moves }) => ({ ...board, history: [...board.history, moves] }),
  finish: (board, { rng, quota, players }) => {
    const slots = rng.shuffle([...Array(quota[0]).fill(0), ...Array(quota[1]).fill(1)]);
    return Object.fromEntries(players.map((id, i) => [id, slots[i]]));
  },
  mount(el, api) {
    const row = document.createElement('div');
    row.className = 'choices';
    const note = document.createElement('p');
    el.append(row, note);
    const buttons = [1, 2, 3, 4, 5].map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = String(n);
      b.addEventListener('click', () => api.play({ n }));
      row.append(b);
      return b;
    });
    return {
      update(v) {
        buttons.forEach((b, i) => {
          b.disabled = !v.canPlay;
          b.setAttribute('aria-pressed', String(v.myMove?.n === i + 1));
        });
        const last = v.board.history.at(-1);
        note.textContent = v.phase === 'show' && last
          ? v.players.map((p) => `${p.name} 選 ${last[p.id].n}`).join('、')
          : '暗中選一個號碼，時間到一起揭曉。';
      },
      destroy() { el.replaceChildren(); },
    };
  },
};
