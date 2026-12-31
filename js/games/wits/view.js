// 貓咪回家鬥智模式的畫面。一個畫面只問一件事；鏡頭與元件在 ../cats/scene.js。
import { FLOORS, HANDS, LAST, MOVES, SAYS, WHISPERS, can, fits, forecast, forecastDuel, maxActs, targets } from './rules.js';
import { catImage, preloadMoods, propImage } from '../cats/art.js';
import { feeling, isRaffle } from '../mood.js';
import { H, SY, createScene, el, image, pathY } from '../cats/scene.js';

const LABEL = {
  'plank-1': ['往左\n搭橋', 'plank'], plank1: ['往右\n搭橋', 'plank'], saw0: ['拆身邊\n的橋', 'saw'], sleep0: ['裝睡\n不動', 'mask'],
  'fish-1': ['魚乾換左\n第 2 隻', 'fish'], fish1: ['魚乾換右\n第 2 隻', 'fish'], 'fake-1': ['往左\n放假橋', 'plank'], fake1: ['往右\n放假橋', 'plank'],
};
const DONE = { plank: '搭橋', fake: '假橋', saw: '拆橋', sleep: '裝睡', fish: '魚乾' };
const arrow = (d) => (d ? (d < 0 ? '←' : '→') : '');
const UNDER = 128; // 宣告與印章放在貓臉下方多遠
const EMOTES = [['喵', '喵！', 'meow'], ['挑釁', '來啊', 'taunt'], ['裝可憐', '拜託', 'beg'], ['拍手', '啪啪', 'clap']];
const ACTS = { fast: '第一幕　熱鬧趕路', gala: '開獎時刻', wits: '第二幕　爾虞我詐', last: '最後決戰' };

