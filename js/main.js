// 畫面外框：首頁、等候室、遊戲外框。所有外來文字都用 textContent 放進畫面。
import { Room } from './room.js';
import { supabaseNet, localNet } from './net.js';
import { SUPABASE_URL, SUPABASE_KEY, TOPIC_PREFIX } from './config.js';
import { GAMES, DEFAULT_GAME } from './games/index.js';
import { CODE_CHARS, MIN_PLAYERS, MAX_PLAYERS, cleanName, cleanCode, isCode } from './check.js';
import { MAX_ITEMS, MIN_ITEMS } from './items.js';
import { randomHex } from './hash.js';
import { feeling, wishLine } from './games/mood.js';
import { MAX_RIVALS, Table } from './solo/table.js';
import { characterOf } from './solo/npc.js';
import { makeCipher } from './whisper.js';
import { onSound, play as sound, setMusic, setScene, setSfx, soundPrefs, soundState } from './sound.js';
import { secureInt } from './fair.js';
import { CATS, catImage, preload, preloadMoods } from './games/cats/art.js';
import qrcode from './vendor/qrcode-2.0.4.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const LOCAL = params.get('net') === 'local';
const TEMPLATES = [['分工', ['洗碗', '倒垃圾', '休息']], ['分組', ['A 組', 'B 組']], ['抽獎', ['頭獎', '二獎', '再接再厲']]];
const EXAMPLES = ['洗碗', '倒垃圾', '擦桌子', '拖地', '買飲料', '休息'];
const LAST_ITEMS = 'ladderdraw:items';
const KEEP = 6 * 3600 * 1000;
// 正式版用 localStorage，手機瀏覽器關掉分頁再開也回得來；同機測試版每個分頁要是不同的人。
const disk = LOCAL ? sessionStorage : localStorage;

let room = null;
let table = null; // 單機版的牌桌，線上時是 null
let entering = 0; // 準備進房途中又改去別的地方，就放棄前一次
let view = null; // 目前掛著的遊戲畫面
let connectTimer = 0;
let unlockTab = null;
let invited = '';
let step = 1; // 房主設定項目走到第幾步
let fresh = true; // 這次進來後還沒以房主身分看過設定
let nagged = false; // 按過「下一步」但還有缺，才把所有缺的標出來
let touched = new Set(); // 離開過的名稱欄位
let arrived = new Map(); // 第一次看到每個人的時間
let greeted = new Set(); // 已經跳出來過的貓
let reached = 1; // 走過最遠的一步，走過且沒問題才打勾

// ---- 存檔 ----

const key = (code) => `ladderdraw:room:${code}`;
function readSave(code) {
  try {
    const d = JSON.parse(disk.getItem(key(code)));
    return d && Date.now() - d.t < KEEP ? d : null;
  } catch { return null; }
}
const storeFor = (code, id) => ({
  load: () => readSave(code)?.data ?? null,
  save: (data) => { try { disk.setItem(key(code), JSON.stringify({ t: Date.now(), id, data })); } catch { /* 無痕模式存不了也能玩 */ } },
  clear: () => { try { disk.removeItem(key(code)); } catch { /* 同上 */ } },
});
const pref = (value) => {
  try { return value === undefined ? disk.getItem('ladderdraw:name') ?? '' : disk.setItem('ladderdraw:name', value); } catch { return ''; }
};

// 同一個人在兩個分頁開同一間房會互相打架，所以只讓一個分頁進去。
function lockTab(code) {
  if (LOCAL || !navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks.request(key(code), { signal: AbortSignal.timeout(2000) }, () => {
      resolve(true);
      return new Promise((release) => { unlockTab = release; });
    }).catch(() => resolve(false));
  });
}

// ---- 進出房間 ----

async function enter(code, name, mode, note) {
  quit();
  showWait(note);
  if (!(await lockTab(code))) { showWait('這個房間已經在另一個分頁開著，請回到那個分頁。', true); return; }
  const saved = readSave(code);
  const id = saved?.id ?? randomHex(8);
  const mark = entering += 1;
  const cipher = await makeCipher(saved?.data?.box).catch(() => null); // 做不出金鑰就只是不能說悄悄話
  if (mark !== entering) return;
  const topic = `${TOPIC_PREFIX}${code}`;
  const net = LOCAL ? localNet({ topic, id })
    : supabaseNet({ createClient: window.supabase.createClient, url: SUPABASE_URL, key: SUPABASE_KEY, topic, id });
  room = new Room({
    code, me: { id, name }, mode, net, games: GAMES, gameId: DEFAULT_GAME, store: storeFor(code, id), cipher, onChange: render, onNotice: notice, onEmote: (id, k) => view?.ui.emote?.(id, k),
  });
  step = 1;
  reached = 1;
  forget();
  room.start();
  connectTimer = setTimeout(() => {
    if (room && !room.everUp) showWait('連不上連線服務。請檢查網路後再試一次。', true);
  }, 12000);
  render();
}

