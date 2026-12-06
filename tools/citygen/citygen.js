// ---------- 都市地圖產生器（試作，2026-12-06）：還沒接進遊戲 ----------
// 輸出跟拼裝連戰的地圖同一個格式：grid（'.' 地面、'#' 外牆、'd' 公園的土、'r' 空地上的瓦礫）+ buildings [c, r, w, h, 樓層, 風格]
//   另外多一層 ground（每格是什麼：路、人行道、公園、廣場、停車場、空地），只給預覽用
// 做法：
//   1. 幹道：直的 2～3 條、橫的 2 條，寬 4，位置抖動 → 切出大街區
//   2. 每個大街區再一刀一刀切成小街區（支路寬 3：機體 1.7 格寬，3 格走得過）
//   3. 照離市中心的距離分區：市中心（高樓、廣場）、市區（中層、連棟）、外圍（矮房、工廠倉庫、公園）
//   4. 街區四周一圈人行道，裡面切成一塊一塊地，每塊蓋一棟（連棟：一棟貼一棟）；大街區中間開一條寬 3 的巷子走得進去
//      有些地空著（停車場、空地瓦礫），掩體才有開口
//   5. 檢查：3 × 3 的機體從中央走得到多少空地；機體碰不到的空地算死角（stats.deadPct，預覽標成紅色）
export const CITY = { W: 144, H: 108, arterial: 4, street: 3, edge: 3, maxBlock: 24, minBlock: 9 };

