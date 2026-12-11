// ---------- 逃難的人車（2026-12-08，只有畫面）----------
// 有作戰區域、有馬路的地圖（市區 / 野外）：開打的時候區域裡散著一些路人和民用車，照「出口流場」（flowfield.js）往地圖的出口（增援開進來的那幾個路口，objectives.js entriesOf）逃
//   人：兩格方塊高（腳 + 身體，加一顆小頭），跑步；車：照另一份只走馬路的流場開，看到前面有機體會減速
//   機體靠近、附近爆炸 → 馬上跑（其他人一開始愣幾秒才跑）；車被踩扁、炸到變成焦黑的車殼
//   死法（2026-12-08，照死因；血腥效果 BAL.gore 關掉 = 只倒下、沒有血和肉塊）：
//     流彈打到（子彈飛得夠低才打得到，fx.js SHOT）：往子彈的方向倒下，噴一點血霧、地上一攤血
//     被機體踩到：壓扁貼在地上，血和肉塊往兩邊噴；屍體再被踩到不會再噴
//     爆炸中心：整個人炸開：頭、身體、兩條腿各自飛出去翻滾（gore.js），一把肉塊 + 血霧，落地的地方流血；外圈被震倒
//     殘骸壓到那格：只看得到一攤血從底下滲出來
//   到出口之後順著路往外走一小段就消失
// 逃難潮（2026-12-11）：設定「路人數量」（CROWD：少 / 多 / 逃難潮）
//   持續湧出：戰鬥中從建築門口（貼著建築的空地）一群一群冒出來，玩家附近的門優先 → 街上一直維持幾百到上千人
//   車陣：車被前面的車 / 車殼 / 人群擋住太久 → 駕駛棄車（跑出 1～2 個人），車留在原地變成擋路的空車（機體踩得扁、炸得燒）；
//     焦黑車殼、空車蓋住的格子：車的流場不能走（其他車繞路，繞不過去就跟著塞、跟著棄車），人的流場繞一點、從車旁邊擠過去
//   機體殘骸、倒塌的建築改了地形（gridVer）→ 兩份流場重算 → 通道被斷就繞路，整區被封死的人只會躲機體
//   屍體另外一份（環狀，最多 CIV.corpses 具，滿了蓋掉最舊的），停住之後不再更新；換場清掉
//   效能：人和車都分格（每格一串），推擠、流彈、撞車只看附近幾格；矩陣直接寫進 InstancedMesh 的陣列
// 無頭模擬不跑這個（不影響戰鬥、不吃亂數）；以後一戰模式的步兵、小型載具從壕溝往前推，用同一套流場 + 分散 + 閃避
import * as THREE from 'three';
import { HEADLESS, scene } from './core.js';
import { H, W, grid, tileC, tileR, toWorldX, toWorldZ } from './arena.js';
import { BLAST, SHOT, smoke, spawnPuff } from './fx.js';
import { BAL } from './parts.js';
import { bloodMist, bloodPool, clearGore, gib, meatSpray } from './gore.js';
import { combatZone } from './combatzone.js';
import { makeExitField } from './flowfield.js';
import { sfx } from './audio.js';

export const CIV = { on: true, walk: [1.1, 1.7], drive: [3.2, 4.4], wait: [0.5, 7], fear: 7, mechR: 0.85, leaveT: 3.5, corpses: 1500, stuckT: [4, 9], skip: ['canyon', 'forest', 'grove', 'buried'] };   // skip：荒郊野外的骨架沒有路人
// 路人數量（設定）：people / cars = 開場撒幾個；live = 同時最多幾個活人（湧出補到這個數）；stream = 每秒最多湧出幾人；carTop = 同時最多幾輛在開的車、carStream = 每秒最多開出幾輛
export const CROWD = {
  few: { people: 150, cars: 20, live: 220, stream: 0, carTop: 20, carStream: 0 },
  many: { people: 350, cars: 45, live: 700, stream: 25, carTop: 50, carStream: 1.5 },
  flood: { people: 700, cars: 80, live: 1600, stream: 90, carTop: 90, carStream: 3 },
};
let level = 'flood';
export const setCrowd = k => { if (CROWD[k]) level = k; };
const LIVE_CAP = 1700, CAR_CAP = 220;
let seed = 1;
const rnd = () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 0) / 4294967296; };
const RR = (a, b) => a + rnd() * (b - a);

