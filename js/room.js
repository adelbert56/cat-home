// 房間狀態機。每台裝置都跑同一份：房主負責裁定階段與時間，其他人保存完整狀態、隨時可接手。
// 不碰 DOM，也不認得 Supabase；網路、時鐘與儲存都由外面傳入，所以測試可以用假時鐘跑。
import { canonical, randomHex } from './hash.js';
import { MAX_ITEMS, MIN_ITEMS, blankItems, evenCounts, itemProblems } from './items.js';
import { commitOf, keyHash, keyOk, keyTurns, lockHash, sealHash, secureInt, startChain, stepOf, replay, wishHash } from './fair.js';
import { CATS, MAX_AGAIN, MAX_PLAYERS, MIN_PLAYERS, cleanName, nameKey, VERSION, isMessage, isState, otherVersion } from './check.js';

export const T = {
  beat: 3000, // 房主報平安
  hostLost: 10000, // 這麼久沒聽到房主就接手
  standby: 3000, // 第一順位沒接手時，下一位多等的時間
  settle: 1500, // 剛連上或準備接手時，先聽別人說話的時間
  prune: 15000, // 等候室裡斷線多久就移除
  lockGrace: 600, // 時限到了之後，等最後一批訊息抵達
  earlyLock: 400, // 全部出招後多久鎖定
  ackWait: 6000, // 等大家回報「已鎖定」
  soloWait: 20000, // 只剩一台裝置在線時，多等別人回來的時間
  revealWait: 12000, // 決定獎項的回合，等人公開的上限
  moveWait: 6000, // 其他回合等人亮招的上限
  pacedWait: 12000, // paced 的玩法回合多，多等一點讓別人有時間轉送
  resend: 2500, // 還沒被房主收錄的訊息多久重送
  push: 250, // 房主合併廣播的最短間隔
  // 免費方案每秒 100 則，1 則廣播給 12 人算 13 則，所以人越多間隔越長。
  pushEach: 80, // 每多一人，房主廣播間隔加這麼多
  perSecond: 99, // 一秒收發的總量上限，見 hostRoom()
  slotEach: 190, // 自動送出的訊息照加入順序輪流，每人隔這麼久
  handover: 5000, // 換房主後，出招與放話至少再給這麼久（只有 paced 的玩法）
  idle: 5000, // 還沒出招的人，多久後才先送出「未出招」的承諾；大多數人只需要送一次
  emote: 2000, // 每人多久能嗆聲一次
  emoteStale: 5000, // 排不到時段的嗆聲，過這麼久就不送了
  relay: 6000, // 公開階段多久後開始幫別人轉送
  lead: 800, // 揭曉後多久開始展示，讓各裝置同時開始
  noRoom: 5000,
};

const isEmote = (k) => [0, 1, 2, 3].includes(k);
const HOST_ONLY = new Set(['join', 'cat', 'leave', 'commit', 'talk', 'wish', 'ack']);

export class Room {
  constructor({ code, me, mode, net, games, gameId, store, cipher = null, now = Date.now, spread = Math.random, onChange = () => {}, onNotice = () => {}, onEmote = () => {} }) {
    Object.assign(this, { code, me, mode, net, games, gameId, store, cipher, now, spread, onChange, onNotice, onEmote });
    this.s = null;
    this.my = null; // 本局自己的秘密：每回合的亂數、招式與送出過的承諾
    this.online = new Set();
    this.up = false;
    this.everUp = false;
    this.offset = 0; // 自己時鐘減房主時鐘
    this.lastHost = 0;
    this.holdUntil = Infinity;
    this.upAt = 0;
    this.takeAt = 0;
    this.sentAt = {};
    this.queue = [];
    this.booked = new Set(); // 已經排進自己時段、還沒送出的訊息
    this.bookedAt = 0;
    this.heard = []; // 解得開的悄悄話 { round, turn, from, w }
    this.tried = new Set();
    this.shout = null; // 等著送出的嗆聲 { k, at, since }
    this.shoutAt = -Infinity; // 上次按的時間
    this.shouted = new Map(); // 收到每個人嗆聲的時間
    this.offlineSince = new Map();
    this.dirty = false;
    this.pushedAt = 0;
    this.beatAt = 0;
    this.hostSent = []; // 房主最近一秒廣播的時間
    this.fault = null;
    this.setup = null; // 這一局開始時的名單與項目，之後不准變
    this.result = null;
    this.closed = false;
  }

  // ---- 對外操作 ----

  start() {
    const saved = this.store?.load();
    if (saved && isState(saved.s) && saved.s.room === this.code) {
      this.s = saved.s;
      this.my = saved.my ?? null;
      this.offset = saved.offset ?? 0;
      this.mode = saved.mode ?? this.mode;
      this.fault = saved.fault ?? null;
      this.setup = saved.setup ?? null;
      this.compute();
    }
    this.lastHost = this.now();
    this.listen();
    this.net.open({
      message: (m) => this.receive(m),
      presence: (ids) => { this.online = new Set(ids); this.onChange(); },
      status: (up) => this.setUp(up),
    });
  }

  close() {
    this.closed = true;
    this.net.close();
  }

  leave() {
    this.send({ t: 'leave' });
    this.store?.clear();
    this.close();
  }

  play(name) {
    this.me.name = name;
    this.mode = 'join';
    this.sentAt = {};
    this.save();
  }

