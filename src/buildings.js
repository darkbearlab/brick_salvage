// ---------- 可破壞建築 ----------
// 每棟建築由 0.25 格的小方塊堆成（每格地板 4×4，一層樓 4 塊高），外牆有窗戶、樓板線、屋頂邊。
// 被打中：命中點附近的小方塊被打掉（會打出洞、往裡面越打越深），洞的周圍燻黑，噴小碎屑和灰塵；
//   一格的耐久扣到 0 或方塊剩不到 30% → 那一格倒塌：上面的方塊全部垮下來，變成一堆瓦礫（可以走過去、子彈也能飛過）
// 受損嚴重的格子會冒煙、起火；倒塌時一大團灰塵、火光
// 支撐（2026-11-28）：每棟建築受損後檢查一次（每 0.15 秒最多一次）：從貼地那排往上找，上下走不算距離、橫著走一格算 1；
//   牆的方塊最多離支撐的柱子 4 塊（= 1 格）、屋頂板 10 塊 → 下面被打空、旁邊也撐不住的方塊直接垮下來（碎塊、灰塵），
//   一格剩不到 30% 照樣倒塌成瓦礫 → 可能一路連鎖
// 碰撞 / 子彈還是以「格」為單位（arena.js 的 '#'）；倒塌後那格變成 'r'（瓦礫地面）
// resetBuildings() 把整個場地的建築蓋回來（每局開始）；setLayout() 換一套建築（換地圖時）
// 多層地圖：每層一套（buildLayerBuildings，蓋的時候 arena 要先切到那層），蓋在那層的 group 底下、用那層的迷霧；setBuildingLayer 換目前在動的那套
// 方塊依位置分到 16 × 16 格的區塊，每個區塊一個 InstancedMesh：鏡頭外的區塊整塊不畫（大地圖靠這個撐住）
import { fogMaterial } from './fog.js';
import * as THREE from 'three';
import { G, HEADLESS, UNIT_BOX, addTrauma, scene } from './core.js';
let tapDepth = 0;   // 線上伺服器記錄建築傷害：只記最外層那一次（blastBuildings 裡面再呼叫的不重複記）
import { H, W, bumpGrid, grid, setTopFn, tileC, tileR, toWorldX, toWorldZ } from './arena.js';
import { burnAt, burst, chipDebris, explosion, fire, smoke, spawnPuff } from './fx.js';
import { sfx } from './audio.js';

const V = 0.25, N = 4;             // 方塊大小、每格幾塊
const FLOOR = 4;                   // 一層樓幾塊高
const R = (a, b) => a + Math.random() * (b - a);

// [c, r, w, h, 樓層數, 風格]
// 半邊的建築 [c, r, w, h, 樓層, 風格]；另一半對場地中心點對稱（兩邊出生點條件一樣），中間一棟自己對稱
const HALF = [
  [12, 6, 3, 2, 2, 0], [20, 12, 2, 3, 2, 1], [14, 18, 3, 2, 3, 2], [24, 20, 2, 2, 2, 0], [9, 31, 3, 2, 2, 1],
  [18, 36, 2, 2, 1, 2], [27, 5, 2, 2, 3, 2], [5, 12, 2, 3, 2, 0], [5, 38, 2, 2, 2, 1], [26, 30, 3, 2, 2, 1],
  [13, 25, 2, 2, 2, 0], [22, 41, 2, 1, 1, 2],
];
export const ARENA_LAYOUT = [
  ...HALF, ...HALF.map(([c, r, w, h, f, si]) => [W - c - w, H - r - h, w, h, f, (si + 1) % 3]),
  [31, 22, 2, 4, 3, 1],
];
// 風格：牆、牆暗、樓板線、窗（暗）、窗（亮燈）、屋頂
const STYLES = [
  { wall: 0x9a948a, wall2: 0x8a847a, band: 0x5e5a54, glass: 0x22303e, lit: 0xd8b860, roof: 0x5a5650 },
  { wall: 0x7c8590, wall2: 0x6e7782, band: 0x454b54, glass: 0x1a2632, lit: 0x9cc8e0, roof: 0x4a4e56 },
  { wall: 0xa47a5c, wall2: 0x946c50, band: 0x5a4234, glass: 0x24282e, lit: 0xe0a050, roof: 0x4e3e34 },
  // 2026-12-07 第二批地圖（wildgen.js）：3 砂岩（沙漠、廢城）、4 玻璃帷幕（賭城的度假村）、5 木造（林道的木屋）
  { wall: 0xc2a67c, wall2: 0xb09470, band: 0x8a6e4e, glass: 0x2e2a26, lit: 0xc89048, roof: 0x7a6248 },
  { wall: 0x3a3450, wall2: 0x463e5e, band: 0xc8a050, glass: 0x24486a, lit: 0xf070c8, roof: 0x2c2838 },
  { wall: 0x7a5636, wall2: 0x6a4a2e, band: 0x4a3420, glass: 0x22201c, lit: 0xe0a050, roof: 0x4a3a30 },
];

