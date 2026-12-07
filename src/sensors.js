// ---------- 頭部感測：鎖定 ----------
// 視野一律 360°、不限距離：敵機永遠看得到（沒有視野外、雷達光點這些）
// 頭只決定鎖定：準星附近（上半身正前方 ±lockArc/2 或離準星 2.5 格內）、在鎖定距離內、射線沒被牆擋的敵機會慢慢鎖上
//   鎖定時間、同時鎖幾台、鎖定距離、鎖定角度看頭；鎖上的目標給飛彈追蹤用（垂直飛彈一定要鎖定）
//   只有準備中的武器有飛彈時才會開始鎖定（Q / E 架起飛彈）
//   長距鎖定頭（radarLock）：鎖定距離最長；2026-11-28 起跟其他頭一樣要看得到才鎖得到（radarLock 只剩敵情：鎖定範圍內看不到的敵人也標出來）
//   頭被打掉：還是能鎖，只是鎖定距離剩 45%、時間 ×2.2、只能鎖 1 台、不能隔牆鎖
import * as THREE from 'three';
import { G, HEADLESS, addMat, angleDiff, camera, scene } from './core.js';
import { rayBlock } from './arena.js';
import { OLD_VIEW_FX } from './camview.js';
import { lensNdc } from './lens.js';
import { wantsLock } from './mech.js';
import { burnLockK } from './status.js';
import { BAL } from './parts.js';

export const sensors = { locks: [], progress: new Map(), head: null, seenT: new Map(), held: new Set(), live: new Set() };   // 本地玩家的鎖定狀態（HUD 讀這份）

// 鎖定範圍扇形（地上淡淡的一片 + 外緣一條弧）：角度 = 鎖定角度、半徑 = 鎖定距離
// 扇形、鎖定框只有本地玩家的畫面用（main.js updateSensors）；無頭不建
// 平視追尾（camview.js 'ac'）：main.js 每幀寫進來。flat = 鏡頭幾乎平視 → 地上的扇形看不到：不畫扇形，改畫畫面上的 FCS 框（drawFcs）；鎖定框立起來面向鏡頭
export const sensorView = { flat: false, yaw: 0 };
let shown = true;
const fanG = HEADLESS ? null : new THREE.Group();
if (fanG && OLD_VIEW_FX) scene.add(fanG);   // 只有舊視角用得到（camview.js OLD_VIEW_FX）
let fanKey = '';
function buildFan(arc, range) {
  fanG.clear();
  const v = Math.min(Math.PI * 2, arc * Math.PI / 180), start = -Math.PI / 2 - v / 2;
  const fill = new THREE.Mesh(new THREE.CircleGeometry(range, 64, start, v), addMat(0x7ff0ff, 0.035));
  const edge = new THREE.Mesh(new THREE.RingGeometry(range - 0.1, range, 64, 1, start, v), addMat(0x7ff0ff, 0.22));
  for (const m of [fill, edge]) { m.rotation.x = -Math.PI / 2; fanG.add(m); }
  if (v < Math.PI * 2) {
    for (const a of [start, start + v]) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(range, 0.06), addMat(0x7ff0ff, 0.16));
      l.rotation.x = -Math.PI / 2;
      // 平面的長邊沿著 a 方向（本地座標，翻平之前）
      l.position.set(Math.cos(a) * range / 2, 0, -Math.sin(a) * range / 2);
      l.rotation.z = a;
      fanG.add(l);
    }
  }
}