// 單機版：不連線。整桌存成一份，重新整理回到原局；從首頁按進來一律開新的一場。
const SOLO = 'SOLO';
async function enterSolo(name, fresh) {
  quit();
  showWait('正在請電腦貓就位');
  const mark = entering;
  if (!(await lockTab(SOLO))) { showWait('你已經在另一個分頁跟電腦對戰，請回到那個分頁。', true); return; }
  if (mark !== entering) return;
  const store = storeFor(SOLO, 'solo');
  if (fresh) store.clear();
  table = new Table({ name, code: newCode(), games: GAMES, gameId: DEFAULT_GAME, store, onChange: render, onNotice: () => {}, onEmote: (id, k) => view?.ui.emote?.(id, k) });
  room = table.room;
  step = 1;
  reached = 1;
  forget();
  table.start();
  // 之後斷網也要能換貓、換對手、玩完，所以先把圖備齊
  const all = CATS.map((_, i) => i);
  preload(all);
  preloadMoods(all);
}

function quit() {
  entering += 1;
  table?.close();
  table = null;
  clearTimeout(connectTimer);
  room?.close();
  room = null;
  unlockTab?.();
  unlockTab = null;
  unmount();
}

// 換一間房，畫面上的小記憶全部歸零
function forget() {
  fresh = true;
  nagged = false;
  touched = new Set();
  greeted = new Set();
  arrived = new Map();
}

function setUrl(code, solo = false) {
  const u = new URL(location.href);
  if (solo) u.searchParams.set('solo', '1'); else u.searchParams.delete('solo');
  if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
  u.hash = '';
  history.replaceState(null, '', u);
}

const newCode = () => Array.from({ length: 4 }, () => CODE_CHARS[secureInt(CODE_CHARS.length)]).join('');
function create(name) {
  let code = newCode();
  while (readSave(code)) code = newCode();
  enter(code, name, 'create', '正在開房間');
}

function notice(what, newer) {
  const { code } = room;
  const name = room.me.name;
  if (what === 'code-used') setTimeout(() => create(name));
  else if (what === 'version') {
    quit();
    showWait(newer ? '遊戲有新版本，請重新整理。' : '遊戲有新版本，但房間裡的人還在用舊的頁面。請大家都重新整理，再開一個新房間。', true);
    $('wait-retry').textContent = '重新整理';
  } else if (what === 'no-room') {
    storeFor(code).clear();
    quit();
    setUrl(null);
    showHome('', `找不到房間 ${code}。請確認房號，或請房主重新開房間。`, 'code');
  } else if (what === 'name') showHome(code, '這個暱稱已經有人用了，換一個試試。', 'name');
  else if (what === 'full') { toast(`房間已滿（最多 ${MAX_PLAYERS} 人），你可以在旁邊觀看。`); render(); }
  else if (what === 'started') { toast('這一局已經開始，先觀看，下一局再加入。'); render(); }
  else if (what === 'now-host') toast('原本的房主斷線了，現在由你當房主。');
}

// ---- 畫面 ----

function show(id) {
  for (const s of ['home', 'wait', 'lobby', 'game']) $(s).hidden = s !== id;
  if (id !== 'lobby') for (const box of document.querySelectorAll('dialog[open]')) box.close();
  document.body.classList.toggle('playing', id === 'game');
  if (id !== 'game') setScene('calm');
  $('sound-hint').hidden = soundState() !== 'locked' || id === 'home';
  const sub = { home: '剪紙爬梯抽籤', wait: '剪紙爬梯抽籤', lobby: '等候室', game: '遊戲中' }[id];
  if (sub && $('brand-sub')) $('brand-sub').textContent = sub;
}

function showWait(text, stuck = false) {
  show('wait');
  $('wait-text').textContent = text;
  $('wait-retry').hidden = !stuck;
  $('banner').hidden = true;
  $('leave').hidden = true;
}

function showHome(code, error = '', field = 'name') {
  invited = code;
  show('home');
  $('top-code').hidden = true;
  $('banner').hidden = true;
  $('leave').hidden = true;
  $('name').value ||= pref();
  $('invited').hidden = !code;
  $('invited').textContent = `要加入的房間：${code}`;
  $('invited-actions').hidden = !code;
  $('home-actions').hidden = !!code;
  formError(error, error ? field : '');
}

function formError(text, field) {
  $('error').textContent = text;
  for (const f of ['name', 'code']) $(f).toggleAttribute('aria-invalid', false);
  if (field) { $(field).setAttribute('aria-invalid', 'true'); $(field).focus(); }
}

let toastTimer = 0;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}

const FAULTS = {
  'seal-changed': '房主在大家公開亂數後換了名單。',
  'reveal-hidden': '有人已經公開亂數，結果卻沒有算進去。',
  'my-commit': '你送出的內容被換掉了。',
  'bad-reveal': '有人公開的內容和先前的承諾不同。',
  'bad-key': '有人換掉了開局時承諾的亂數。',
  'my-talk': '你說過的話被換掉了。',
  'bad-wish': '有人公開的願望和先前的承諾不同。',
  'setup-changed': '開始之後，名單或抽籤項目被改過。',
  digest: '房主公布的結果和這台裝置算的不同。',
};

