// ---------- 血肉（2026-12-08，只有畫面；設定「血腥效果」BAL.gore）----------
// 給很小的人用（逃難的路人 civilians.js，以後一戰模式的步兵）：全部是方塊
//   gib：飛出去的殘肢（頭、身體、腳）和肉塊（小紅方塊），有重力、彈跳、翻滾，停下來就留在地上（環狀，最多 GIB.max 塊，滿了蓋掉最舊的；GIB.life 秒後沉進地面消失；停住的不再更新）
//     會流血的那幾塊第一次落地留一小攤血
//   血跡：地上的暗紅色貼花（一般混合，不是減法），慢慢擴大到最大，GIB.life 秒後淡掉
//   血霧：紅色的煙團（fx.js spawnPuff），很快散掉
// 一個 InstancedMesh 畫全部的塊、一個畫全部的血跡 → 兩次繪圖
// 2026-12-11 逃難潮：上限加大（塊 700 → 4000、血跡 260 → 2000），停住的塊、長完的血跡不再每幀重算（血跡每 0.25 秒補一次變暗）
import * as THREE from 'three';
import { HEADLESS, scene } from './core.js';
import { H, W, grid } from './arena.js';
import { spawnPuff } from './fx.js';

export const GIB = { max: 4000, life: 120, sink: 6, pools: 2000, grav: 16 };
const R = (a, b) => a + Math.random() * (b - a);
const BLOOD = [0x6e0c08, 0x8a120c, 0x520805], MEAT = [0x7a1810, 0x9a2a1e, 0x5e0e0a, 0xb04a3a];
let gs = null, gnext = 0, gused = 0, gDirty = false, poolT = 0;   // gs：塊的環
let gm = null, pm = null, pool = null;
const AX = new THREE.Vector3(), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(), col = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function init() {
  gs = new Array(GIB.max).fill(null);
  gm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), GIB.max);
  gm.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(GIB.max * 3), 3);
  gm.frustumCulled = false; gm.castShadow = true; gm.count = 0;
  scene.add(gm);
  // 血跡：白色的不規則圓斑貼圖 × 每個的顏色；一般的透明混合
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  for (let i = 0; i < 9; i++) { const a = Math.random() * 6.28, r = i ? R(6, 20) : 0, s = i ? R(4, 9) : 16; g.beginPath(); g.arc(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, s, 0, 6.28); g.fill(); }
  for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28, r = R(20, 29); g.beginPath(); g.arc(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, R(1, 2.5), 0, 6.28); g.fill(); }
  const tex = new THREE.CanvasTexture(cv);
  pm = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, map: tex, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), GIB.pools);
  pm.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(GIB.pools * 3), 3);
  pm.frustumCulled = false; pm.renderOrder = 1;
  for (let i = 0; i < GIB.pools; i++) pm.setMatrixAt(i, ZERO);
  scene.add(pm);
  pool = { next: 0, used: 0, x: new Float32Array(GIB.pools), z: new Float32Array(GIB.pools), yaw: new Float32Array(GIB.pools), s: new Float32Array(GIB.pools), max: new Float32Array(GIB.pools), age: new Float32Array(GIB.pools).fill(1e9), c: new Uint32Array(GIB.pools) };
}
const floorAt = (x, z) => { const c = Math.floor(x + W / 2), r = Math.floor(z + H / 2); return c >= 0 && r >= 0 && c < W && r < H && grid[r][c] !== 'v' && grid[r][c] !== '#'; };

// 一攤血：慢慢擴大到 size
export function bloodPool(x, z, size, grow = 1.5) {
  if (HEADLESS || !floorAt(x, z)) return;
  if (!pm) init();
  const i = pool.next; pool.next = (i + 1) % GIB.pools; pool.used = Math.max(pool.used, i + 1);
  pool.x[i] = x; pool.z[i] = z; pool.yaw[i] = Math.random() * 6.28; pool.max[i] = size; pool.s[i] = grow > 0 ? size * 0.25 : size; pool.age[i] = 0;
  pool.c[i] = BLOOD[Math.floor(Math.random() * BLOOD.length)];
}
// 一塊：o = { x, y, z, vx, vy, vz, sx, sy, sz, c, bleed, spin }；放進環（滿了蓋掉最舊的）
export function gib(o) {
  if (HEADLESS) return;
  if (!pm) init();
  const i = gnext; gnext = (i + 1) % GIB.max; gused = Math.max(gused, i + 1);
  const s = o.spin ?? 8;
  gs[i] = { x: o.x, y: o.y, z: o.z, vx: o.vx ?? 0, vy: o.vy ?? 0, vz: o.vz ?? 0, sx: o.sx, sy: o.sy, sz: o.sz, c: o.c,
    rx: R(0, 6), ry: R(0, 6), rz: R(0, 6), wx: R(-s, s), wy: R(-s, s), wz: R(-s, s), rest: false, drawn: false, age: 0, bleed: o.bleed ?? 0, bounced: 0 };
  col.setHex(o.c); gm.instanceColor.setXYZ(i, col.r, col.g, col.b);
  gDirty = true;
}
// 血霧：一團紅色的煙（n 團、往 dx / dz 偏）
export function bloodMist(x, y, z, n = 6, power = 1.5, dx = 0, dz = 0) {
  if (HEADLESS) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, sp = R(0.3, 1) * power;
    spawnPuff({ x: x + R(-0.08, 0.08), y: y + R(-0.08, 0.1), z: z + R(-0.08, 0.08), vx: Math.cos(a) * sp + dx, vy: R(0.2, 1) * power * 0.6, vz: Math.sin(a) * sp + dz,
      life: R(0.5, 1.1), s: R(0.12, 0.26), c0: 0x9a1810, c1: 0x3a0a08, drag: 3 });
  }
}
// 肉塊：n 塊小紅方塊往外噴（落地流一點血）
export function meatSpray(x, y, z, n, power, dx = 0, dz = 0) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, sp = R(0.4, 1) * power, s = R(0.04, 0.085);
    gib({ x, y, z, vx: Math.cos(a) * sp + dx, vy: R(1, 3) * power * 0.5, vz: Math.sin(a) * sp + dz, sx: s, sy: s * R(0.7, 1.2), sz: s, c: MEAT[Math.floor(Math.random() * MEAT.length)], bleed: Math.random() < 0.35 ? 0.18 : 0, spin: 14 });
  }
}

