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
export const LAYOUTS = ['core', 'river', 'port', 'oldtown', 'grid', 'canyon', 'outskirts', 'strip', 'forest', 'buried'];
export const LAYOUT_NAMES = { core: '市中心', river: '河岸', port: '港區', oldtown: '舊城', grid: '新市鎮', canyon: '峽谷', outskirts: '城郊', strip: '賭城大道', forest: '林道', buried: '沙埋廢城' };
export const WILD = new Set(['canyon', 'forest', 'strip']);   // 整張自己畫（wildgen.js wildMap）；outskirts、buried 是城市再加工（wildgen.js postCity）
export const CITY_LIKE = new Set(['core', 'river', 'port', 'oldtown', 'grid', 'outskirts', 'strip']);   // 出擊選單叫「市區・…」的
const LAYOUT_OPT = { oldtown: { maxBlock: 16, minBlock: 7, street: 3, jit: 8 }, grid: { maxBlock: 24, minBlock: 10 }, buried: { maxBlock: 24, minBlock: 10 } };
// 城市再加工的骨架：先照哪一種城市蓋
const BASE_OF = { outskirts: 'core', buried: 'grid' };
export const layoutOf = seed => LAYOUTS[Math.floor(rng(seed * 7 + 3)() * LAYOUTS.length)];
const ZONES = ['downtown', 'midtown', 'residential', 'industrial'];
import { desertT, postCity, wildMap } from './wildgen.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function cityMap(seed = 1, opt = {}) {
  const want = opt.layout ?? layoutOf(seed);
  if (WILD.has(want)) return wildMap(seed, want, { ...CITY, ...opt });
  const layout = BASE_OF[want] ?? want;
  const C = { ...CITY, ...LAYOUT_OPT[want], ...LAYOUT_OPT[layout], ...opt }, { W, H } = C, R = rng(seed);
  if (want === 'outskirts') C.zoneT = desertT(seed, C);   // 城郊：分區照離沙漠多遠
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
  const gapM = layout === 'oldtown' ? 64 : layout === 'grid' ? 32 : 42;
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
  const water = waterPlan(layout, C, cx, cy, R, ri);
  const nearRound = (c, r, pad) => rounds.some(o => Math.hypot(c + 0.5 - o.x, r + 0.5 - o.y) < o.R + pad);

  // 3. 分區
  const zoneOf = b => {
    if (water?.shoreDist && water.shoreDist(b[0] + b[2] / 2, b[1] + b[3] / 2) < 40) return R() < 0.8 ? 'industrial' : 'midtown';   // 港邊：倉庫
    if (C.zoneT) { const t = C.zoneT(b[0] + b[2] / 2, b[1] + b[3] / 2, cx, cy) + (R() - 0.5) * 0.08; return t < 0.12 ? (R() < 0.6 ? 'downtown' : 'midtown') : t < 0.3 ? (R() < 0.7 ? 'midtown' : 'downtown') : t < 0.5 ? (R() < 0.6 ? 'residential' : 'midtown') : R() < 0.35 ? 'industrial' : 'residential'; }   // 城郊：照離沙漠那邊多遠分區（wildgen.js）
    if (layout === 'oldtown') { const d0 = Math.hypot((b[0] + b[2] / 2 - cx) / (C.zoneW / 2), (b[1] + b[3] / 2 - cy) / (C.zoneH / 2)); return d0 < 0.8 ? 'midtown' : 'residential'; }   // 舊城：整片 2～5 層的老街屋
    const d = Math.hypot((b[0] + b[2] / 2 - cx) / (C.zoneW / 2), (b[1] + b[3] / 2 - cy) / (C.zoneH / 2)) + (R() - 0.5) * 0.15;
    if (d < 0.48) return 'downtown';
    if (d < 0.78) return 'midtown';
    return R() < 0.4 ? 'industrial' : 'residential';
  };
  const LOT = { downtown: [5, 9], midtown: [3, 6], residential: [2, 4], industrial: [6, 11] };
  const FLOORS = { downtown: [5, 10], midtown: [2, 5], residential: [1, 2], industrial: [1, 2] };
  const addB = (b, kind) => { buildings.push(b); kinds.push(kind); };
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
  let parks = 0, plazas = 0;
  // 舊城：最靠近中心的那塊是廣場（放紀念碑）、另外幾塊小廣場
  const midBlock = layout === 'oldtown' ? blocks.reduce((a, b) => Math.hypot(b[0] + b[2] / 2 - cx, b[1] + b[3] / 2 - cy) < Math.hypot(a[0] + a[2] / 2 - cx, a[1] + a[3] / 2 - cy) ? b : a) : null;
  for (const b of blocks) {
    const z = zoneOf(b), [x, y, w, h] = b;
    b.zone = z;
    setG(x, y, w, h, GROUND.walk, z);
    const area = w * h;
    if (b === midBlock || (layout === 'oldtown' && plazas < 5 && area >= 60 && R() < 0.08)) { plazas++; b.kind = 'plaza'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.plaza); continue; }
    if (z === 'downtown' && !plazas && area >= 100 && R() < 0.5) { plazas++; b.kind = 'plaza'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.plaza); continue; }
    if ((z === 'residential' || z === 'midtown') && parks < 3 * W * H / (144 * 108) && R() < 0.14) {
      parks++; b.kind = 'park'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.park);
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
    if (z === 'downtown' && Math.min(bw, bh) >= 5 && R() < 0.35) floors = ri(10, 14);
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
  if (rounds.length) addB([Math.round(rounds[0].x) - 1, Math.round(rounds[0].y) - 1, 2, 2, 3, 2], 'monument');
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
  if (layout === 'grid') {
    const sg = R() < 0.5 ? 1 : -1, ux = C.zoneW, uy = C.zoneH * sg, ul = Math.hypot(ux, uy), nx = -uy / ul, ny = ux / ul;
    const dist = (c, r) => Math.abs((c + 0.5 - cx) * nx + (r + 0.5 - cy) * ny);
    for (let r = C.edge; r < H - C.edge; r++) for (let c = C.edge; c < W - C.edge; c++) {
      const d = dist(c, r);
      if (d < 4) setG(c, r, 1, 1, GROUND.road);
      else if (d < 5.2 && ground[r][c] !== GROUND.road) setG(c, r, 1, 1, GROUND.walk);
    }
    clearOn((c, r) => dist(c, r) < 5.2);
  }
  // 河、海：水面那幾格是 water；岸邊一圈步道；碼頭和貨櫃（港區）
  if (water) water.apply({ ground, setG, clearOn, addB, props, roads, ri, R, W, H, C });

  // 路上的廢車（照車道擺，預覽用）
  for (let i = 0; i < 90 * W * H / (144 * 108); i++) { const cc = ri(C.edge, W - C.edge - 1), r = ri(C.edge, H - C.edge - 1); if (ground[r][cc] === GROUND.road && !nearRound(cc, r, 0)) props.push({ type: 'car', c: cc, r }); }

  if (want !== layout) postCity(want, { seed, W, H, C, ground, zone, setG, buildings, kinds, blocks, props, roads, rounds, cx, cy, clearOn, R, ri, pick });
  return finishMap({ seed, layout: want, W, H, C, ground, zone, buildings, kinds, blocks, props, roads, rounds, cx, cy, clearOn, parks, plazas, hwyN });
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
function waterPlan(layout, C, cx, cy, R, ri) {
  if (layout === 'river') {
    const sg = R() < 0.5 ? -1 : 1, y0 = cy + sg * C.zoneH * 0.22, A = 5 + R() * 5, L = 100 + R() * 50, ph = R() * 7, hw = 6 + R() * 1.5;
    const yc = c => y0 + A * Math.sin(c / L * Math.PI * 2 + ph);
    return {
      apply({ ground, setG, clearOn, props, roads, W, H }) {
        const inZoneX = c => c > cx - C.zoneW / 2 + 6 && c < cx + C.zoneW / 2 - 6;
        const cand = roads.filter(o => o.dir === 'v' && o.type !== 'street' && inZoneX(o.x + o.w / 2));
        const main = cand.reduce((a, o) => Math.abs(o.x + o.w / 2 - cx) < Math.abs(a.x + a.w / 2 - cx) ? o : a, cand[0]);
        const others = cand.filter(o => o !== main).sort(() => R() - 0.5);
        const bridges = [main, ...others.slice(0, 2)].filter(Boolean);
        const onBridge = (c, r) => bridges.some(o => c >= o.x && c < o.x + o.w);
        const d = (c, r) => Math.abs(r + 0.5 - yc(c + 0.5));
        clearOn((c, r) => d(c, r) < hw + 2.5);
        for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
          const k = d(c, r);
          if (k < hw) { if (!onBridge(c, r)) setG(c, r, 1, 1, GROUND.water); }
          else if (k < hw + 2.5 && ground[r][c] !== GROUND.road) setG(c, r, 1, 1, GROUND.walk);   // 河岸步道
        }
        for (let i = props.length - 1; i >= 0; i--) if (ground[props[i].r]?.[props[i].c] === GROUND.water) props.splice(i, 1);
        this.bridges = bridges.map(o => ({ x: o.x, w: o.w }));
      },
    };
  }
  if (layout === 'port') {
    const side = Math.floor(R() * 4), horiz = side < 2, depth = Math.round((horiz ? C.zoneH : C.zoneW) * 0.28);
    // shore：岸線的位置（格）；sea(c, r)：這格是不是在海那一邊
    const shore = Math.round(side === 0 ? cy + C.zoneH / 2 - depth : side === 1 ? cy - C.zoneH / 2 + depth : side === 2 ? cx + C.zoneW / 2 - depth : cx - C.zoneW / 2 + depth);   // 整數格（貨櫃的座標）
    const along = (c, r) => horiz ? c : r, across = (c, r) => horiz ? r : c, out = side === 0 || side === 2 ? 1 : -1;
    const sea = (c, r) => (across(c, r) - shore) * out > 0;
    const plan = {
      shoreDist: (x, y) => Math.max(0, (shore - (horiz ? y : x)) * out),
      apply({ ground, setG, clearOn, addB, props, W, H }) {
        const quay = 8, L = horiz ? W : H;
        // 突堤：沿岸每 24～30 格一座，寬 9，伸進海裡 60%～80% 的深度
        const piers = [];
        for (let a = C.edge + ri(6, 16); a < L - C.edge - 10; a += ri(24, 30)) piers.push([a, 9, Math.round(depth * (0.6 + R() * 0.2))]);
        const onPier = (c, r) => { const t = (across(c, r) - shore) * out, u = along(c, r); return piers.some(([a, w, len]) => u >= a && u < a + w && t > 0 && t <= len); };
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
        for (let u = C.edge + 2; u < L - C.edge - 6; u += 9) if (R() < 0.55) stack(u, -quay + 5, 5);   // 碼頭靠陸地那邊一排（靠水那邊留空 → 沿岸走得通）
        for (const [a, w, len] of piers) for (let t = 6; t < len - 3; t += 6) if (R() < 0.7) stack(a + 1 + (R() < 0.5 ? 0 : 3), t, 2 + (R() < 0.5 ? 0 : 0));
      },
    };
    return plan;
  }
  return null;
}
