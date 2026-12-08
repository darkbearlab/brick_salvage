// ---------- 可破壞建築 ----------
// 每棟建築由 0.25 格的小方塊堆成（每格地板 4×4，一層樓 4 塊高），外牆有窗戶、樓板線、屋頂邊。
// 被打中：命中點附近的小方塊被打掉（會打出洞、往裡面越打越深），洞的周圍燻黑，噴小碎屑和灰塵；
//   一格的耐久扣到 0 或方塊剩不到 30% → 那一格倒塌：上面的方塊全部垮下來，變成一堆瓦礫（可以走過去、子彈也能飛過）
// 受損嚴重的格子會冒煙、起火；倒塌時一大團灰塵、火光
// 支撐（2026-11-28）：每棟建築受損後檢查一次（每 0.15 秒最多一次）：從貼地那排往上找，上下走不算距離、橫著走一格算 1；
//   牆的方塊最多離支撐的柱子 4 塊（= 1 格）、屋頂板 10 塊 → 下面被打空、旁邊也撐不住的方塊直接垮下來（碎塊、灰塵），
//   一格剩不到 30% 照樣倒塌成瓦礫 → 可能一路連鎖
// 碰撞 / 子彈還是以「格」為單位（arena.js 的 '#'）；倒塌後那格變成 'r'（瓦礫地面）
// 內部（2026-12-08）：被打到才建方塊，同時加上每層的樓板和柱子（裡面每 2 格一根、牆內側每 4 塊一根）→ 牆掛在樓板上、樓板掛在柱子上，
//   一樓被打出大洞，上面幾層靠樓板撐住（不再整片垮）；打穿看到的是一層層樓板，不是空殼。內部不算耐久（一格的耐久、30%、整棟坍塌照舊只算外牆）
// 畫法（2026-12-08 引擎最佳化）：沒被打過的建築是合併過的外殼網格（見 build），第一次被打才換成方塊 → 記憶體、三角形少很多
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
let LAYOUT = ARENA_LAYOUT, chunks = new Map(), live = new Map(), tiles = new Map(), burning = new Set(), dirtyB = new Set();   // chunks：外殼網格（每 16 × 16 格）；live：建了方塊的那幾棟（棟 → 它的 InstancedMesh）
let sets = [], parent = scene, curMat = null, curShell = null;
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
function disposeSets() {
  for (const st of sets) {
    for (const ch of st.chunks.values()) { ch.mesh.parent?.remove(ch.mesh); ch.mesh.geometry.dispose(); }
    for (const h of st.live.values()) { h.mesh.parent?.remove(h.mesh); h.mesh.dispose(); }
  }
  sets = [];
}
function useSet(st) { st.dirtyB ??= new Set(); ({ chunks, live, tiles, burning, parent, mat: curMat, shell: curShell, dirtyB } = st); }
// 多層：第 k 層的建築（arena.js 已經切到第 k 層）
export function buildLayerBuildings(k, layout, group, U) {
  if (k === 0) { covers.clear(); disposeSets(); }   // 換地圖：舊的地面整張換掉，不用還原
  const st = { chunks: new Map(), live: new Map(), tiles: new Map(), burning: new Set(), parent: group, mat: HEADLESS ? null : bldMat(U), shell: HEADLESS ? null : bldMat(U, true) };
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
// inner：連內部的樓板、柱子一起出（2026-12-08；emit 最後一個參數 = true）。只有建方塊的時候要（ensureVox）；
//   數量、耐久、外殼都只算外面那層 → 加了內部，一格的耐久、剩 30% 倒塌、整棟坍塌都跟以前一樣
//   樓板：每層樓的地板（y = 4、8、…），四面牆之內整片；柱子：裡面每 2 格一根、沿著牆內側每 4 塊一根，從地面到屋頂板
function eachVox(E, emit, color = true, inner = false) {
  if (E.sink || E.lean || E.sand || E.leaf) {
    const sk = (E.sink ?? 0) * FLOOR, lx = E.lean?.[0] ?? 0, lz = E.lean?.[1] ?? 0, inner0 = emit;
    emit = (tc, tr, gx, y, gz, x, yy, z, c, roof, S, L, inn) => {
      if (y < sk) return;
      const h = (y - sk + 0.5) * V;
      inner0(tc, tr, gx, y - sk, gz, x + h * lx, h, z + h * lz, E.sand && color ? sandHex(c) : E.leaf && color ? leafHex(c) : c, roof, S, L - sk, inn);
    };
  }
  if (E.rock) return eachRockVox(E, emit, color);
  if (E.hwy) return eachHwyVox(E, emit, color);
  if (E.monument) return eachMonVox(E, emit, color);
  const [c0, r0, w, h, floors, si] = E;
  const S = STYLES[si], L = floors * FLOOR + 1, gw = w * N, gh = h * N;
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
          c = rhash(c0 * 131 + Math.floor(along / 4) * 7 + (edgeX ? gx * 3 : gz * 5 + 1), r0 * 97 + Math.floor(y / FLOOR) * 13 + (edgeX ? 0 : 50)) < 0.3 ? S.lit : S.glass;   // 亮燈的窗：照位置的雜湊（外殼和方塊要一樣）
        } else if (y < FLOOR && fy !== 0 && along % 8 >= 3 && along % 8 <= 4 && fy <= 2) c = S.glass;   // 一樓的門
        else c = (gx * 3 + gz * 5 + y) % 7 === 0 ? S.wall2 : S.wall;
      }
    }
    const tc = c0 + Math.floor(gx / N), tr = r0 + Math.floor(gz / N);
    const x = toWorldX(c0) - 0.5 + (gx + 0.5) * V, z = toWorldZ(r0) - 0.5 + (gz + 0.5) * V, yy = (y + 0.5) * V;
    emit(tc, tr, gx, y, gz, x, yy, z, c, y === L - 2 && !outer, S, L, false);
  }
  if (!inner) return;
  const slab = color ? shade(S.roof, 0.8) : 0, post = color ? shade(S.wall2, 0.72) : 0;
  const sideX = gx => gx === 1 || gx === gw - 2, sideZ = gz => gz === 1 || gz === gh - 2;
  for (let gx = 1; gx < gw - 1; gx++) for (let gz = 1; gz < gh - 1; gz++) {
    const p = sideX(gx) || sideZ(gz) ? (gx % 4 === 0 || sideX(gx)) && (gz % 4 === 0 || sideZ(gz)) : gx % 8 === 0 && gz % 8 === 0;   // 牆內側每 4 塊（含四個角）、裡面每 2 格一根
    for (let y = 0; y < L - 2; y++) {
      const fl = y > 0 && y % FLOOR === 0;
      if (!fl && !p) continue;
      const tc = c0 + Math.floor(gx / N), tr = r0 + Math.floor(gz / N);
      emit(tc, tr, gx, y, gz, toWorldX(c0) - 0.5 + (gx + 0.5) * V, (y + 0.5) * V, toWorldZ(r0) - 0.5 + (gz + 0.5) * V, fl ? slab : post, false, S, L, true);
    }
  }
}
const newTile = (tc, tr, S, L, smokeT) => ({ c: tc, r: tr, vox: null, Bs: [], hp: 0, max: 0, alive: 0, total: 0, burn: 0, smokeT, down: false, S, top: L * V, rock: S === ROCK_S });
const tileHp = t => t.rock ? ROCK.hpBase + (t.hpVox ?? t.total) * ROCK.hpPer : 160 + (t.hpVox ?? t.total) * 2.2;   // top：這棟的高度（樓層 × 1 + 女兒牆）
// 貼地的幾排壓暗（地面的環境光遮蔽）；每顆亮度差一點點的雜訊在 shader 裡（fog.js BLD：照世界座標的格子雜湊，外殼網格和方塊算出來一樣）
const rowK = y => y === 0 ? 0.68 : y === 1 ? 0.82 : y === 2 ? 0.93 : 1;
const rowShade = (c, y) => y > 2 ? c : shade(c, rowK(y));

