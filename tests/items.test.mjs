import test from 'node:test';
import assert from 'node:assert/strict';
import { blankItems, evenCounts, itemProblems, isItems } from '../js/items.js';
import { rules } from '../js/games/cats/rules.js';
import { world } from './sim.mjs';

const texts = (items, n) => itemProblems(items, n).map((p) => p.text);
const make = (names, counts) => names.map((name, i) => ({ name, count: counts[i] }));

test('平均分配：餘數給前面的項目；人比項目少時有 0', () => {
  assert.deepEqual(evenCounts(7, 3), [3, 2, 2]);
  assert.deepEqual(evenCounts(2, 6), [1, 1, 0, 0, 0, 0]);
  for (let n = 0; n <= 12; n += 1) for (let k = 2; k <= 6; k += 1) assert.equal(evenCounts(n, k).reduce((a, b) => a + b), n);
});

test('缺什麼要寫清楚，並指到那一格', () => {
  assert.deepEqual(texts(blankItems(2), 2), ['第 1 項還沒填名稱', '第 2 項還沒填名稱']);
  assert.deepEqual(itemProblems(make(['洗碗', ''], [1, 1]), 2), [{ text: '第 2 項還沒填名稱', step: 1, index: 1 }]);
  assert.deepEqual(texts(make(['A', 'a'], [1, 1]), 2), ['第 2 項和第 1 項同名']);
  assert.deepEqual(texts(make(['A', 'B'], [1, 1]), 3), ['名額還少 1 個']);
  assert.deepEqual(texts(make(['A', 'B'], [3, 2]), 3), ['名額多了 2 個']);
  assert.deepEqual(texts(make(['A', 'B', 'C'], [3, 0, 0]), 3), ['至少要有 2 項的名額大於 0']);
  assert.deepEqual(texts(make(['A', 'B', 'C'], [2, 1, 0]), 3), []);
});

test('項目格式：2 到 6 項、最多 8 個字、HTML 符號當純文字', () => {
  assert.ok(isItems(make(['<b>&"</b', '八個字的項目名稱'], [1, 1])));
  assert.ok(!isItems(make(['A'], [2])) && !isItems(make([...'ABCDEFG'], Array(7).fill(1))));
  assert.ok(!isItems(make(['九個字的項目名稱啊', 'B'], [1, 1])) && !isItems([null, null]) && !isItems('x'));
});

test('新房間是 2 個空白項目，不能開始；其他人即時看得到，只有房主能改', () => {
  const w = world({ rules });
  const all = w.party(2, { items: null });
  const [host, guest] = all.map((x) => x.room);
  assert.deepEqual(host.s.items, [{ name: '', count: 1 }, { name: '', count: 1 }]);
  assert.equal(host.begin(), false);
  host.renameItem(0, ' 洗碗 ');
  w.run(500);
  assert.equal(guest.s.items[0].name, '洗碗');
  assert.equal(host.begin(), false);
  guest.renameItem(1, '搗亂');
  guest.useItems(['x', 'y']);
  assert.equal(guest.s.items[1].name, '');
  host.renameItem(1, '倒垃圾');
  assert.equal(host.begin(), true);
  host.renameItem(1, '來不及改');
  assert.equal(host.s.items[1].name, '倒垃圾');
});

test('新增、刪除、範本：項數限制與名額', () => {
  const w = world({ rules });
  const [{ room }] = w.party(5, { items: null });
  room.removeItem(0);
  assert.equal(room.s.items.length, 2);
  for (let i = 0; i < 9; i += 1) room.addItem();
  assert.deepEqual(room.s.items.map((x) => x.count), [1, 1, 1, 1, 1, 0]);
  room.useItems(['洗碗', '倒垃圾', '休息']);
  assert.deepEqual(room.s.items, make(['洗碗', '倒垃圾', '休息'], [2, 2, 1]));
  room.setCount(2, 3);
  room.removeItem(0);
  assert.deepEqual(room.s.items, make(['倒垃圾', '休息'], [2, 3]));
  assert.deepEqual(room.problems(), []);
});

for (const [n, names] of [[2, ['甲', '乙', '丙', '丁', '戊', '己']], [7, ['洗碗', '倒垃圾', '休息']], [12, ['<b>粗</b>', '八個字的項目名稱', 'C', 'D', 'E', 'F']]]) {
  test(`${n} 人抽 ${names.length} 項：走完整場，每項人數正確`, () => {
    const w = world({ rules });
    const all = w.party(n, { items: names });
    assert.ok(all[0].room.begin());
    w.done();
    const { prizes } = all[n - 1].room.result.outcome;
    names.forEach((_, k) => assert.equal(Object.values(prizes).filter((p) => p === k).length, evenCounts(n, names.length)[k]));
    all.forEach((x) => assert.equal(x.room.fault, null));
  });
}

test('房主在設定途中消失：接手的人拿到同樣的項目，可以繼續改', () => {
  const w = world({ rules });
  const all = w.party(3, { items: null });
  all[0].room.useItems(['頭獎', '二獎', '再接再厲']);
  all[0].room.setCount(0, 0);
  w.run(500);
  const before = structuredClone(all[1].room.s.items);
  w.kill(all[0]);
  w.until(() => all[1].room.isHost(), 20000);
  assert.deepEqual(all[1].room.s.items, before);
  all[1].room.renameItem(0, '特獎');
  w.run(500);
  assert.equal(all[2].room.s.items[0].name, '特獎');
});