const people = [], cars = [];
let meshes = null, road = null, carBlock = null, exitDir = [], doors = null, roadTiles = null;
let cslot = null, cnext = 0, cused = 0, cDirty = false;   // 屍體：環狀的格子
let pHead = null, pNext = null, pUsed = null, pUsedN = 0, cHead = null, cNext = null, cUsedK = null, cUsedN = 0;   // 分格：人、車
let acc = 0, carAcc = 0, crunchT = 0;
const peopleF = makeExitField(1.5), carF = makeExitField(1.5);
const tmpD = { x: 0, z: 0 }, M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(), col = new THREE.Color();
const SHIRT = [0x8a3b32, 0x2f5a8a, 0xc9b27a, 0x4f6e3a, 0xd8d2c4, 0x5a4a6a, 0xb86a2e, 0x39424e, 0x9c9c9c, 0x6e2a3e];
const PANTS = [0x2a2e38, 0x3a3226, 0x23262c, 0x4a4a52, 0x31384a];
const SKIN = [0xe0b48c, 0xc48d62, 0x8d5a3a, 0xf0caa0];
const PAINT = [0xb8b8b4, 0x9a2a22, 0x23324e, 0xd8d4c8, 0x2c2c2e, 0x6a7a5a, 0xc8a23a, 0x4a5e7a];
const CHAR = 0x2a2420, GLASS = 0x1c2430;
const linC = new Map();   // 顏色 → 線性 rgb（跟 Color.setHex 一樣的轉換）
const lin = hex => { let v = linC.get(hex); if (!v) { col.setHex(hex); v = [col.r, col.g, col.b]; linC.set(hex, v); } return v; };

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
  // 人：腳（0.22 高）+ 身體（0.22）+ 頭；屍體同樣三塊另外一份；車：車身 + 車廂
  const C = CIV.corpses;
  return { legs: mk(0.15, 0.22, 0.1, LIVE_CAP), body: mk(0.2, 0.22, 0.13, LIVE_CAP), head: mk(0.11, 0.11, 0.11, LIVE_CAP),
    cLegs: mk(0.15, 0.22, 0.1, C), cBody: mk(0.2, 0.22, 0.13, C), cHead: mk(0.11, 0.11, 0.11, C),
    car: mk(0.52, 0.24, 1.05, CAR_CAP), cab: mk(0.44, 0.2, 0.52, CAR_CAP) };
}

// 矩陣直接寫進陣列：先轉 pitch（繞 x）再轉 yaw（繞 y），y 方向縮放 sy（= Euler 'YXZ' 的 compose）
function setM(m, i, x, y, z, yaw, pitch, sy) {
  const e = m.instanceMatrix.array, o = i * 16, cy = Math.cos(yaw), sY = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  e[o] = cy; e[o + 1] = 0; e[o + 2] = -sY; e[o + 3] = 0;
  e[o + 4] = sY * sp * sy; e[o + 5] = cp * sy; e[o + 6] = cy * sp * sy; e[o + 7] = 0;
  e[o + 8] = sY * cp; e[o + 9] = -sp; e[o + 10] = cy * cp; e[o + 11] = 0;
  e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
}
function setC(m, i, rgb) { const a = m.instanceColor.array, o = i * 3; a[o] = rgb[0]; a[o + 1] = rgb[1]; a[o + 2] = rgb[2]; }
function hideM(m, i) { m.instanceMatrix.array.fill(0, i * 16, i * 16 + 16); }
function upload(m, n) {
  m.count = n;
  const a = m.instanceMatrix, c = m.instanceColor;
  a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, n) * 16); a.needsUpdate = true;
  c.clearUpdateRanges(); c.addUpdateRange(0, Math.max(1, n) * 3); c.needsUpdate = true;
}

export function clearCivilians() {
  people.length = 0; cars.length = 0;
  clearGore();
  peopleF.setup([], { c0: 0, r0: 0, c1: 0, r1: 0 }, () => -1);
  carF.setup([], { c0: 0, r0: 0, c1: 0, r1: 0 }, () => -1);
  if (cslot) cslot.fill(null);
  cnext = cused = 0; acc = carAcc = 0; pUsedN = cUsedN = 0;
  doors = roadTiles = null;
  if (meshes) for (const k in meshes) meshes[k].count = 0;
}

const walkable = (c, r) => c >= 0 && r >= 0 && c < W && r < H && grid[r][c] !== '#' && grid[r][c] !== 'v';
const free = (x, z) => walkable(tileC(x), tileR(z));
const lvl = () => CROWD[level] ?? CROWD.flood;

function newPerson(x, z, wait) {
  const shirt = SHIRT[Math.floor(rnd() * SHIRT.length)], pants = PANTS[Math.floor(rnd() * PANTS.length)], skin = SKIN[Math.floor(rnd() * SKIN.length)];
  const p = { x, z, vx: 0, vz: 0, yaw: rnd() * 6.28, sp: RR(CIV.walk[0], CIV.walk[1]), wait, ph: rnd() * 6.28, dead: false, gone: false, out: 0, slot: -1,
    shirt, pants, skin, cs: lin(shirt), cp: lin(pants), ck: lin(skin) };
  people.push(p);
  return p;
}