function render() {
  if (!room) return;
  const { s } = room;
  if (!s) return;
  // 暱稱重複時停在首頁表單，等使用者換名字。
  if (!$('home').hidden && room.mode === 'watch' && s.phase === 'lobby') return;
  // 有舊存檔時要先連上，才知道房間還在不在。
  if (!room.everUp) return;
  setUrl(table ? null : room.code, !!table);
  $('top-code').hidden = !!table || s.phase === 'lobby'; // 等候室自己有大大的房號
  $('top-code').querySelector('strong').textContent = room.code;
  $('leave').hidden = false;
  const bad = room.fault !== null;
  $('banner').hidden = room.up && !bad;
  $('banner').classList.toggle('bad', bad);
  $('banner').textContent = bad
    ? `驗算失敗，這一局不能算數。${FAULTS[room.fault] ?? '收到的紀錄不完整或被改過。'}`
    : '連線中斷，正在重新連線。你的進度還在。';
  if (s.phase === 'lobby') renderLobby(s);
  else renderGame(s);
}

function renderLobby(s) {
  unmount();
  show('lobby');
  const host = room.isHost();
  const n = s.players.length;
  if ($('big-code').textContent !== room.code || !$('templates').children.length) { drawQr(); drawTemplates(); }
  $('big-code').textContent = room.code;
  $('count').textContent = `${n} 人`;
  preload(s.players.map((p) => p.cat));
  renderPeople(s);
  renderWardrobe(s);
  renderSetup(s, host, n);
  $('sit').hidden = room.isPlayer() || room.mode === 'join';
  $('sit').disabled = n >= MAX_PLAYERS;
  const hostName = s.players.find((p) => p.id === s.host)?.name ?? '';
  $('invite').hidden = !!table;
  $('crowd-word').textContent = table ? '這一場的貓' : '已經到的貓';
  $('lobby-note').textContent = host ? '' : `等房主「${hostName}」按開始`;
  // 房主先邀請再設定；來賓已經在房間裡，邀請放最後
  const deck = $('lobby-deck');
  if (host && deck.firstElementChild !== $('invite')) deck.prepend($('invite'));
  else if (!host && deck.lastElementChild !== $('invite')) deck.append($('invite'));
}

const JOINING = 3000;
function lateness(p, now) {
  const gone = p.id !== room.me.id && !room.online.has(p.id);
  const joining = gone && now - arrived.get(p.id) < JOINING;
  return { away: gone && !joining, joining };
}

