// 真瀏覽器驗收。用法：node tests/e2e.mjs [--fake] [情境名稱...]，不給名稱就同時跑全部。
// 預設走真的 Supabase；--fake 改用 fake-realtime.mjs 的替身，只能驗流程，不能當成真連線通過。
// 需要本機已安裝 Chrome；截圖資料夾可用 SHOTS 環境變數指定。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from '../scripts/serve.mjs';
import { fakeRealtime } from './fake-realtime.mjs';

const args = process.argv.slice(2);
const fake = args.includes('--fake') ? fakeRealtime() : null;
console.log(fake ? '連線：替身（不是真的 Supabase）' : '連線：真的 Supabase');
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const site = await serve(0);
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const PHONE = { width: 360, height: 800 };
const TABLET = { width: 768, height: 1024 };
const DESK = { width: 1440, height: 900 };
const SIZES = [PHONE, DESK, TABLET];

async function device(ctxs, { viewport = PHONE, url = site.url, reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-TW', reducedMotion });
  ctxs.push(ctx);
  const link = await fake?.attach(ctx);
  const page = await ctx.newPage();
  page.errors = [];
  page.net = async (up) => { link?.set(up); await ctx.setOffline(!up); };
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET|WebSocket/.test(m.text())) page.errors.push(m.text()); });
  await page.goto(url);
  return page;
}
const shot = async (page, name) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 0, `${name} 水平溢出 ${over}px`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: page.full ?? false });
};
const visible = (loc, timeout = 15000) => loc.waitFor({ state: 'visible', timeout });
const count = (page, n) => page.waitForFunction((x) => !document.getElementById('lobby').hidden && document.getElementById('count').textContent === `${x} 人`, n, { timeout: 30000 });

// 房主照引導填項目：名稱、下一步、名額、下一步
async function fillItems(p, names) {
  while (await p.locator('#item-names input').count() < names.length) await p.click('#add-item');
  for (const [i, name] of names.entries()) await p.locator('#item-names input').nth(i).fill(name);
  await p.click('[data-go="2"]');
  await p.click('[data-go="3"]');
}
async function open(ctxs, name, opt = {}) {
  const p = await device(ctxs, opt);
  await p.fill('#name', name);
  await p.click('[data-act=create]');
  await visible(p.locator('#lobby'));
  p.code = await p.textContent('#big-code');
  if (opt.items !== null) await fillItems(p, opt.items ?? ['洗碗', '倒垃圾']);
  return p;
}
async function join(ctxs, code, name, opt = {}) {
  const p = await device(ctxs, { ...opt, url: `${site.url}?room=${code}` });
  await p.fill('#name', name);
  await p.click('[data-act=invited]');
  return p;
}
const outcome = async (p) => {
  await visible(p.locator('#result'), 60000);
  return p.evaluate(() => ({
    lists: [...document.querySelectorAll('#lists section')].map((x) => [x.querySelector('h2').textContent,
      [...x.querySelectorAll('li')].map((y) => y.textContent.replace('（你）', ''))]),
    code: document.getElementById('verified').textContent.match(/驗算碼 (\w+)/)[1],
    forfeit: !document.getElementById('forfeit').hidden,
  }));
};
const agree = async (pages) => {
  const all = await Promise.all(pages.map(outcome));
  all.forEach((x) => assert.deepEqual(x, all[0]));
  assert.equal(all[0].forfeit, false);
  all[0].total = all[0].lists.reduce((n, [, x]) => n + x.length, 0);
  pages.forEach((p) => assert.deepEqual(p.errors, []));
  return all[0];
};

const atFloor = (p, floor) => p.waitForFunction((f) => document.getElementById('stage').dataset.phase === 'pick'
  && document.querySelector('.msg strong').textContent.startsWith(`第 ${f} 層`), floor, { timeout: 60000 });
const inPhase = (p, phase) => p.waitForFunction((x) => document.getElementById('stage').dataset.phase === x, phase, { timeout: 40000 });

