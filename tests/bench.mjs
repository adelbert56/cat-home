// 量幀率：6 人局（替身），房主頁面模擬 4 倍 CPU 降速，分階段記下每一幀的間隔。
// 用法：node tests/bench.mjs [要量的專案資料夾]，預設是目前這一份。結果只用來比較改前改後。
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { fakeRealtime } from './fake-realtime.mjs';

const root = resolve(process.argv[2] ?? '.');
const { serve } = await import(pathToFileURL(join(root, 'scripts/serve.mjs')));
const site = await serve(0);
const fake = fakeRealtime();
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const pages = [];
for (let i = 0; i < 6; i += 1) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'zh-TW' });
  await fake.attach(ctx);
  const p = await ctx.newPage();
  await p.goto(i ? `${site.url}?room=${pages.code}` : site.url);
  await p.fill('#name', `玩家${i}`);
  await p.click(i ? '[data-act=invited]' : '[data-act=create]');
  await p.waitForFunction(() => !document.getElementById('lobby').hidden);
  if (!i) {
    pages.code = await p.textContent('#big-code');
    await p.locator('#item-names input').nth(0).fill('洗碗');
    await p.locator('#item-names input').nth(1).fill('休息');
    for (let k = 0; k < 2; k += 1) await p.locator('#next:visible, [data-panel]:not([hidden]) [data-go]').first().click();
  }
  pages.push(p);
}
await pages[0].waitForFunction(() => document.getElementById('count').textContent === '6 人');
const cdp = await pages[0].context().newCDPSession(pages[0]);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await pages[0].evaluate(() => {
  window.frames6 = {};
  let last = performance.now();
  const step = (t) => {
    const { phase, stage } = document.getElementById('stage').dataset;
    const key = phase === 'show' ? '演出' : stage === 'duel' ? '對決' : '等待操作';
    if (phase && phase !== 'done') (window.frames6[key] ??= []).push(t - last);
    last = t;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
});
await cdp.send('Performance.enable');
const busy = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])).TaskDuration;
await pages[0].click('#begin');
const from = [Date.now(), await busy()];
// 每台都搭橋（一定有對決），節奏固定，兩個版本做一樣的事
await Promise.all(pages.map((p, i) => p.evaluate((n) => {
  let key = '';
  let at = 0;
  setInterval(() => {
    const { phase, stage } = document.getElementById('stage').dataset;
    if (phase !== 'pick' && phase !== 'talk') return;
    const now = `${stage}${document.querySelector('.msg strong').textContent}`;
    if (key !== now) { key = now; at = Date.now() + 2500 + n * 200; }
    if (Date.now() < at) return;
    if (stage === 'duel') document.querySelectorAll('.asks button:enabled')[n % 6]?.click();
    if (stage === 'talk' && n % 2) document.querySelector('.asks.talk button:enabled')?.click();
    if (stage === 'act') document.querySelector(`[data-id="plank${n % 2 ? 1 : -1}"]:enabled`)?.click();
    document.querySelector('.panel .big:enabled')?.click();
  }, 200);
}, i)));
await pages[0].waitForFunction(() => document.getElementById('stage').dataset.phase === 'done', null, { timeout: 240000 });
const cpu = (100 * (await busy() - from[1])) / ((Date.now() - from[0]) / 1000);
const all = await pages[0].evaluate(() => window.frames6);
for (const [key, list] of Object.entries(all)) {
  const sorted = [...list].sort((a, b) => a - b);
  const mean = list.reduce((a, b) => a + b, 0) / list.length;
  const slow = list.filter((x) => x > 34).length;
  console.log(`${key}：平均 ${(1000 / mean).toFixed(1)} 幀，95% 的幀在 ${sorted[Math.floor(sorted.length * 0.95)].toFixed(1)} 毫秒內，超過 34 毫秒的占 ${((100 * slow) / list.length).toFixed(1)}%（${list.length} 幀）`);
}
console.log(`主執行緒忙碌時間：${cpu.toFixed(1)}%（降速 4 倍後）`);
await browser.close();
site.close();