// 鎖定框：四個角，鎖定中從大縮到小（琥珀色），鎖上變紅、轉 45°
const CORNER = HEADLESS ? null : new THREE.PlaneGeometry(0.5, 0.09);
const lockMarks = new Map();
function markFor(t) {
  if (lockMarks.has(t)) return lockMarks.get(t);
  const g = new THREE.Group(), mat = addMat(0xffb040, 0.9);
  // 四個 L 形角：每個角在 (±0.9, ±0.9)，兩隻腳沿著方框的邊往內
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group();
    pivot.rotation.y = i * Math.PI / 2;
    const a = new THREE.Mesh(CORNER, mat), b = new THREE.Mesh(CORNER, mat);
    a.rotation.x = -Math.PI / 2;
    a.position.set(0.9 - 0.25, 0, 0.9);
    b.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
    b.position.set(0.9, 0, 0.9 - 0.25);
    pivot.add(a, b);
    g.add(pivot);
  }
  g.position.y = 0.06;
  const h = new THREE.Group();   // 外層：平視時整個立起來面向鏡頭；裡面那層照舊轉（鎖上的晃動、鎖定中的旋轉）
  h.add(g);
  scene.add(h);
  const m = { h, g, mat };
  lockMarks.set(t, m);
  return m;
}

export function setSensorsVisible(v) { shown = v; fanG.visible = v; for (const [, m] of lockMarks) m.g.visible = v; if (!v) drawFcs(null); }

// 頭部受損 → 鎖定跟著衰退（BAL.headLockDmg；2026-11-27 起關掉，下面這段只在打開時用）：
//   健康度 k = hp / max；鎖定時間 ×(1 + 1.2(1-k))、鎖定距離 ×(1 - 0.5(1-k))
//   半血：鎖定 ×1.6 慢、距離 ×0.75；剩兩成：×1.96、×0.6；1/4 以下只能鎖 1 台、長距鎖定頭不能再隔牆鎖
//   打掉：距離 ×0.45、時間 ×2.2、1 台、沒有敵情
// 彈道武器發數多，比較容易打到頭 → 打頭就是對付飛彈機的手段
const headCache = new WeakMap(), brokenCache = new WeakMap();
// 天候（G.lockK，arena.js loadMap 照地圖設）：鎖定距離打折；每個來源物件快取一份，不每幀產生新物件
const weatherCache = new WeakMap();
export function headStats(p) {
  const H = headStats0(p), k = G.lockK ?? 1;
  if (k === 1) return H;
  let w = weatherCache.get(H);
  if (!w || w.k !== k || w.R !== H.lockRange) weatherCache.set(H, w = { k, R: H.lockRange, s: { ...H, lockRange: H.lockRange * k } });
  return w.s;
}
function headStats0(p) {
  const H = p.spec.head, hp = p.parts.head;
  // BAL.headLockDmg 關掉：頭受損 / 打掉都不影響鎖定（距離、時間、台數、隔牆）；打掉照樣沒有敵情
  if (!BAL.headLockDmg) { if (!hp.broken) return H; let b = brokenCache.get(p); if (!b || b.H !== H) brokenCache.set(p, b = { ...H, intel: false, health: 0, broken: true, H }); return b; }
  if (hp.broken) {
    let b = brokenCache.get(H);
    if (!b || b.srcRange !== H.lockRange) brokenCache.set(H, b = { ...H, lockTime: H.lockTime * 2.2, lockRange: H.lockRange * 0.45, lockCount: 1, radarLock: false, intel: false, health: 0, broken: true, srcRange: H.lockRange });   // srcRange：重火力測試會改鎖定距離，改了就重算
    return b;
  }
  const k = hp.hp / hp.max;
  if (k >= 0.999) return H;
  const q = Math.round(k * 50) / 50;   // 量化，避免每幀都產生新物件
  let c = headCache.get(p);
  if (c?.q !== q || c.H !== H || c.R !== H.lockRange) {
    const d = 1 - q;
    c = { q, H, R: H.lockRange, s: { ...H, lockTime: H.lockTime * (1 + 1.2 * d), lockRange: H.lockRange * (1 - 0.5 * d),
      lockCount: q < 0.25 ? Math.min(1, H.lockCount) : H.lockCount, radarLock: q < 0.25 ? false : H.radarLock, health: q } };
    headCache.set(p, c);
  }
  return c.s;
}

