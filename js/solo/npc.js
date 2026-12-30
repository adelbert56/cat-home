// 電腦貓的腦袋。只看得到一般玩家也看得到的東西：公開的局面、大家說過的話、說給自己聽的悄悄話。
// 決定全部由 look() 挑出來的公開資訊與自己的亂數算出，不碰連線與畫面。
import { HANDS, MOVES, WHISPERS, beats, can, fits, forecastDuel, lay, maxActs, feed, walk, FLOORS } from '../games/wits/rules.js';
import { isConsolation, isRaffle } from '../games/mood.js';
import { MOVES as QUICK, can as quickCan, resolve } from '../games/cats/rules.js';

// lie 說謊的機率；bold 多愛動手害人；talk 開口的機率；shout 嗆聲的機率；skill 模擬幾次別人的反應，越多越準
export const CHARACTERS = [
  { id: 'honest', name: '電腦老實米糕', label: '老實', cat: 2, pose: 'cheer', lie: 0.03, bold: 0, talk: 0.95, shout: 0.12, skill: 10, emotes: [0, 3] },
  { id: 'liar', name: '電腦愛騙布丁', label: '愛騙人', cat: 1, pose: 'smug', lie: 0.85, bold: 0.12, talk: 1, shout: 0.25, skill: 10, emotes: [2, 0] },
  { id: 'rascal', name: '電腦搗蛋花生', label: '愛搗蛋', cat: 0, pose: 'punch', lie: 0.45, bold: 0.4, talk: 0.8, shout: 0.5, skill: 5, emotes: [1, 1, 3] },
  { id: 'shy', name: '電腦膽小豆花', label: '膽小', cat: 9, pose: 'sad', lie: 0.12, bold: -0.25, talk: 0.6, shout: 0.08, skill: 7, emotes: [2] },
  { id: 'sharp', name: '電腦精明芝麻', label: '精明', cat: 4, pose: 'smug', lie: 0.4, bold: 0.04, talk: 0.85, shout: 0.15, skill: 24, emotes: [1, 0] },
];
export const characterOf = (name) => CHARACTERS.find((c) => c.name === name) ?? null;

const HURT = ['saw', 'fish', 'fake'];

/**
 * 從房間挑出一般玩家看得到的資訊。沒露餡的假橋、別人還沒公開的招式與拳都不在裡面。
 * 假橋所在的這一層，連「誰說謊」都還不能算數，因為畫面上要等露餡才蓋章。
 */
export function look(room) {
  const { s, result, me } = room;
  const b = result.board;
  const mask = (list) => list?.map((a) => (a.k === 'fake' ? { ...a, k: 'plank' } : a));
  const mid = b.mid && {
    ...b.mid, verdicts: null, fakes: [], live: [...b.mid.live, ...b.mid.fakes.filter((f) => f.g % 2 >= b.mid.side).map((f) => f.g)],
    acts: Object.fromEntries(Object.entries(b.mid.acts).map(([id, list]) => [id, mask(list)])),
  };
  const now = b.mid?.floor ?? b.floor;
  return {
    me: me.id, kind: s.game, items: s.items, players: s.players.map((p) => p.id), turn: s.log.length,
    board: { ...b, mid, events: b.events?.filter((e) => e.floor < now), last: null },
    says: { ...b.says, ...Object.fromEntries(Object.entries(s.talk ?? {}).filter(([, x]) => x.body?.say).map(([id, x]) => [id, x.body.say])) },
    heard: room.heard.filter((x) => x.round === s.round && x.turn >= s.log.length - 1).map(({ from, w }) => ({ from, w })),
  };
}

const roll = (rng, p) => rng.int(10000) < p * 10000;
const oneOf = (rng, list) => list[rng.int(list.length)];

// ---- 鬥智模式 ----

