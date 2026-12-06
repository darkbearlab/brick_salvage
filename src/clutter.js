// ---------- 路邊的東西、腳印、落地裂痕（2026-12-05，只有畫面）----------
// 路燈、車、柵欄、木箱：人的尺寸（1 格 ≈ 3.5 公尺，機體 ≈ 7 公尺高），機體走過去就踩扁 / 撞倒；不擋路、不擋子彈、不影響任何數值
// 腳印：機體每踩一步在地上留一個（慢慢淡掉）；落地裂痕：空降、跳下來落地的地方
// 無頭模式（模擬、伺服器）全部直接回來、不建任何東西、不用亂數
import * as THREE from 'three';
import { G, HEADLESS, UNIT_BOX, scene } from './core.js';
import { H, W, grid, layerCount, toWorldX, toWorldZ } from './arena.js';
import { chipDebris, spawnPuff } from './fx.js';
import { sfx } from './audio.js';

export const CLUTTER = { on: true, lamp: 0.07, car: 0.011, crates: 0.008, fence: 0.007 };   // 每格的機率
const hash = (c, r, s) => { const v = Math.sin(c * 127.1 + r * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };

// ---- 物件的樣子：一個物件 = 幾個方塊（以物件中心、地面為原點；x = 長邊）----
const CAR_C = [0x5a6040, 0x8a7a58, 0x5c5f62, 0x7a4a30, 0x3c4a58, 0x6a6a5a];
const SHAPES = {
  lamp: () => [
    { c: 0x55585a, p: [0, 0.85, 0], s: [0.07, 1.7, 0.07] },
    { c: 0x55585a, p: [0.16, 1.68, 0], s: [0.36, 0.05, 0.05] },
    { c: 0xd8d0a0, p: [0.32, 1.63, 0], s: [0.16, 0.06, 0.11] },
    { c: 0x3e4042, p: [0, 0.05, 0], s: [0.16, 0.1, 0.16] },
  ],
  car: (u) => {
    const c = CAR_C[Math.floor(u * CAR_C.length)], dark = 0x1c1d1e;
    return [
      { c, p: [0, 0.2, 0], s: [1.25, 0.24, 0.52] },
      { c, p: [-0.08, 0.41, 0], s: [0.66, 0.2, 0.46] },
      { c: 0x2a3036, p: [0.27, 0.41, 0], s: [0.02, 0.16, 0.42] },
      { c: dark, p: [0.4, 0.09, 0.25], s: [0.22, 0.18, 0.06] }, { c: dark, p: [-0.4, 0.09, 0.25], s: [0.22, 0.18, 0.06] },
      { c: dark, p: [0.4, 0.09, -0.25], s: [0.22, 0.18, 0.06] }, { c: dark, p: [-0.4, 0.09, -0.25], s: [0.22, 0.18, 0.06] },
    ];
  },
  crate: (u) => [{ c: u < 0.5 ? 0x6e5a3a : 0x4c5434, p: [0, 0.17, 0], s: [0.34, 0.34, 0.34] }],
  fence: () => [
    { c: 0x6b6e70, p: [-0.46, 0.18, 0], s: [0.05, 0.36, 0.05] }, { c: 0x6b6e70, p: [0.46, 0.18, 0], s: [0.05, 0.36, 0.05] },
    { c: 0x7a7d80, p: [0, 0.3, 0], s: [0.98, 0.04, 0.03] }, { c: 0x7a7d80, p: [0, 0.14, 0], s: [0.98, 0.04, 0.03] },
  ],
  // 都市地圖（cityart.js）：行道樹、紅綠燈
  tree: (u) => {
    const leaf = [0x3e5a2e, 0x4a6634, 0x36502a][Math.floor(u * 3)], k = 0.85 + u * 0.3;
    return [
      { c: 0x5a4632, p: [0, 0.45 * k, 0], s: [0.1, 0.9 * k, 0.1] },
      { c: leaf, p: [0, 1.05 * k, 0], s: [0.62 * k, 0.5 * k, 0.62 * k] },
      { c: leaf, p: [0.05, 1.42 * k, -0.04], s: [0.42 * k, 0.32 * k, 0.42 * k] },
    ];
  },
  signal: () => [
    { c: 0x4a4d50, p: [0, 0.8, 0], s: [0.07, 1.6, 0.07] },
    { c: 0x4a4d50, p: [0.3, 1.56, 0], s: [0.6, 0.05, 0.05] },
    { c: 0x1e2022, p: [0.52, 1.44, 0], s: [0.1, 0.26, 0.1] },
    { c: 0xd04030, p: [0.52, 1.52, 0.055], s: [0.06, 0.05, 0.02] },
    { c: 0x3a3c3e, p: [0, 0.05, 0], s: [0.16, 0.1, 0.16] },
  ],
  barrier: () => [{ c: 0x9a968c, p: [0, 0.14, 0], s: [0.9, 0.28, 0.18] }, { c: 0x8a867c, p: [0, 0.03, 0], s: [0.9, 0.06, 0.28] }],
};
// 被踩：topple = 往外倒（路燈、柵欄）；squash = 壓扁（車、水泥護欄）；break = 碎掉（木箱）
const HOW = { lamp: 'topple', tree: 'topple', signal: 'topple', fence: 'topple', car: 'squash', barrier: 'squash', crate: 'break' };
const RAD = { lamp: 0.12, tree: 0.2, signal: 0.12, fence: 0.45, car: 0.55, barrier: 0.4, crate: 0.2 };

let props = [], buckets = new Map(), mesh = null, moving = new Set();
const M4 = new THREE.Matrix4(), PM = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(), AX = new THREE.Vector3(), CO = new THREE.Color();
const key = (c, r) => r * 4096 + c;

export function clearClutter() {
  if (HEADLESS) return;
  if (mesh) { scene.remove(mesh); mesh.dispose(); mesh = null; }
  props = []; buckets = new Map(); moving.clear();
  clearDecals();
}
// 換場地之後（main.js resetWorld）：照地圖撒一次。isBuilding 由 main.js 傳進來（直接 import buildings.js 會造成循環載入）。同一張地圖撒出來一樣（用格子座標算的雜湊，不用 Math.random）
export function scatterClutter(isBuilding, list = null) {
  clearClutter();
  if (HEADLESS || !CLUTTER.on || layerCount() !== 1) return;   // 多層地圖（遠征）先不放
  if (list) {   // 地圖自己給的（都市：路燈、紅綠燈、樹、車都照道路擺）
    for (const o of list) props.push({ type: o.type, x: o.x, z: o.z, yaw: o.yaw ?? 0, u: o.u ?? 0, parts: SHAPES[o.type](o.u ?? 0), state: 0, t: 0, dx: 0, dz: 0 });
    return finishClutter();
  }
  const open = (c, r) => c >= 0 && r >= 0 && c < W && r < H && (grid[r][c] === '.' || grid[r][c] === 'd') && !isBuilding(toWorldX(c), toWorldZ(r));
  const taken = new Set();
  const add = (type, x, z, yaw, u) => props.push({ type, x, z, yaw, u, parts: SHAPES[type](u), state: 0, t: 0, dx: 0, dz: 0 });
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    if (!open(c, r) || taken.has(key(c, r))) continue;
    const u = hash(c, r, 1), x = toWorldX(c), z = toWorldZ(r);
    let nb = 0, side = null;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (isBuilding(toWorldX(c + dc), toWorldZ(r + dr))) { nb++; side ??= [dc, dr]; }
    // 路燈：貼著建築外面那一圈，燈朝外
    if (nb && u < CLUTTER.lamp) { add('lamp', x + side[0] * 0.3, z + side[1] * 0.3, Math.atan2(side[1], -side[0]), 0); taken.add(key(c, r)); continue; }
    let all8 = true;
    for (let dr = -1; dr <= 1 && all8; dr++) for (let dc = -1; dc <= 1; dc++) if (!open(c + dc, r + dr)) { all8 = false; break; }
    if (!all8) continue;
    const v = hash(c, r, 2);
    if (v < CLUTTER.car) { add('car', x + (u - 0.5) * 0.4, z + (hash(c, r, 3) - 0.5) * 0.4, (u < 0.5 ? 0 : Math.PI / 2) + (hash(c, r, 4) - 0.5) * 0.5, hash(c, r, 5)); taken.add(key(c, r)); }
    else if (v < CLUTTER.car + CLUTTER.crates) {
      const n = 2 + Math.floor(u * 3);
      for (let i = 0; i < n; i++) add('crate', x + (hash(c, r, 10 + i) - 0.5) * 0.8, z + (hash(c, r, 20 + i) - 0.5) * 0.8, hash(c, r, 30 + i) * 3, hash(c, r, 40 + i));
      taken.add(key(c, r));
    } else if (v < CLUTTER.car + CLUTTER.crates + CLUTTER.fence) {
      const horiz = u < 0.5, n = 3 + Math.floor(hash(c, r, 6) * 3), type = hash(c, r, 7) < 0.5 ? 'fence' : 'barrier';
      for (let i = 0; i < n; i++) {
        const cc = c + (horiz ? i : 0), rr = r + (horiz ? 0 : i);
        if (!open(cc, rr) || taken.has(key(cc, rr))) break;
        add(type, toWorldX(cc), toWorldZ(rr), horiz ? 0 : Math.PI / 2, 0); taken.add(key(cc, rr));
      }
    }
  }
  finishClutter();
}
function finishClutter() {
  let n = 0;
  for (const p of props) n += p.parts.length;
  if (!n) return;
  mesh = new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
  mesh.castShadow = mesh.receiveShadow = true;
  let i = 0;
  for (const p of props) {
    p.i0 = i;
    for (const q of p.parts) mesh.setColorAt(i++, CO.setHex(q.c));
    place(p);
    const k = key(Math.floor(p.x + W / 2), Math.floor(p.z + H / 2));
    (buckets.get(k) ?? buckets.set(k, []).get(k)).push(p);
  }
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  scene.add(mesh);
}
// 物件的整體變換（倒下的角度、壓扁的比例）→ 每個方塊的矩陣
function place(p) {
  const e = p.state === 0 ? 0 : Math.min(1, p.t / (HOW[p.type] === 'squash' ? 0.14 : 0.45));
  PM.makeRotationY(p.yaw).setPosition(p.x, 0, p.z);
  if (p.state && HOW[p.type] === 'topple') {
    // 繞著底部、垂直於被推的方向那條軸倒下去（重力：一開始慢、後面快）
    AX.set(p.dz, 0, -p.dx).normalize();
    const T = new THREE.Matrix4().makeRotationAxis(AX, 1.48 * e * e);
    PM.premultiply(new THREE.Matrix4().makeTranslation(-p.x, 0, -p.z)).premultiply(T).premultiply(new THREE.Matrix4().makeTranslation(p.x, 0, p.z));
  }
  const sy = p.state && HOW[p.type] === 'squash' ? 1 - 0.58 * e : 1;
  const gone = p.state && HOW[p.type] === 'break';
  p.parts.forEach((q, j) => {
    if (gone) M4.makeScale(0, 0, 0);
    else {
      V.set(q.p[0], q.p[1] * sy, q.p[2]); S.set(q.s[0] * (1 + (1 - sy) * 0.12), q.s[1] * sy, q.s[2] * (1 + (1 - sy) * 0.12));
      M4.compose(V, Q.identity(), S).premultiply(PM);
    }
    mesh.setMatrixAt(p.i0 + j, M4);
  });
}
// 踩到：dx, dz = 推的方向
function crush(p, dx, dz, near) {
  const l = Math.hypot(dx, dz) || 1;
  p.state = 1; p.t = 0; p.dx = dx / l; p.dz = dz / l;
  moving.add(p);
  const how = HOW[p.type];
  if (how === 'break') for (let i = 0; i < 6; i++) chipDebris(p.x, 0.2, p.z, p.parts[0].c, p.dx, p.dz, 1.6);
  if (how === 'squash') for (let i = 0; i < 5; i++) chipDebris(p.x, 0.35, p.z, i < 2 ? 0x2a3036 : p.parts[0].c, Math.random() - 0.5, Math.random() - 0.5, 1.4);
  for (let i = 0; i < (how === 'topple' ? 2 : 4); i++)
    spawnPuff({ x: p.x + (Math.random() - 0.5) * 0.5, y: 0.15, z: p.z + (Math.random() - 0.5) * 0.5, vx: p.dx * 0.8 + (Math.random() - 0.5), vy: 0.4, vz: p.dz * 0.8 + (Math.random() - 0.5),
      life: 0.9, s: 0.28, c0: 0x9a948a, c1: 0x6e6a64, drag: 1.8 });
  if (near) sfx.crunch();
}
// 爆炸（fx.js explosion）：附近的一起倒
export function crushAt(x, z, r) {
  if (!mesh) return;
  for (const p of near(x, z, r + 0.6)) if (!p.state && Math.hypot(p.x - x, p.z - z) < r + RAD[p.type]) crush(p, p.x - x, p.z - z, false);
}
function near(x, z, r) {
  const out = [], c0 = Math.floor(x - r + W / 2), c1 = Math.floor(x + r + W / 2), r0 = Math.floor(z - r + H / 2), r1 = Math.floor(z + r + H / 2);
  for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) { const b = buckets.get(key(cc, rr)); if (b) out.push(...b); }
  return out;
}
// 每幀（main.js）：機體碰到就踩扁；倒下的動畫；腳印、裂痕淡掉
export function updateClutter(dt, list, me) {
  if (HEADLESS) return;
  if (mesh) {
    for (const m of list) {
      if (!m.alive || m.drop || m.fly || (m.flyH ?? 0) > 0.3) continue;
      for (const p of near(m.x, m.z, m.r + 0.6)) {
        if (p.state || Math.hypot(p.x - m.x, p.z - m.z) > m.r + RAD[p.type]) continue;
        const v = Math.hypot(m.vx, m.vz), dx = v > 0.3 ? m.vx : p.x - m.x, dz = v > 0.3 ? m.vz : p.z - m.z;
        crush(p, dx, dz, !!me && Math.hypot(me.x - p.x, me.z - p.z) < 16);
      }
    }
    if (moving.size) {
      for (const p of moving) { p.t += dt; place(p); if (p.t > 0.5) moving.delete(p); }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  updateDecals(dt);
}

// ---- 地上的印子：腳印、裂痕。減法混合（地面 × (1 − 貼圖 × 顏色)）：貼圖黑底、印子是亮的；每個的顏色往 0 變就是淡掉 ----
const FOOT = { n: 220, life: 16, fade: 5, dark: 0.55 };
const CRACK = { n: 14, life: 26, fade: 8, dark: 0.35 };
let foot = null, crack = null;
function crackTex() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
  const rg = g.createRadialGradient(64, 64, 4, 64, 64, 40); rg.addColorStop(0, 'rgba(170,170,170,1)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#e0e0e0'; g.lineCap = 'round';
  for (let i = 0; i < 11; i++) {
    let a = i / 11 * Math.PI * 2 + Math.random() * 0.4, x = 64, y = 64, w = 3;
    g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 6; s++) { a += (Math.random() - 0.5) * 0.9; const l = 6 + Math.random() * 6; x += Math.cos(a) * l; y += Math.sin(a) * l; g.lineWidth = w; g.lineTo(x, y); w *= 0.75; }
    g.stroke();
  }
  return new THREE.CanvasTexture(cv);
}
function decalPool(n, tex) {
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: tex, transparent: true, depthWrite: false, blending: THREE.SubtractiveBlending, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const im = new THREE.InstancedMesh(geo, mat, n);
  im.frustumCulled = false; im.renderOrder = 1;
  for (let i = 0; i < n; i++) { im.setMatrixAt(i, M4.makeScale(0, 0, 0)); im.setColorAt(i, CO.setRGB(0, 0, 0)); }
  scene.add(im);
  return { im, n, next: 0, age: new Float32Array(n).fill(1e9), dark: new Float32Array(n) };
}
function stamp(P, cfg, x, z, yaw, sx, sz, dark) {
  const i = P.next; P.next = (P.next + 1) % P.n;
  P.age[i] = 0; P.dark[i] = dark;
  M4.compose(V.set(x, 0.004, z), Q.setFromAxisAngle(AX.set(0, 1, 0), yaw), S.set(sx, 1, sz));
  P.im.setMatrixAt(i, M4); P.im.setColorAt(i, CO.setScalar(dark));
  P.im.instanceMatrix.needsUpdate = true; P.im.instanceColor.needsUpdate = true;
}
function fadeDecals(P, cfg, dt) {
  let dirty = false;
  for (let i = 0; i < P.n; i++) {
    const a = P.age[i];
    if (a > cfg.life + 1) continue;
    P.age[i] = a + dt;
    if (a + dt > cfg.life - cfg.fade) {
      const k = Math.max(0, (cfg.life - a - dt) / cfg.fade);
      P.im.setColorAt(i, CO.setScalar(P.dark[i] * k)); dirty = true;
      if (k <= 0) { P.im.setMatrixAt(i, M4.makeScale(0, 0, 0)); P.age[i] = 1e9; P.im.instanceMatrix.needsUpdate = true; }
    }
  }
  if (dirty) P.im.instanceColor.needsUpdate = true;
}
function updateDecals(dt) { if (foot) fadeDecals(foot, FOOT, dt); if (crack) fadeDecals(crack, CRACK, dt); }
function clearDecals() {
  for (const P of [foot, crack]) if (P) { for (let i = 0; i < P.n; i++) { P.age[i] = 1e9; P.im.setMatrixAt(i, M4.makeScale(0, 0, 0)); } P.im.instanceMatrix.needsUpdate = true; }
}
const solidFloor = (x, z) => { const c = Math.floor(x + W / 2), r = Math.floor(z + H / 2); return c >= 0 && r >= 0 && c < W && r < H && grid[r][c] !== 'v' && grid[r][c] !== '#'; };
// 腳印（mech.js 每一步）：side = 0 / 1 左右腳；照腳的朝向放在身體兩側
export function footprint(m, side) {
  if (HEADLESS || !CLUTTER.on || m.fly || m.drop || (m.flyH ?? 0) > 0.2) return;
  const k = m.k ?? 1, yaw = m.legYaw ?? m.torsoYaw, o = (side ? 0.24 : -0.24) * k;
  const x = m.x + Math.cos(yaw) * o, z = m.z - Math.sin(yaw) * o;
  if (!solidFloor(x, z)) return;
  foot ??= decalPool(FOOT.n, footTex());
  stamp(foot, FOOT, x, z, yaw, 0.26 * k, 0.4 * k, FOOT.dark * (m.isPlayer ? 1 : 0.8));
}
// 落地裂痕（空降落地、跳下來）
export function landCrack(x, z, size = 2.4) {
  if (HEADLESS || !CLUTTER.on || !solidFloor(x, z)) return;
  crack ??= decalPool(CRACK.n, crackTex());
  stamp(crack, CRACK, x, z, Math.random() * Math.PI * 2, size, size, CRACK.dark + 0.35);
  crushAt(x, z, size * 0.45);
}
function footTex() {
  const cv = document.createElement('canvas'); cv.width = 32; cv.height = 48;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 32, 48);
  g.fillStyle = '#d0d0d0';
  g.fillRect(5, 4, 22, 17); g.fillRect(7, 26, 18, 18);   // 前掌、後跟
  g.fillStyle = '#909090'; g.fillRect(9, 21, 14, 5);
  return new THREE.CanvasTexture(cv);
}
// 除錯 / 測試用：放了幾個、被踩了幾個、地上有幾個腳印和裂痕
export const clutterInfo = () => ({ props: props.length, crushed: props.filter(p => p.state).length, feet: foot ? foot.age.filter(a => a < 1e8).length : 0, cracks: crack ? crack.age.filter(a => a < 1e8).length : 0 });