  // ---- 開獎項目（只有房主在等候室能改）----

  problems() { return itemProblems(this.s.items, this.s.players.length); }

  editItems(change) {
    if (!this.isHost() || this.s.phase !== 'lobby') return;
    change(this.s.items);
    this.requota();
    this.touch();
  }

  renameItem(i, name) { this.editItems((items) => { items[i].name = cleanName(name); }); }
  setCount(i, count) {
    this.editItems((items) => {
      items[i].count = Math.max(0, Math.min(MAX_PLAYERS, Math.trunc(count)));
      this.s.custom = true;
    });
  }
  addItem() { this.editItems((items) => { if (items.length < MAX_ITEMS) items.push({ name: '', count: 0 }); }); }
  removeItem(i) { this.editItems((items) => { if (items.length > MIN_ITEMS) items.splice(i, 1); }); }
  splitEvenly() { this.editItems(() => { this.s.custom = false; }); }
  useItems(names) {
    this.editItems(() => {
      this.s.items = blankItems(this.s.players.length, names.slice(0, MAX_ITEMS));
      this.s.custom = false;
    });
  }

  begin() {
    const { s } = this;
    if (!this.isHost() || s.phase !== 'lobby' || s.players.length < MIN_PLAYERS || this.problems().length) return false;
    s.turns = this.game().turns(s.players.length);
    s.wishes = {};
    this.result = replay(s, this.game());
    this.openTurn();
    return true;
  }

  move(move) {
    const my = this.mine();
    if (!my || my.done || !this.canPlay()) return false;
    if (move !== null && !this.game().validMove(this.result.board, this.me.id, move)) return false;
    my.done = true; // 出招後不能反悔，全員出完就能立刻鎖定
    this.makeCommit(my, move);
    this.sentAt.commit = 0;
    this.sync();
    this.onChange();
    return true;
  }

  // 公開說話：done 之前可以改，每次都會讓大家看到。
  talk(body, done) {
    const my = this.mine();
    if (!my || my.done || !this.canTalk()) return false;
    if (body !== null && !this.game().validTalk(this.result.board, this.me.id, body)) return false;
    Object.assign(my, { talk: body, done });
    if (body !== null) my.said.push(canonical(body));
    this.save(); // 先存再送，重新整理後不會重說，也驗得出有沒有被改
    this.sentAt.talk = 0;
    this.sync();
    this.onChange();
    return true;
  }

  whisperTo(id) { return !!this.cipher && !!this.result?.board.pubs?.[id] && id !== this.me.id; }
  whisperContext(turn, from, to) { return canonical([this.s.room, this.s.round, turn, from, to]); }

  // 說完了，並附上一句只有對方解得開的話。加密失敗就只送公開的部分，不能卡住。
  async whisper(to, w) {
    const my = this.mine();
    if (!my || my.done || !this.canTalk() || !this.whisperTo(to)) return false;
    const turn = this.turn();
    const box = await this.cipher.seal(this.result.board.pubs[to], this.whisperContext(turn, this.me.id, to), w).catch(() => null);
    if (this.closed || this.mine() !== my || my.done) return false;
    if (box) my.whisper = { to, w };
    return this.talk({ ...my.talk, ...(box ? { box } : {}) }, true);
  }

  // 願望只先送雜湊；w 是 -1 表示隨緣。
  wish(w) {
    const { s } = this;
    const salt = randomHex(16);
    if (!this.canTalk() || !this.mine() || this.mine().done) return false;
    this.my.wish = { w, salt };
    return this.talk({ h: wishHash({ room: s.room, round: s.round, id: this.me.id, w, salt }) }, true);
  }

  // 嗆聲只是演出：不進存檔、不影響結果，送不出去就算了。
  emote(k) {
    const now = this.now();
    if (!this.isPlayer() || !this.up || this.fault || this.s.phase === 'lobby' || !this.game().paced || !isEmote(k)) return false;
    if (this.shout || now - this.shoutAt < T.emote) return false;
    this.shoutAt = now;
    this.shout = { k, since: now, at: this.nextSlot(now) };
    this.onEmote(this.me.id, k);
    return true;
  }

  // 用自己空著的時段送，遊戲訊息永遠優先，所以怎麼連按都不會超過訊息上限。
  sendShout(now) {
    const { shout, s } = this;
    if (!shout || now < shout.at) return;
    if (now - shout.since > T.emoteStale || s.phase === 'lobby') { this.shout = null; return; }
    const cycle = s.players.length * T.slotEach;
    // 猜拳時參加的人用另一套較短的時段，人多就先讓他們送完。
    const crowded = s.phase === 'pick' && s.players.length > 6 && this.step().actors.length < s.players.length;
    if (crowded || now < this.bookedAt + cycle - T.slotEach / 2) { shout.at = this.nextSlot(now + T.slotEach / 2); return; }
    this.shout = null;
    this.bookedAt = now;
    this.send({ t: 'emote', round: s.round, k: shout.k });
  }

  takeEmote(m) {
    const { s } = this;
    const now = this.now();
    if (!s || s.phase === 'lobby' || m.round !== s.round || !s.players.some((p) => p.id === m.from)) return;
    // 對方要等自己的時段才送，間隔會有一點誤差；明顯太密的不演。
    if (now - (this.shouted.get(m.from) ?? -Infinity) < T.emote * 0.75) return;
    this.shouted.set(m.from, now);
    this.onEmote(m.from, m.k);
  }

