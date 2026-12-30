import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, cleanCode, isCode, isMessage, isState } from '../js/check.js';
import { world, ID } from './sim.mjs';

test('暱稱：長度上限、控制字元、組合字、空白', () => {
  assert.equal(cleanName('  小  明 '), '小 明');
  assert.equal(cleanName('一二三四五六七八九十'), '一二三四五六七八');
  assert.equal(cleanName('a\u202Eb\u0000c'), 'abc');
  assert.ok(cleanName(`a${'\u0301'.repeat(500)}`).length <= 32);
  assert.equal(cleanName(null), '');
  assert.equal(cleanName('<b>x</b>'), '<b>x</b>');
});

test('清過的暱稱再清一次不會變（否則會被別台裝置當成格式錯誤）', () => {
  for (const x of ['１２３ＡＢ', `a${'\u0301'.repeat(500)}`, '1234567 9', '👨‍👩‍👧‍👦'.repeat(9), ' \u200b ', '㍿㍿㍿㍿㍿', '\ud800abc']) {
    assert.equal(cleanName(cleanName(x)), cleanName(x), JSON.stringify(x));
  }
});

test('房號', () => {
  assert.equal(cleanCode(' ab-2ｃ '), 'AB2C');
  assert.ok(isCode('AB2C'));
  assert.ok(!isCode('AB1C') && !isCode('AB2') && !isCode(null));
});

test('格式不對的訊息一律忽略，不會丟例外', () => {
  const junk = [null, 1, 'x', [], {}, { t: 'state' }, { t: 'constructor', from: ID(0) }, { t: 'join', from: ID(0), name: ' x' },
    { t: 'join', from: ID(0), name: 'x'.repeat(9) }, { t: 'join', from: 'x', name: 'a' }, { t: 'state', from: ID(0), now: 1, s: { v: 1 } },
    { t: 'commit', from: ID(0), round: 1, turn: 0, commit: 'zz', placed: true },
    { t: 'reveal', from: ID(0), id: ID(0), round: 1, turn: 0, seal: 'a'.repeat(64), seed: 'b'.repeat(64), move: { x: 'y'.repeat(500) } }];
  junk.forEach((m) => assert.equal(isMessage(m), false, JSON.stringify(m)));
  const w = world();
  const [host] = w.party(2);
  const before = JSON.stringify(host.room.s);
  junk.forEach((m) => host.room.receive(m));
  assert.equal(JSON.stringify(host.room.s), before);
});

test('狀態檢查抓得到壞欄位', () => {
  const w = world();
  const [host] = w.party(3);
  const good = host.room.s;
  assert.ok(isState(good));
  const bad = (f) => { const s = structuredClone(good); f(s); assert.equal(isState(s), false, f.toString()); };
  bad((s) => { s.items = [{ name: '一項', count: 3 }]; });
  bad((s) => { s.items[0].name = '九個字的項目名稱啊'; });
  bad((s) => { s.items[0].count = -1; });
  bad((s) => { s.items = null; });
  bad((s) => { s.phase = 'pick'; s.items[0].name = ''; });
  bad((s) => { s.phase = 'pick'; s.items[0].count += 1; });
  bad((s) => { s.players[1].name = s.players[0].name; });
  bad((s) => { s.players[1].id = s.players[0].id; });
  bad((s) => { s.phase = 'x'; });
  bad((s) => { s.until = NaN; });
  bad((s) => { s.commits = { [ID(0)]: 5 }; });
  bad((s) => { s.log = [{}]; });
  bad((s) => { s.contributors = [ID(0), ID(0)]; });
});
