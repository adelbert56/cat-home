// 開獎項目的規則：2 到 6 項，名稱不可空白或重複，名額合計等於人數，至少 2 項有名額。
import { cleanName, nameKey } from './names.js';

export const MIN_ITEMS = 2;
export const MAX_ITEMS = 6;

export const evenCounts = (people, kinds) => Array.from({ length: kinds }, (_, i) => Math.floor(people / kinds) + (i < people % kinds ? 1 : 0));

export const blankItems = (people, names = ['', '']) => {
  const counts = evenCounts(people, names.length);
  return names.map((name, i) => ({ name: cleanName(name), count: counts[i] }));
};

/** 還缺什麼。每筆 { text, step, index }：step 1 是名稱、2 是名額，index 是要跳過去的那一格。沒缺就是空陣列。 */
export function itemProblems(items, people) {
  const out = [];
  const seen = new Map();
  items.forEach(({ name }, index) => {
    if (!name) out.push({ text: `第 ${index + 1} 項還沒填名稱`, step: 1, index });
    else if (seen.has(nameKey(name))) out.push({ text: `第 ${index + 1} 項和第 ${seen.get(nameKey(name)) + 1} 項同名`, step: 1, index });
    else seen.set(nameKey(name), index);
  });
  const sum = items.reduce((a, x) => a + x.count, 0);
  if (sum < people) out.push({ text: `名額還少 ${people - sum} 個`, step: 2, index: 0 });
  else if (sum > people) out.push({ text: `名額多了 ${sum - people} 個`, step: 2, index: items.findIndex((x) => x.count > 0) });
  else if (people >= 2 && items.filter((x) => x.count > 0).length < 2) out.push({ text: '至少要有 2 項的名額大於 0', step: 2, index: items.findIndex((x) => x.count === 0) });
  return out;
}

export function isItems(items) {
  return Array.isArray(items) && items.length >= MIN_ITEMS && items.length <= MAX_ITEMS
    && items.every((x) => x !== null && typeof x === 'object' && typeof x.name === 'string' && cleanName(x.name) === x.name
      && Number.isInteger(x.count) && x.count >= 0 && x.count <= 12);
}
