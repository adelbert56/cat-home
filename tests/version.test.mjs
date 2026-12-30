import test from 'node:test';
import assert from 'node:assert/strict';
import { VERSION, otherVersion } from '../js/check.js';
import { readIndex, stamp } from '../scripts/stamp.mjs';
import { world, ID } from './sim.mjs';

test('index.html 的版本標記是最新的（不是的話請執行 npm run stamp）', () => {
  const html = readIndex();
  assert.equal(stamp(html), html);
  assert.equal(stamp(stamp(html)), stamp(html));
  // 每個自己的檔案都有標記，不會混到舊快取
  assert.deepEqual([...html.matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g)].map((m) => m[1]).filter((x) => !/\?v=[0-9a-f]{10}$/.test(x)), []);
  assert.ok(html.includes('"./js/games/wits/rules.js?v='));
});

for (const [label, v, newer] of [['比較新', VERSION + 1, true], ['比較舊', VERSION - 1, false]]) {
  test(`加入的房間版本${label}：提示重新整理，不會說找不到房間`, () => {
    const w = world();
    w.party(2);
    w.tamper = (m) => (m.t === 'state' ? { ...m, s: { ...m.s, v } } : m);
    const seen = [];
    const late = w.add(5, 'join', { name: '新來的' });
    late.room.onNotice = (...x) => { seen.push(x); late.room.close(); }; // 畫面收到後會離開房間
    w.run(9000);
    assert.deepEqual(seen, [['version', newer]]);
    // 開新房間剛好撞到同一個房號，換一個房號即可
    const other = w.add(6, 'create', { name: '開房的' });
    w.run(1200);
    assert.equal(other.notes[0], 'code-used');
  });
}

test('同版本或亂寫的訊息不會誤判成版本不同', () => {
  const state = (s) => ({ t: 'state', from: ID(1), now: 1, s });
  [state({ v: VERSION }), state({ v: 'x' }), state(null), state({}), { t: 'beat', from: ID(1), s: { v: 9 } }, { ...state({ v: 9 }), from: 'x' }, null]
    .forEach((m) => assert.equal(otherVersion(m), null));
  assert.equal(otherVersion(state({ v: 9 })), 9);
  // 已經在房間裡的人不受影響
  const w = world();
  const [a] = w.party(2);
  a.room.receive(state({ v: 9 }));
  w.run(500);
  assert.deepEqual([a.room.s.v, a.notes.includes('version')], [VERSION, false]);
});
