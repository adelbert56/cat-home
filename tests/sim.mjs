// 假網路加假時鐘：一個程序裡模擬多台裝置，可以斷線、丟訊息、竄改。
import { Room } from '../js/room.js';
import { placeholder } from './placeholder.mjs';

export const ID = (i) => (i + 1).toString(16).padStart(16, '0');

export function world({ code = 'AB2C', turns = 2, rules = null } = {}) {
  const w = { t: 1_000_000, nodes: [], code, sent: 0, tamper: null, log: [] };
  const games = { game: rules ?? { ...placeholder, turns: () => turns, showMs: () => 3000 } };
  const announce = () => {
    const ids = w.nodes.filter((n) => n.link).map((n) => n.id);
    w.nodes.filter((n) => n.link).forEach((n) => n.h.presence(ids));
  };
  w.add = (i, mode = 'join', { name = `玩家${i}`, skew = 0, disk = { data: null } } = {}) => {
    const n = { id: ID(i), link: false, h: null, notes: [], disk, skew, inbox: [] };
    const net = {
      open(h) { n.h = h; w.link(n, true); },
      send(m) {
        if (!n.link) return;
        n.okAt = w.t + skew;
        let msg = structuredClone(m);
        w.sent += 1;
        if (w.tamper) msg = w.tamper(msg, n);
        if (!msg) return;
        w.log.push(msg);
        w.nodes.filter((x) => x !== n && x.link).forEach((x) => x.inbox.push({ at: w.t + 40, m: structuredClone(msg) }));
      },
      lastOk: () => n.okAt ?? 0,
      close() { w.unplug(n); },
    };
    n.room = new Room({
      code, me: { id: n.id, name }, mode, net, games, gameId: 'game',
      now: () => w.t + skew,
      store: {
        load: () => structuredClone(disk.data),
        save: (d) => { disk.data = structuredClone(d); },
        clear: () => { disk.data = null; },
      },
      onNotice: (x) => n.notes.push(x),
    });
    w.nodes.push(n);
    n.room.start();
    return n;
  };
  w.link = (n, up) => {
    if (n.link === up) return;
    n.link = up;
    if (!up) n.inbox = [];
    n.h.status(up);
    announce();
  };
  w.unplug = (n) => { n.link = false; n.inbox = []; announce(); };
  // 關掉分頁：行程消失，只留下磁碟上的存檔
  w.kill = (n) => { w.unplug(n); w.nodes = w.nodes.filter((x) => x !== n); };
  w.run = (ms) => {
    for (const end = w.t + ms; w.t < end;) {
      w.t += 50;
      for (const n of [...w.nodes]) {
        const due = n.inbox.filter((x) => x.at <= w.t);
        n.inbox = n.inbox.filter((x) => x.at > w.t);
        due.forEach((x) => n.room.receive(x.m));
        if (w.t % 100 === 0) n.room.tick();
      }
    }
  };
  w.until = (ok, max = 120000) => {
    const end = w.t + max;
    while (!ok()) {
      if (w.t >= end) throw new Error(`等不到條件，階段 ${w.nodes.map((n) => `${n.room.s?.phase}/${n.room.fault}`)}`);
      w.run(100);
    }
  };
  w.items = (node, counts) => counts.forEach((c, i) => node.room.setCount(i, c));
  w.party = (n, opt = {}) => {
    const first = w.add(0, 'create', { skew: opt.skew?.[0] });
    w.run(2500);
    if (opt.items !== null) first.room.useItems(opt.items ?? ['2/4-7', '2/8-10']);
    const rest = Array.from({ length: n - 1 }, (_, i) => w.add(i + 1, 'join', { skew: opt.skew?.[i + 1] }));
    w.run(2500);
    return [first, ...rest];
  };
  w.phase = (name, node = w.nodes[0], turn) => w.until(() => node.room.s?.phase === name
    && (turn === undefined || node.room.turn() === turn));
  w.done = () => w.until(() => w.nodes.filter((n) => n.link).every((n) => n.room.s?.phase === 'done'), 400000);
  return w;
}

// 房間程式用的瀏覽器亂數也換成種子，跑完還原
export function seeded(seed, run) {
  const real = [crypto.getRandomValues, Math.random];
  let x = seed >>> 0;
  const next = () => {
    x = (x + 0x6D2B79F5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i += 1) a[i] = next(); return a; };
  Math.random = () => next() / 2 ** 32;
  try { return run(); } finally { [crypto.getRandomValues, Math.random] = real; }
}