// 版面檢查：自己的名牌完整在畫面內、沒有名牌被大樓邊緣切掉、按鈕不用捲動就看得到
async function layout(p, name) {
  await p.waitForTimeout(700); // 等鏡頭停下來
  const bad = await p.evaluate(() => {
    const out = [];
    const box = (e) => e.getBoundingClientRect();
    const stage = box(document.querySelector('.stage'));
    const world = document.querySelector('.world');
    const s = box(world).width / 2048;
    const edge = world.dataset.edges.split(' ').map((x) => box(world).left + x * s);
    const inside = (r, l, t, rr, b) => r.left >= l - 1 && r.top >= t - 1 && r.right <= rr + 1 && r.bottom <= b + 1;
    const mine = document.querySelector('.cat.me .tag');
    if (mine && !inside(box(mine), stage.left, stage.top, stage.right, stage.bottom)) out.push('自己的名牌超出畫面');
    for (const t of document.querySelectorAll('.tag')) {
      const r = box(t);
      if (r.left < edge[0] - 1 || r.right > edge[1] + 1 || r.top < box(world).top - 1) out.push(`名牌被切：${t.textContent}`);
    }
    for (const b of document.querySelectorAll('.acts:not([hidden]) button, .big:not([hidden])')) {
      if (box(b).bottom > innerHeight || box(b).height < 44) out.push(`按鈕看不到或太小：${b.textContent}`);
    }
    const signs = [...document.querySelectorAll('.sign')];
    signs.forEach((x, i) => {
      const a = box(x);
      if (x.scrollWidth > x.clientWidth + 1) out.push(`招牌放不下：${x.textContent}`);
      if (a.left < edge[0] - 1 || a.right > edge[1] + 1) out.push(`招牌被切：${x.textContent}`);
      signs.slice(i + 1).forEach((y) => { const b = box(y); if (a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top && b.bottom > a.top) out.push(`招牌重疊：${x.textContent}、${y.textContent}`); });
      document.querySelectorAll('.tag').forEach((t) => { const b = box(t); if (a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1) out.push(`招牌蓋到名牌：${x.textContent}、${t.textContent}`); });
    });
    if (document.documentElement.scrollWidth > innerWidth) out.push('水平捲動');
    return out;
  });
  assert.deepEqual(bad, [], name);
}

// 出一招（或選不出招）。seed 讓每台裝置做不同的事
async function act(p, seed) {
  const open = p.locator('.acts button:enabled');
  const n = await open.count();
  const k = seed % (n + 1);
  if (k < n) await open.nth(k).click();
  await p.click('.big');
}
async function playFloors(pages, from = 1, hook = null) {
  for (let f = from; f <= 5; f += 1) {
    await Promise.all(pages.map((p) => atFloor(p, f)));
    if (hook) await hook(f, 'pick');
    await Promise.all(pages.map(async (p, i) => { await p.waitForTimeout(i * 250); await act(p, i * 3 + f); }));
    if (hook) await hook(f, 'show');
  }
}

// 指定人數玩完整場，並在三種寬度檢查版面與截圖
const full = (n, items) => async (c) => {
  const label = (i) => `${n}人-${SIZES[i].width}`;
  const names = ['阿凱', '小安', '名字很長的八個字', '米米', 'Alexande', '小雨', '阿哲'];
  const host = await open(c, names[0], { viewport: SIZES[0], items });
  const pages = [host];
  for (let i = 1; i < n; i += 1) pages.push(await join(c, host.code, names[i] ?? `旅客${i + 1}`, { viewport: SIZES[i % 3] }));
  await Promise.all(pages.map((p) => count(p, n)));
  const cams = pages.slice(0, 3);
  await Promise.all(cams.map(async (p, i) => { p.full = true; await p.waitForTimeout(400); await shot(p, `${label(i)}-1等候室`); p.full = false; }));
  const startedAt = Math.floor(Date.now() / 1000) + 1;
  await host.click('#begin');
  await playFloors(pages, 1, async (f, when) => {
    if (when === 'pick') {
      await Promise.all(cams.map((p, i) => layout(p, `${label(i)} 第 ${f} 層`)));
      if (f === 1 || f === 4) await Promise.all(cams.map((p, i) => shot(p, `${label(i)}-2出招第${f}層`)));
      if (n === 2) assert.ok(await host.locator('[data-move=fish1]').isDisabled() && /兩人局不能用/.test(await host.textContent('[data-move=fish1]')));
      return;
    }
    await Promise.all(cams.map(async (p, i) => {
      await inPhase(p, 'show');
      if (f <= 2) { await p.waitForTimeout(n > 6 ? 2300 : 1500); await shot(p, `${label(i)}-3亮招第${f}層`); }
      if (f === 3) { await p.waitForSelector('.lamp', { timeout: 30000 }); await p.waitForTimeout(1200); await shot(p, `${label(i)}-4亮燈`); }
    }));
  });
  const r = await agree(pages);
  const want = items.map((name, i) => [name, Math.floor(n / items.length) + (i < n % items.length ? 1 : 0)]).filter(([, k]) => k);
  assert.deepEqual(r.lists.map(([name, x]) => [name, x.length]), want);
  await Promise.all(cams.map(async (p, i) => { await layout(p, `${label(i)} 開獎`); p.full = true; await shot(p, `${label(i)}-5開獎`); }));
  if (fake) {
    const topic = `realtime:ladderdraw:${host.code}`;
    const peak = fake.peak(topic, startedAt);
    console.log(`  ${n} 人：遊戲中最忙 1 秒收發 ${peak} 則，整場 ${fake.total(topic)} 則`);
    assert.ok(peak <= 100, `每秒 ${peak} 則，超過免費方案`);
  }
};

