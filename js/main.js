// 畫面外框：首頁、等候室、遊戲外框。所有外來文字都用 textContent 放進畫面。
import { Room } from './room.js';
import { supabaseNet, localNet } from './net.js';
import { SUPABASE_URL, SUPABASE_KEY, TOPIC_PREFIX } from './config.js';
import { GAMES, DEFAULT_GAME } from './games/index.js';
import { CODE_CHARS, MIN_PLAYERS, MAX_PLAYERS, cleanName, cleanCode, isCode } from './check.js';
import { randomHex } from './hash.js';
import { secureInt } from './fair.js';
import { CATS, catImage, preload } from './games/cats/art.js';
import qrcode from './vendor/qrcode-2.0.4.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const LOCAL = params.get('net') === 'local';
const SLOTS = ['2/4-7', '2/8-10'];
const KEEP = 6 * 3600 * 1000;
// 正式版用 localStorage，手機瀏覽器關掉分頁再開也回得來；同機測試版每個分頁要是不同的人。
const disk = LOCAL ? sessionStorage : localStorage;

let room = null;
let view = null; // 目前掛著的遊戲畫面
let connectTimer = 0;
let unlockTab = null;
let invited = '';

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
  const id = readSave(code)?.id ?? randomHex(8);
  const topic = `${TOPIC_PREFIX}${code}`;
  const net = LOCAL ? localNet({ topic, id })
    : supabaseNet({ createClient: window.supabase.createClient, url: SUPABASE_URL, key: SUPABASE_KEY, topic, id });
  room = new Room({
    code, me: { id, name }, mode, net, games: GAMES, gameId: DEFAULT_GAME, store: storeFor(code, id), onChange: render, onNotice: notice,
  });
  room.start();
  connectTimer = setTimeout(() => {
    if (room && !room.everUp) showWait('連不上連線服務。請檢查網路後再試一次。', true);
  }, 12000);
  render();
}

function quit() {
  clearTimeout(connectTimer);
  room?.close();
  room = null;
  unlockTab?.();
  unlockTab = null;
  unmount();
}

function setUrl(code) {
  const u = new URL(location.href);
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

function notice(what) {
  const { code } = room;
  const name = room.me.name;
  if (what === 'code-used') setTimeout(() => create(name));
  else if (what === 'no-room') {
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
  document.body.classList.toggle('playing', id === 'game');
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
  setUrl(room.code);
  $('top-code').hidden = false;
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
  if ($('big-code').textContent !== room.code) drawQr();
  $('big-code').textContent = room.code;
  $('count').textContent = `${n} 人`;
  preload(s.players.map((p) => p.cat));
  $('people').replaceChildren(...s.players.map((p) => {
    const li = document.createElement('li');
    const away = p.id !== room.me.id && !room.online.has(p.id);
    li.className = `${away ? 'away' : ''} ${p.id === room.me.id ? 'me' : ''}`;
    const img = document.createElement('img');
    img.src = catImage(p.cat, 'cheer');
    img.alt = CATS[p.cat][1];
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = p.name;
    const small = document.createElement('small');
    small.textContent = [p.id === room.me.id && '你', p.id === s.host && '房主', away && '斷線中'].filter(Boolean).join('、');
    li.append(img, who, small);
    return li;
  }));
  renderWardrobe(s);
  $('q0').textContent = `${s.quota[0]} 人`;
  $('q1').textContent = `${s.quota[1]} 人`;
  $('steps').hidden = !host;
  $('less').disabled = s.quota[0] === 0;
  $('more').disabled = s.quota[1] === 0;
  $('begin').hidden = !host;
  $('begin').disabled = n < MIN_PLAYERS || !room.up;
  $('sit').hidden = room.isPlayer() || room.mode === 'join';
  $('sit').disabled = n >= MAX_PLAYERS;
  const hostName = s.players.find((p) => p.id === s.host)?.name ?? '';
  $('lobby-note').textContent = host
    ? (n < MIN_PLAYERS ? `至少要 ${MIN_PLAYERS} 個人才能開始。` : '開始後就不能再加入，只能觀看。')
    : `等房主「${hostName}」按開始。`;
}

function renderWardrobe(s) {
  const mine = s.players.find((p) => p.id === room.me.id)?.cat;
  $('wardrobe').hidden = mine === undefined;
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
}

function inviteLink() {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', room.code);
  if (LOCAL) u.searchParams.set('net', 'local');
  return u.href;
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
    const api = { play: (m) => room.move(m), result: $('result'), home: $('result-home') };
    view = { key: viewKey, ui: GAMES[s.game].mount($('stage'), api) };
  }
  const { phase } = s;
  const final = phase === 'done' && !room.fault;
  $('result').hidden = !final;
  if (final) renderResult(s);
  // 驗算失敗就停在原地，不演出也不顯示獎項
  if (room.fault) return;
  const mine = phase === 'pick' ? room.mine() : null;
  const slow = phase === 'reveal' && room.hostNow() - s.at > 3500;
  view.ui.update({
    phase, round: s.round, turn: s.log.length, board: room.result.board, players: s.players, me: room.me.id,
    placed: s.placed, myMove: mine?.move ?? null, done: mine?.done ?? false, canPlay: room.canPlay(),
    at: s.at, until: s.until, now: () => room.hostNow(), outcome: room.result.outcome,
    missing: room.result.turns.at(-1)?.missing ?? [],
    waiting: slow ? s.players.filter((p) => s.contributors.includes(p.id) && !s.reveals[p.id]).map((p) => p.name) : [],
  });
}

function resultNames(s) {
  const { prizes } = room.result.outcome;
  return [0, 1].map((k) => s.players.filter((p) => prizes[p.id] === k));
}

function renderResult(s) {
  const { outcome, digest } = room.result;
  resultNames(s).forEach((list, k) => {
    $(`r${k}`).replaceChildren(...list.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.id === room.me.id ? `${p.name}（你）` : p.name;
      li.className = p.id === room.me.id ? 'me' : '';
      return li;
    }));
  });
  $('forfeit').hidden = outcome.forfeits.length === 0;
  $('forfeit').textContent = forfeitText(s);
  const solo = s.log.some((e) => Object.keys(e.reveals).length < 2);
  $('verified').textContent = `這台裝置已驗算。驗算碼 ${digest.slice(0, 6).toUpperCase()}，每個人看到的應該一樣。${
    solo ? '注意：有回合只有 1 台裝置提供亂數，公平性較低。' : ''}`;
  $('again').hidden = !room.isHost();
}

