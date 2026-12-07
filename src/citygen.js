// ---------- 都市地圖產生器（試作，2026-12-06）：還沒接進遊戲 ----------
// 輸出跟拼裝連戰的地圖同一個格式：grid（'.' 地面、'#' 外牆、'd' 公園 / 分隔島的土、'r' 空地上的瓦礫）+ buildings [c, r, w, h, 樓層, 風格]
//   另外多一層 ground（每格是什麼）、roads（每條路的範圍和種類）、roundabouts，只給預覽用
// 比例：遊戲裡 1 格 ≈ 3.5 公尺 ≈ 一個車道；機體寬 1.7 格
// 道路分級（第二版：路變寬，機體跑得開）：
//   大道   10 格：雙向各 4 線道（共 8 線），中間 2 格的分隔島（種樹，走得過去）
//   高架大道 11 格：雙向各 4 線道，中間 3 格上面是高架道路
//   幹道    5 格：雙向各 2 線道，中間 1 格雙黃線
//   支路    4 格：雙向各 2 線（停車格）
// 圓環：大道和高架大道的路口一個大的（外半徑 12、中間的島半徑 4.5，島上一座紀念碑）；有時候大道和幹道的路口再一個小的
// 高架道路：照建築的規則 → 被打掉之前過不去，打掉了留瓦礫；每 6～9 格一段（打斷一段就開一個缺口）
//   跟其他路交叉的地方、圓環那一段不蓋（路從底下過 → 地圖一定走得通）
// 其他照第一版：分區（市中心、市區、住宅、工業）、街區一圈人行道、一塊地一棟、大街區中間開巷子、空地 / 停車場
// 第三版：地圖放大到 288 × 216（長寬各 2 倍），作戰區域（combat）維持 144 × 108、以市中心為中心
//   作戰區域的邊界是空氣牆（還沒接進遊戲；預覽頁可以試走）：外面的城市看得到、進不去；撞到不扣血
//   主要道路的數量照地圖大小加：直的約每 42 格一條（正中間和兩旁隔一條是大道），橫的正中間是高架大道
//   分區照離市中心的距離（以作戰區域的半寬、半高為 1）；連通、死角只檢查作戰區域裡面
// 2026-12-06 交戰距離拉長（heavy.js HEAVY.long）之後地圖不夠大：作戰區域 144 × 108 → 216 × 162（面積 2.25 倍）、整張 288 × 216 → 360 × 270（區域外面還留 35 格以上的城市）
// 地圖版本（2026-12-07）：代理評審之後改的骨架存成新版本，舊版本留著比較（設定「地圖版本」、預覽頁 ?v=）
//   1 第一版（10 種骨架剛做好）；2 第一輪評審後；3 第二輪評審後；4 峽谷改成辮狀河谷（wildgen.js braid，docs/CANYON_PROPOSAL.md 提案 B；其他骨架跟 3 一樣）
export const MAPGEN = { ver: 4, max: 4 };
export const CITY = { W: 360, H: 270, zoneW: 216, zoneH: 162, edge: 3, blvd: 10, hwy: 11, avenue: 5, street: 4, maxBlock: 26, minBlock: 10, deck: false };