// 換場地之後（main.js resetWorld，作戰區域設好之後）：撒人車、算流場
export function spawnCivilians(map, entries, avoid = null) {
  clearCivilians();
  const Z = combatZone();
  if (HEADLESS || !CIV.on || !Z || !map?.roads?.length || !entries?.length || CIV.skip.includes(map.layout)) return;
  meshes ??= makeMeshes();
  cslot ??= new Array(CIV.corpses).fill(null);
  seed = (map.seed ?? 1) * 7919 + (Date.now() & 0xffff) | 1;
  road = new Uint8Array(W * H); carBlock = new Uint8Array(W * H);
  pHead = new Int32Array(W * H).fill(-1); pNext = new Int32Array(LIVE_CAP + 64); pUsed = new Int32Array(LIVE_CAP + 64);
  cHead = new Int32Array(W * H).fill(-1); cNext = new Int32Array(CAR_CAP); cUsedK = new Int32Array(CAR_CAP);
  for (const R of map.roads) for (let r = Math.max(0, R.y); r < Math.min(H, R.y + R.h); r++) for (let c = Math.max(0, R.x); c < Math.min(W, R.x + R.w); c++) road[r * W + c] = 1;
  const box = { c0: tileC(Z.x0) - 8, r0: tileR(Z.z0) - 8, c1: tileC(Z.x1) + 8, r1: tileR(Z.z1) + 8 };
  const src = entries.map(e => ({ c: tileC(e.x), r: tileR(e.z) }));
  exitDir = entries.map(e => ({ c: tileC(e.x), r: tileR(e.z), dx: -e.dx, dz: -e.dz }));
  // 人：馬路 0、空地 5、有車殼 / 空車 +8（從旁邊擠過去）；車：只走馬路，車殼 / 空車那格不能走
  peopleF.setup(src, box, (c, r) => walkable(c, r) ? (road[r * W + c] ? 0 : 5) + (carBlock[r * W + c] ? 8 : 0) : -1);
  carF.setup(src, box, (c, r) => walkable(c, r) && !carBlock[r * W + c] ? (road[r * W + c] ? 0 : 60) : -1);
  peopleF.step(1e4, 0); carF.step(1e4, 0);
  // 門口（湧出的地方）：作戰區域裡貼著建築的空地；開出來的車：區域裡的馬路
  const dl = [], rl = [];
  for (let r = Math.max(1, tileR(Z.z0) + 2); r <= Math.min(H - 2, tileR(Z.z1) - 2); r++) for (let c = Math.max(1, tileC(Z.x0) + 2); c <= Math.min(W - 2, tileC(Z.x1) - 2); c++) {
    if (!walkable(c, r)) continue;
    if (road[r * W + c]) rl.push(r * W + c);
    if (grid[r][c + 1] === '#' || grid[r][c - 1] === '#' || grid[r + 1][c] === '#' || grid[r - 1][c] === '#') dl.push(r * W + c);
  }
  doors = Int32Array.from(dl); roadTiles = Int32Array.from(rl);
  const inZ = (x, z) => x > Z.x0 + 3 && x < Z.x1 - 3 && z > Z.z0 + 3 && z < Z.z1 - 3;
  const far = (x, z) => !avoid || Math.hypot(x - avoid.x, z - avoid.z) > 10;
  const lv = lvl();
  // 人：區域裡隨便挑走得到出口的空地（偏好建築旁邊 = 從樓裡跑出來）
  for (let k = 0; k < lv.people * 30 && people.length < Math.min(LIVE_CAP, lv.people); k++) {
    const x = RR(Z.x0, Z.x1), z = RR(Z.z0, Z.z1);
    if (!inZ(x, z) || !free(x, z) || !far(x, z) || peopleF.distAt(x, z) === Infinity) continue;
    const c = tileC(x), r = tileR(z);
    let nb = 0;
    for (let d = 0; d < 4; d++) if (!walkable(c + [1, -1, 0, 0][d], r + [0, 0, 1, -1][d])) nb++;
    if (!nb && rnd() < 0.55) continue;
    // 一小群一起（2～4 個）
    const n = rnd() < 0.5 ? 1 : 2 + Math.floor(rnd() * 3);
    for (let i = 0; i < n && people.length < LIVE_CAP; i++) {
      const px = x + RR(-0.4, 0.4), pz = z + RR(-0.4, 0.4);
      if (free(px, pz)) newPerson(px, pz, RR(CIV.wait[0], CIV.wait[1]));
    }
  }
  // 車：馬路上，彼此隔開
  for (let k = 0; k < lv.cars * 60 && cars.length < Math.min(CAR_CAP, lv.cars); k++) {
    const x = RR(Z.x0, Z.x1), z = RR(Z.z0, Z.z1);
    if (!inZ(x, z) || !far(x, z)) continue;
    addCar(x, z, RR(CIV.wait[0], CIV.wait[1]) * 0.7);
  }
  draw(true);
}
function addCar(x, z, wait) {
  const c = tileC(x), r = tileR(z);
  if (cars.length >= CAR_CAP || !road[r * W + c] || carBlock[r * W + c] || !free(x, z) || carF.distAt(x, z) === Infinity) return null;
  if (cars.some(q => q.dead !== 2 && Math.abs(q.x - x) < 4 && Math.abs(q.z - z) < 4 && Math.hypot(q.x - x, q.z - z) < 4)) return null;
  const d = carF.dirAt(x, z, tmpD);
  const q = { x, z, v: 0, yaw: d ? Math.atan2(d.x, d.z) : rnd() * 6.28, top: RR(CIV.drive[0], CIV.drive[1]), wait, dead: 0, out: 0, flat: 1, stuck: 0, stuckT: RR(CIV.stuckT[0], CIV.stuckT[1]),
    paint: PAINT[Math.floor(rnd() * PAINT.length)] };
  cars.push(q);
  return q;
}