  setGame(id) {
    if (!this.isHost() || this.s.phase !== 'lobby' || !this.games[id] || this.s.game === id) return;
    this.s.game = id;
    this.touch();
  }

  pickCat(cat) {
    if (!this.isPlayer() || this.s.phase !== 'lobby') return;
    const m = { t: 'cat', cat };
    if (this.isHost()) this.rule({ ...m, from: this.me.id });
    else this.send(m);
  }

  again() {
    const { s } = this;
    if (!this.isHost() || !['done', 'void'].includes(s.phase)) return;
    Object.assign(s, { round: s.round + 1, phase: 'lobby', at: this.now(), until: 0, log: [], digest: null, wishes: {} });
    this.clearTurn();
    this.requota();
    this.touch(true);
  }

  // ---- 查詢 ----

  isHost() { return !!this.s && this.s.host === this.me.id; }
  isPlayer() { return !!this.s?.players.some((p) => p.id === this.me.id); }
  game() { return this.games[this.s.game]; }
  hostNow() { return this.isHost() ? this.now() : this.now() - this.offset; }
  hostToLocal(t) { return this.isHost() ? t : t + this.offset; }
  turn() { return this.s.log.length; }
  step() { return stepOf(this.s, this.game(), this.turn(), this.result.board); }
  open(phase) { return !!this.s && this.s.phase === phase && !this.fault && this.hostNow() < this.s.until; }
  canPlay() { return this.open('pick') && this.step().actors.includes(this.me.id); }
  canTalk() { return this.open('talk') && this.isPlayer(); }

  // 鎖定後才算得出來的封條；只有 reveal 階段有意義。
  chain() { return this.s.log.length ? this.result.chain : startChain(this.s); }
  lock() { return lockHash(this.chain(), this.turn(), this.s.commits); }
  seal() { return sealHash(this.lock(), this.s.contributors); }

  // ---- 連線 ----

  setUp(up) {
    if (this.closed) return;
    this.up = up;
    if (up) {
      const now = this.now();
      this.everUp = true;
      this.upAt = now;
      this.lastHost = now;
      this.holdUntil = now + T.settle;
      this.takeAt = 0;
      this.sentAt = {};
      this.hello();
    }
    this.onChange();
  }

  send(body) {
    if (!this.up) return;
    this.net.send({ ...body, from: this.me.id });
  }

  hello() { this.send({ t: 'hello', epoch: this.s?.epoch ?? 0, rev: this.s?.rev ?? 0 }); }
  later(ms, run) { this.queue.push({ at: this.now() + ms, run }); }

  receive(m) {
    if (!this.closed && !this.s && otherVersion(m) !== null) {
      // 開新房間時撞到別版本正在用的房號，換一個就好；要加入的才需要提示。
      this.onNotice(this.mode === 'create' ? 'code-used' : 'version', otherVersion(m) > VERSION);
      return;
    }
    if (this.closed || !isMessage(m) || m.from === this.me.id) return;
    if (m.t === 'state') this.takeState(m.s, m.now, m.from);
    else if (m.t === 'beat') this.takeBeat(m);
    else if (m.t === 'hello') this.takeHello(m);
    else if (m.t === 'no') this.takeNo(m);
    else if (m.t === 'reveal') this.takeReveal(m);
    else if (m.t === 'emote') this.takeEmote(m);
    else if (HOST_ONLY.has(m.t)) {
      if (this.isHost()) this.rule(m);
      else if (m.t === 'leave' && m.from === this.s?.host) this.lastHost = Math.min(this.lastHost, this.now() - T.hostLost);
    }
  }

  takeHello(m) {
    if (!this.s) return;
    if (this.isHost()) { this.touch(); return; }
    // 房主可能正在換手，手上比較新的人也要回報，狀態才不會遺失。
    const newer = this.s.epoch > m.epoch || (this.s.epoch === m.epoch && this.s.rev > m.rev);
    const hostQuiet = this.now() - this.lastHost > T.beat + 1000 || m.from === this.s.host;
    if (newer && hostQuiet) this.later(this.spread() * 400, () => this.sendState());
  }

  takeBeat(m) {
    const { s } = this;
    if (!s) { this.hello(); return; }
    if (m.epoch < s.epoch) {
      if (this.isHost()) this.touch();
      return;
    }
    if (m.epoch === s.epoch && m.from === s.host) {
      this.heardHost(m.now);
      if (m.rev > s.rev) this.hello();
    } else if (m.epoch > s.epoch) this.hello();
  }

  heardHost(hostTime) {
    const sample = this.now() - hostTime;
    // 延遲只會讓差值變大，取最小的最接近真實時差。
    this.offset = this.offsetHost === this.s.host ? Math.min(this.offset, sample) : sample;
    this.offsetHost = this.s.host;
    this.lastHost = this.now();
    this.takeAt = 0;
  }

  supersedes(a, b) {
    if (a.epoch !== b.epoch) return a.epoch > b.epoch;
    if (a.host === b.host) return a.rev > b.rev;
    const rank = (s) => b.players.findIndex((p) => p.id === s.host);
    return rank(a) !== -1 && rank(a) < rank(b);
  }

