// 貓咪回家：鬥智模式的規則。全是純函式，亂數只用傳進來的 rng。
// 一場的順序（board.stage）：
//   open  開局，起始路線與底橋
//   act   第 1 層、第 2 層（熱鬧趕路）；第 2 層鎖定後決定每扇門的項目
//   wish  許願
//   talk、act、duel（最多 2 次）  第 3、4、5 層各一輪
//   end   到家
import { FLOORS, baseBridges, slots } from '../cats/rules.js';
import { isBox, isPub } from '../../whisper.js';

export { FLOORS };
export const DOOR_TURN = 2; // 第 2 層那一回合決定每扇門的項目
export const LAST = FLOORS - 1;
export const MOVES = [['plank', -1], ['plank', 1], ['saw', 0], ['sleep', 0], ['fish', -1], ['fish', 1], ['fake', -1], ['fake', 1]];
export const HANDS = ['剪刀', '石頭', '布'];
// 公開宣告，要指名的另外帶 to。悄悄話的 gang 也要指名。
export const SAYS = ['stay', 'left', 'right', 'saw', 'truce', 'gang'];
export const WHISPERS = ['stay', 'left', 'right', 'truce', 'swap', 'gang'];
const NAMED = ['truce', 'gang'];

export const actOf = (board) => (board.floor < 2 ? 1 : 2);
const has = (acts, k, d) => acts.some((a) => a.k === k && (d === undefined || a.d === d));

export function can(board, id, k, d) {
  if (board.stage !== 'act') return false;
  const l = board.order.indexOf(id);
  const n = board.order.length;
  if (k === 'plank' || k === 'fake') {
    const g = d > 0 ? l : l - 1;
    return g >= 0 && g < n - 1 && !board.base[board.floor].includes(g) && !(k === 'fake' && board.used[id].includes('fake'));
  }
  if (k === 'fish') return !board.used[id].includes('fish') && l + 2 * d >= 0 && l + 2 * d < n;
  if (k === 'sleep') return !board.used[id].includes('sleep');
  return k === 'saw';
}
export const maxActs = (board) => (board.floor === LAST ? 2 : 1);
/** 兩招要不同招；同一邊不能又搭真橋又放假橋。 */
export const fits = (list) => new Set(list.map((a) => a.k)).size === list.length
  && !list.some((a) => a.k === 'fake' && has(list, 'plank', a.d));

/** 猜拳：0 平手，1 前者贏，-1 後者贏。順序是剪刀、石頭、布，後一個贏前一個。 */
export const beats = (x, y) => [0, 1, -1][(x - y + 3) % 3];

/** 一組對決的結果。pick 是 { h: 拳, go: 要不要過橋 }，沒選是 null。 */
export function judge(a, b) {
  const side = a && b ? beats(a.h, b.h) : a ? 1 : b ? -1 : 0;
  const win = side === 1 ? a : side === -1 ? b : null;
  return { side, cross: win ? win.go : true };
}

/** 這些招式衝著誰去：搭橋與假橋是隔壁，魚乾是第 2 隻。以亮招當下的位置算。 */
export function targets(id, acts, order) {
  const l = order.indexOf(id);
  return acts.filter((a) => a.d).map((a) => order[l + (a.k === 'fish' ? 2 : 1) * a.d]).filter(Boolean);
}

/** 宣告是不是真的。 */
export function honest(say, id, acts, order) {
  if (say.k === 'stay') return acts.every((a) => a.k === 'sleep');
  if (say.k === 'left') return has(acts, 'plank', -1);
  if (say.k === 'right') return has(acts, 'plank', 1);
  if (say.k === 'saw') return has(acts, 'saw');
  return targets(id, acts, order).includes(say.to) === (say.k === 'gang');
}

// ---- 一層樓 ----

/**
 * 亮招當下：先搭真橋，再放假橋（那裡已有真橋就等於沒放），最後拆橋與裝睡擋掉身邊的橋，真假都擋。
 * acts：{ 貓: [{ k, d }] }。第 g 座橋連接路線 g 與 g+1。
 */