// 附近有沒有出口：到了就順著路往外走
function exitNear(x, z) {
  const c = tileC(x), r = tileR(z);
  for (const e of exitDir) if (Math.abs(e.c - c) <= 1 && Math.abs(e.r - r) <= 1) return e;
  return null;
}
// 爆炸（fx.js explosion 呼叫）：範圍內的人沒了、車燒掉；再外面一圈的人馬上跑
function blast(x, z, s) {
  if (!meshes || !cslot) return;
  const kr = 0.7 + 0.9 * s, fr = 6 + 6 * s, kr2 = kr * 1.7;
  for (const p of people) {
    if (p.dead) continue;
    const dx = p.x - x, dz = p.z - z;
    if (Math.abs(dx) > fr || Math.abs(dz) > fr) continue;
    const d = Math.hypot(dx, dz), ux = dx / (d || 1), uz = dz / (d || 1);
    if (d < kr) blowApart(p, ux, uz, s, d / kr);
    else if (d < kr2) die(p, 'knock', ux * (2 + 2 * s), uz * (2 + 2 * s));
    else if (d < fr) p.wait = Math.min(p.wait, 0.15);
  }
  if (BAL.gore) for (let i = 0; i < cused; i++) {   // 屍體在爆炸中心：再炸開一次
    const p = cslot[i];
    if (!p || p.gone || Math.abs(p.x - x) > kr || Math.abs(p.z - z) > kr) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < kr) blowApart(p, (p.x - x) / (d || 1), (p.z - z) / (d || 1), s, d / kr);
  }
  for (const q of cars) {
    if (q.dead === 1 || q.dead === 2) continue;
    const d = Math.hypot(q.x - x, q.z - z);
    if (d < kr + 0.4) burnCar(q, false);
    else if (d < fr && !q.dead) q.wait = 0;
  }
}
BLAST.list.push(blast);
// 死掉：留下屍體（corpse：fy = 倒的方向、f = 倒下的進度、flat = 壓扁、vx / vz = 被推著滑）；放進屍體的環（滿了蓋掉最舊的）
function die(p, cause, dx = 0, dz = 0) {
  const g = BAL.gore, l = Math.hypot(dx, dz);
  p.dead = true;
  p.corpse = { fy: l > 0.01 ? Math.atan2(dx, dz) : rnd() * 6.28, f: 0, flat: 1, vx: cause === 'knock' ? dx : 0, vz: cause === 'knock' ? dz : 0, dirty: true };
  const ux = l > 0.01 ? dx / l : 0, uz = l > 0.01 ? dz / l : 0;
  if (cause !== 'buried') {
    const old = cslot[cnext];
    if (old) old.gone = true;
    cslot[cnext] = p; p.slot = cnext;
    cnext = (cnext + 1) % cslot.length; cused = Math.max(cused, p.slot + 1);
  }
  if (cause === 'crush') {
    p.corpse.f = 1; p.corpse.flat = 0.25; p.corpse.squashed = true;
    if (g) { bloodPool(p.x, p.z, R2(0.5, 0.75)); meatSpray(p.x, 0.08, p.z, 7, 1.4, ux * 1.2, uz * 1.2); bloodMist(p.x, 0.12, p.z, 4, 1.3, ux, uz); }
    else dust(p);
  } else if (cause === 'shot') {
    if (g) { bloodMist(p.x, 0.32, p.z, 3, 0.9, ux * 1.5, uz * 1.5); bloodPool(p.x + ux * 0.3, p.z + uz * 0.3, R2(0.4, 0.55)); meatSpray(p.x, 0.3, p.z, 2, 0.8, ux * 1.5, uz * 1.5); }
  } else if (cause === 'knock') {
    if (g) { bloodMist(p.x, 0.25, p.z, 2, 0.8, ux, uz); bloodPool(p.x + ux * 0.6, p.z + uz * 0.6, R2(0.3, 0.45)); }
    else dust(p);
  } else if (cause === 'buried') {   // 殘骸 / 建築壓到：看不到人，只有血滲出來
    p.gone = true;
    if (g) bloodPool(p.x, p.z, R2(0.5, 0.8)); else dust(p);
  }
}
const R2 = (a, b) => a + Math.random() * (b - a);
function dust(p) { spawnPuff({ x: p.x, y: 0.2, z: p.z, vy: 0.4, life: 0.9, s: 0.22, c0: 0x8a847a, c1: 0x5a5650, drag: 2 }); }
// 屍體不見了（炸開、被殘骸蓋住）：那格藏起來
function corpseGone(p) {
  p.gone = true;
  if (p.slot >= 0 && cslot[p.slot] === p) { for (const k of ['cLegs', 'cBody', 'cHead']) hideM(meshes[k], p.slot); cDirty = true; }
}
// 炸開：k = 離爆炸中心多遠（0 = 正中間：只剩肉塊和血霧）
function blowApart(p, ux, uz, s, k) {
  if (!BAL.gore) { if (!p.dead) die(p, 'knock', ux * (3 + 3 * s), uz * (3 + 3 * s)); return; }
  p.dead = true;
  corpseGone(p);
  const pw = 3 + 4 * s, up = 3 + 3 * s, y = 0.25;
  const thr = (oy, sx, sy, sz, c, bleed) => gib({ x: p.x, y: oy, z: p.z, vx: ux * pw * R2(0.5, 1.2) + R2(-1.5, 1.5), vy: up * R2(0.6, 1.3), vz: uz * pw * R2(0.5, 1.2) + R2(-1.5, 1.5), sx, sy, sz, c, bleed, spin: 12 });
  if (k > 0.35) {   // 殘肢：頭、身體、兩條腿
    thr(0.47, 0.11, 0.11, 0.11, p.skin, 0.2);
    thr(0.32, 0.2, 0.2, 0.13, p.shirt, 0.3);
    thr(0.11, 0.07, 0.22, 0.1, p.pants, 0.22);
    if (rnd() < 0.7) thr(0.11, 0.07, 0.22, 0.1, p.pants, 0.22);
  }
  meatSpray(p.x, y, p.z, 9 + Math.round(6 * s), 2 + 2 * s, ux * pw * 0.4, uz * pw * 0.4);
  bloodMist(p.x, y, p.z, 8, 1.6 + s, ux * 1.5, uz * 1.5);
  bloodPool(p.x, p.z, R2(0.5, 0.8));
}
// 流彈（weapons.js 每顆子彈每一步）：飛得夠低（人只有 0.55 高）、從人旁邊 0.15 格內經過 = 打到；只看線段經過的那幾格
function shot(x, y, z, dx, dy, dz, len) {
  if (!people.length || !pHead || (y > 0.6 && y + dy * len > 0.6)) return;
  const ex = x + dx * len, ez = z + dz * len;
  const c0 = Math.max(0, tileC(Math.min(x, ex)) - 1), c1 = Math.min(W - 1, tileC(Math.max(x, ex)) + 1), r0 = Math.max(0, tileR(Math.min(z, ez)) - 1), r1 = Math.min(H - 1, tileR(Math.max(z, ez)) + 1);
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > 400) return;   // 一步飛太遠（不會發生）：不算
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    for (let i = pHead[r * W + c]; i >= 0; i = pNext[i]) {
      const p = people[i];
      if (!p || p.dead) continue;
      const ox = p.x - x, oz = p.z - z, t = ox * dx + oz * dz;
      if (t < 0 || t > len) continue;
      if ((ox - dx * t) ** 2 + (oz - dz * t) ** 2 > 0.0225) continue;
      if (y + dy * t > 0.6) continue;
      die(p, 'shot', dx, dz);
    }
  }
}
SHOT.list.push(shot);
// 車殼 / 空車蓋住的格子：車的流場不能走、人的流場繞一點
function blockCar(q) {
  const hx = Math.sin(q.yaw), hz = Math.cos(q.yaw);
  const ks = new Set([0, 0.4, -0.4].map(a => tileR(q.z + hz * a) * W + tileC(q.x + hx * a)));
  for (const k of ks) if (k >= 0 && k < carBlock.length && carBlock[k] < 255) carBlock[k]++;
  carF.dirty(); peopleF.dirty();
}
function burnCar(q, crushed) {
  const was = q.dead;
  q.dead = 1; q.v = 0;
  if (crushed) q.flat = 0.45;
  q.paint = CHAR;
  smoke(q.x, 0.4, q.z, 2, 0.8, 0x2c2c30);
  if (was !== 3) blockCar(q);
}
// 棄車：駕駛（和乘客）跑出來，車留在原地擋路
function abandon(q) {
  q.dead = 3; q.v = 0;
  blockCar(q);
  const hx = Math.sin(q.yaw), hz = Math.cos(q.yaw), n = rnd() < 0.6 ? 1 : 2;
  for (let i = 0; i < n && people.length < LIVE_CAP; i++) {
    const s = i ? -1 : 1, x = q.x + hz * 0.42 * s, z = q.z - hx * 0.42 * s;
    if (free(x, z)) newPerson(x, z, RR(0, 0.4));
  }
}

