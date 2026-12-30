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
const PHONE = { width: 360, height: 740 };
const DESK = { width: 1920, height: 1080 };

async function device(ctxs, { viewport = PHONE, url = site.url } = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-TW' });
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
const step = (page) => page.locator('#step');
const shot = async (page, name) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 0, `${name} 水平溢出 ${over}px`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};
const visible = (loc, timeout = 15000) => loc.waitFor({ state: 'visible', timeout });
const count = (page, n) => page.waitForFunction((x) => !document.getElementById('lobby').hidden && document.getElementById('count').textContent === `${x} 人`, n, { timeout: 30000 });

async function open(ctxs, name, opt) {
  const p = await device(ctxs, opt);
  await p.fill('#name', name);
  await p.click('[data-act=create]');
  await visible(p.locator('#lobby'));
  p.code = await p.textContent('#big-code');
  return p;
}
async function join(ctxs, code, name, opt = {}) {
  const p = await device(ctxs, { ...opt, url: `${site.url}?room=${code}` });
  await p.fill('#name', name);
  await p.click('[data-act=invited]');
  return p;
}
const outcome = async (p) => {
  await visible(p.locator('#result'), 90000);
  return p.evaluate(() => ({
    a: [...document.querySelectorAll('#r0 li')].map((x) => x.textContent.replace('（你）', '')),
    b: [...document.querySelectorAll('#r1 li')].map((x) => x.textContent.replace('（你）', '')),
    code: document.getElementById('verified').textContent.match(/驗算碼 (\w+)/)[1],
    forfeit: !document.getElementById('forfeit').hidden,
  }));
};
const agree = async (pages) => {
  const all = await Promise.all(pages.map(outcome));
  all.forEach((x) => assert.deepEqual(x, all[0]));
  assert.equal(all[0].forfeit, false);
  pages.forEach((p) => assert.deepEqual(p.errors, []));
  return all[0];
};

// 等到指定回合可以出招時大家都出招，省下等逾時的時間；逾時代選由單元測試負責。
const playTurn = (pages, no) => Promise.all(pages.map(async (p, i) => {
  await p.waitForFunction((n) => document.getElementById('step').textContent.startsWith(`第 ${n} 回合，`), no, { timeout: 40000 });
  await p.waitForTimeout(i * 350);
  await p.click(`.choices button:nth-child(${(i % 5) + 1})`);
}));

