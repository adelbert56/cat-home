// 兩種模式共用的場景：鏡頭、貓、橋、門與招牌。座標照試玩樣本：1 棟樓是 1024 x 1536，6 條路線。
import { catImage, propImage } from './art.js';

export const H = 1536;
const LX = [64, 266, 402, 580, 733, 924];
const DX = [[46, 156], [208, 325], [379, 486], [536, 649], [709, 819], [876, 988]];
export const SY = [165, 370, 580, 790, 985, 1090];
// 招牌由大到小試字級，一行放得下就用；都放不下才換行
const SIGN_MAX = 156;
const SIGN_SIZES = ['', 'small', 'mini'];
export const pathY = (f, g) => (f === 4 ? 1035 + (g % 2 ? 55 : 0) : SY[f] + (g % 2 ? 185 : 120));
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// 人數對應的路線：6 人以下取中間幾條，7 人以上接第 2 棟（左右鏡像）。
export function lanes(n) {
  const first = n >= 6 ? 0 : Math.floor((6 - n) / 2);
  const x = (l) => (l < 6 ? LX[l] : 2048 - LX[11 - l]);
  const door = (l) => (l < 6 ? DX[l] : [2048 - DX[11 - l][1], 2048 - DX[11 - l][0]]);
  const last = first + n - 1;
  return {
    x: Array.from({ length: n }, (_, i) => x(first + i)),
    doors: Array.from({ length: n }, (_, i) => ({ box: door(first + i), flip: first + i > 5, src: first + i < 6 ? DX[first + i] : DX[11 - first - i] })),
    left: first === 0 ? 0 : (x(first - 1) + x(first)) / 2,
    right: last === 5 ? 1024 : last === 11 ? 2048 : (x(last) + x(last + 1)) / 2,
  };
}

export function el(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.append(e);
  return e;
}
export function image(src, parent, cls = '') {
  const i = el('img', cls, parent);
  i.alt = '';
  i.src = src;
  return i;
}

// 原圖裡沒開燈的窗戶 [x, y, 寬, 高]，有大事發生時會亮起來、探出貓頭。
const WINDOWS = [[327, 243, 58, 108], [960, 243, 46, 108], [86, 472, 78, 86], [312, 724, 72, 126], [472, 724, 54, 100], [656, 724, 62, 126], [962, 978, 46, 104]];
// 待機的小動作。只動 transform；做完就停，兩次之間完全不重畫。
const IDLE = {
  breathe: [[{ transform: 'none' }, { transform: 'scale(.96, 1.06)' }, { transform: 'none' }], 1300],
  sway: [[{ transform: 'none' }, { transform: 'rotate(-5deg)' }, { transform: 'rotate(4deg)' }, { transform: 'none' }], 1200],
  look: [[{ transform: 'none' }, { transform: 'scaleX(-1)', offset: 0.2 }, { transform: 'scaleX(-1)', offset: 0.75 }, { transform: 'none' }], 1300],
};