export function lay(base, order, acts) {
  const n = order.length;
  const real = new Set(base);
  const fakes = new Map();
  const built = [];
  for (const kind of ['plank', 'fake']) {
    order.forEach((id, l) => (acts[id] ?? []).filter((a) => a.k === kind).forEach((a) => {
      const g = a.d > 0 ? l : l - 1;
      if (g < 0 || g >= n - 1 || real.has(g)) return;
      if (kind === 'plank') { real.add(g); built.push(g); } else if (fakes.has(g)) fakes.get(g).push(id);
      else { fakes.set(g, [id]); built.push(g); }
    }));
  }
  const all = [...real, ...fakes.keys()];
  const cutBy = new Map();
  order.forEach((id, l) => {
    if (has(acts[id] ?? [], 'saw') || has(acts[id] ?? [], 'sleep')) [l - 1, l].filter((g) => all.includes(g)).forEach((g) => cutBy.set(g, [...(cutBy.get(g) ?? []), id]));
  });
  return {
    built,
    cut: [...cutBy].map(([g, by]) => ({ g, by, fake: fakes.get(g) ?? null })),
    live: [...real].filter((g) => !cutBy.has(g)),
    fakes: [...fakes].filter(([g]) => !cutBy.has(g)).map(([g, by]) => ({ g, by })),
  };
}

const sideOf = (list, side) => list.filter((x) => (x.g ?? x) % 2 === side);

/**
 * 從 mid.side 這一側繼續往下走。第二幕遇到有人過橋就停下來等對決，回傳 duel；
 * picks 是上一次停下來的那一側的對決選擇。不改動傳進來的 mid。
 */
export function walk(mid, picks = null) {
  const m = { ...mid, now: [...mid.now] };
  const out = [];
  const events = [];
  const beat = (kind, seconds, data = {}) => out.push({ kind, seconds, ...data });
  const event = (kind, data) => events.push({ floor: m.floor, kind, ...data });
  let ready = picks;
  for (; m.side < 2; m.side += 1) {
    const { side } = m;
    const pairs = sideOf(m.live, side).sort((x, y) => x - y).map((g) => ({ g, a: m.now[g], b: m.now[g + 1] }));
    const fakes = sideOf(m.fakes, side);
    if (!pairs.length && !fakes.length) continue;
    if (!ready) beat('go', 0.55, { side, order: [...m.now] });
    if (m.duels && pairs.length && !ready) {
      beat('meet', 1.2, { side, pairs });
      return { mid: m, beats: out, events, duel: pairs };
    }
    const fights = pairs.map((p) => ({ ...p, pa: ready?.[p.a] ?? null, pb: ready?.[p.b] ?? null, ...(m.duels ? judge(ready?.[p.a] ?? null, ready?.[p.b] ?? null) : { side: 0, cross: true }) }));
    if (m.duels && pairs.length) {
      beat('fists', 2, { fights });
      fights.forEach((f) => {
        const [by, to] = f.side < 0 ? [f.b, f.a] : [f.a, f.b];
        event('duel', { a: f.a, b: f.b, ha: f.pa?.h ?? null, hb: f.pb?.h ?? null, winner: f.side ? by : null, cross: f.cross });
        if (!f.cross) event('blocked', { by, to });
      });
    }
    const crossing = fights.filter((f) => f.cross);
    crossing.forEach(({ g, a, b }) => {
      [m.now[g], m.now[g + 1]] = [b, a];
      event('swap', { a, b });
    });
    if (crossing.length) beat('cross', 0.95, { side, pairs: crossing.map(({ g, a, b }) => ({ g, a, b })) });
    if (fakes.length) {
      const tricked = fakes.map(({ g, by }) => ({ g, by, who: [m.now[g], m.now[g + 1]].filter((id) => !by.includes(id)) }));
      tricked.forEach(({ by, who }) => who.forEach((id) => event('tricked', { who: id, by })));
      beat('trick', 1.4, { side, tricked });
    }
    beat('turned', 0.1, { order: [...m.now] });
    ready = null;
  }
  return { mid: m, beats: out, events, duel: null };
}