function forfeitText(s) {
  const { forfeits, open } = room.result.outcome;
  if (!forfeits.length) return '';
  const who = s.players.filter((p) => forfeits.includes(p.id)).map((p) => p.name).join('、');
  const left = open.map((n, k) => (n ? `${SLOTS[k]} 空出 ${n} 人` : '')).filter(Boolean).join('、');
  return `${who} 在決定獎項時沒有公開亂數，視同棄權。${left}。`;
}

function resultText() {
  const { s } = room;
  const lines = resultNames(s).map((list, k) => `${SLOTS[k]}（${list.length} 人）：${list.map((p) => p.name).join('、') || '無'}`);
  return [`貓咪回家　房號 ${room.code}　第 ${s.round} 局`, ...lines, forfeitText(s), `驗算碼 ${room.result.digest.slice(0, 6).toUpperCase()}`]
    .filter(Boolean).join('\n');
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
$('other').addEventListener('click', () => { quit(); setUrl(null); showHome(''); });
$('wait-retry').addEventListener('click', () => location.reload());
$('wait-back').addEventListener('click', () => { quit(); setUrl(null); showHome(''); });
$('leave').addEventListener('click', () => {
  if (room.s?.phase !== 'lobby' && room.s?.phase !== 'done' && room.isPlayer()
    && !window.confirm('這一局還沒結束，確定要離開嗎？你的貓會繼續走，但不會再出招。')) return;
  room.leave();
  quit();
  setUrl(null);
  showHome('');
});
$('less').addEventListener('click', () => room.setQuota(room.s.quota[0] - 1));
$('more').addEventListener('click', () => room.setQuota(room.s.quota[0] + 1));
$('begin').addEventListener('click', () => room.begin());
$('sit').addEventListener('click', () => { room.play(room.me.name); render(); });
$('again').addEventListener('click', () => room.again());
$('copy-link').addEventListener('click', () => copy(inviteLink(), '已複製邀請連結'));
$('copy-result').addEventListener('click', () => copy(resultText(), '已複製名單'));

setInterval(() => {
  room?.tick();
}, 200);
// 逾時後要更新按鈕狀態與等待名單，就算沒有新訊息也要重畫。
setInterval(() => { if (room?.s && ['pick', 'reveal'].includes(room.s.phase)) render(); }, 1000);

// ---- 開場 ----

const linked = cleanCode(params.get('room'));
const save = isCode(linked) ? readSave(linked) : null;
if (save?.data) enter(linked, save.data.name, 'join', '正在回到房間');
else if (isCode(linked)) showHome(linked);
else showHome('', params.get('room') ? '這個連結的房號不正確，請再確認一次。' : '', 'code');