const CHUNK = 16;
let LAYOUT = ARENA_LAYOUT, chunks = new Map(), vox = [], tiles = new Map(), burning = new Set(), dirtyB = new Set();
let sets = [], parent = scene, curMat = null;
// 高低差（2026-12-05，平視追尾）：原本 1～4 層（機體約 2.1 格高、一層 1 格）看起來都差不多高 → 照位置的雜湊（每次蓋都一樣、不吃亂數）
//   佔地 4 格以上、2 層以上的：約 15% 拉成 6～10 層的高樓；另外約 15% 壓成 1 層（矮房）。地圖格子、擋路、視線都沒變（還是那幾格）
//   耐久照舊：一格的耐久只算 4 層樓以下的方塊（hpVox），高樓不會比較難打倒
export const TOWERS = { on: true, tall: 0.15, low: 0.15, min: 6, max: 10 };
function shapeFloors(list) {
  if (!TOWERS.on) return list;
  return list.map(E => {
    const [c, r, w, h, f] = E, x = Math.sin(c * 127.1 + r * 311.7) * 43758.5453, u = x - Math.floor(x);
    if (Math.min(w, h) >= 3 && f >= 2 && u < TOWERS.tall)   // 2026-12-06：底面至少 3 × 3 才蓋高樓（不要細長的竹竿樓）
      return Object.assign([...E], { 4: TOWERS.min + Math.floor(u / TOWERS.tall * (TOWERS.max - TOWERS.min + 1)) });
    if (f >= 2 && u > 1 - TOWERS.low) return Object.assign([...E], { 4: 1 });
    return E;
  });
}
// rocks：場中的岩石（拼裝連戰的 blockgen rocks）一起交給這裡蓋成可破壞的方塊（外圍圍牆、大地圖的岩壁還是打不壞）
// raw：樓層照給的蓋（都市地圖自己決定高度，不再套 TOWERS 的高低差）
export function setLayout(list, rocks = [], raw = false) { LAYOUT = [...(raw ? list : shapeFloors(list)), ...rocks.map(([c, r, w, h]) => Object.assign([c, r, w, h, 0, 0], { rock: true }))]; }

// ---------- 岩石（2026-12-06）----------
// 跟建築一樣是 0.25 的小方塊，但：實心的外殼比較厚（方塊多 → 耐久高）、吃到的傷害 ×0.75、一發打掉的範圍小一點、小口徑更常打不動
//   不做支撐檢查、不會整塊坍塌、不起火；要把一格的耐久打光（或方塊剩不到 15%）那格才碎成瓦礫
// 樣子照原本的岩塊：每格高度 2～3.8（照位置的雜湊，每次一樣），每一柱再高低差一點、外緣和四角削低，土褐色、有一點層紋
export const ROCK = { hpBase: 120, hpPer: 2.2, dmgK: 0.75, radK: 0.7, chipDmg: 24, breakAt: 0.15 };
const rhash = (c, r) => { let h = (c * 374761393 + r * 668265263) | 0; h = (h ^ (h >> 13)) * 1274126177; return ((h ^ (h >> 16)) >>> 0) / 4294967296; };
const ROCK_S = {};
function eachRockVox(E, emit, color) {
  const [c0, r0, w, h] = E;
  const gw = w * N, gh = h * N;
  const hc = (gx, gz) => {
    if (gx < 0 || gz < 0 || gx >= gw || gz >= gh) return 0;
    const tc = c0 + Math.floor(gx / N), tr = r0 + Math.floor(gz / N);
    const ex = gx === 0 || gx === gw - 1, ez = gz === 0 || gz === gh - 1;
    return Math.round((2 + rhash(tc, tr) * 1.8) * (E.hk ?? (E.sand ? 0.5 : 1)) / V) - (rhash(gx + c0 * 31, gz + r0 * 17) < 0.35 ? 1 : 0) - (ex && ez ? 3 : ex || ez ? 1 : 0);
  };
  const tileL = new Map();
  for (let gx = 0; gx < gw; gx++) for (let gz = 0; gz < gh; gz++) { const k = Math.floor(gx / N) * 64 + Math.floor(gz / N); tileL.set(k, Math.max(tileL.get(k) ?? 0, hc(gx, gz))); }
  for (let gx = 0; gx < gw; gx++) for (let gz = 0; gz < gh; gz++) {
    const L = hc(gx, gz), rim = Math.min(gx, gz, gw - 1 - gx, gh - 1 - gz) <= 1;
    const tc = c0 + Math.floor(gx / N), tr = r0 + Math.floor(gz / N), TL = tileL.get(Math.floor(gx / N) * 64 + Math.floor(gz / N));
    const lowNb = Math.min(hc(gx + 1, gz), hc(gx - 1, gz), hc(gx, gz + 1), hc(gx, gz - 1));
    for (let y = 0; y < L; y++) {
      if (!rim && y < L - 2 && y >= lowNb) continue;   // 裡面空心（外面兩層、頂面兩層、比旁邊高出來的那段才有方塊）
      let c = 0;
      if (color) {
        const kk = rhash(tc, tr), v = rhash(gx * 7 + c0, y * 13 + gz * 3 + r0);
        const k = (0.88 + v * 0.18) * (y % 3 === 0 ? 0.92 : 1) * (y >= L - 1 ? 1.08 : 1);
        c = col.setRGB((0.36 + kk * 0.1) * k, (0.32 + kk * 0.08) * k, (0.27 + kk * 0.06) * k, THREE.SRGBColorSpace).getHex();
      }
      const x = toWorldX(c0) - 0.5 + (gx + 0.5) * V, z = toWorldZ(r0) - 0.5 + (gz + 0.5) * V, yy = (y + 0.5) * V;
      emit(tc, tr, gx, y, gz, x, yy, z, c, false, ROCK_S, TL);
    }
  }
}
function disposeSets() { for (const st of sets) for (const ch of st.chunks.values()) { ch.mesh.parent?.remove(ch.mesh); ch.mesh.dispose(); } sets = []; }
function useSet(st) { st.dirtyB ??= new Set(); ({ chunks, vox, tiles, burning, parent, mat: curMat, dirtyB } = st); }
// 多層：第 k 層的建築（arena.js 已經切到第 k 層）
export function buildLayerBuildings(k, layout, group, U) {
  if (k === 0) disposeSets();
  const st = { chunks: new Map(), vox: [], tiles: new Map(), burning: new Set(), parent: group, mat: HEADLESS ? null : fogMaterial(new THREE.MeshLambertMaterial({ color: 0xffffff }), U, true) };
  sets[k] = st; useSet(st);
  LAYOUT = shapeFloors(layout); build();
}
export function setBuildingLayer(k) { useSet(sets[k]); }
const mtx = new THREE.Matrix4(), col = new THREE.Color(), HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const key = (c, r) => r * W + c;

