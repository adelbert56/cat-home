// 真瀏覽器驗收。用法：node tests/e2e.mjs [--fake] [情境名稱...]，不給名稱就同時跑全部（裝置很多，建議照 README 分批）。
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

// 房主照引導填項目：名稱、下一步、名額、下一步，再選玩法。沒指定就是快速模式
async function fillItems(p, names, mode = 'cats') {
  while (await p.locator('#item-names input').count() < names.length) await p.click('#add-item');
  for (const [i, name] of names.entries()) await p.locator('#item-names input').nth(i).fill(name);
  await p.click('#next');
  await p.click('#next');
  assert.ok(await p.locator('#modes input[value=wits]').isChecked(), '預設是鬥智模式');
  await p.check(`#modes input[value=${mode}]`);
}
async function open(ctxs, name, opt = {}) {
  const p = await device(ctxs, opt);
  await p.fill('#name', name);
  await p.click('[data-act=create]');
  await visible(p.locator('#lobby'));
  p.code = await p.textContent('#big-code');
  if (opt.items !== null) await fillItems(p, opt.items ?? ['洗碗', '倒垃圾'], opt.mode);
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
    for (const t of document.querySelectorAll('.tag:not(.off)')) {
      const r = box(t);
      if (r.left < edge[0] - 1 || r.right > edge[1] + 1 || r.top < box(world).top - 1) out.push(`名牌被切：${t.textContent}`);
    }
    for (const b of document.querySelectorAll('.acts:not([hidden]) button, .asks button, .big:not([hidden])')) {
      if (box(b).bottom > innerHeight || box(b).height < 44) out.push(`按鈕看不到或太小：${b.textContent}`);
    }
    const signs = [...document.querySelectorAll('.sign:not(.off)')];
    signs.forEach((x, i) => {
      const a = box(x);
      if (x.scrollWidth > x.clientWidth + 1) out.push(`招牌放不下：${x.textContent}`);
      if (a.left < edge[0] - 1 || a.right > edge[1] + 1) out.push(`招牌被切：${x.textContent}`);
      signs.slice(i + 1).forEach((y) => { const b = box(y); if (a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top && b.bottom > a.top) out.push(`招牌重疊：${x.textContent}、${y.textContent}`); });
      document.querySelectorAll('.tag:not(.off)').forEach((t) => { const b = box(t); if (a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1) out.push(`招牌蓋到名牌：${x.textContent}、${t.textContent}`); });
    });
    for (const x of document.querySelectorAll('.wits .strip:not([hidden]) li, .asks button, .claim')) {
      const r = box(x);
      if (x.scrollHeight > x.clientHeight + 2 || x.scrollWidth > x.clientWidth + 2) out.push(`文字放不下：${x.textContent}`);
      if (x.classList.contains('claim') && (r.left < edge[0] - 1 || r.right > edge[1] + 1)) out.push(`泡泡被切：${x.textContent}`);
    }
    if (document.querySelector('.wits') && document.documentElement.scrollHeight > innerHeight) out.push(`要捲動 ${document.documentElement.scrollHeight - innerHeight}px`);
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

// ---- 鬥智模式 ----

const NAMES = ['阿凱', '小安', '名字很長的八個字', '米米', 'Alexande', '小雨', '阿哲'];
// 每台裝置自己玩：等一段像真人的時間，再隨機按下可以按的按鈕。pace 是 [最短, 最長] 毫秒
const auto = (p, seed, pace = [300, 1200], meet = false) => p.evaluate(([n, [lo, hi], bridges]) => {
  let x = n * 7919 + 13;
  const rnd = (k) => { x = (x * 48271) % 2147483647; return x % k; };
  let key = '';
  let at = 0;
  clearInterval(window.autoplay);
  window.autoplay = setInterval(() => {
    const { phase, stage } = document.getElementById('stage').dataset;
    if (phase !== 'pick' && phase !== 'talk') return;
    const on = [...document.querySelectorAll('.asks button:enabled')];
    const big = document.querySelector('.panel .big:enabled');
    const title = document.querySelector('.msg strong').textContent;
    if (!on.length && !big) return;
    if (key !== `${stage}${title}`) { key = `${stage}${title}`; at = Date.now() + (stage === 'duel' ? 500 + rnd(1500) : lo + rnd(hi - lo)); }
    if (Date.now() < at) return;
    if (stage === 'act') { const real = bridges ? on.filter((b) => b.dataset.id.startsWith('plank')) : []; if (real.length) real[rnd(real.length)].click(); else if (on.length && rnd(8)) on[rnd(on.length)].click(); document.querySelector('.panel .big:enabled')?.click(); return; }
    if (on.length && (rnd(4) || !big)) on[rnd(on.length)].click(); else big?.click();
  }, 150);
}, [seed, pace, meet]);
// 整場每 0.3 秒量一次場景裡的文字框：重疊、超出、放不下、蓋到貓臉，以及自己的貓在不在畫面內。
// 正在移動時不量；連續兩次都有問題才算。
const inspect = (p) => p.evaluate(() => {
  let last = new Set();
  window.flaws = {};
  window.looked = 0;
  clearInterval(window.inspector);
  window.inspector = setInterval(() => {
    const root = document.querySelector('.wits');
    const stage = root?.querySelector('.stage');
    if (!stage || root.dataset.phase === 'done' || document.hidden) return;
    const moving = stage.getAnimations({ subtree: true }).some((a) => a.playState === 'running' && !a.effect.target.matches('.b, .leaf, .door, .peek, .peek img, .plank, .aim'));
    if (moving) { last = new Set(); return; }
    window.looked += 1;
    const S = stage.getBoundingClientRect();
    const box = (e) => e.getBoundingClientRect();
    const ring = stage.querySelector('.arena:not([hidden])');
    const texts = [...stage.querySelectorAll(ring ? '.arena strong, .arena b, .arena .result' : '.tag, .claim, .stamp, .sign')]
      .filter((e) => getComputedStyle(e).opacity > 0.5).map((e) => ({ e, r: box(e), t: `${e.className.split(' ')[0] || e.tagName}「${e.textContent}」` }));
    const now = new Set();
    const hit = (a, b, slack) => a.right > b.left + slack && b.right > a.left + slack && a.bottom > b.top + slack && b.bottom > a.top + slack;
    texts.forEach(({ e, r, t }, i) => {
      if (r.left < S.left - 2 || r.right > S.right + 2 || r.top < S.top - 2 || r.bottom > S.bottom + 2) { now.add(`超出畫面 ${t}`); }
      if (e.scrollWidth > e.clientWidth + 2) now.add(`放不下 ${t}`);
      texts.slice(i + 1).forEach((o) => { if (hit(r, o.r, 2)) now.add(`重疊 ${t} ${o.t}`); });
      if (e.matches('.claim, .stamp, .tag, .sign')) {
        stage.querySelectorAll('.cat .b img').forEach((img) => {
          const c = box(img);
          const face = img.src.includes('climb') ? { left: c.left + 4, right: c.right - 4, top: c.top + c.height * 0.6, bottom: c.bottom } : null;
          if (face && hit(r, face, 4)) now.add(`蓋到臉 ${t}`);
        });
      }
    });
    const inside = (e) => { const r = box(e); const x = (r.left + r.right) / 2; const y = (r.top + r.bottom) / 2; return x > S.left && x < S.right && y > S.top && y < S.bottom; };
    if (ring) {
      const [a, b] = ring.querySelectorAll('.fighter img');
      if (!inside(a) || !inside(b) || box(a).height < S.height * 0.25) now.add('對決的貓太小或不在畫面內');
    } else {
      const me = stage.querySelector('.cat.me .b img');
      if (me && !/扇門/.test(root.querySelector('.msg strong').textContent) && root.dataset.act !== 'gala' && !me.closest('.cat').style.transform.includes(', -') && !inside(me)) now.add('自己的貓不在畫面內');
    }
    now.forEach((x) => { if (last.has(x)) window.flaws[`${root.dataset.stage}/${root.dataset.phase} ${x}`] = 1; });
    last = now;
  }, 300);
});
const flaws = async (pages) => {
  const all = await Promise.all(pages.map((p) => p.evaluate(() => [window.looked, Object.keys(window.flaws ?? {})])));
  console.log(`  文字框檢查 ${all.reduce((n, [k]) => n + k, 0)} 次，問題 ${all.reduce((n, [, f]) => n + f.length, 0)} 種`);
  assert.deepEqual(all.flatMap(([, f], i) => f.map((x) => `裝置 ${i}（${pages[i].viewportSize().width}）${x}`)), []);
};
const seat = async (c, n, items, sizes = SIZES, mode = 'wits') => {
  const host = await open(c, NAMES[0], { viewport: sizes[0], items, mode });
  const pages = [host];
  for (let i = 1; i < n; i += 1) pages.push(await join(c, host.code, NAMES[i] ?? `旅客${i + 1}`, { viewport: sizes[i % sizes.length], reducedMotion: n === 2 ? 'reduce' : 'no-preference' })); // 2 人場順便測減少動態
  await Promise.all(pages.map((p) => count(p, n)));
  return pages;
};
const inStage = (p, stage, phase, timeout = 120000) => p.waitForFunction(([s, f]) => {
  const d = document.getElementById('stage').dataset;
  return d.stage === s && (!f || d.phase === f);
}, [stage, phase], { timeout, polling: 60 });
const doneCode = (p) => p.waitForFunction(() => document.getElementById('stage').dataset.phase === 'done', null, { timeout: 300000 });

// 這個時刻到了沒：at 是「階段/進行中的步驟」，has 是要出現的元素，text 是標題要有的字
const moment = ({ at, has, min = 1, text = '' }) => {
  const d = document.getElementById('stage').dataset;
  return (!at || `${d.stage}/${d.phase}` === at) && (!has || document.querySelectorAll(has).length >= min)
    && (document.querySelector('.msg strong')?.textContent ?? '').includes(text);
};
// 指定人數玩完整場；前幾台沿路檢查版面、拍下各個時刻
const wits = (n, items, pace) => async (c) => {
  const pages = await seat(c, n, items);
  const cams = pages.slice(0, 2);
  await Promise.all(pages.map(inspect));
  const label = (i) => `鬥智${n}人-${SIZES[i].width}`;
  const startedAt = Math.floor(Date.now() / 1000) + 1;
  await pages[0].click('#begin');
  const t = Date.now();
  await Promise.all(pages.map((p, i) => auto(p, i + 1, pace, n === 6))); // 6 人場要錄對決，所以盡量搭橋
  let over = false;
  const bad = [];
  const watch = async (p, i, name, ready, wait = 0, check = false) => {
    while (!over) {
      if (await p.waitForFunction(moment, ready, { timeout: 2000, polling: 50 }).then(() => true, () => false)) {
        if (wait) await p.waitForTimeout(wait);
        await shot(p, `${label(i)}-${name}`);
        if (check) await layout(p, `${label(i)} ${name}`).catch((e) => bad.push(`${e.message.split('\n')[0]} ${e.actual}`));
        return true;
      }
    }
    return false;
  };
  const jobs = cams.flatMap((p, i) => [
    watch(p, i, '1趕路', { at: 'act/pick' }, 0, true),
    watch(p, i, '2開獎時刻', { has: '.sign.lit', min: 2 }, 200),
    watch(p, i, '3許願', { at: 'wish/talk' }),
    watch(p, i, '4放話', { at: 'talk/talk', has: '.claim' }, 0, true),
    watch(p, i, '5出招', { at: 'act/pick', has: '.strip:not([hidden])' }, 0, true),
    watch(p, i, '6印章', { has: '.stamp.lie' }, 250),
    watch(p, i, '7對決', { at: 'duel/pick' }),
    watch(p, i, '8對決結果', { has: '.fighter.win' }, 100),
    watch(p, i, '8對決觀戰', { has: '.watching .fighter.win' }, 100),
    watch(p, i, '9假橋', { text: '假橋' }, 700),
  ]);
  // 錄一段 28 秒：從第一次對決前的亮招開始，中間按幾次嗆聲
  const film = async () => {
    await pages[0].waitForFunction(moment, { at: 'duel/show' }, { timeout: 200000, polling: 50 });
    const reel = await pages[0].screencast.start({ path: `${SHOTS}/${label(0)}-錄影28秒.webm`, size: PHONE });
    for (let i = 0; i < 7; i += 1) {
      await pages[0].waitForTimeout(4000);
      await pages[i % 2].evaluate((k) => document.querySelectorAll('.emotes button')[k].click(), i % 4);
    }
    await reel.dispose();
  };
  await Promise.all([...pages.map(doneCode), ...(SHOTS && n === 6 ? [film()] : [])]);
  over = true;
  console.log(`  ${n} 人：整場 ${((Date.now() - t) / 1000).toFixed(0)} 秒`);
  const got = await Promise.all(jobs);
  console.log(`  拍到的時刻：${got.filter(Boolean).length}/${got.length}`);
  assert.deepEqual(bad, []);
  await flaws(pages);
  const r = await agree(pages);
  const want = items.map((name, i) => [name, Math.floor(n / items.length) + (i < n % items.length ? 1 : 0)]).filter(([, k]) => k);
  assert.deepEqual(r.lists.map(([name, x]) => [name, x.length]), want);
  await pages[0].waitForTimeout(2500);
  await Promise.all(cams.map(async (p, i) => { p.full = true; await shot(p, `${label(i)}-10結果`); }));
  if (fake) {
    const topic = `realtime:ladderdraw:${pages[0].code}`;
    const peak = fake.peak(topic, startedAt);
    console.log(`  ${n} 人：遊戲中最忙 1 秒收發 ${peak} 則，整場 ${fake.total(topic)} 則`);
    assert.ok(peak < 100, `每秒 ${peak} 則，超過免費方案`);
  }
};

const witsCases = {
  w2: wits(2, ['頭獎', '再接再厲']),
  w3: wits(3, ['洗碗', '倒垃圾', '休息']),
  w4: wits(4, ['洗碗', '休息']),
  // 像真人的速度，用來量一場多久
  w6: wits(6, ['打掃一樓的大客廳', '負責晚餐的洗碗組', '倒垃圾與資源回收', 'WWWWMMMM', '<b>粗</b', '休息'], [3500, 7000]),
  w7: wits(7, ['頭獎', '二獎', '再接再厲']),
  w12: wits(12, ['打掃一樓的大客廳', '負責晚餐的洗碗組', '倒垃圾與資源回收', 'Alexande', '<i>&"</i', '休息']),

  // 真的用滑鼠點：公開說謊、指名停戰、悄悄話、印章、許願
  async wtalk(c) {
    const pages = await seat(c, 3, ['洗碗', '休息'], [PHONE, DESK, PHONE]);
    const [host, b, d] = pages;
    await host.click('#begin');
    const watcher = await join(c, host.code, '路人', { viewport: PHONE }); // 開始後才來，只能觀看
    const act = async (floor) => {
      await Promise.all(pages.map((p) => p.waitForFunction((f) => document.getElementById('stage').dataset.phase === 'pick' && document.querySelector('.msg strong').textContent.startsWith(`第 ${f} 層`), floor, { timeout: 60000 })));
      await Promise.all(pages.map((p) => p.click('.panel .big')));
    };
    await act(1);
    await act(2);
    await Promise.all(pages.map((p) => inStage(p, 'wish', 'talk')));
    await Promise.all(pages.map((p, i) => p.locator('.asks.wish button').nth(i % 2).click()));
    await Promise.all(pages.map((p) => inStage(p, 'talk', 'talk')));
    await shot(host, '鬥智放話-360-1公開');
    await host.getByRole('button', { name: '我要拆身邊的橋' }).click();
    await b.waitForFunction(() => [...document.querySelectorAll('.claim')].some((x) => x.textContent === '我要拆橋'), null, { timeout: 8000 });
    await shot(host, '鬥智放話-360-2悄悄話對象');
    await layout(host, '悄悄話對象');
    await host.locator('.asks.who button', { hasText: '小安' }).click();
    await shot(host, '鬥智放話-360-3悄悄話內容');
    await host.getByRole('button', { name: '你往我這邊搭橋，我們換位置' }).click();
    await b.waitForFunction(() => document.querySelector('.letters')?.textContent.includes('阿凱悄悄說：你往我這邊搭橋'), null, { timeout: 8000 });
    await shot(b, '鬥智放話-1440-收到悄悄話');
    assert.equal(await d.locator('.letters li').count(), 0);
    assert.equal(await watcher.locator('.letters li').count(), 0);
    await d.getByRole('button', { name: '和某一隻停戰' }).click();
    await shot(d, '鬥智放話-360-4指名');
    await d.locator('.asks.who button', { hasText: '小安' }).click();
    await Promise.all([d.click('.panel .big'), b.click('.panel .big').then(() => b.click('.panel .big'))]);
    await Promise.all(pages.map((p) => inStage(p, 'act', 'pick')));
    assert.match(await b.locator('.letters').textContent(), /換位置/);
    assert.match(await watcher.textContent('.msg span'), /你正在觀看/);
    await shot(watcher, '鬥智觀戰-360-出招');
    // 房主說要拆橋卻不出招：騙你的。停戰的人什麼都沒做：說話算話
    await Promise.all(pages.map((p) => p.click('.panel .big')));
    await watcher.waitForFunction(() => document.querySelectorAll('.stamp.lie').length === 1 && document.querySelectorAll('.stamp.ok').length === 1, null, { timeout: 15000, polling: 40 });
    await Promise.all([shot(host, '鬥智印章-360'), shot(b, '鬥智印章-1440'), shot(watcher, '鬥智觀戰-360-印章')]);
    await Promise.all([...pages, watcher].map(inspect));
    await Promise.all(pages.map((p, i) => auto(p, i + 5)));
    // 嗆聲：別人看得到，2 秒內不能再按；音效預設關閉，開了會記住
    await host.locator('.emotes button', { hasText: '挑釁' }).click();
    assert.equal(await host.locator('.emotes button:enabled').count(), 0);
    await b.waitForFunction(() => document.querySelector('.emo')?.textContent === '來啊', null, { timeout: 4000, polling: 50 });
    assert.equal(await watcher.locator('.emotes').isVisible(), false);
    await host.click('#sound');
    assert.equal(await host.getAttribute('[data-sound=sfx]', 'aria-checked'), 'false');
    await host.click('[data-sound=sfx]');
    await host.keyboard.press('Escape');
    assert.equal(await host.evaluate(() => localStorage.getItem('ladderdraw:sound')), 'on');
    await Promise.all([...pages, watcher].map(doneCode));
    await flaws([...pages, watcher]);
    await agree([...pages, watcher]);
    await host.waitForFunction(() => document.querySelectorAll('#wish-list li').length === 3, null, { timeout: 10000 });
    await host.click('#again');
    await count(host, 3);
    assert.ok(await host.locator('#modes input[value=wits]').isChecked());
  },

  // 放話與對決途中重新整理、斷線
  async wreconnect(c) {
    const pages = await seat(c, 4, ['洗碗', '休息'], [PHONE]);
    const [host, b, d, e] = pages;
    await host.click('#begin');
    await Promise.all(pages.map((p, i) => auto(p, i + 1, undefined, true)));
    await inStage(b, 'talk', 'talk');
    await b.reload();
    await auto(b, 21);
    await d.net(false);
    await visible(d.locator('#banner'), 25000);
    await d.waitForTimeout(3000);
    await d.net(true);
    await d.locator('#banner').waitFor({ state: 'hidden', timeout: 25000 });
    const duel = await inStage(e, 'duel', 'pick', 90000).then(() => true, () => false);
    console.log(`  對決途中重新整理：${duel ? '有測到' : '這場沒有對決'}`);
    await e.reload();
    await auto(e, 22);
    await Promise.all(pages.map(doneCode));
    await agree(pages);
  },
};
for (const stage of ['talk', 'duel']) {
  witsCases[`whost_${stage}`] = async (c) => {
    const pages = await seat(c, 4, ['洗碗', '休息'], [PHONE]);
    const [host, ...rest] = pages;
    await host.click('#begin');
    await Promise.all(pages.map((p, i) => auto(p, i + 1, undefined, true))); // 盡量搭橋，一定會有對決
    await inStage(host, stage, stage === 'talk' ? 'talk' : 'pick');
    await host.close();
    await rest[0].waitForFunction(() => document.getElementById('toast').textContent.includes('現在由你當房主'), null, { timeout: 25000 });
    await Promise.all(rest.map(doneCode));
    const r = await agree(rest);
    assert.equal(r.total, 4);
  };
}

const cases = {
  ...witsCases,
  n2: full(2, ['2/4-7', '2/8-10']),
  n3: full(3, ['洗碗', '倒垃圾', '休息']),
  n6: full(6, ['打掃一樓的大客廳', '負責晚餐的洗碗組', '倒垃圾與資源回收', 'WWWWMMMM', '<b>粗</b', '休息']),
  n7: full(7, ['頭獎', '二獎', '再接再厲']),
  n12: full(12, ['打掃一樓的大客廳', '負責晚餐的洗碗組', '倒垃圾與資源回收', 'Alexande', '<i>&"</i', '休息']),

  // 以下是快速模式與共用的流程
  // 新房間空白、三步引導、缺什麼、範本、上次的項目
  async setup(c) {
    const host = await open(c, '阿凱', { items: null });
    host.full = true;
    const guest = await join(c, host.code, '小安');
    await Promise.all([host, guest].map((p) => count(p, 2)));
    const inputs = host.locator('#item-names input');
    const wrong = () => host.locator('.wrong').allTextContents();
    const only = async (id) => assert.deepEqual([await host.locator('#next').isVisible(), await host.locator('#begin').isVisible()], [id === 'next', id === 'begin']);
    assert.deepEqual(await inputs.evaluateAll((x) => x.map((i) => [i.value, i.placeholder])), [['', '例如：洗碗'], ['', '例如：倒垃圾']]);
    // 一開始不罵人，只有一個主要按鈕；按了才把缺的標在那一格旁邊並跳過去
    assert.deepEqual(await wrong(), ['', '']);
    await only('next');
    assert.equal(await host.getByText('用上次的項目').count(), 0);
    assert.equal(await guest.textContent('#guest-title'), '房主正在設定這次要抽什麼');
    await shot(host, '設定-360-1全空白');
    await host.click('#next');
    assert.deepEqual(await wrong(), ['還沒填名稱', '還沒填名稱']);
    assert.ok(await inputs.nth(0).evaluate((x) => x === document.activeElement && x.getAttribute('aria-invalid') === 'true'));
    await inputs.nth(0).pressSequentially('掃地');
    await guest.waitForFunction(() => document.getElementById('items-view').textContent.includes('掃地'));
    assert.deepEqual(await wrong(), ['', '還沒填名稱']);
    await inputs.nth(1).fill('掃地');
    assert.deepEqual(await wrong(), ['', '和上面的項目同名，換一個']);
    await host.click('#next');
    assert.equal(await host.locator('.steps [aria-current]').textContent(), '項目');
    await shot(host, '設定-360-2有缺');
    await shot(guest, '設定-360-2其他玩家');
    await host.getByRole('button', { name: '抽獎' }).click();
    assert.deepEqual(await inputs.evaluateAll((x) => x.map((i) => i.value)), ['頭獎', '二獎', '再接再厲']);
    await inputs.nth(2).fill('謝謝<b>');
    await host.click('#next');
    await shot(host, '設定-360-3範本帶入後改名額');
    await host.click('[aria-label="二獎 減 1 人"]');
    assert.equal(await host.textContent('#count-sum'), '已分配 1 人，共 2 人，名額還少 1 個');
    // 跳到最後一步也不能開始，按鈕會帶回缺的那一步
    await host.click('[data-step="3"]');
    await only('next');
    assert.equal(await host.textContent('#next'), '名額還少 1 個，去修改');
    await host.click('#next');
    assert.equal(await host.evaluate(() => document.activeElement.closest('#item-counts') !== null), true);
    await host.click('#even');
    await host.click('#next');
    await only('begin');
    assert.equal(await host.locator('.steps .done').count(), 2);
    assert.ok(await host.locator('#begin').isEnabled());
    await shot(host, '設定-360-4可以開始');
    // QR Code 點了才放大，點外面或按 Esc 都能關
    await host.click('#open-qr');
    assert.ok(await host.locator('#qr').isVisible());
    await host.mouse.click(8, 8);
    assert.equal(await host.locator('#qr').isVisible(), false);
    await host.click('#open-qr');
    await host.keyboard.press('Escape');
    assert.equal(await host.locator('#qr').isVisible(), false);
    const asked = Date.now();
    await guest.waitForFunction(() => document.getElementById('items-view').textContent === '頭獎　1 人二獎　1 人謝謝<b>　0 人', null, { timeout: 5000, polling: 20 });
    console.log(`  項目設定完到其他玩家看到，再等了 ${Date.now() - asked} 毫秒`);
    await host.check('#modes input[value=cats]');
    await guest.waitForFunction(() => document.getElementById('mode-view').textContent.startsWith('快速模式'));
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
    await host.click('#next');
    await b.click('#my-cat');
    const free = b.locator('#cats-pick button:enabled').first();
    const cat = await free.locator('img').getAttribute('alt');
    await free.click();
    await host.waitForFunction((x) => document.querySelectorAll('#people img')[1].alt === x, cat);
    await b.click('#wardrobe form button');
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

  // 新舊版本：每個程式檔都帶版本標記；遇到別版本的房間會提示重新整理
  async version(c) {
    const files = [];
    const p = await device(c, { url: 'about:blank' });
    p.on('request', (r) => { if (/\.(m?js|css)(\?|$)/.test(r.url())) files.push(r.url().split('/ladder-game/')[1]); });
    await p.goto(`${site.url}?net=local&room=AB2C`);
    await p.fill('#name', '新來的');
    assert.ok(files.length > 15, `${files.length}`);
    assert.deepEqual(files.filter((x) => !/\?v=[0-9a-f]{10}$/.test(x)), []);
    const old = await c[0].newPage();
    await old.goto(site.url);
    await old.evaluate(() => {
      const bus = new BroadcastChannel('ladderdraw:AB2C');
      const from = '00000000000000aa';
      setInterval(() => { bus.postMessage({ ping: from }); bus.postMessage({ t: 'state', from, now: Date.now(), s: { v: 1, room: 'AB2C' } }); }, 300);
    });
    await p.click('[data-act=invited]');
    await p.waitForFunction(() => document.getElementById('wait-text').textContent.includes('請大家都重新整理'), null, { timeout: 8000 });
    assert.equal(await p.textContent('#wait-retry'), '重新整理');
    await shot(p, '版本提示-360');
    assert.deepEqual(p.errors, []);
  },

  // 單機版：斷網、3 次點擊開始、重新整理回到原局、玩完、離開後不留計時器
  async solo(c) {
    await Promise.all([['wits', 5, PHONE], ['cats', 2, { width: 1920, height: 1080 }]].map(async ([mode, rivals, viewport]) => {
      const ctx = await browser.newContext({ viewport, locale: 'zh-TW' });
      c.push(ctx);
      await ctx.addInitScript(() => {
        window.timers = new Set();
        const [set, clear] = [setInterval, clearInterval];
        window.setInterval = (...x) => { const id = set(...x); window.timers.add(id); return id; };
        window.clearInterval = (id) => { window.timers.delete(id); clear(id); };
      });
      const p = await ctx.newPage();
      p.errors = [];
      p.asked = [];
      p.on('pageerror', (e) => p.errors.push(String(e)));
      p.on('websocket', (ws) => p.asked.push(ws.url()));
      await p.goto(site.url);
      const timers = await p.evaluate(() => window.timers.size);
      await shot(p, `單機-首頁-${viewport.width}`);
      // 12 隻貓 8 個姿勢都下載完，才算可以斷網
      const ready = () => p.waitForFunction(() => new Set(performance.getEntriesByType('resource').filter((e) => /cats\/\w+-\w+\.webp/.test(e.name) && e.responseEnd > 0).map((e) => e.name)).size >= 96, null, { timeout: 20000 });
      let clicks = 0;
      const click = async (what) => { clicks += 1; await what.click(); };
      await click(p.locator('#solo'));
      await visible(p.locator('#lobby'));
      await p.waitForFunction(() => document.getElementById('count').textContent === '4 人' && !document.getElementById('begin').disabled, null, { timeout: 8000 });
      // 沒填就開始會指出缺哪裡，不會偷偷幫忙填
      assert.deepEqual(await p.locator('#item-names input').evaluateAll((x) => x.map((i) => i.value)), ['', '']);
      await ready();
      await ctx.setOffline(true);
      await p.click('#begin');
      assert.deepEqual(await p.locator('.wrong').allTextContents(), ['還沒填名稱', '還沒填名稱']);
      await click(p.getByRole('button', { name: '抽獎' }));
      assert.ok(await p.locator('#invite').isHidden() && await p.locator('#top-code').isHidden());
      await p.check(`#rivals input[value="${rivals}"]`);
      await p.check(`#modes input[value=${mode}]`);
      await count(p, rivals + 1);
      const broken = () => p.locator('img').evaluateAll((x) => x.filter((i) => i.complete && !i.naturalWidth && i.src).map((i) => i.src));
      await p.waitForTimeout(2500);
      assert.deepEqual(await broken(), []);
      // 每隻都換上自己的造型；和真人撞到的那隻除外
      assert.ok((await p.locator('#people li:not(.me) img').evaluateAll((x) => x.map((i) => i.alt))).filter((x) => ['三花貓', '黑貓', '橘貓', '眼鏡摺耳貓', '暹羅貓'].includes(x)).length >= rivals - 1);
      p.full = true;
      await shot(p, `單機-選對手-${viewport.width}`);
      p.full = false;
      assert.equal((await p.locator('#people .who').allTextContents()).filter((x) => x.startsWith('電腦')).length, rivals);
      await click(p.locator('#begin'));
      assert.equal(clicks, 3);
      const run = () => (mode === 'wits' ? auto(p, 3) : p.evaluate(() => setInterval(() => { const on = [...document.querySelectorAll('.acts:not([hidden]) button:enabled')]; if (on.length) on[Math.floor(Math.random() * on.length)].click(); document.querySelector('.big:enabled')?.click(); }, 900)));
      if (mode === 'wits') { await inspect(p); await run(); await inStage(p, 'talk', 'talk'); await shot(p, '單機-放話-360'); } else { await atFloor(p, 2); }
      // 頁面本身要連得到網站才能重新整理，回來後再斷網
      await ctx.setOffline(false);
      await p.reload();
      await p.waitForFunction(() => document.getElementById('stage').dataset.phase, null, { timeout: 15000 });
      await ready();
      await ctx.setOffline(true);
      assert.match(p.url(), /solo=1/);
      if (mode === 'wits') await inspect(p);
      await run();
      await doneCode(p);
      if (mode === 'wits') await flaws([p]);
      // 重新整理之後，電腦貓還是每一層都有出手，不是只剩真人自己走完
      const turns = await p.evaluate(() => {
        const { data } = JSON.parse(localStorage.getItem('ladderdraw:room:SOLO'));
        const ids = data.npcs.map((n) => n.id);
        return data.human.s.log.map((e) => (e.talk ? null : ids.filter((id) => e.reveals[id]).length));
      });
      const layers = turns.filter((x, i) => x !== null && i > (mode === 'wits' ? 4 : 2));
      console.log(`  ${mode} 每回合出手的電腦貓：${turns.map((x) => x ?? '話').join(' ')}`);
      assert.ok(layers.length >= 3 && turns.at(mode === 'wits' ? 5 : -1) >= 1 && layers.filter((x) => x === 0).length <= (mode === 'wits' ? 3 : 0), `${turns}`);
      // 抽獎的表情：大樓裡每一隻與結果卡都要和抽到的項目一致
      await p.waitForTimeout(400);
      const faces = await p.evaluate(() => {
        const got = Object.fromEntries([...document.querySelectorAll('#lists section')].flatMap((x) => [...x.querySelectorAll('li')].map((y) => [y.textContent.replace(/^.*（你）$/, '你'), x.querySelector('h2').textContent])));
        const pose = (img) => img.src.match(/-(\w+)\.webp/)[1];
        return { cats: [...document.querySelectorAll('.stage .cat')].map((c) => [got[c.querySelector('.tag').textContent], pose(c.querySelector('.b img'))]), mine: [got['你'], pose(document.querySelector('#mine img'))] };
      });
      assert.equal(faces.cats.length, rivals + 1);
      [...faces.cats, faces.mine].forEach(([item, pose]) => assert.equal(pose, item === '再接再厲' ? 'sad' : 'cheer', `${item} ${pose}`));
      console.log(`  ${mode} 表情：${faces.cats.map((x) => x.join(' ')).join('、')}`);
      const r = await outcome(p);
      assert.equal(r.forfeit, false);
      assert.equal(r.lists.reduce((n, [, x]) => n + x.length, 0), rivals + 1);
      assert.equal(await p.locator('#banner').isVisible(), false);
      assert.deepEqual(await broken(), []);
      await p.waitForTimeout(1500);
      p.full = true;
      await shot(p, `單機-結果-${viewport.width}`);
      p.full = false;
      await p.evaluate(() => { clearInterval(window.autoplay); clearInterval(window.inspector); });
      await p.click('#leave');
      await visible(p.locator('#home'));
      const left = await p.evaluate(() => window.timers.size);
      assert.ok(left <= timers + (mode === 'cats' ? 1 : 0), `離開後計時器 ${left}，原本 ${timers}`); // 快速模式多的 1 個是測試自己的
      assert.deepEqual([p.asked, p.errors], [[], []]);
      // 桌子收掉了，舊網址要說清楚
      await ctx.setOffline(false);
      await p.goto(`${site.url}?solo=1`);
      assert.match(await p.textContent('#error'), /已經結束/);
    }));
  },

  // 聲音：第一次來兩個都關；以前開著音效的人音樂也開，碰一下 1 秒內出聲；關閉、切分頁、情境切換；整場後節點不累積
  async sound(c) {
    const ctx = await browser.newContext({ viewport: PHONE, locale: 'zh-TW' });
    c.push(ctx);
    // 數每一個開始發聲又結束的聲音節點
    await ctx.addInitScript(() => {
      window.nodes = { started: 0, ended: 0 };
      const { start } = AudioScheduledSourceNode.prototype;
      for (const P of [AudioBufferSourceNode.prototype, OscillatorNode.prototype]) {
        const real = P.start ?? start;
        P.start = function go(...x) { window.nodes.started += 1; this.addEventListener('ended', () => { window.nodes.ended += 1; }); return real.apply(this, x); };
      }
    });
    const first = await ctx.newPage();
    await first.goto(`${site.url}?net=local`);
    assert.equal(await first.textContent('#music-cue'), '開音樂');
    assert.equal(await first.evaluate(() => document.body.dataset.sound), 'off');
    await first.evaluate(() => localStorage.setItem('ladderdraw:sound', 'on'));
    await first.close();

    const p = await ctx.newPage();
    p.errors = [];
    p.on('pageerror', (e) => p.errors.push(String(e)));
    await p.goto(`${site.url}?net=local`);
    assert.equal(await p.evaluate(() => document.body.dataset.sound), 'locked');
    assert.equal(await p.textContent('#music-cue'), '點一下畫面，音樂就開始');
    await shot(p, '聲音-360-等點一下');
    // 每 20 毫秒量一次總輸出的音量，留下時間序列
    const meter = () => p.evaluate(async () => {
      const { probe } = await import('./js/sound.js');
      window.look = () => probe();
      const hook = setInterval(() => {
        const { ctx: a, mix } = probe();
        if (!a) return;
        clearInterval(hook);
        const an = a.createAnalyser();
        an.fftSize = 2048;
        mix.connect(an);
        const d = new Float32Array(2048);
        window.levels = [];
        setInterval(() => { an.getFloatTimeDomainData(d); window.levels.push([performance.now(), Math.max(...d.map(Math.abs))]); }, 20);
      }, 5);
    });
    const loud = (from, to) => p.evaluate(([a, b]) => Math.max(0, ...window.levels.filter(([t]) => t >= a && t < b).map(([, x]) => x)), [from, to]);
    const now = () => p.evaluate(() => performance.now());
    await meter();
    let t = await now();
    await p.mouse.click(180, 5);
    await p.waitForTimeout(1300);
    const began = await p.evaluate((a) => window.levels.find(([x, v]) => x >= a && v > 0.01)?.[0] - a, t);
    assert.ok(began < 1000, `${began}`);
    assert.equal(await p.textContent('#music-cue'), '音樂播放中，點這裡關掉');
    await p.waitForTimeout(3000);
    const musicPeak = await loud(t, t + 4300);
    // 關掉音樂
    await p.click('#sound');
    await shot(p, '聲音-360-選單');
    t = await now();
    await p.click('[data-sound=music]');
    await p.waitForTimeout(1600);
    const left = await loud(t + 1000, t + 1600);
    assert.ok(left < 0.001, `關閉 1 秒後還有 ${left}`);
    assert.equal((await p.evaluate(() => window.look().stats)).live, 0);
    // 音樂關著時量每個音效
    const sfx = {};
    for (const name of ['meow', 'taunt', 'plank', 'crack', 'punch', 'door', 'tick', 'win']) {
      t = await now();
      await p.evaluate(async (x) => (await import('./js/sound.js')).play(x), name);
      await p.waitForTimeout(700);
      sfx[name] = +(await loud(t, t + 700)).toFixed(3);
    }
    await p.click('[data-sound=music]');
    await p.keyboard.press('Escape');
    // 切到別的分頁：時鐘停住，回來從同一個地方接著放
    const hide = (on) => p.evaluate((x) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => x }); document.dispatchEvent(new Event('visibilitychange')); }, on);
    await p.waitForTimeout(800);
    await hide(true);
    await p.waitForTimeout(300);
    const [stop, at] = await p.evaluate(() => [window.look().ctx.state, window.look().ctx.currentTime]);
    await p.waitForTimeout(700);
    assert.deepEqual([stop, await p.evaluate(() => window.look().ctx.currentTime)], ['suspended', at]);
    await hide(false);
    t = await now();
    await p.waitForTimeout(1000);
    assert.ok(await loud(t, t + 1000) > 0.01);
    const early = await p.evaluate(() => ({ ...window.nodes, ...window.look().stats }));

    // 玩完一場鬥智，沿路看情境
    await p.fill('#name', '甲');
    await p.click('[data-act=create]');
    await count(p, 1);
    await fillItems(p, ['甲', '乙'], 'wits');
    const q = await ctx.newPage();
    await q.goto(`${site.url}?net=local&room=${await p.textContent('#big-code')}`);
    await q.fill('#name', '乙');
    await q.click('[data-act=invited]');
    await Promise.all([count(p, 2), count(q, 2)]);
    await p.click('#begin');
    await Promise.all([auto(p, 1), auto(q, 2)]);
    await p.evaluate(() => { window.heard = {}; window.most = 0; setInterval(() => { const { stats } = window.look(); const d = document.getElementById('stage').dataset; window.heard[`${d.stage}/${d.phase}`] = stats.scene; window.most = Math.max(window.most, stats.live); }, 100); });
    await doneCode(p);
    await p.waitForTimeout(4000);
    const late = await p.evaluate(() => ({ ...window.nodes, ...window.look().stats, heard: window.heard, most: window.most }));
    assert.equal(late.heard['talk/talk'], 'tense');
    assert.equal(late.heard['act/pick'], 'play');
    assert.equal(late.scene, 'calm');
    const open = (x) => x.started - x.ended;
    console.log(`  點一下後 ${Math.round(began)} 毫秒出聲；音樂峰值 ${musicPeak.toFixed(3)}，音效峰值 ${JSON.stringify(sfx)}；發聲中的節點：開局前 ${open(early)}、整場最多 ${late.most}、結束後 ${open(late)}（整場共 ${late.started} 個）`);
    // 音樂在音效響起時會讓到四成，所以每個音效都要明顯蓋過它
    Object.entries(sfx).forEach(([name, x]) => assert.ok(x > musicPeak * 0.4 * 1.4, `${name} ${x} 太小聲`));
    assert.ok(open(late) <= 40 && late.most <= 60, JSON.stringify(late));
    await p.click('#leave');
    await p.click('#music-cue');
    await p.waitForTimeout(1500);
    assert.equal(open(await p.evaluate(() => window.nodes)), 0);
    assert.deepEqual(p.errors, []);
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
