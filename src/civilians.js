// ---------- 逃難的人車（2026-12-08，只有畫面）----------
// 有作戰區域、有馬路的地圖（市區 / 野外）：開打的時候區域裡散著一些路人和民用車，照「出口流場」（flowfield.js）往地圖的出口（增援開進來的那幾個路口，objectives.js entriesOf）逃
//   人：兩格方塊高（腳 + 身體，加一顆小頭），跑步；車：照另一份只走馬路的流場開，看到前面有機體會減速
//   機體靠近、附近爆炸 → 馬上跑（其他人一開始愣幾秒才跑）；被機體踩到、被炸到、殘骸 / 建築壓到那格 → 沒了（只有一小團灰塵，不血腥）；車被踩扁、炸到變成焦黑的車殼
//   到出口之後順著路往外走一小段就消失
// 無頭模擬不跑這個（不影響戰鬥、不吃亂數）；以後一戰模式的步兵、小型載具從壕溝往前推，用同一套流場 + 分散 + 閃避
import * as THREE from 'three';
import { HEADLESS, scene } from './core.js';
import { H, W, grid, tileC, tileR, toWorldX, toWorldZ } from './arena.js';
import { BLAST, smoke, spawnPuff } from './fx.js';
import { combatZone } from './combatzone.js';
import { makeExitField } from './flowfield.js';
import { sfx } from './audio.js';

export const CIV = { on: true, people: 150, cars: 20, walk: [1.1, 1.7], drive: [3.2, 4.4], wait: [0.5, 7], fear: 7, mechR: 0.85, leaveT: 3.5, skip: ['canyon', 'forest', 'grove', 'buried'] };   // skip：荒郊野外的骨架沒有路人
const MAXP = 220, MAXC = 40;
let seed = 1;
const rnd = () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 0) / 4294967296; };
const RR = (a, b) => a + rnd() * (b - a);

const people = [], cars = [];
let meshes = null, road = null, exitDir = [];
const peopleF = makeExitField(1.5), carF = makeExitField(1.5);
const tmpD = { x: 0, z: 0 }, M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(), E = new THREE.Euler(), col = new THREE.Color();
const SHIRT = [0x8a3b32, 0x2f5a8a, 0xc9b27a, 0x4f6e3a, 0xd8d2c4, 0x5a4a6a, 0xb86a2e, 0x39424e, 0x9c9c9c, 0x6e2a3e];
const PANTS = [0x2a2e38, 0x3a3226, 0x23262c, 0x4a4a52, 0x31384a];
const SKIN = [0xe0b48c, 0xc48d62, 0x8d5a3a, 0xf0caa0];
const PAINT = [0xb8b8b4, 0x9a2a22, 0x23324e, 0xd8d4c8, 0x2c2c2e, 0x6a7a5a, 0xc8a23a, 0x4a5e7a];
const CHAR = 0x2a2420;

function makeMeshes() {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const mk = (sx, sy, sz, n) => {
    const g = new THREE.BoxGeometry(sx, sy, sz).translate(0, sy / 2, 0);
    const m = new THREE.InstancedMesh(g, mat, n);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    m.frustumCulled = false; m.castShadow = true; m.count = 0;
    scene.add(m);
    return m;
  };
  // 人：腳（0.22 高）+ 身體（0.22）+ 頭；車：車身 + 車廂
  return { legs: mk(0.15, 0.22, 0.1, MAXP), body: mk(0.2, 0.22, 0.13, MAXP), head: mk(0.11, 0.11, 0.11, MAXP), car: mk(0.52, 0.24, 1.05, MAXC), cab: mk(0.44, 0.2, 0.52, MAXC) };
}

export function clearCivilians() {
  people.length = 0; cars.length = 0;
  peopleF.setup([], { c0: 0, r0: 0, c1: 0, r1: 0 }, () => -1);
  carF.setup([], { c0: 0, r0: 0, c1: 0, r1: 0 }, () => -1);
  if (meshes) for (const k in meshes) meshes[k].count = 0;
}

const walkable = (c, r) => c >= 0 && r >= 0 && c < W && r < H && grid[r][c] !== '#' && grid[r][c] !== 'v';
const free = (x, z) => walkable(tileC(x), tileR(z));

