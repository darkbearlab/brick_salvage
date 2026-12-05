// ---------- 鏡頭模式 ----------
// fixed 固定：鏡頭一直在南邊往北看（原本的玩法），滑鼠游標指哪打哪
// ac    平視追尾（2026-12-05）：跟 turn 一樣用滑鼠轉，但鏡頭壓低到機體背後、幾乎平視前方（main.js AC_CAM）；地上的鎖定扇形看不到 → 改畫 FCS 框（sensors.js）
// turn  滑鼠轉向：鏡頭角度、高度不變，但會轉；游標鎖住（看不到滑鼠），左右移 = 轉鏡頭（上半身跟著轉）、上下移 = 瞄準點遠近
//       WASD 照鏡頭方向走（W = 畫面上方 = 機體正前方）；手把：右搖桿左右轉鏡頭
// yaw：鏡頭繞 Y 轉多少（0 = 固定模式的方向）。畫面方向（x 往右、y 往下）↔ 世界方向用 s2w / w2s 換
const KEY = 'bricksalvage.view';
export const view = { mode: 'fixed', yaw: 0, aimDist: 9, sens: 1, smooth: 1 };   // smooth：鏡頭緩衝 0 低 / 1 中 / 2 高
try { Object.assign(view, JSON.parse(localStorage.getItem(KEY)) ?? {}); view.yaw = 0; } catch { /* 用預設 */ }
// pref = 玩家在設定裡選的；拼裝連戰一輪中會鎖住視角（lockView），不動 pref、不存檔，離開模式就換回來（unlockView）
// 2026-12-05 固定俯視、越肩封存（程式留著）：所有模式只用平視追尾；存過的設定也一律換成它
export const LIVE_VIEWS = ['ac'];
// 舊視角（俯視、越肩）專用的畫面元素要不要放進場景：地上的鎖定扇形、立體的四角鎖定框、左右雷射瞄準線（2026-12-06 只剩平視追尾 → 全部不放）
export const OLD_VIEW_FX = LIVE_VIEWS.some(v => v !== 'ac');
if (!LIVE_VIEWS.includes(view.mode)) view.mode = LIVE_VIEWS[0];
let pref = view.mode, locked = false;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ mode: pref, sens: view.sens, smooth: view.smooth })); } catch { /* 存不了就算了 */ } };
export function setViewMode(mode) { if (locked || !LIVE_VIEWS.includes(mode)) return; view.mode = pref = mode; if (mode === 'fixed') view.yaw = 0; save(); }
export function setViewSens(v) { view.sens = v; save(); }
export function setViewSmooth(v) { view.smooth = v; save(); }
export function lockView(mode) { locked = true; view.mode = LIVE_VIEWS.includes(mode) ? mode : LIVE_VIEWS[0]; }
export function unlockView() { if (locked) { locked = false; view.mode = pref; } }
export const viewLocked = () => locked;
export const prefView = () => pref;
export const VIEW_NAMES = { fixed: '固定俯視', turn: '越肩', ac: '平視追尾' };
export const turning = () => view.mode === 'turn' || view.mode === 'ac';   // 平視追尾也是滑鼠轉向，只是鏡頭位置不同
export const flatView = () => view.mode === 'ac';
// 畫面方向 → 世界方向
export function s2w(sx, sy) { const c = Math.cos(view.yaw), s = Math.sin(view.yaw); return [sx * c + sy * s, -sx * s + sy * c]; }
// 世界方向 → 畫面方向
export function w2s(wx, wz) { const c = Math.cos(view.yaw), s = Math.sin(view.yaw); return [wx * c - wz * s, wx * s + wz * c]; }
// 鏡頭正前方（畫面上方）的世界方向
export const forward = () => s2w(0, -1);