export function clearGore() {
  if (gs) gs.fill(null);
  gnext = gused = 0;
  if (gm) { gm.count = 0; }
  if (pm) { for (let i = 0; i < GIB.pools; i++) { pool.age[i] = 1e9; pm.setMatrixAt(i, ZERO); } pool.next = pool.used = 0; pm.instanceMatrix.needsUpdate = true; }
}

export function updateGore(dt) {
  if (HEADLESS || !gm) return;
  const g = GIB.grav;
  for (let i = 0; i < gused; i++) {
    const b = gs[i];
    if (!b) continue;
    b.age += dt;
    if (b.age > GIB.life + GIB.sink) { gs[i] = null; gm.setMatrixAt(i, ZERO); gDirty = true; continue; }
    if (b.rest && b.drawn && b.age <= GIB.life) continue;   // 停住了：不用再算
    if (!b.rest) {
      b.vy -= g * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.rx += b.wx * dt; b.ry += b.wy * dt; b.rz += b.wz * dt;
      const fl = Math.min(b.sx, b.sy, b.sz) * 0.5;
      if (!floorAt(b.x, b.z) && b.y < 1.5) { b.x -= b.vx * dt; b.z -= b.vz * dt; b.vx *= -0.3; b.vz *= -0.3; }   // 撞牆彈回來
      if (b.y < fl) {
        b.y = fl;
        if (b.bleed && !b.bounced) bloodPool(b.x, b.z, b.bleed * R(1.6, 2.6));
        b.bounced++;
        if (Math.abs(b.vy) < 1.2 || b.bounced > 3) {
          // 停下：平躺（轉到最近的 90°）
          b.rest = true; b.vx = b.vz = b.vy = 0;
          const snap = a => Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
          b.rx = snap(b.rx); b.rz = snap(b.rz);
          E.set(b.rx, b.ry, b.rz); Q.setFromEuler(E);
          const hy = ax => Math.abs(AX.set(...ax).applyQuaternion(Q).y);
          b.y = 0.5 * (hy([1, 0, 0]) * b.sx + hy([0, 1, 0]) * b.sy + hy([0, 0, 1]) * b.sz);
        } else { b.vy *= -0.3; b.vx *= 0.55; b.vz *= 0.55; b.wx *= 0.5; b.wy *= 0.5; b.wz *= 0.5; }
      }
    }
    const sink = b.age > GIB.life ? (b.age - GIB.life) / GIB.sink : 0;
    E.set(b.rx, b.ry, b.rz); Q.setFromEuler(E);
    M4.compose(P3.set(b.x, b.y - sink * 0.15, b.z), Q, S3.set(b.sx, b.sy, b.sz));
    gm.setMatrixAt(i, M4);
    b.drawn = true; gDirty = true;
  }
  if (gDirty) { gm.count = gused; gm.instanceMatrix.needsUpdate = true; gm.instanceColor.needsUpdate = true; gDirty = false; }
  // 血跡：擴大的、淡掉的每幀算；長完的每 0.25 秒補一次（慢慢變暗）
  let dirty = false;
  poolT += dt;
  const full = poolT > 0.25;
  if (full) poolT = 0;
  for (let i = 0; i < pool.used; i++) {
    const a = pool.age[i];
    if (a > 1e8) continue;
    pool.age[i] = a + dt;
    const growing = pool.s[i] < pool.max[i], fading = a > GIB.life;
    if (!growing && !fading && !full) continue;
    if (growing) pool.s[i] = Math.min(pool.max[i], pool.s[i] + dt * pool.max[i] * 0.6);
    const k = fading ? Math.max(0, 1 - (a - GIB.life) / 10) : 1;
    if (k <= 0) { pool.age[i] = 1e9; pm.setMatrixAt(i, ZERO); dirty = true; continue; }
    const s = pool.s[i];
    M4.compose(P3.set(pool.x[i], 0.006, pool.z[i]), Q.setFromAxisAngle(S3.set(0, 1, 0), pool.yaw[i]), S3.set(s, 1, s));
    pm.setMatrixAt(i, M4);
    col.setHex(pool.c[i]).multiplyScalar(0.55 + 0.45 * k * Math.max(0.6, 1 - a / 30)); pm.setColorAt(i, col);
    dirty = true;
  }
  if (dirty) { pm.count = Math.max(1, pool.used); pm.instanceMatrix.needsUpdate = true; pm.instanceColor.needsUpdate = true; }
}
export const goreInfo = () => ({ gibs: gs ? gs.filter(Boolean).length : 0, resting: gs ? gs.filter(b => b?.rest).length : 0, pools: pool ? pool.age.filter(a => a < 1e8).length : 0 });
export const goreDebug = () => gs;   // 測試用
