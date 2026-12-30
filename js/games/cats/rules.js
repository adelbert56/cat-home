// 貓咪回家的規則。全是純函式，亂數只用傳進來的 rng。
// 回合 0 是開局（決定起始路線與底橋），回合 1 到 5 對應第 1 到 5 層。
export const FLOORS = 5;
export const LAMP_FLOOR = 2; // 第 3 層（從 0 算）走完亮一扇門
export const MOVES = [['plank', -1], ['saw', 0], ['plank', 1], ['fish', -1], ['sleep', 0], ['fish', 1]];

/**
 * 一層樓的規則，和試玩樣本的 resolve() 相同：先搭橋，再拆橋與裝睡（擋掉身邊的橋），貓過橋後才輪到魚乾。
 * baseGaps：這層原有的橋；order：各路線上的貓；acts：{ 貓: { k, d } }。第 g 座橋連接路線 g 與 g+1。
 */
export function resolve(baseGaps, order, acts) {
  const n = order.length;
  const built = [];
  const all = new Set(baseGaps);
  order.forEach((c, l) => {
    const a = acts[c];
    if (a?.k !== 'plank') return;
    const g = a.d > 0 ? l : l - 1;
    if (g >= 0 && g < n - 1 && !all.has(g)) { all.add(g); built.push(g); }
  });
  const live = new Set(all);
  order.forEach((c, l) => {
    const k = acts[c]?.k;
    if (k === 'saw' || k === 'sleep') { live.delete(l - 1); live.delete(l); }
  });
  const now = [...order];
  const steps = [0, 1].map((e) => {
    const gaps = [...live].filter((g) => g % 2 === e);
    gaps.forEach((g) => { [now[g], now[g + 1]] = [now[g + 1], now[g]]; });
    return { gaps, order: [...now] };
  });
  const fish = [];
  order.forEach((c) => {
    const a = acts[c];
    if (a?.k !== 'fish') return;
    const l = now.indexOf(c);
    const t = l + 2 * a.d;
    const ok = t >= 0 && t < n && acts[now[t]]?.k !== 'sleep';
    const other = ok ? now[t] : null;
    if (ok) [now[l], now[t]] = [now[t], now[l]];
    fish.push({ c, other, order: [...now] });
  });
  return { built, all: [...all], live: [...live], steps, fish, order: now };
}

export function can(board, id, k, d) {
  if (board.floor >= FLOORS) return false;
  const l = board.order.indexOf(id);
  const n = board.order.length;
  if (k === 'plank') {
    const g = d > 0 ? l : l - 1;
    return g >= 0 && g < n - 1 && !board.base[board.floor].includes(g);
  }
  if (k === 'fish') return !board.used[id].includes('fish') && l + 2 * d >= 0 && l + 2 * d < n;
  if (k === 'sleep') return !board.used[id].includes('sleep');
  return k === 'saw';
}

// 每層底橋數量：6 條路線時和樣本一樣是 1 到 2 座，路線多就等比例增加。
export function baseBridges(n, rng) {
  const gaps = n - 1;
  const low = gaps === 1 ? 0 : Math.max(1, Math.floor(gaps / 5));
  const extra = gaps === 1 ? 1 : Math.round(gaps / 5);
  return rng.shuffle(Array.from({ length: gaps }, (_, i) => i)).slice(0, low + rng.int(extra + 1));
}

// 名額攤開成一張張籤：[2, 1] 變成 [0, 0, 1]
export const slots = (quota) => quota.flatMap((n, i) => Array(n).fill(i));

const isKeys = (m) => Array.isArray(m?.keys) && m.keys.length === 2 && m.keys.every((k) => /^[0-9a-f]{64}$/.test(k))
  && Object.keys(m).length === 1;

/** 一段展示的時間表（秒）。畫面照它演，房主照它決定何時進下一層，所以各裝置同步。 */
export function timeline(last, n) {
  const steps = [];
  let t = 0;
  const add = (kind, seconds, data = {}) => { steps.push({ t, seconds, kind, ...data }); t += seconds; };
  if (!last) add('start', 2);
  else {
    const { acts, r, floor, lamp } = last;
    // 兩棟樓時手機畫面要掃過去，留久一點。
    add('say', Object.values(acts).some(Boolean) ? (n > 6 ? 3.6 : 1.7) : 0.9);
    if (r.all.length > r.live.length) add('cut', 0.7);
    r.steps.forEach((s, side) => {
      if (!s.gaps.length) return;
      add('go', 0.55, { side });
      add('cross', 0.95, { side });
      add('turned', 0, { side });
    });
    add('down', 0.65);
    add('land', 0);
    r.fish.forEach((f, i) => { add(f.other === null ? 'nofish' : 'fish', f.other === null ? 0.8 : 0.9, { i }); add('land', 0); });
    if (lamp) add('lamp', 2.6);
    if (floor === FLOORS - 1) {
      add('home', 1.5);
      for (let i = 0; i < n; i += 1) add('door', 0.35, { i });
      add('end', 1.2);
    }
  }
  return { steps, seconds: t };
}

export const rules = {
  id: 'cats',
  name: '貓咪回家',
  opening: true,
  turns: () => FLOORS + 1,
  keyTurns: () => [LAMP_FLOOR + 1, FLOORS],
  pickMs: (turn) => (turn === 0 ? 8000 : 15000),
  showMs: (board) => timeline(board.last, board.players.length).seconds * 1000,

  init: ({ players, quota }) => ({
    players, quota, floor: -1, order: null, base: null, planks: null, lamp: null, last: null,
    used: Object.fromEntries(players.map((id) => [id, []])),
  }),

  validMove(board, id, m) {
    if (board.floor < 0) return isKeys(m);
    return typeof m === 'object' && m !== null && Object.keys(m).length === 2
      && MOVES.some(([k, d]) => m.k === k && m.d === d) && can(board, id, m.k, m.d);
  },
  autoMove: () => null, // 逾時或斷線視為不出招

  apply(board, { turn, moves, rng }) {
    if (turn === 0) {
      const n = board.players.length;
      const base = Array.from({ length: FLOORS }, () => baseBridges(n, rng));
      return { ...board, floor: 0, order: rng.shuffle(board.players), base, planks: base.map((gaps) => gaps.map((g) => ({ g, fresh: false }))) };
    }
    const { floor } = board;
    const r = resolve(board.base[floor], board.order, moves);
    const used = Object.fromEntries(board.players.map((id) => {
      const k = moves[id]?.k;
      return [id, k === 'fish' || k === 'sleep' ? [...board.used[id], k] : board.used[id]];
    }));
    let { lamp } = board;
    if (floor === LAMP_FLOOR) {
      // 先抽門，再從全部名額裡抽一個項目給它；其餘的門到最後才決定。
      const door = rng.int(board.players.length);
      lamp = { door, prize: slots(board.quota)[rng.int(board.players.length)] };
    }
    const planks = board.planks.map((list, f) => (f === floor ? r.live.map((g) => ({ g, fresh: r.built.includes(g) })) : list));
    return {
      ...board, floor: floor + 1, order: r.order, used, lamp, planks,
      last: { floor, acts: moves, r, before: board.order, planksBefore: board.planks, lamp: floor === LAMP_FLOOR ? lamp : null },
    };
  },

  finish(board, { rng, quota }) {
    const left = [...quota];
    left[board.lamp.prize] -= 1;
    const rest = rng.shuffle(slots(left));
    const doors = board.order.map((_, i) => (i === board.lamp.door ? board.lamp.prize : rest.pop()));
    return { dealt: Object.fromEntries(board.order.map((id, l) => [id, doors[l]])), doors };
  },
};