export const GROUND = { road: 0, walk: 1, park: 2, plaza: 3, lot: 4, vacant: 5, yard: 6 };
const ZONES = ['downtown', 'midtown', 'residential', 'industrial'];

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function cityMap(seed = 1, opt = {}) {
  const C = { ...CITY, ...opt }, { W, H } = C, R = rng(seed);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1)), pick = a => a[Math.floor(R() * a.length)];
  const ground = Array.from({ length: H }, () => new Array(W).fill(GROUND.road));
  const zone = Array.from({ length: H }, () => new Array(W).fill(''));
  const buildings = [], blocks = [], props = [];
  const cx = W / 2 + ri(-8, 8), cy = H / 2 + ri(-6, 6);   // 市中心不一定在正中間

  // 1. 幹道：在可用範圍裡大致平均分，再抖動
  const lines = (lo, hi, n) => Array.from({ length: n }, (_, i) => Math.round(lo + (hi - lo) * (i + 1) / (n + 1) + ri(-5, 5)));
  const vx = lines(C.edge, W - C.edge, ri(2, 3)), hy = lines(C.edge, H - C.edge, 2);
  const cutsX = [C.edge, ...vx.flatMap(x => [x - C.arterial / 2, x + C.arterial / 2]), W - C.edge];
  const cutsY = [C.edge, ...hy.flatMap(y => [y - C.arterial / 2, y + C.arterial / 2]), H - C.edge];
  const big = [];
  for (let j = 0; j < cutsY.length; j += 2) for (let i = 0; i < cutsX.length; i += 2) big.push([cutsX[i], cutsY[j], cutsX[i + 1] - cutsX[i], cutsY[j + 1] - cutsY[j]]);

  // 2. 切小街區：長邊超過 maxBlock 就切一刀（35～65% 的位置），留一條支路
  const split = b => {
    const [x, y, w, h] = b, long = Math.max(w, h);
    if (long <= C.maxBlock && (long < C.minBlock * 2 + C.street || R() < 0.45)) { blocks.push(b); return; }
    if (long < C.minBlock * 2 + C.street) { blocks.push(b); return; }
    const k = Math.round(C.minBlock + R() * (long - C.street - C.minBlock * 2));
    if (w >= h) { split([x, y, k, h]); split([x + k + C.street, y, w - k - C.street, h]); }
    else { split([x, y, w, k]); split([x, y + k + C.street, w, h - k - C.street]); }
  };
  big.forEach(split);

  // 3. 分區：離市中心的距離（正規化）+ 一點亂數
  const zoneOf = b => {
    const d = Math.hypot((b[0] + b[2] / 2 - cx) / (W / 2), (b[1] + b[3] / 2 - cy) / (H / 2)) + (R() - 0.5) * 0.15;
    if (d < 0.32) return 'downtown';
    if (d < 0.62) return 'midtown';
    return R() < 0.4 ? 'industrial' : 'residential';
  };
  const setG = (x, y, w, h, g, z) => { for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) { ground[r][c] = g; if (z != null) zone[r][c] = z; } };
  const LOT = { downtown: [5, 9], midtown: [3, 6], residential: [2, 4], industrial: [6, 11] };
  const FLOORS = { downtown: [5, 10], midtown: [2, 5], residential: [1, 2], industrial: [1, 2] };
  let parks = 0, plazas = 0;
  for (const b of blocks) {
    const z = zoneOf(b), [x, y, w, h] = b;
    b.zone = z;
    setG(x, y, w, h, GROUND.walk, z);   // 先整塊人行道
    // 特別的街區：公園、廣場（市中心最多 1 個）、停車場
    const area = w * h;
    if (z === 'downtown' && !plazas && area >= 100 && R() < 0.5) { plazas++; b.kind = 'plaza'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.plaza); continue; }
    if ((z === 'residential' || z === 'midtown') && parks < 3 && R() < 0.14) {
      parks++; b.kind = 'park'; setG(x + 1, y + 1, w - 2, h - 2, GROUND.park);
      for (let i = 0; i < area / 9; i++) props.push({ type: 'tree', c: ri(x + 2, x + w - 3), r: ri(y + 2, y + h - 3) });
      continue;
    }
    // 4. 切地：一圈人行道（1 格）裡面；大街區中間開巷子（寬 3），十字或一字
    const ix = x + 1, iy = y + 1, iw = w - 2, ih = h - 2;
    const parts = [];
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
  // 一塊地切成好幾塊：沿長邊切，每塊 lo～hi 寬；短邊太深（> 2 × hi）就前後再切一刀（背對背的兩排）
  function lots([x, y, w, h], lo, hi) {
    if (w < 2 || h < 2) return [];
    const out = [];
    if (Math.min(w, h) > hi * 2) {
      if (w >= h) { const k = Math.round(h / 2); return [...lots([x, y, w, k], lo, hi), ...lots([x, y + k, w, h - k], lo, hi)]; }
      const k = Math.round(w / 2); return [...lots([x, y, k, h], lo, hi), ...lots([x + k, y, w - k, h], lo, hi)];
    }
    const along = w >= h, L = along ? w : h;
    let p = 0;
    while (p < L) {
      let s = Math.min(L - p, ri(lo, hi));
      if (L - p - s > 0 && L - p - s < lo) s = L - p;   // 剩一小條就併進這塊
      out.push(along ? [x + p, y, s, h] : [x, y + p, w, s]);
      p += s;
    }
    return out;
  }
  function fillLot([x, y, w, h], z) {
    const u = R();
    // 空地：停車場（市中心 / 市區）、空地瓦礫（到處都有一點）→ 掩體之間的開口
    if (w >= 3 && h >= 3 && u < (z === 'downtown' ? 0.1 : z === 'industrial' ? 0.22 : 0.14)) {
      const parking = z !== 'residential' && R() < 0.6;
      setG(x, y, w, h, parking ? GROUND.lot : GROUND.vacant);
      if (parking) for (let i = 0; i < (w * h) / 6; i++) props.push({ type: 'car', c: ri(x, x + w - 1), r: ri(y, y + h - 1) });
      return;
    }
    // 住宅：退縮一格（前院），房子比較小
    let bx = x, by = y, bw = w, bh = h;
    if (z === 'residential' && w >= 3 && h >= 3) { setG(x, y, w, h, GROUND.yard); bx++; by++; bw -= 2; bh -= 2; if (bw < 2 || bh < 2) { bx--; by--; bw += 2; bh += 2; } }
    const [f0, f1] = FLOORS[z];
    let floors = ri(f0, f1);
    if (z === 'downtown' && Math.min(bw, bh) < 3) floors = Math.min(floors, 5);   // 細長的不蓋太高
    if (z === 'downtown' && Math.min(bw, bh) >= 5 && R() < 0.35) floors = ri(10, 14);   // 地標高樓
    const style = z === 'industrial' ? 0 : z === 'downtown' ? pick([1, 1, 2]) : pick([0, 1, 2]);
    buildings.push([bx, by, bw, bh, floors, style, z]);
  }

  // 路上的車（廢車，預覽用）
  for (let i = 0; i < 70; i++) { const c = ri(C.edge, W - C.edge - 1), r = ri(C.edge, H - C.edge - 1); if (ground[r][c] === GROUND.road) props.push({ type: 'car', c, r }); }

  // 輸出成遊戲的格子
  const grid = Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => (r === 0 || c === 0 || r === H - 1 || c === W - 1) ? '#' : ground[r][c] === GROUND.park ? 'd' : ground[r][c] === GROUND.vacant ? 'r' : '.'));

  // 5. 走得到嗎：3 × 3 都空的格子從市中心附近開始走
  const blocked = new Uint8Array(W * H);
  for (const [x, y, w, h] of buildings) for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) blocked[r * W + c] = 1;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (grid[r][c] === '#') blocked[r * W + c] = 1;
  const ok = (c, r) => { if (c < 1 || r < 1 || c >= W - 1 || r >= H - 1) return false; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (blocked[(r + y) * W + c + x]) return false; return true; };
  const seen = new Uint8Array(W * H);
  let start = -1, best = 1e9;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (ok(c, r)) { const d = Math.hypot(c - cx, r - cy); if (d < best) { best = d; start = r * W + c; } }
  let reach = 0, open = 0;
  if (start >= 0) {
    const q = [start]; seen[start] = 1;
    while (q.length) { const i = q.pop(), c = i % W, r = (i - c) / W; reach++; for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (r + y) * W + c + x; if (!seen[j] && ok(c + x, r + y)) { seen[j] = 1; q.push(j); } } }
  }
  // 機體中心到得了的格子 → 機體碰得到的範圍（往外 1 格）；空地但碰不到 = 死角
  const touch = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (seen[i]) { const c = i % W, r = (i - c) / W; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) touch[(r + y) * W + c + x] = 1; }
  let dead = 0;
  const deadCells = [];
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) if (!blocked[r * W + c]) { open++; if (!touch[r * W + c]) { dead++; deadCells.push(r * W + c); } }
  for (const b of blocks) b.zone ??= '';
  const zoneCount = Object.fromEntries(ZONES.map(z => [z, buildings.filter(b => b[6] === z).length]));
  const stats = {
    seed, buildings: buildings.length, blocks: blocks.length, parks, plazas,
    builtPct: +(100 * buildings.reduce((a, b) => a + b[2] * b[3], 0) / (W * H)).toFixed(1),
    tallest: Math.max(...buildings.map(b => b[4])), zones: zoneCount,
    reachCells: reach, deadPct: +(100 * dead / Math.max(1, open)).toFixed(1),
  };
  return { id: `city#${seed}`, W, H, grid, ground, zone, buildings: buildings.map(b => b.slice(0, 6)), zoneOfBuilding: buildings.map(b => b[6]), blocks, props, deadCells, center: [cx, cy], arterials: { vx, hy }, stats };
}
