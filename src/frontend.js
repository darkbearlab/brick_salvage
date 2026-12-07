// ---------- 前台介面（2026-12-07）：開機畫面、轉場、出擊簡報、戰後報告 ----------
// 只管畫面：不改任何遊戲數值。戰後報告的數字都是「看」來的（開場記一份、結束再看一次），不寫回機體或這一輪
//   boot：index.html 的 #boot，主程式第一次畫完就淡掉
//   veil：全畫面的遮幕（#veil）。veilIn(fn) = 蓋上 → 跑 fn（蓋圖很久也沒關係）→ 掀開；veilOut() = 從黑掀開（硬切換時用）
//   brief：出擊簡報卡（#brief），蓋地圖時出現、落地後幾秒淡掉；不擋操作
//   aar：每一場的戰後報告（拼裝連戰）＋這一輪的合計
import { HEADLESS } from './core.js';

const DOC = !HEADLESS && typeof document !== 'undefined';
const $ = id => DOC ? document.getElementById(id) : null;
const later = (fn, ms) => setTimeout(fn, ms);
// 等瀏覽器真的把遮幕畫出來（兩個 frame）再做重的事
const afterPaint = fn => DOC && typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => requestAnimationFrame(fn)) : fn();

// ---------- 開機 ----------
// 這個模組比 main.js 的本體先跑；main.js 同步建好主選單之後，第一個畫面出來 → 淡掉
if (DOC) afterPaint(() => {
  const b = $('boot');
  if (!b) return;
  b.classList.add('done');
  later(() => b.remove(), 700);
});

// ---------- 遮幕 ----------
const VEIL_IN = 320, VEIL_OUT = 520;
let veilBusy = false, veilT = 0;
export const veilActive = () => veilBusy;
function veilEl() { return $('veil'); }
// label：遮幕上的一行小字（例如「LOADING AREA」）
export function veilIn(fn, label = '') {
  const v = veilEl();
  if (!v) { fn?.(); return; }
  if (veilBusy) { fn?.(); return; }   // 已經蓋著（轉場裡又要轉場）：直接做，不要疊兩層
  veilBusy = true;
  clearTimeout(veilT);
  v.querySelector('b').textContent = label;
  v.className = 'in';
  veilT = later(() => afterPaint(() => {
    try { fn?.(); } finally { veilBusy = false; veilOut(); }
  }), VEIL_IN);
}
// 從蓋住的狀態掀開（沒蓋著就先瞬間蓋上再掀：硬切換的地方，例如回主選單）
export function veilOut() {
  const v = veilEl();
  if (!v || veilBusy) return;
  clearTimeout(veilT);
  if (v.className !== 'in') { v.className = 'snap'; void v.offsetWidth; }
  v.className = 'out';
  veilT = later(() => { if (!veilBusy) v.className = ''; }, VEIL_OUT);
}

// ---------- 主選單 ----------
// 回到主選單：遮幕掀開、選單的進場動畫重播
export function menuEnter(hard = true) {
  if (hard || veilEl()?.className === 'in') veilOut();   // 從戰鬥回來才從黑掀開；只是換面板就不要閃黑
  hideBrief();
  const m = $('menu');
  if (!m) return;
  m.classList.remove('enter'); void m.offsetWidth; m.classList.add('enter');
}

// 鍵盤：主選單開著（沒有面板、設定蓋在上面）時，↑ ↓ 在按鈕之間移動焦點，Enter / Space 就是瀏覽器原本的按下
const isOpen = id => { const el = $(id); return !!el && !el.classList.contains('hidden'); };
if (DOC) addEventListener('keydown', e => {
  if (e.code !== 'ArrowUp' && e.code !== 'ArrowDown') return;
  if (!isOpen('menu') || isOpen('panel') || isOpen('settings')) return;
  const list = [...$('menu').querySelectorAll('button')].filter(b => !b.disabled && b.getClientRects().length);
  if (!list.length) return;
  e.preventDefault();
  const i = list.indexOf(document.activeElement), d = e.code === 'ArrowDown' ? 1 : -1;
  list[i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length].focus();
});