// 窗台上的貓：2 人排 2 格、3-6 人排 6 格、7-12 人排 12 格，空位顯示暗窗。
function renderPeople(s) {
  const n = s.players.length;
  // 名單比連線狀態早到一兩秒，剛加入的人先當作連線中，不急著說他斷線
  const now = Date.now();
  for (const p of s.players) {
    if (arrived.has(p.id)) continue;
    arrived.set(p.id, now);
    setTimeout(() => { if (room?.s?.phase === 'lobby') render(); }, JOINING + 50);
  }
  const list = s.players.map((p) => ({ id: p.id, name: p.name, cat: p.cat, me: p.id === room.me.id, host: p.id === s.host, ...lateness(p, now) }));
  const box = $('people');
  const key = JSON.stringify([room.code, list]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const focused = document.activeElement?.id === 'my-cat';
  const seats = n <= 2 ? 2 : n <= 6 ? 6 : MAX_PLAYERS;
  box.className = `people a-cat-grid n-${seats}`;
  box.replaceChildren(...list.map((p) => {
    const tags = [p.me && '你', p.host && '房主', p.away && '斷線中', p.joining && '連線中'].filter(Boolean).join('、');
    const npc = table && characterOf(p.name);
    const slot = node('div', { className: 'a-window-slot' },
      node('img', { className: 'a-win-cat', src: catImage(p.cat, npc?.cat === p.cat ? npc.pose : 'cheer'), alt: CATS[p.cat][1] }));
    const who = node('span', { className: `who nametag${p.me ? ' is-me' : p.host ? ' is-host' : p.away ? ' is-away' : ''}`, textContent: p.name });
    const meta = node('small', { className: 'a-perch-meta' });
    if (npc) meta.append(node('span', { className: 'role-pill npc', textContent: npc.label }));
    else {
      if (p.host && !table) meta.append(node('span', { className: 'role-pill host', textContent: '房主' }));
      if (p.me) meta.append(node('span', { className: 'role-pill change', textContent: '換貓' }));
      if (p.away) meta.append(node('span', { className: 'role-pill away', textContent: '斷線中' }));
      else if (p.joining) meta.append(node('span', { className: 'role-pill npc', textContent: '連線中' }));
    }
    const kids = [slot, who, meta];
    const li = node('li', { className: `a-perch${p.away ? ' away' : ''}${p.me ? ' me' : ''}${greeted.has(p.id) ? '' : ' new'}` });
    if (p.me) {
      const b = node('button', { type: 'button', id: 'my-cat' }, ...kids);
      b.setAttribute('aria-label', `${p.name}（${tags}），換一隻貓`);
      b.addEventListener('click', () => $('wardrobe').showModal());
      li.append(b);
    } else li.append(...kids);
    greeted.add(p.id);
    return li;
  }), ...Array.from({ length: Math.max(0, seats - n) }, (_, i) => {
    const li = node('li', { className: 'a-perch is-empty empty' },
      node('div', { className: 'a-window-slot' }),
      node('span', { className: 'a-empty-plaque', textContent: `空窗台 ${n + i + 1}` }),
      node('small', { className: 'a-perch-meta' }));
    li.setAttribute('aria-hidden', 'true');
    return li;
  }));
  if (focused) $('my-cat')?.focus();
}

// ---- 開獎項目 ----

const node = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

function renderSetup(s, host, n) {
  const problems = room.problems();
  // 重新整理、再來一局或接手房主時項目已經填好，直接到最後一步
  if (host && step === 1 && reached === 1 && !problems.length && (fresh || s.round > 1 || s.epoch > 1)) { step = 3; reached = 3; }
  if (host) fresh = false;
  $('host-setup').hidden = !host;
  $('next').hidden = !host || (step === 3 && !problems.length);
  $('begin').hidden = !host || step !== 3 || problems.length > 0;
  $('guest-setup').hidden = host;
  const filled = s.items.filter((x) => x.name);
  $('guest-title').textContent = problems.length ? '房主正在設定這次要抽什麼' : '這次要抽的項目';
  $('mode-view').textContent = GAMES[s.game] ? `${GAMES[s.game].label}：${GAMES[s.game].about}` : '';
  $('mode-view').hidden = host;
  if (!$('modes').querySelector('input')) {
    $('modes').append(...Object.entries(GAMES).map(([id, g]) => {
      const input = node('input', { type: 'radio', name: 'mode', value: id });
      input.addEventListener('change', () => room.setGame(id));
      return node('label', {}, input, node('strong', { textContent: g.label }), node('span', { textContent: g.about }));
    }));
  }
  for (const input of $('modes').querySelectorAll('input')) input.checked = input.value === s.game;
  $('items-view').hidden = host && step !== 3;
  $('items-view').replaceChildren(...s.items.flatMap((x, i) => (x.name
    ? [node('li', { className: `item${i}`, textContent: `${x.name}　${x.count} 人` })] : [])));
  if (!host) return;

  for (const b of $('steps').querySelectorAll('button')) {
    const k = Number(b.dataset.step);
    b.toggleAttribute('aria-current', k === step);
    if (k === step) b.setAttribute('aria-current', 'step');
    b.classList.toggle('done', k < 3 && reached > k && !problems.some((p) => p.step === k));
  }
  // 單機版不必等人，項目與玩法放在同一頁，名額照人數平均分
  for (const p of $('host-setup').querySelectorAll('[data-panel]')) p.hidden = table ? p.dataset.panel === '2' : Number(p.dataset.panel) !== step;
  $('steps').hidden = !!table;
  $('rivals').hidden = !table;

  // 名稱欄位：只有項數改變才重建，免得打字打到一半失去焦點
  const names = $('item-names');
  while (names.children.length > s.items.length) names.lastChild.remove();
  while (names.children.length < s.items.length) {
    const i = names.children.length;
    const input = node('input', { placeholder: `例如：${EXAMPLES[i]}`, autocomplete: 'off', enterKeyHint: 'next' });
    input.setAttribute('aria-label', `第 ${i + 1} 項的名稱`);
    input.addEventListener('input', () => room.renameItem(i, input.value));
    input.addEventListener('blur', () => {
      input.value = room?.s?.items[i]?.name ?? '';
      if (input.value) touched.add(i);
      if (room?.s?.phase === 'lobby') render();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const next = names.children[i + 1]?.querySelector('input');
      (next ?? $('next')).focus();
    });
    const del = node('button', { type: 'button', textContent: '刪除' });
    del.setAttribute('aria-label', `刪除第 ${i + 1} 項`);
    del.addEventListener('click', () => { touched = new Set(); room.removeItem(i); });
    const wrong = node('p', { className: 'wrong', id: `wrong${i}` });
    input.setAttribute('aria-describedby', wrong.id);
    names.append(node('div', {}, node('i', { className: `item${i}` }), input, del, wrong));
  }
  s.items.forEach((x, i) => {
    const input = names.children[i].querySelector('input');
    if (document.activeElement !== input && input.value !== x.name) input.value = x.name;
    input.toggleAttribute('aria-invalid', false);
    // 還沒填過就不急著罵人：填錯、清空、或按過下一步才標
    const bad = problems.find((p) => p.step === 1 && p.index === i);
    const tell = bad && (x.name || nagged || touched.has(i)) ? (x.name ? '和上面的項目同名，換一個' : '還沒填名稱') : '';
    if (tell) input.setAttribute('aria-invalid', 'true');
    const wrong = names.children[i].querySelector('.wrong');
    if (wrong.textContent !== tell) wrong.textContent = tell;
    names.children[i].querySelector('button').disabled = s.items.length <= MIN_ITEMS;
  });
  $('add-item').disabled = s.items.length >= MAX_ITEMS;

  const counts = $('item-counts');
  if (counts.children.length !== s.items.length) {
    counts.replaceChildren(...s.items.map((_, i) => {
      const less = node('button', { type: 'button', textContent: '−' });
      const more = node('button', { type: 'button', textContent: '＋' });
      less.addEventListener('click', () => room.setCount(i, room.s.items[i].count - 1));
      more.addEventListener('click', () => room.setCount(i, room.s.items[i].count + 1));
      return node('div', {}, node('i', { className: `item${i}` }), node('span'), less, node('strong'), more);
    }));
  }
  s.items.forEach((x, i) => {
    const row = counts.children[i];
    const [less, more] = row.querySelectorAll('button');
    const label = x.name || `第 ${i + 1} 項`;
    row.querySelector('span').textContent = label;
    row.querySelector('strong').textContent = x.count;
    less.setAttribute('aria-label', `${label} 減 1 人`);
    more.setAttribute('aria-label', `${label} 加 1 人`);
    less.disabled = x.count === 0;
    more.disabled = x.count >= MAX_PLAYERS;
  });
  $('count-note').textContent = s.custom
    ? `現在有 ${n} 人。你改過名額，人數變動時不會自動調整。`
    : `現在有 ${n} 人，名額會跟著人數平均分。`;
  $('even').disabled = !s.custom;

  const given = s.items.reduce((a, x) => a + x.count, 0);
  const short = problems.find((p) => p.step === 2);
  const sum = `已分配 ${given} 人，共 ${n} 人${short ? `，${short.text}` : ''}`;
  if ($('count-sum').textContent !== sum) $('count-sum').textContent = sum;
  $('count-sum').classList.toggle('bad', !!short);

  const wait = n < MIN_PLAYERS;
  $('next').textContent = step === 1 ? '下一步，分配名額' : step === 2 ? '下一步，選玩法' : problems.length ? `${problems[0].text}，去修改` : '';
  $('begin').textContent = wait ? `等朋友加入，至少 ${MIN_PLAYERS} 人` : `${n} 人到齊，開始`;
  $('begin').disabled = wait || !room.up;
  if (table) {
    $('items-view').hidden = true;
    $('next').hidden = true;
    $('begin').hidden = false;
    $('begin').disabled = !table.ready();
    $('begin').textContent = `跟 ${table.rivals()} 隻電腦貓開始`;
    for (const x of $('rivals').querySelectorAll('input')) x.checked = Number(x.value) === table.rivals();
  }
}

// 這一步還有缺就留在原地，跳到缺的那一格；最後一步發現有缺，就回到那一步
function goNext() {
  const all = room.problems();
  const bad = all.find((p) => step === 3 || p.step === step);
  if (!bad) { goStep(step + 1); return; }
  nagged = true;
  goStep(bad.step);
  jumpTo(bad);
}
function goStep(k) {
  step = k;
  reached = Math.max(reached, k);
  render();
}
function jumpTo({ step: k, index }) {
  const row = $(k === 1 ? 'item-names' : 'item-counts').children[index];
  (row.querySelector('input') ?? [...row.querySelectorAll('button')].find((b) => !b.disabled)).focus();
}

function lastItems() {
  try {
    const names = JSON.parse(disk.getItem(LAST_ITEMS));
    return Array.isArray(names) && names.length >= MIN_ITEMS && names.length <= MAX_ITEMS && names.every((x) => typeof x === 'string' && x) ? names : null;
  } catch { return null; }
}
function drawTemplates() {
  const last = lastItems();
  const list = [...(last ? [['用上次的項目', last]] : []), ...TEMPLATES];
  $('templates').replaceChildren(...list.map(([label, names]) => {
    const b = node('button', { type: 'button', textContent: label, title: names.join('、') });
    b.addEventListener('click', () => { document.activeElement?.blur(); touched = new Set(); room.useItems(names); });
    return b;
  }));
}

function renderWardrobe(s) {
  const mine = s.players.find((p) => p.id === room.me.id)?.cat;
  if (mine === undefined && $('wardrobe').open) $('wardrobe').close();
  if (!$('cats-pick').children.length) {
    $('cats-pick').append(...CATS.map(([, name], i) => {
      const b = document.createElement('button');
      b.type = 'button';
      const img = document.createElement('img');
      img.src = catImage(i, 'cheer');
      img.alt = name;
      b.append(img);
      b.addEventListener('click', () => room.pickCat(i));
      return b;
    }));
  }
  [...$('cats-pick').children].forEach((b, i) => {
    b.classList.toggle('on', i === mine);
    b.setAttribute('aria-pressed', String(i === mine));
    b.disabled = i === mine || s.players.some((p) => p.cat === i);
  });
}

function drawQr() {
  const qr = qrcode(0, 'M');
  qr.addData(inviteLink());
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + 8} ${n + 8}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  $('qr').replaceChildren(svg);
  $('qr-mini').replaceChildren(svg.cloneNode(true));
}