// 一棟的每一顆方塊（固定順序）：emit(tc, tr, gx, y, gz, x, yy, z, c, roof)；roof = 屋頂板（支撐距離上限比較大）
// ---------- 都市地圖的兩種（2026-12-06，citygen.js）----------
// 高架道路 E.hwy：[c, r, w, h]，沿長邊走、橫的 3 格。橋面兩層（底下混凝土、上面柏油 + 標線）離地 1.5～2，兩邊一圈護欄；
//   每 3 格一根橋墩（2 × 4 塊）+ 橫樑。照建築的規則：整格擋路（被打掉之前過不去）；
//   支撐照建築那套：橋面算屋頂板（離橋墩 10 塊 = 2.5 格內撐得住）→ 打斷一根橋墩，兩根之間的橋面就垮下來
// 紀念碑 E.monument：2 × 2，三層的台座 + 細長的方尖碑（約 4 格高），石頭色、正面一塊銅牌
const HWY_S = {}, MON_S = {};
function eachHwyVox([c0, r0, w, h], emit, color) {
  const alongX = w >= h, L = (alongX ? w : h) * N, T = (alongX ? h : w) * N;
  const piers = new Set();
  for (let t = 1; t < L / N; t += 3) piers.add(t);
  if (L / N - 1 - Math.max(...piers) > 1) piers.add(L / N - 1);
  const pier = a => piers.has(Math.floor(a / N)) && a % N >= 1 && a % N < 3;
  const put = (a, b, y, c, roof) => {
    const gx = alongX ? a : b, gz = alongX ? b : a;
    const tc = c0 + Math.floor(gx / N), tr = r0 + Math.floor(gz / N);
    emit(tc, tr, gx, y, gz, toWorldX(c0) - 0.5 + (gx + 0.5) * V, (y + 0.5) * V, toWorldZ(r0) - 0.5 + (gz + 0.5) * V, c, roof, HWY_S, 9);
  };
  for (let a = 0; a < L; a++) for (let b = 0; b < T; b++) {
    if (pier(a)) {
      if (b >= 4 && b < 8) for (let y = 0; y < 5; y++) put(a, b, y, color ? (y === 0 ? 0x5e6166 : 0x84878c) : 0, false);
      if (b >= 1 && b < T - 1) put(a, b, 5, color ? 0x7a7d82 : 0, false);   // 橫樑
    }
    put(a, b, 6, color ? 0x6e7177 : 0, true);   // 橋面底下
    const edge = b === 1 || b === T - 2, mid = b === T / 2 - 1 && a % 4 < 2;
    put(a, b, 7, color ? (edge || mid ? 0xd8d6cc : 0x3b3e44) : 0, true);   // 柏油 + 標線（白色邊線、中間虛線）
    if (b === 0 || b === T - 1) put(a, b, 8, color ? (a % 8 === 0 ? 0x6e7177 : 0xa3a6aa) : 0, true);   // 護欄
  }
}
function eachMonVox([c0, r0], emit, color) {
  const put = (gx, y, gz, c) => emit(c0 + (gx >> 2), r0 + (gz >> 2), gx, y, gz, toWorldX(c0) - 0.5 + (gx + 0.5) * V, (y + 0.5) * V, toWorldZ(r0) - 0.5 + (gz + 0.5) * V, color ? c : 0, false, MON_S, 18);
  for (let gx = 0; gx < 8; gx++) for (let gz = 0; gz < 8; gz++) {
    const ring = Math.min(gx, gz, 7 - gx, 7 - gz);
    if (ring >= 0) put(gx, 0, gz, 0x8f897c);
    if (ring >= 1) put(gx, 1, gz, 0x9d978a);
    if (ring >= 2) for (let y = 2; y < 4; y++) put(gx, y, gz, y === 2 && ring === 2 && (gx === 3 || gx === 4) ? 0x8a6a3a : 0xb4ae9f);   // 銅牌
    if (ring >= 3) for (let y = 4; y < 18; y++) put(gx, y, gz, y === 17 ? 0xd8d2c2 : 0xc9c3b4);
  }
}
// color = false（無頭）：不算顏色、不吃亂數（亮燈的窗戶是亂數挑的）
// 半埋（E.sink 層埋在沙裡：下面那幾排不蓋，整棟往下移）、傾斜（E.lean = [每往上 1 格往旁邊偏幾格]；只有外觀，碰撞還是原本那幾格）、
//   沙丘（E.sand：岩石的樣子但矮一點、沙色）—— 2026-12-07 沙埋廢城、城郊
const sandHex = c => { const k = ((c >> 16) & 255) / 104; return col.setRGB(Math.min(1, 0.78 * k), Math.min(1, 0.67 * k), Math.min(1, 0.47 * k), THREE.SRGBColorSpace).getHex(); };
// 灌木叢（E.leaf，2026-12-07 林道第二版）：岩石的樣子、綠色（E.hk 高度倍數）
const leafHex = c => { const k = ((c >> 16) & 255) / 104; return col.setRGB(0.2 * k, 0.32 * k, 0.15 * k, THREE.SRGBColorSpace).getHex(); };
function eachVox(E, emit, color = true) {
  if (E.sink || E.lean || E.sand || E.leaf) {
    const sk = (E.sink ?? 0) * FLOOR, lx = E.lean?.[0] ?? 0, lz = E.lean?.[1] ?? 0, inner = emit;
    emit = (tc, tr, gx, y, gz, x, yy, z, c, roof, S, L) => {
      if (y < sk) return;
      const h = (y - sk + 0.5) * V;
      inner(tc, tr, gx, y - sk, gz, x + h * lx, h, z + h * lz, E.sand && color ? sandHex(c) : E.leaf && color ? leafHex(c) : c, roof, S, L - sk);
    };
  }
  if (E.rock) return eachRockVox(E, emit, color);
  if (E.hwy) return eachHwyVox(E, emit, color);
  if (E.monument) return eachMonVox(E, emit, color);
  const [c0, r0, w, h, floors, si] = E;
  const S = STYLES[si], L = floors * FLOOR + 1, gw = w * N, gh = h * N;
  const lit = new Set();
  for (let gx = 0; gx < gw; gx++) for (let gz = 0; gz < gh; gz++) for (let y = 0; y < L; y++) {
    const edgeX = gx === 0 || gx === gw - 1, edgeZ = gz === 0 || gz === gh - 1, outer = edgeX || edgeZ;
    const top = y === L - 1;
    if (top && !outer) continue;                       // 屋頂：只有一圈女兒牆，中間是屋頂面（y = L-2）
    if (!top && !outer && y !== L - 2) continue;       // 裡面是空心的（省方塊），只有屋頂面
    let c = 0;
    if (color) {
      c = S.wall;
      if (top) c = S.band;
      else if (y === L - 2 && !outer) c = S.roof;
      else {
        const along = edgeX ? gz : gx, fy = y % FLOOR;
        const corner = edgeX && edgeZ;
        if (fy === 0) c = S.band;
        else if (!corner && (fy === 1 || fy === 2) && along % 4 !== 0 && along % 4 !== 3 && y >= FLOOR) {
          const wk = `${Math.floor(along / 4)},${Math.floor(y / FLOOR)},${edgeX ? 'x' + gx : 'z' + gz}`;
          if (!lit.has(wk + '?')) { lit.add(wk + '?'); if (Math.random() < 0.3) lit.add(wk); }
          c = lit.has(wk) ? S.lit : S.glass;
        } else if (y < FLOOR && fy !== 0 && along % 8 >= 3 && along % 8 <= 4 && fy <= 2) c = S.glass;   // 一樓的門
        else c = (gx * 3 + gz * 5 + y) % 7 === 0 ? S.wall2 : S.wall;
      }
    }
    const tc = c0 + Math.floor(gx / N), tr = r0 + Math.floor(gz / N);
    const x = toWorldX(c0) - 0.5 + (gx + 0.5) * V, z = toWorldZ(r0) - 0.5 + (gz + 0.5) * V, yy = (y + 0.5) * V;
    emit(tc, tr, gx, y, gz, x, yy, z, c, y === L - 2 && !outer, S, L);
  }
}
const newTile = (tc, tr, S, L, smokeT) => ({ c: tc, r: tr, vox: [], hp: 0, max: 0, alive: 0, total: 0, burn: 0, smokeT, down: false, S, top: L * V, rock: S === ROCK_S });
const tileHp = t => t.rock ? ROCK.hpBase + (t.hpVox ?? t.total) * ROCK.hpPer : 160 + (t.hpVox ?? t.total) * 2.2;   // top：這棟的高度（樓層 × 1 + 女兒牆）
function build() {
  for (const ch of chunks.values()) { ch.mesh.parent?.remove(ch.mesh); ch.mesh.dispose(); }
  vox.length = 0; tiles.clear(); chunks.clear();
  if (HEADLESS) { buildHeadless(); return; }
  for (const E of LAYOUT) {
    const [c0, r0] = E;
    const B = { vox: [], rock: !!E.rock, hwy: !!E.hwy };   // 這一棟（支撐檢查用）
    eachVox(E, (tc, tr, gx, y, gz, x, yy, z, c, roof, S, L) => {
      const k = key(tc, tr);
      if (!tiles.has(k)) tiles.set(k, newTile(tc, tr, S, L, Math.random()));
      const t = tiles.get(k);
      if (y <= 4 * FLOOR) t.hpVox = (t.hpVox ?? 0) + 1;
      const ck = Math.floor(tc / CHUNK) + ',' + Math.floor(tr / CHUNK);
      if (!chunks.has(ck)) chunks.set(ck, { list: [], mesh: null, dirty: false, cdirty: false });
      const ch = chunks.get(ck);
      // 明暗：貼地的幾排壓暗（地面的環境光遮蔽），每顆亮度差一點點（照座標雜湊，每次蓋都一樣）
      const hh = Math.sin(gx * 12.9898 + gz * 78.233 + y * 37.719 + c0 * 3.1 + r0 * 7.7) * 43758.5453;
      c = shade(c, (y === 0 ? 0.68 : y === 1 ? 0.82 : y === 2 ? 0.93 : 1) * (0.95 + (hh - Math.floor(hh)) * 0.1));
      const v = { x, y: yy, z, c, alive: true, t, ch, i: ch.list.length, B, gx, gy: y, gz, k: roof ? 10 : 4 };
      B.vox.push(v);
      t.vox.push(v);
      ch.list.push(v);
      vox.push(v);
    });
  }
  for (const t of tiles.values()) {
    t.total = t.alive = t.vox.length;
    t.max = t.hp = tileHp(t);
    grid[t.r][t.c] = '#';
  }
  for (const ch of chunks.values()) {
    ch.mesh = new THREE.InstancedMesh(UNIT_BOX, curMat ?? MAT, ch.list.length);
    ch.mesh.castShadow = ch.mesh.receiveShadow = true;
    for (const v of ch.list) writeVox(v);
    ch.mesh.computeBoundingSphere();
    parent.add(ch.mesh);
  }
}
// 無頭（core.js HEADLESS）：方塊很多（大地圖幾十萬顆），先只算每格的數量、耐久、高度；
//   一棟第一次被打到（ensureVox）才把它的方塊建出來（同一套 eachVox，位置、順序跟有畫面時一樣；沒有顏色、沒有網格）
function buildHeadless() {
  for (const E of LAYOUT) {
    const B = { E, vox: null, tiles: [], rock: !!E.rock, hwy: !!E.hwy };
    eachVox(E, (tc, tr, gx, y, gz, x, yy, z, c, roof, S, L) => {
      const k = key(tc, tr);
      let t = tiles.get(k);
      if (!t) { t = newTile(tc, tr, S, L, 0); t.vox = null; t.Bs = []; tiles.set(k, t); }
      if (!t.Bs.includes(B)) { t.Bs.push(B); B.tiles.push(t); }
      t.total++;
      if (y <= 4 * FLOOR) t.hpVox = (t.hpVox ?? 0) + 1;
    }, false);
  }
  for (const t of tiles.values()) {
    t.alive = t.total;
    t.max = t.hp = tileHp(t);
    grid[t.r][t.c] = '#';
  }
}
// 無頭的方塊：座標從那一棟的角落 + 格子位置算（跟 eachVox 同一個算式），少存三個浮點數（大地圖打壞很多棟時記憶體差一倍）
class HVox {
  constructor(t, B, gx, gy, gz, k) { this.alive = true; this.t = t; this.B = B; this.gx = gx; this.gy = gy; this.gz = gz; this.k = k; this.c = 0; }
  get x() { return this.B.x0 + (this.gx + 0.5) * V + this.y * this.B.lx; }
  get y() { return (this.gy + 0.5) * V; }
  get z() { return this.B.z0 + (this.gz + 0.5) * V + this.y * this.B.lz; }
}
function ensureVox(t) {
  if (t.vox && t.Bs.every(B => B.vox)) return;
  for (const B of t.Bs) {
    if (B.vox) continue;
    B.vox = []; B.x0 = toWorldX(B.E[0]) - 0.5; B.z0 = toWorldZ(B.E[1]) - 0.5; B.lx = B.E.lean?.[0] ?? 0; B.lz = B.E.lean?.[1] ?? 0;
    for (const tt of B.tiles) tt.vox ??= [];
    eachVox(B.E, (tc, tr, gx, y, gz, x, yy, z, c, roof) => {
      const tt = tiles.get(key(tc, tr)), v = new HVox(tt, B, gx, y, gz, roof ? 10 : 4);
      B.vox.push(v); tt.vox.push(v);
    }, false);
  }
}
const MAT = HEADLESS ? null : fogMaterial(new THREE.MeshLambertMaterial({ color: 0xffffff }), undefined, true);   // true：擋視線時鏤空（fog.js cutU）
function writeVox(v, s = V) {
  mtx.makeScale(s, s, s).setPosition(v.x, v.y, v.z);
  v.ch.mesh.setMatrixAt(v.i, mtx);
  v.ch.mesh.setColorAt(v.i, col.setHex(v.c));
}
// 改過的區塊這一幀結束前一起標記要更新
function touch(v, color = false) { v.ch.dirty = true; if (color) v.ch.cdirty = true; }
// 方塊被打掉 / 改顏色（無頭：沒有網格，只改資料）
function hideVox(v) { if (!HEADLESS) { v.ch.mesh.setMatrixAt(v.i, HIDE); touch(v); } }
function paintVox(v) { if (!HEADLESS) { v.ch.mesh.setColorAt(v.i, col.setHex(v.c)); touch(v, true); } }
function flush() {
  for (const ch of chunks.values()) {
    if (ch.dirty) { ch.mesh.instanceMatrix.needsUpdate = true; ch.dirty = false; }
    if (ch.cdirty && ch.mesh.instanceColor) { ch.mesh.instanceColor.needsUpdate = true; ch.cdirty = false; }
  }
}

