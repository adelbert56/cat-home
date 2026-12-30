// 單機版的牌桌：真人和電腦貓各有一個完整的 Room，用記憶體互相傳訊息，走同一套規則、承諾與驗算。
// 不連任何服務。電腦貓收到的只有一般玩家也會收到的訊息。
import { Room } from '../room.js';
import { randomHex } from '../hash.js';
import { makeRng } from '../fair.js';
import { makeCipher } from '../whisper.js';
import { CHARACTERS, Npc } from './npc.js';

export const MAX_RIVALS = CHARACTERS.length;

// 記憶體版連線，介面和 net.js 相同
export function hub(before = () => {}) {
  const seats = new Map();
  const tell = () => { const ids = [...seats.keys()]; seats.forEach((h) => h.presence(ids)); };
  return (id) => ({
    open(h) { seats.set(id, h); setTimeout(() => { if (seats.get(id) === h) { h.status(true); tell(); } }); },
    send(msg) {
      const copy = structuredClone(msg);
      // 先存檔再送達，重新整理後才不會忘記自己承諾過什麼
      setTimeout(() => { before(); seats.forEach((h, to) => { if (to !== id) h.message(structuredClone(copy)); }); });
    },
    lastOk: () => Date.now(),
    close() { if (seats.delete(id)) tell(); },
  });
}

/**
 * store：{ load(), save(), clear() }，整桌存成一份。電腦貓只存自己的秘密，局面用真人那份還原。
 * onChange 等三個回呼給真人的 Room。
 */
export class Table {
  constructor({ name, code, games, gameId, store, ...calls }) {
    const saved = store.load();
    Object.assign(this, { games, gameId, store, code: saved?.code ?? code });
    this.join = hub(() => this.flush());
    this.data = saved ?? { code, me: { id: randomHex(8), name }, human: null, npcs: [] };
    this.last = '';
    this.npcs = [];
    const { me } = this.data;
    this.room = new Room({
      code: this.code, me: { ...me }, mode: 'create', net: this.join(me.id), games, gameId, ...calls,
      store: { load: () => structuredClone(this.data.human), save: (d) => { this.data.human = d; this.dirty = true; }, clear: () => {} },
    });
    this.lock(this.room, this.data.me);
    this.wanted = saved ? this.data.npcs.length : 3; // 新的一場先請 3 隻
    this.data.npcs.forEach((n) => this.seat(n));
    this.timer = setInterval(() => this.tick(), 200);
  }

  start() {
    this.room.start();
    this.npcs.forEach((n) => n.room.start());
  }

  // 每個座位各有一把悄悄話的鑰匙，跟線上一樣
  lock(room, seat) {
    makeCipher(seat.box).then((c) => { if (c) { room.cipher = c; seat.box = c.jwk; this.dirty = true; room.listen(); } }, () => {});
  }

  seat(data) {
    const who = CHARACTERS.find((c) => c.id === data.who);
    const room = new Room({
      code: this.code, me: { id: data.id, name: who.name }, mode: 'join', net: this.join(data.id), games: this.games, gameId: this.gameId,
      store: {
        // 每隻都要有自己的一份；共用同一個物件的話，會以為局面沒有更新而不再出手
        load: () => (data.my && this.data.human ? structuredClone({ ...this.data.human, my: data.my, setup: null, fault: null, box: null, mode: 'join' }) : null),
        save: (d) => { data.my = d.my; this.dirty = true; },
        clear: () => {},
      },
    });
    this.lock(room, data);
    const npc = new Npc({ room, who, rng: makeRng(randomHex(16)), now: Date.now });
    // 存檔接回來的話，心願要記得
    npc.mind.wish = data.my?.wish?.w ?? -1;
    this.npcs.push(npc);
    return npc;
  }

  // 對手數量：依序坐下 1 到 5 隻
  rivals() { return this.npcs.length; }
  setRivals(n) {
    this.wanted = n;
    while (this.npcs.length > n) {
      this.npcs.pop().room.leave();
      this.data.npcs.pop();
    }
    while (this.npcs.length < n) {
      const data = { id: randomHex(8), who: CHARACTERS[this.npcs.length].id, my: null };
      this.data.npcs.push(data);
      this.seat(data).room.start();
    }
    this.dirty = true;
  }
  ready() { return this.room.s?.players.length === this.npcs.length + 1; }

  tick() {
    // 沒有別人會來搶房號，連上就能開桌，不必多等
    if (!this.room.s) { this.room.holdUntil = 0; return; }
    if (this.room.s.phase === 'lobby' && this.npcs.length !== this.wanted) this.setRivals(this.wanted);
    this.npcs.forEach((n) => { n.room.tick(); n.tick(); });
    this.flush();
  }
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.store.save(this.data);
  }

  close() {
    clearInterval(this.timer);
    this.npcs.forEach((n) => n.room.close());
  }
}
