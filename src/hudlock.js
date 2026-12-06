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
import { rayBlock } from './arena.js';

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
export function drawLockHud(show, p, arm, foes) {
  let i = 0;
  const boxed = new Set();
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
      boxed.add(t);
      const m = item(i++);
      if (m.cls !== cls) { m.cls = cls; m.d.className = cls; }
      m.d.style.cssText = `display:block;transform:translate(${(sx - size / 2).toFixed(1)}px,${(sy - size / 2).toFixed(1)}px);width:${size.toFixed(1)}px;height:${size.toFixed(1)}px`;
      m.arc.style.strokeDasharray = locking ? `${(prog * 100).toFixed(1)} 100` : '0 100';
      const txt = `${Math.round(Math.hypot(t.x - p.x, t.z - p.z) * 3.5)}m`;
      if (txt !== m.txt) { m.txt = txt; m.rg.textContent = txt; }
    }
  }
  for (; i < pool.length; i++) if (pool[i].d.style.display !== 'none') pool[i].d.style.display = 'none';
  drawTracks(show && p?.alive && foes, p, foes, boxed);
  drawHitTags(show && p?.alive);
}

// ---------- 敵方追蹤符號（2026-12-06）：畫面內、看得到（沒被建築擋住）的每一台敵人疊一個菱形 ----------
// 仿北約軍事符號（APP-6 / MIL-STD-2525：敵方 = 紅色菱形）和戰機抬頭顯示器的追蹤符號；戰鬥載具很矮，混在街景裡不好找
//   已經有方框（手臂目標、鎖定中、鎖上）的不重複畫；視線每 0.2 秒重算一次（每台錯開）
export const TRACK = { on: true, range: 140, los: 0.2 };   // range：幾格內才畫
const tPool = [], seenAt = new WeakMap();
function trackItem(i) {
  while (tPool.length <= i) {
    const d = document.createElement('div');
    d.className = 'trk'; d.innerHTML = '<svg viewBox="-10 -10 20 20"><path d="M0,-8 L8,0 L0,8 L-8,0Z"/></svg>'; root.appendChild(d);
    tPool.push(d);
  }
  return tPool[i];
}
function canSee(p, t, now) {
  let c = seenAt.get(t);
  if (!c) { c = { t: now - Math.random() * TRACK.los * 1000, v: false }; seenAt.set(t, c); }
  if (now - c.t >= TRACK.los * 1000) {
    const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz);
    c.v = d <= TRACK.range && rayBlock(p.x, p.z, dx / (d || 1), dz / (d || 1), d) >= d - (t.r ?? 0.85);
    c.t = now;
  }
  return c.v;
}
function drawTracks(show, p, foes, boxed) {
  let i = 0;
  if (show && TRACK.on) {
    const now = performance.now();
    for (const t of foes) {
      if (!t.alive || t.drop || boxed.has(t) || t.team === p.team || t.team === 'none' || t === p) continue;
      if (!canSee(p, t, now)) continue;
      V.set(t.x, 1.2 * (t.k ?? 1) + (t.flyH ?? 0), t.z).project(camera);
      if (V.z > 1) continue;
      lensNdc(V);
      if (Math.abs(V.x) > 1 || Math.abs(V.y) > 1) continue;
      const sx = (V.x + 1) / 2 * innerWidth, sy = (1 - V.y) / 2 * innerHeight;
      const d = trackItem(i++);
      d.style.cssText = `display:block;transform:translate(${(sx - 9).toFixed(1)}px,${(sy - 9).toFixed(1)}px)`;
    }
  }
  for (; i < tPool.length; i++) if (tPool[i].style.display !== 'none') tPool[i].style.display = 'none';
}

// ---------- 飛彈命中：準星正上方一點跳一個「HIT」（2026-12-06）----------
// weapons.js impact() 在玩家的飛彈直接命中時呼叫 G.onMissileHit(目標)；不寫數量、固定位置、短短一下、半透明
// 只做命中，不做 MISS（打空的太多，會一直跳）
const HIT_T = 0.35;
const hitTag = document.createElement('div');
hitTag.className = 'hitTag'; hitTag.textContent = 'HIT';
root.appendChild(hitTag);
let hitAt = -1;
G.onMissileHit = () => { hitAt = performance.now(); };
export function drawHitTags(show) {
  const age = (performance.now() - hitAt) / 1000;
  if (!show || hitAt < 0 || age > HIT_T) { if (hitTag.style.display !== 'none') hitTag.style.display = 'none'; if (!show) hitAt = -1; return; }
  hitTag.style.cssText = `display:block;transform:translate(${innerWidth / 2}px,${innerHeight / 2 - 44}px) translate(-50%,-50%);opacity:${(0.7 * Math.min(1, (HIT_T - age) / 0.12)).toFixed(2)}`;   // 彈藥數字上排在準星上方約 5～20px：放在它上面
}
