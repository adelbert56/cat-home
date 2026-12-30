import test from 'node:test';
import assert from 'node:assert/strict';
import { feeling, isConsolation, isRaffle, wishLine } from '../js/games/mood.js';
import { CHARACTERS, wish } from '../js/solo/npc.js';
import { makeRng } from '../js/fair.js';

const items = (...names) => names.map((name) => ({ name, count: 1 }));
const RAFFLE = items('頭獎', '二獎', '再接再厲');
const CHORES = items('洗碗', '倒垃圾', '休息');
const face = (...x) => feeling(...x).mood;

test('分得出抽獎：有「獎」字或有安慰項目；沒有名額的項目不算', () => {
  assert.ok(isRaffle(RAFFLE) && isRaffle(items('電影票', '銘謝惠顧')) && isRaffle(items('頭獎', '二獎')));
  assert.ok(!isRaffle(CHORES) && !isRaffle(items('A 組', 'B 組')));
  assert.ok(!isRaffle([{ name: '頭獎', count: 0 }, ...CHORES]));
  ['再接再厲', '銘謝惠顧', '謝謝參加', '沒中', '沒中獎', '槓龜'].forEach((x) => assert.ok(isConsolation(x), x));
  ['頭獎', '二獎', '安慰獎', '參加獎', '洗碗'].forEach((x) => assert.ok(!isConsolation(x), x));
});

test('抽獎有安慰項目：中獎就高興、抽到安慰就難過，和許願無關', () => {
  for (const w of [-1, 0, 1, 2]) assert.deepEqual([0, 1, 2].map((k) => face(RAFFLE, k, w)), ['cheer', 'cheer', 'sad'], `許願 ${w}`);
  // 使用者回報的兩種情況
  assert.equal(face(RAFFLE, 1, 0), 'cheer'); // 抽到二獎但許的是頭獎
  assert.equal(face(RAFFLE, 2, 2), 'sad'); // 許了再接再厲也真的抽到
  assert.equal(face(items('電影票', '謝謝參加'), 0), 'cheer');
});

test('只有獎項、沒有安慰項目：全部高興', () => {
  const all = items('頭獎', '二獎', '三獎');
  for (const w of [-1, 0, 1, 2]) assert.deepEqual([0, 1, 2].map((k) => face(all, k, w)), ['cheer', 'cheer', 'cheer']);
});

test('分工與分組：如願高興、落空難過，沒許願算高興', () => {
  assert.deepEqual([face(CHORES, 2, 2), face(CHORES, 0, 2), face(CHORES, 0, -1), face(CHORES, 0)], ['cheer', 'sad', 'cheer', 'cheer']);
  assert.equal(face(items('A 組', 'B 組'), 1, 0), 'sad');
});

test('棄權難過；觀戰的人沒有抽，算高興', () => {
  assert.equal(face(RAFFLE, undefined, 0, { forfeit: true }), 'sad');
  assert.equal(face(CHORES, undefined, -1), 'cheer');
});

test('文字不和表情打架：高興時不說落空，難過時不說如願', () => {
  assert.equal(feeling(RAFFLE, 1, 0).note, '差一點就是「頭獎」');
  assert.equal(feeling(RAFFLE, 0, 1).note, '原本許的是「二獎」');
  for (const list of [RAFFLE, CHORES, items('頭獎', '二獎')]) {
    for (const k of [0, 1, list.length - 1]) {
      for (let w = -1; w < list.length; w += 1) {
        const f = feeling(list, k, w);
        const text = `${f.label}${f.note}${w >= 0 ? wishLine(list, k, w) : ''}`;
        assert.ok(!(f.mood === 'cheer' ? /落空|擦身/ : /如願/).test(text), `${f.mood}：${text}`);
        if (f.party) assert.equal(f.mood, 'cheer');
      }
    }
  }
});

test('電腦貓許願：抽獎時不許安慰項目，越前面的獎越想要；沒有獎時照原本', () => {
  const count = (list, doors) => {
    const seen = list.map(() => 0);
    for (const who of CHARACTERS) {
      const rng = makeRng(`wish${who.id}`);
      for (let i = 0; i < 300; i += 1) { const w = wish({ items: list, board: { doors } }, { who }, rng); if (w >= 0) seen[w] += 1; }
    }
    return seen;
  };
  const [first, second, none] = count(RAFFLE, [0, 1, 2, 2, 2]);
  assert.equal(none, 0);
  assert.ok(first > second && second > 100, `${first} ${second}`);
  assert.equal(count(RAFFLE, [1, 2, 2])[0], 0); // 沒有這扇門就不能許
  assert.ok(count(CHORES, [0, 1, 2]).every((x) => x > 100));
  assert.ok(count(RAFFLE, [2, 2])[2] > 0); // 沒有獎可許，照原本規則
});
