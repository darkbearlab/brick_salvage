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

export const GROUND = { road: 0, walk: 1, park: 2, plaza: 3, lot: 4, vacant: 5, yard: 6, median: 7, island: 8 };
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
  const buildings = [], blocks = [], props = [], roads = [], kinds = [];
  const setG = (x, y, w, h, g, z) => { for (let r = Math.max(0, y); r < Math.min(H, y + h); r++) for (let c = Math.max(0, x); c < Math.min(W, x + w); c++) { ground[r][c] = g; if (z != null) zone[r][c] = z; } };

  // 1. 主要道路：直的 [幹道, 大道, 幹道]、橫的 [高架大道, 幹道]（順序隨機），大致平均分再抖動
  const place = (L, types) => {
    const width = t => C[t], inner = L - 2 * C.edge, free = inner - types.reduce((a, t) => a + width(t), 0), gap = free / (types.length + 1);
    let p = C.edge; const out = [];
    types.forEach((t, i) => { p += gap + (i ? 0 : 0); const at = Math.round(p + ri(-4, 4)); out.push({ t, at, w: width(t) }); p = at + width(t); });
    return out;
  };
  const nV = Math.max(3, Math.round((W - 2 * C.edge) / 42)) | 1, nH = Math.max(2, Math.round((H - 2 * C.edge) / 42));
  const midV = nV >> 1, midH = nH >> 1;
  const vTypes = Array.from({ length: nV }, (_, i) => i === midV || (nV >= 7 && Math.abs(i - midV) === 2) ? 'blvd' : 'avenue');
  const hTypes = Array.from({ length: nH }, (_, i) => i === midH ? 'hwy' : 'avenue');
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

  // 圓環：主路口一定有；大道和幹道的路口 50% 再一個小的
  const rounds = [{ x: cx, y: cy, R: 12, island: 4.5 }];
  const aveH = hs[midH + (R() < 0.5 && midH > 0 ? -1 : 1)] ?? hs[midH - 1];
  if (aveH && R() < 0.5) rounds.push({ x: cx, y: aveH.at + aveH.w / 2, R: 8, island: 2.5 });
  // 大地圖：其他大道和高架大道的路口，各 50% 一個中的
  for (const v of vs) if (v !== mainV && v.t === 'blvd' && R() < 0.5) rounds.push({ x: v.at + v.w / 2, y: cy, R: 10, island: 3.5 });
  const nearRound = (c, r, pad) => rounds.some(o => Math.hypot(c + 0.5 - o.x, r + 0.5 - o.y) < o.R + pad);

  // 3. 分區
  const zoneOf = b => {
    const d = Math.hypot((b[0] + b[2] / 2 - cx) / (C.zoneW / 2), (b[1] + b[3] / 2 - cy) / (C.zoneH / 2)) + (R() - 0.5) * 0.15;
    if (d < 0.48) return 'downtown';
    if (d < 0.78) return 'midtown';
    return R() < 0.4 ? 'industrial' : 'residential';
  };
  const LOT = { downtown: [5, 9], midtown: [3, 6], residential: [2, 4], industrial: [6, 11] };
  const FLOORS = { downtown: [5, 10], midtown: [2, 5], residential: [1, 2], industrial: [1, 2] };
  const addB = (b, kind) => { buildings.push(b); kinds.push(kind); };
  let parks = 0, plazas = 0;
  for (const b of blocks) {
    const z = zoneOf(b), [x, y, w, h] = b;
    b.zone = z;
    setG(x, y, w, h, GROUND.walk, z);
    const area = w * h;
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

  // 大道的分隔島（種樹）；高架大道中間那 3 格
  const mV = mainV.at + 4, mH = mainH.at + 4;
  setG(mV, 0, 2, H, GROUND.median);
  for (let r = C.edge; r < H - C.edge; r += 3) if (!nearRound(mV, r, 0)) props.push({ type: 'tree', c: mV + (r % 2), r });
  setG(0, mH, W, 3, GROUND.median);
  if (!C.deck) for (let c = C.edge; c < W - C.edge; c += 3) if (!nearRound(c, mH + 1, 0)) props.push({ type: 'tree', c: c + (c % 2), r: mH + 1 });   // 沒有高架（CITY.deck）：中間 3 格當分隔島種樹
  // 圓環：外半徑以內都是路，島是草地，正中間一座紀念碑（2 × 2，3 層）
  for (const o of rounds) for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const d = Math.hypot(c + 0.5 - o.x, r + 0.5 - o.y);
    if (d < o.island) setG(c, r, 1, 1, GROUND.island); else if (d < o.R) setG(c, r, 1, 1, GROUND.road);
  }
  addB([Math.round(rounds[0].x) - 1, Math.round(rounds[0].y) - 1, 2, 2, 3, 2], 'monument');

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

  // 路上的廢車（照車道擺，預覽用）
  for (let i = 0; i < 90 * W * H / (144 * 108); i++) { const cc = ri(C.edge, W - C.edge - 1), r = ri(C.edge, H - C.edge - 1); if (ground[r][cc] === GROUND.road && !nearRound(cc, r, 0)) props.push({ type: 'car', c: cc, r }); }

  // 輸出成遊戲的格子
  const grid = Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => (r === 0 || c === 0 || r === H - 1 || c === W - 1) ? '#' : [GROUND.park, GROUND.median, GROUND.island].includes(ground[r][c]) ? 'd' : ground[r][c] === GROUND.vacant ? 'r' : '.'));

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
  // 5. 走得到嗎（只看作戰區域；空氣牆外面當作擋住）：3 × 3 都空的格子從市中心附近開始走；機體碰不到的空地算死角
  const blocked = new Uint8Array(W * H);
  for (const [x, y, w, h] of buildings) for (let r = y; r < y + h; r++) for (let c2 = x; c2 < x + w; c2++) blocked[r * W + c2] = 1;
  for (let r = 0; r < H; r++) for (let c2 = 0; c2 < W; c2++) if (grid[r][c2] === '#') blocked[r * W + c2] = 1;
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
  return { id: `city#${seed}`, W, H, combat, grid, ground, zone, buildings, kinds, blocks, props, roads, roundabouts: rounds, deadCells, center: [cx, cy], stats };
}