function inviteLink() {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', room.code);
  if (LOCAL) u.searchParams.set('net', 'local');
  return u.href;
}

// 不支援 closedby 的瀏覽器（Safari）也能點外面關閉
for (const box of document.querySelectorAll('dialog')) {
  if ('closedBy' in HTMLDialogElement.prototype) break;
  box.addEventListener('click', (e) => {
    const q = box.getBoundingClientRect();
    if (e.target === box && (e.clientX < q.left || e.clientX > q.right || e.clientY < q.top || e.clientY > q.bottom)) box.close();
  });
}

function unmount() {
  view?.ui.destroy();
  view = null;
}

function renderGame(s) {
  show('game');
  if (!room.result) return;
  preload(s.players.map((p) => p.cat));
  const viewKey = `${room.code}/${s.round}/${s.game}`;
  if (view?.key !== viewKey) {
    unmount();
    const api = {
      play: (m) => room.move(m), talk: (body, done) => room.talk(body, done), wish: (w) => room.wish(w),
      whisper: (to, w) => room.whisper(to, w), canWhisper: (id) => room.whisperTo(id), emote: (k) => room.emote(k), sound,
      result: $('result'), home: $('result-home'),
    };
    view = { key: viewKey, ui: GAMES[s.game].mount($('stage'), api) };
  }
  const { phase } = s;
  // 放話與對決最緊張，結果出來就放鬆
  setScene(phase === 'done' || phase === 'void' ? 'calm' : ['talk', 'duel'].includes(room.result.board.stage) ? 'tense' : 'play');
  const final = phase === 'done' && !room.fault;
  $('result').hidden = !final;
  if (final) renderResult(s);
  const dead = phase === 'void' && !room.fault;
  $('void').hidden = !dead;
  $('void-again').hidden = !room.isHost();
  // 驗算失敗或作廢就停在原地，不演出也不顯示獎項
  if (room.fault || dead) return;
  const mine = phase === 'pick' || phase === 'talk' ? room.mine() : null;
  const slow = phase === 'reveal' && room.hostNow() - s.at > 3500;
  view.ui.update({
    phase, round: s.round, turn: s.log.length, board: room.result.board, players: s.players, me: room.me.id,
    items: s.items, placed: phase === 'talk' ? s.players.map((p) => p.id).filter((id) => s.talk[id]?.done) : s.placed, myMove: mine?.move ?? null, done: mine?.done ?? false, canPlay: room.canPlay(),
    at: s.at, until: s.until, now: () => room.hostNow(), outcome: room.result.outcome,
    talk: s.talk, wishes: s.wishes, heard: room.heard.filter((x) => x.round === s.round), canTalk: room.canTalk(),
    myTalk: mine?.talk ?? null, myWhisper: mine?.whisper ?? null, myWish: room.my?.round === s.round ? room.my.wish?.w ?? null : null,
    missing: room.result.turns.at(-1)?.missing ?? [],
    waiting: slow ? s.players.filter((p) => s.contributors.includes(p.id) && !s.reveals[p.id]).map((p) => p.name) : [],
  });
}