export const GROUND = { road: 0, walk: 1, park: 2, plaza: 3, lot: 4, vacant: 5, yard: 6, median: 7, island: 8, water: 9, sand: 10, track: 11, rock: 12, cliff: 13, woods: 14, forest: 15 };
// 野外的地面（2026-12-07）：sand 沙地、track 土路（車道，但不是柏油）、rock 峽谷底的岩地、forest 疏林的林地（走得過去，樹踩得扁）
//   cliff 懸崖、woods 密林：走不過去、打不壞、擋子彈和視線（遊戲格子 '#'；cityart.js 畫成岩壁、樹冠）
export const BLOCK_G = new Set([GROUND.cliff, GROUND.woods]);
// 骨架（2026-12-07）：每一場照種子抽一種，再照種子隨機生成細節
//   core 市中心（原本的：中央大圓環、大道 + 幹道）；river 河岸（一條河蜿蜒橫過，只有 3 座橋）；port 港區（一邊是海，碼頭、貨櫃、倉庫）
//   oldtown 舊城（沒有大道、街區小、巷子窄、中間一座廣場）；grid 新市鎮（整齊的棋盤路網 + 一條斜穿的大道）
//   水面在遊戲格子是 'v'（懸空）：走不過去（會飛的可以）、子彈和視線過得去；cityart.js 在下面鋪水
// 2026-12-07 第二批（野外和特殊的城市，wildgen.js）：canyon 峽谷、outskirts 城郊（市區往沙漠漸漸變矮變疏）、strip 賭城大道、
//   forest 林道（密林裡的道路、空地、小村）、buried 沙埋廢城（半埋、傾斜的廢墟）
export const LAYOUTS = ['core', 'river', 'port', 'oldtown', 'grid', 'canyon', 'outskirts', 'strip', 'grove', 'buried'];   // 2026-12-07 grove 林地 換掉 forest 林道的位置（同一格 → 其他種子不變）；forest 還做得出來（opt.layout）
export const LAYOUT_NAMES = { core: '市中心', river: '河岸', port: '港區', oldtown: '舊城', grid: '新市鎮', canyon: '峽谷', outskirts: '城郊', strip: '賭城大道', forest: '林道', grove: '林地', buried: '沙埋廢城' };
export const WILD = new Set(['canyon', 'forest', 'grove', 'strip']);   // 整張自己畫（wildgen.js wildMap）；outskirts、buried 是城市再加工（wildgen.js postCity）
export const CITY_LIKE = new Set(['core', 'river', 'port', 'oldtown', 'grid', 'outskirts', 'strip']);   // 出擊選單叫「市區・…」的
const LAYOUT_OPT = { oldtown: { maxBlock: 16, minBlock: 7, street: 3, jit: 8 }, grid: { maxBlock: 24, minBlock: 10 }, buried: { maxBlock: 24, minBlock: 10 } };
// 城市再加工的骨架：先照哪一種城市蓋
const BASE_OF = { outskirts: 'core', buried: 'grid' };
// 停用中的骨架：抽到就再抽一次（第一抽照舊 → 其他種子的地圖不變）；opt.layout 指定的還是做得出來（比較工具用）
//   2026-12-07 forest 林道停用（路線多但實際上都是隘口，戰車在裡面太強）→ 換成 grove 林地（很多小片樹林，docs/FOREST_GROVES_PROPOSAL.md）
export const LAYOUT_OFF = new Set([]);
export const layoutOf = seed => { const r = rng(seed * 7 + 3); let L; do L = LAYOUTS[Math.floor(r() * LAYOUTS.length)]; while (LAYOUT_OFF.has(L)); return L; };
const ZONES = ['downtown', 'midtown', 'residential', 'industrial'];
import { desertT, postCity, wildMap } from './wildgen.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function cityMap(seed = 1, opt = {}) {
  const want = opt.layout ?? layoutOf(seed), ver = opt.ver ?? MAPGEN.ver;
  if (WILD.has(want)) return wildMap(seed, want, { ...CITY, ...opt, ver });
  const layout = BASE_OF[want] ?? want;
  const C = { ...CITY, ...LAYOUT_OPT[want], ...LAYOUT_OPT[layout], ...opt, ver }, { W, H } = C, R = rng(seed);
  if (want === 'outskirts') C.zoneT = desertT(seed, C);   // 城郊：分區照離沙漠多遠
  // 第二版（評審後）：V2 開頭的那些；新的亂數用 R2（第一版的地圖完全不變）
  const V2 = ver >= 2, R2 = rng(seed * 101 + 23), coreV2 = V2 && want === 'core', gridV2 = V2 && want === 'grid';
  const V3 = ver >= 3, R3 = rng(seed * 131 + 23), city3 = V3 && (want === 'core' || want === 'river' || want === 'port');   // 第三版（第二輪評審後）：R3
  const gridV3 = V3 && want === 'grid', oldV3 = V3 && want === 'oldtown';
  // 第三版新市鎮（評審：每個種子的路網幾乎一樣、高度像市中心）：主要道路間隔 26～40、街區大小 8～12 / 20～30 隨機；中高層板樓（4～7 層、住宅 3～5 層）、高塔最多 2 棟
  if (gridV3) { C.minBlock = 8 + Math.floor(R3() * 5); C.maxBlock = 20 + Math.floor(R3() * 11); }
  if (V2 && want === 'oldtown') C.jit = 14;   // 舊城：主要道路抖動 8 → 14（每個種子的街道不一樣）
  const inZoneB = b => Math.abs(b[0] + b[2] / 2 - W / 2) < C.zoneW / 2 && Math.abs(b[1] + b[3] / 2 - H / 2) < C.zoneH / 2;
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1)), pick = a => a[Math.floor(R() * a.length)];
  const ground = Array.from({ length: H }, () => new Array(W).fill(GROUND.road));
  const zone = Array.from({ length: H }, () => new Array(W).fill(''));
  const buildings = [], blocks = [], props = [], roads = [], kinds = [];
  const setG = (x, y, w, h, g, z) => { for (let r = Math.max(0, y); r < Math.min(H, y + h); r++) for (let c = Math.max(0, x); c < Math.min(W, x + w); c++) { ground[r][c] = g; if (z != null) zone[r][c] = z; } };

  // 1. 主要道路：直的 [幹道, 大道, 幹道]、橫的 [高架大道, 幹道]（順序隨機），大致平均分再抖動
  const place = (L, types) => {
    const width = t => C[t], inner = L - 2 * C.edge, free = inner - types.reduce((a, t) => a + width(t), 0), gap = free / (types.length + 1);
    let p = C.edge; const out = [];
    const J = C.jit ?? 4;
    types.forEach((t, i) => { p += gap + (i ? 0 : 0); const at = Math.round(p + ri(-J, J)); out.push({ t, at, w: width(t) }); p = at + width(t); });
    return out;
  };
  // 主要道路的間距：舊城疏（巷子多）、新市鎮密（整齊的格子）
  const gapM = layout === 'oldtown' ? 64 : gridV3 ? 26 + Math.floor(R3() * 15) : layout === 'grid' ? 32 : 42;
  const nV = Math.max(3, Math.round((W - 2 * C.edge) / gapM)) | 1, nH = Math.max(2, Math.round((H - 2 * C.edge) / gapM)) | (layout === 'grid' ? 1 : 0);
  const midV = nV >> 1, midH = nH >> 1;
  const vTypes = Array.from({ length: nV }, (_, i) => layout === 'oldtown' ? 'avenue' : i === midV || (layout !== 'grid' && nV >= 7 && Math.abs(i - midV) === 2) ? 'blvd' : 'avenue');
  const hTypes = Array.from({ length: nH }, (_, i) => layout === 'oldtown' ? 'avenue' : i === midH ? (layout === 'grid' ? 'blvd' : 'hwy') : 'avenue');
  const vs = place(W, vTypes), hs = place(H, hTypes);
  for (const v of vs) roads.push({ x: v.at, y: 0, w: v.w, h: H, dir: 'v', type: v.t });
  for (const h of hs) roads.push({ x: 0, y: h.at, w: W, h: h.w, dir: 'h', type: h.t });
  const mainV = vs[midV], mainH = hs[midH];
  const cx = mainV.at + mainV.w / 2, cy = mainH.at + mainH.w / 2;   // 市中心 = 兩條大道的路口
  const cutsX = [C.edge, ...vs.flatMap(v => [v.at, v.at + v.w]), W - C.edge];
  const cutsY = [C.edge, ...hs.flatMap(h => [h.at, h.at + h.w]), H - C.edge];
  const big = [];
  for (let j = 0; j < cutsY.length; j += 2) for (let i = 0; i < cutsX.length; i += 2) big.push([cutsX[i], cutsY[j], cutsX[i + 1] - cutsX[i], cutsY[j + 1] - cutsY[j]]);

  // 2. 切小街區：長邊超過 maxBlock 就切一刀，留一條支路
  const split = b => {
    const [x, y, w, h] = b, long = Math.max(w, h);
    if (long < C.minBlock * 2 + C.street || (long <= C.maxBlock && R() < 0.45)) { blocks.push(b); return; }
    const k = Math.round(C.minBlock + R() * (long - C.street - C.minBlock * 2));
    if (w >= h) { roads.push({ x: x + k, y, w: C.street, h, dir: 'v', type: 'street' }); split([x, y, k, h]); split([x + k + C.street, y, w - k - C.street, h]); }
    else { roads.push({ x, y: y + k, w, h: C.street, dir: 'h', type: 'street' }); split([x, y, w, k]); split([x, y + k + C.street, w, h - k - C.street]); }
  };
  big.forEach(split);

  // 圓環：主路口一定有（舊城沒有：中間是廣場）；大道和幹道的路口 50% 再一個小的
  const rounds = layout === 'oldtown' ? [] : [{ x: cx, y: cy, R: 12, island: 4.5 }];
  const aveH = hs[midH + (R() < 0.5 && midH > 0 ? -1 : 1)] ?? hs[midH - 1];
  if (layout !== 'oldtown' && layout !== 'grid' && aveH && R() < 0.5) rounds.push({ x: cx, y: aveH.at + aveH.w / 2, R: 8, island: 2.5 });
  // 大地圖：其他大道和高架大道的路口，各 50% 一個中的
  for (const v of vs) if (v !== mainV && v.t === 'blvd' && R() < 0.5) rounds.push({ x: v.at + v.w / 2, y: cy, R: 10, island: 3.5 });
  // 水（河岸、港區）：先決定位置 → 分區要知道岸邊在哪（港邊是工業區）
  const water = waterPlan(layout, C, cx, cy, R, ri, seed);
  const nearRound = (c, r, pad) => rounds.some(o => Math.hypot(c + 0.5 - o.x, r + 0.5 - o.y) < o.R + pad);

  // 3. 分區
  const zoneOf = b => {
    if (water?.shoreDist && water.shoreDist(b[0] + b[2] / 2, b[1] + b[3] / 2) < 40) return R() < 0.8 ? 'industrial' : 'midtown';   // 港邊：倉庫
    if (C.zoneT) { const t = C.zoneT(b[0] + b[2] / 2, b[1] + b[3] / 2, cx, cy) + (R() - 0.5) * 0.08; return t < 0.12 ? (R() < 0.6 ? 'downtown' : 'midtown') : t < 0.3 ? (R() < 0.7 ? 'midtown' : 'downtown') : t < 0.5 ? (R() < 0.6 ? 'residential' : 'midtown') : R() < 0.35 ? 'industrial' : 'residential'; }   // 城郊：照離沙漠那邊多遠分區（wildgen.js）
    if (layout === 'oldtown') { const d0 = Math.hypot((b[0] + b[2] / 2 - cx) / (C.zoneW / 2), (b[1] + b[3] / 2 - cy) / (C.zoneH / 2)); return d0 < 0.8 ? 'midtown' : 'residential'; }   // 舊城：整片 2～5 層的老街屋
    const d = Math.hypot((b[0] + b[2] / 2 - cx) / (C.zoneW / 2), (b[1] + b[3] / 2 - cy) / (C.zoneH / 2)) + (R() - 0.5) * 0.15;
    if (d < (coreV2 ? 0.55 : 0.48)) return 'downtown';   // 第二版市中心：高樓區大一點
    if (d < 0.78) return 'midtown';
    return R() < 0.4 ? 'industrial' : 'residential';
  };
  const LOT = { downtown: gridV2 ? [8, 12] : [5, 9], midtown: [3, 6], residential: [2, 4], industrial: [6, 11] };   // 第二版新市鎮：市中心的地大（一棟高塔）
  const FLOORS = { downtown: [5, 10], midtown: gridV3 ? [4, 7] : [2, 5], residential: gridV3 ? [3, 5] : [1, 2], industrial: [1, 2] };
  let towers = 0;
  const addB = (b, kind) => { buildings.push(b); kinds.push(kind); return b; };
  // 拆掉碰到 hit(c, r) 的建築和路邊的東西（斜的大道、河、海）
  const clearOn = hit => {
    for (let i = buildings.length - 1; i >= 0; i--) {
      const [x, y, w, h] = buildings[i];
      let on = false;
      for (let r = y; r < y + h && !on; r++) for (let c = x; c < x + w; c++) if (hit(c, r)) { on = true; break; }
      if (on) { buildings.splice(i, 1); kinds.splice(i, 1); }
    }
    for (let i = props.length - 1; i >= 0; i--) if (hit(props[i].c, props[i].r)) props.splice(i, 1);
  };
  let parks = 0, plazas = 0, zParks = 0;
  // 第二版舊城：小廣場只挑作戰區域裡面的（3～4 塊，彼此隔 40 格以上；第一版照地圖順序抽，多半在區域外面）
  const oldPl = new Set();
  if (V2 && layout === 'oldtown') for (const b of blocks.filter(inZoneB).sort(() => R2() - 0.5)) if (oldPl.size < 3 + (R2() < 0.5 ? 1 : 0) && b[2] * b[3] >= 60 && [...oldPl].every(o => Math.hypot(o[0] - b[0], o[1] - b[1]) > 40) && Math.hypot(b[0] + b[2] / 2 - cx, b[1] + b[3] / 2 - cy) > 30) oldPl.add(b);
  // 舊城：最靠近中心的那塊是廣場（放紀念碑）、另外幾塊小廣場
  const midBlock = layout === 'oldtown' ? blocks.reduce((a, b) => Math.hypot(b[0] + b[2] / 2 - cx, b[1] + b[3] / 2 - cy) < Math.hypot(a[0] + a[2] / 2 - cx, a[1] + a[3] / 2 - cy) ? b : a) : null;
  for (const b of blocks) {
    const z = zoneOf(b), [x, y, w, h] = b;
    b.zone = z;
    setG(x, y, w, h, GROUND.walk, z);
    const area = w * h;
    if (b === midBlock || (V2 && layout === 'oldtown' ? oldPl.has(b) : layout === 'oldtown' && plazas < 5 && area >= 60 && R() < 0.08)) { plazas++; b.kind = 'plaza'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.plaza); continue; }
    if (z === 'downtown' && (coreV2 || city3 ? plazas < 3 && area >= 80 && R() < 0.4 : !plazas && area >= 100 && R() < 0.5)) { plazas++; b.kind = 'plaza'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.plaza); continue; }   // 第二版市中心：最多 3 座廣場
    if ((z === 'residential' || z === 'midtown') && parks < 3 * W * H / (144 * 108) && (!gridV2 || !inZoneB(b) || zParks < 6) && R() < 0.14) {   // 第二版新市鎮：區域裡最多 6 座公園
      parks++; if (inZoneB(b)) zParks++; b.kind = 'park'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.park);
      for (let i = 0; i < area / 9; i++) props.push({ type: 'tree', c: ri(x + 2, x + w - 3), r: ri(y + 2, y + h - 3) });
      continue;
    }
    const ix = x + 1, iy = y + 1, iw = w - 2, ih = h - 2, parts = [];
    if (iw >= 16 && ih >= 16) {
      const ax = ix + Math.round(iw / 2 - 1.5 + ri(-2, 2)), ay = iy + Math.round(ih / 2 - 1.5 + ri(-2, 2));
      setG(ax, iy, 3, ih, GROUND.yard); setG(ix, ay, iw, 3, GROUND.yard);
      parts.push([ix, iy, ax - ix, ay - iy], [ax + 3, iy, ix + iw - ax - 3, ay - iy], [ix, ay + 3, ax - ix, iy + ih - ay - 3], [ax + 3, ay + 3, ix + iw - ax - 3, iy + ih - ay - 3]);
    } else if (Math.max(iw, ih) >= 16) {
      if (iw >= ih) { const ax = ix + Math.round(iw / 2 - 1.5 + ri(-2, 2)); setG(ax, iy, 3, ih, GROUND.yard); parts.push([ix, iy, ax - ix, ih], [ax + 3, iy, ix + iw - ax - 3, ih]); }
      else { const ay = iy + Math.round(ih / 2 - 1.5 + ri(-2, 2)); setG(ix, ay, iw, 3, GROUND.yard); parts.push([ix, iy, iw, ay - iy], [ix, ay + 3, iw, iy + ih - ay - 3]); }
    } else parts.push([ix, iy, iw, ih]);
    const [lo, hi] = LOT[z];
    for (const p of parts) lots(p, lo, hi).forEach(L => fillLot(L, z));
  }
  function lots([x, y, w, h], lo, hi) {
    if (w < 2 || h < 2) return [];
    if (Math.min(w, h) > hi * 2) {
      if (w >= h) { const k = Math.round(h / 2); return [...lots([x, y, w, k], lo, hi), ...lots([x, y + k, w, h - k], lo, hi)]; }
      const k = Math.round(w / 2); return [...lots([x, y, k, h], lo, hi), ...lots([x + k, y, w - k, h], lo, hi)];
    }
    const out = [], along = w >= h, L = along ? w : h;
    let p = 0;
    while (p < L) {
      let s = Math.min(L - p, ri(lo, hi));
      if (L - p - s > 0 && L - p - s < lo) s = L - p;
      out.push(along ? [x + p, y, s, h] : [x, y + p, w, s]);
      p += s;
    }
    return out;
  }
  function fillLot([x, y, w, h], z) {
    // 圓環旁邊的地：讓出來（圓環的路比街區的角大）
    for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (nearRound(c, r, 1.5)) return;
    const u = R();
    if (w >= 3 && h >= 3 && u < (z === 'downtown' ? 0.1 : z === 'industrial' ? 0.22 : 0.14)) {
      const parking = z !== 'residential' && R() < 0.6;
      setG(x, y, w, h, parking ? GROUND.lot : GROUND.vacant);
      if (parking) for (let i = 0; i < (w * h) / 6; i++) props.push({ type: 'car', c: ri(x, x + w - 1), r: ri(y, y + h - 1) });
      return;
    }
    let bx = x, by = y, bw = w, bh = h;
    if (z === 'residential' && w >= 3 && h >= 3) { setG(x, y, w, h, GROUND.yard); bx++; by++; bw -= 2; bh -= 2; if (bw < 2 || bh < 2) { bx--; by--; bw += 2; bh += 2; } }
    const [f0, f1] = FLOORS[z];
    let floors = ri(f0, f1);
    if (z === 'downtown' && Math.min(bw, bh) < 3) floors = Math.min(floors, 5);
    if (z === 'downtown' && Math.min(bw, bh) >= 5 && R() < (coreV2 || gridV2 ? 0.5 : 0.35) && !(gridV3 && towers >= 2 && inZoneB([bx, by, bw, bh]))) { floors = ri(10, gridV2 ? 16 : 14); if (inZoneB([bx, by, bw, bh])) towers++; }
    addB([bx, by, bw, bh, floors, z === 'industrial' ? 0 : z === 'downtown' ? pick([1, 1, 2]) : pick([0, 1, 2])], z);
  }

  // 大道的分隔島（種樹）；高架大道中間那 3 格（舊城沒有大道 → 沒有分隔島）
  const mV = mainV.at + 4, mH = mainH.at + 4;
  if (mainV.t === 'blvd') {
    setG(mV, 0, 2, H, GROUND.median);
    for (let r = C.edge; r < H - C.edge; r += 3) if (!nearRound(mV, r, 0)) props.push({ type: 'tree', c: mV + (r % 2), r });
  }
  if (mainH.t === 'hwy' || mainH.t === 'blvd') {
    const mw = mainH.t === 'hwy' ? 3 : 2;
    setG(0, mH, W, mw, GROUND.median);
    if (!C.deck) for (let c = C.edge; c < W - C.edge; c += 3) if (!nearRound(c, mH + 1, 0)) props.push({ type: 'tree', c: c + (c % 2), r: mH + (mw > 2 ? 1 : c % 2) });   // 沒有高架（CITY.deck）：中間當分隔島種樹
  }
  // 圓環：外半徑以內都是路，島是草地，正中間一座紀念碑（2 × 2，3 層）
  for (const o of rounds) for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const d = Math.hypot(c + 0.5 - o.x, r + 0.5 - o.y);
    if (d < o.island) setG(c, r, 1, 1, GROUND.island); else if (d < o.R) setG(c, r, 1, 1, GROUND.road);
  }
  // 第二版舊城：中央廣場放大到約 24 × 20（把中心附近的街區併起來）→ 一定有的據點、巷戰裡唯一一塊開闊地
  //   第三版（評審：每個種子都是同一個方塊、廣場上沒有掩護、街道全是直角、沒有地標）：廣場 18～30 × 14～22、離中心 ±15、
  //   中間 2 × 2 紀念碑 + 3 × 3 噴水池、2～3 間售票亭；從廣場放射出去 2～3 條斜的小巷；每個廣場旁邊一座 7～9 層的鐘樓
  if (oldV3) {
    const hx = 9 + Math.floor(R3() * 7), hy = 7 + Math.floor(R3() * 5), px = cx + (R3() - 0.5) * 30, py = cy + (R3() - 0.5) * 30;
    const inP = (c, r) => Math.abs(c + 0.5 - px) < hx && Math.abs(r + 0.5 - py) < hy;
    clearOn(inP);
    for (let r = Math.floor(py - hy); r < py + hy; r++) for (let c = Math.floor(px - hx); c < px + hx; c++) if (inP(c, r)) ground[r][c] = GROUND.plaza;
    addB([Math.round(px) - 1, Math.round(py) - 1, 2, 2, 3, 2], 'monument');
    const fx = Math.round(px + (R3() < 0.5 ? -1 : 1) * (hx * 0.5)) - 1, fy = Math.round(py + (R3() - 0.5) * hy * 0.6) - 1;
    addB([fx, fy, 3, 3, 1, 1], 'kiosk');
    for (let k = 0, t = 0; k < 2 + Math.floor(R3() * 2) && t < 40; t++) {
      const kx = Math.round(px - hx + 2 + R3() * (2 * hx - 6)), ky = Math.round(py - hy + 2 + R3() * (2 * hy - 5));
      if (buildings.some(q => kx < q[0] + q[2] + 2 && kx + 3 > q[0] - 2 && ky < q[1] + q[3] + 2 && ky + 2 > q[1] - 2)) continue;
      addB([kx, ky, 3, 2, 1, 1], 'kiosk'); k++;
    }
    // 放射狀的小巷（3 格寬，30～40 格長，拆掉經過的房子）
    for (let k = 0, n = 2 + Math.floor(R3() * 2), a0 = R3() * Math.PI * 2; k < n; k++) {
      const a = a0 + k * Math.PI * 2 / n + (R3() - 0.5) * 0.6, L = 30 + R3() * 10, sx = px + Math.cos(a) * Math.min(hx, hy), sy = py + Math.sin(a) * Math.min(hx, hy);
      const on = (c, r) => { const t = (c + 0.5 - sx) * Math.cos(a) + (r + 0.5 - sy) * Math.sin(a), q = Math.abs(-(c + 0.5 - sx) * Math.sin(a) + (r + 0.5 - sy) * Math.cos(a)); return t >= 0 && t <= L && q < 1.6; };
      clearOn(on);
      for (let r = Math.floor(sy - L - 2); r < sy + L + 2; r++) for (let c = Math.floor(sx - L - 2); c < sx + L + 2; c++) if (on(c, r) && ground[r]?.[c] !== GROUND.road && ground[r]?.[c] !== GROUND.plaza) ground[r][c] = GROUND.walk;
    }
    // 鐘樓：每個廣場旁邊（中央廣場的一角、小廣場的一角）
    const tower = (x, y) => { if (!buildings.some(q => x < q[0] + q[2] + 1 && x + 3 > q[0] - 1 && y < q[1] + q[3] + 1 && y + 3 > q[1] - 1)) addB(Object.assign([x, y, 3, 3, 7 + Math.floor(R3() * 3), 3], { style: 3 }), 'chapel'); };
    tower(Math.round(px + (R3() < 0.5 ? -hx + 1 : hx - 4)), Math.round(py + (R3() < 0.5 ? -hy + 1 : hy - 4)));
    for (const b of oldPl) tower(b[0] + 1, b[1] + 1);
  } else if (V2 && layout === 'oldtown') {
    const hx = 12, hy = 10;
    clearOn((c, r) => Math.abs(c + 0.5 - cx) < hx && Math.abs(r + 0.5 - cy) < hy);
    for (let r = Math.floor(cy - hy); r < cy + hy; r++) for (let c = Math.floor(cx - hx); c < cx + hx; c++) ground[r][c] = GROUND.plaza;
    addB([Math.round(cx) - 1, Math.round(cy) - 1, 2, 2, 3, 2], 'monument');
  } else if (rounds.length) addB([Math.round(rounds[0].x) - 1, Math.round(rounds[0].y) - 1, 2, 2, 3, 2], 'monument');
  else if (midBlock) addB([Math.round(midBlock[0] + midBlock[2] / 2) - 1, Math.round(midBlock[1] + midBlock[3] / 2) - 1, 2, 2, 3, 2], 'monument');   // 舊城：廣場中間

  // 高架道路：高架大道中間 3 格，沿路蓋一段一段（每段 6～9 格）；跟直的路交叉、圓環附近不蓋（路從底下穿過）
  const crossV = c => roads.some(o => o.dir === 'v' && c >= o.x - 1 && c < o.x + o.w + 1);
  // 2026-12-06 先拿掉（CITY.deck = false）：一段一段在每個路口、圓環斷開，沒有一段接得起來；平衡想清楚再放回來
  let hwyN = 0, c = C.deck ? C.edge : W;
  while (c < W - C.edge) {
    if (crossV(c) || nearRound(c, mH + 1, 2)) { c++; continue; }
    let len = ri(6, 9), e = c;
    while (e < c + len && e < W - C.edge && !crossV(e) && !nearRound(e, mH + 1, 2)) e++;
    if (e - c >= 2) { addB([c, mH, e - c, 3, 2, 3], 'highway'); hwyN++; }
    c = e;
  }

  // 新市鎮：一條斜穿的大道（從作戰區域的一角經過市中心到對角），蓋在上面的建築拆掉
  //   第二版：沙埋廢城沒有斜大道；新市鎮的斜大道偏離中心 ±30 格、角度是區域對角線或 25～35°，切剩的三角形街區變成小廣場（加售票亭）
  if (layout === 'grid' && !(V2 && want === 'buried')) {
    const sg = R() < 0.5 ? 1 : -1, ang = gridV2 && R2() < 0.5 ? (25 + R2() * 10) * Math.PI / 180 : 0;
    const ux = ang ? Math.cos(ang) : C.zoneW, uy = ang ? Math.sin(ang) * sg : C.zoneH * sg, ul = Math.hypot(ux, uy), nx = -uy / ul, ny = ux / ul, off = gridV2 ? (R2() - 0.5) * 60 : 0;
    const dist = (c, r) => Math.abs((c + 0.5 - cx) * nx + (r + 0.5 - cy) * ny - off);
    for (let r = C.edge; r < H - C.edge; r++) for (let c = C.edge; c < W - C.edge; c++) {
      const d = dist(c, r);
      if (d < 4) setG(c, r, 1, 1, GROUND.road);
      else if (d < 5.2 && ground[r][c] !== GROUND.road) setG(c, r, 1, 1, GROUND.walk);
    }
    clearOn((c, r) => dist(c, r) < 5.2);
    if (gridV2) {
      let n = 0;
      for (const b of blocks.filter(inZoneB)) {
        if (n >= 4) break;
        const [x, y, w, h] = b, left = [];
        let cut = 0;
        for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) { if (dist(c, r) < 5.2) cut++; else left.push([c, r]); }
        if (!cut || left.length < 30 || left.length > w * h * 0.7 || b.kind === 'park') continue;
        const inB = (c, r) => c >= x && c < x + w && r >= y && r < y + h && dist(c, r) >= 5.2;
        clearOn(inB);
        for (const [c, r] of left) ground[r][c] = GROUND.plaza;
        n++; plazas++;
        for (let k = 0, t = 0; k < 2 && t < 30; t++) {
          const [c, r] = left[Math.floor(R2() * left.length)];
          if ([0, 1, 2].every(i => [0, 1].every(j => inB(c + i, r + j) && dist(c + i, r + j) > 6.5)) && !buildings.some(q => c < q[0] + q[2] + 1 && c + 3 > q[0] - 1 && r < q[1] + q[3] + 1 && r + 2 > q[1] - 1)) { addB([c, r, 3, 2, 1, 1], 'kiosk'); k++; }
        }
      }
    }
  }
  // 第三版新市鎮：一條幹道中間變成帶狀公園（1 格的分隔島 + 每 14 格一座 1 × 3 的亭子）
  if (gridV3) {
    const av = vs.filter(v => v.t === 'avenue' && Math.abs(v.at - cx) > 20 && Math.abs(v.at - cx) < C.zoneW / 2 - 15);
    const v = av[Math.floor(R3() * av.length)];
    if (v) {
      const mc = v.at + 2, crossH = r => hs.some(h => r > h.at - 2 && r < h.at + h.w + 2);
      for (let r = C.edge; r < H - C.edge; r++) if (ground[r][mc] === GROUND.road && !crossH(r)) ground[r][mc] = GROUND.median;
      for (let r = C.edge + 5; r < H - C.edge - 5; r += 14) if ([0, 1, 2].every(k => ground[r + k]?.[mc] === GROUND.median)) addB([mc, r, 1, 3, 1, 1], 'kiosk');
      for (let r = C.edge; r < H - C.edge; r += 4) if (ground[r][mc] === GROUND.median && !buildings.some(q => mc >= q[0] && mc < q[0] + q[2] && r >= q[1] && r < q[1] + q[3])) props.push({ type: 'tree', c: mc, r });
    }
  }
  // 第二版市中心 / 河岸 / 港區：大道、高架大道的分隔島每 14 格一座公車亭 / 售票亭（1 層，打得掉）→ 最常走的大路中間有掩護
  if (V2 && (want === 'core' || want === 'river' || want === 'port')) {
    const crossH = (r0, r1) => roads.some(o => o.dir === 'h' && o.type !== 'street' && r1 > o.y - 1 && r0 < o.y + o.h + 1);
    const crossV2 = (c0, c1) => roads.some(o => o.dir === 'v' && o.type !== 'street' && c1 > o.x - 1 && c0 < o.x + o.w + 1);
    const ks = [];
    if (mainV.t === 'blvd') for (let r = C.edge + 4; r < H - C.edge - 4; r += 14) if (!nearRound(mV + 1, r + 1.5, 3) && !crossH(r, r + 3)) ks.push(addB([mV, r, 2, 3, 1, 1], 'kiosk'));
    if (mainH.t === 'hwy' || mainH.t === 'blvd') { const mw = mainH.t === 'hwy' ? 3 : 2; for (let c = C.edge + 4; c < W - C.edge - 4; c += 14) if (!nearRound(c + 1.5, mH + 1, 3) && !crossV2(c, c + 3)) ks.push(addB([c, mH, 3, mw, 1, 1], 'kiosk')); }
    const kc = new Set(); for (const q of ks) for (let r = q[1]; r < q[1] + q[3]; r++) for (let c = q[0]; c < q[0] + q[2]; c++) kc.add(r * W + c);
    for (let i = props.length - 1; i >= 0; i--) if (kc.has(props[i].r * W + props[i].c)) props.splice(i, 1);
  }
  // 河、海：水面那幾格是 water；岸邊一圈步道；碼頭和貨櫃（港區）
  if (water) water.apply({ ground, setG, clearOn, addB, props, roads, ri, R, W, H, C });

  // 第三版（市中心 / 河岸 / 港區；評審：主要道路都直直穿過整個區域，從路上看得到 126～136 格，分隔島的亭子擋不到兩邊車道）：
  //   幹道（不是大道、高架大道）在兩條主要道路之間的那一段，一半往旁邊錯開 8～14 格（路口變成錯開的 T 字路口），原本那段蓋房子；
  //   大道、高架大道兩邊車道靠路邊那側，每 20～24 格輪流一道 2 層的路障（2 × 4）
  if (city3) {
    const newRoad = new Set(), FREE = new Set([GROUND.walk, GROUND.yard, GROUND.lot, GROUND.vacant, GROUND.park, GROUND.road]);
    const zx0 = cx - C.zoneW / 2 + 2, zx1 = cx + C.zoneW / 2 - 2, zy0 = cy - C.zoneH / 2 + 2, zy1 = cy + C.zoneH / 2 - 2;
    const shiftSeg = (vert, o, a0, a1) => {
      const dx = (R3() < 0.5 ? -1 : 1) * (8 + Math.floor(R3() * 7)), nat = o.at + dx;
      const cellOf = (b, a) => vert ? [b, a] : [a, b];
      for (const q of (vert ? vs : hs)) if (q !== o && nat < q.at + q.w + 3 && nat + o.w > q.at - 3) return;
      for (let a = a0; a < a1; a++) for (let b = nat - 1; b < nat + o.w + 1; b++) {
        const [c, r] = cellOf(b, a), g = ground[r]?.[c];
        if (g == null || !FREE.has(g) || nearRound(c, r, 4) || newRoad.has(r * W + c) || (water?.shoreDist && water.shoreDist(c, r) < 14)) return;
      }
      for (let a = a0; a < a1; a++) for (let b = o.at; b < o.at + o.w; b++) { const [c, r] = cellOf(b, a); if (newRoad.has(r * W + c) || ground[r][c] !== GROUND.road) return; }
      clearOn((c, r) => { const a = vert ? r : c, b = vert ? c : r; return a >= a0 && a < a1 && b >= nat - 1 && b < nat + o.w + 1; });
      const old = new Set();
      for (let a = a0; a < a1; a++) {
        for (let b = nat; b < nat + o.w; b++) { const [c, r] = cellOf(b, a); ground[r][c] = GROUND.road; newRoad.add(r * W + c); }
        for (const b of [nat - 1, nat + o.w]) { const [c, r] = cellOf(b, a); if (ground[r][c] !== GROUND.road) ground[r][c] = GROUND.walk; }
        for (let b = o.at; b < o.at + o.w; b++) { const [c, r] = cellOf(b, a); ground[r][c] = GROUND.walk; old.add(r * W + c); }
      }
      for (let a = a0 + 1; a < a1 - 1;) {
        const len = Math.min(a1 - 1 - a, 5 + Math.floor(R3() * 6));
        if (len < 2) break;
        const [zc, zr] = cellOf(o.at - 2, a), z = ZONES.includes(zone[zr]?.[zc]) ? zone[zr][zc] : 'midtown', [f0, f1] = FLOORS[z];
        addB(vert ? [o.at, a, o.w, len, f0 + Math.floor(R3() * (f1 - f0 + 1)), 0] : [a, o.at, len, o.w, f0 + Math.floor(R3() * (f1 - f0 + 1)), 0], z);
        a += len + (R3() < 0.3 ? 2 : 0);
      }
      for (let i = props.length - 1; i >= 0; i--) if (old.has(props[i].r * W + props[i].c)) props.splice(i, 1);
      roads.push(vert ? { x: nat, y: a0, w: o.w, h: a1 - a0, dir: 'v', type: 'street' } : { x: a0, y: nat, w: a1 - a0, h: o.w, dir: 'h', type: 'street' });
    };
    for (const v of vs) if (v.t === 'avenue' && v.at > zx0 && v.at < zx1) for (let i = 0; i + 1 < hs.length; i++) { const a0 = hs[i].at + hs[i].w, a1 = hs[i + 1].at; if (a0 > zy0 && a1 < zy1 && R3() < 0.75) shiftSeg(true, v, a0, a1); }
    for (const h of hs) if (h.t === 'avenue' && h.at > zy0 && h.at < zy1) for (let i = 0; i + 1 < vs.length; i++) { const a0 = vs[i].at + vs[i].w, a1 = vs[i + 1].at; if (a0 > zx0 && a1 < zx1 && R3() < 0.75) shiftSeg(false, h, a0, a1); }
    // 大道 / 高架大道的路障
    const bar = new Set();
    const isMajorCross = (vert, a) => (vert ? hs : vs).some(q => a > q.at - 3 && a < q.at + q.w + 3);
    for (const [vert, list] of [[true, vs], [false, hs]]) for (const o of list) {
      if (o.t !== 'blvd' && o.t !== 'hwy') continue;
      let lane = R3() < 0.5 ? 0 : 1;
      for (let a = C.edge + 6 + Math.floor(R3() * 10); a < (vert ? H : W) - C.edge - 6; a += 20 + Math.floor(R3() * 5)) {
        const b0 = lane ? o.at + o.w - 2 : o.at, cells = [];
        for (let k = 0; k < 4; k++) for (let j = 0; j < 2; j++) cells.push(vert ? [b0 + j, a + k] : [a + k, b0 + j]);
        if (isMajorCross(vert, a) || isMajorCross(vert, a + 3) || cells.some(([c, r]) => ground[r]?.[c] !== GROUND.road || nearRound(c, r, 5) || newRoad.has(r * W + c))) continue;
        addB(vert ? [b0, a, 2, 4, 2, 0] : [a, b0, 4, 2, 2, 0], 'barrier');
        for (const [c, r] of cells) bar.add(r * W + c);
        lane ^= 1;
      }
    }
    for (let i = props.length - 1; i >= 0; i--) if (bar.has(props[i].r * W + props[i].c)) props.splice(i, 1);
  }
  // 路上的廢車（照車道擺，預覽用）
  for (let i = 0; i < 90 * W * H / (144 * 108); i++) { const cc = ri(C.edge, W - C.edge - 1), r = ri(C.edge, H - C.edge - 1); if (ground[r][cc] === GROUND.road && !nearRound(cc, r, 0)) props.push({ type: 'car', c: cc, r }); }

  const post = want !== layout ? postCity(want, { seed, W, H, C, ground, zone, setG, buildings, kinds, blocks, props, roads, rounds, cx, cy, clearOn, R, ri, pick }) : null;
  return finishMap({ seed, layout: want, W, H, C, ground, zone, buildings, kinds, blocks, props, roads, rounds, cx, cy, clearOn, parks, plazas, hwyN, extra: { ...(water?.extra ?? {}), ...(post ?? {}) } });
}