/** 貓都過完橋之後才輪到魚乾，照亮招時由左到右一條一條來。裝睡的貓換不動。 */
export function feed(before, order, acts) {
  const now = [...order];
  return before.flatMap((id) => {
    const fish = (acts[id] ?? []).find((a) => a.k === 'fish');
    if (!fish) return [];
    const l = now.indexOf(id);
    const t = l + 2 * fish.d;
    const target = now[t] ?? null;
    const ok = target !== null && !has(acts[target] ?? [], 'sleep');
    if (ok) [now[l], now[t]] = [now[t], now[l]];
    return [{ c: id, other: ok ? target : null, asleep: ok ? null : target, order: [...now] }];
  });
}

// ---- 整場 ----

const isOpening = (m) => Array.isArray(m?.keys) && m.keys.length === 1 && /^[0-9a-f]{64}$/.test(m.keys[0])
  && Object.keys(m).every((k) => k === 'keys' || k === 'pub') && (m.pub === undefined || isPub(m.pub));
const only = (x, keys) => typeof x === 'object' && x !== null && !Array.isArray(x) && Object.keys(x).every((k) => keys.includes(k));

export function validSay(board, id, say) {
  return only(say, ['k', 'to']) && SAYS.includes(say.k)
    && (NAMED.includes(say.k) ? board.players.includes(say.to) && say.to !== id : !('to' in say));
}

const pairsActors = (duel) => duel.flatMap((p) => [p.a, p.b]);
// 橋的樣子：假橋被踩到之前，和一般新橋沒有差別。
const drawn = (mid) => [...mid.live, ...mid.fakes.filter((f) => f.g % 2 >= mid.side).map((f) => f.g)].map((g) => ({ g, fresh: mid.built.includes(g) }));
const paced = (beats, k) => beats.map((b) => ({ ...b, seconds: b.seconds * k }));

/** 開獎：一扇一扇翻，越後面越慢。人少時不讓單扇拖太久。 */
export function reveals(n) {
  const w = Array.from({ length: n }, (_, i) => 1 + (2.5 * i) / (n - 1));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => Math.min(2.4, (6.4 * x) / sum));
}

// 走完這一側或這一層之後，把結果收進局面。
function settle(board, step, { start, lead = [], events = [] }) {
  const { mid } = step;
  const { floor } = mid;
  const speed = floor < 2 ? 0.7 : floor === LAST ? 1.3 : 0.9;
  const beats = [...lead, ...paced(step.beats, speed)];
  const log = [...board.events, ...events, ...step.events];
  const planks = board.planks.map((list, f) => (f === floor ? drawn(mid) : list));
  if (step.duel) return { ...board, stage: 'duel', mid, duel: step.duel, planks, events: log, last: { floor, start, beats, acts: mid.acts } };

  const add = (kind, seconds, data = {}) => beats.push({ kind, seconds: seconds * speed, ...data });
  add('down', 0.65, { order: mid.now });
  const fish = feed(mid.before, mid.now, mid.acts);
  fish.forEach((f) => {
    add(f.other ? 'fish' : 'nofish', f.other ? 1 : 0.9, f);
    log.push(f.other ? { floor, kind: 'fish', by: f.c, to: f.other } : { floor, kind: 'fishmiss', by: f.c, to: f.asleep });
  });
  const order = fish.at(-1)?.order ?? mid.now;
  beats.push({ kind: 'land', seconds: 0.3, order });
  const n = order.length;
  if (floor === DOOR_TURN - 1) {
    beats.push({ kind: 'gala', seconds: 1 });
    reveals(n).forEach((seconds, i) => beats.push({ kind: 'flip', seconds, i }));
    beats.push({ kind: 'rest', seconds: 0.8 });
  }
  if (floor === LAST) {
    beats.push({ kind: 'home', seconds: 1.5, order });
    for (let i = 0; i < n; i += 1) beats.push({ kind: 'door', seconds: 0.35 + (0.75 * i) / (n - 1), i }); // 越後面開得越慢
    beats.push({ kind: 'end', seconds: 1.2, order });
  }
  const stage = floor === LAST ? 'end' : floor === 0 ? 'act' : floor === DOOR_TURN - 1 ? 'wish' : 'talk';
  // 最後決戰前，魚乾與裝睡補回 1 次；假橋整場就 1 次。
  const used = floor + 1 === LAST ? Object.fromEntries(board.players.map((id) => [id, board.used[id].filter((k) => k === 'fake')])) : board.used;
  return {
    ...board, stage, floor: floor + 1, order, used, planks, mid: null, duel: null, says: {}, events: log,
    last: { floor, start, beats, acts: mid.acts },
  };
}