  takeState(next, hostTime, from) {
    if (next.room !== this.code || !this.games[next.game]) return;
    if (this.mode === 'create' && !this.s) { this.onNotice('code-used'); return; }
    const old = this.s;
    if (old && !this.supersedes(next, old)) {
      if (from === old.host && next.epoch === old.epoch) this.heardHost(hostTime);
      else if (this.isHost() && next.epoch < old.epoch) this.touch();
      return;
    }
    if (from !== next.host && next.host === this.me.id && !old) this.holdUntil = this.now() + T.settle;
    // 自己當房主時斷線、別人已接手：自己那份沒人收到，以新的為準，不算竄改
    if (old?.host === this.me.id && next.epoch > old.epoch && !this.my?.turns.some((t) => t?.sealed)) this.setup = null;
    this.s = structuredClone(next);
    if (from === next.host) this.heardHost(hostTime);
    else {
      this.offset = this.now() - hostTime;
      this.offsetHost = null;
    }
    this.compute();
    this.listen();
    this.noteReveals();
    this.save();
    this.sync();
    this.onChange();
  }

  takeNo(m) {
    if (m.to !== this.me.id || m.from !== this.s?.host || this.isPlayer() || this.mode !== 'join') return;
    this.mode = 'watch';
    this.save();
    this.onNotice(m.why);
  }

  // ---- 自己的承諾與公開 ----

  mine() {
    const { s } = this;
    if (!s || !this.isPlayer() || s.phase === 'lobby') return null;
    if (this.my?.round !== s.round) this.my = { round: s.round, turns: [] };
    const turn = this.turn();
    if (s.phase === 'talk') this.my.turns[turn] ??= { talk: null, said: [], done: false, whisper: null };
    if (s.phase === 'pick' && !this.my.turns[turn]) {
      const opening = !!this.game().opening && turn === 0;
      const my = { seed: this.my.keys?.[turn] ?? randomHex(32), moves: {}, commit: null, move: null, done: opening, sealed: null, seen: {} };
      this.my.turns[turn] = my;
      this.makeCommit(my, opening ? this.promiseKeys() : null);
    }
    return this.my.turns[turn] ?? null;
  }

  // 開局先承諾之後決定獎項要用的亂數，雜湊隨開局的內容一起公開。
  promiseKeys() {
    const { s } = this;
    this.my.keys = {};
    const keys = keyTurns(this.game(), s.turns).map((turn) => {
      const seed = randomHex(32);
      this.my.keys[turn] = seed;
      return keyHash({ room: s.room, round: s.round, turn, id: this.me.id, seed });
    });
    return this.game().whispers && this.cipher ? { keys, pub: this.cipher.pub } : { keys };
  }

  makeCommit(my, move) {
    const { s } = this;
    const commit = commitOf({ room: s.room, round: s.round, turn: this.turn(), id: this.me.id, seed: my.seed, move });
    my.moves[commit] = move;
    my.commit = commit;
    my.move = move;
    this.save(); // 先存再送：重新整理後仍能公開同一份亂數
  }

  // 把「我想要的」與「房主已收錄的」對齊，沒收錄就重送。所有訊息都可重複送。
  sync() {
    const { s } = this;
    if (!this.up || !s || this.fault) return;
    const id = this.me.id;
    if (this.mode === 'join' && !this.isPlayer()) {
      if (s.phase === 'lobby' || !this.sentAt.join) this.repeat('join', () => ({ t: 'join', name: this.me.name }));
      return;
    }
    this.tellWish();
    const my = this.mine();
    if (!my) return;
    const turn = this.turn();
    if (s.phase === 'talk') {
      const got = s.talk[id];
      if (canonical(got ?? { body: null, done: false }) === canonical({ body: my.talk, done: my.done })) return;
      this.repeat('talk', () => ({ t: 'talk', round: s.round, turn, body: my.talk, done: my.done }));
    } else if (s.phase === 'pick') {
      const step = this.step();
      if (!step.actors.includes(id) || (!step.seeds && !my.done)) return;
      const early = !my.done && this.hostNow() < s.at + T.idle;
      if (early || (s.commits[id] === my.commit && (!my.done || s.placed.includes(id)))) return;
      this.repeat('commit', () => ({ t: 'commit', round: s.round, turn, commit: my.commit, placed: my.done }));
    } else if (s.phase === 'seal' && s.again.length && (my.sealed || Object.keys(my.seen).length)) {
      // 上一張封條的亂數已經有人公開過（自己送過，或看過別人的），再封一次就等於重抽，所以反對。
      if (!my.objected) { my.objected = true; this.save(); }
      const lock = this.lock();
      this.repeat(`ack${turn}`, () => ({ t: 'ack', round: s.round, lock, used: true }));
    } else if (s.phase === 'seal' && !s.acks.includes(id) && s.commits[id]) {
      const lock = this.lock();
      this.repeat(`ack${turn}`, () => ({ t: 'ack', round: s.round, lock }));
    } else if (s.phase === 'reveal' && s.contributors.includes(id) && !s.reveals[id]) {
      const seal = this.seal();
      if (!(s.commits[id] in my.moves)) { this.fail('my-commit'); return; }
      // 每回合只替一張封條公開亂數，房主事後換名單就會被抓到。
      if (my.sealed && my.sealed !== seal) { this.fail('seal-changed'); return; }
      if (!my.sealed) { my.sealed = seal; this.save(); }
      this.repeat(`reveal${turn}`, () => ({ t: 'reveal', id, round: s.round, turn, seal, seed: my.seed, move: my.moves[s.commits[id]] }));
    }
    if (s.phase === 'reveal') this.relay(my, turn);
  }