function resultNames(s) {
  const { prizes } = room.result.outcome;
  return s.items.map((item, k) => ({ ...item, k, list: s.players.filter((p) => prizes[p.id] === k) })).filter((x) => x.count > 0);
}

// 自己抽到什麼，放最大、最先看到
function renderMine(s) {
  const { prizes, forfeits } = room.result.outcome;
  const me = s.players.find((p) => p.id === room.me.id);
  const k = prizes[room.me.id];
  const wish = s.wishes[room.me.id]?.w ?? -1;
  const forfeit = forfeits.includes(room.me.id);
  const felt = feeling(s.items, k, wish, { forfeit });
  const { mood, note } = felt;
  const [label, big] = k !== undefined ? [felt.label, s.items[k].name] : forfeit ? ['你鎖定後沒有公開', '視同棄權'] : ['這一局結束了', '所有貓都到家了'];
  const key = JSON.stringify([label, big, mood, note, me?.cat]);
  if ($('mine').dataset.key === key) return;
  $('mine').dataset.key = key;
  $('mine').className = `mine a-result-hero${k === undefined ? '' : ` item${k}`}`;
  $('mine').replaceChildren(...(me ? [node('img', { src: catImage(me.cat, mood), alt: '' })] : []), node('p', {}, node('span', { textContent: label }), node('strong', { textContent: big }), ...(note ? [node('span', { className: 'aside', textContent: note })] : [])));
}

function renderResult(s) {
  if ($('brand-sub')) $('brand-sub').textContent = '本局結果';
  const { outcome, digest } = room.result;
  renderMine(s);
  $('lists').replaceChildren(...resultNames(s).map(({ name, k, list }) => node('section', {},
    node('h2', { className: `item${k}`, textContent: name }),
    node('ul', {}, ...list.map((p) => node('li', {
      textContent: p.id === room.me.id ? `${p.name}（你）` : p.name, className: p.id === room.me.id ? 'me' : '',
    }))))));
  $('forfeit').hidden = outcome.forfeits.length === 0;
  $('forfeit').textContent = forfeitText(s);
  const solo = room.result.turns.some((t) => t.thin);
  renderWishes(s);
  renderAwards(s);
  $('verified').textContent = `這台裝置已驗算。驗算碼 ${digest.slice(0, 6).toUpperCase()}，每個人看到的應該一樣。${
    solo ? '注意：有回合只有 1 台裝置提供亂數，公平性較低。' : ''}`;
  $('again').hidden = !room.isHost();
}

