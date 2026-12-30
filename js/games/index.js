// 遊戲階段的登錄處。換玩法時：在 js/games/ 寫一個新模組、加進這裡、改 DEFAULT_GAME。
//
// 模組要提供（規則部分必須是純函式，亂數只能用傳進來的 rng）：
//   id, name
//   opening                             true 表示回合 0 是開局：不出招，只公開開局亂數並承諾之後的亂數
//   turns(playerCount)                  這場有幾個回合（含開局），1 到 10
//   keyTurns(turns)                     哪些回合的亂數會決定獎項；這些回合不公開就棄權。沒提供就是每一回合
//   pickMs(turn), showMs(board)         出招限時、揭曉後展示多久（毫秒）
//   init({ players, quota, turns })     回傳起始局面
//   validMove(board, id, move)          這一招合不合法；move 是可轉成 JSON 的小物件
//   autoMove(board, id, rng)            逾時或斷線時的代選，回傳 null 表示不出招
//   apply(board, { turn, moves, rng })  全員一起揭曉後的新局面
//   finish(board, { rng, quota, players })  { dealt: { 玩家編號: 0 或 1 }, ...其他要給畫面的資料 }，數量必須符合名額
//   mount(el, api)                      畫面，回傳 { update(view), destroy() }；規則測試不會用到
import { rules } from './cats/rules.js';
import { mount } from './cats/view.js';

export const DEFAULT_GAME = rules.id;
export const GAMES = { [rules.id]: { ...rules, mount } };