// ---------- 出擊簡報 ----------
const BRIEF_HOLD = 5200;
let briefT = 0;
// html：簡報卡的內容（theseusui.js briefHtml）；run：真正開打（蓋地圖、空投）
export function deploy(html, run) {
  if (veilBusy) return false;
  const b = $('brief');
  if (b) { clearTimeout(briefT); b.innerHTML = html; b.className = 'show'; }
  veilIn(() => {
    if (b) briefT = later(() => { b.className = 'hide'; briefT = later(() => { b.className = ''; }, 600); }, BRIEF_HOLD);
    run();
  }, 'DEPLOYING');
  return true;
}
export function hideBrief() { const b = $('brief'); if (b) { clearTimeout(briefT); b.className = ''; } }

// ---------- 戰後報告（拼裝連戰）----------
// 開場：記下每個部位的耐久、每把武器的彈藥；結束：再看一次 → 差多少
// 同一輪（R 同一個物件）的每一場累加成這一輪的合計
const AAR = { R: null, cur: null, last: null, run: null };
const PARTS = ['head', 'torso', 'armL', 'armR', 'legs', 'wpnL', 'wpnR', 'backL', 'backR'];
const snapParts = m => Object.fromEntries(PARTS.filter(k => m?.parts?.[k]).map(k => [k, { hp: Math.max(0, m.parts[k].hp), max: m.parts[k].max, broken: !!m.parts[k].broken }]));
const snapAmmo = m => Object.fromEntries(Object.entries(m?.guns ?? {}).filter(([, g]) => Number.isFinite(g.max) && g.max > 0).map(([s, g]) => [s, { name: g.def?.name ?? s, ammo: g.ammo, max: g.max }]));
export function aarBegin(R, c, m) {
  if (AAR.R !== R) { AAR.R = R; AAR.run = { fights: 0, time: 0, aces: 0, grunts: 0, dmg: 0, broken: 0, shots: 0, parts: 0 }; }
  AAR.cur = { stage: R.stage, kind: c?.kind ?? null, time: 0, parts: snapParts(m), ammo: snapAmmo(m) };
  AAR.last = null;
}
export function aarTick(dt) { if (AAR.cur) AAR.cur.time += dt; }
// result 'win' / 'lose'；th = main.js 的 TH（infos 擊毀的王牌、grunts 雜魚）；got = theseus.js harvest 的結果（輸了是 null）
export function aarEnd(R, m, result, th, got) {
  const C = AAR.cur;
  if (!C || AAR.R !== R) return null;
  AAR.cur = null;
  const now = snapParts(m), ammoNow = snapAmmo(m);
  let dmg = 0, max = 0;
  const broken = [];
  for (const k in C.parts) {
    const a = C.parts[k], b = now[k];
    max += a.max;
    dmg += Math.max(0, a.hp - (b ? b.hp : 0));
    if (!a.broken && (!b || b.broken)) broken.push(k);
  }
  const ammo = [];
  for (const s in C.ammo) {
    const a = C.ammo[s], b = ammoNow[s], used = Math.max(0, a.ammo - (b ? b.ammo : a.ammo));
    if (used > 0) ammo.push({ slot: s, name: a.name, used, left: b ? b.ammo / b.max : 0 });
  }
  const r = {
    stage: C.stage, kind: C.kind, win: result === 'win', failed: !!th?.obj?.failed, time: C.time,
    aces: th?.infos?.filter(i => i.team === 'enemy').length ?? 0, grunts: th?.grunts ?? 0,
    dmg, max, broken, ammo, shots: ammo.reduce((a, q) => a + q.used, 0),
    gained: got ? R.pool.map(it => ({ kind: it.kind, id: it.id, k: it.k })) : [], offer: got ? R.offer.length : 0, scrap: got ? got.junk + got.grunts + got.reward : 0,
  };
  const S = AAR.run;
  S.fights++; S.time += r.time; S.aces += r.aces; S.grunts += r.grunts; S.dmg += r.dmg; S.broken += broken.length; S.shots += r.shots; S.parts += r.gained.length;
  AAR.last = r;
  return r;
}
// 給畫面用：這一輪最近一場的報告、這一輪的合計（不是這一輪的就是 null）
export const lastAar = R => AAR.R === R ? AAR.last : null;
export const runAar = R => AAR.R === R ? AAR.run : null;
export const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