// 屍體：倒下、被震飛的往外滑；被機體踩到壓扁（再噴一次）、被殘骸蓋住就不畫；回傳有沒有動
function corpseStep(p, dt, ms) {
  const C = p.corpse;
  let ch = false;
  if (C.f < 1) { C.f = Math.min(1, C.f + dt * 3.2); ch = true; }
  if (C.vx || C.vz) {
    const nx = p.x + C.vx * dt, nz = p.z + C.vz * dt;
    if (free(nx, nz)) { p.x = nx; p.z = nz; } else C.vx = C.vz = 0;
    const k = Math.max(0, 1 - dt * 5); C.vx *= k; C.vz *= k;
    if (Math.abs(C.vx) + Math.abs(C.vz) < 0.05) C.vx = C.vz = 0;
    ch = true;
  }
  if (!free(p.x, p.z)) { corpseGone(p); return false; }
  if (C.squashed) return ch;
  for (const m of ms) if (Math.abs(p.x - m.x) < m.r && Math.abs(p.z - m.z) < m.r && Math.hypot(p.x - m.x, p.z - m.z) < m.r * CIV.mechR) {
    C.squashed = true; C.flat = 0.25; C.f = 1; ch = true;
    if (BAL.gore) { bloodPool(p.x, p.z, R2(0.45, 0.6)); meatSpray(p.x, 0.06, p.z, 4, 1.1); }
    break;
  }
  return ch;
}