// ---------- 收尾（2026-12-07 抽出來：市區和野外的骨架共用）：輸出成遊戲的格子、作戰區域、修補走不到的地方、統計 ----------
// 不能走的地面：懸崖 / 密林（BLOCK_G）→ '#'（打不壞、擋子彈和視線）；水 → 'v'
export function finishMap({ seed, layout, W, H, C, ground, zone, buildings, kinds, blocks, props, roads, rounds, cx, cy, clearOn, parks = 0, plazas = 0, hwyN = 0, extra = {} }) {
  // 輸出成遊戲的格子
  const grid = Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => (r === 0 || c === 0 || r === H - 1 || c === W - 1) ? '#' : ground[r][c] === GROUND.water ? 'v' : BLOCK_G.has(ground[r][c]) ? '#' : [GROUND.park, GROUND.median, GROUND.island].includes(ground[r][c]) ? 'd' : ground[r][c] === GROUND.vacant ? 'r' : '.'));

  // 作戰區域：以市中心為中心的 zoneW × zoneH（不超出地圖）
  //   四個邊對齊到最近的一條路的中線（±14 格內）→ 空氣牆沿著馬路走，不會切過建築、圍出小死角；大小還是差不多
  const snap = (want, dir) => {
    let best = want, bd = 15;
    for (const o of roads) { const m = dir === 'v' ? o.x + o.w / 2 : o.y + o.h / 2; if (rounds.some(q => Math.abs(m - (dir === 'v' ? q.x : q.y)) < q.R + 2)) continue;   // 不要從圓環中間切過去
      if (o.dir === dir && Math.abs(m - want) < bd) { bd = Math.abs(m - want); best = Math.round(m); } }
    // 還是會切過圓環（附近沒有合適的路）→ 往外推，整個圓環包進作戰區域
    for (const q of rounds) {
      const at = dir === 'v' ? q.x : q.y, other = dir === 'v' ? q.y - cy : q.x - cx, half = dir === 'v' ? C.zoneH / 2 : C.zoneW / 2;
      if (Math.abs(other) < half && Math.abs(best - at) < q.R + 2) best = Math.round(at + (best < (dir === 'v' ? cx : cy) ? -(q.R + 2) : q.R + 2));
    }
    return best;
  };
  const x0 = Math.max(C.edge, snap(cx - C.zoneW / 2, 'v')), x1 = Math.min(W - C.edge, snap(cx + C.zoneW / 2, 'v'));
  const y0 = Math.max(C.edge, snap(cy - C.zoneH / 2, 'h')), y1 = Math.min(H - C.edge, snap(cy + C.zoneH / 2, 'h'));
  const combat = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const inZ = (c, r) => c >= combat.x && r >= combat.y && c < combat.x + combat.w && r < combat.y + combat.h;
  // 4.5 修補（2026-12-07，河 / 海 / 窄巷之後）：走不到的空地（被建築和水圍住的一小塊）→ 拆掉旁邊 2 格內的建築打通，最多修 4 輪
  for (let pass = 0; pass < 4; pass++) {
    const bl = new Uint8Array(W * H);
    for (const [x, y, w, h] of buildings) for (let r = y; r < y + h; r++) for (let c2 = x; c2 < x + w; c2++) bl[r * W + c2] = 1;
    for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (grid[r][c2] === '#' || grid[r][c2] === 'v') bl[r * W + c2] = 1;
    const okc = (c2, r) => { if (!inZ(c2 - 1, r - 1) || !inZ(c2 + 1, r + 1)) return false; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (bl[(r + y) * W + c2 + x]) return false; return true; };
    let s0 = -1, bd0 = 1e9;
    for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (okc(c2, r)) { const d = Math.hypot(c2 - cx, r - cy - 8); if (d < bd0) { bd0 = d; s0 = r * W + c2; } }
    if (s0 < 0) break;
    const sn = new Uint8Array(W * H), q = [s0]; sn[s0] = 1;
    while (q.length) { const i = q.pop(), c2 = i % W, r = (i - c2) / W; for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (r + y) * W + c2 + x; if (!sn[j] && okc(c2 + x, r + y)) { sn[j] = 1; q.push(j); } } }
    const lost = [];
    for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (!sn[r * W + c2] && okc(c2, r)) lost.push([c2, r]);
    if (!lost.length) break;
    clearOn((c2, r) => lost.some(([a, b]) => Math.abs(a - c2) <= 3 && Math.abs(b - r) <= 3));
  }
  // 5. 走得到嗎（只看作戰區域；空氣牆外面當作擋住）：3 × 3 都空的格子從市中心附近開始走；機體碰不到的空地算死角
  const blocked = new Uint8Array(W * H);
  for (const [x, y, w, h] of buildings) for (let r = y; r < y + h; r++) for (let c2 = x; c2 < x + w; c2++) blocked[r * W + c2] = 1;
  for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (grid[r][c2] === '#' || grid[r][c2] === 'v') blocked[r * W + c2] = 1;   // 水面也走不過去
  const ok = (c2, r) => { if (!inZ(c2 - 1, r - 1) || !inZ(c2 + 1, r + 1)) return false; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (blocked[(r + y) * W + c2 + x]) return false; return true; };
  const seen = new Uint8Array(W * H);
  let start = -1, best = 1e9;
  for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (ok(c2, r)) { const d = Math.hypot(c2 - cx, r - cy - 8); if (d < best) { best = d; start = r * W + c2; } }
  let reach = 0, open = 0, okCells = 0;
  for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (ok(c2, r)) okCells++;
  if (start >= 0) {
    const q = [start]; seen[start] = 1;
    while (q.length) { const i = q.pop(), c2 = i % W, r = (i - c2) / W; reach++; for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (r + y) * W + c2 + x; if (!seen[j] && ok(c2 + x, r + y)) { seen[j] = 1; q.push(j); } } }
  }
  const touch = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (seen[i]) { const c2 = i % W, r = (i - c2) / W; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) touch[(r + y) * W + c2 + x] = 1; }
  let dead = 0;
  const deadCells = [];
  for (let r = 1; r < H - 1; r++) for (let c2 = 1; c2 < W - 1; c2++) if (inZ(c2, r) && !blocked[r * W + c2]) { open++; if (!touch[r * W + c2]) { dead++; deadCells.push(r * W + c2); } }
  let roadCells = 0;
  for (let r = combat.y; r < combat.y + combat.h; r++) for (let c2 = combat.x; c2 < combat.x + combat.w; c2++) if (ground[r][c2] === GROUND.road || ground[r][c2] === GROUND.median) roadCells++;
  const inZb = b => inZ(b[0] + (b[2] >> 1), b[1] + (b[3] >> 1));
  let zoneBuilt = 0;
  for (const [x, y, w, h] of buildings) for (let r = y; r < y + h; r++) for (let c2 = x; c2 < x + w; c2++) if (inZ(c2, r)) zoneBuilt++;
  const zoneCount = Object.fromEntries(ZONES.map(z => [z, kinds.filter((k, i) => k === z && inZb(buildings[i])).length]));
  const stats = {
    seed, size: `${W} × ${H}`, combat: `${combat.w} × ${combat.h}`, buildingsAll: kinds.filter(k => ZONES.includes(k)).length,
    buildings: kinds.filter((k, i) => ZONES.includes(k) && inZb(buildings[i])).length, highwayAll: hwyN, blocks: blocks.length, parks, plazas, roundabouts: rounds.length,
    builtPct: +(100 * zoneBuilt / (combat.w * combat.h)).toFixed(1),
    roadPct: +(100 * roadCells / (combat.w * combat.h)).toFixed(1),
    tallest: Math.max(...buildings.filter(inZb).map(b => b[4])), zones: zoneCount,
    reachCells: reach, connected: reach === okCells, strandedPct: +(100 * (okCells - reach) / Math.max(1, okCells)).toFixed(1), deadPct: +(100 * dead / Math.max(1, open)).toFixed(1),
  };
  stats.layout = layout;
  return { ...extra, id: `city#${seed}`, layout, W, H, combat, grid, ground, zone, buildings, kinds, blocks, props, roads, roundabouts: rounds, deadCells, center: [cx, cy], stats };
}

