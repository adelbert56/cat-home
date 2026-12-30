// 公平性核心：先承諾再公開、合併亂數、逐回合重播驗算。全部是純函式，不碰網路與畫面。
import { sha256, hashText, canonical } from './hash.js';

const TAG = 'ladderdraw/v1';

// 由種子展開的亂數來源。int() 用拒絕取樣，沒有取餘數偏差。
export function makeRng(seedText) {
  let counter = 0;
  let block = new Uint8Array(0);
  let pos = 0;
  const encoder = new TextEncoder();
  const byte = () => {
    if (pos >= block.length) {
      block = sha256(encoder.encode(`${TAG}/rng|${seedText}|${counter}`));
      counter += 1;
      pos = 0;
    }
    pos += 1;
    return block[pos - 1];
  };
  const u32 = () => ((byte() << 24) | (byte() << 16) | (byte() << 8) | byte()) >>> 0;
  const int = (max) => {
    if (!Number.isInteger(max) || max < 1) throw new RangeError('max');
    const limit = 2 ** 32 - (2 ** 32 % max);
    let x = u32();
    while (x >= limit) x = u32();
    return x % max;
  };
  const shuffle = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  return { int, shuffle };
}

// 直接用瀏覽器亂數取均勻整數（房號用）。
export function secureInt(max) {
  const limit = 2 ** 32 - (2 ** 32 % max);
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= limit);
  return a[0] % max;
}

export function commitOf({ room, round, turn, id, seed, move }) {
  return hashText(canonical([`${TAG}/commit`, room, round, turn, id, seed, move ?? null]));
}

export function startChain(s) {
  return hashText(canonical([`${TAG}/start`, s.room, s.round, s.game, s.turns, s.players, s.items]));
}

export function lockHash(chain, turn, commits) {
  return hashText(canonical([`${TAG}/lock`, chain, turn, commits]));
}

// 封條：鎖定後的承諾名單加上「誰會提供亂數」。每台裝置每回合只替一張封條公開亂數。
export function sealHash(lock, contributors) {
  return hashText(canonical([`${TAG}/seal`, lock, contributors]));
}

// 開局就先送出的雜湊：之後決定獎項的那幾回合，只能公開當初承諾的亂數。
export function keyHash({ room, round, turn, id, seed }) {
  return hashText(canonical([`${TAG}/key`, room, round, turn, id, seed]));
}

export const keyTurns = (game, turns) => game.keyTurns?.(turns) ?? Array.from({ length: turns }, (_, i) => i);

/**
 * 這一回合怎麼進行。玩法沒提供 step() 就照預設：全員暗中出招、人人提供亂數、決定獎項的回合要先封條。
 *   open    公開說話，不走承諾與公開
 *   actors  這回合輪到誰
 *   strict  鎖定後不公開就棄權，所以先收齊回報再公開
 *   seeds   需要大家的亂數；不需要時，沒出招的人什麼都不用送
 */
export function stepOf(s, game, turn, board) {
  return { open: false, actors: s.players.map((p) => p.id), strict: keyTurns(game, s.turns).includes(turn), seeds: true, ...game.step?.(board) };
}

// 願望先送雜湊，賽後才公開內容。
export function wishHash({ room, round, id, w, salt }) {
  return hashText(canonical([`${TAG}/wish`, room, round, id, w, salt]));
}

// 有開局回合的玩法：檢查這個人公開的亂數是不是開局承諾的那一份。開局時不在線的人沒有承諾可比，照一般回合處理。
export function keyOk(s, game, turn, id, seed) {
  if (!game.opening || turn === 0) return true;
  const index = keyTurns(game, s.turns).indexOf(turn);
  const promised = s.log[0]?.reveals[id]?.move?.keys;
  return index === -1 || !promised || promised[index] === keyHash({ room: s.room, round: s.round, turn, id, seed });
}

function nextChain(seal, reveals, missing, again = []) {
  const seeds = Object.keys(reveals).sort().map((id) => [id, reveals[id].seed]);
  return hashText(canonical([`${TAG}/mix`, seal, seeds, [...missing].sort(), ...(again.length ? [again] : [])]));
}