export const rules = {
  id: 'wits',
  name: '鬥智模式',
  opening: true,
  paced: true, // 訊息照時段送，見 room.js 的 book()
  whispers: true,
  turns: () => 4 + 3 * 4, // 最多：開局、2 層、許願，加上 3 層各有放話、出招與 2 次對決
  ended: (board) => board.stage === 'end',
  keyTurns: () => [DOOR_TURN],

  step(board) {
    if (board.stage === 'wish' || board.stage === 'talk') return { open: true, strict: false, seeds: false };
    if (board.stage === 'duel') return { actors: pairsActors(board.duel), strict: false, seeds: false };
    // 門後是什麼已經公開，所以第 3 層起看完別人的招式才收回自己的，視同棄權。
    if (board.stage === 'act' && board.floor !== DOOR_TURN - 1) return { strict: board.floor >= DOOR_TURN, seeds: false };
    return {};
  },
  pickMs: (turn, board) => ({ open: 8000, wish: 8000, talk: 12000, duel: 4000 }[board.stage] ?? (board.floor < 2 ? 8000 : 10000)),
  showMs: (board) => board.last.beats.reduce((t, b) => t + b.seconds, 0) * 1000,

  init: ({ players, quota }) => ({
    players, quota, stage: 'open', floor: 0, order: null, base: null, planks: null, doors: null, last: null,
    mid: null, duel: null, says: {}, wishes: {}, pubs: {}, events: [],
    used: Object.fromEntries(players.map((id) => [id, []])),
  }),

  validMove(board, id, m) {
    if (board.stage === 'open') return isOpening(m);
    if (board.stage === 'duel') return only(m, ['h', 'go']) && [0, 1, 2].includes(m.h) && typeof m.go === 'boolean' && pairsActors(board.duel).includes(id);
    return board.stage === 'act' && only(m, ['a']) && Array.isArray(m.a) && m.a.length <= maxActs(board)
      && m.a.every((a) => only(a, ['k', 'd']) && MOVES.some(([k, d]) => a.k === k && a.d === d) && can(board, id, a.k, a.d)) && fits(m.a);
  },
  autoMove: () => null, // 逾時或斷線視為不出招、不出拳

  validTalk(board, id, body) {
    if (board.stage === 'wish') return only(body, ['h']) && typeof body.h === 'string' && /^[0-9a-f]{64}$/.test(body.h);
    return board.stage === 'talk' && only(body, ['say', 'box']) && (body.say === undefined || validSay(board, id, body.say))
      && (body.box === undefined || isBox(body.box));
  },
  validWhisper: (board, w) => !!board && only(w, ['k', 'to']) && WHISPERS.includes(w.k)
    && (w.k === 'gang' ? board.players.includes(w.to) : !('to' in w)),
  hear(board, talk) {
    const pick = (key) => Object.fromEntries(Object.entries(talk).filter(([, x]) => x[key]).map(([id, x]) => [id, x[key]]));
    if (board.stage === 'wish') return { ...board, stage: 'talk', wishes: pick('h') };
    return { ...board, stage: 'act', says: pick('say') };
  },

  apply(board, { moves, rng, auto }) {
    const n = board.players.length;
    if (board.stage === 'open') {
      const base = Array.from({ length: FLOORS }, () => baseBridges(n, rng));
      const order = rng.shuffle(board.players);
      const pubs = Object.fromEntries(board.players.filter((id) => moves[id]?.pub).map((id) => [id, moves[id].pub]));
      return {
        ...board, stage: 'act', order, base, pubs, planks: base.map((gaps) => gaps.map((g) => ({ g, fresh: false }))),
        last: { floor: -1, start: null, beats: [{ kind: 'start', seconds: 2 }], acts: {} },
      };
    }
    if (board.stage === 'duel') {
      const start = { order: board.mid.now, planks: board.planks, side: board.mid.side, says: board.says };
      return settle(board, walk(board.mid, moves), { start });
    }
    const { floor } = board;
    const acts = Object.fromEntries(board.players.map((id) => [id, moves[id]?.a ?? []]));
    const laid = lay(board.base[floor], board.order, acts);
    const used = Object.fromEntries(board.players.map((id) => [id, [...board.used[id], ...acts[id].map((a) => a.k).filter((k) => ['fish', 'sleep', 'fake'].includes(k))]]));
    // 沒送出招式的人（多半是斷線）不蓋章。
    const verdicts = Object.fromEntries(Object.entries(board.says).filter(([id]) => !auto?.includes(id)).map(([id, say]) => [id, honest(say, id, acts[id], board.order)]));
    // 用假橋騙人的，在假橋露餡之前看起來像說到做到。
    const looks = Object.fromEntries(Object.keys(verdicts).map((id) => [id, honest(board.says[id], id, acts[id].map((a) => (a.k === 'fake' ? { ...a, k: 'plank' } : a)), board.order)]));
    const events = Object.entries(verdicts).map(([who, ok]) => ({ floor, kind: ok ? 'truth' : 'lie', who }));
    laid.cut.forEach(({ g, by }) => events.push({ floor, kind: 'cut', by, g }));
    const speed = floor < 2 ? 0.7 : 1;
    const any = Object.values(acts).some((a) => a.length);
    const lead = [{ kind: 'say', seconds: (any ? (n > 6 ? 3 : 1.9) : Object.keys(verdicts).length ? 1.9 : 0.9) * speed, built: laid.built, looks }];
    if (laid.cut.length) lead.push({ kind: 'cut', seconds: 0.8 * speed, cut: laid.cut });
    const start = { order: board.order, planks: board.planks, side: null, says: board.says };
    // 第 2 層鎖定後，才用大家合併的亂數決定每扇門的項目。
    const doors = floor === DOOR_TURN - 1 ? rng.shuffle(slots(board.quota)) : board.doors;
    const mid = { floor, acts, verdicts, before: board.order, now: board.order, side: 0, duels: floor >= DOOR_TURN, built: laid.built, live: laid.live, fakes: laid.fakes };
    return settle({ ...board, used, doors }, walk(mid), { start, lead, events });
  },

  finish: (board) => ({ dealt: Object.fromEntries(board.order.map((id, l) => [id, board.doors[l]])), doors: board.doors }),
};