// 換場地之後（main.js resetWorld，作戰區域設好之後）：撒人車、算流場
export function spawnCivilians(map, entries, avoid = null) {
  clearCivilians();
  const Z = combatZone();
  if (HEADLESS || !CIV.on || !Z || !map?.roads?.length || !entries?.length || CIV.skip.includes(map.layout)) return;
  meshes ??= makeMeshes();
  seed = (map.seed ?? 1) * 7919 + (Date.now() & 0xffff) | 1;
  road = new Uint8Array(W * H);
  for (const R of map.roads) for (let r = Math.max(0, R.y); r < Math.min(H, R.y + R.h); r++) for (let c = Math.max(0, R.x); c < Math.min(W, R.x + R.w); c++) road[r * W + c] = 1;
  const box = { c0: tileC(Z.x0) - 8, r0: tileR(Z.z0) - 8, c1: tileC(Z.x1) + 8, r1: tileR(Z.z1) + 8 };
  const src = entries.map(e => ({ c: tileC(e.x), r: tileR(e.z) }));
  exitDir = entries.map(e => ({ c: tileC(e.x), r: tileR(e.z), dx: -e.dx, dz: -e.dz }));
  peopleF.setup(src, box, (c, r) => walkable(c, r) ? (road[r * W + c] ? 0 : 5) : -1);
  carF.setup(src, box, (c, r) => walkable(c, r) ? (road[r * W + c] ? 0 : 60) : -1);
  peopleF.step(1e4, 0); carF.step(1e4, 0);
  const inZ = (x, z) => x > Z.x0 + 3 && x < Z.x1 - 3 && z > Z.z0 + 3 && z < Z.z1 - 3;
  const far = (x, z) => !avoid || Math.hypot(x - avoid.x, z - avoid.z) > 10;
  // 人：區域裡隨便挑走得到出口的空地（偏好建築旁邊 = 從樓裡跑出來）
  for (let k = 0; k < CIV.people * 30 && people.length < Math.min(MAXP, CIV.people); k++) {
    const x = RR(Z.x0, Z.x1), z = RR(Z.z0, Z.z1);
    if (!inZ(x, z) || !free(x, z) || !far(x, z) || peopleF.distAt(x, z) === Infinity) continue;
    const c = tileC(x), r = tileR(z);
    let nb = 0;
    for (let d = 0; d < 4; d++) if (!walkable(c + [1, -1, 0, 0][d], r + [0, 0, 1, -1][d])) nb++;
    if (!nb && rnd() < 0.55) continue;
    // 一小群一起（2～4 個）
    const n = rnd() < 0.5 ? 1 : 2 + Math.floor(rnd() * 3);
    for (let i = 0; i < n && people.length < MAXP; i++) {
      const px = x + RR(-0.4, 0.4), pz = z + RR(-0.4, 0.4);
      if (!free(px, pz)) continue;
      people.push({ x: px, z: pz, vx: 0, vz: 0, yaw: rnd() * 6.28, sp: RR(CIV.walk[0], CIV.walk[1]), wait: RR(CIV.wait[0], CIV.wait[1]), ph: rnd() * 6.28,
        dead: false, out: 0, shirt: SHIRT[Math.floor(rnd() * SHIRT.length)], pants: PANTS[Math.floor(rnd() * PANTS.length)], skin: SKIN[Math.floor(rnd() * SKIN.length)] });
    }
  }
  // 車：馬路上，彼此隔開
  for (let k = 0; k < CIV.cars * 60 && cars.length < Math.min(MAXC, CIV.cars); k++) {
    const x = RR(Z.x0, Z.x1), z = RR(Z.z0, Z.z1), c = tileC(x), r = tileR(z);
    if (!inZ(x, z) || !road[r * W + c] || !free(x, z) || !far(x, z) || carF.distAt(x, z) === Infinity) continue;
    if (cars.some(q => Math.hypot(q.x - x, q.z - z) < 4)) continue;
    const d = carF.dirAt(x, z, tmpD);
    cars.push({ x, z, v: 0, yaw: d ? Math.atan2(d.x, d.z) : rnd() * 6.28, top: RR(CIV.drive[0], CIV.drive[1]), wait: RR(CIV.wait[0], CIV.wait[1]) * 0.7, dead: 0, out: 0, flat: 1,
      paint: PAINT[Math.floor(rnd() * PAINT.length)] });
  }
  draw();
}

// 附近有沒有出口：到了就順著路往外走
function exitNear(x, z) {
  const c = tileC(x), r = tileR(z);
  for (const e of exitDir) if (Math.abs(e.c - c) <= 1 && Math.abs(e.r - r) <= 1) return e;
  return null;
}
// 爆炸（fx.js explosion 呼叫）：範圍內的人沒了、車燒掉；再外面一圈的人馬上跑
function blast(x, z, s) {
  const kr = 0.7 + 0.9 * s, fr = 6 + 6 * s;
  for (const p of people) {
    if (p.dead) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < kr) killP(p, p.x - x, p.z - z);
    else if (d < fr) p.wait = Math.min(p.wait, 0.15);
  }
  for (const q of cars) {
    if (q.dead) continue;
    const d = Math.hypot(q.x - x, q.z - z);
    if (d < kr + 0.4) burnCar(q, false);
    else if (d < fr) q.wait = 0;
  }
}
BLAST.fn = blast;
function killP(p, dx = 0, dz = 0) {
  p.dead = true;
  spawnPuff({ x: p.x, y: 0.2, z: p.z, vx: dx * 0.5, vy: 0.4, vz: dz * 0.5, life: 0.9, s: 0.22, c0: 0x8a847a, c1: 0x5a5650, drag: 2 });
}
function burnCar(q, crushed) {
  q.dead = 1; q.v = 0;
  if (crushed) q.flat = 0.45;
  q.paint = CHAR;
  smoke(q.x, 0.4, q.z, 2, 0.8, 0x2c2c30);
}