const prizesOf = (s) => GAMES[s.game].awards?.(room.result.board.events, s.players.map((p) => p.id)) ?? [];
const namesOf = (s, ids) => s.players.filter((p) => ids.includes(p.id)).map((p) => p.name).join('、');
function renderAwards(s) {
  const list = prizesOf(s);
  $('awards').hidden = list.length === 0;
  $('copy-awards').hidden = list.length === 0;
  const key = `${room.code}/${s.round}/${room.result.digest}`;
  if ($('award-list').dataset.key === key) return;
  $('award-list').dataset.key = key;
  $('award-list').replaceChildren(...list.map(({ title, who, text }) => node('li', {},
    node('div', { className: 'faces' }, ...s.players.filter((p) => who.includes(p.id)).slice(0, 3).map((p) => node('img', { src: catImage(p.cat, title === '最倒楣的貓' ? 'sad' : 'smug'), alt: '' }))),
    node('strong', { textContent: title }), node('b', { textContent: namesOf(s, who) }), node('span', { textContent: text }))));
}

// 願望只有賽後公開才看得到；沒公開的人不列。
function renderWishes(s) {
  const { prizes } = room.result.outcome;
  const list = s.players.filter((p) => s.wishes[p.id]?.w >= 0);
  $('wishes').hidden = list.length === 0;
  $('wish-count').textContent = `${list.filter((p) => prizes[p.id] === s.wishes[p.id].w).length} 人如願，共 ${list.length} 人`;
  $('wish-list').replaceChildren(...list.map((p) => {
    const { w } = s.wishes[p.id];
    const ok = prizes[p.id] === w;
    return node('li', { className: ok ? 'ok' : '' }, node('b', { textContent: p.id === room.me.id ? `${p.name}（你）` : p.name }), wishLine(s.items, prizes[p.id], w));
  }));
}

function forfeitText(s) {
  const { forfeits, open } = room.result.outcome;
  if (!forfeits.length) return '';
  const who = s.players.filter((p) => forfeits.includes(p.id)).map((p) => p.name).join('、');
  const left = open.map((n, k) => (n ? `「${s.items[k].name}」空出 ${n} 人` : '')).filter(Boolean).join('、');
  return `${who} 在決定獎項時沒有公開亂數，視同棄權。${left}。`;
}

function resultText() {
  const { s } = room;
  const lines = resultNames(s).map(({ name, list }) => `${name}（${list.length} 人）：${list.map((p) => p.name).join('、') || '無'}`);
  return [`貓咪回家　${table ? '跟電腦對戰' : `房號 ${room.code}`}　第 ${s.round} 局`, ...lines, forfeitText(s), `驗算碼 ${room.result.digest.slice(0, 6).toUpperCase()}`]
    .filter(Boolean).join('\n');
}

function awardsText() {
  const { s } = room;
  const wishes = s.players.filter((p) => s.wishes[p.id]?.w >= 0).map((p) => `${p.name}${wishLine(s.items, room.result.outcome.prizes[p.id], s.wishes[p.id].w)}`);
  return [resultText(), '', '頒獎', ...prizesOf(s).map(({ title, who, text }) => `${title}：${namesOf(s, who)}（${text}）`),
    ...(wishes.length ? ['', '當初許的願', ...wishes] : [])].join('\n');
}

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    // 有些 App 內建瀏覽器不給複製權限，改成讓使用者自己長按選取。
    window.prompt('這個瀏覽器不能自動複製，請手動複製：', text);
  }
}

