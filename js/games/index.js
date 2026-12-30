// 遊戲階段的登錄處。換玩法時：在 js/games/ 寫一個新模組、加進這裡。房主在等候室選模式。
//
// 模組要提供（規則部分必須是純函式，亂數只能用傳進來的 rng）：
//   id, name
//   opening                             true 表示回合 0 是開局：不出招，只公開開局亂數並承諾之後的亂數
//   turns(playerCount)                  這場有幾個回合（含開局），1 到 10
//   keyTurns(turns)                     哪些回合的亂數會決定獎項；這些回合不公開就棄權。沒提供就是每一回合
//   pickMs(turn, board), showMs(board)         出招限時、揭曉後展示多久（毫秒）
//   init({ players, quota, turns })     回傳起始局面
//   validMove(board, id, move)          這一招合不合法；move 是可轉成 JSON 的小物件
//   autoMove(board, id, rng)            逾時或斷線時的代選，回傳 null 表示不出招
//   apply(board, { turn, moves, rng })  全員一起揭曉後的新局面
//   finish(board, { rng, quota, players })  { dealt: { 玩家編號: 第幾項 }, ...其他要給畫面的資料 }，數量必須符合名額
//   label, about                        等候室給房主選的名稱與一句說明
//   以下可省略，鬥智模式才用到：
//   step(board)                         這一回合怎麼進行，欄位說明在 fair.js 的 stepOf()
//   ended(board)                        回合數不固定時，什麼時候算結束
//   validTalk(board, id, body), hear(board, talk)   公開說話的回合：檢查內容、收進局面
//   validWhisper(board, w), whispers    悄悄話的內容檢查；whispers 為 true 時開局會交換公鑰
//   awards(events, players)              賽後頒獎，回傳 [{ title, who, text }]
//   paced                               true 表示訊息照時段輪流送，互動多的玩法用
//   結果的表情（高興或難過）一律用 mood.js 的 feeling()，不要各自判斷
//   mount(el, api)                      畫面，回傳 { update(view), destroy() }；規則測試不會用到
import { rules } from './cats/rules.js';
import { mount } from './cats/view.js';
import { awards, rules as wits } from './wits/rules.js';
import { mount as mountWits } from './wits/view.js';

export const DEFAULT_GAME = wits.id;
export const GAMES = {
  [wits.id]: { ...wits, awards, mount: mountWits, label: '鬥智模式', about: '第 2 層走完就開獎，之後放話、騙人、猜拳搶門。約 3 分鐘。' },
  [rules.id]: { ...rules, mount, label: '快速模式', about: '每層暗中出一招，最後才開獎，不用說話。約 2 分鐘。' },
};