/** 自己可以出的全部組合；第一個是不出招 */
function options(view) {
  const { board, me } = view;
  const one = MOVES.filter(([k, d]) => can(board, me, k, d)).map(([k, d]) => ({ k, d }));
  const out = [[], ...one.map((a) => [a])];
  if (maxActs(board) === 2) one.forEach((a, i) => one.slice(i + 1).forEach((b) => { if (fits([a, b])) out.push([a, b]); }));
  return out;
}
// 猜別人會做什麼：有宣告就看他以前說謊的比例決定信不信，沒宣告就隨機
function guess(view, rng) {
  const { board, me, says } = view;
  const acts = {};
  for (const id of board.order) {
    if (id === me) continue;
    const said = says[id]?.k;
    const lies = board.events.filter((e) => e.kind === 'lie' && e.who === id).length;
    const truths = board.events.filter((e) => e.kind === 'truth' && e.who === id).length;
    const trust = (truths + 1.5) / (lies + truths + 3);
    const claim = { stay: [], left: [{ k: 'plank', d: -1 }], right: [{ k: 'plank', d: 1 }], saw: [{ k: 'saw', d: 0 }] }[said];
    if (claim && roll(rng, trust) && claim.every((a) => can(board, id, a.k, a.d))) { acts[id] = claim; continue; }
    const legal = MOVES.filter(([k, d]) => can(board, id, k, d) && (k !== 'fake' || roll(rng, 0.3)));
    acts[id] = roll(rng, 0.25) || !legal.length ? [] : [oneOf(rng, legal)].map(([k, d]) => ({ k, d }));
  }
  return acts;
}
/** 大家這樣出招的話，自己最後站在哪扇門前。之後的樓層只算原有的橋。 */
function landing(board, acts, me) {
  const laid = lay(board.base[board.floor], board.order, acts);
  const pass = (floor, now, live, fakes) => walk({ floor, now, side: 0, duels: false, live, fakes }).mid.now;
  const crossed = pass(board.floor, board.order, laid.live, laid.fakes);
  let now = feed(board.order, crossed, acts).at(-1)?.order ?? crossed;
  for (let f = board.floor + 1; f < FLOORS; f += 1) now = pass(f, now, board.base[f], []);
  return now.indexOf(me);
}
/** 每種出招的分數：走到想要的門的機會，加上個性的偏好 */
function rate(view, mind, rng) {
  const { board, me } = view;
  const { who, wish } = mind;
  const worlds = Array.from({ length: who.skill }, () => guess(view, rng));
  const friends = view.heard.filter((h) => h.w.k === 'truce').map((h) => h.from);
  return options(view).map((list) => {
    let hit = 0;
    if (board.doors && wish >= 0) for (const w of worlds) hit += board.doors[landing(board, { ...w, [me]: list }, me)] === wish ? 1 : 0;
    else if (!board.doors) hit = worlds.length / 2;
    let score = worlds.length ? hit / worlds.length : 0;
    const l = board.order.indexOf(me);
    for (const a of list) {
      if (HURT.includes(a.k)) score += who.bold;
      else if (who.bold < 0 && a.k === 'sleep') score += 0.18;
      if (a.k === 'fake' && who.lie > 0.5) score += 0.2;
      // 一次性的招留到知道門後是什麼再用
      if (!board.doors && ['fish', 'sleep', 'fake'].includes(a.k)) score -= 0.5;
      const target = a.d ? board.order[l + (a.k === 'fish' ? 2 : 1) * a.d] : null;
      if (friends.includes(target)) score -= 0.6 - who.lie * 0.6;
    }
    // 沒有差別時，愛動手的會動手，膽小的不動
    score += (list.length ? 0.03 : 0.02 - who.bold / 4) + rng.int(100) / 2500;
    return { list, score };
  }).sort((a, b) => b.score - a.score);
}