export function mount(root, api) {
  root.classList.add('cats', 'wits');
  const frame = el('section', 'stage-frame a-stage-frame', root);
  const stage = el('div', 'stage', frame);
  const ring = el('div', 'arena', stage);
  ring.hidden = true;
  const side = el('div', 'side a-deck', root);
  const bar = el('div', 'bar a-side-hud', side);
  const dots = el('div', 'dots', bar);
  for (let i = 0; i < FLOORS; i += 1) el('i', '', dots);
  const barRow = el('div', 'a-side-hud-row', bar);
  const barMeta = el('div', 'a-side-hud-meta', barRow);
  const chip = el('strong', 'chip a-act-tag', barMeta);
  const floorLabel = el('span', 'a-floor-label', barMeta, `樓層 0 / ${FLOORS}`);
  const emotes = el('div', 'emotes', barRow);
  emotes.setAttribute('role', 'group');
  emotes.setAttribute('aria-label', '嗆聲');
  EMOTES.forEach(([label], k) => {
    const b = el('button', '', emotes, label);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (!api.emote(k)) return;
      [...emotes.children].forEach((x) => { x.disabled = true; });
      setTimeout(() => [...emotes.children].forEach((x) => { x.disabled = false; }), 2000);
    });
  });
  // 悄悄話自成一列，不疊在場景上
  const letters = el('ul', 'letters', side);
  letters.setAttribute('aria-live', 'polite');
  const card = el('div', 'a-card-t2 a-deck-grow a-turn-card', side);
  const head = el('div', 'head', card);
  const msgBox = el('div', 'msg', head);
  msgBox.setAttribute('role', 'status');
  const title = el('strong', '', msgBox);
  const note = el('span', '', msgBox);
  const clock = el('div', 'clock', head);
  clock.setAttribute('aria-hidden', 'true');
  const strip = el('ol', 'strip', card);
  strip.setAttribute('aria-label', '每扇門後面的項目，由左到右');
  const panel = el('div', 'panel', card);
  side.append(api.result);

  let v = null;
  let scene = '';
  let playing = '';
  let token = 0;
  let asked = ''; // 目前問的是哪個階段，換階段就把選到一半的清掉
  let choice = [];
  let ask = { step: 'say' };
  let drawnPanel = '';
  let opened = 0; // 開獎翻到第幾扇
  let exposed = new Set(); // 這層已經露餡的假橋主人

  const say = (t, s = '') => {
    if (title.textContent !== t) title.textContent = t;
    if (note.textContent !== s) note.textContent = s;
  };
  const player = (id) => v.players.find((p) => p.id === id);
  const nameOf = (id) => (id === v.me ? '你' : player(id).name);
  const itemName = (i) => v.items[i].name;
  const list = (ids) => ids.map(nameOf).join('、');
  const S = createScene(stage, { view: () => v, player, nameOf, itemName, lift: 0.28, crop: true });
  const { world, camera, put, placeTag, pose, face, plank, sign, draw, home, openDoor, bounce, hop, gossip, cropText, calm } = S;
  world.setAttribute('role', 'img');

  // 觀戰的人沒有自己的貓：6 人以下跟著樓層放大看，兩棟樓才看全體。
  const followMe = (order, y) => {
    if (order.includes(v.me)) S.followMe(order, y);
    else camera({ all: order.length > 6, x: (S.lane.left + S.lane.right) / 2, y });
  };

  // ---- 說話的文字 ----

  const loud = (x) => ({
    stay: '我這層不動', left: '我要往左搭橋', right: '我要往右搭橋', saw: '我要拆身邊的橋', swap: '你往我這邊搭橋，我們換位置',
    truce: x.to ? `我不動${nameOf(x.to)}，也別動我` : '我不動你，你也別動我', gang: x.to ? `一起擠走${nameOf(x.to)}` : '一起擠走一個人',
  }[x.k]);
  const short = (x) => ({ stay: '我不動', left: '往左搭橋', right: '往右搭橋', saw: '我要拆橋' }[x.k] ?? (x.k === 'truce' ? `和${nameOf(x.to)}停戰` : `擠走${nameOf(x.to)}`));

  function claims(says) {
    Object.entries(S.cats).forEach(([id, c]) => {
      const text = says[id] ? short(says[id]) : '';
      let b = c.box.querySelector('.claim');
      if (!text) { b?.remove(); return; }
      b ??= el('div', 'claim', c.box);
      if (b.textContent !== text) b.textContent = text;
      b.classList.toggle('small', [...text].length > 4);
    });
    stack('.claim');
  }
  // 貓腳下的文字由左到右排，會撞到隔壁就往下錯開一排，不蓋到臉也不互相遮住。
  function stack(what) {
    if (!S.lane) return;
    const all = Object.values(S.cats).map((c) => ({ c, e: c.box.querySelector(what) })).filter((x) => x.e).sort((a, b) => a.c.x - b.c.x);
    const step = Math.max(0, ...all.map(({ e }) => e.offsetHeight)) + 6;
    const ends = [];
    for (const { c, e } of all) {
      const half = e.offsetWidth / 2 + 5;
      const x = Math.max(S.lane.left + half, Math.min(S.lane.right - half, c.x));
      let row = ends.findIndex((end) => x - half >= end);
      if (row === -1) row = ends.length;
      ends[row] = x + half;
      e.style.left = `${x - c.x}px`;
      e.style.top = `${UNDER + row * step}px`;
    }
    cropText();
  }
  const restack = new ResizeObserver(() => { stack('.claim'); stack('.stamp'); });
  restack.observe(stage);
  function stamp(id, ok) {
    const c = S.cats[id];
    c.box.querySelector('.stamp')?.remove();
    el('div', `stamp ${ok ? 'ok' : 'lie'}`, c.box, ok ? '說話算話' : '騙你的');
    stack('.stamp');
    if (!ok) gossip(c.x, c.y);
  }
  const sweepAway = (what) => world.querySelectorAll(what).forEach((x) => x.remove());

  // ---- 動畫 ----

  async function play(turn) {
    const mine = token += 1;
    const { board, at } = v;
    const { last } = board;
    const { start } = last;
    const floor = Math.max(0, last.floor);
    exposed = new Set(start && start.side !== null ? exposed : []);
    aimAt(null);
    if (!start) draw({ order: board.order, planks: board.planks, y: -170 });
    else if (scene !== `${v.round}/${floor}/${start.side ?? '-'}`) setUp(start, floor);
    Object.values(S.cats).forEach((c) => { c.tag.classList.remove('ready'); });
    scene = 'moving';
    camera({}, true);
    let t = 0;
    for (const b of last.beats) {
      const from = at + t * 1000;
      t += b.seconds;
      const wait = from - v.now();
      if (wait > 0) await new Promise((ok) => { setTimeout(ok, wait); });
      if (mine !== token) return;
      const late = v.now() > at + t * 1000; // 中途進來的人，過去的片段直接跳到結果
      act(b, last, board, late ? 0 : 1, mine);
    }
    const rest = at + t * 1000 - v.now();
    if (rest > 0) await new Promise((ok) => { setTimeout(ok, rest); });
    if (mine === token) scene = `after${turn}`;
  }

  // 停在某個局面。side 有值表示正停在橋頭等對決。
  function setUp({ order, planks, side: at = null, says = {} }, floor) {
    draw({ order, planks, y: at === null ? SY[floor] : pathY(floor, at) - 75, signs: null });
    claims(says);
    followMe(order, SY[floor]);
  }

  const seconds = (s, k, run, mine) => { if (k) setTimeout(() => { if (mine === token) run(); }, s * 1000); else run(); };

  function act(b, last, board, k, mine) {
    const { floor, acts: did } = last;
    const { cats, lane } = S;
    if (b.kind !== 'meet' && b.kind !== 'fists') closeArena();
    const asleep = (id) => did[id]?.some((a) => a.k === 'sleep');
    const liars = () => new Set(board.events.filter((e) => e.kind === 'lie' && e.floor === floor).map((e) => e.who));
    const caught = (by) => {
      by.forEach((id) => { exposed.add(id); if (liars().has(id)) stamp(id, false); });
      showMoves(last);
    };
    if (b.kind === 'start') {
      say('大家都爬上屋頂了', '先一起趕路，走完第 2 層就開獎。');
      followMe(board.order, SY[0]);
      requestAnimationFrame(() => { if (mine === token) board.order.forEach((id, l) => put(id, lane.x[l], SY[0], k)); });
    } else if (b.kind === 'say') {
      const any = Object.values(did).some((a) => a.length);
      say(any ? '一起亮招' : '這層沒有人出招', v.missing.length ? `${list(v.missing)} 沒有亮招，算沒出招。` : '');
      const order = last.start.order;
      followMe(order, SY[floor]);
      order.forEach((id, l) => {
        if (asleep(id)) pose(id, 'sleep');
        if (!k || !did[id].length) return;
        const s = el('div', `say${did[id].length > 1 ? ' two' : ''}`, cats[id].box);
        did[id].forEach((a) => {
          const one = el('div', '', s);
          image(propImage(LABEL[a.k + a.d][1]), one);
          if (a.d) el('b', '', one, arrow(a.d));
        });
        setTimeout(() => s.remove(), b.seconds * 1000);
      });
      // 先看清楚誰說了什麼，再收掉宣告、蓋上印章。
      seconds(b.seconds * 0.4, k, () => { sweepAway('.claim'); Object.entries(b.looks).forEach(([id, ok]) => stamp(id, ok)); }, mine);
      b.built.forEach((g) => plank(floor, g, true));
      if (k && b.built.length) api.sound('plank');
      showMoves(last);
    } else if (b.kind === 'cut') {
      const fake = b.cut.filter((c) => c.fake);
      say('有橋不能走了', fake.length ? `其中有假橋，是${list(fake.flatMap((c) => c.fake))}放的。` : '');
      b.cut.forEach(({ g }) => drop(floor, g));
      caught(fake.flatMap((c) => c.fake));
      if (k) api.sound('crack');
    } else if (b.kind === 'go') {
      say('遇到橋就轉彎');
      b.order.forEach((id, l) => {
        if (asleep(id)) return;
        cats[id].box.classList.add('go');
        put(id, lane.x[l], pathY(floor, b.side) - 75, 0.5 * k);
      });
    } else if (b.kind === 'meet') {
      const mineIs = b.pairs.find((p) => p.a === v.me || p.b === v.me);
      say(mineIs ? `你和${nameOf(mineIs.a === v.me ? mineIs.b : mineIs.a)}在橋上遇到了` : '有貓在橋上遇到了', '準備猜拳，贏的人決定過橋或擋住。');
      faceOff(b.pairs);
      arena(b.pairs);
      showFights(b.pairs);
      if (k) api.sound('taunt');
    } else if (b.kind === 'fists') {
      faceOff(b.fights);
      arena(b.fights);
      fight(b.fights, b.seconds, k, mine);
      // 揭曉前不先寫出結果
      say('出拳！', b.fights.length > 1 ? `同時有 ${b.fights.length} 組對決。` : '');
      seconds(b.seconds * 0.55, k, () => {
        say(verdict(b.fights.find(isMine) ?? b.fights[0]), b.fights.length > 1 ? `同時有 ${b.fights.length} 組對決。` : '');
        showFights(b.fights);
      }, mine);
    } else if (b.kind === 'cross') {
      b.pairs.forEach(({ g, a, b: c }) => [[a, 1, g + 1], [c, -1, g]].forEach(([id, f, to]) => {
        pose(id, 'walk');
        face(id, f);
        put(id, lane.x[to], pathY(floor, b.side) - 75, 0.9 * k);
      }));
      const me = b.pairs.find((p) => p.a === v.me || p.b === v.me);
      if (me) gossip(lane.x[me.g], SY[floor], 1);
      if (me) camera({ all: false, x: lane.x[me.a === v.me ? me.g + 1 : me.g], y: SY[floor] });
    } else if (b.kind === 'trick') {
      const who = b.tricked.flatMap((x) => x.who);
      const by = b.tricked.flatMap((x) => x.by);
      say('那座是假橋！', who.length ? `${list(who)}踩空了，是${list(by)}放的。` : `是${list(by)}放的，沒有騙到人。`);
      b.tricked.forEach(({ g, who: fell }) => {
        fell.forEach((id) => {
          const f = Math.abs(cats[id].x - lane.x[g]) < 2 ? 1 : -1;
          face(id, f);
          pose(id, 'walk');
          if (k && !calm.matches) cats[id].body.animate([{ transform: 'none' }, { transform: `translateX(${f * 60}px)`, offset: 0.45 }, { transform: `translate(${f * 60}px, 60px) rotate(${f * 25}deg)`, offset: 0.7 }, { transform: 'none' }], { duration: 1100, easing: 'ease-in-out' });
        });
        seconds(0.45, k, () => { drop(floor, g); fell.forEach((id) => pose(id, 'sad')); if (k) api.sound('crack'); }, mine);
      });
      seconds(0.45, k, () => caught(by), mine);
      if (who.length) gossip(cats[who[0]].x, cats[who[0]].y);
    } else if (b.kind === 'turned') {
      b.order.forEach((id, l) => {
        if (asleep(id)) return;
        pose(id, 'climb');
        face(id, 1);
        put(id, lane.x[l], cats[id].y, 0.2 * k);
      });
      stack('.stamp');
      followMe(b.order, SY[floor]);
    } else if (b.kind === 'down') {
      b.order.forEach((id, l) => {
        cats[id].box.classList.add('go');
        put(id, lane.x[l], SY[floor + 1], 0.6 * k);
      });
      sweepAway('.claim, .stamp');
      followMe(b.order, SY[floor + 1]);
    } else if (b.kind === 'nofish') {
      say(`${nameOf(b.c)}的魚乾沒人理`, b.asleep ? `${nameOf(b.asleep)}在裝睡。` : '');
    } else if (b.kind === 'fish') {
      say(`${nameOf(b.c)}用魚乾和${nameOf(b.other)}換位置`);
      [b.c, b.other].forEach((id) => {
        const x = lane.x[b.order.indexOf(id)];
        pose(id, id === b.c ? 'walk' : 'shock');
        face(id, x > cats[id].x ? 1 : -1);
        if (k) cats[id].box.classList.add('hop');
        put(id, x, SY[floor + 1], 0.8 * k);
      });
      if (k) api.sound('shock');
      followMe(b.order, SY[floor + 1]);
    } else if (b.kind === 'land') {
      sweepAway('.claim, .stamp');
      Object.keys(cats).forEach((id) => {
        pose(id, 'climb');
        face(id, 1);
        cats[id].box.classList.remove('go', 'hop');
        placeTag(cats[id]);
        if (k) bounce(id);
      });
      cropText();
      drawStrip(b.order.indexOf(v.me));
    } else if (b.kind === 'gala') {
      setAct('gala');
      panel.replaceChildren();
      drawnPanel = '';
      say('開獎時刻', '每扇門後面是什麼，現在一扇一扇翻開。');
      camera({ all: false, x: lane.x[0], y: H });
    } else if (b.kind === 'flip') {
      camera({ all: false, x: lane.x[b.i], y: H });
      const door = world.querySelectorAll('.door')[b.i];
      if (k) door.classList.add('shake');
      seconds(b.seconds * 0.6, k, () => {
        door.classList.remove('shake');
        sign(b.i, board.doors[b.i], 1390).classList.add('lit');
        opened = b.i + 1;
        cropText();
        if (k) api.sound('door');
        say(`第 ${b.i + 1} 扇門是「${itemName(board.doors[b.i])}」`, b.i + 1 < board.doors.length ? `還有 ${board.doors.length - b.i - 1} 扇。` : '記住你想去哪一扇。');
        drawStrip(board.order.indexOf(v.me));
      }, mine);
    } else if (b.kind === 'rest') { sweepAway('.lit'); followMe(board.order, SY[floor + 1]); }
    else if (b.kind === 'home') {
      sweepAway('.lit');
      say('到家了，準備開門');
      home(b.order, 0.7 * k);
      followMe(b.order, H);
    } else if (b.kind === 'door') {
      if (!board.order.includes(v.me)) camera({ all: false, x: lane.x[b.i], y: H });
      const mineIs = board.order.indexOf(v.me) === b.i;
      const el0 = world.querySelectorAll('.door')[b.i];
      if (k) el0.classList.add('shake');
      seconds(b.seconds * 0.45, k, () => {
        el0.classList.remove('shake');
        openDoor(b.i, board.doors);
        cropText();
        if (k) api.sound('door');
        // 抽獎有沒有中，大家一看就知道，每隻貓開門當下就有反應；其他玩法要看許願，只有自己知道
        const raffle = isRaffle(v.items);
        const id = board.order[b.i];
        if (raffle) pose(id, feeling(v.items, board.doors[b.i]).mood);
        if (!mineIs || (!raffle && !(v.myWish >= 0))) return;
        const { mood, party } = feeling(v.items, board.doors[b.i], v.myWish ?? -1);
        pose(v.me, mood);
        if (k) { api.sound(mood === 'cheer' ? 'win' : 'lose'); if (party) confetti(); }
      }, mine);
    } else if (b.kind === 'end') finalWords(b.order);
    cropText();
  }

  const drop = (floor, g) => world.querySelectorAll(`[data-k="${floor}-${g}"]`).forEach((p) => p.classList.add('cut'));

  function faceOff(pairs) {
    sweepAway('.claim, .stamp');
    pairs.forEach(({ a, b }) => [[a, 1], [b, -1]].forEach(([id, f]) => { pose(id, 'punch'); face(id, f); }));
  }

  // ---- 對決擂台：蓋在大樓上，兩隻貓放大，其他變暗 ----

  const isMine = (p) => p.a === v.me || p.b === v.me;
  let ringKey = '';
  let fighters = {};
  function arena(pairs) {
    const main = pairs.find(isMine) ?? pairs[0];
    root.classList.toggle('watching', !pairs.some(isMine));
    const key = JSON.stringify([v.round, pairs.map((p) => [p.g, p.a, p.b])]);
    ring.hidden = false;
    if (key === ringKey) return;
    ringKey = key;
    fighters = {};
    ring.replaceChildren();
    [main.a, main.b].forEach((id, i) => {
      const box = el('div', `fighter${i ? ' right' : ''}${id === v.me ? ' me' : ''}`, ring);
      el('strong', '', box, nameOf(id));
      const body = el('div', 'body', box);
      const img = image(catImage(player(id).cat, 'punch'), el('span', '', body));
      fighters[id] = { box, body, img, hand: el('b', '', box, '？') };
    });
    el('p', 'result', ring, '猜拳對決');
    // 同時進行的其他組只放小圖，名字與結果在下方的清單
    const rest = pairs.filter((p) => p !== main);
    if (!rest.length) return;
    const small = el('div', 'bouts', ring);
    small.setAttribute('aria-hidden', 'true');
    rest.forEach((p) => {
      const one = el('div', '', small);
      fighters[`${p.a}/${p.b}`] = [p.a, p.b].map((id) => image(catImage(player(id).cat, 'punch'), one));
    });
  }
  function closeArena() {
    if (ring.hidden) return;
    ring.hidden = true;
    ringKey = '';
    root.classList.remove('watching');
  }
  function fight(fights, length, k, mine) {
    const main = fights.find(isMine) ?? fights[0];
    const [a, b] = [fighters[main.a], fighters[main.b]];
    const hands = () => {
      a.hand.textContent = main.pa ? HANDS[main.pa.h] : '沒出';
      b.hand.textContent = main.pb ? HANDS[main.pb.h] : '沒出';
    };
    const settle = () => {
      ring.querySelector('.result').textContent = main.side ? (main.cross ? '贏家選擇過橋' : '贏家選擇擋住') : '平手，照規則過橋';
      const mood = (won) => (won ? 'smug' : 'sad');
      if (main.side) {
        [[main.a, main.side === 1], [main.b, main.side === -1]].forEach(([id, won]) => {
          fighters[id].img.src = catImage(player(id).cat, mood(won));
          fighters[id].box.classList.add(won ? 'win' : 'lost');
          pose(id, mood(won));
        });
      }
      fights.filter((f) => f !== main && f.side).forEach((f) => {
        const pair = fighters[`${f.a}/${f.b}`];
        [[f.a, f.side === 1], [f.b, f.side === -1]].forEach(([id, won], i) => {
          pair[i].src = catImage(player(id).cat, mood(won));
          pair[i].classList.toggle('lost', !won);
          pose(id, mood(won));
        });
      });
    };
    const ms = length * 1000;
    if (k && !calm.matches) {
      // 往後拉、撞上去，碰到的瞬間放慢，再彈開
      [[a, 1], [b, -1]].forEach(([f, d]) => f.body.animate([
        { transform: 'none', easing: 'ease-out' }, { transform: `translateX(${-14 * d}%) rotate(${-6 * d}deg)`, offset: 0.3, easing: 'ease-in' },
        { transform: `translateX(${26 * d}%) rotate(${5 * d}deg)`, offset: 0.42, easing: 'linear' }, { transform: `translateX(${21 * d}%) rotate(${3 * d}deg)`, offset: 0.75, easing: 'ease-out' }, { transform: 'none' },
      ], { duration: ms * 0.65 }));
    }
    seconds((ms * 0.27) / 1000, k, () => {
      hands();
      if (!k) return;
      api.sound('punch');
      if (calm.matches || document.hidden) return;
      stage.animate([0, -5, 5, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 300 });
      for (let i = 0; i < 3; i += 1) {
        const puff = el('i', 'puff', ring);
        puff.animate([{ transform: 'translate(-50%, -50%) scale(.2)', opacity: 0.8 }, { transform: `translate(${-50 + (i - 1) * 90}%, ${-70 - (i % 2) * 40}%) scale(1.5)`, opacity: 0 }], { duration: 700, easing: 'ease-out', fill: 'both' }).finished.then(() => puff.remove(), () => {});
      }
    }, mine);
    seconds((ms * 0.55) / 1000, k, settle, mine);
  }

  function confetti() {
    if (calm.matches || document.hidden) return;
    const box = el('div', 'confetti', stage);
    for (let i = 0; i < 36; i += 1) {
      const bit = el('i', `item${i % 6}`, box);
      bit.style.left = `${(i * 37) % 100}%`;
      bit.animate([{ transform: 'translateY(-20px) rotate(0deg)', opacity: 1 }, { transform: `translate(${((i * 53) % 80) - 40}px, ${stage.clientHeight}px) rotate(${360 + i * 40}deg)`, opacity: 0.9 }],
        { duration: 1500 + ((i * 97) % 900), delay: (i * 31) % 500, easing: 'ease-in', fill: 'both' });
    }
    setTimeout(() => box.remove(), 3000);
  }

  function verdict(f) {
    if (!f.side) return f.pa || f.pb ? `${nameOf(f.a)}和${nameOf(f.b)}平手，照原本的路過橋` : '兩邊都沒出拳，照原本的路過橋';
    const win = f.side === 1 ? f.a : f.b;
    return `${nameOf(win)}贏了，選擇${f.cross ? '過橋' : '擋住'}`;
  }

  function finalWords(order) {
    const { prizes, forfeits } = v.outcome;
    const mine = prizes[v.me];
    if (mine !== undefined) say(`你抽到「${itemName(mine)}」`, '所有貓都到家了。');
    else say('所有貓都到家了', forfeits.includes(v.me) ? '你鎖定後沒有公開，這局視同棄權。' : '');
    followMe(order, H);
  }
  function moods() {
    const { prizes, forfeits } = v.outcome;
    Object.keys(S.cats).forEach((id) => pose(id, feeling(v.items, prizes[id], v.wishes[id]?.w ?? -1, { forfeit: forfeits.includes(id) }).mood));
  }

  // ---- 面板 ----

  /** 內容沒變就不重建，免得打斷點擊與焦點。buttons：{ id, text, img, cls, on, off, run } */
  function show({ cols = 2, cls = '', buttons = [], big = null, rows = null }) {
    const key = JSON.stringify([cols, cls, buttons, big, rows]);
    if (key === drawnPanel) return;
    drawnPanel = key;
    const focus = panel.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    panel.replaceChildren();
    if (rows) {
      const ul = el('ul', `moves ${cls}`, panel);
      rows.forEach((r) => {
        const li = el('li', r.me ? 'me' : r.near ? 'near' : '', ul);
        el('span', '', li, r.name);
        el('b', '', li, r.text);
        r.img?.forEach((src) => image(propImage(src), li));
      });
    }
    const make = (b, parent, tag) => {
      const e = el('button', tag, parent);
      e.type = 'button';
      e.dataset.id = b.id;
      if (b.img) image(propImage(b.img), e);
      el('span', '', e, b.text);
      if (b.on !== undefined) { e.classList.toggle('on', b.on); e.setAttribute('aria-pressed', String(b.on)); }
      e.disabled = !!b.off;
      e.addEventListener('click', b.run);
      if (focus === b.id) e.focus({ preventScroll: true });
    };
    if (buttons.length) {
      const grid = el('div', `asks cols${cols} ${cls}`, panel);
      buttons.forEach((b) => make(b, grid, b.cls ?? ''));
    }
    if (big) make({ id: 'big', ...big }, panel, 'big');
  }

  function showMoves(last) {
    // 自己排最前面，再來是衝著自己來、或拆到自己身邊的，其他人照位置排
    const { order } = last.start;
    const at = order.indexOf(v.me);
    const rank = (id) => {
      if (id === v.me) return 0;
      const did = last.acts[id];
      const beside = Math.abs(order.indexOf(id) - at) === 1 && did.some((a) => a.k === 'saw' || a.k === 'sleep');
      return at > -1 && (beside || targets(id, did, order).includes(v.me)) ? 1 : 2;
    };
    show({
      rows: [...order].sort((a, b) => rank(a) - rank(b) || order.indexOf(a) - order.indexOf(b)).map((id) => {
        const did = last.acts[id];
        return {
          name: nameOf(id), me: id === v.me, near: rank(id) === 1, img: did.map((a) => LABEL[a.k + a.d][1]),
          text: did.length ? did.map((a) => DONE[a.k === 'fake' && !exposed.has(id) ? 'plank' : a.k] + arrow(a.d)).join('、') : '沒出招',
        };
      }),
    });
  }
  function showFights(fights) {
    const hand = (p) => (p ? HANDS[p.h] : '沒出拳');
    show({ cls: 'fights', rows: fights.map((f) => ({ name: `${nameOf(f.a)} 對 ${nameOf(f.b)}`, me: f.a === v.me || f.b === v.me, text: f.pa !== undefined ? `${hand(f.pa)} 對 ${hand(f.pb)}，${f.cross ? '過橋' : '擋住'}` : '猜拳中' })) });
  }

  function drawStrip(l = -1, aim = -1) {
    const n = v.players.length;
    const doors = v.board.doors ?? [];
    strip.hidden = opened === 0;
    strip.classList.toggle('tight', n > 4);
    strip.classList.toggle('many', n > 6);
    strip.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    while (strip.children.length < n) el('li', '', strip);
    [...strip.children].forEach((c, i) => {
      const known = i < opened && doors[i] !== undefined;
      const text = known ? itemName(doors[i]) : '？';
      if (c.textContent !== text) c.textContent = text;
      c.className = `${known ? `item${doors[i]}` : ''}${i === l ? ' here' : ''}${i === aim ? ' aim-door' : ''}`;
    });
  }
  function setAct(name) {
    root.dataset.act = name;
    if (chip.textContent !== ACTS[name]) chip.textContent = ACTS[name];
  }
  function aimAt(l, floor) {
    let a = world.querySelector('.aim');
    if (l === null) { a?.remove(); return; }
    a ??= el('div', 'aim', world);
    a.style.transform = `translate(${S.lane.x[l]}px, ${SY[floor]}px) translate(-50%, -50%)`;
  }

  const inGame = () => v.board.order.includes(v.me);
  const others = () => v.board.order.filter((id) => id !== v.me);

  function pickActs() {
    const { board } = v;
    const open = v.canPlay && !v.done;
    const late = board.floor >= 2;
    const f = forecast(board, v.me, choice);
    aimAt(f.next, board.floor + 1);
    if (late) drawStrip(board.order.indexOf(v.me), f.door);
    show({
      cols: 4,
      buttons: MOVES.map(([k, d]) => {
        const at = choice.findIndex((a) => a.k === k && a.d === d);
        return {
          id: k + d, img: LABEL[k + d][1], cls: k === 'fake' ? 'fake' : '', on: at > -1, off: !open || !can(board, v.me, k, d),
          text: k === 'fish' && v.players.length === 2 ? '兩人局\n不能用' : LABEL[k + d][0],
          run: () => {
            if (at > -1) choice = choice.filter((_, i) => i !== at);
            else {
              const rest = choice.slice(-(maxActs(board) - 1) || choice.length);
              choice = fits([...rest, { k, d }]) ? [...rest, { k, d }] : [{ k, d }];
            }
            pickActs();
          },
        };
      }),
      big: { text: v.done ? '出好了，等其他人' : choice.length === 2 ? '就這 2 招' : choice.length ? '就這招' : '這層不出招', off: !open, run: () => api.play({ a: choice }) },
    });
    const no = board.floor + 1;
    const count = `已出招 ${v.placed.length} 隻，共 ${v.players.length} 隻。`;
    if (v.done) say('出好了，等其他人', count);
    else if (late) {
      say(`第 ${no} 層，${maxActs(board) === 2 ? '可以連出 2 招' : '暗中出招'}`, `沒人搗亂的話，最後會到「${itemName(board.doors[f.door])}」。${maxActs(board) === 2 ? '魚乾和裝睡都補回 1 次。' : ''}`);
    } else say(`第 ${no} 層，偷偷出一招`, `虛線圈是沒人搗亂時你會到的位置。${count}`);
  }

  function pickWish() {
    say('你想要哪一項？', v.done ? '許好了，等其他人。賽後才公開。' : '只有你看得到，賽後才公開。');
    const mine = v.myWish;
    show({
      cols: v.items.length > 4 ? 3 : 2, cls: 'wish',
      buttons: v.items.map((x, i) => ({ id: `w${i}`, text: x.name, cls: `item${i}`, on: v.done && mine === i, off: v.done || !v.canTalk, count: x.count, run: () => api.wish(i) })).filter((b) => b.count > 0),
      big: { text: v.done ? '許好了，等其他人' : '都可以，隨緣', off: v.done || !v.canTalk, run: () => api.wish(-1) },
    });
  }

  function askWho(ids, run, back) {
    show({
      cols: ids.length > 4 ? 4 : 2, cls: 'who',
      buttons: ids.map((id) => ({ id, text: player(id).name, run: () => run(id) })),
      big: { text: '回上一步', run: () => { ask = back; update(v); } },
    });
  }
  function pickTalk() {
    const floor = v.board.floor + 1;
    const n = v.players.length;
    const off = !v.canTalk;
    const spoke = v.placed.length;
    if (v.done) {
      say('說完了，等其他人', `已說完 ${spoke} 隻，共 ${n} 隻。`);
      const sent = v.myWhisper;
      show({ rows: [{ name: '你公開說', text: v.myTalk?.say ? loud(v.myTalk.say) : '沒有說話' }, ...(sent ? [{ name: `悄悄對${nameOf(sent.to)}說`, text: loud(sent.w) }] : [])], cls: 'said' });
      return;
    }
    const first = floor === 3;
    if (ask.step === 'say') {
      say(`第 ${floor} 層，先放話`, first ? '大家都看得到。說真話或騙人都可以。' : '公開說你這層要做什麼，大家都看得到。');
      show({
        cols: 2, cls: 'talk',
        buttons: SAYS.filter((k) => n > 2 || k !== 'gang').map((k) => ({ id: k, off, text: k === 'gang' ? '一起擠走某一隻' : k === 'truce' ? '和某一隻停戰' : loud({ k }), run: () => {
          if (k === 'gang' || k === 'truce') ask = { step: 'sayTo', k };
          else speak({ k });
          update(v);
        } })),
        big: { text: '這層不公開說話', off, run: () => { ask = { step: 'whisper' }; update(v); } },
      });
    } else if (ask.step === 'sayTo') {
      say(ask.k === 'gang' ? '一起擠走誰？' : '想和誰停戰？', '大家都看得到。');
      askWho(others(), (to) => { speak({ k: ask.k, to }); update(v); }, { step: 'say' });
    } else if (ask.step === 'whisper') {
      const ids = others().filter(api.canWhisper);
      say('要對誰說悄悄話？', '別人的畫面看不到，可說 1 句。');
      show({
        cols: ids.length > 4 ? 4 : 2, cls: 'who',
        buttons: ids.map((id) => ({ id, off, text: player(id).name, run: () => { ask = { step: 'what', to: id }; update(v); } })),
        big: { text: '不用了，說完了', off, run: () => api.talk(v.myTalk ?? null, true) },
      });
    } else if (ask.step === 'what') {
      const { to } = ask;
      say(`悄悄對${nameOf(to)}說什麼？`, '不會出現在別人的畫面上。');
      show({
        cols: 2, cls: 'talk',
        buttons: WHISPERS.filter((k) => n > 2 || k !== 'gang').map((k) => ({ id: k, off, text: loud({ k }), run: () => {
          if (k === 'gang') ask = { step: 'whatTo', to };
          else api.whisper(to, { k });
          update(v);
        } })),
        big: { text: '回上一步', run: () => { ask = { step: 'whisper' }; update(v); } },
      });
    } else {
      const { to } = ask;
      say(`找${nameOf(to)}一起擠走誰？`, '不會出現在別人的畫面上。');
      askWho(others().filter((id) => id !== to), (who) => api.whisper(to, { k: 'gang', to: who }), { step: 'what', to });
    }
  }
  function speak(it) {
    if (api.talk({ say: it }, false)) ask = { step: 'whisper' };
  }

  function pickDuel() {
    const { board } = v;
    const pair = board.duel.find((p) => p.a === v.me || p.b === v.me);
    if (!pair) {
      say('貓拳對決', `${board.duel.map((p) => `${nameOf(p.a)}對${nameOf(p.b)}`).join('、')}`);
      showFights(board.duel);
      return;
    }
    const rival = nameOf(pair.a === v.me ? pair.b : pair.a);
    if (v.done) { say(`出拳了，等${rival}`, '對方沒選就算你贏。'); } else {
      const go = itemName(board.doors[forecastDuel(board, v.me, true)]);
      const stay = itemName(board.doors[forecastDuel(board, v.me, false)]);
      say(`和${rival}猜拳！`, go === stay ? `贏了過橋或擋住，都會到「${go}」。` : `贏了過橋會到「${go}」，擋住會到「${stay}」。`);
    }
    const mine = v.myMove;
    show({
      cols: 3, cls: 'duel',
      buttons: [true, false].flatMap((go) => HANDS.map((h, i) => ({ id: `${i}${go}`, text: `${h}\n贏了${go ? '過橋' : '擋住'}`, cls: go ? 'pass' : 'block', on: mine?.h === i && mine?.go === go, off: v.done || !v.canPlay, run: () => api.play({ h: i, go }) }))),
    });
  }

  function drawLetters() {
    const now = ['talk', 'act'].includes(v.board.stage) && v.board.floor >= 2 && v.phase !== 'show'
      ? v.heard.filter((x) => x.turn === (v.board.stage === 'talk' ? v.turn : v.turn - 1)) : [];
    const key = JSON.stringify(now);
    if (letters.dataset.key === key) return;
    letters.dataset.key = key;
    letters.replaceChildren(...now.map((x) => el('li', '', null, `${nameOf(x.from)}悄悄說：${loud(x.w)}`)));
  }

  // ---- 更新 ----

  function update(next) {
    if (!v) preloadMoods(next.players.map((p) => p.cat));
    v = next;
    const { phase, turn, board } = v;
    const at = board.mid ? board.mid.floor : board.floor;
    const ending = phase === 'show' || phase === 'done';
    const curFloor = ending ? Math.max(0, board.last.floor + 1) : Math.min(FLOORS, turn === 0 ? 0 : at + 1);
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < curFloor));
    floorLabel.textContent = phase === 'done' ? '公平性驗證通過' : `樓層 ${curFloor} / ${FLOORS}`;
    root.dataset.phase = phase;
    root.dataset.stage = board.stage;
    root.classList.toggle('spectator', !!board.order && !board.order.includes(v.me));
    panel.hidden = phase === 'done';
    const showEmotes = !!board.order?.includes(v.me) && phase !== 'done';
    emotes.hidden = !showEmotes;
    world.setAttribute('aria-label', board.order ? `從左到右：${(board.mid?.now ?? board.order).map(nameOf).join('、')}` : '老公寓');
    const seen = phase === 'show' ? board.last.floor : at;
    if (phase === 'done') chip.textContent = '所有貓都回家了';
    else if (board.stage !== 'wish') setAct(seen < 2 ? 'fast' : seen >= LAST ? 'last' : 'wits');
    else if (phase !== 'show') setAct('gala');
    drawLetters();

    if (turn === 0) {
      if (scene !== 'empty') { token += 1; draw({}); scene = 'empty'; camera({ all: true }, true); }
      strip.hidden = true;
      say('貓咪正在爬上屋頂', '每台裝置先交換開局亂數，馬上開始。');
      return;
    }
    if (board.doors && !(phase === 'show' && board.stage === 'wish')) opened = v.players.length;
    if (phase === 'show') {
      const key = `${v.round}/${turn}`;
      if (playing !== key) {
        playing = key;
        drawStrip(board.last.start ? board.last.start.order.indexOf(v.me) : -1);
        show({});
        play(turn);
      }
      return;
    }
    if (phase === 'done') {
      closeArena();
      if (scene !== 'done') {
        token += 1;
        scene = 'done';
        draw({ order: board.order, planks: board.planks, doors: v.outcome?.doors });
        followMe(board.order, H);
      }
      sweepAway('.claim, .stamp');
      drawStrip(board.order.indexOf(v.me));
      strip.hidden = true;
      if (v.outcome) { finalWords(board.order); moods(); }
      return;
    }

    // 說話的回合結束後直接進下一段，畫面不必重畫
    const place = `${v.round}/${at}/${board.mid?.side ?? '-'}`;
    if (scene !== `after${turn}` && scene !== place) {
      token += 1;
      setUp({ order: board.mid?.now ?? board.order, planks: board.planks, side: board.mid?.side, says: board.says }, at);
    }
    if (scene !== place) { scene = place; if (!board.mid) followMe(board.order, SY[at]); }
    if (asked !== `${v.round}/${turn}`) {
      asked = `${v.round}/${turn}`;
      choice = v.myMove?.a ?? [];
      ask = { step: v.myTalk?.say ? 'whisper' : 'say' };
    }
    if (board.stage === 'duel') { faceOff(board.duel); arena(board.duel); } else closeArena();
    claims(board.stage === 'duel' ? {} : board.stage === 'talk' ? Object.fromEntries(Object.entries(v.talk).filter(([, x]) => x.body?.say).map(([id, x]) => [id, x.body.say])) : board.says);
    Object.entries(S.cats).forEach(([id, c]) => {
      const ready = v.placed.includes(id);
      if (c.tag.classList.contains('ready') === ready) return;
      c.tag.classList.toggle('ready', ready);
    });
    drawStrip((board.mid?.now ?? board.order).indexOf(v.me));
    const locked = phase === 'seal' || phase === 'reveal';
    if (board.stage !== 'act' || locked || !inGame()) aimAt(null);
    if (locked) {
      if (board.stage === 'duel') pickDuel();
      say(board.stage === 'duel' ? '出拳完畢' : '大家都選好了', v.waiting.length ? `等 ${v.waiting.join('、')} 亮招。` : '準備亮招。');
      panel.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      drawnPanel = '';
      return;
    }
    if (!inGame() && board.stage !== 'duel') {
      say({ wish: '大家正在許願', talk: `第 ${at + 1} 層，大家正在放話`, act: `第 ${at + 1} 層，大家正在出招` }[board.stage], `你正在觀看。已完成 ${v.placed.length} 隻，共 ${v.players.length} 隻。`);
      const says = board.stage === 'talk' ? Object.entries(v.talk).filter(([, x]) => x.body?.say).map(([id, x]) => [id, x.body.say]) : Object.entries(board.says);
      show({ rows: says.map(([id, x]) => ({ name: nameOf(id), text: short(x) })) });
      return;
    }
    ({ wish: pickWish, talk: pickTalk, act: pickActs, duel: pickDuel })[board.stage]();
  }

  const timer = setInterval(() => {
    const on = v && v.turn > 0 && (v.phase === 'pick' || v.phase === 'talk');
    const left = on ? Math.max(0, Math.ceil((v.until - v.now()) / 1000)) : null;
    const text = left === null ? '' : String(left);
    if (clock.textContent !== text) {
      clock.textContent = text;
      if (left > 0 && left <= 3 && !v.done) api.sound('tick');
    }
    clock.classList.toggle('hurry', left !== null && left <= 3);
  }, 200);

  // 有人嗆聲：貓跳一下、冒泡泡。擂台上的貓在擂台裡演。
  function emote(id, k) {
    const c = S.cats[id];
    if (!v || !c) return;
    const [, text, sound] = EMOTES[k];
    api.sound(sound);
    hop(id);
    const boxer = !ring.hidden && fighters[id]?.body;
    if (!boxer && (c.box.querySelector('.say') || c.tag.classList.contains('off'))) return;
    const home0 = boxer || c.box;
    home0.querySelector('.emo')?.remove();
    const b = el('div', 'emo', home0, text);
    setTimeout(() => b.remove(), 1500);
  }

  return {
    update,
    emote,
    destroy() {
      token += 1;
      clearInterval(timer);
      restack.disconnect();
      S.destroy();
      api.home.append(api.result);
      root.classList.remove('cats', 'wits', 'watching', 'spectator');
      for (const k of ['phase', 'stage', 'act']) delete root.dataset[k];
      root.replaceChildren();
    },
  };
}
