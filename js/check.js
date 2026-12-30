// 網路來的東西一律先過這裡，格式不對就丟掉。
import { cleanName, nameKey } from './names.js';
import { isItems, itemProblems } from './items.js';

export { cleanName, nameKey };
export const MAX_PLAYERS = 12;
export const MIN_PLAYERS = 2;
export const MAX_TURNS = 16;
export const CATS = 12;
export const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const MOVE_MAX = 400;
export const MAX_AGAIN = 5; // 同一回合最多重新封條幾次

export const VERSION = 2; // 狀態格式的版本；改到舊頁面看不懂時加 1

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isId = (x) => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x);
const isHash = (x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const isTime = (x) => Number.isFinite(x) && x >= 0 && x < 1e14;
const isMove = (x) => x === null || (isObj(x) && JSON.stringify(x).length <= MOVE_MAX);
const isIds = (x) => Array.isArray(x) && x.length <= MAX_PLAYERS && x.every(isId) && new Set(x).size === x.length;
const isMap = (x, ok) => isObj(x) && Object.keys(x).length <= MAX_PLAYERS
  && Object.entries(x).every(([k, v]) => isId(k) && ok(v));
const isReveal = (x) => isObj(x) && isHash(x.seed) && isMove(x.move ?? null);

const isName = (x) => typeof x === 'string' && x.length > 0 && cleanName(x) === x;

export const cleanCode = (raw) => String(raw ?? '').normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 4);
export const isCode = (x) => typeof x === 'string' && x.length === 4 && [...x].every((c) => CODE_CHARS.includes(c));

const PHASES = ['lobby', 'talk', 'pick', 'seal', 'reveal', 'show', 'done', 'void'];

const isBody = (x) => isObj(x) && isMove(x);
const isAgain = (x) => Array.isArray(x) && x.length <= MAX_AGAIN && x.every(isIds);
const isTalk = (x) => isObj(x) && typeof x.done === 'boolean' && (x.body === null || isBody(x.body));
const isWish = (x) => isObj(x) && isInt(x.w, -1, 5) && typeof x.salt === 'string' && /^[0-9a-f]{32}$/.test(x.salt);

function isLogEntry(e) {
  if (isObj(e) && Object.hasOwn(e, 'talk')) return Object.keys(e).length === 1 && isMap(e.talk, isBody);
  return isObj(e) && isMap(e.commits, isHash) && isIds(e.contributors) && isMap(e.reveals, isReveal) && isIds(e.missing)
    && (e.again === undefined || isAgain(e.again));
}

export function isState(s) {
  if (!isObj(s) || s.v !== VERSION || !isCode(s.room) || !isId(s.host) || !PHASES.includes(s.phase)) return false;
  if (!isInt(s.epoch, 1, 1e6) || !isInt(s.rev, 1, 1e9) || !isInt(s.round, 1, 1e6)) return false;
  if (!Array.isArray(s.players) || s.players.length < 1 || s.players.length > MAX_PLAYERS) return false;
  if (!s.players.every((p) => isObj(p) && isId(p.id) && isName(p.name) && isInt(p.cat, 0, CATS - 1))) return false;
  if (new Set(s.players.map((p) => p.cat)).size !== s.players.length) return false;
  if (new Set(s.players.map((p) => p.id)).size !== s.players.length) return false;
  if (new Set(s.players.map((p) => nameKey(p.name))).size !== s.players.length) return false;
  if (!isItems(s.items) || typeof s.custom !== 'boolean') return false;
  // 等候室裡可以還沒填完；開始之後就必須完整。
  if (s.phase !== 'lobby' && itemProblems(s.items, s.players.length).length) return false;
  if (typeof s.game !== 'string' || s.game.length > 40 || !isInt(s.turns, 1, MAX_TURNS)) return false;
  if (!isTime(s.at) || !isTime(s.until)) return false;
  if (!isMap(s.commits, isHash) || !isIds(s.placed) || !isIds(s.acks)) return false;
  if (s.contributors !== null && !isIds(s.contributors)) return false;
  if (!isAgain(s.again)) return false;
  if (!isMap(s.reveals, isReveal) || !isMap(s.talk, isTalk) || !isMap(s.wishes, isWish)) return false;
  if (!Array.isArray(s.log) || s.log.length > s.turns || !s.log.every(isLogEntry)) return false;
  return s.digest === null || isHash(s.digest);
}

const BODY = {
  hello: (m) => isInt(m.epoch, 0, 1e6) && isInt(m.rev, 0, 1e9),
  state: (m) => isTime(m.now) && isState(m.s),
  beat: (m) => isTime(m.now) && isInt(m.epoch, 1, 1e6) && isInt(m.rev, 1, 1e9),
  join: (m) => isName(m.name),
  no: (m) => isId(m.to) && ['name', 'full', 'started'].includes(m.why),
  leave: () => true,
  cat: (m) => isInt(m.cat, 0, CATS - 1),
  commit: (m) => isInt(m.round, 1, 1e6) && isInt(m.turn, 0, MAX_TURNS) && isHash(m.commit) && typeof m.placed === 'boolean',
  talk: (m) => isInt(m.round, 1, 1e6) && isInt(m.turn, 0, MAX_TURNS) && isTalk(m),
  wish: (m) => isInt(m.round, 1, 1e6) && isWish(m),
  emote: (m) => isInt(m.round, 1, 1e6) && isInt(m.k, 0, 3),
  ack: (m) => isInt(m.round, 1, 1e6) && isHash(m.lock) && [undefined, true].includes(m.used),
  reveal: (m) => isId(m.id) && isInt(m.round, 1, 1e6) && isInt(m.turn, 0, MAX_TURNS) && isHash(m.seal) && isReveal(m),
};

/** 房間裡有人用不同版本的頁面時，回傳對方的版本；其他情況是 null。 */
export function otherVersion(m) {
  return isObj(m) && isId(m.from) && m.t === 'state' && isObj(m.s) && isInt(m.s.v, 1, 1e6) && m.s.v !== VERSION ? m.s.v : null;
}

export function isMessage(m) {
  try {
    return isObj(m) && isId(m.from) && Object.hasOwn(BODY, m.t) && BODY[m.t](m);
  } catch {
    return false;
  }
}