const claimOf = (list) => {
  if (list.every((a) => a.k === 'sleep')) return { k: 'stay' };
  const a = list.find((x) => x.k === 'plank' || x.k === 'saw');
  return a ? { k: a.k === 'saw' ? 'saw' : a.d < 0 ? 'left' : 'right' } : null;
};
/** 放話：先想好這層要做什麼，再決定要說真話還是假話 */
export function plan(now, mind, rng) {
  const { who } = mind;
  const view = { ...now, board: { ...now.board, stage: 'act' } }; // 說話時先想接下來能出什麼招
  const { list } = rate(view, mind, rng)[0];
  const truth = claimOf(list);
  const others = view.players.filter((id) => id !== view.me);
  const lie = roll(rng, who.lie);
  let say = truth;
  if (lie) {
    const wrong = ['stay', 'left', 'right', 'saw'].filter((k) => k !== truth?.k && !(k === 'left' && list.some((a) => a.k === 'plank' && a.d < 0)) && !(k === 'right' && list.some((a) => a.k === 'plank' && a.d > 0)));
    say = { k: oneOf(rng, wrong) };
    // 放假橋最會騙人的說法，是說自己真的要搭
    const fake = list.find((a) => a.k === 'fake');
    if (fake) say = { k: fake.d < 0 ? 'left' : 'right' };
  } else if (!truth && others.length > 1) {
    const l = view.board.order.indexOf(view.me);
    const fish = list.find((a) => a.k === 'fish');
    if (fish) say = { k: 'gang', to: view.board.order[l + 2 * fish.d] };
  }
  if (!lie && who.id === 'shy' && !list.some((a) => a.d) && others.length > 1 && roll(rng, 0.5)) say = { k: 'truce', to: oneOf(rng, others) };
  if (say?.to === undefined && say && !['stay', 'left', 'right', 'saw'].includes(say.k)) say = null;
  let whisper = null;
  if (roll(rng, who.talk * 0.35)) {
    const to = oneOf(rng, others);
    const third = others.filter((id) => id !== to);
    const k = who.id === 'rascal' && third.length ? 'gang' : oneOf(rng, who.lie > 0.4 ? ['truce', 'swap', 'stay'] : ['truce', truth?.k && WHISPERS.includes(truth.k) ? truth.k : 'truce']);
    whisper = { to, w: k === 'gang' ? { k, to: oneOf(rng, third) } : { k } };
  }
  return { list, say: roll(rng, who.talk) ? say : null, whisper };
}
/** 出招：說真話的人照說好的做；其他人看了大家的宣告可能改變主意 */
export function choose(view, mind, rng) {
  const all = rate(view, mind, rng);
  const planned = mind.plan && all.find((x) => JSON.stringify(x.list) === JSON.stringify(mind.plan));
  if (planned && (mind.said || planned.score >= all[0].score - 0.12)) return { a: planned.list };
  // 前面兩層還不知道門後是什麼，隨性一點
  if (!view.board.doors) return { a: oneOf(rng, all.slice(0, 3)).list };
  return { a: all[0].list };
}
export function duel(view, mind, rng) {
  const { board, me } = view;
  const { who, wish } = mind;
  const [go, stay] = [true, false].map((x) => board.doors[forecastDuel(board, me, x)] === wish);
  const pair = board.duel.find((p) => p.a === me || p.b === me);
  const rival = pair.a === me ? pair.b : pair.a;
  const want = go !== stay ? go : roll(rng, 0.5 - who.bold / 2);
  // 記得對方以前出過什麼，出能贏他最常出的那一拳；不是每次都這樣，才不會被看穿
  const seen = [0, 0, 0];
  board.events.filter((e) => e.kind === 'duel').forEach((e) => { const h = e.a === rival ? e.ha : e.b === rival ? e.hb : null; if (h !== null) seen[h] += 1; });
  const top = seen.indexOf(Math.max(...seen));
  const smart = seen[top] > 0 && roll(rng, who.skill > 15 ? 0.6 : 0.25);
  const h = smart ? HANDS.findIndex((_, i) => beats(i, top) === 1) : who.id === 'rascal' && roll(rng, 0.3) ? 1 : rng.int(3);
  return { h, go: want };
}
export function wish(view, mind, rng) {
  const n = view.items.map((_, i) => view.board.doors.filter((x) => x === i).length);
  const here = n.map((_, i) => i).filter((i) => n[i] > 0);
  // 精明的挑走得到的，膽小的偶爾隨緣，其他人照喜好
  if (mind.who.id === 'shy' && roll(rng, 0.2)) return -1;
  // 抽獎時沒有人會想要安慰項目，而且越前面的獎越想要
  const prizes = isRaffle(view.items) ? here.filter((i) => !isConsolation(view.items[i].name)) : [];
  if (prizes.length) return prizes.find(() => roll(rng, 0.65)) ?? prizes[0];
  if (mind.who.skill > 15) return here.reduce((a, b) => (n[b] > n[a] ? b : a));
  return oneOf(rng, here);
}

// ---- 快速模式：第 3 層亮燈前不知道門後是什麼，亮燈後決定要搶還是要躲 ----

export function quick(view, mind, rng) {
  const { board, me } = view;
  const legal = QUICK.filter(([k, d]) => quickCan(board, me, k, d)).map(([k, d]) => ({ k, d }));
  const chase = mind.chase ?? true;
  const tries = [null, ...legal].map((move) => {
    let score = rng.int(100) / 2500;
    if (move && HURT.includes(move.k)) score += mind.who.bold;
    if (move && !board.lamp && ['fish', 'sleep'].includes(move.k)) score -= 0.5;
    if (board.lamp) {
      for (let i = 0; i < mind.who.skill; i += 1) {
        const acts = Object.fromEntries(board.order.map((id) => {
          if (id === me) return [id, move];
          const other = QUICK.filter(([k, d]) => quickCan(board, id, k, d)).map(([k, d]) => ({ k, d }));
          return [id, roll(rng, 0.3) || !other.length ? null : oneOf(rng, other)];
        }));
        let { order } = resolve(board.base[board.floor], board.order, acts);
        for (let f = board.floor + 1; f < FLOORS; f += 1) order = resolve(board.base[f], order, {}).order;
        score += ((order.indexOf(me) === board.lamp.door) === chase ? 1 : 0) / mind.who.skill;
      }
    }
    return { move, score };
  });
  return tries.sort((a, b) => b.score - a.score)[0].move;
}