// 分格：每格一串（pHead → pNext），只記用到的格子，下一幀清掉
function bucketPeople() {
  for (let i = 0; i < pUsedN; i++) pHead[pUsed[i]] = -1;
  pUsedN = 0;
  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    if (p.dead || p.out) continue;
    const c = tileC(p.x), r = tileR(p.z);
    if (c < 0 || r < 0 || c >= W || r >= H) continue;
    const k = r * W + c;
    if (pHead[k] < 0) pUsed[pUsedN++] = k;
    pNext[i] = pHead[k]; pHead[k] = i;
  }
}
function bucketCars() {
  for (let i = 0; i < cUsedN; i++) cHead[cUsedK[i]] = -1;
  cUsedN = 0;
  for (let i = 0; i < cars.length; i++) {
    const q = cars[i];
    if (q.dead === 2) continue;
    const c = tileC(q.x), r = tileR(q.z);
    if (c < 0 || r < 0 || c >= W || r >= H) continue;
    const k = r * W + c;
    if (cHead[k] < 0) cUsedK[cUsedN++] = k;
    cNext[i] = cHead[k]; cHead[k] = i;
  }
}
// 玩家附近 rIn～rOut 格的圓環裡隨便挑一格（湧出的地方要看得到）；沒有玩家就從整張清單挑
const isDoor = (c, r) => c > 0 && r > 0 && c < W - 1 && r < H - 1 && (grid[r][c + 1] === '#' || grid[r][c - 1] === '#' || grid[r + 1][c] === '#' || grid[r - 1][c] === '#');
function pickNear(list, player, rIn, rOut) {
  if (!player) return list[Math.floor(rnd() * list.length)];
  const a = rnd() * 6.28, d = Math.sqrt(RR(rIn * rIn, rOut * rOut)), c = tileC(player.x + Math.cos(a) * d), r = tileR(player.z + Math.sin(a) * d);
  return c < 1 || r < 1 || c >= W - 1 || r >= H - 1 ? 0 : r * W + c;
}
// 湧出：挑一個門口（玩家附近、離機體不太近、走得到出口），冒出一群 3～8 人；回傳冒了幾個
function spawnGroup(ms, player) {
  if (!doors?.length) return 1;
  for (let k = 0; k < 30; k++) {
    const t = pickNear(doors, player, 6, 42), c = t % W, r = (t - c) / W;
    if (!walkable(c, r) || !isDoor(c, r)) continue;
    const x = toWorldX(c), z = toWorldZ(r);
    if (ms.some(m => Math.abs(m.x - x) < 6 && Math.abs(m.z - z) < 6 && Math.hypot(m.x - x, m.z - z) < 6)) continue;
    if (peopleF.distAt(x, z) === Infinity) continue;
    // 從牆那邊冒出來：往貼著的那面牆偏
    let wx = 0, wz = 0;
    if (grid[r][c + 1] === '#') wx += 0.3;
    if (grid[r][c - 1] === '#') wx -= 0.3;
    if (grid[r + 1][c] === '#') wz += 0.3;
    if (grid[r - 1][c] === '#') wz -= 0.3;
    const n = 3 + Math.floor(rnd() * 6);
    let made = 0;
    for (let i = 0; i < n && people.length < LIVE_CAP; i++) {
      const px = x + wx + RR(-0.3, 0.3), pz = z + wz + RR(-0.3, 0.3);
      if (!free(px, pz)) continue;
      newPerson(px, pz, RR(0, 0.5)); made++;
    }
    return made || 1;
  }
  return 1;
}
function spawnCarStream(ms, player) {
  if (!roadTiles?.length) return;
  for (let k = 0; k < 20; k++) {
    const t = pickNear(roadTiles, player, 14, 50), c = t % W, r = (t - c) / W;
    const x = toWorldX(c), z = toWorldZ(r);
    if (ms.some(m => Math.hypot(m.x - x, m.z - z) < 14)) continue;
    if (addCar(x, z, 0)) return;
  }
}