/** 給賽後統計用：每個人各做了幾次什麼。 */
export function tally(events, players) {
  const out = Object.fromEntries(players.map((id) => [id, { swapped: 0, blocked: 0, tricked: 0, trick: 0, lie: 0, truth: 0, win: 0, lose: 0, fished: 0, fish: 0, cut: 0, block: 0 }]));
  const add = (id, key) => { if (out[id]) out[id][key] += 1; };
  for (const e of events) {
    if (e.kind === 'swap') { add(e.a, 'swapped'); add(e.b, 'swapped'); }
    if (e.kind === 'blocked') { add(e.to, 'blocked'); add(e.by, 'block'); }
    if (e.kind === 'tricked') { add(e.who, 'tricked'); e.by.forEach((id) => add(id, 'trick')); }
    if (e.kind === 'lie' || e.kind === 'truth') add(e.who, e.kind);
    if (e.kind === 'duel' && e.winner) { add(e.winner, 'win'); add(e.winner === e.a ? e.b : e.a, 'lose'); }
    if (e.kind === 'fish') { add(e.to, 'fished'); add(e.by, 'fish'); }
    if (e.kind === 'cut') e.by.forEach((id) => add(id, 'cut'));
  }
  return out;
}

// ---- 給畫面用的試算：假設接下來沒有別人動手 ----