const cases = {
  async normal(c) {
    const a = await device(c, { viewport: DESK });
    await shot(a, 'home-1920');
    const small = await device(c);
    await shot(small, 'home-360');
    const host = await open(c, '阿凱');
    assert.match(host.code, /^[2-9A-HJKMNP-Z]{4}$/);
    const b = await join(c, host.code.toLowerCase(), '小安');
    await count(host, 2);
    // 第三位手動輸入房號，並用 Enter 送出
    await a.fill('#name', '<i>米</i>');
    await a.fill('#code', ` ${host.code.toLowerCase()} `);
    await a.press('#code', 'Enter');
    await Promise.all([host, b, a].map((p) => count(p, 3)));
    assert.equal(await a.locator('#people i').count(), 0);
    assert.equal(await host.textContent('#q0'), '2 人');
    assert.ok(await b.locator('#begin').isHidden());
    await host.click('#less');
    await b.waitForFunction(() => document.getElementById('q0').textContent === '1 人');
    await shot(host, 'lobby-360');
    await shot(a, 'lobby-1920');
    await host.click('#begin');
    await Promise.all([host, b, a].map((p) => visible(p.locator('#game'))));
    const seenAt = await Promise.all([host, b, a].map(async (p, i) => {
      await p.click(`.choices button:nth-child(${i + 1})`);
      await p.waitForFunction(() => document.getElementById('step').textContent.includes('揭曉') && document.getElementById('step').textContent.includes('第 1 回合'), null, { polling: 20 });
      return Date.now();
    }));
    console.log(`  揭曉畫面最大時間差 ${Math.max(...seenAt) - Math.min(...seenAt)} 毫秒`);
    assert.match(await b.textContent('#stage'), /阿凱 選 1、小安 選 2、<i>米<\/i> 選 3/);
    await playTurn([host, b, a], 2);
    const r = await agree([host, b, a]);
    assert.deepEqual([r.a.length, r.b.length], [1, 2]);
    await host.click('#again');
    await Promise.all([host, b, a].map((p) => count(p, 3)));
    await host.click('#begin');
    await playTurn([host, b, a], 1);
    await playTurn([host, b, a], 2);
    const r2 = await agree([host, b, a]);
    assert.notEqual(r2.code, r.code);
  },

  async twelve(c) {
    const host = await open(c, '玩家零一二三四五');
    const rest = await Promise.all(Array.from({ length: 11 }, async (_, i) => {
      await new Promise((ok) => { setTimeout(ok, i * 500); });
      return join(c, host.code, `第${i + 2}位旅客朋友`, { viewport: i === 0 ? DESK : PHONE });
    }));
    const all = [host, ...rest];
    await Promise.all(all.map((p) => count(p, 12)));
    await shot(host, 'lobby12-360');
    await shot(rest[0], 'lobby12-1920');
    const extra = await join(c, host.code, '第十三人');
    await extra.waitForFunction(() => document.getElementById('toast').textContent.includes('已滿'));
    const topic = `realtime:ladderdraw:${host.code}`;
    const lobbyPeak = fake?.peak(topic);
    await host.waitForTimeout(1500);
    const startedAt = Math.floor(Date.now() / 1000);
    await host.click('#begin');
    // 真人不會同一瞬間按，錯開在 4 秒內
    await Promise.all(all.map(async (p, i) => { await p.waitForTimeout(i * 350); await p.click('.choices button:nth-child(4)'); }));
    await playTurn(all, 2);
    const r = await agree([...all, extra]);
    assert.deepEqual([r.a.length, r.b.length], [6, 6]);
    if (fake) {
      const peak = fake.peak(topic, startedAt);
      console.log(`  12 人：每 0.5 秒來 1 人時最忙 1 秒 ${lobbyPeak} 則，遊戲中最忙 1 秒 ${peak} 則，整場共 ${fake.total(topic)} 則`);
      assert.ok(peak <= 100, `遊戲中每秒 ${peak} 則，超過免費方案`);
    }
    await shot(host, 'done12-360');
  },

  async errors(c) {
    const lost = await join(c, 'ZZZ9', '迷路');
    await lost.waitForFunction(() => document.getElementById('error').textContent.includes('找不到房間 ZZZ9'), null, { timeout: 15000 });
    await lost.click('[data-act=create]');
    await visible(lost.locator('#lobby'));
    const code = await lost.textContent('#big-code');
    const dup = await join(c, code, '迷路');
    await dup.waitForFunction(() => document.getElementById('error').textContent.includes('已經有人用了'));
    await shot(dup, 'error-name-360');
    await dup.fill('#name', '找到路');
    await dup.click('[data-act=invited]');
    await count(dup, 2);
    await lost.click('#begin');
    const late = await join(c, code, '遲到');
    await late.waitForFunction(() => document.getElementById('toast').textContent.includes('已經開始'));
    assert.match(await late.textContent('#step-note'), /正在觀看/);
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
    await visible(b.locator('#game'));
    await b.click('.choices button:nth-child(5)');
    await b.waitForTimeout(500);
    await b.reload();
    await visible(b.locator('.choices button[aria-pressed=true]'));
    assert.equal(await b.textContent('.choices button[aria-pressed=true]'), '5');
    await d.net(false);
    await visible(d.locator('#banner'), 25000);
    await d.net(true);
    await d.locator('#banner').waitFor({ state: 'hidden', timeout: 25000 });
    await playTurn([host, b, d], 2);
    const r = await agree([host, b, d]);
    assert.equal(r.a.length + r.b.length, 3);
  },

  // 不經過任何服務：同一個瀏覽器的分頁互連
  async local(c) {
    const p = await device(c, { url: `${site.url}?net=local` });
    await p.fill('#name', '甲');
    await p.click('[data-act=create]');
    await count(p, 1);
    const q = await c[0].newPage();
    q.errors = [];
    await q.goto(`${site.url}?net=local&room=${await p.textContent('#big-code')}`);
    await q.fill('#name', '乙');
    await q.click('[data-act=invited]');
    await Promise.all([count(p, 2), count(q, 2)]);
    await p.click('#begin');
    await playTurn([p, q], 1);
    await playTurn([p, q], 2);
    const r = await agree([p, q]);
    assert.deepEqual([r.a.length, r.b.length], [1, 1]);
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
    await visible(b.locator('#game'));
    await b.click('.choices button:nth-child(2)');
    const t = Date.now();
    await host.close();
    await b.waitForFunction(() => document.getElementById('toast').textContent.includes('現在由你當房主'), null, { timeout: 25000 });
    console.log(`  接手花了 ${((Date.now() - t) / 1000).toFixed(1)} 秒`);
    await playTurn([b, d], 2);
    const r = await agree([b, d]);
    assert.equal(r.a.length + r.b.length, 3);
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