// 鎖定的狀態（每台機體一份：玩家用上面的 sensors；其他由控制器操作的機體各自 makeLockState()，2026-11-28 控制器插槽）
export const makeLockState = () => ({ locks: [], progress: new Map(), head: null, seenT: new Map(), held: new Set(), live: new Set() });
// 鎖定邏輯（沒有畫面）：照頭的扇形、距離、視線慢慢鎖上；targets = 可能的目標（同隊的跳過）；結果寫進 S（S.locks = 鎖上的）
export function computeLocks(p, targets, aim, dt, S) {
  const H = S.head = headStats(p);
  const lockTime = H.lockTime * (p.lockMul ?? 1) * burnLockK(p);   // 無盡模式的強化；頭燒起來鎖得慢
  const held = S.held, live = S.live, armed = BAL.fcsPassive || wantsLock(p), half = H.lockArc * Math.PI / 360;
  held.clear(); live.clear();
  if (p.lockBreak) { S.progress.clear(); S.locks = []; p.lockBreak = false; }   // 失衡：鎖定被打斷
  // 鎖定熱度（BAL.relock 'heat'）：剛射了一輪 → 鎖上的目標進度扣 lockHeat
  if (p.lockFire) { p.lockFire = false; for (const [e, v] of S.progress) if (v >= 1) S.progress.set(e, 1 - BAL.lockHeat); }
  for (const e of targets) {
    if (e === p || !e.alive || e.drop || e.swarm || e.team === p.team || e.team === 'none') continue;   // 隊友不鎖；蟲群鎖不到（一大群小東西，鎖了會一直干擾）
    const dx = e.x - p.x, dz = e.z - p.z, dist = Math.hypot(dx, dz);
    if (dist > H.lockRange + 4 && !S.progress.has(e)) continue;   // 遠的不用算
    const aimA = Math.abs(angleDiff(p.torsoYaw, Math.atan2(dx, dz)));
    const nearAim = aim && Math.hypot(e.x - aim.x, e.z - aim.z) < 2.5;
    const seen = rayBlock(p.x, p.z, dx / (dist || 1), dz / (dist || 1), dist) >= dist - e.r;
    const can = p.alive && armed && dist <= H.lockRange && (aimA < half || nearAim) && seen;   // 只鎖得到看得見的目標（2026-11-28：長距鎖定頭也不能隔牆鎖）
    let prog = S.progress.get(e) ?? 0;
    if (can) S.seenT.set(e, G.now);
    const hold = !can && prog >= 1 && p.alive && BAL.lockHold > 0 && G.now - (S.seenT.get(e) ?? -99) < BAL.lockHold && dist <= H.lockRange + 4;   // 鎖定保持：躲到牆後 / 離開扇形一下下，鎖定還在
    if (hold) { live.add(e); held.add(e); continue; }
    prog = can && !(G.now < (p.relockUntil ?? 0)) ? Math.min(1, prog + dt / lockTime) : Math.max(0, prog - dt * 4);   // 離開範圍 / 視線：很快退掉；逐發鎖定 'after'：冷卻中不鎖
    if (prog > 0) { S.progress.set(e, prog); live.add(e); } else S.progress.delete(e);
  }
  // 鎖上的：進度滿的，照距離排序取前 lockCount 台
  const full = [...S.progress.entries()].filter(([e, v]) => v >= 1 && e.alive).map(([e]) => e);
  full.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  S.locks = full.slice(0, H.lockCount);
  return S.locks;
}
// 本地玩家：鎖定邏輯 + 畫面（地上的扇形、鎖定框）
export function updateSensors(p, enemies, aim, dt) {
  computeLocks(p, enemies, aim, dt, sensors);
  drawSensors(p);
}
// 只畫（扇形、鎖定框）：線上客戶端的鎖定是伺服器算的，填進 sensors 之後叫這個
export function drawSensors(p) {
  sensors.head = headStats(p);
  const H = sensors.head, held = sensors.held, live = sensors.live;
  const key = p.alive ? `${H.lockArc}|${H.lockRange.toFixed(1)}` : '';
  if (key !== fanKey) { fanKey = key; if (key) buildFan(H.lockArc, H.lockRange); else fanG.clear(); }
  fanG.visible = shown && !sensorView.flat;
  fanG.position.set(p.x, 0.04, p.z);
  fanG.rotation.y = p.torsoYaw;

  // 鎖定框
  for (const [t, m] of lockMarks) {
    const prog = sensors.progress.get(t) ?? 0;
    if (!t.alive || prog <= 0 || !live.has(t)) { scene.remove(m.h); m.mat.dispose(); lockMarks.delete(t); }
  }
  for (const t of live) {
    if (!OLD_VIEW_FX) continue;   // 立體的四角鎖定框：只有舊視角用（平視追尾畫在畫面上，hudlock.js）
    const prog = sensors.progress.get(t), m = markFor(t), locked = sensors.locks.includes(t);
    m.h.visible = !sensorView.flat;   // 平視追尾：改畫在畫面上（hudlock.js 仿真實的鎖定符號）
    m.h.position.set(t.x, sensorView.flat ? 1.2 * (t.k ?? 1) + (t.flyH ?? 0) : 0, t.z);
    if (sensorView.flat) m.h.rotation.set(Math.PI / 2, sensorView.yaw, 0, 'YXZ'); else m.h.rotation.set(0, 0, 0);
    m.g.scale.setScalar((locked ? 1 : 2.2 - prog * 1.2) * (t.r / 0.85));
    m.g.rotation.y = locked ? Math.PI / 4 + Math.sin(performance.now() / 120) * 0.05 : prog * Math.PI / 2;
    m.mat.color.setHex(locked ? 0xff3030 : 0xffb040);
    m.mat.opacity = locked ? (held.has(t) ? 0.35 + 0.5 * (Math.sin(performance.now() / 70) > 0 ? 1 : 0) : 0.95) : 0.4 + prog * 0.5;   // 保持中（看不到）：閃爍
  }
}