// ---- 一隻會自己玩的貓 ----

const SECOND = 1000;
export class Npc {
  constructor({ room, who, rng, now }) {
    Object.assign(this, { room, who, rng, now });
    this.mind = { who, wish: -1, plan: null, said: false };
    this.key = '';
    this.due = 0;
    this.stage = 0;
    this.nextShout = 0;
    this.seen = 0;
    this.moves = []; // 測試用：做過的決定
  }

  wait(from, to) { this.due = this.now() + from * SECOND + this.rng.int(Math.round((to - from) * SECOND)); }
  note(what) { this.moves.push(what); }

  tick() {
    const { room, rng, mind } = this;
    const { s } = room;
    if (!s || room.fault || !room.isPlayer()) return;
    if (s.phase === 'lobby') {
      this.key = '';
      this.seen = 0;
      this.dress(s);
      return;
    }
    if (!room.result) return;
    this.chatter();
    const { board } = room.result;
    const key = `${s.round}/${s.log.length}`;
    if (key !== this.key) {
      this.key = key;
      this.stage = 0;
      if (s.log.length <= 1) Object.assign(mind, { wish: -1, plan: null, said: false, chase: roll(rng, 0.5) });
      // 猜拳只有 4 秒，其他時候 1 到 4 秒才出手
      if (board.stage === 'duel') this.wait(1, 2.8); else this.wait(1, 4);
      return;
    }
    if (this.now() < this.due) return;
    if (room.canTalk() && !room.mine().done) this.speak(board);
    else if (room.canPlay() && s.log.length > 0 && !room.mine().done) this.act(board);
  }

  // 換上自己的造型。被占走就先讓開別隻電腦貓的造型，免得互相卡住。
  dress(s) {
    const { room, who } = this;
    const cat = s.players.find((p) => p.id === room.me.id)?.cat;
    if (cat === who.cat || this.now() < (this.nextDress ?? 0)) return;
    this.nextDress = this.now() + 600;
    const taken = s.players.map((p) => p.cat);
    if (!taken.includes(who.cat)) { room.pickCat(who.cat); return; }
    const favourites = CHARACTERS.map((c) => c.cat);
    if (!favourites.includes(cat)) return;
    const free = Array.from({ length: 12 }, (_, i) => i).filter((c) => !taken.includes(c) && !favourites.includes(c));
    if (free.length) room.pickCat(oneOf(this.rng, free));
  }

  speak(board) {
    const { room, rng, mind } = this;
    if (board.stage === 'wish') {
      mind.wish = wish(look(room), mind, rng);
      this.note(['wish', mind.wish]);
      room.wish(mind.wish);
      return;
    }
    if (this.stage === 0) {
      const p = plan(look(room), mind, rng);
      mind.plan = p.list;
      this.whisper = p.whisper;
      mind.said = !!p.say && this.who.lie < 0.3; // 老實的說了就會做到
      this.note(['say', p.say, p.whisper]);
      if (p.say) room.talk({ say: p.say }, false);
      this.stage = 1;
      this.wait(1, 3);
      return;
    }
    if (this.whisper && this.stage === 1 && room.whisperTo(this.whisper.to)) {
      this.stage = 2;
      const { to, w } = this.whisper;
      room.whisper(to, w);
      this.wait(1.5, 2);
      return;
    }
    room.talk(room.mine().talk, true);
  }

  act(board) {
    const { room, rng, mind } = this;
    const view = look(room);
    const move = room.s.game === 'cats' ? quick(view, mind, rng) : board.stage === 'duel' ? duel(view, mind, rng) : choose(view, mind, rng);
    if (board.stage === 'act') { mind.plan = null; mind.said = false; }
    this.note([board.stage ?? 'quick', move]);
    if (!room.move(move)) room.move(room.s.game === 'cats' ? null : { a: [] });
  }

  // 有事發生就嗆聲；平常偶爾也來一下
  chatter() {
    const { room, rng, who } = this;
    const { s, result } = room;
    if (s.game === 'cats' || s.phase !== 'show') return;
    const me = room.me.id;
    const fresh = result.board.events.slice(this.seen);
    this.seen = result.board.events.length;
    const mine = fresh.some((e) => [e.who, e.to, e.a, e.b, e.by].flat().includes(me));
    if (fresh.length && roll(rng, mine ? who.shout : who.shout / 4)) this.nextShout = this.now() + 2500 + rng.int(4000);
    if (this.nextShout && this.now() >= this.nextShout) {
      this.nextShout = 0;
      room.emote(oneOf(rng, who.emotes));
    }
  }
}
