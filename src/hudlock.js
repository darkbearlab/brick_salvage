// ---------- 鎖定符號（2026-12-06，平視追尾）：仿真實的頭盔 / 抬頭顯示器 ----------
// 取代以前地上 / 立起來的四角鎖定框和腳下的圈圈；全部是畫面上的細線（DOM + SVG），跟著魚眼投影（lens.js）
//   手臂目標（自動鎖定瞄的那台）：白色細線方框（目標指示框）+ 中心一點
//   飛彈鎖定中：琥珀色虛線方框從大縮到小，外面一圈弧線是鎖定進度
//   飛彈鎖上：紅色實線方框 + 裡面的菱形 + 「LOCK」；看不到但還保持中 → 閃
//   每個框的右下角寫距離（公尺，1 格 ≈ 3.5 公尺）
import * as THREE from 'three';
import { G, camera } from './core.js';
import { lensNdc } from './lens.js';
import { sensors } from './sensors.js';

const root = document.createElement('div');
root.id = 'tdLayer';
document.body.appendChild(root);
const pool = [], V = new THREE.Vector3(), C = new THREE.Vector3();
const SVG = '<svg viewBox="-50 -50 100 100" preserveAspectRatio="none"><rect class="box" x="-34" y="-34" width="68" height="68"/><circle class="arc" r="46" pathLength="100"/><path class="dia" d="M0,-15 L15,0 L0,15 L-15,0Z"/><circle class="dot" r="1.6"/></svg><b class="tag">LOCK</b><b class="rg"></b>';
function item(i) {
  while (pool.length <= i) {
    const d = document.createElement('div');
    d.className = 'td'; d.innerHTML = SVG; root.appendChild(d);
    pool.push({ d, arc: d.querySelector('.arc'), rg: d.querySelector('.rg'), txt: '', cls: '' });
  }
  return pool[i];
}
// show：平視追尾、戰鬥中；p = 玩家；arm = 手臂的目標（autolock.js）
export function drawLockHud(show, p, arm) {
  let i = 0;
  if (show && p?.alive) {
    camera.updateMatrixWorld();
    const focal = innerHeight / 2 / Math.tan(camera.fov * Math.PI / 360), now = performance.now();
    const list = new Set(sensors.live);
    for (const t of sensors.locks) list.add(t);   // 鎖上了但這一幀看不到（保持中）
    if (arm?.alive && !arm.drop) list.add(arm);
    for (const t of list) {
      if (!t.alive || t.drop) continue;
      if (t !== arm && !sensors.locks.includes(t) && !(sensors.progress.get(t) > 0)) continue;   // 還沒開始鎖的不畫
      const y = 1.2 * (t.k ?? 1) + (t.flyH ?? 0);
      V.set(t.x, y, t.z).project(camera);
      if (V.z > 1) continue;
      lensNdc(V);
      const sx = (V.x + 1) / 2 * innerWidth, sy = (1 - V.y) / 2 * innerHeight;
      if (sx < -60 || sy < -60 || sx > innerWidth + 60 || sy > innerHeight + 60) continue;
      const dist = C.set(t.x, y, t.z).distanceTo(camera.position);
      const locked = sensors.locks.includes(t), prog = sensors.progress.get(t) ?? 0, locking = !locked && prog > 0;
      const base = Math.max(30, Math.min(150, (t.r ?? 0.85) * 2.6 * focal / Math.max(1, dist)));
      const size = base * (locking ? 1.7 - prog * 0.7 : 1);
      const held = locked && sensors.held.has(t), blink = held && Math.sin(now / 70) < 0;
      const cls = `td${locked ? ' lock' : locking ? ' acq' : ' arm'}${t === arm ? ' tgt' : ''}${blink ? ' off' : ''}`;
      const m = item(i++);
      if (m.cls !== cls) { m.cls = cls; m.d.className = cls; }
      m.d.style.cssText = `display:block;transform:translate(${(sx - size / 2).toFixed(1)}px,${(sy - size / 2).toFixed(1)}px);width:${size.toFixed(1)}px;height:${size.toFixed(1)}px`;
      m.arc.style.strokeDasharray = locking ? `${(prog * 100).toFixed(1)} 100` : '0 100';
      const txt = `${Math.round(Math.hypot(t.x - p.x, t.z - p.z) * 3.5)}m`;
      if (txt !== m.txt) { m.txt = txt; m.rg.textContent = txt; }
    }
  }
  for (; i < pool.length; i++) if (pool[i].d.style.display !== 'none') pool[i].d.style.display = 'none';
  drawHitTags(show && p?.alive);
}

// ---------- 飛彈命中：目標身上跳一個「HIT」（2026-12-06）----------
// weapons.js impact() 在玩家的飛彈直接命中時呼叫 G.onMissileHit(目標)；同一台 0.7 秒內再中 → 同一個字變「HIT ×2」
// 只做命中，不做 MISS（打空的太多，會一直跳）
const HIT_T = 0.8, hitPool = [], hitList = [];
G.onMissileHit = o => {
  const h = hitList.find(h => h.o === o && performance.now() - h.t0 < 700);
  if (h) { h.n++; h.t0 = performance.now(); return; }
  hitList.push({ o, x: o.x, z: o.z, y: 1.2 * (o.k ?? 1) + (o.flyH ?? 0), n: 1, t0: performance.now(), txt: '' });
};
function hitEl(i) {
  while (hitPool.length <= i) { const d = document.createElement('div'); d.className = 'hitTag'; root.appendChild(d); hitPool.push(d); }
  return hitPool[i];
}
export function drawHitTags(show) {
  const now = performance.now();
  let i = 0;
  for (let k = hitList.length - 1; k >= 0; k--) {
    const h = hitList[k], age = (now - h.t0) / 1000;
    if (age > HIT_T || !show) { hitList.splice(k, 1); continue; }
    if (h.o.alive) { h.x = h.o.x; h.z = h.o.z; }   // 跟著目標走；打爆了就停在最後的位置
    V.set(h.x, h.y, h.z).project(camera);
    if (V.z > 1) continue;
    lensNdc(V);
    const sx = (V.x + 1) / 2 * innerWidth, sy = (1 - V.y) / 2 * innerHeight - 34 - age * 26;
    const d = hitEl(i++), txt = h.n > 1 ? `HIT ×${h.n}` : 'HIT';
    if (d.textContent !== txt) d.textContent = txt;
    d.style.cssText = `display:block;transform:translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) translate(-50%,-50%);opacity:${Math.min(1, (HIT_T - age) / 0.3).toFixed(2)}`;
  }
  for (; i < hitPool.length; i++) if (hitPool[i].style.display !== 'none') hitPool[i].style.display = 'none';
}