  // 結果出來後公開自己許的願。這不影響結果，所以不擋流程。
  tellWish() {
    const { s, my } = this;
    const id = this.me.id;
    if (!this.result?.outcome || my?.round !== s.round || !my.wish || !this.result.board.wishes?.[id] || s.wishes[id]) return;
    this.repeat('wish', () => ({ t: 'wish', round: s.round, ...my.wish }));
  }
  wishOk(id, { w, salt }) {
    const { s } = this;
    return !!this.result?.outcome && w < s.items.length && this.result.board.wishes?.[id] === wishHash({ room: s.room, round: s.round, id, w, salt });
  }

  // 試著解開別人的悄悄話；解不開就是說給別人聽的。
  listen() {
    const { s, cipher } = this;
    const pubs = this.result?.board.pubs;
    if (!cipher || !pubs || this.fault || !this.isPlayer()) return;
    const now = Object.entries(s.phase === 'talk' ? s.talk : {}).map(([id, x]) => [s.log.length, id, x.body?.box]);
    const past = s.log.flatMap((e, turn) => Object.entries(e.talk ?? {}).map(([id, body]) => [turn, id, body.box]));
    for (const [turn, from, box] of [...past, ...now]) {
      const key = `${s.round}/${turn}/${from}/${box}`;
      if (!box || from === this.me.id || !pubs[from] || this.tried.has(key)) continue;
      this.tried.add(key);
      cipher.open(pubs[from], this.whisperContext(turn, from, this.me.id), box).then((w) => {
        if (this.closed || w === null || !this.games[s.game].validWhisper?.(this.result?.board, w)) return;
        this.heard = [...this.heard.filter((x) => x.round === s.round && !(x.turn === turn && x.from === from)), { round: s.round, turn, from, w }];
        this.onChange();
      });
    }
  }

  // 看過別人公開、房主卻還沒收錄的，幫忙轉送。內容對得上承諾才會被採用，所以誰轉送都一樣。
  relay(my, turn) {
    const { s } = this;
    // paced 時，每個人都輪過一次又沒收錄，就開始轉送，不能等到房主收場才送。
    const wait = this.game().paced ? T.resend + s.players.length * T.slotEach : T.relay;
    if (this.now() - this.hostToLocal(s.at) < wait) return;
    for (const [id, r] of Object.entries(my.seen)) {
      if (id === this.me.id || s.reveals[id]) continue;
      this.repeat(`relay${turn}${id}`, () => ({ t: 'reveal', id, round: s.round, turn, seal: this.seal(), seed: r.seed, move: r.move }));
    }
  }

  repeat(key, build) {
    const now = this.now();
    const { s } = this;
    if (this.sentAt[key] && now - this.sentAt[key] < T.resend) return;
    if (this.booked.has(key)) return;
    this.sentAt[key] = now;
    const paced = this.isPlayer() && s.phase !== 'lobby' && this.game().paced;
    if (this.isHost()) {
      const m = { ...build(), from: this.me.id };
      // paced 的玩法訊息多，房主自己的內容跟著下一次廣播出去就好。
      if (m.t === 'reveal' && paced) this.takeReveal(m);
      else if (m.t === 'reveal') { this.send(m); this.takeReveal(m); } else this.rule(m);
      return;
    }
    if (paced) { this.book(key, build, now); return; }
    // 使用者剛按下的招式立刻送，其他自動送出的錯開。內容在送出當下才組，舊的不會蓋掉新的。
    const quick = key === 'join' || (key === 'commit' && this.mine().done && !(this.game().opening && this.turn() === 0));
    if (quick) { this.send(build()); return; }
    // 照加入順序輪流送，比隨機錯開更不會撞在同一秒。
    const wait = this.s.players.findIndex((p) => p.id === this.me.id) * T.slotEach;
    this.sentAt[key] = now + wait;
    this.later(wait, () => {
      if (key !== 'commit' || !this.s.placed.includes(this.me.id)) this.send(build());
    });
  }

  // paced 的玩法裡，房主這一秒還能廣播幾則。玩家輪流送最多占掉 1000 / slotEach 則，剩下的才是房主的；
  // 換階段的廣播不受 pushEach 限制，沒有這個額度就會和報平安擠在同一秒。多算 0.1 秒當作網路快慢的餘裕。
  hostRoom(now) {
    if (this.s.phase === 'lobby' || !this.game().paced) return Infinity;
    this.hostSent = this.hostSent.filter((t) => t > now - 1100);
    const share = Math.floor(T.perSecond / this.s.players.length) - Math.ceil(1000 / T.slotEach);
    return Math.max(2, share) - this.hostSent.length;
  }

  // now 之後，自己的下一個時段從什麼時候開始。
  nextSlot(now, order = this.s.players.map((p) => p.id)) {
    const cycle = order.length * T.slotEach;
    const slot = Math.max(0, order.indexOf(this.me.id)) * T.slotEach;
    const host = this.hostNow() + (now - this.now());
    return now + ((slot - (host % cycle)) + cycle) % cycle;
  }