// ---------- 水（2026-12-07）----------
// river：一條河從地圖一邊蜿蜒到另一邊（大致跟長邊平行，離市中心約作戰區域高度的 22%）；寬 12～15 格
//   橋：作戰區域裡最多 3 條直的主要道路留著過河（主大道一定有），其他路在河邊斷掉
// port：作戰區域的一邊（照種子）約 28% 深是海，一直到地圖邊；岸邊 8 格是碼頭（水泥地 + 貨櫃），每 24～30 格一座突堤（寬 9 格，伸進海裡）
function waterPlan(layout, C, cx, cy, R, ri, seed) {
  if (layout === 'river') {
    // 第二版（評審：三座橋擠在中間、河偏一邊把區域切成 7:3、河岸一整條空地）：河靠中間一點（0.22 → 0.14）、彎大一點；
    //   橋：主大道 + 離區域兩邊 20% 最近的主要道路（彼此至少隔區域寬的 30%）；岸邊每 6 格一道 3 格的矮牆；出發點跟市中心同一岸
    // 第三版（評審：每個種子的橋都在同樣的位置、永遠是橫的河）：一半的種子河是直的（橋是橫的主要道路）、橋的位置 ±0.22～0.38 隨機
    //   座標：a 沿著河的方向（橫的河 = c）、b 橫過河的方向（橫的河 = r）
    const V2 = C.ver >= 2, V3 = C.ver >= 3, R3 = rng(seed * 131 + 31), vert = V3 && R3() < 0.5;
    const sg = R() < 0.5 ? -1 : 1, A = V2 ? 10 + R() * 8 : 5 + R() * 5, L = V2 ? 70 + R() * 40 : 100 + R() * 50, ph = R() * 7, hw = 6 + R() * 1.5;
    const bc = vert ? cx : cy, half = vert ? C.zoneW : C.zoneH, ac = vert ? cy : cx, span = vert ? C.zoneH : C.zoneW;
    const y0 = bc + sg * (V2 ? Math.max(half * 0.14, A + hw + 14) : half * 0.22);   // 第二版：河彎最靠近中間的地方也離主路 / 圓環 14 格
    const yc = a => y0 + A * Math.sin(a / L * Math.PI * 2 + ph);
    const A_ = (c, r) => vert ? r : c, B_ = (c, r) => vert ? c : r;
    return {
      extra: V2 ? { startOK: (c, r) => Math.sign(B_(c, r) + 0.5 - yc(A_(c, r) + 0.5)) === Math.sign(bc - yc(ac)) } : {},
      apply({ ground, setG, clearOn, addB, props, roads, W, H }) {
        const inZoneA = a => a > ac - span / 2 + 6 && a < ac + span / 2 - 6;
        const crossDir = vert ? 'h' : 'v', mid = o => vert ? o.y + o.h / 2 : o.x + o.w / 2, pos = o => vert ? o.y : o.x, wid = o => vert ? o.h : o.w;
        const cand = roads.filter(o => o.dir === crossDir && o.type !== 'street' && inZoneA(mid(o)));
        const main = cand.reduce((a, o) => Math.abs(mid(o) - ac) < Math.abs(mid(a) - ac) ? o : a, cand[0]);
        const others = cand.filter(o => o !== main).sort(() => R() - 0.5);
        let bridges = [main, ...others.slice(0, 2)].filter(Boolean);
        if (V2) {
          bridges = [main].filter(Boolean);
          for (const sd of [-1, 1]) {
            const tx = ac + sd * span * (V3 ? 0.22 + R3() * 0.16 : 0.3);
            const o = cand.filter(q => bridges.every(b => Math.abs(pos(b) - pos(q)) >= span * (V3 ? 0.22 : 0.3) - 6)).sort((a, b) => Math.abs(mid(a) - tx) - Math.abs(mid(b) - tx))[0];
            if (o) bridges.push(o);
          }
        }
        const onBridge = (c, r) => bridges.some(o => A_(c, r) >= pos(o) && A_(c, r) < pos(o) + wid(o));
        const d = (c, r) => Math.abs(B_(c, r) + 0.5 - yc(A_(c, r) + 0.5));
        clearOn((c, r) => d(c, r) < hw + 2.5);
        for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
          const k = d(c, r);
          if (k < hw) { if (!onBridge(c, r)) setG(c, r, 1, 1, GROUND.water); }
          else if (k < hw + 2.5 && ground[r][c] !== GROUND.road) setG(c, r, 1, 1, GROUND.walk);   // 河岸步道
        }
        for (let i = props.length - 1; i >= 0; i--) if (ground[props[i].r]?.[props[i].c] === GROUND.water) props.splice(i, 1);
        this.bridges = bridges.map(o => ({ x: pos(o), w: wid(o) }));
        const LA = vert ? H : W;
        if (V2) for (const s of [-1, 1]) for (let a = C.edge + 2; a < LA - C.edge - 4; a += 6) {   // 河岸的矮牆（1 層、3 格，中間留 3 格）
          const b = Math.round(yc(a + 1.5) + s * (hw + 0.6) - (s < 0 ? 1 : 0));
          const cell = i => vert ? [b, a + i] : [a + i, b];
          if ([0, 1, 2].every(i => { const [c, r] = cell(i); return ground[r]?.[c] === GROUND.walk && !onBridge(...(vert ? [c, r - 2] : [c - 2, r])) && !onBridge(...(vert ? [c, r + 2] : [c + 2, r])); })) addB(vert ? [b, a, 1, 3, 1, 0] : [a, b, 3, 1, 1, 0], 'barrier');
        }
      },
    };
  }
  if (layout === 'port') {
    // 第二版（評審：突堤外面一大片走不到、沒掩護的海；貨櫃太小；出發點常在海上）：海淺一點（0.28 → 0.22）、突堤伸到底、
    //   外面一道 5 格的防波堤把突堤頭接起來（海變成一格一格的港池）、突堤上 2 × 6 的貨櫃（1～3 層）、碼頭吊車、出發點在陸地上
    const V2 = C.ver >= 2;
    const side = Math.floor(R() * 4), horiz = side < 2, depth = Math.round((horiz ? C.zoneH : C.zoneW) * (V2 ? 0.22 : 0.28));
    // shore：岸線的位置（格）；sea(c, r)：這格是不是在海那一邊
    const shore = Math.round(side === 0 ? cy + C.zoneH / 2 - depth : side === 1 ? cy - C.zoneH / 2 + depth : side === 2 ? cx + C.zoneW / 2 - depth : cx - C.zoneW / 2 + depth);   // 整數格（貨櫃的座標）
    const along = (c, r) => horiz ? c : r, across = (c, r) => horiz ? r : c, out = side === 0 || side === 2 ? 1 : -1;
    const sea = (c, r) => (across(c, r) - shore) * out > 0;
    const plan = {
      shoreDist: (x, y) => Math.max(0, (shore - (horiz ? y : x)) * out),
      extra: V2 ? { startOK: (c, r) => (across(c, r) - shore) * out < -14 } : {},
      apply({ ground, setG, clearOn, addB, props, W, H }) {
        const quay = 8, L = horiz ? W : H;
        // 突堤：沿岸每 24～30 格一座，寬 9，伸進海裡 60%～80% 的深度
        const piers = [];
        for (let a = C.edge + ri(6, 16); a < L - C.edge - 10; a += ri(24, 30)) piers.push([a, 9, V2 ? depth - 3 - Math.floor(R() * 2) : Math.round(depth * (0.6 + R() * 0.2))]);
        const lo = horiz ? cx - C.zoneW / 2 - 12 : cy - C.zoneH / 2 - 12, hi = horiz ? cx + C.zoneW / 2 + 12 : cy + C.zoneH / 2 + 12;
        const onBreak = (c, r) => { if (!V2) return false; const t = (across(c, r) - shore) * out, u = along(c, r); return u >= lo && u < hi && t > depth - 9 && t <= depth - 4; };
        const onPier = (c, r) => { const t = (across(c, r) - shore) * out, u = along(c, r); return onBreak(c, r) || piers.some(([a, w, len]) => u >= a && u < a + w && t > 0 && t <= len); };
        const onQuay = (c, r) => { const t = (across(c, r) - shore) * out; return t > -quay && t <= 0; };
        clearOn((c, r) => sea(c, r) || onQuay(c, r));
        for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
          if (onPier(c, r) || onQuay(c, r)) setG(c, r, 1, 1, GROUND.lot);
          else if (sea(c, r)) setG(c, r, 1, 1, GROUND.water);
        }
        for (let i = props.length - 1; i >= 0; i--) if (ground[props[i].r]?.[props[i].c] === GROUND.water) props.splice(i, 1);
        // 貨櫃堆：碼頭和突堤上一排一排（2 × 5，1～2 層），中間留 4 格的通道
        const cell = (u, t) => horiz ? [u, shore + t * out] : [shore + t * out, u];
        const stack = (u, t, lenAlong) => {
          const [c, r] = cell(u, t), b = horiz ? [c, out > 0 ? r : r - 1, lenAlong, 2] : [out > 0 ? c : c - 1, r, 2, lenAlong];
          addB([b[0], b[1], b[2], b[3], R() < 0.5 ? 1 : 2, 0], 'container');
        };
        if (!V2) {
          for (let u = C.edge + 2; u < L - C.edge - 6; u += 9) if (R() < 0.55) stack(u, -quay + 5, 5);   // 碼頭靠陸地那邊一排（靠水那邊留空 → 沿岸走得通）
          for (const [a, w, len] of piers) for (let t = 6; t < len - 3; t += 6) if (R() < 0.7) stack(a + 1 + (R() < 0.5 ? 0 : 3), t, 2 + (R() < 0.5 ? 0 : 0));
        } else {
          // 碼頭一排貨櫃（70%）、每 30 格左右一座吊車（在兩堆貨櫃中間）；突堤兩邊各一列直的貨櫃（2 × 6，1～3 層，中間留 3 格走道）
          let nextCrane = C.edge + 10 + ri(0, 10);
          for (let u = C.edge + 2; u < L - C.edge - 6; u += 9) {
            if (R() < 0.7) stack(u, -quay + 5, 5);
            if (u + 6 >= nextCrane) { const [c, r] = cell(u + 6, -quay + 5); addB([horiz ? c : (out > 0 ? c : c - 1), horiz ? (out > 0 ? r : r - 1) : r, 2, 2, 8, 0], 'crane'); nextCrane += 26 + ri(0, 8); }
          }
          const col = (u, t, len) => { const [c, r] = cell(u, t), f = 1 + Math.floor(R() * 3); addB(horiz ? [c, out > 0 ? r : r - len + 1, 2, len, f, 0] : [out > 0 ? c : c - len + 1, r, len, 2, f, 0], 'container'); };
          for (const [a, w, len] of piers) for (let t = 4; t + 6 < len - 2; t += 8) for (const du of [1, 6]) if (R() < 0.8) col(a + du, t, 6);
          if (C.ver >= 3) {   // 第三版：碼頭上一塊 14 × 10 的貨櫃場（據點；評審：碼頭、突堤都是 lot，從來不會是目標）
            const R3 = rng(seed * 131 + 37), u0 = Math.round((horiz ? cx : cy) - 7 + (R3() - 0.5) * 60), cells = [];
            for (let u = u0; u < u0 + 14; u++) for (let t = -quay - 2; t < 0; t++) cells.push(cell(u, t));
            const S = new Set(cells.map(([c, r]) => r * W + c));
            clearOn((c, r) => S.has(r * W + c));
            for (const [c, r] of cells) ground[r][c] = GROUND.plaza;
          }
        }
      },
    };
    return plan;
  }
  return null;
}