// FCS 框（平視追尾）：寬度 = 地上扇形最末端那條弦（鎖定距離處、±lockArc/2 的兩個角）投影到畫面上的寬度，中心 = 正前方鎖定距離處（機體高度）
//   框裡（加上鎖定距離內、看得到）的敵人會被鎖；要在 camera.lookAt 之後呼叫。p = null 或不是平視 → 收起來
const FCS_Y = 1.2, fv = HEADLESS ? null : new THREE.Vector3();
let fcsEl = null;
export function drawFcs(p) {
  if (HEADLESS) return;
  fcsEl ??= document.getElementById('fcsBox');
  if (!fcsEl) return;
  const H = sensors.head;
  if (!p || !p.alive || !shown || !sensorView.flat || !H) { fcsEl.classList.add('hidden'); return; }
  camera.updateMatrixWorld();
  const R = H.lockRange, half = Math.min(Math.PI * 0.45, H.lockArc * Math.PI / 360), y = p.torsoYaw;
  const at = (a, r) => { lensNdc(fv.set(p.x + Math.sin(a) * r, FCS_Y, p.z + Math.cos(a) * r).project(camera)); return [(fv.x + 1) / 2 * innerWidth, (1 - fv.y) / 2 * innerHeight, fv.z]; };
  const c = at(y, R), l = at(y + half, R), r = at(y - half, R);
  // 弦的兩端：鎖定距離處的兩個角；角跑到鏡頭後面（廣角頭）就用畫面寬
  const w = l[2] < 1 && r[2] < 1 ? Math.min(innerWidth * 0.96, Math.abs(l[0] - r[0])) : innerWidth * 0.96, h = Math.max(60, Math.min(innerHeight * 0.5, w * 0.42));
  const cx = Math.max(w / 2, Math.min(innerWidth - w / 2, c[0])), cy = c[2] < 1 ? c[1] : innerHeight * 0.45;
  fcsEl.classList.remove('hidden');
  fcsEl.style.cssText = `left:${cx - w / 2}px;top:${cy - h / 2}px;width:${w}px;height:${h}px`;
  fcsEl.classList.toggle('locked', sensors.locks.length > 0);
}
