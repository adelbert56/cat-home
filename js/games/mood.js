// 抽完之後貓該高興還是難過。鬥智、快速、線上、單機與結果卡都用這一份，畫面才不會互相矛盾。
const CONSOLATION = /再接再厲|再接再勵|銘謝惠顧|謝謝惠顧|謝謝參加|感謝參加|沒中|未中|沒獎|無獎|槓龜|下次再來/;

export const isConsolation = (name) => CONSOLATION.test(name);
/** 這場是不是抽獎：有「獎」字，或有安慰項目。只看有名額的項目。 */
export const isRaffle = (items) => items.some((x) => x.count > 0 && (x.name.includes('獎') || isConsolation(x.name)));

/**
 * items 是全部項目，k 是抽到第幾項（沒有就是 undefined），wish 是許願的項目（-1 是沒許願或隨緣）。
 * 回傳 { mood, wished, party, label, note }：
 *   mood   cheer 或 sad
 *   wished 有沒有如願；party 要不要撒紙花
 *   label、note 給結果卡的文字，語氣一定和表情一致
 */
export function feeling(items, k, wish = -1, { forfeit = false } = {}) {
  if (k === undefined) return { mood: forfeit ? 'sad' : 'cheer', wished: false, party: false, label: '', note: '' };
  const wished = wish === k;
  const missed = wish >= 0 && !wished;
  if (!isRaffle(items)) {
    return { mood: missed ? 'sad' : 'cheer', wished, party: wished, label: wished ? '如願抽到' : '你抽到', note: missed ? `許的是「${items[wish].name}」` : '' };
  }
  // 抽獎看的是有沒有中獎，和許願無關
  if (isConsolation(items[k].name)) return { mood: 'sad', wished, party: false, label: '你抽到', note: missed && !isConsolation(items[wish].name) ? `和「${items[wish].name}」擦身而過` : '' };
  const note = !missed || isConsolation(items[wish].name) ? '' : wish < k ? `差一點就是「${items[wish].name}」` : `原本許的是「${items[wish].name}」`;
  return { mood: 'cheer', wished, party: true, label: wished ? '如願抽到' : '你抽到', note };
}

/** 許願清單的一行。抽到別的獎不說「落空」，免得和高興的貓打架。 */
export function wishLine(items, k, wish) {
  const { mood, wished } = feeling(items, k, wish);
  const want = `想要「${items[wish].name}」`;
  if (wished) return `${want}，${mood === 'sad' ? '真的抽到了' : '如願'}`;
  return mood === 'cheer' && k !== undefined ? `${want}，抽到「${items[k].name}」` : `${want}，落空`;
}
