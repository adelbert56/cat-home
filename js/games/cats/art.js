// 貓與道具的圖。順序就是玩家資料裡的 cat 編號，不可任意調換。
const DIR = 'assets/cats/';
export const CATS = [
  ['orange', '橘貓'], ['black', '黑貓'], ['calico', '三花貓'], ['grey', '長毛灰貓'], ['siamese', '暹羅貓'], ['white', '草帽白貓'],
  ['tuxedo', '賓士貓'], ['bengal', '豹紋貓'], ['blue', '藍貓'], ['fold', '眼鏡摺耳貓'], ['choco', '雨帽巧克力貓'], ['stripe', '條紋衫貓'],
];
export const catImage = (cat, pose) => `${DIR}${CATS[cat][0]}-${pose}.webp`;
export const propImage = (name) => `${DIR}${name}.webp`;

const loaded = new Map();
export function preload(cats) {
  fetchAll([...cats.flatMap((c) => ['climb', 'walk', 'sleep', 'cheer'].map((p) => catImage(c, p))),
    ...['building', 'plank', 'saw', 'fish', 'mask', 'lantern'].map(propImage)]);
}
// 鬥智模式才用得到的姿勢，開始玩之後才下載。
export const preloadMoods = (cats) => fetchAll(cats.flatMap((c) => ['punch', 'shock', 'smug', 'sad'].map((p) => catImage(c, p))));
function fetchAll(list) {
  for (const src of list) if (!loaded.has(src)) { const i = new Image(); i.src = src; loaded.set(src, i); }
}