// ---------- 引擎最佳化（2026-12-08）----------
// 沒被打過的建築不建方塊：每棟只算每格的數量 / 耐久（跟無頭一樣），畫面用「外殼網格」——只有從外面看得到的面，同顏色的相鄰面合併成一大片
//   （greedy meshing），每 16 × 16 格的建築合成一個網格。顏色雜訊、方塊邊的倒角高光都在 shader 裡照世界座標的格子算 → 跟方塊長得一樣
// 一棟第一次被打到（ensureVox）：把它的外殼從網格裡拿掉（那段索引清成 0），改成一顆顆方塊（這棟自己一個 InstancedMesh），再加上內部的樓板和柱子
// 方塊在 build 的時候都還沒建，所以記憶體、載入時間跟「有幾棟樓」成正比，不跟方塊數成正比
function build() {
  for (const ch of chunks.values()) { ch.mesh.parent?.remove(ch.mesh); ch.mesh.geometry.dispose(); }
  for (const h of live.values()) { h.mesh.parent?.remove(h.mesh); h.mesh.dispose(); }
  tiles.clear(); chunks.clear(); live.clear();
  const acc = new Map(), later = [];
  for (const E of LAYOUT) {
    const B = { E, vox: null, tiles: [], rock: !!E.rock, hwy: !!E.hwy };
    const cells = HEADLESS ? null : CELLS; if (cells) cells.n = 0;
    eachVox(E, (tc, tr, gx, y, gz, x, yy, z, c, roof, S, L) => {
      const k = key(tc, tr);
      let t = tiles.get(k);
      if (!t) { t = newTile(tc, tr, S, L, HEADLESS ? 0 : Math.random()); tiles.set(k, t); }
      if (!t.Bs.includes(B)) { t.Bs.push(B); B.tiles.push(t); }
      t.total++;
      if (y <= 4 * FLOOR) t.hpVox = (t.hpVox ?? 0) + 1;
      if (cells) { if (cells.n + 4 > cells.a.length) { const b = new Int32Array(cells.a.length * 2); b.set(cells.a); cells.a = b; } const a = cells.a, o = cells.n; a[o] = gx; a[o + 1] = y; a[o + 2] = gz; a[o + 3] = rowShade(c, y); cells.n = o + 4; }
    }, !HEADLESS);
    if (!cells) continue;
    if (E.lean) later.push(B);   // 傾斜的（現在沒有地圖用）：外殼合併不了，直接建方塊
    else shellOf(B, cells, acc);
  }
  for (const t of tiles.values()) {
    t.alive = t.total;
    t.max = t.hp = tileHp(t);
    grid[t.r][t.c] = '#';
  }
  if (HEADLESS) return;
  for (const [ck, A] of acc) {
    // 拆成三個屬性 + 索引（每 4 個頂點一個面；法線朝 +的逆時針、朝 -的反過來）
    const nv = A.n / 9, f = A.f, P = new Float32Array(nv * 3), Nn = new Int8Array(nv * 3), Cc = new Uint16Array(nv * 3), I = new Uint32Array(nv / 4 * 6);
    for (let v = 0; v < nv; v++) {
      const o = v * 9, q = v * 3;
      P[q] = f[o]; P[q + 1] = f[o + 1]; P[q + 2] = f[o + 2];
      Nn[q] = f[o + 3] * 127; Nn[q + 1] = f[o + 4] * 127; Nn[q + 2] = f[o + 5] * 127;
      Cc[q] = f[o + 6]; Cc[q + 1] = f[o + 7]; Cc[q + 2] = f[o + 8];
    }
    for (let k = 0, vi = 0; vi < nv; vi += 4, k += 6) {
      const o = vi * 9, pos = f[o + 3] + f[o + 4] + f[o + 5] > 0;   // u × v = +d：朝 + 的逆時針
      if (pos) { I[k] = vi; I[k + 1] = vi + 1; I[k + 2] = vi + 2; I[k + 3] = vi; I[k + 4] = vi + 2; I[k + 5] = vi + 3; }
      else { I[k] = vi; I[k + 1] = vi + 2; I[k + 2] = vi + 1; I[k + 3] = vi; I[k + 4] = vi + 3; I[k + 5] = vi + 2; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Nn, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(Cc, 3, true));
    g.setIndex(new THREE.BufferAttribute(I, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, curShell ?? SHELL);
    mesh.castShadow = mesh.receiveShadow = true; mesh.userData.bld = true;
    parent.add(mesh);
    chunks.set(ck, { mesh });
  }
  for (const B of later) materialize(B);
}
const CELLS = { a: new Int32Array(1 << 16), n: 0 };   // 一棟的方塊（蓋外殼用，重複使用）
// 外殼：cells.a = [gx, y, gz, 顏色, ...]（這棟的格子座標，共 cells.n 個數）；只出「外面」看得到的面：
//   一般建築：裡面（四面牆之內、屋頂板以下）是封閉的 → 朝裡面的面不畫；岩石、高架、紀念碑：從外面灌水（flood fill）找得到的空格才算外面
function shellOf(B, CL, acc) {
  const cells = CL.a, NC = CL.n;
  const E = B.E;
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i < NC; i += 4) { if (cells[i] > mx) mx = cells[i]; if (cells[i + 1] > my) my = cells[i + 1]; if (cells[i + 2] > mz) mz = cells[i + 2]; }
  // 外面多留一圈（-1 … max+1）；索引 = ((y+1) * Z + (z+1)) * X + (x+1)
  const X = mx + 3, Y = my + 3, Z = mz + 3, XZ = X * Z, n = X * Y * Z;
  const occ = pool('occ', n), out = pool('out', n);
  occ.fill(0, 0, n); out.fill(0, 0, n);
  for (let i = 0; i < NC; i += 4) occ[((cells[i + 1] + 1) * Z + cells[i + 2] + 1) * X + cells[i] + 1] = cells[i + 3] + 1;
  if (!E.rock && !E.hwy && !E.monument) {
    // 一般建築：四面牆之內、屋頂板（倒數第二排）以下是封閉的；地面以下不算外面
    const roofY = my - 1;
    out.fill(1, XZ, n);
    for (let y = 0; y < roofY; y++) for (let z = 1; z <= mz - 1; z++) out.fill(0, ((y + 1) * Z + z + 1) * X + 2, ((y + 1) * Z + z + 1) * X + mx + 1);
  } else {
    // 從外面灌水
    const q = [((my + 2) * Z) * X]; out[q[0]] = 1;
    while (q.length) {
      const i = q.pop(), x = i % X, z = ((i / X) | 0) % Z, y = (i / XZ) | 0;
      if (x > 0) visit(i - 1); if (x < X - 1) visit(i + 1);
      if (z > 0) visit(i - X); if (z < Z - 1) visit(i + X);
      if (y > 1) visit(i - XZ); if (y < Y - 1) visit(i + XZ);
    }
    function visit(j) { if (!out[j] && !occ[j]) { out[j] = 1; q.push(j); } }
  }
  const ck = Math.floor(E[0] / CHUNK) + ',' + Math.floor(E[1] / CHUNK);
  let A = acc.get(ck);
  if (!A) acc.set(ck, A = { f: new Float32Array(1 << 16), n: 0 });   // 每個頂點 9 個數：位置、法線、顏色（線性）
  const start = A.n / 9 / 4 * 6, x0 = toWorldX(E[0]) - 0.5, z0 = toWorldZ(E[1]) - 0.5;
  const dims = [mx + 1, my + 1, mz + 1], step = [1, XZ, X];   // x、y、z 往 +1 的索引差
  const mask = pool('mask', Math.max(dims[0], dims[1], dims[2]) ** 2);
  // 哪幾片有面（先從方塊找，只掃有面的那幾片；一般建築大部分的片是空的）
  const D = Math.max(dims[0], dims[1], dims[2]) + 1, has = pool('has', 6 * D);
  has.fill(0, 0, 6 * D);
  for (let i = 0; i < NC; i += 4) {
    const idx = ((cells[i + 1] + 1) * Z + cells[i + 2] + 1) * X + cells[i] + 1;
    if (out[idx + 1]) has[cells[i]] = 1; if (out[idx - 1]) has[D + cells[i]] = 1;
    if (out[idx + XZ]) has[2 * D + cells[i + 1]] = 1; if (out[idx - XZ]) has[3 * D + cells[i + 1]] = 1;
    if (out[idx + X]) has[4 * D + cells[i + 2]] = 1; if (out[idx - X]) has[5 * D + cells[i + 2]] = 1;
  }
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3, W2 = dims[u], H2 = dims[v], sd = step[d], su = step[u], sv = step[v];
    for (let s = 1; s >= -1; s -= 2) {
      const nb = sd * s;
      const hk = (d * 2 + (s > 0 ? 0 : 1)) * D;
      for (let k = 0; k < dims[d]; k++) {
        if (!has[hk + k]) continue;
        // 這一片的面：方塊在、往 s 那邊的鄰格是外面的空格
        let any = false;
        const b0 = X * Z + X + 1 + k * sd;   // (0,0,0) 的索引 + 這一片
        for (let j = 0; j < H2; j++) {
          let idx = b0 + j * sv;
          for (let i = 0; i < W2; i++, idx += su) {
            const o = occ[idx];
            const m = o && out[idx + nb] ? o : 0;
            mask[j * W2 + i] = m; if (m) any = true;
          }
        }
        if (!any) continue;
        // 合併：同顏色的往右延伸，再整排往下延伸
        for (let j = 0; j < H2; j++) for (let i = 0; i < W2;) {
          const m = mask[j * W2 + i];
          if (!m) { i++; continue; }
          let w = 1; while (i + w < W2 && mask[j * W2 + i + w] === m) w++;
          let h = 1;
          grow: for (; j + h < H2; h++) for (let q = 0; q < w; q++) if (mask[(j + h) * W2 + i + q] !== m) break grow;
          for (let jj = 0; jj < h; jj++) mask.fill(0, (j + jj) * W2 + i, (j + jj) * W2 + i + w);
          G0[d] = k + (s > 0 ? 1 : 0); G0[u] = i; G0[v] = j;
          DU[0] = DU[1] = DU[2] = 0; DU[u] = w; DV[0] = DV[1] = DV[2] = 0; DV[v] = h;
          if (A.n + 36 > A.f.length) { const b = new Float32Array(A.f.length * 2); b.set(A.f); A.f = b; }
          const L = linOf(m - 1), f = A.f;
          const nx = d === 0 ? s : 0, ny = d === 1 ? s : 0, nz = d === 2 ? s : 0;
          for (let c = 0; c < 4; c++) {
            const a = c === 1 || c === 2 ? 1 : 0, b = c >= 2 ? 1 : 0, o = A.n;
            f[o] = x0 + (G0[0] + DU[0] * a + DV[0] * b) * V; f[o + 1] = (G0[1] + DU[1] * a + DV[1] * b) * V; f[o + 2] = z0 + (G0[2] + DU[2] * a + DV[2] * b) * V;
            f[o + 3] = nx; f[o + 4] = ny; f[o + 5] = nz; f[o + 6] = L[0]; f[o + 7] = L[1]; f[o + 8] = L[2];
            A.n = o + 9;
          }
          i += w;
        }
      }
    }
  }
  B.shell = { ck, start, count: A.n / 9 / 4 * 6 - start };
}
const G0 = [0, 0, 0], DU = [0, 0, 0], DV = [0, 0, 0], POOLS = {};
// 顏色（sRGB 16 進位）→ 線性的 0～65535（外殼的頂點顏色）；同一個顏色只換算一次
const LIN = new Map();
function linOf(hex) { let L = LIN.get(hex); if (!L) { col.setHex(hex); LIN.set(hex, L = [Math.round(col.r * 65535), Math.round(col.g * 65535), Math.round(col.b * 65535)]); } return L; }
// 暫存陣列：不夠大才重新配置（蓋一整張地圖幾百棟，每棟都配新的很慢）
function pool(name, n) { let a = POOLS[name]; if (!a || a.length < n) a = POOLS[name] = new Int32Array(Math.max(n, (a?.length ?? 0) * 2)); return a; }
// 這棟的外殼從網格裡拿掉：那段索引全部清成 0（退化成看不到的三角形），只上傳那一段
function hideShell(B) {
  const S = B.shell && chunks.get(B.shell.ck);
  if (!S || !B.shell.count) return;
  const idx = S.mesh.geometry.index;
  idx.array.fill(0, B.shell.start, B.shell.start + B.shell.count);
  idx.addUpdateRange(B.shell.start, B.shell.count);
  idx.needsUpdate = true;
}
// 一顆方塊（有畫面、無頭都用這個）：座標從那一棟的角落 + 格子位置算（跟 eachVox 同一個算式），不存 x / y / z
//   （三個浮點數在 JS 裡各是一個額外的物件；大樓連內部上萬顆，省一半記憶體）。倒成瓦礫被搬動的那幾顆才存自己的位置（rp）
class Vox {
  constructor(t, B, gx, gy, gz, k, inner, c, i) { this.alive = true; this.t = t; this.B = B; this.gx = gx; this.gy = gy; this.gz = gz; this.k = k; this.inner = inner; this.c = c; this.i = i; this.dk = 0; this.rubble = false; this.rp = null; }
  get x() { return this.rp ? this.rp[0] : this.B.x0 + (this.gx + 0.5) * V + (this.gy + 0.5) * V * this.B.lx; }
  get y() { return this.rp ? this.rp[1] : (this.gy + 0.5) * V; }
  get z() { return this.rp ? this.rp[2] : this.B.z0 + (this.gz + 0.5) * V + (this.gy + 0.5) * V * this.B.lz; }
  // 瓦礫：搬到新的位置
  moveTo(x, y, z) { this.rp = [x, y, z]; }
}
// 內部（樓板、柱子）的支撐距離上限：裡面的柱子每 8 塊一根，樓板離柱子最遠 8 塊；打斷一根柱子，離它最遠的那一角樓板會垮
const INNER_K = 8;
// 第一次被打到：這一格所屬的每一棟都建出方塊（含內部的樓板、柱子）
function ensureVox(t) {
  if (t.vox && t.Bs.every(B => B.vox)) return;
  t.vox ??= [];
  for (const B of t.Bs) if (!B.vox) materialize(B);
}
function materialize(B) {
  B.vox = []; B.x0 = toWorldX(B.E[0]) - 0.5; B.z0 = toWorldZ(B.E[1]) - 0.5; B.lx = B.E.lean?.[0] ?? 0; B.lz = B.E.lean?.[1] ?? 0;
  for (const tt of B.tiles) tt.vox ??= [];
  eachVox(B.E, (tc, tr, gx, y, gz, x, yy, z, c, roof, S, L, inner) => {
    const tt = tiles.get(key(tc, tr)), v = new Vox(tt, B, gx, y, gz, inner ? INNER_K : roof ? 10 : 4, inner, HEADLESS ? 0 : rowShade(c, y), B.vox.length);
    B.vox.push(v); tt.vox.push(v);
  }, !HEADLESS, true);
  if (HEADLESS) return;
  const h = B.h = { mesh: null, dirty: false, cdirty: false };
  h.mesh = new THREE.InstancedMesh(UNIT_BOX, curMat ?? MAT, B.vox.length);
  h.mesh.castShadow = h.mesh.receiveShadow = true; h.mesh.userData.bld = true;
  // 直接寫矩陣、顏色陣列（比一顆顆 setMatrixAt / setColorAt 快；第一次被打到那一幀不要卡）
  const M = h.mesh.instanceMatrix.array, Cl = new Float32Array(B.vox.length * 3);
  for (const v of B.vox) {
    const o = v.i * 16; M[o] = M[o + 5] = M[o + 10] = V; M[o + 12] = v.x; M[o + 13] = v.y; M[o + 14] = v.z; M[o + 15] = 1;
    const L = linOf(v.c), q = v.i * 3; Cl[q] = L[0] / 65535; Cl[q + 1] = L[1] / 65535; Cl[q + 2] = L[2] / 65535;
  }
  h.mesh.instanceColor = new THREE.InstancedBufferAttribute(Cl, 3);
  h.mesh.computeBoundingSphere();
  parent.add(h.mesh);
  live.set(B, h);
  hideShell(B);
}
// 建築的材質：BLD = 顏色雜訊、倒角在 shader 裡照格子算（fog.js）；外殼用頂點顏色
function bldMat(U, shell = false) { const m = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: shell }); m.defines = { BLD: '' }; return fogMaterial(m, U, true); }
const MAT = HEADLESS ? null : bldMat();
const SHELL = HEADLESS ? null : bldMat(undefined, true);
function writeVox(v, s = V) {
  mtx.makeScale(s, s, s).setPosition(v.x, v.y, v.z);
  v.B.h.mesh.setMatrixAt(v.i, mtx);
  v.B.h.mesh.setColorAt(v.i, col.setHex(v.c));
}
// 改過的區塊這一幀結束前一起標記要更新
function touch(v, color = false) { v.B.h.dirty = true; if (color) v.B.h.cdirty = true; }
// 方塊被打掉 / 改顏色（無頭：沒有網格，只改資料）
function hideVox(v) { if (!HEADLESS) { v.B.h.mesh.setMatrixAt(v.i, HIDE); touch(v); } }
function paintVox(v) { if (!HEADLESS) { v.B.h.mesh.setColorAt(v.i, col.setHex(v.c)); touch(v, true); } }
function flush() {
  for (const ch of live.values()) {
    if (ch.dirty) { ch.mesh.instanceMatrix.needsUpdate = true; ch.dirty = false; }
    if (ch.cdirty && ch.mesh.instanceColor) { ch.mesh.instanceColor.needsUpdate = true; ch.cdirty = false; }
  }
}