// ---- 事件 ----

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = cleanName($('name').value);
  if (!name) { formError('請先填暱稱。', 'name'); return; }
  // 在房號欄按 Enter 時，瀏覽器會送出第一個按鈕；有填房號就當成要加入。
  let act = invited ? 'invited' : e.submitter?.dataset.act;
  if (!invited && document.activeElement === $('code')) act = 'join';
  const code = act === 'invited' ? invited : cleanCode($('code').value);
  if (act !== 'create' && !isCode(code)) {
    formError('房號是 4 碼英文或數字，沒有 0、1、I、L、O。', 'code');
    return;
  }
  $('name').value = name;
  pref(name);
  formError('', '');
  if (act === 'create') create(name);
  else if (room?.code === code && room.s) { show('wait'); $('wait-text').textContent = '正在加入房間'; room.play(name); render(); }
  else enter(code, name, 'join', '正在加入房間');
});
$('solo').addEventListener('click', () => {
  const name = cleanName($('name').value) || '玩家'; // 自己玩不必先取名字
  if ($('name').value) pref(name);
  // 不和電腦貓同名，才分得出誰是誰
  enterSolo(characterOf(name) ? '玩家' : name, true);
});
$('rivals').append(...Array.from({ length: MAX_RIVALS }, (_, i) => {
  const input = node('input', { type: 'radio', name: 'rivals', value: i + 1 });
  input.addEventListener('change', () => { table?.setRivals(i + 1); render(); });
  return node('label', {}, input, node('span', { textContent: `${i + 1} 隻` }));
}));
$('other').addEventListener('click', () => { quit(); setUrl(null); showHome(''); });
$('wait-retry').addEventListener('click', () => location.reload());
$('wait-back').addEventListener('click', () => { quit(); setUrl(null); showHome(''); });
$('leave').addEventListener('click', () => {
  if (room.s?.phase !== 'lobby' && !['done', 'void'].includes(room.s?.phase) && room.isPlayer()
    && !window.confirm('這一局還沒結束，確定要離開嗎？你的貓會繼續走，但不會再出招。')) return;
  room.leave();
  if (table) storeFor(SOLO).clear();
  quit();
  setUrl(null);
  showHome('');
});
$('add-item').addEventListener('click', () => { room.addItem(); $('item-names').lastChild.querySelector('input').focus(); });
$('even').addEventListener('click', () => room.splitEvenly());
for (const b of $('host-setup').querySelectorAll('[data-step]')) b.addEventListener('click', () => goStep(Number(b.dataset.step)));
$('next').addEventListener('click', goNext);
$('begin').addEventListener('click', () => {
  if (table && room.problems().length) { nagged = true; render(); jumpTo(room.problems()[0]); return; }
  const names = room.s.items.map((x) => x.name);
  if (!room.begin()) return;
  try { disk.setItem(LAST_ITEMS, JSON.stringify(names)); } catch { /* 存不了就沒有「用上次的項目」 */ }
  drawTemplates();
});
$('open-qr').addEventListener('click', () => $('qr-box').showModal());
$('sit').addEventListener('click', () => { room.play(room.me.name); render(); });
for (const id of ['again', 'void-again']) $(id).addEventListener('click', () => room.again());
$('copy-link').addEventListener('click', () => copy(inviteLink(), '已複製邀請連結'));
$('copy-awards').addEventListener('click', () => copy(awardsText(), '已複製名單與頒獎'));
// 三種狀態：關著、開著但瀏覽器在等第一次點擊、真的有聲音。沒出聲就不能顯示成開啟。
function drawSound() {
  const { music, sfx } = soundPrefs();
  const state = soundState();
  document.body.dataset.sound = state;
  $('sound').setAttribute('aria-label', `聲音設定，${{ off: '目前關閉', locked: '點一下畫面就會開始', on: [music && '音樂', sfx && '音效'].filter(Boolean).join('與') + '開啟中' }[state]}`);
  if ($('sound-label')) $('sound-label').textContent = state === 'on' ? '聲音 開' : '聲音 關';
  for (const b of $('sound-menu').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.sound === 'music' ? music : sfx));
  $('sound-hint').hidden = state !== 'locked' || !$('home').hidden;
  const cue = !music ? '開音樂' : state === 'on' ? '音樂播放中，點這裡關掉' : '點一下畫面，音樂就開始';
  if ($('music-cue').textContent !== cue) $('music-cue').querySelector('span').textContent = cue;
  $('music-cue').classList.toggle('playing', music && state === 'on');
}
for (const b of $('sound-menu').querySelectorAll('button')) {
  b.addEventListener('click', () => {
    const { music, sfx } = soundPrefs();
    if (b.dataset.sound === 'music') setMusic(!music);
    else {
      setSfx(!sfx);
      setTimeout(() => sound('meow'), 80);
    }
  });
}
// 音樂本來就開著、只差一次點擊時，這一下是解鎖，不可以又把它關掉
let lockedAt = -Infinity;
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { if (soundState() === 'locked') lockedAt = performance.now(); }, true);
$('music-cue').addEventListener('click', () => {
  if (!soundPrefs().music) setMusic(true);
  else if (soundState() === 'on' && performance.now() - lockedAt > 1500) setMusic(false);
});
onSound(drawSound);
drawSound();
$('copy-result').addEventListener('click', () => copy(resultText(), '已複製名單'));

setInterval(() => {
  room?.tick();
}, 200);
// 逾時後要更新按鈕狀態與等待名單，就算沒有新訊息也要重畫。
setInterval(() => { if (room?.s && ['pick', 'talk', 'reveal'].includes(room.s.phase)) render(); }, 1000);

// ---- 開場 ----

const linked = cleanCode(params.get('room'));
const save = isCode(linked) ? readSave(linked) : null;
if (params.has('solo')) {
  // 重新整理：桌子還在就接著玩，不在就回首頁說清楚
  if (readSave(SOLO)?.data?.human) enterSolo('玩家', false);
  else { setUrl(null); showHome('', '上一場跟電腦的對戰已經結束，可以再開一場。', 'code'); }
} else if (save?.data) enter(linked, save.data.name, 'join', '正在回到房間');
else if (isCode(linked)) showHome(linked);
else showHome('', params.get('room') ? '這個連結的房號不正確，請再確認一次。' : '', 'code');