// 那裡是還沒倒的建築（打得壞的牆）
export function isBuilding(x, z) { const t = tiles.get(key(tileC(x), tileR(z))); return !!t && !t.down; }
// 那裡的建築有多高（還沒倒的；沒有建築 = 0）：拋射彈、垂直飛彈飛低過建築就撞上（weapons.js）
export function buildingTop(x, z) { const t = tiles.get(key(tileC(x), tileR(z))); return t && !t.down ? t.top : 0; }
setTopFn(buildingTop);   // arena.js rayBlock：子彈、視線飛得比屋頂高就越過去
export function resetBuildings() {
  disposeSets();
  const st = { chunks: new Map(), vox: [], tiles: new Map(), burning: new Set(), parent: scene, mat: MAT };
  sets = [st]; useSet(st);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (grid[r][c] === 'r') grid[r][c] = '.';
  build();
  bumpGrid();
}

// 打中建築：x, y, z = 命中點；dx, dz = 子彈方向（往裡面找方塊）；dmg = 傷害
export function damageBuilding(x, y, z, dmg, dx = 0, dz = 0, splash = 0) {
  if (G.tap && !tapDepth) G.tap('bd', x, y, z, dmg, dx, dz, splash);
  tapDepth++;
  try { return damageBuildingRaw(x, y, z, dmg, dx, dz, splash); } finally { tapDepth--; }
}
function damageBuildingRaw(x, y, z, dmg, dx = 0, dz = 0, splash = 0) {
  const t = tiles.get(key(tileC(x + dx * 0.05), tileR(z + dz * 0.05))) ?? tiles.get(key(tileC(x), tileR(z)));
  if (!t || t.down) return false;
  if (HEADLESS) ensureVox(t);
  const rad = (splash > 0 ? Math.min(1.1, 0.35 + splash * 0.4) : Math.min(0.75, 0.1 + Math.sqrt(dmg) * 0.05)) * (t.rock ? ROCK.radK : 1);
  // 往子彈方向找：表面打光了就往裡面挖
  let gone = [];
  for (let k = 0; k < 5 && !gone.length; k++) {
    const px = x + dx * k * V, pz = z + dz * k * V;
    for (const v of t.vox) if (v.alive && (v.x - px) ** 2 + (v.y - y) ** 2 + (v.z - pz) ** 2 < rad * rad) gone.push(v);
  }
  if (!gone.length) for (const v of t.vox) if (v.alive && Math.abs(v.y - y) < 0.4) { gone.push(v); break; }
  const chip = t.rock ? ROCK.chipDmg : 12;
  if (splash <= 0 && dmg < chip) gone = gone.filter(() => Math.random() < dmg / chip);   // 小口徑：不是每發都打得掉一塊
  const colors = [];
  for (const v of gone) { v.alive = false; t.alive--; hideVox(v); if (colors.length < 4) colors.push(v.c); dirtyB.add(v.B); }
  // 洞的周圍燻黑：命中點附近還在的方塊壓暗（越近越可能；同一塊最多壓 3 次）
  const sr = rad * 1.9 + 0.15;
  for (const v of t.vox) {
    if (!v.alive || (v.dk ?? 0) >= 3) continue;
    const d2 = (v.x - x) ** 2 + (v.y - y) ** 2 + (v.z - z) ** 2;
    if (d2 > sr * sr || Math.random() > (gone.length ? 0.75 : 0.35) * (1 - Math.sqrt(d2) / sr) + 0.1) continue;
    v.dk = (v.dk ?? 0) + 1; v.c = shade(v.c, 0.68);
    paintVox(v);
  }
  flush();
  t.hp -= dmg * (splash > 0 ? 1.4 : 1) * (t.rock ? ROCK.dmgK : 1);
  if (!t.rock) burning.add(t);
  if (gone.length) {
    // 碎屑：很多顆小的往打過來的那一側噴（大塊的留給倒塌）
    const nc = HEADLESS ? Math.min(16, 3 + gone.length * 2) : Math.min(28, 5 + gone.length * 3);   // 2026-12-05 碎屑多一點（只有畫面；無頭照舊，模擬的亂數不變）
    for (let i = 0; i < nc; i++) chipDebris(x - dx * 0.12, y + R(-0.1, 0.1), z - dz * 0.12, colors[i % colors.length], -dx, -dz, 2 + Math.min(4, dmg * 0.05));
    for (let i = 0; i < (HEADLESS ? Math.min(5, 1 + gone.length / 3) : Math.min(8, 2 + gone.length / 2)); i++)
      spawnPuff({ x: x - dx * 0.2, y, z: z - dz * 0.2, vx: -dx * R(0.5, 1.5) + R(-0.4, 0.4), vy: R(0.1, 0.6), vz: -dz * R(0.5, 1.5) + R(-0.4, 0.4),
        life: R(0.7, 1.2), s: R(0.2, 0.34), c0: t.rock ? 0x8a7c68 : 0x9a948a, c1: t.rock ? 0x5e5448 : 0x6e6a64, drag: 1.6 });
  }
  if (t.hp <= 0 || t.alive < t.total * (t.rock ? ROCK.breakAt : 0.3)) collapse(t, dx, dz);
  return true;
}