const calmWalk = (mid) => walk({ ...mid, duels: false, live: [...mid.live, ...mid.fakes.filter((f) => f.g % 2 >= mid.side).map((f) => f.g)], fakes: [] }).mid.now;
const downFrom = (board, order, floor) => {
  let now = order;
  for (let f = floor; f < FLOORS; f += 1) now = calmWalk({ floor: f, now, side: 0, live: board.base[f], fakes: [] });
  return now;
};
/** 出招前：這層走完在哪條路線（next），最後到哪扇門（door）。 */
export function forecast(board, id, list) {
  const acts = { [id]: list };
  const laid = lay(board.base[board.floor], board.order, acts);
  const crossed = walk({ floor: board.floor, now: board.order, side: 0, duels: false, live: laid.live, fakes: laid.fakes }).mid.now;
  const next = feed(board.order, crossed, acts).at(-1)?.order ?? crossed;
  return { next: next.indexOf(id), door: downFrom(board, next, board.floor + 1).indexOf(id) };
}
/** 對決中：贏了過橋或擋住，最後各會到哪扇門。還沒露餡的假橋當成真的，不洩漏。 */
export function forecastDuel(board, id, go) {
  const { mid } = board;
  const solid = { ...mid, live: [...mid.live, ...mid.fakes.filter((f) => f.g % 2 >= mid.side).map((f) => f.g)], fakes: [] };
  const mine = board.duel.find((p) => p.a === id || p.b === id);
  const picks = go ? {} : { [id]: { h: 0, go: false } };
  if (!mine) return null;
  const side = walk({ ...solid, duels: true }, picks);
  const crossed = side.duel ? calmWalk(side.mid) : side.mid.now;
  const next = feed(mid.before, crossed, mid.acts).at(-1)?.order ?? crossed;
  return downFrom(board, next, mid.floor + 1).indexOf(id);
}

// 依這個順序頒，最多 4 個。count 是算幾次，text 說明得獎原因。
const PRIZES = [
  ['搗蛋王', (t) => t.trick + t.cut + t.fish + t.block, (n) => `放假橋、拆橋、換位置、擋路，一共得手 ${n} 次`],
  ['貓拳王', (t) => t.win, (n) => `猜拳贏了 ${n} 次`],
  ['大騙子', (t) => t.lie, (n) => `說謊 ${n} 次`],
  ['最倒楣的貓', (t) => t.tricked + t.fished + t.lose, (n) => `踩空、被換走、猜拳輸，一共 ${n} 次`],
  ['老實貓', (t) => (t.lie ? 0 : t.truth), (n) => `說到做到 ${n} 次，沒說過謊`],
];
/** 賽後頒獎：[{ title, who, text }]。同分並列，沒發生就不頒。 */
export function awards(events, players) {
  const t = tally(events, players);
  return PRIZES.flatMap(([title, count, text]) => {
    const best = Math.max(0, ...players.map((id) => count(t[id])));
    return best ? [{ title, who: players.filter((id) => count(t[id]) === best), text: text(best) }] : [];
  }).slice(0, 4);
}
