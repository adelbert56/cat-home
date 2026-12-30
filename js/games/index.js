// 遊戲階段的登錄處。換玩法時：在 js/games/ 寫一個新模組、加進這裡、改 DEFAULT_GAME。
//
// 模組要提供（規則部分必須是純函式，亂數只能用傳進來的 rng）：
//   id, name
//   turns(playerCount)                  這場有幾個回合，1 到 10
//   pickMs, showMs                      每回合暗中出招的時間、揭曉後展示的時間（毫秒）
//   init({ players, quota, turns })     回傳起始局面
//   validMove(board, id, move)          這一招合不合法；move 是可轉成 JSON 的小物件
//   autoMove(board, id, rng)            逾時或斷線時由系統代選
//   apply(board, { turn, moves, rng })  全員一起揭曉後的新局面
//   finish(board, { rng, quota, players })  { 玩家編號: 0 或 1 }，數量必須符合名額
//   mount(el, api)                      畫面，回傳 { update(view), destroy() }；規則測試不會用到
import { placeholder } from './placeholder.js';

export const DEFAULT_GAME = placeholder.id;
export const GAMES = { [placeholder.id]: placeholder };