let lastT = 0;
// 每幀（main.js）
export function updateCivilians(dt, mechs, now) {
  if (HEADLESS || !meshes || !doors) return;
  peopleF.step(1.2, now); carF.step(0.8, now);
  // 機體：太靠近 = 踩到；附近的開始跑
  const ms = mechs.filter(m => m.alive && !m.drop && !m.fly && (m.flyH ?? 0) < 0.3);
  const player = mechs.find(m => m.isPlayer && m.alive) ?? null;
  // 死掉 / 走掉的拿出活人名單（屍體在環裡）
  let j = 0;
  for (let i = 0; i < people.length; i++) if (!people[i].dead) people[j++] = people[i];
  people.length = j;
  bucketPeople(); bucketCars();
  crunchT -= dt;
  const fear2 = CIV.fear * CIV.fear;
  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    if (p.dead) continue;
    if (!p.out && !free(p.x, p.z)) { die(p, 'buried'); continue; }   // 殘骸 / 建築壓到那格
    let fx = 0, fz = 0, scared = 0;
    for (const m of ms) {
      const dx = p.x - m.x, dz = p.z - m.z, d2 = dx * dx + dz * dz;
      if (d2 > fear2) continue;
      const d = Math.sqrt(d2);
      if (d < m.r * CIV.mechR) { die(p, 'crush', m.vx + dx, m.vz + dz); if (crunchT <= 0) { sfx.crunch?.({ x: p.x, z: p.z }); crunchT = 0.07; } break; }
      scared = 1; const k = (CIV.fear - d) / CIV.fear * 1.6 / (d || 1); fx += dx * k; fz += dz * k;
    }
    if (p.dead) continue;
    if (scared) p.wait = Math.min(p.wait, 0);
    if ((p.wait -= dt) > 0) { p.vx *= 0.8; p.vz *= 0.8; continue; }
    const c = tileC(p.x), r = tileR(p.z);
    if (p.out) {   // 出了出口：順著路往外走，時間到就消失
      p.out += dt; fx = p.ex; fz = p.ez;
      if (p.out > CIV.leaveT) { p.dead = true; p.gone = true; continue; }
    } else {
      const e = exitNear(p.x, p.z);
      if (e) { p.out = 0.001; p.ex = e.dx; p.ez = e.dz; }
      const d = peopleF.dirAt(p.x, p.z, tmpD);
      if (d) { fx += d.x; fz += d.z; }
      // 分散：同一格、隔壁格的人（最多算 10 個，擠成一團也不會變慢）
      let seen = 0;
      for (let rr = r - 1; rr <= r + 1 && seen < 10; rr++) for (let cc = c - 1; cc <= c + 1 && seen < 10; cc++) {
        if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
        for (let o = pHead[rr * W + cc]; o >= 0 && seen < 10; o = pNext[o]) {
          if (o === i) continue;
          const q = people[o], dx = p.x - q.x, dz = p.z - q.z, l2 = dx * dx + dz * dz;
          if (l2 < 0.12 && l2 > 1e-6) { const l = Math.sqrt(l2); fx += dx / l * (0.35 - l) * 4; fz += dz / l * (0.35 - l) * 4; seen++; }
        }
      }
    }
    const fl = Math.hypot(fx, fz);
    const sp = p.sp * (scared ? 1.35 : 1);
    const tx = fl > 1e-3 ? fx / fl * sp : 0, tz = fl > 1e-3 ? fz / fl * sp : 0;
    const a = Math.min(1, dt * 6);
    p.vx += (tx - p.vx) * a; p.vz += (tz - p.vz) * a;
    let nx = p.x + p.vx * dt, nz = p.z + p.vz * dt;
    // 車（開著的、車殼、空車）：被推出車身的長方形 → 從旁邊擠過去
    if (!p.out) for (let rr = r - 1; rr <= r + 1; rr++) for (let cc = c - 1; cc <= c + 1; cc++) {
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
      for (let o = cHead[rr * W + cc]; o >= 0; o = cNext[o]) {
        const q = cars[o], hx = Math.sin(q.yaw), hz = Math.cos(q.yaw), dx = nx - q.x, dz = nz - q.z;
        const al = dx * hx + dz * hz, ac = dx * hz - dz * hx, pl = 0.6 - Math.abs(al), pc = 0.34 - Math.abs(ac);
        if (pl <= 0 || pc <= 0) continue;
        if (pc < pl) { const s = Math.sign(ac) || 1; nx += hz * pc * s; nz -= hx * pc * s; } else { const s = Math.sign(al) || 1; nx += hx * pl * s; nz += hz * pl * s; }
      }
    }
    if (p.out || free(nx, p.z)) p.x = nx; else p.vx = 0;
    if (p.out || free(p.x, nz)) p.z = nz; else p.vz = 0;
    const v = Math.hypot(p.vx, p.vz);
    if (v > 0.2) p.yaw = Math.atan2(p.vx, p.vz);
    p.ph += dt * v * 9;
  }
  // 屍體：還在動的才重畫
  for (let i = 0; i < cused; i++) {
    const p = cslot[i];
    if (!p || p.gone) continue;
    if (corpseStep(p, dt, ms) || p.corpse.dirty) { if (!p.gone) { drawCorpse(p, i); cDirty = true; } p.corpse.dirty = false; }
  }
  for (let i = 0; i < cars.length; i++) {
    const q = cars[i];
    if (q.dead === 3) {   // 空車：機體踩得扁
      for (const m of ms) if (Math.abs(q.x - m.x) < m.r + 0.4 && Math.abs(q.z - m.z) < m.r + 0.4 && Math.hypot(q.x - m.x, q.z - m.z) < m.r * 0.8 + 0.35) { burnCar(q, true); sfx.crunch?.({ x: q.x, z: q.z }); break; }
      continue;
    }
    if (q.dead) continue;
    if (!free(q.x, q.z) && !q.out) { burnCar(q, true); continue; }
    let crushed = false, slow = 1;
    const hx = Math.sin(q.yaw), hz = Math.cos(q.yaw);
    for (const m of ms) {
      const dx = q.x - m.x, dz = q.z - m.z;
      if (Math.abs(dx) > CIV.fear + 6 || Math.abs(dz) > CIV.fear + 6) continue;
      const d = Math.hypot(dx, dz);
      if (d < m.r * 0.8 + 0.35) { crushed = true; break; }
      if (d < CIV.fear + 2) q.wait = 0;
      // 前面有機體：減速（不往它身上開）
      const ahead = -(dx * hx + dz * hz);
      if (ahead > 0 && ahead < 5 && Math.abs(dx * hz - dz * hx) < m.r + 0.8) slow = Math.min(slow, Math.max(0, (ahead - 1.5) / 3.5));
    }
    if (crushed) { burnCar(q, true); sfx.crunch?.({ x: q.x, z: q.z }); continue; }
    // 前面有車（開著的、車殼、空車）：跟車；只看附近幾格
    const c = tileC(q.x), r = tileR(q.z);
    for (let rr = r - 3; rr <= r + 3; rr++) for (let cc = c - 3; cc <= c + 3; cc++) {
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
      for (let o = cHead[rr * W + cc]; o >= 0; o = cNext[o]) {
        if (o === i) continue;
        const e = cars[o], dx = e.x - q.x, dz = e.z - q.z, ahead = dx * hx + dz * hz;
        if (ahead > 0 && ahead < 2.6 && Math.abs(dx * hz - dz * hx) < 0.8) slow = Math.min(slow, Math.max(0, (ahead - 1.3) / 1.3));
      }
    }
    // 前面擠滿人：慢下來（不輾過去）
    const fc = tileC(q.x + hx * 0.9), frr = tileR(q.z + hz * 0.9);
    if (fc >= 0 && frr >= 0 && fc < W && frr < H) { let n = 0; for (let o = pHead[frr * W + fc]; o >= 0 && n < 4; o = pNext[o]) n++; if (n >= 4) slow = Math.min(slow, 0.2); }
    if ((q.wait -= dt) > 0) continue;
    let want = q.yaw, route = true;
    if (q.out) {
      q.out += dt;
      want = Math.atan2(q.ex, q.ez);
      if (q.out > CIV.leaveT) { q.dead = 2; continue; }
    } else {
      const e = exitNear(q.x, q.z);
      if (e) { q.out = 0.001; q.ex = e.dx; q.ez = e.dz; }
      const d = carF.dirAt(q.x, q.z, tmpD);
      if (d) want = Math.atan2(d.x, d.z); else route = false;
    }
    let da = want - q.yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
    q.yaw += Math.max(-2.4 * dt, Math.min(2.4 * dt, da));
    const target = route ? q.top * slow * (Math.abs(da) > 1 ? 0.45 : 1) : 0;
    q.v += Math.max(-8 * dt, Math.min(3 * dt, target - q.v));
    const nx = q.x + Math.sin(q.yaw) * q.v * dt, nz = q.z + Math.cos(q.yaw) * q.v * dt;
    if (q.out || (free(nx, nz) && free(nx + Math.sin(q.yaw) * 0.5, nz + Math.cos(q.yaw) * 0.5))) { q.x = nx; q.z = nz; }
    else q.v = 0;
    // 卡住太久（被擋、沒路走）：棄車
    if (!q.out && q.v < 0.3) { if ((q.stuck += dt) > q.stuckT) abandon(q); } else q.stuck = Math.max(0, q.stuck - dt * 2);
  }
  // 持續湧出：活人少於上限就從門口補（缺得越多冒得越快）
  const lv = lvl();
  if (lv.stream > 0) {
    const want = Math.max(0, Math.min(1, (lv.live - people.length) / (lv.live * 0.3)));
    acc = Math.min(20, acc + dt * lv.stream * want);
    while (acc >= 1 && people.length < Math.min(LIVE_CAP, lv.live)) acc -= spawnGroup(ms, player);
  }
  if (lv.carStream > 0) {
    let driving = 0;
    for (const q of cars) if (!q.dead) driving++;
    if (driving < lv.carTop) { carAcc += dt * lv.carStream; while (carAcc >= 1) { carAcc--; spawnCarStream(ms, player); } }
  }
  // 整理：出了出口的車拿掉（車殼、空車留著）
  if (now - lastT > 2) {
    lastT = now;
    for (let i = cars.length - 1; i >= 0; i--) if (cars[i].dead === 2) cars.splice(i, 1);
  }
  draw(false);
}

