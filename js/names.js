// 暱稱與項目名稱共用的清理規則：最多 8 個字，去掉控制字元，一律當純文字。
export const NAME_MAX = 8;

export function cleanName(raw) {
  const text = String(raw ?? '').slice(0, 200).normalize('NFKC').replace(/\s+/gu, ' ').replace(/\p{C}/gu, '').trim();
  const parts = typeof Intl !== 'undefined' && Intl.Segmenter
    ? Array.from(new Intl.Segmenter('zh-Hant').segment(text), (x) => x.segment)
    : Array.from(text);
  // 一個字可以疊很多附加符號，所以同時限制字數與總長度。
  return parts.slice(0, NAME_MAX).join('').slice(0, 32).trim();
}
export const nameKey = (name) => name.toLowerCase();