let lastT = 0;
// 每幀（main.js）
export function updateCivilians(dt, mechs, now) {
  if (HEADLESS || !meshes || (!people.length && !cars.length)) return;
  peopleF.step(1.2, now); carF.step(0.8, now);
  // 機體：太靠近 = 踩到；附近的開始跑
  const ms = mechs.filter(m => m.alive && !m.drop && !m.fly && (m.flyH ?? 0) < 0.3);
  // 分散：每格一桶
  const buckets = new Map();
  for (const p of people) if (!p.dead && !p.out) { const k = tileR(p.z) * W + tileC(p.x); (buckets.get(k) ?? buckets.set(k, []).get(k)).push(p); }
  for (const p of people) {
    if (p.dead) continue;
    if (!free(p.x, p.z)) { killP(p); continue; }   // 殘骸 / 建築壓到那格
    let fx = 0, fz = 0, scared = 0;
    for (const m of ms) {
      const dx = p.x - m.x, dz = p.z - m.z, d = Math.hypot(dx, dz);
      if (d < m.r * CIV.mechR) { killP(p, m.vx * 0.2, m.vz * 0.2); sfx.crunch?.({ x: p.x, z: p.z }); break; }
      if (d < CIV.fear) { scared = 1; const k = (CIV.fear - d) / CIV.fear * 1.6 / (d || 1); fx += dx * k; fz += dz * k; }
    }
    if (p.dead) continue;
    if (scared) p.wait = Math.min(p.wait, 0);
    if ((p.wait -= dt) > 0) { p.vx *= 0.8; p.vz *= 0.8; continue; }
    if (p.out) {   // 出了出口：順著路往外走，時間到就消失
      p.out += dt; fx = p.ex; fz = p.ez;
      if (p.out > CIV.leaveT) { p.dead = true; continue; }
    } else {
      const e = exitNear(p.x, p.z);
      if (e) { p.out = 0.001; p.ex = e.dx; p.ez = e.dz; }
      const d = peopleF.dirAt(p.x, p.z, tmpD);
      if (d) { fx += d.x; fz += d.z; }
      // 分散：同一格、隔壁格的人
      const c = tileC(p.x), r = tileR(p.z);
      for (let rr = r - 1; rr <= r + 1; rr++) for (let cc = c - 1; cc <= c + 1; cc++) {
        const b = buckets.get(rr * W + cc);
        if (b) for (const o of b) { if (o === p) continue; const dx = p.x - o.x, dz = p.z - o.z, l2 = dx * dx + dz * dz; if (l2 < 0.12 && l2 > 1e-6) { const l = Math.sqrt(l2); fx += dx / l * (0.35 - l) * 4; fz += dz / l * (0.35 - l) * 4; } }
      }
    }
    const fl = Math.hypot(fx, fz);
    const sp = p.sp * (scared ? 1.35 : 1);
    const tx = fl > 1e-3 ? fx / fl * sp : 0, tz = fl > 1e-3 ? fz / fl * sp : 0;
    const a = Math.min(1, dt * 6);
    p.vx += (tx - p.vx) * a; p.vz += (tz - p.vz) * a;
    const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt;
    if (p.out || free(nx, p.z)) p.x = nx; else p.vx = 0;
    if (p.out || free(p.x, nz)) p.z = nz; else p.vz = 0;
    const v = Math.hypot(p.vx, p.vz);
    if (v > 0.2) p.yaw = Math.atan2(p.vx, p.vz);
    p.ph += dt * v * 9;
  }
  for (const q of cars) {
    if (q.dead) continue;
    if (!free(q.x, q.z) && !q.out) { burnCar(q, true); continue; }
    let crushed = false, slow = 1;
    const hx = Math.sin(q.yaw), hz = Math.cos(q.yaw);
    for (const m of ms) {
      const dx = q.x - m.x, dz = q.z - m.z, d = Math.hypot(dx, dz);
      if (d < m.r * 0.8 + 0.35) { crushed = true; break; }
      if (d < CIV.fear + 2) q.wait = 0;
      // 前面有機體：減速（不往它身上開）
      const ahead = -(dx * hx + dz * hz);
      if (ahead > 0 && ahead < 5 && Math.abs(dx * hz - dz * hx) < m.r + 0.8) slow = Math.min(slow, Math.max(0, (ahead - 1.5) / 3.5));
    }
    if (crushed) { burnCar(q, true); sfx.crunch?.({ x: q.x, z: q.z }); continue; }
    for (const o of cars) {   // 前面有車：跟車
      if (o === q) continue;
      const dx = o.x - q.x, dz = o.z - q.z, ahead = dx * hx + dz * hz;
      if (ahead > 0 && ahead < 2.6 && Math.abs(dx * hz - dz * hx) < 0.8) slow = Math.min(slow, Math.max(0, (ahead - 1.3) / 1.3));
    }
    if ((q.wait -= dt) > 0) continue;
    let want = q.yaw;
    if (q.out) {
      q.out += dt;
      want = Math.atan2(q.ex, q.ez);
      if (q.out > CIV.leaveT) { q.dead = 2; continue; }
    } else {
      const e = exitNear(q.x, q.z);
      if (e) { q.out = 0.001; q.ex = e.dx; q.ez = e.dz; }
      const d = carF.dirAt(q.x, q.z, tmpD);
      if (d) want = Math.atan2(d.x, d.z);
    }
    let da = want - q.yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
    q.yaw += Math.max(-2.4 * dt, Math.min(2.4 * dt, da));
    const target = q.top * slow * (Math.abs(da) > 1 ? 0.45 : 1);
    q.v += Math.max(-8 * dt, Math.min(3 * dt, target - q.v));
    const nx = q.x + Math.sin(q.yaw) * q.v * dt, nz = q.z + Math.cos(q.yaw) * q.v * dt;
    if (q.out || (free(nx, nz) && free(nx + Math.sin(q.yaw) * 0.5, nz + Math.cos(q.yaw) * 0.5))) { q.x = nx; q.z = nz; }
    else q.v = 0;
  }
  // 整理：消失的人拿掉（死掉的車留著當焦黑車殼，出了出口的車拿掉）
  if (now - lastT > 2) {
    lastT = now;
    for (let i = people.length - 1; i >= 0; i--) if (people[i].dead) people.splice(i, 1);
    for (let i = cars.length - 1; i >= 0; i--) if (cars[i].dead === 2) cars.splice(i, 1);
  }
  draw();
}