// 範圍傷害（飛彈、爆炸）：附近的每一格都吃
export function blastBuildings(x, y, z, dmg, splash) {
  if (G.tap && !tapDepth) G.tap('bb', x, y, z, dmg, splash);
  tapDepth++;
  try { return blastBuildingsRaw(x, y, z, dmg, splash); } finally { tapDepth--; }
}
function blastBuildingsRaw(x, y, z, dmg, splash) {
  const c0 = tileC(x), r0 = tileR(z), n = Math.ceil(splash) + 1;
  for (let r = r0 - n; r <= r0 + n; r++) for (let c = c0 - n; c <= c0 + n; c++) {
    const t = tiles.get(key(c, r));
    if (!t || t.down) continue;
    const cx = toWorldX(c), cz = toWorldZ(r);
    const px = Math.max(cx - 0.5, Math.min(x, cx + 0.5)), pz = Math.max(cz - 0.5, Math.min(z, cz + 0.5));
    const d = Math.hypot(px - x, pz - z);
    if (d > splash + 0.3) continue;
    const l = Math.hypot(cx - x, cz - z) || 1;
    damageBuilding(px, Math.max(0.3, Math.min(y, 2.2)), pz, dmg * (1 - d / (splash + 0.6)), (cx - x) / l, (cz - z) / l, splash);
  }
}