const cases = {
  n2: full(2, ['2/4-7', '2/8-10']),
  n3: full(3, ['洗碗', '倒垃圾', '休息']),
  n6: full(6, ['打掃一樓的大客廳', '負責晚餐的洗碗組', '倒垃圾與資源回收', 'WWWWMMMM', '<b>粗</b', '休息']),
  n7: full(7, ['頭獎', '二獎', '再接再厲']),
  n12: full(12, ['打掃一樓的大客廳', '負責晚餐的洗碗組', '倒垃圾與資源回收', 'Alexande', '<i>&"</i', '休息']),

  // 新房間空白、三步引導、缺什麼、範本、上次的項目
  async setup(c) {
    const host = await open(c, '阿凱', { items: null });
    host.full = true;
    const guest = await join(c, host.code, '小安');
    await Promise.all([host, guest].map((p) => count(p, 2)));
    const problems = () => host.locator('#missing button').allTextContents();
    const inputs = host.locator('#item-names input');
    assert.deepEqual(await inputs.evaluateAll((x) => x.map((i) => [i.value, i.placeholder])), [['', '例如：洗碗'], ['', '例如：倒垃圾']]);
    assert.deepEqual(await problems(), ['第 1 項還沒填名稱', '第 2 項還沒填名稱']);
    assert.ok(await host.locator('#begin').isDisabled() && await host.locator('[data-go="2"]').isDisabled());
    assert.equal(await host.getByText('用上次的項目').count(), 0);
    assert.equal(await guest.textContent('#guest-title'), '房主正在設定這次要抽什麼');
    await shot(host, '設定-360-1全空白');
    await inputs.nth(0).pressSequentially('掃地');
    await guest.waitForFunction(() => document.getElementById('items-view').textContent.includes('掃地'));
    assert.deepEqual(await problems(), ['第 2 項還沒填名稱']);
    assert.ok(await host.locator('#begin').isDisabled());
    await shot(host, '設定-360-2只填一項');
    await shot(guest, '設定-360-2其他玩家');
    await host.getByRole('button', { name: '抽獎' }).click();
    assert.deepEqual(await inputs.evaluateAll((x) => x.map((i) => i.value)), ['頭獎', '二獎', '再接再厲']);
    await inputs.nth(2).fill('謝謝<b>');
    await host.click('[data-go="2"]');
    await shot(host, '設定-360-3範本帶入後改名額');
    await host.click('[aria-label="二獎 減 1 人"]');
    assert.deepEqual(await problems(), ['名額還少 1 個']);
    await host.click('[data-step="1"]');
    await host.locator('#missing button').click();
    assert.equal(await host.evaluate(() => document.activeElement.closest('#item-counts') !== null), true);
    await host.click('#even');
    await host.click('[data-go="3"]');
    assert.equal(await host.locator('.steps .done').count(), 2);
    assert.ok(await host.locator('#begin').isEnabled());
    await shot(host, '設定-360-4可以開始');
    const asked = Date.now();
    await guest.waitForFunction(() => document.getElementById('items-view').textContent === '頭獎　1 人二獎　1 人謝謝<b>　0 人', null, { timeout: 5000, polling: 20 });
    console.log(`  項目設定完到其他玩家看到，再等了 ${Date.now() - asked} 毫秒`);
    await host.click('#begin');
    await playFloors([host, guest]);
    const r = await agree([host, guest]);
    assert.deepEqual(r.lists.map(([x]) => x), ['頭獎', '二獎']);
    await host.click('#again');
    await count(host, 2);
    assert.ok(await host.locator('#begin').isEnabled());
    // 新房間不自動帶入，但有按鈕
    await host.click('#leave');
    await host.click('[data-act=create]');
    await visible(host.locator('#lobby'));
    assert.deepEqual(await inputs.evaluateAll((x) => x.map((i) => i.value)), ['', '']);
    await host.getByText('用上次的項目').click();
    assert.deepEqual(await inputs.evaluateAll((x) => x.map((i) => i.value)), ['頭獎', '二獎', '謝謝<b>']);
    const wide = await open(c, '桌機', { viewport: DESK, items: null });
    await shot(wide, '設定-1440-1全空白');
  },

  // 三台裝置、手動輸入房號、名額、暱稱當純文字、換貓、再來一局
  async lobby(c) {
    const a = await device(c, { viewport: DESK });
    await shot(a, '首頁-1440');
    const host = await open(c, '阿凱');
    assert.match(host.code, /^[2-9A-HJKMNP-Z]{4}$/);
    const b = await join(c, host.code.toLowerCase(), '小安');
    await count(host, 2);
    await a.fill('#name', '<i>米</i>');
    await a.fill('#code', ` ${host.code.toLowerCase()} `);
    await a.press('#code', 'Enter');
    await Promise.all([host, b, a].map((p) => count(p, 3)));
    assert.equal(await a.locator('#people i').count(), 0);
    const view = () => b.textContent('#items-view');
    assert.equal(await view(), '洗碗　2 人倒垃圾　1 人');
    assert.ok(await b.locator('#begin').isHidden() && await b.locator('#host-setup').isHidden());
    await host.click('[data-step="2"]');
    await host.click('[aria-label="洗碗 減 1 人"]');
    await host.click('[aria-label="倒垃圾 加 1 人"]');
    await b.waitForFunction(() => document.getElementById('items-view').textContent === '洗碗　1 人倒垃圾　2 人');
    const free = b.locator('#cats-pick button:enabled').first();
    const cat = await free.locator('img').getAttribute('alt');
    await free.click();
    await host.waitForFunction((x) => document.querySelectorAll('#people img')[1].alt === x, cat);
    await host.click('#begin');
    await playFloors([host, b, a]);
    const r = await agree([host, b, a]);
    assert.deepEqual(r.lists.map(([, x]) => x.length), [1, 2]);
    await host.click('#again');
    await Promise.all([host, b, a].map((p) => count(p, 3)));
    await host.click('#begin');
    await Promise.all([host, b, a].map((p) => atFloor(p, 1)));
    assert.equal(await b.locator('.lamp, .door.open').count(), 0);
  },

  async errors(c) {
    const lost = await join(c, 'ZZZ9', '迷路');
    await lost.waitForFunction(() => document.getElementById('error').textContent.includes('找不到房間 ZZZ9'), null, { timeout: 15000 });
    await lost.click('[data-act=create]');
    await visible(lost.locator('#lobby'));
    const code = await lost.textContent('#big-code');
    await fillItems(lost, ['甲', '乙']);
    const dup = await join(c, code, '迷路');
    await dup.waitForFunction(() => document.getElementById('error').textContent.includes('已經有人用了'));
    await shot(dup, 'error-name-360');
    await dup.fill('#name', '找到路');
    await dup.click('[data-act=invited]');
    await count(dup, 2);
    await lost.click('#begin');
    const late = await join(c, code, '遲到');
    await late.waitForFunction(() => document.getElementById('toast').textContent.includes('已經開始'));
    await late.waitForFunction(() => document.querySelector('.msg span')?.textContent.includes('你正在觀看'), null, { timeout: 20000 });
    assert.equal(await late.locator('.acts button:enabled').count(), 0);
    const empty = await device(c);
    await empty.click('[data-act=create]');
    assert.match(await empty.textContent('#error'), /請先填暱稱/);
    await empty.fill('#name', '甲');
    await empty.fill('#code', '12');
    await empty.click('[data-act=join]');
    assert.match(await empty.textContent('#error'), /房號是 4 碼/);
  },

  async offline(c) {
    const p = await device(c);
    await p.net(false);
    await p.fill('#name', '沒網路');
    await p.click('[data-act=create]');
    await p.waitForFunction(() => document.getElementById('wait-text').textContent.includes('連不上連線服務'), null, { timeout: 20000 });
    assert.ok(await p.locator('#wait-retry').isVisible());
  },

  async reconnect(c) {
    const host = await open(c, '房主');
    const b = await join(c, host.code, '乙');
    const d = await join(c, host.code, '丙');
    await count(host, 3);
    await host.reload();
    await count(host, 3);
    await visible(host.locator('#begin'));
    await host.click('#begin');
    await Promise.all([host, b, d].map((p) => atFloor(p, 1)));
    await act(b, 0);
    await b.waitForTimeout(500);
    await b.reload();
    await b.waitForFunction(() => document.querySelector('.big')?.textContent === '出好了，等其他人', null, { timeout: 15000 });
    await d.net(false);
    await visible(d.locator('#banner'), 25000);
    await act(host, 1);
    await d.waitForTimeout(3000);
    await d.net(true);
    await d.locator('#banner').waitFor({ state: 'hidden', timeout: 25000 });
    await Promise.all([host, b, d].map((p) => atFloor(p, 2)));
    for (const [i, p] of [host, b, d].entries()) await act(p, i);
    // 亮招演到一半重新整理，要接回同一段
    await inPhase(b, 'show');
    await b.waitForTimeout(700);
    await b.reload();
    await b.waitForFunction(() => document.querySelectorAll('.cat').length === 3, null, { timeout: 15000 });
    await playFloors([host, b, d], 3);
    const r = await agree([host, b, d]);
    assert.equal(r.total, 3);
  },

  // 不經過任何服務：同一個瀏覽器的分頁互連，順便開「減少動態效果」
  async local(c) {
    const p = await device(c, { url: `${site.url}?net=local`, reducedMotion: 'reduce' });
    await p.fill('#name', '甲');
    await p.click('[data-act=create]');
    await count(p, 1);
    await fillItems(p, ['甲', '乙']);
    const q = await c[0].newPage();
    q.errors = [];
    await q.goto(`${site.url}?net=local&room=${await p.textContent('#big-code')}`);
    await q.fill('#name', '乙');
    await q.click('[data-act=invited]');
    await Promise.all([count(p, 2), count(q, 2)]);
    await p.click('#begin');
    await Promise.all([p, q].map((x) => atFloor(x, 1)));
    await act(p, 0);
    await act(q, 1);
    await Promise.all([p, q].map((x) => atFloor(x, 2)));
    [p, q].forEach((x) => assert.deepEqual(x.errors, []));
  },

  // 同一個人把同一間房開在兩個分頁
  async sametab(c) {
    const p = await open(c, '甲');
    const q = await c[0].newPage();
    await q.goto(`${site.url}?room=${p.code}`);
    await q.waitForFunction(() => document.getElementById('wait-text').textContent.includes('另一個分頁'));
  },

  async takeover(c) {
    const host = await open(c, '房主');
    const b = await join(c, host.code, '第一位');
    await count(b, 2);
    const d = await join(c, host.code, '第二位');
    await Promise.all([host, b, d].map((p) => count(p, 3)));
    await host.click('#begin');
    await Promise.all([b, d].map((p) => atFloor(p, 1)));
    await act(b, 0);
    const t = Date.now();
    await host.close();
    await b.waitForFunction(() => document.getElementById('toast').textContent.includes('現在由你當房主'), null, { timeout: 25000 });
    console.log(`  接手花了 ${((Date.now() - t) / 1000).toFixed(1)} 秒`);
    await playFloors([b, d], 2);
    const r = await agree([b, d]);
    assert.equal(r.total, 3);
    assert.ok(await b.locator('#again').isVisible());
  },
};

const wanted = args.filter((x) => x !== '--fake');
const names = wanted.length ? wanted : Object.keys(cases);
const results = await Promise.all(names.map(async (name) => {
  const ctxs = [];
  const t = Date.now();
  try {
    await cases[name](ctxs);
    console.log(`通過 ${name}（${((Date.now() - t) / 1000).toFixed(1)} 秒）`);
    return true;
  } catch (e) {
    console.log(`失敗 ${name}：${e.stack}`);
    for (const [i, ctx] of ctxs.entries()) {
      for (const p of ctx.pages()) console.log(`  裝置 ${i}：`, (await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220), p.errors);
    }
    return false;
  } finally {
    await Promise.all(ctxs.map((x) => x.close()));
  }
}));
await browser.close();
site.close();
process.exitCode = results.every(Boolean) ? 0 : 1;
