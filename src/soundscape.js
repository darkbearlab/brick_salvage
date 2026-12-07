// ---------- 聲音的每幀更新 + 介面音（2026-12-07）----------
// main.js 只呼叫三個：setAmbience(地圖)（跟 setSky 同一個地方）、audioTick(...)（每幀）、sting(種類)（勝利 / 敗北 / 一輪打完）
// 只有瀏覽器會載入（main.js）；無頭模擬不會碰到這裡
import { VOL, actx, setListener, setSoundEnv, sfx, unlockAudio } from './audio.js';
import { ambienceFor, tickAmbience } from './ambience.js';
import { playSting, tickMusic } from './music.js';

// 換地圖：市區 / 野外照骨架；其他地圖（試玩場、對戰場…）一層很淡的風
export function setAmbience(map) {
  setSoundEnv(map?.city ? map : null);
  ambienceFor(map?.city && map.layout ? map.layout : map ? 'arena' : null);
}
// 每幀：listener = 玩家機體（量距離）、cam = 鏡頭（左右聲道）、menu = 選單 / 整備畫面、paused
export function audioTick(dt, listener, cam, menu, paused) {
  if (!actx()) return;
  const e = cam?.matrixWorld?.elements;
  const lx = listener?.x ?? cam?.position?.x ?? 0, lz = listener?.z ?? cam?.position?.z ?? 0;
  if (e) setListener(lx, lz, e[0], e[2]); else setListener(lx, lz);
  tickAmbience(dt, menu ? 0 : paused ? 0.35 : 1);
  tickMusic(menu && VOL.menuMusic);
}
export function sting(kind) { playSting(kind); }

// ---------- 介面音 ----------
// 滑過按鈕 / 卡片：很輕的一聲（同一個按鈕不重複、最快 0.05 秒一次）；面板打開：一聲
// 第一次按鍵或點擊就解鎖 AudioContext（瀏覽器規定要使用者動作），選單音樂才放得出來
if (typeof document !== 'undefined' && document.addEventListener) {
  let lastEl = null, lastT = 0;
  const HOVER = 'button, .btn, .card, .seg button';
  document.addEventListener('pointerover', ev => {
    const el = ev.target?.closest?.(HOVER);
    if (!el || el === lastEl || el.disabled) { if (!el) lastEl = null; return; }
    lastEl = el;
    const now = performance.now();
    if (now - lastT < 50 || !actx()) return;
    lastT = now; sfx.hover();
  }, { passive: true });
  const unlock = () => unlockAudio();
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock);
  // 面板 / 選單 / 設定從隱藏變成顯示：一聲（hidden class 被拿掉）
  const watch = () => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(recs => {
      for (const r of recs) {
        const el = r.target;
        if (r.oldValue?.split(' ').includes('hidden') && !el.classList.contains('hidden')) { sfx.uiOpen(); break; }
      }
    });
    for (const id of ['panel', 'settings', 'duel', 'garage', 'lobby']) { const el = document.getElementById(id); if (el) mo.observe(el, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else setTimeout(watch, 0);
}