function collapse(t, dx, dz, quiet = false) {   // quiet：整棟一起垮的時候（wholeCollapse 另外放一次大的灰塵、聲音）
  t.down = true;
  grid[t.r][t.c] = 'r';
  bumpGrid();
  const cx = toWorldX(t.c), cz = toWorldZ(t.r);
  // 剩下的方塊：一部分炸飛、其他垮成一堆瓦礫
  const live = t.vox.filter(v => v.alive);
  if (live[0]) dirtyB.add(live[0].B);
  const colors = [...new Set(live.slice(0, 40).map(v => v.c))].slice(0, 4);
  burst(cx, 1, cz, colors.length ? colors : [0x8a847a], HEADLESS ? (quiet ? 6 : 16) : quiet ? 12 : 30, HEADLESS ? 4 : 5, dx * 2, dz * 2);
  let n = 0;
  for (const v of live) {
    v.rubble = true;   // 不再參與支撐檢查
    if (Math.random() < 0.55 || n >= 60) { v.alive = false; hideVox(v); continue; }
    if (HEADLESS) { n++; continue; }   // 瓦礫堆的樣子只是外觀
    // 瓦礫堆：中間高、旁邊低
    const ox = R(-0.48, 0.48), oz = R(-0.48, 0.48), hgt = Math.max(0, 0.5 - Math.hypot(ox, oz)) * 1.3;
    v.x = cx + ox; v.z = cz + oz; v.y = R(0.06, 0.12 + hgt);
    v.c = shade(v.c, 0.7);
    n++;
    mtx.makeRotationFromEuler(new THREE.Euler(R(-0.6, 0.6), R(0, 3), R(-0.6, 0.6)));
    mtx.scale(new THREE.Vector3(V * R(0.8, 1.2), V * R(0.6, 1), V * R(0.8, 1.2))).setPosition(v.x, v.y, v.z);
    v.ch.mesh.setMatrixAt(v.i, mtx);
    paintVox(v);
  }
  flush();
  if (quiet) return;
  // 一大團灰塵往外推 + 火光
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, sp = R(1.5, 5);
    spawnPuff({ x: cx + R(-0.4, 0.4), y: R(0.2, 1.6), z: cz + R(-0.4, 0.4), vx: Math.cos(a) * sp, vy: R(0.2, 1.2), vz: Math.sin(a) * sp,
      life: R(1.4, 2.4), s: R(0.45, 0.8), c0: t.rock ? 0x9a8c76 : 0xa8a298, c1: t.rock ? 0x5e5448 : 0x6a665e, drag: 1.8, delay: R(0, 0.25) });
  }
  if (!t.rock && Math.random() < 0.6) { explosion(cx, 0.8, cz, 0.45); burnAt(cx, 0.3, cz, R(4, 8), 0.6); }   // 岩石碎掉：只有灰塵
  sfx.blast({ x: cx, z: cz }, 1.3);
}
const shade = (hex, k) => { col.setHex(hex).multiplyScalar(k); return col.getHex(); };