// 屍體：整個人繞著腳底往 fy 倒下（f：0 站著 → 1 躺平），壓扁 = 世界座標的 y 縮小
const QF = new THREE.Quaternion(), QY = new THREE.Quaternion(), AXF = new THREE.Vector3(), UPV = new THREE.Vector3(0, 1, 0), OFF = new THREE.Vector3(), FLAT = new THREE.Matrix4();
function drawCorpse(p, n) {
  const C = p.corpse, f = C.f * C.f * (3 - 2 * C.f), sx = Math.sin(C.fy), sz = Math.cos(C.fy);
  QF.setFromAxisAngle(AXF.set(sz, 0, -sx), f * Math.PI / 2 * 0.97);
  QY.setFromAxisAngle(UPV, p.yaw);
  Q.copy(QF).multiply(QY);
  FLAT.makeScale(1, C.flat, 1);
  const lift = 0.065 * f;
  const put = (mesh, oy, rgb) => {
    OFF.set(0, oy, 0).applyQuaternion(QF);
    M4.compose(P3.set(p.x + OFF.x, OFF.y + lift, p.z + OFF.z), Q, S3.set(1, 1, 1)).premultiply(FLAT);
    mesh.setMatrixAt(n, M4);
    setC(mesh, n, rgb);
  };
  put(meshes.cLegs, 0, p.cp); put(meshes.cBody, 0.21, p.cs); put(meshes.cHead, 0.43, p.ck);
}
function draw(all) {
  const { legs, body, head, car, cab, cLegs, cBody, cHead } = meshes;
  let n = 0;
  for (const p of people) {
    if (p.dead) continue;
    const v = Math.hypot(p.vx, p.vz), run = Math.min(1, v / 1.2), bob = Math.abs(Math.sin(p.ph)) * 0.05 * run, lean = 0.3 * run;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    setM(legs, n, p.x, bob * 0.5, p.z, p.yaw, 0, 1 - 0.15 * run * Math.abs(Math.cos(p.ph))); setC(legs, n, p.cp);
    setM(body, n, p.x + fx * 0.05 * run, 0.21 + bob, p.z + fz * 0.05 * run, p.yaw, lean, 1); setC(body, n, p.cs);
    setM(head, n, p.x + fx * 0.11 * run, 0.43 + bob, p.z + fz * 0.11 * run, p.yaw, lean, 1); setC(head, n, p.ck);
    n++;
  }
  for (const m of [legs, body, head]) upload(m, n);
  if (cDirty || all) { for (const m of [cLegs, cBody, cHead]) upload(m, cused); cDirty = false; }
  let k = 0;
  for (const q of cars) {
    if (q.dead === 2) continue;
    const hx = Math.sin(q.yaw), hz = Math.cos(q.yaw);
    setM(car, k, q.x, 0.06 * q.flat, q.z, q.yaw, 0, q.flat); setC(car, k, lin(q.paint));
    setM(cab, k, q.x - hx * 0.08, 0.06 * q.flat + 0.24 * q.flat, q.z - hz * 0.08, q.yaw, 0, q.flat); setC(cab, k, lin(q.dead === 1 ? CHAR : GLASS));
    k++;
  }
  for (const m of [car, cab]) upload(m, k);
}

export const civInfo = () => ({ level, people: people.filter(p => !p.dead).length, out: people.filter(p => p.out && !p.dead).length, corpses: cslot ? cslot.filter(p => p && !p.gone).length : 0,
  cars: cars.filter(q => !q.dead).length, carsBurnt: cars.filter(q => q.dead === 1).length, carsLeft: cars.filter(q => q.dead === 3).length, doors: doors?.length ?? 0, fieldBuilds: peopleF.builds + carF.builds, ready: !!peopleF.ready && !!carF.ready });
export const civDebug = () => ({ people, cars, cslot, peopleF, carF, doors, roadTiles, carBlock, road, addCar, spawnCarStream, pickNear });   // 測試用
