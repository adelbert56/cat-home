// 貓咪回家快速模式的畫面。鏡頭與元件在 scene.js。
import { FLOORS, LAMP_FLOOR, MOVES, can, resolve, timeline } from './rules.js';
import { propImage } from './art.js';
import { feeling } from '../mood.js';
import { H, SY, clamp, createScene, el, image, pathY } from './scene.js';

const LABEL = {
  'plank-1': ['往左搭橋', 'plank'], saw0: ['拆身邊的橋', 'saw'], plank1: ['往右搭橋', 'plank'],
  'fish-1': ['魚乾\n換左邊第 2 隻', 'fish'], sleep0: ['裝睡不動', 'mask'], fish1: ['魚乾\n換右邊第 2 隻', 'fish'],
};
export function mount(root, api) {
  root.classList.add('cats');
  const frame = el('section', 'stage-frame a-stage-frame', root);
  const hud = el('div', 'a-game-hud-top', frame);
  const chip = el('strong', 'chip a-act-tag', hud, '快速模式');
  const floorBox = el('div', 'a-floor-dots', hud);
  const floorLabel = el('span', 'a-floor-label', floorBox, `樓層 0 / ${FLOORS}`);
  const dots = el('div', 'dots', floorBox);
  for (let i = 0; i < FLOORS; i += 1) el('i', '', dots);
  const stage = el('div', 'stage', frame);
  stage.setAttribute('role', 'img');
  const side = el('div', 'side a-deck', root);
  const card = el('div', 'a-card-t2 a-deck-grow a-turn-card', side);
  const head = el('div', 'head', card);
  const msgBox = el('div', 'msg', head);
  msgBox.setAttribute('role', 'status');
  const title = el('strong', '', msgBox);
  const note = el('span', '', msgBox);
  const clock = el('div', 'clock', head);
  clock.setAttribute('aria-hidden', 'true');
  const panel = el('div', 'panel', card);
  const acts = el('div', 'acts', panel);
  const big = el('button', 'big', panel);
  big.type = 'button';
  const moves = el('ul', 'moves', panel);
  side.append(api.result);

  let v = null;
  let scene = ''; // 畫面目前停在哪個局面
  let playing = '';
  let token = 0;
  let choice = null;
  let choiceTurn = -1;

  const say = (t, s = '') => {
    if (title.textContent !== t) title.textContent = t;
    if (note.textContent !== s) note.textContent = s;
  };
  const player = (id) => v.players.find((p) => p.id === id);
  const nameOf = (id) => (id === v.me ? '你' : player(id).name);
  const itemName = (i) => v.items[i].name;
  const S = createScene(stage, { view: () => v, player, nameOf, itemName });
  const { world, camera, followMe, put, placeTag, pose, face, plank, lamp, draw, home, openDoor, bounce } = S;

  // ---- 動畫 ----

  async function play(turn) {
    const mine = token += 1;
    const { board, at } = v;
    const { last } = board;
    const n = board.players.length;
    const { steps } = timeline(last, n);
    const before = last ? { order: last.before, planks: last.planksBefore, lampAt: last.lamp ? null : board.lamp, y: SY[last.floor] }
      : { order: board.order, planks: board.planks, y: -170 };
    if (scene !== `after${turn - 1}` || !last) draw(before);
    scene = 'moving';
    camera({}, true);
    for (const step of steps) {
      const wait = at + step.t * 1000 - v.now();
      if (wait > 0) await new Promise((ok) => { setTimeout(ok, wait); });
      if (mine !== token) return;
      // 中途進來的人：已經過去的片段直接跳到結果
      const late = v.now() > at + (step.t + step.seconds) * 1000 && step.seconds > 0;
      act(step, last, board, late ? 0 : 1, mine);
    }
    const rest = at + timeline(last, n).seconds * 1000 - v.now();
    if (rest > 0) await new Promise((ok) => { setTimeout(ok, rest); });
    if (mine === token) scene = `after${turn}`;
  }

  function act(step, last, board, k, mine) {
    if (step.kind === 'start') {
      say('大家都爬上屋頂了', `門後面藏著${v.items.filter((x) => x.count).length > 3 ? '不同的項目' : ` ${v.items.filter((x) => x.count).map((x) => x.name).join('、')}`}，走到哪扇就是哪個。`);
      followMe(board.order, SY[0]);
      requestAnimationFrame(() => { if (mine === token) board.order.forEach((id, l) => put(id, S.lane.x[l], SY[0], k)); });
      return;
    }
    const { r, floor, acts: did } = last;
    const awake = (id) => did[id]?.k !== 'sleep';
    if (step.kind === 'say') {
      const skipped = v.missing.map(nameOf);
      const any = Object.values(did).some(Boolean);
      say(any ? '一起亮招' : '這層沒有人出招', skipped.length ? `${skipped.join('、')} 沒有亮招，算沒出招。` : '');
      followMe(last.before, SY[floor]);
      if (any && k) sweep(step.seconds, mine, SY[floor]);
      last.before.forEach((id, l) => {
        const a = did[id];
        if (!a) return;
        if (a.k === 'sleep') pose(id, 'sleep');
        if (!k) return;
        const b = el('div', `say${S.lane.x[l] + 160 > S.lane.right ? ' flip' : ''}`, S.cats[id].box);
        image(propImage(LABEL[a.k + a.d][1]), b);
        if (a.d) el('b', '', b, a.d < 0 ? '←' : '→');
        setTimeout(() => b.remove(), step.seconds * 1000);
      });
      r.built.forEach((g) => plank(floor, g, true));
    } else if (step.kind === 'cut') {
      say('有橋不能走了');
      r.all.filter((g) => !r.live.includes(g)).forEach((g) => {
        const p = world.querySelector(`[data-k="${floor}-${g}"]`);
        p?.classList.add('cut');
      });
    } else if (step.kind === 'go') {
      say('遇到橋就轉彎');
      const order = step.side === 0 ? last.before : r.steps[0].order;
      order.forEach((id, l) => {
        if (!awake(id)) return;
        S.cats[id].box.classList.add('go');
        put(id, S.lane.x[l], pathY(floor, step.side) - 75, 0.5 * k);
      });
    } else if (step.kind === 'cross') {
      const order = step.side === 0 ? last.before : r.steps[0].order;
      r.steps[step.side].gaps.forEach((g) => [[order[g], 1, g + 1], [order[g + 1], -1, g]].forEach(([id, f, to]) => {
        pose(id, 'walk');
        face(id, f);
        put(id, S.lane.x[to], pathY(floor, step.side) - 75, 0.9 * k);
      }));
      followMe(r.steps[step.side].order, SY[floor]);
    } else if (step.kind === 'turned') {
      r.steps[step.side].gaps.forEach((g) => [g, g + 1].forEach((l) => {
        pose(r.steps[step.side].order[l], 'climb');
        face(r.steps[step.side].order[l], 1);
      }));
    } else if (step.kind === 'down') {
      r.steps[1].order.forEach((id, l) => {
        S.cats[id].box.classList.add('go');
        put(id, S.lane.x[l], SY[floor + 1], 0.6 * k);
      });
      followMe(r.steps[1].order, SY[floor + 1]);
    } else if (step.kind === 'land') {
      Object.keys(S.cats).forEach((id) => {
        pose(id, 'climb');
        face(id, 1);
        S.cats[id].box.classList.remove('go', 'hop');
        placeTag(S.cats[id]);
        bounce(id);
      });
    } else if (step.kind === 'nofish') {
      say(`${nameOf(r.fish[step.i].c)}的魚乾沒人理`);
    } else if (step.kind === 'fish') {
      const f = r.fish[step.i];
      say(`${nameOf(f.c)}用魚乾和${nameOf(f.other)}換位置`);
      [f.c, f.other].forEach((id) => {
        const x = S.lane.x[f.order.indexOf(id)];
        pose(id, 'walk');
        face(id, x > S.cats[id].x ? 1 : -1);
        if (k) S.cats[id].box.classList.add('hop');
        put(id, x, SY[floor + 1], 0.8 * k);
      });
      followMe(f.order, SY[floor + 1]);
    } else if (step.kind === 'lamp') {
      const { door } = last.lamp;
      camera({ all: false, x: S.lane.x[door], y: H });
      lamp(last.lamp);
      say(`有一扇門亮了，是「${itemName(last.lamp.prize)}」`, '還剩 2 層，要搶還是要躲？');
      setTimeout(() => { if (mine === token) followMe(board.order, SY[floor + 1]); }, 1900 * k);
    } else if (step.kind === 'home') {
      world.querySelectorAll('.lamp, .lit').forEach((x) => x.remove());
      say('到家了，準備開門');
      home(board.order, 0.7 * k);
      followMe(board.order, H);
    } else if (step.kind === 'door') {
      camera({ all: false, x: S.lane.x[step.i], y: H });
      openDoor(step.i, v.outcome.doors);
      pose(board.order[step.i], feeling(v.items, v.outcome.doors[step.i]).mood);
    } else if (step.kind === 'end') finalWords(board.order);
  }

  // 手機看不到兩棟樓時，亮招時左右各停一下再回到自己的貓。
  function sweep(seconds, mine, y) {
    if (S.lane.x.length <= 6) return;
    const go = (part, l) => setTimeout(() => { if (mine === token) camera({ all: false, x: S.lane.x[l], y }); }, seconds * 1000 * part);
    go(0, 2);
    go(0.42, Math.min(9, S.lane.x.length - 1));
    setTimeout(() => { if (mine === token) followMe(v.board.last.before, y); }, seconds * 1000 * 0.84);
  }

  function finalWords(order) {
    const { prizes } = v.outcome;
    const mine = prizes[v.me];
    if (mine !== undefined) say(`你抽到「${itemName(mine)}」`, '所有貓都到家了。');
    else say('所有貓都到家了', v.outcome.forfeits.includes(v.me) ? '你沒有公開亂數，這局視同棄權。' : '');
    followMe(order, H);
  }

  // ---- 操作 ----

  function menu() {
    const { board } = v;
    const n = board.players.length;
    const sits = board.order.includes(v.me);
    const open = sits && v.canPlay && !v.done;
    acts.replaceChildren(...MOVES.map(([k, d]) => {
      const [label, prop] = LABEL[k + d];
      const b = el('button', '');
      b.type = 'button';
      image(propImage(prop), b);
      el('span', '', b, k === 'fish' && n === 2 ? '魚乾\n兩人局不能用' : label);
      const on = choice?.k === k && choice?.d === d;
      b.disabled = !open || !can(board, v.me, k, d);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.dataset.move = k + d;
      b.addEventListener('click', () => {
        choice = on ? null : { k, d };
        menu();
        acts.querySelector(`[data-move="${k + d}"]`).focus({ preventScroll: true });
      });
      return b;
    }));
    big.disabled = !open;
    big.textContent = v.done ? '出好了，等其他人' : choice ? '就這招' : '這層不出招';
    let a = world.querySelector('.aim');
    if (!sits) { a?.remove(); return; }
    a ??= el('div', 'aim', world);
    const to = resolve(board.base[board.floor], board.order, { [v.me]: choice }).order.indexOf(v.me);
    a.style.transform = `translate(${S.lane.x[to]}px, ${SY[board.floor + 1]}px) translate(-50%, -50%)`;
  }
  big.addEventListener('click', () => { if (api.play(choice)) big.blur(); });

  function moveList(show) {
    moves.replaceChildren();
    if (!show || !v.board.last) return;
    v.board.last.before.forEach((id) => {
      const a = v.board.last.acts[id];
      const li = el('li', id === v.me ? 'me' : '', moves);
      if (a) image(propImage(LABEL[a.k + a.d][1]), li);
      const text = a ? `${{ plank: '搭橋', saw: '拆橋', sleep: '裝睡', fish: '魚乾' }[a.k]}${a.d ? (a.d < 0 ? '←' : '→') : ''}` : '沒出招';
      el('span', '', li, nameOf(id));
      el('b', '', li, text);
    });
  }

  function update(next) {
    const old = v;
    v = next;
    const { phase, turn, board } = v;
    const floorNo = clamp(phase === 'show' || phase === 'done' ? turn - 1 : turn, 0, FLOORS);
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < floorNo));
    chip.textContent = phase === 'done' ? '所有貓都回家了' : '快速模式';
    floorLabel.textContent = phase === 'done' ? '公平性驗證通過' : `樓層 ${floorNo} / ${FLOORS}`;
    root.dataset.phase = phase;
    const picking = phase === 'pick' && turn > 0;
    const locked = (phase === 'seal' || phase === 'reveal') && turn > 0;
    panel.hidden = phase === 'done';
    acts.hidden = !(picking || locked);
    big.hidden = acts.hidden;
    moves.hidden = !acts.hidden;
    stage.setAttribute('aria-label', board.order ? `從左到右：${board.order.map(nameOf).join('、')}` : '老公寓');

    if (turn === 0) {
      if (scene !== 'empty') { token += 1; draw({}); scene = 'empty'; camera({ all: true }, true); }
      say('貓咪正在爬上屋頂', '每台裝置先交換開局亂數，馬上開始。');
      return;
    }
    if (phase === 'show') {
      const key = `${v.round}/${turn}`;
      if (playing !== key) { playing = key; moveList(true); play(turn); }
      return;
    }
    if (scene !== `after${turn}${phase === 'done' ? 'done' : ''}`) {
      if (phase === 'done') {
        if (scene !== `after${turn}`) {
          token += 1;
          draw({ order: board.order, planks: board.planks, doors: v.outcome?.doors });
          followMe(board.order, H);
        }
        if (v.outcome) {
          finalWords(board.order);
          const { prizes, forfeits } = v.outcome;
          board.order.forEach((id) => pose(id, feeling(v.items, prizes[id], -1, { forfeit: forfeits.includes(id) }).mood));
        }
        scene = `after${turn}done`;
        return;
      }
      token += 1;
      draw({ order: board.order, planks: board.planks, lampAt: board.lamp, y: SY[board.floor] });
      scene = `after${turn}`;
      followMe(board.order, SY[board.floor]);
    }
    if (phase === 'done') return;
    if (choiceTurn !== `${v.round}/${turn}`) { choiceTurn = `${v.round}/${turn}`; choice = v.myMove; followMe(board.order, SY[board.floor]); }
    if (locked) world.querySelector('.aim')?.remove();
    Object.entries(S.cats).forEach(([id, c]) => c.tag.classList.toggle('ready', picking && v.placed.includes(id)));
    // 每秒都會更新一次，內容沒變就不重建按鈕，免得打斷點擊與焦點。
    const same = old && old.phase === phase && old.turn === turn && old.done === v.done && old.canPlay === v.canPlay && acts.children.length;
    if (!same) menu();
    if (locked) { say('大家都選好了', v.waiting.length ? `等 ${v.waiting.join('、')} 亮招。` : '準備亮招。'); return; }
    const count = `已出招 ${v.placed.length} 隻，共 ${v.players.length} 隻。`;
    const lead = `第 ${turn} 層，${board.floor > LAMP_FLOOR ? '搶門或避開它' : '偷偷出一招'}`;
    if (!board.order.includes(v.me)) say(lead, `你正在觀看。${count}`);
    else if (v.done) say('出好了，等其他人', count);
    else say(lead, `虛線圈是沒人搗亂時你會到的位置。${count}`);
  }

  const timer = setInterval(() => {
    const left = v?.phase === 'pick' && v.turn > 0 ? Math.max(0, Math.ceil((v.until - v.now()) / 1000)) : null;
    const text = left === null ? '' : String(left);
    if (clock.textContent !== text) clock.textContent = text;
    clock.classList.toggle('hurry', left !== null && left <= 5);
  }, 200);

  return {
    update,
    destroy() {
      token += 1;
      clearInterval(timer);
      S.destroy();
      api.home.append(api.result);
      root.classList.remove('cats');
      delete root.dataset.phase;
      root.replaceChildren();
    },
  };
}