// ---------- 整棟坍塌（2026-12-06）----------
// 一棟 4 樓以下的方塊（跟耐久同一套算法）少了 WHOLE_K 以上 → 整棟垮掉：
//   大部分的格子變成瓦礫（collapse，跟以前一格一格倒的一樣：走得過去、子彈飛得過）
//   外圈的格子大約 STUB_P 留半截殘牆：貼地往上 2～5 塊（0.5～1.25 高）、每一柱高低不一；還是牆（擋路、比它低的子彈 / 視線會被擋）
//   殘牆自己算一格新的：耐久照剩下的方塊重算，再打掉 70% 一樣倒成瓦礫
const WHOLE_K = 0.4, STUB_P = 0.35, LOW = 4 * FLOOR;
function checkWhole(B) {
  if (B.down || !B.vox) return;
  let total = 0, alive = 0;
  for (const v of B.vox) if (v.gy <= LOW) { total++; if (v.alive && !v.rubble && !v.t.down) alive++; }
  if (total && alive < total * (1 - WHOLE_K)) wholeCollapse(B);
}
function wholeCollapse(B) {
  B.down = true;
  const ts = [...new Set(B.vox.map(v => v.t))].filter(t => !t.down);
  if (!ts.length) return;
  const own = new Set(ts.map(t => key(t.c, t.r)));
  const edge = t => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => !own.has(key(t.c + a, t.r + b)));
  let sx = 0, sz = 0;
  for (const t of ts) { sx += toWorldX(t.c); sz += toWorldZ(t.r); }
  const cx = sx / ts.length, cz = sz / ts.length, topMax = Math.max(...ts.map(t => t.top));
  for (const t of ts) {
    if (!B.hwy && edge(t) && Math.random() < STUB_P) stub(t);   // 高架不留殘牆
    else collapse(t, toWorldX(t.c) - cx, toWorldZ(t.r) - cz, true);
  }
  flush();
  bumpGrid();
  // 一次大的：整棟高度往下灌的灰塵、往外推的一圈、幾團火光、一聲
  if (!HEADLESS) {
    const r = Math.sqrt(ts.length) * 0.6 + 0.5;
    for (let i = 0; i < Math.min(90, 30 + ts.length * 4); i++) {
      const a = Math.random() * Math.PI * 2, d = R(0, r), sp = R(1.5, 5.5);
      spawnPuff({ x: cx + Math.cos(a) * d, y: R(0.2, Math.min(4, topMax)), z: cz + Math.sin(a) * d, vx: Math.cos(a) * sp, vy: R(-0.6, 0.8), vz: Math.sin(a) * sp,
        life: R(1.8, 3.2), s: R(0.6, 1.1), c0: 0xa8a298, c1: 0x6a665e, drag: 1.5, delay: R(0, 0.5) });
    }
    for (let i = 0; i < Math.min(4, 1 + ts.length / 6); i++) explosion(cx + R(-r, r) * 0.6, 0.8, cz + R(-r, r) * 0.6, 0.5);
  }
  sfx.blast({ x: cx, z: cz }, 1.6); if (!HEADLESS) addTrauma(0.25);
}
// 殘牆：留貼地的一截（每一柱 2～5 塊、高低不一），上面的全部垮掉
function stub(t) {
  const hOf = new Map(), cut = [];
  let left = 0, top = 0;
  for (const v of t.vox) {
    if (!v.alive || v.rubble) continue;
    const ck = v.gx * 4096 + v.gz;
    if (!hOf.has(ck)) hOf.set(ck, 2 + Math.floor(Math.random() * 4));
    if (v.gy < hOf.get(ck)) { left++; top = Math.max(top, (v.gy + 1) * V); if (!HEADLESS) { v.c = shade(v.c, 0.8); paintVox(v); } }
    else { v.alive = false; hideVox(v); cut.push(v); }
  }
  if (left < 4) { collapse(t, 0, 0, true); return; }   // 這格剩太少：直接當瓦礫
  t.alive = t.total = left; t.top = top; t.stub = true;
  t.max = t.hp = 60 + left * 2.2;
  burning.add(t);
  if (cut.length) {
    const colors = [...new Set(cut.slice(0, 20).map(v => v.c))].slice(0, 4);
    burst(toWorldX(t.c), 0.9, toWorldZ(t.r), colors, HEADLESS ? 6 : 14, 2, 0, 0);
  }
}