  // 每個人在共同時鐘上輪流有自己的時段，大家同時按也不會撞在同一秒。
  book(key, build, now) {
    const { s } = this;
    const order = s.phase === 'pick' ? this.step().actors : s.players.map((p) => p.id);
    const cycle = order.length * T.slotEach;
    let at = this.nextSlot(now, order);
    while (at < this.bookedAt + cycle - T.slotEach / 2) at += cycle;
    this.bookedAt = at;
    this.booked.add(key);
    const [phase, turn] = [s.phase, this.turn()];
    this.later(at - now, () => {
      this.booked.delete(key);
      this.sentAt[key] = this.now();
      if (this.s.phase === phase && this.turn() === turn) this.send(build());
      else this.sentAt[key] = 0;
    });
  }

  takeReveal(m) {
    const { s } = this;
    if (!s || m.round !== s.round || m.turn !== this.turn()) return;
    // 重新封條期間才送到的舊內容：不採用，但記下「已經有人公開過」。
    const stale = s.phase === 'seal' && s.again.some((ids) => ids.includes(m.id) && m.seal === sealHash(this.lock(), ids));
    if (!stale && (s.phase !== 'reveal' || !s.contributors.includes(m.id) || m.seal !== this.seal())) return;
    const move = m.move ?? null;
    const c = commitOf({ room: s.room, round: s.round, turn: m.turn, id: m.id, seed: m.seed, move });
    if (c !== s.commits[m.id] || !keyOk(s, this.game(), m.turn, m.id, m.seed)) return;
    if (stale) {
      const my = this.mine();
      if (my) { my.seen[m.id] = { seed: m.seed, move }; this.save(); }
      return;
    }
    this.noteReveals({ [m.id]: { seed: m.seed, move } });
    if (this.isHost() && !s.reveals[m.id]) {
      s.reveals[m.id] = { seed: m.seed, move };
      this.touch();
    }
  }

  // 記下親眼看過誰公開了：可以幫忙轉送，房主若謊稱某人沒公開也會被抓到。
  noteReveals(found = this.s.reveals) {
    const my = this.s.phase === 'reveal' ? this.mine() : null;
    if (my) Object.assign(my.seen, structuredClone(found));
  }

  // ---- 驗算 ----

  compute() {
    const { s } = this;
    if (s.phase === 'lobby') {
      this.result = null;
      this.fault = null;
      return;
    }
    try {
      const setup = startChain(s);
      if (this.setup?.round === s.round && this.setup.hash !== setup) throw new Error('setup-changed');
      this.setup = { round: s.round, hash: setup };
      this.result = replay(s, this.game());
      if (s.digest !== null && s.digest !== this.result.digest) throw new Error('digest');
      if (this.my?.round === s.round) this.checkMine();
      if (Object.entries(s.wishes).some(([id, x]) => !this.wishOk(id, x))) throw new Error('bad-wish');
    } catch (e) {
      this.fail(e.code ?? e.message);
    }
  }

  checkMine() {
    this.s.log.forEach((entry, turn) => {
      const my = this.my.turns[turn];
      if (!my) return;
      if (entry.talk) {
        const told = entry.talk[this.me.id];
        if (told && !my.said?.includes(canonical(told))) throw new Error('my-talk');
        return;
      }
      const mine = entry.commits[this.me.id];
      if (mine && !(mine in my.moves)) throw new Error('my-commit');
      const { seal, voided } = this.result.turns[turn];
      // 自己不在時大家重新封條，不算竄改；自己在場反對過卻照樣進行，才算。
      if (voided.length && !my.objected && (!my.sealed || my.sealed === seal || voided.includes(my.sealed))) return;
      if (my.sealed && my.sealed !== seal) throw new Error('seal-changed');
      if (Object.keys(my.seen).some((id) => !entry.reveals[id])) throw new Error('reveal-hidden');
    });
  }

  fail(code) {
    if (this.fault) return;
    this.fault = code;
    this.save();
    this.onChange();
  }

  // ---- 房主裁定 ----

  rule(m) {
    const { s } = this;
    const index = s.players.findIndex((p) => p.id === m.from);
    if (m.t === 'join') {
      if (index !== -1) return;
      const why = s.phase !== 'lobby' ? 'started'
        : s.players.length >= MAX_PLAYERS ? 'full'
          : s.players.some((p) => nameKey(p.name) === nameKey(m.name)) ? 'name' : null;
      if (why) { this.send({ t: 'no', to: m.from, why }); return; }
      s.players.push({ id: m.from, name: m.name, cat: this.freeCat() });
      this.offlineSince.delete(m.from);
      this.requota();
      this.touch();
    } else if (m.t === 'cat') {
      if (index === -1 || s.phase !== 'lobby' || s.players.some((p) => p.cat === m.cat)) return;
      s.players[index].cat = m.cat;
      this.touch();
    } else if (m.t === 'leave') {
      if (index > -1 && s.phase === 'lobby') this.drop([m.from]);
    } else if (index === -1 || m.round !== s.round) {
      // 不是本局玩家，或是上一局的舊訊息
    } else if (m.t === 'talk') {
      if (s.phase !== 'talk' || m.turn !== this.turn() || s.talk[m.from]?.done) return;
      if (m.body !== null && !this.game().validTalk(this.result.board, m.from, m.body)) return;
      s.talk[m.from] = { body: m.body, done: m.done };
      this.touch();
      this.listen();
    } else if (m.t === 'wish') {
      if (s.wishes[m.from] || !this.wishOk(m.from, m)) return;
      s.wishes[m.from] = { w: m.w, salt: m.salt };
      this.touch();
    } else if (m.t === 'commit') {
      if (s.phase !== 'pick' || m.turn !== this.turn() || !this.step().actors.includes(m.from)) return;
      s.commits[m.from] = m.commit;
      s.placed = s.placed.filter((id) => id !== m.from);
      if (m.placed) s.placed.push(m.from);
      this.touch();
    } else if (m.t === 'ack') {
      if (s.phase !== 'seal' || m.lock !== this.lock()) return;
      if (m.used) { if (s.again.length) this.phase('void', 0); return; }
      if (!s.commits[m.from] || s.acks.includes(m.from)) return;
      s.acks.push(m.from);
      this.touch();
    }
  }