export class FairError extends Error {
  constructor(code, detail = '') {
    super(code + (detail ? `:${detail}` : ''));
    this.code = code;
  }
}

/**
 * 從頭重播一場，回傳目前局面。任何對不上的地方都丟 FairError。
 * s.log 每筆是一個已揭曉的回合：{ commits, contributors, reveals, missing }，
 * 有人全數掉線而重新封條時多一個 again（之前作廢的提供者名單）；公開說話的回合則是 { talk }
 */
export function replay(s, game) {
  const ids = s.players.map((p) => p.id);
  const quota = s.items.map((x) => x.count);
  let chain = startChain(s);
  let board = game.init({ players: ids, quota, turns: s.turns });
  const withheld = new Set();
  const ended = () => (game.ended ? game.ended(board) : turns.length === s.turns);
  const turns = [];
  s.log.forEach((entry, turn) => {
    if (ended()) throw new FairError('too-long');
    const step = stepOf(s, game, turn, board);
    if (step.open !== !!entry.talk) throw new FairError('turn-kind');
    if (step.open) {
      const talk = Object.fromEntries(ids.filter((id) => entry.talk[id] && game.validTalk(board, id, entry.talk[id])).map((id) => [id, entry.talk[id]]));
      chain = hashText(canonical([`${TAG}/talk`, chain, turn, entry.talk]));
      board = game.hear(board, talk);
      turns.push({ moves: {}, auto: [], seal: null, missing: [], thin: false });
      return;
    }
    const { commits, contributors, reveals, missing, again = [] } = entry;
    const lock = lockHash(chain, turn, commits);
    const seal = sealHash(lock, contributors);
    const voided = again.map((ids0) => sealHash(lock, ids0));
    const listed = [...Object.keys(reveals), ...missing].sort();
    if (canonical(listed) !== canonical([...contributors].sort())) throw new FairError('reveal-list');
    if (step.seeds && Object.keys(reveals).length === 0) throw new FairError('no-entropy');
    for (const id of contributors) {
      if (!step.actors.includes(id) || !commits[id]) throw new FairError('unknown-player', id);
    }
    for (const [id, r] of Object.entries(reveals)) {
      const c = commitOf({ room: s.room, round: s.round, turn, id, seed: r.seed, move: r.move });
      if (c !== commits[id]) throw new FairError('bad-reveal', id);
      if (!keyOk(s, game, turn, id, r.seed)) throw new FairError('bad-key', id);
    }
    if (step.strict) missing.forEach((id) => withheld.add(id));
    chain = nextChain(seal, reveals, missing, again);
    const rng = makeRng(`${chain}|turn`);
    const moves = {};
    const auto = [];
    for (const id of ids) {
      const move = reveals[id]?.move ?? null;
      if (move !== null && game.validMove(board, id, move)) moves[id] = move;
      else {
        moves[id] = game.autoMove(board, id, rng);
        auto.push(id);
      }
    }
    board = game.apply(board, { turn, moves, rng, auto });
    turns.push({ moves, auto, seal, voided, missing, thin: step.seeds && Object.keys(reveals).length < 2 });
  });
  const out = { chain, board, turns, outcome: null };
  if (ended()) out.outcome = finish(quota, game, board, chain, ids, withheld);
  out.digest = hashText(canonical([chain, out.outcome]));
  return out;
}

function finish(quota, game, board, chain, ids, withheld) {
  const { dealt, ...extra } = game.finish(board, { rng: makeRng(`${chain}|finish`), quota, players: ids });
  const count = quota.map(() => 0);
  for (const id of ids) {
    if (!(dealt[id] in count)) throw new FairError('quota');
    count[dealt[id]] += 1;
  }
  if (count.some((c, i) => c !== quota[i])) throw new FairError('quota');
  // 決定獎項的回合，鎖定後不公開亂數的人視同棄權：不分配項目，名額空出來公告，避免靠不公開替自己換結果。
  const prizes = {};
  const open = quota.map(() => 0);
  for (const id of ids) {
    if (withheld.has(id)) open[dealt[id]] += 1;
    else prizes[id] = dealt[id];
  }
  return { ...extra, prizes, forfeits: ids.filter((id) => withheld.has(id)), open };
}