// 支撐檢查：0-1 BFS（上下 0、橫向 1），從貼地的方塊出發；到不了、或橫向距離超過自己的上限（k）的方塊 = 沒有支撐
const NB = [[0, 1, 0, 0], [0, -1, 0, 0], [1, 0, 0, 1], [-1, 0, 0, 1], [0, 0, 1, 1], [0, 0, -1, 1]];
function settle(B) {
  const live = B.vox.filter(v => v.alive && !v.rubble);
  if (!live.length) return;
  const idx = new Map(), K = (x, y, z) => (y * 4096 + z) * 4096 + x;
  for (const v of live) idx.set(K(v.gx, v.gy, v.gz), v);
  const dist = new Map(), dq = [];
  let head = 0;
  for (const v of live) if (v.gy === 0) { dist.set(v, 0); dq.push(v); }
  // 0-1 BFS：成本 0 的放前面（用兩個陣列模擬雙向佇列）
  let front = [];
  while (front.length || head < dq.length) {
    const v = front.length ? front.pop() : dq[head++], d = dist.get(v);
    for (const [ax, ay, az, w] of NB) {
      const u = idx.get(K(v.gx + ax, v.gy + ay, v.gz + az));
      if (!u) continue;
      const nd = d + w;
      if (nd > u.k || (dist.has(u) && dist.get(u) <= nd)) continue;
      dist.set(u, nd);
      if (w) dq.push(u); else front.push(u);
    }
  }
  const fall = live.filter(v => !dist.has(v));
  if (fall.length) drop(fall);
}
// 沒有支撐的方塊垮下來：藏起來、照格子噴碎塊 + 灰塵；那格剩不到 30% 就整格倒塌
function drop(list) {
  const byT = new Map();
  for (const v of list) {
    v.alive = false; v.t.alive--; hideVox(v);
    (byT.get(v.t) ?? byT.set(v.t, []).get(v.t)).push(v);
  }
  flush();
  for (const [t, L] of byT) {
    let sx = 0, sy = 0, sz = 0;
    for (const v of L) { sx += v.x; sy += v.y; sz += v.z; }
    const cx = sx / L.length, cy = sy / L.length, cz = sz / L.length, colors = [...new Set(L.slice(0, 20).map(v => v.c))].slice(0, 4);
    burst(cx, cy, cz, colors, HEADLESS ? Math.min(18, 3 + L.length / 6) : Math.min(32, 5 + L.length / 4), 1.5, 0, 0);
    for (let i = 0; i < (HEADLESS ? Math.min(8, 1 + L.length / 15) : Math.min(14, 2 + L.length / 9)); i++)
      spawnPuff({ x: cx + R(-0.5, 0.5), y: R(0.2, 0.8), z: cz + R(-0.5, 0.5), vx: R(-1.5, 1.5), vy: R(0.2, 0.8), vz: R(-1.5, 1.5), life: R(1, 1.8), s: R(0.3, 0.6), c0: 0xa8a298, c1: 0x6a665e, drag: 1.8, delay: R(0, 0.3) });
    if (!t.down) {
      let top = 0;
      for (const v of t.vox) if (v.alive && v.y + V / 2 > top) top = v.y + V / 2;
      t.top = top;
      burning.add(t);
      if (t.alive < t.total * 0.3) collapse(t, 0, 0);
    }
  }
  if (list.length > 20) sfx.blast();
}
let settleT = 0;

// 受損的格子冒煙、起火
// burning：受損過的格子（大地圖上格子很多，只看打過的）
export function updateBuildings(dt) {
  if ((settleT -= dt) <= 0 && dirtyB.size) {
    settleT = 0.15;
    const list = [...dirtyB]; dirtyB.clear();
    for (const B of list) if (!B.rock) settle(B);   // 岩石：不做支撐、不整塊垮
    for (const B of list) if (!B.rock) checkWhole(B);
  }
  for (const t of burning) {
    if (t.down) { burning.delete(t); continue; }
    const dmgK = 1 - t.hp / t.max;
    if (dmgK < 0.35) continue;
    t.smokeT -= dt;
    if (t.smokeT <= 0) {
      t.smokeT = R(0.25, 0.6) / dmgK;
      const v = t.vox[Math.floor(Math.random() * t.vox.length)];
      smoke(v.x, Math.max(0.6, v.y), v.z, 1, 1.1, 0x2c2c30);
    }
    if (dmgK > 0.6) {
      t.burn += dt * 14 * (dmgK - 0.5);
      while (t.burn >= 1) { t.burn--; const v = t.vox[Math.floor(Math.random() * t.vox.length)]; fire(v.x, Math.max(0.3, v.y), v.z, 0.5); }
    }
  }
}

resetBuildings();