  freeCat() {
    const left = Array.from({ length: CATS }, (_, i) => i).filter((c) => !this.s?.players.some((p) => p.cat === c));
    return left[secureInt(left.length)];
  }

  drop(ids) {
    this.s.players = this.s.players.filter((p) => !ids.includes(p.id));
    this.requota();
    this.touch();
  }

  requota() {
    const { s } = this;
    const n = s.players.length;
    // 房主手動改過名額就保留，由畫面提示差幾個；沒改過就跟著人數平均分。
    if (!s.custom) evenCounts(n, s.items.length).forEach((c, i) => { s.items[i].count = c; });
  }

  clearTurn() {
    Object.assign(this.s, { commits: {}, placed: [], acks: [], contributors: null, reveals: {}, talk: {}, again: [] });
  }

  openTurn() {
    const now = this.now();
    this.clearTurn();
    Object.assign(this.s, { phase: this.step().open ? 'talk' : 'pick', at: now, until: now + this.game().pickMs(this.turn(), this.result.board) });
    this.touch(true);
  }

  phase(name, wait) {
    const now = this.now();
    Object.assign(this.s, { phase: name, at: now, until: now + wait });
    this.touch(true);
  }

  // 改過狀態：遞增版本、重算、排入廣播。
  touch(urgent = false) {
    this.s.rev += 1;
    this.dirty = true;
    if (urgent) this.pushedAt = 0;
    this.compute();
    this.save();
    this.onChange();
  }

  sendState() {
    if (this.s) this.send({ t: 'state', now: this.hostNow(), s: this.s });
  }

  hostTick(now) {
    const { s } = this;
    const players = s.players.map((p) => p.id);
    const here = players.filter((id) => id === this.me.id || this.online.has(id));
    if (s.phase === 'lobby') {
      for (const id of players) {
        if (here.includes(id)) this.offlineSince.delete(id);
        else if (!this.offlineSince.has(id)) this.offlineSince.set(id, now);
      }
      const gone = players.filter((id) => now - (this.offlineSince.get(id) ?? now) > T.prune);
      if (gone.length) this.drop(gone);
    } else if (s.phase === 'talk') {
      const all = here.every((id) => s.talk[id]?.done);
      if (all && s.until > now + T.earlyLock) {
        s.until = now + T.earlyLock;
        this.touch();
      }
      if (now >= s.until + (all ? 0 : this.grace())) this.closeTalk();
    } else if (s.phase === 'pick') {
      const { actors } = this.step();
      const due = here.filter((id) => actors.includes(id));
      if (due.every((id) => s.placed.includes(id)) && s.until > now + T.earlyLock) {
        s.until = now + T.earlyLock;
        this.touch();
      }
      const all = due.every((id) => s.placed.includes(id));
      if (now >= s.until + (all ? 0 : this.grace())) this.closePicks(due);
    } else if (s.phase === 'seal') {
      const all = here.every((id) => s.acks.includes(id) || !s.commits[id]);
      const { seeds } = this.step(); // 要靠亂數決定獎項時，至少等到 2 個人
      const enough = (s.acks.length >= 2 || !seeds) && (all || now >= s.until);
      if (enough || (s.acks.length === 1 && now >= s.at + T.soloWait)) {
        s.contributors = [...s.acks];
        this.phase('reveal', T.revealWait);
      } else if (!s.acks.length && now >= s.at + T.soloWait) this.phase('void', 0); // 在場的人都沒有承諾過，開不下去
    } else if (s.phase === 'reveal') {
      const missing = s.contributors.filter((id) => !s.reveals[id]);
      if (missing.length === 0 || (now >= s.until && (missing.length < s.contributors.length || !this.step().seeds))) this.closeTurn(missing);
      else if (now >= s.until) this.reseal();
    } else if (s.phase === 'show' && now >= s.until) {
      if (!this.result.outcome) this.openTurn();
      else this.phase('done', 0);
    }
  }

  // 最後一刻才按的人，訊息要等自己的時段才送出，所以多等一輪。
  grace() {
    if (!this.game().paced) return T.lockGrace;
    return T.lockGrace + (this.s.phase === 'pick' ? this.step().actors.length : this.s.players.length) * T.slotEach;
  }

  // 決定獎項的回合先等大家回報，確定誰會公開亂數；其他回合只有招式要公開，直接亮招比較快。
  closePicks(here) {
    const { s } = this;
    const { strict, seeds } = this.step();
    if (strict && (seeds || Object.keys(s.commits).length)) { this.phase('seal', T.ackWait); return; }
    s.contributors = here.filter((id) => s.commits[id]);
    this.phase('reveal', this.game().paced ? T.pacedWait : T.moveWait);
  }