/** lift 是自己的貓在畫面高度的幾成；crop 為 true 時，超出畫面的文字整個收起來，不留半截。 */
export function createScene(stage, { view, player, nameOf, itemName, lift = 0.36, crop = false }) {
  const world = el('div', 'world', stage);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let lane = null;
  let cats = {};
  let doorEls = [];
  let look = { x: 512, y: SY[0], all: false, zoom: 1 };
  let frame = null; // 目前看得到的範圍（原圖座標）

  // ---- 鏡頭 ----

  function camera(next = {}, quick = false) {
    look = { ...look, ...next };
    if (!lane) return;
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    if (!sw || !sh) return;
    const wide = lane.right - lane.left;
    const fit = Math.min(sw / wide, sh / H);
    let s;
    if (look.all) s = fit;
    else if (lane.x.length === 6) s = Math.max(fit, Math.min(sw / wide, 0.34)); // 和樣本一樣看整棟，手機太矮才跟著走
    else if (lane.x.length < 6) s = Math.max(fit, Math.min(sw / wide, sh / 820));
    else s = sw / wide >= 0.3 ? fit : Math.max(sh / H, sw / 1024); // 手機放不下兩棟時，左右跟著自己的貓
    s *= calm.matches ? 1 : look.zoom;
    const vw = sw / s;
    const vh = sh / s;
    const left = wide <= vw ? lane.left - (vw - wide) / 2 : clamp(look.x - vw / 2, lane.left, lane.right - vw);
    const top = H <= vh ? -(vh - H) / 2 : clamp(look.y - vh * lift, 0, H - vh);
    world.style.transition = quick || calm.matches ? 'none' : '';
    world.style.transform = `scale(${s}) translate(${-left}px, ${-top}px)`;
    frame = { left, right: left + vw, top, bottom: top + vh };
    if (quick) {
      Object.values(cats).forEach(placeTag);
      world.querySelectorAll('.sign[data-door-sign]').forEach(placeDoorSign);
    }
    cropText();
  }
  function cropText() {
    if (!crop || !frame) return;
    const hide = (e, x, y, w, h) => e.classList.toggle('off', x < frame.left - 1 || x + w > frame.right + 1 || y < frame.top - 1 || y + h > frame.bottom + 1);
    for (const c of Object.values(cats)) {
      for (const e of c.box.querySelectorAll('.tag, .claim, .stamp')) {
        const mid = e === c.tag ? 0 : e.offsetWidth / 2; // 名牌以左緣定位，其他以中心定位
        hide(e, c.x + parseFloat(e.style.left) - mid, c.y + parseFloat(e.style.top), e.offsetWidth, e.offsetHeight);
      }
    }
    for (const e of world.querySelectorAll('.sign')) hide(e, parseFloat(e.style.left) - e.offsetWidth / 2, parseFloat(e.style.top) - e.offsetHeight / 2, e.offsetWidth, e.offsetHeight);
  }
  const watch = new ResizeObserver(() => camera({}, true));
  watch.observe(stage);
  // 觀戰者沒有自己的貓，看全體
  const followMe = (order, y) => {
    const l = order.indexOf(view().me);
    camera(l === -1 ? { all: true, y } : { all: false, x: lane.x[l], y });
  };

  // ---- 畫面元件 ----

  function put(id, x, y, seconds) {
    const c = cats[id];
    c.box.style.setProperty('--d', `${calm.matches ? 0 : seconds}s`);
    c.box.style.transform = `translate(${x}px, ${y}px)`;
    c.x = x;
    c.y = y;
    placeTag(c);
  }
  // 名牌靠邊時往內推，最上面一排往下推，才不會被切掉。
  function placeTag(c) {
    const w = c.tag.offsetWidth;
    const h = c.tag.offsetHeight;
    const gap = c.pose === 'cheer' ? 90 : 104;
    const left = clamp(c.x - w / 2, lane.left + 6, lane.right - w - 6) - c.x;
    const top = Math.max(8 - c.y, -gap - h);
    c.tag.style.left = `${left}px`;
    c.tag.style.top = `${top}px`;
  }
  function pose(id, name) {
    const c = cats[id];
    if (c.pose === name) return;
    c.pose = name;
    c.img.src = catImage(player(id).cat, name);
  }
  // 一次性的動作；裝置要求減少動態、或分頁在背景時就不演
  function moveOnce(id, frames, ms) {
    if (calm.matches || document.hidden || !cats[id]) return;
    cats[id].body.animate(frames, { duration: ms, easing: 'ease-in-out' });
  }
  const bounce = (id) => moveOnce(id, [{ transform: 'none' }, { transform: 'translateY(16px) scale(1.2, .78)' }, { transform: 'translateY(-16px) scale(.9, 1.12)' }, { transform: 'none' }], 420);
  const hop = (id) => moveOnce(id, [{ transform: 'none' }, { transform: 'scale(1.14, .82)' }, { transform: 'translateY(-46px) scale(.93, 1.1)' }, { transform: 'none' }], 520);
  const idle = setInterval(() => {
    if (calm.matches || document.hidden) return;
    const now = performance.now();
    for (const [id, c] of Object.entries(cats)) {
      if (now < c.rest) continue;
      const first = c.rest === 0;
      c.rest = now + 1600 + Math.random() * 3200;
      if (first || c.box.matches('.go, .hop') || c.body.getAnimations().length) continue;
      const kind = c.pose === 'sleep' ? 'breathe' : ['breathe', 'breathe', 'sway', 'look'][Math.floor(Math.random() * 4)];
      moveOnce(id, ...IDLE[kind]);
    }
  }, 250);

  // 離 (x, y) 最近的窗戶亮燈，有貓探頭看熱鬧。
  function gossip(x, y, many = 2) {
    if (calm.matches || document.hidden || !lane) return;
    const all = WINDOWS.flatMap(([wx, wy, w, h]) => [[wx, wy, w, h], [2048 - wx - w, wy, w, h]]).filter(([wx, , w]) => wx > lane.left && wx + w < lane.right);
    const crowd = view().players.map((p) => p.cat); // 只用這場已經下載過的貓
    all.sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y)).slice(0, many).forEach(([wx, wy, w, h], i) => {
      const box = el('div', 'peek', world);
      Object.assign(box.style, { left: `${wx}px`, top: `${wy}px`, width: `${w}px`, height: `${h}px` });
      const who = image(catImage(crowd[(i + Math.round(wx)) % crowd.length], 'cheer'), box);
      box.animate([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 2200, fill: 'both' }).finished.then(() => box.remove(), () => {});
      who.animate([{ transform: 'translate(-50%, 90%)' }, { transform: 'translate(-50%, 25%)', offset: 0.35 }, { transform: 'translate(-50%, 25%)', offset: 0.75 }, { transform: 'translate(-50%, 90%)' }], { duration: 2200, fill: 'both', easing: 'ease-in-out' });
    });
  }

  const face = (id, f) => cats[id].box.style.setProperty('--f', f);

  function plank(f, g, fresh) {
    const p = el('div', `plank${fresh ? ' new' : ''}`, world);
    p.dataset.k = `${f}-${g}`;
    p.style.left = `${lane.x[g] - 14}px`;
    p.style.width = `${lane.x[g + 1] - lane.x[g] + 28}px`;
    p.style.top = `${pathY(f, g)}px`;
    return p;
  }
  function sign(i, prize, y) {
    const s = el('div', '', world, itemName(prize));
    const fits = SIGN_SIZES.some((size) => {
      s.className = `sign item${prize} ${size}`;
      return s.offsetWidth <= SIGN_MAX;
    });
    if (!fits) s.className = `sign item${prize} small wrap`;
    const x = (lane.doors[i].box[0] + lane.doors[i].box[1]) / 2;
    const half = s.offsetWidth / 2 + 4;
    s.style.left = `${clamp(x, lane.left + half, lane.right - half)}px`;
    s.style.top = `${y}px`;
    return s;
  }
  function lamp({ door, prize }) {
    const x = (lane.doors[door].box[0] + lane.doors[door].box[1]) / 2;
    const i = image(propImage('lantern'), world, 'lamp');
    i.style.left = `${x}px`;
    sign(door, prize, 1390).classList.add('lit');
  }

  /** 直接畫出某個局面，不經過動畫。 */
  function draw({ order, planks, lampAt = null, y = SY[0], doors = null, signs = null }) {
    lane = lanes(view().players.length);
    world.replaceChildren();
    world.dataset.edges = `${lane.left} ${lane.right}`; // 給版面測試用
    const bldWrap = el('div', 'bld-wrap', world);
    bldWrap.style.clipPath = `inset(0 ${2048 - lane.right}px 0 ${lane.left}px)`;
    el('div', 'bld', bldWrap);
    if (view().players.length > 6) el('div', 'bld two', bldWrap);
    const streetLeft = el('div', 'street-side street-left', world);
    streetLeft.style.left = `${lane.left - 1024}px`;
    const streetRight = el('div', 'street-side street-right', world);
    streetRight.style.left = `${lane.right}px`;
    doorEls = lane.doors.map(({ box, flip, src }) => {
      const d = el('div', `door${flip ? ' flip' : ''}`, world);
      d.style.left = `${box[0]}px`;
      d.style.width = `${box[1] - box[0]}px`;
      el('div', 'leaf', d).style.backgroundPosition = `-${src[0]}px -1222px`;
      return d;
    });
    planks?.forEach((list, f) => list.forEach(({ g, fresh }) => plank(f, g, fresh)));
    cats = {};
    order?.forEach((id, l) => {
      const box = el('div', `cat${id === view().me ? ' me' : ''}`, world);
      const body = el('div', 'b', box);
      const img = image(catImage(player(id).cat, 'climb'), body);
      const name = nameOf(id);
      const tag = el('div', `tag${[...name].length > 3 ? ' long' : ''}${/^[\x20-\x7e]+$/.test(name) ? ' latin' : ''}`, box, name);
      cats[id] = { box, body, img, tag, pose: 'climb', rest: 0 };
      put(id, lane.x[l], y, 0);
    });
    if (lampAt && !doors) lamp(lampAt);
    if (signs && !doors) signs.forEach((prize, i) => sign(i, prize, 1390).classList.add('lit'));
    if (doors) {
      home(order, 0);
      doors.forEach((_, i) => openDoor(i, doors));
    }
  }
  function home(order, seconds) {
    order.forEach((id, l) => {
      pose(id, 'cheer');
      put(id, (lane.doors[l].box[0] + lane.doors[l].box[1]) / 2, 1390, seconds);
    });
  }
  function placeDoorSign(s) {
    const tagTops = Object.values(cats).map((c) => c.y + parseFloat(c.tag.style.top || '0') - 6);
    const maxBottom = Math.min(1204, ...tagTops);
    s.style.top = `${Math.min(1188, maxBottom - s.offsetHeight / 2)}px`;
  }
  function openDoor(i, doors) {
    doorEls[i].classList.add('open');
    const s = sign(i, doors[i], 1188);
    s.dataset.doorSign = '1';
    placeDoorSign(s); // 底邊對齊且動態避開 8 字三行名牌，也不壓到最下層的橋
  }

  return {
    world, camera, followMe, put, placeTag, pose, face, plank, sign, lamp, draw, home, openDoor, bounce, hop, gossip, cropText, calm,
    get lane() { return lane; },
    get cats() { return cats; },
    destroy() { watch.disconnect(); clearInterval(idle); },
  };
}