function setI(mesh, i, x, y, z, yaw, pitch, sy, hex) {
  E.set(pitch, yaw, 0, 'YXZ'); Q.setFromEuler(E);
  M4.compose(P3.set(x, y, z), Q, S3.set(1, sy, 1));
  mesh.setMatrixAt(i, M4);
  col.setHex(hex); mesh.instanceColor.setXYZ(i, col.r, col.g, col.b);
}
function draw() {
  const { legs, body, head, car, cab } = meshes;
  let n = 0;
  for (const p of people) {
    if (p.dead) continue;
    const v = Math.hypot(p.vx, p.vz), run = Math.min(1, v / 1.2), bob = Math.abs(Math.sin(p.ph)) * 0.05 * run, lean = 0.3 * run;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    setI(legs, n, p.x, bob * 0.5, p.z, p.yaw, 0, 1 - 0.15 * run * Math.abs(Math.cos(p.ph)), p.pants);
    setI(body, n, p.x + fx * 0.05 * run, 0.21 + bob, p.z + fz * 0.05 * run, p.yaw, lean, 1, p.shirt);
    setI(head, n, p.x + fx * 0.11 * run, 0.43 + bob, p.z + fz * 0.11 * run, p.yaw, lean, 1, p.skin);
    n++;
  }
  for (const m of [legs, body, head]) { m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
  let k = 0;
  for (const q of cars) {
    if (q.dead === 2) continue;
    const hx = Math.sin(q.yaw), hz = Math.cos(q.yaw);
    setI(car, k, q.x, 0.06 * q.flat, q.z, q.yaw, 0, q.flat, q.paint);
    setI(cab, k, q.x - hx * 0.08, 0.06 * q.flat + 0.24 * q.flat, q.z - hz * 0.08, q.yaw, 0, q.flat, q.dead ? CHAR : 0x1c2430);
    k++;
  }
  for (const m of [car, cab]) { m.count = k; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
}

export const civInfo = () => ({ people: people.filter(p => !p.dead).length, out: people.filter(p => p.out && !p.dead).length, cars: cars.filter(q => !q.dead).length, carsDead: cars.filter(q => q.dead === 1).length, fieldBuilds: peopleF.builds + carF.builds, ready: !!peopleF.ready && !!carF.ready });
export const civDebug = () => ({ people, cars, peopleF, carF });   // 測試用