  // 該公開的人全部掉線、一份都沒公開：由現在在線的人重新回報、再封一次。
  // 只要有任何裝置看過公開內容就不能重抽，那台會反對，這局就作廢。
  reseal() {
    const { s } = this;
    if (s.again.length >= MAX_AGAIN) { this.phase('void', 0); return; }
    s.again.push(s.contributors);
    Object.assign(s, { contributors: null, acks: [], reveals: {} });
    this.phase('seal', T.ackWait);
  }

  record(entry) {
    const { s } = this;
    s.log.push(entry);
    this.clearTurn();
    s.digest = null;
    this.compute();
    if (this.fault) return false;
    s.digest = this.result.digest;
    return true;
  }

  // 說話的回合沒有要演的，說完直接進下一段。
  closeTalk() {
    const talk = Object.fromEntries(Object.entries(this.s.talk).filter(([, x]) => x.body).map(([id, x]) => [id, x.body]));
    if (this.record({ talk })) this.openTurn();
  }

  closeTurn(missing) {
    const { s } = this;
    if (!this.record({ commits: s.commits, contributors: s.contributors, reveals: s.reveals, missing, ...(s.again.length ? { again: s.again } : {}) })) return;
    const at = this.now() + T.lead;
    Object.assign(s, { phase: 'show', at, until: at + this.game().showMs(this.result.board) });
    this.touch(true);
  }

  // ---- 接手 ----

  watchHost(now) {
    const { s } = this;
    if (!s || this.isHost() || !this.isPlayer() || this.fault) return;
    if (this.takeAt) {
      if (now >= this.takeAt + T.settle) {
        // 自己的訊息有被服務收下，才能確定斷線的是房主不是自己。
        if (this.net.lastOk() >= this.takeAt) this.becomeHost(now);
        else this.takeAt = 0;
      }
      return;
    }
    const line = s.players.map((p) => p.id).filter((id) => id !== s.host && (id === this.me.id || this.online.has(id)));
    const wait = T.hostLost + line.indexOf(this.me.id) * T.standby;
    if (now - this.lastHost >= wait) {
      this.takeAt = now;
      this.hello();
    }
  }

  becomeHost(now) {
    const { s } = this;
    const shift = this.offset;
    this.takeAt = 0;
    s.epoch += 1;
    s.host = this.me.id;
    s.at += shift;
    s.until += shift;
    if (s.phase === 'seal' || s.phase === 'reveal') s.until = Math.max(s.until, now + 5000);
    if (this.game().paced && (s.phase === 'pick' || s.phase === 'talk')) s.until = Math.max(s.until, now + T.handover);
    this.offset = 0;
    this.offsetHost = null;
    this.offlineSince.clear();
    this.sentAt = {};
    this.touch(true);
    this.onNotice('now-host');
  }

  // ---- 定時 ----

  tick() {
    if (this.closed) return;
    const now = this.now();
    const due = this.queue.filter((q) => q.at <= now);
    this.queue = this.queue.filter((q) => q.at > now);
    due.forEach((q) => q.run());
    if (!this.up) return;
    if (this.s) this.sendShout(now);
    if (!this.s) this.lookForRoom(now);
    if (this.s && this.isHost() && now >= this.holdUntil && !this.fault) {
      this.hostTick(now);
      const room = this.hostRoom(now);
      if (this.dirty && room > 0 && now - this.pushedAt >= Math.max(T.push, this.s.players.length * T.pushEach)) {
        this.dirty = false;
        this.pushedAt = now;
        this.beatAt = now;
        this.hostSent.push(now);
        this.sendState();
      } else if (room > 1 && now - this.beatAt >= T.beat) {
        // 報平安晚一點沒關係，永遠留一則額度給換階段的廣播
        this.beatAt = now;
        this.hostSent.push(now);
        this.send({ t: 'beat', now, epoch: this.s.epoch, rev: this.s.rev });
      }
    } else this.watchHost(now);
    this.sync();
  }

  lookForRoom(now) {
    if (this.mode === 'create') {
      const others = [...this.online].some((id) => id !== this.me.id);
      if (others) this.onNotice('code-used');
      else if (now >= this.holdUntil) this.found(now);
      return;
    }
    if (now - (this.sentAt.hello ?? this.upAt) >= T.resend) {
      this.sentAt.hello = now;
      this.hello();
    }
    const others = [...this.online].some((id) => id !== this.me.id);
    // 有人在但還沒回話，可能正在換房主，多等一下。
    if (now - this.upAt >= (others ? T.hostLost + T.noRoom : T.noRoom)) this.onNotice('no-room');
  }

  found(now) {
    this.mode = 'join';
    this.s = {
      v: VERSION, room: this.code, epoch: 1, rev: 1, host: this.me.id, round: 1, phase: 'lobby',
      players: [{ id: this.me.id, name: cleanName(this.me.name), cat: this.freeCat() }], items: blankItems(1), custom: false,
      game: this.gameId, turns: 1, at: now, until: 0,
      commits: {}, placed: [], acks: [], contributors: null, reveals: {}, talk: {}, again: [], wishes: {}, log: [], digest: null,
    };
    this.touch(true);
  }

  save() {
    if (this.closed || !this.s) return;
    this.store?.save({ s: this.s, my: this.my, offset: this.offset, mode: this.mode, fault: this.fault, setup: this.setup, name: this.me.name, box: this.cipher?.jwk });
  }
}
