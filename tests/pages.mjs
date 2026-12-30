// 量首頁、設定、等候室、結果的頁高與版面，並在四種寬度截圖。
// 用法：node tests/pages.mjs <人數> [專案資料夾] [截圖檔名前綴]，截圖放 SHOTS 資料夾。
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { fakeRealtime } from './fake-realtime.mjs';

const N = Number(process.argv[2] ?? 6);
const root = resolve(process.argv[3] ?? '.');
const tag = process.argv[4] ?? '改後';
const { SHOTS } = process.env;
const WIDTHS = [[360, 800], [768, 1024], [1440, 900], [1920, 1080]];
const NAMES = ['阿凱', '小安', '名字很長的八個字', '米米', 'Alexande', '小雨', '阿哲', 'WWWWMMMM'];
const { serve } = await import(pathToFileURL(join(root, 'scripts/serve.mjs')));
const site = await serve(0);
const fake = fakeRealtime();
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const flaws = [];
const heights = [];

// 文字被截斷、超出畫面、互相重疊、按鈕太小、文字對比不足
const check = () => {
  const out = [];
  const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr, .stage');
  const leaf = [...document.querySelectorAll('body *')].filter((e) => shown(e) && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()));
  const area = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const name = (e) => `${e.tagName.toLowerCase()}「${e.textContent.trim().slice(0, 14)}」`;
  const floats = (e) => e.closest('.actions, dialog, .toast, [popover]');
  const list = leaf.map((e) => ({ e, r: area(e) })).filter(({ r }) => r.width > 0);
  list.forEach(({ e, r }, i) => {
    if (r.left < -1 || r.right > innerWidth + 1) out.push(`超出 ${name(e)}`);
    if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline') out.push(`截斷 ${name(e)}`);
    list.slice(i + 1).forEach((o) => {
      if (e.contains(o.e) || o.e.contains(e) || floats(e) !== floats(o.e)) return;
      if (r.right > o.r.left + 2 && o.r.right > r.left + 2 && r.bottom > o.r.top + 4 && o.r.bottom > r.top + 4) out.push(`重疊 ${name(e)} ${name(o.e)}`);
    });
    const lum = (c) => { const [a, b, d] = c.map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * d; };
    const rgb = (s) => s.match(/[\d.]+/g).map(Number);
    let p = e;
    while (p && (rgb(getComputedStyle(p).backgroundColor)[3] === 0)) p = p.parentElement;
    const s = getComputedStyle(e);
    if (p && !e.closest(':disabled')) {
      const [x, y] = [lum(rgb(s.color)), lum(rgb(getComputedStyle(p).backgroundColor))].sort((a, b) => b - a);
      const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && s.fontWeight >= 700);
      if ((x + 0.05) / (y + 0.05) < (big ? 3 : 4.5)) out.push(`對比 ${((x + 0.05) / (y + 0.05)).toFixed(2)} ${name(e)}`);
    }
  });
  const head = document.getElementById('crowd-title');
  if (shown(head)) document.querySelectorAll('#people img').forEach((c) => { const a = area(head); const r = c.getBoundingClientRect(); if (r.top < a.bottom && r.left < a.right) out.push(`貓碰到標題 ${Math.round(a.bottom - r.top)}px`); });
  document.querySelectorAll('button, summary, input:not([type=radio])').forEach((b) => { if (shown(b)) { const r = b.getBoundingClientRect(); if (r.height < 43.5 || r.width < 43.5) out.push(`太小 ${Math.round(r.width)}x${Math.round(r.height)} ${b.textContent.trim() || b.id}`); } });
  if (document.documentElement.scrollWidth > innerWidth) out.push('水平捲動');
  return [...new Set(out)];
};
async function snap(p, name, widths = WIDTHS) {
  for (const [width, height] of widths) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(350);
    const h = await p.evaluate(() => document.documentElement.scrollHeight);
    if (width === 360) heights.push(`${name} ${h}`);
    (await p.evaluate(check)).forEach((x) => flaws.push(`${name} ${width}：${x}`));
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/${tag}-${N}人-${name}-${width}.png`, fullPage: true });
  }
  await p.setViewportSize({ width: 360, height: 800 });
}
async function device(url = site.url) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'zh-TW' });
  await fake.attach(ctx);
  const p = await ctx.newPage();
  await p.goto(url);
  return p;
}
const next = (p) => p.locator('#next:visible, [data-panel]:not([hidden]) [data-go]').first().click();

const host = await device();
await snap(host, '首頁');
await host.click('#solo');
await host.waitForFunction(() => document.getElementById('count').textContent === '4 人' && !document.getElementById('lobby').hidden);
await snap(host, '單機選對手');
await host.click('#sound');
await snap(host, '聲音選單');
await host.keyboard.press('Escape');
await host.click('#leave');
await host.fill('#name', NAMES[0]);
await host.click('[data-act=create]');
await host.waitForFunction(() => !document.getElementById('lobby').hidden);
const code = await host.textContent('#big-code');
await snap(host, '設定1空白');
const pages = [host];
for (let i = 1; i < N; i += 1) {
  const p = await device(`${site.url}?room=${code}`);
  if (i === 1) await snap(p, '受邀首頁');
  await p.fill('#name', NAMES[i] ?? `旅客${i + 1}`);
  await p.click('[data-act=invited]');
  await p.waitForFunction(() => !document.getElementById('lobby').hidden);
  pages.push(p);
}
await host.waitForFunction((n) => document.getElementById('count').textContent === `${n} 人`, N);
const items = N > 2 ? ['打掃一樓的大客廳', '負責晚餐的洗碗組', 'WWWWMMMM'] : ['洗碗', '休息'];
while (await host.locator('#item-names input').count() < items.length) await host.click('#add-item');
for (const [i, x] of items.entries()) await host.locator('#item-names input').nth(i).fill(x);
await snap(host, '設定1填好');
await next(host);
await snap(host, '設定2名額');
await next(host);
await snap(host, '等候室房主');
await snap(pages[1], '等候室來賓');
await host.click('#begin');
await Promise.all(pages.map((p, i) => p.evaluate((n) => {
  let x = n * 7919 + 13;
  const rnd = (k) => { x = (x * 48271) % 2147483647; return x % k; };
  setInterval(() => {
    const { phase, stage } = document.getElementById('stage').dataset;
    if (phase !== 'pick' && phase !== 'talk') return;
    const on = [...document.querySelectorAll('.asks button:enabled')];
    if (on.length && (stage !== 'act' || rnd(6))) on[rnd(on.length)].click();
    document.querySelector('.panel .big:enabled')?.click();
  }, 400);
}, i + 1)));
await Promise.all([host, pages[1]].map((p) => p.waitForFunction(() => document.getElementById('stage').dataset.phase === 'done', null, { timeout: 300000 })));
await host.waitForTimeout(3500);
await snap(host, '結果房主');
await snap(pages[1], '結果來賓');
console.log(`${tag} ${N} 人，360x800 的頁高：${heights.join('、')}`);
console.log(`${tag} ${N} 人，版面問題 ${flaws.length} 個${flaws.length ? `\n  ${flaws.slice(0, 40).join('\n  ')}` : ''}`);
await browser.close();
site.close();
process.exitCode = flaws.length ? 1 : 0;