// 那裡是還沒倒的建築（打得壞的牆）
export function isBuilding(x, z) { const t = tiles.get(key(tileC(x), tileR(z))); return !!t && !t.down; }
// 那裡的建築有多高（還沒倒的；沒有建築 = 0）：拋射彈、垂直飛彈飛低過建築就撞上（weapons.js）
export function buildingTop(x, z) { const t = tiles.get(key(tileC(x), tileR(z))); return t && !t.down ? t.top : 0; }
setTopFn(buildingTop);
// 測試用：那格的建築直接建成方塊（不打）；回傳方塊數（含內部）
export function voxelizeAt(x, z) { const t = tiles.get(key(tileC(x), tileR(z))); if (!t || t.down) return 0; ensureVox(t); return t.vox.length; }   // arena.js rayBlock：子彈、視線飛得比屋頂高就越過去
export function resetBuildings() {
  clearCovers();
  disposeSets();
  const st = { chunks: new Map(), live: new Map(), tiles: new Map(), burning: new Set(), parent: scene, mat: MAT, shell: SHELL };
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
  if (t.cover) return hitCover(t, x, y, z, dmg, dx, dz, splash);
  ensureVox(t);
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
  for (const v of gone) { v.alive = false; if (!v.inner) t.alive--; hideVox(v); if (colors.length < 4) colors.push(v.c); dirtyB.add(v.B); }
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
  ensureVox(t);   // 整棟坍塌帶到的格子：同一格還有別棟沒建方塊的，也要建（不然它的外殼還在）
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
    v.moveTo(cx + ox, R(0.06, 0.12 + hgt), cz + oz);
    v.c = shade(v.c, 0.7);
    n++;
    mtx.makeRotationFromEuler(new THREE.Euler(R(-0.6, 0.6), R(0, 3), R(-0.6, 0.6)));
    mtx.scale(new THREE.Vector3(V * R(0.8, 1.2), V * R(0.6, 1), V * R(0.8, 1.2))).setPosition(v.x, v.y, v.z);
    v.B.h.mesh.setMatrixAt(v.i, mtx);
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
  sfx.collapse({ x: cx, z: cz }, 1.3);
}
const SHADE = new Map();
const shade = (hex, k) => { const key = hex * 1024 + Math.round(k * 1000); let r = SHADE.get(key); if (r === undefined) { col.setHex(hex).multiplyScalar(k); r = col.getHex(); if (SHADE.size < 50000) SHADE.set(key, r); } return r; };

// ---------- 整棟坍塌（2026-12-06）----------
// 一棟 4 樓以下的方塊（跟耐久同一套算法）少了 WHOLE_K 以上 → 整棟垮掉：
//   大部分的格子變成瓦礫（collapse，跟以前一格一格倒的一樣：走得過去、子彈飛得過）
//   外圈的格子大約 STUB_P 留半截殘牆：貼地往上 2～5 塊（0.5～1.25 高）、每一柱高低不一；還是牆（擋路、比它低的子彈 / 視線會被擋）
//   殘牆自己算一格新的：耐久照剩下的方塊重算，再打掉 70% 一樣倒成瓦礫
const WHOLE_K = 0.4, STUB_P = 0.35, LOW = 4 * FLOOR;
function checkWhole(B) {
  if (B.down || !B.vox) return;
  let total = 0, alive = 0;
  for (const v of B.vox) if (v.gy <= LOW && !v.inner) { total++; if (v.alive && !v.rubble && !v.t.down) alive++; }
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
  sfx.collapse({ x: cx, z: cz }, 1.6); if (!HEADLESS) addTrauma(0.25);
}
// 殘牆：留貼地的一截（每一柱 2～5 塊、高低不一），上面的全部垮掉
function stub(t) {
  const hOf = new Map(), cut = [];
  let left = 0, top = 0;
  for (const v of t.vox) {
    if (!v.alive || v.rubble) continue;
    if (v.inner) { v.alive = false; hideVox(v); continue; }   // 殘牆不留內部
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
function settle(B) {
  const vs = B.vox;
  if (!B.dims) { let X = 0, Y = 0, Z = 0; for (const v of vs) { if (v.gx >= X) X = v.gx + 1; if (v.gy >= Y) Y = v.gy + 1; if (v.gz >= Z) Z = v.gz + 1; } B.dims = [X, Y, Z]; }
  const [X, Y, Z] = B.dims, n = X * Y * Z, XZ = X * Z;
  // 格子 → 方塊編號 + 1；距離（-1 = 還沒到）。型別陣列重複使用（大樓上萬顆，Map 太慢）
  const at = pool('sAt', n), dist = pool('sDist', n);
  at.fill(0, 0, n); dist.fill(-1, 0, n);
  let any = false;
  const dq = [], front = [];
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i];
    if (!v.alive || v.rubble) continue;
    const c = (v.gy * Z + v.gz) * X + v.gx;
    at[c] = i + 1; any = true;
    if (v.gy === 0) { dist[c] = 0; dq.push(c); }
  }
  if (!any) return;
  // 0-1 BFS：上下成本 0（放前面）、橫向成本 1
  let head = 0;
  while (front.length || head < dq.length) {
    const c = front.length ? front.pop() : dq[head++], d = dist[c];
    const x = c % X, z = ((c / X) | 0) % Z, y = (c / XZ) | 0;
    for (let k = 0; k < 6; k++) {
      let u, w;
      if (k === 0) { if (y + 1 >= Y) continue; u = c + XZ; w = 0; }
      else if (k === 1) { if (y === 0) continue; u = c - XZ; w = 0; }
      else if (k === 2) { if (x + 1 >= X) continue; u = c + 1; w = 1; }
      else if (k === 3) { if (x === 0) continue; u = c - 1; w = 1; }
      else if (k === 4) { if (z + 1 >= Z) continue; u = c + X; w = 1; }
      else { if (z === 0) continue; u = c - X; w = 1; }
      const ui = at[u];
      if (!ui) continue;
      const nd = d + w;
      if (nd > vs[ui - 1].k || (dist[u] >= 0 && dist[u] <= nd)) continue;
      dist[u] = nd;
      if (w) dq.push(u); else front.push(u);
    }
  }
  const fall = [];
  for (const v of vs) if (v.alive && !v.rubble && dist[(v.gy * Z + v.gz) * X + v.gx] < 0) fall.push(v);
  if (fall.length) drop(fall);
}
// 沒有支撐的方塊垮下來：藏起來、照格子噴碎塊 + 灰塵；那格剩不到 30% 就整格倒塌
function drop(list) {
  const byT = new Map();
  for (const v of list) {
    v.alive = false; if (!v.inner) v.t.alive--; hideVox(v);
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
      for (const v of t.vox) if (v.alive && !v.inner && v.y + V / 2 > top) top = v.y + V / 2;
      t.top = top;
      burning.add(t);
      if (t.alive < t.total * 0.3) collapse(t, 0, 0);
    }
  }
  if (list.length > 20) sfx.blast();
}
// ---------- 殘骸掩體（2026-12-08）----------
// 載具、主力機體的殘骸留在原地當掩體：畫面照舊是那台焦黑的殘骸（真實位置、角度，wreck.js），
//   碰撞 / 子彈照「格」：殘骸蓋住超過一半的格子變成 '#'（高度 top：比它高的子彈、視線越過去），一格都沒有過半就拿蓋最多的那格
//   打得壞：每格各自的耐久，打光那格就恢復原本的地面；全部打光 → onDown(true)（wreck.js 把殘骸炸散）
//   不建方塊、不做支撐 / 倒塌；換地圖 / resetBuildings 全部清掉（地面恢復）
// 以後一戰模式的彈坑、壕溝邊的殘骸也走這個
const covers = new Set();
export const COVER = { max: 32, made: 0, broken: 0 };   // made / broken：統計用
// shape：{ hw, hl, yaw }（長方形：半寬、半長、朝向）或 { rad }（圓）
export function addCover(x, z, shape, o = {}) {
  const ext = shape.rad ?? Math.hypot(shape.hw, shape.hl), sy = Math.sin(shape.yaw ?? 0), cy = Math.cos(shape.yaw ?? 0);
  const inside = (px, pz) => {
    const dx = px - x, dz = pz - z;
    if (shape.rad != null) return dx * dx + dz * dz <= shape.rad * shape.rad;
    const a = dx * sy + dz * cy, b = dx * cy - dz * sy;   // a：沿著朝向、b：橫的
    return Math.abs(a) <= shape.hl && Math.abs(b) <= shape.hw;
  };
  const cand = [];
  for (let r = tileR(z - ext); r <= tileR(z + ext); r++) for (let c = tileC(x - ext); c <= tileC(x + ext); c++) {
    if (c < 1 || r < 1 || c >= W - 1 || r >= H - 1) continue;
    const g = grid[r][c];
    if (g === '#' || g === 'v' || tiles.has(key(c, r))) continue;
    let n = 0;
    const x0 = toWorldX(c) - 0.5, z0 = toWorldZ(r) - 0.5;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (inside(x0 + (i + 0.5) / 4, z0 + (j + 0.5) / 4)) n++;
    if (n) cand.push({ c, r, n });
  }
  let pick = cand.filter(q => q.n > 8);
  if (!pick.length && cand.length) { cand.sort((a, b) => b.n - a.n); pick = [cand[0]]; }
  if (!pick.length) return null;
  const C = { tiles: [], alive: 0, g: grid, map: tiles, onHit: o.onHit, onDown: o.onDown, onRemove: o.onRemove };
  for (const q of pick) {
    const t = { c: q.c, r: q.r, cover: C, prev: grid[q.r][q.c], hp: o.hp ?? 120, max: o.hp ?? 120, top: o.top ?? 0.9, down: false, vox: [], Bs: [], alive: 1, total: 1 };
    tiles.set(key(q.c, q.r), t);
    grid[q.r][q.c] = '#';
    C.tiles.push(t); C.alive++;
  }
  covers.add(C); COVER.made++;
  bumpGrid();
  // 太多了：最舊的拿掉（跟畫面無關，無頭一樣 → 模擬結果跟有畫面時同一套規則）
  if (covers.size > COVER.max) removeCover(covers.values().next().value);
  return C;
}
function coverTileGone(t) {
  t.down = true;
  const C = t.cover;
  if (C.map.get(key(t.c, t.r)) === t) C.map.delete(key(t.c, t.r));
  if (C.g[t.r]?.[t.c] === '#') C.g[t.r][t.c] = t.prev;
  C.alive--;
}
export function removeCover(C, quiet = false) {
  if (!C || !covers.has(C)) return;
  covers.delete(C);
  for (const t of C.tiles) if (!t.down) coverTileGone(t);
  bumpGrid();
  if (!quiet) C.onRemove?.();
}
function clearCovers() { for (const C of [...covers]) removeCover(C); }
const CHAR_HEX = [0x2c2622, 0x3a322c, 0x1e1a18];
// 殘骸掩體：(x, z) 半徑 rad 內還在的殘骸格（機體推過去、光束劍劈；2026-12-08）
export function coverTilesNear(x, z, rad) {
  const out = [], c0 = tileC(x), r0 = tileR(z), n = Math.ceil(rad) + 1;
  for (let r = r0 - n; r <= r0 + n; r++) for (let c = c0 - n; c <= c0 + n; c++) {
    const t = tiles.get(key(c, r));
    if (!t || !t.cover || t.down) continue;
    const cx = toWorldX(c), cz = toWorldZ(r), px = Math.max(cx - 0.5, Math.min(x, cx + 0.5)), pz = Math.max(cz - 0.5, Math.min(z, cz + 0.5));
    const d = Math.hypot(px - x, pz - z);
    if (d <= rad) out.push({ t, cx, cz, d });
  }
  return out;
}
export const hitCoverTile = (t, dmg, dx, dz) => !t.down && hitCover(t, toWorldX(t.c), t.top * 0.6, toWorldZ(t.r), dmg, dx, dz, 0);
function hitCover(t, x, y, z, dmg, dx, dz, splash) {
  const C = t.cover;
  t.hp -= dmg * (splash > 0 ? 1.4 : 1);
  C.onHit?.(x, y, z, dx, dz, dmg);
  if (!HEADLESS) for (let i = 0; i < Math.min(8, 2 + dmg * 0.05); i++) chipDebris(x - dx * 0.12, y, z - dz * 0.12, CHAR_HEX[i % 3], -dx, -dz, 2 + Math.min(3, dmg * 0.04));
  if (t.hp > 0) return true;
  coverTileGone(t);
  bumpGrid();
  if (!HEADLESS) { burst(toWorldX(t.c), 0.5, toWorldZ(t.r), CHAR_HEX, 14, 4, dx * 2, dz * 2); sfx.partBreak(); }
  const all = C.alive <= 0;
  if (all) { covers.delete(C); COVER.broken++; }
  C.onDown?.(all, t);
  return true;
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
