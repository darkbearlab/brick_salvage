// ---------- 野外和特殊的城市骨架（2026-12-07，第二批地圖）----------
// 輸出跟 citygen.js cityMap 一樣（最後都交給 finishMap：遊戲格子、作戰區域、修補、統計），cityart.js 照常蓋成遊戲地圖
//   canyon 峽谷：整片懸崖（打不壞、擋子彈和視線），中間一條蜿蜒的大峽谷（寬 30～44 格）+ 2～3 條支谷通到地圖邊；
//     谷底有乾河床（沙）、一條土路、幾座方山（谷中間的懸崖島）、可以打碎的大石頭、一處廢棄的採礦營地（據點）
//   forest 林道：整片密林（同懸崖：走不過去、打不壞、擋視線），一條蜿蜒的主路橫過、兩條支路；路邊一圈疏林（樹踩得扁，只擋眼睛）；
//     幾塊空地（草地）用林道接到路上、一座湖、路口一個小村（廣場 + 木屋）、一處伐木場
//   strip 賭城大道：中間一條 16 格的大道（中央分隔島種棕櫚），兩旁一整排度假村（前面是噴水池廣場，後面是高塔 + 裙樓、停車場），
//     後面一排汽車旅館、停車場、倉庫，再外面是沙漠
//   outskirts 城郊：照「市中心」蓋好之後，往一邊（左或右，照種子）越來越矮、越來越疏，過了邊界變成沙漠，只剩主要道路通出去（公路），
//     沙漠裡有加油站、汽車旅館、沙丘
//   buried 沙埋廢城：照「新市鎮」蓋好之後，沙子一片一片蓋住街道，三成的建築塌成瓦礫，其他的半埋（下面 0～2 層在沙裡）、
//     斷頂、三成多往一邊傾斜（只是外觀：碰撞還是原本那幾格）；街上堆著沙丘（可以打掉）
// 建築的風格：3 砂岩、4 玻璃帷幕（賭場）、5 木造（buildings.js STYLES）
import { GROUND, finishMap, rng } from './citygen.js';

// 平滑的雜訊（0～1）
function vnoise(seed) {
  const h = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453; return x - Math.floor(x); };
  const sm = t => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = sm(x - i), fy = sm(y - j);
    const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}
const fbm = (n, x, y) => n(x, y) * 0.6 + n(x * 2.1 + 5, y * 2.1 + 9) * 0.3 + n(x * 4.3 + 1, y * 4.3 + 3) * 0.1;

// 共用的工具：地面、建築、佔用、拆除
function kit(seed, C, fill) {
  const { W, H } = C, R = rng(seed);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1)), pick = a => a[Math.floor(R() * a.length)];
  const ground = Array.from({ length: H }, () => new Array(W).fill(fill));
  const zone = Array.from({ length: H }, () => new Array(W).fill(''));
  const buildings = [], kinds = [], props = [], roads = [], blocks = [];
  const occ = new Uint8Array(W * H);
  const inMap = (c, r) => c >= 1 && r >= 1 && c < W - 1 && r < H - 1;
  const setG = (x, y, w, h, g, z) => { for (let r = Math.max(0, y); r < Math.min(H, y + h); r++) for (let c = Math.max(0, x); c < Math.min(W, x + w); c++) { ground[r][c] = g; if (z != null) zone[r][c] = z; } };
  const addB = (b, kind) => { buildings.push(b); kinds.push(kind); for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) if (inMap(c, r)) occ[r * W + c] = 1; return b; };
  // 這塊地蓋得下嗎：每格都在 okG 裡、沒被佔、四周再留 pad 格不碰別的建築
  const fits = (x, y, w, h, okG, pad = 1) => {
    if (x < 2 || y < 2 || x + w > W - 2 || y + h > H - 2) return false;
    for (let r = y - pad; r < y + h + pad; r++) for (let c = x - pad; c < x + w + pad; c++) {
      if (!inMap(c, r) || occ[r * W + c]) return false;
      if (r >= y && r < y + h && c >= x && c < x + w && !okG.has(ground[r][c])) return false;
    }
    return true;
  };
  const clearOn = hit => {
    for (let i = buildings.length - 1; i >= 0; i--) {
      const [x, y, w, h] = buildings[i];
      let on = false;
      for (let r = y; r < y + h && !on; r++) for (let c = x; c < x + w; c++) if (hit(c, r)) { on = true; break; }
      if (on) { for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (inMap(c, r)) occ[r * W + c] = 0; buildings.splice(i, 1); kinds.splice(i, 1); }
    }
    for (let i = props.length - 1; i >= 0; i--) if (hit(props[i].c, props[i].r)) props.splice(i, 1);
  };
  const disc = (x, y, rad, g, only = null, rough = null) => {
    for (let r = Math.floor(y - rad - 3); r <= y + rad + 3; r++) for (let c = Math.floor(x - rad - 3); c <= x + rad + 3; c++) {
      if (!inMap(c, r) || (only && !only.has(ground[r][c]))) continue;
      if (Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad + (rough ? rough(c, r) : 0)) ground[r][c] = g;
    }
  };
  // 一條線（寬 w）：從 (x0,y0) 到 (x1,y1)
  const line = (x0, y0, x1, y1, w, g, only = null) => {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(L * 2);
    for (let i = 0; i <= n; i++) { const t = i / Math.max(1, n); disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, w / 2, g, only); }
  };
  const cx = Math.round(W / 2), cy = Math.round(H / 2);
  const Z = { x0: cx - C.zoneW / 2, x1: cx + C.zoneW / 2, y0: cy - C.zoneH / 2, y1: cy + C.zoneH / 2 };
  return { W, H, C, R, ri, pick, ground, zone, buildings, kinds, props, roads, blocks, occ, inMap, setG, addB, fits, clearOn, disc, line, cx, cy, Z, seed };
}
const done = (K, layout, extra = {}) => finishMap({ seed: K.seed, layout, W: K.W, H: K.H, C: K.C, ground: K.ground, zone: K.zone, buildings: K.buildings, kinds: K.kinds, blocks: K.blocks, props: K.props, roads: K.roads, rounds: [], cx: K.cx, cy: K.cy, clearOn: K.clearOn, plazas: extra.plazas ?? 0, parks: extra.parks ?? 0, extra });
// 道路穿過作戰區域邊界的地方（objectives.js entriesOf 照這個找入口）：只是一小段的記號，不畫在地上
const stubH = (K, c, y, w = 5) => K.roads.push({ x: Math.round(c) - 16, y: Math.round(y - w / 2), w: 32, h: w, dir: 'h', type: 'track' });
const stubV = (K, r, x, w = 5) => K.roads.push({ x: Math.round(x - w / 2), y: Math.round(r) - 16, w, h: 32, dir: 'v', type: 'track' });

export function wildMap(seed, layout, C) {
  if (layout === 'canyon') return canyon(seed, C);
  if (layout === 'forest') return forest(seed, C);
  return strip(seed, C);
}

// ---------- 峽谷 ----------
function canyon(seed, C) {
  const K = kit(seed, C, GROUND.cliff), { W, H, R, ri, ground, Z, cx, cy, disc, addB, fits, props } = K;
  const N = vnoise(seed), N2 = vnoise(seed + 17), TAU = Math.PI * 2;
  const A1 = 12 + R() * 10, L1 = 150 + R() * 80, p1 = R() * 7, A2 = 4 + R() * 5, L2 = 55 + R() * 30, p2 = R() * 7;
  const yc = c => cy + A1 * Math.sin(c / L1 * TAU + p1) + A2 * Math.sin(c / L2 * TAU + p2);
  const hw = c => 26 + 14 * N(c / 45, 3.3);   // 主谷半寬 26～40（寬 52～80）
  const nS = 3 + (R() < 0.5 ? 1 : 0), sides = [];
  for (let k = 0; k < nS; k++) {
    const x0 = Z.x0 + (k + 0.5 + (R() - 0.5) * 0.5) * C.zoneW / nS, dir = (k % 2 ? 1 : -1) * (seed % 2 ? 1 : -1);
    const A = 6 + R() * 8, L = 60 + R() * 40, p = R() * 7, w = 9 + R() * 4;
    sides.push({ dir, w, xc: r => x0 + A * Math.sin(r / L * TAU + p) });
  }
  // 盆地：主谷上 2 個寬的地方（半徑 26～36），中間有幾座孤峰
  const basins = [0, 1].map(k => { const x = Z.x0 + C.zoneW * (k ? 0.68 + R() * 0.12 : 0.2 + R() * 0.12); return { x, y: yc(x) + (R() - 0.5) * 16, rad: 32 + R() * 10 }; });
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    const rough = (N2(c / 9, r / 9) - 0.5) * 5, y = yc(c);
    let open = Math.abs(r - y) < hw(c) + rough || basins.some(b => Math.hypot(c - b.x, (r - b.y) * 1.2) < b.rad + rough * 1.5);
    for (const s of sides) if (!open && (s.dir > 0 ? r > y : r < y) && Math.abs(c - s.xc(r)) < s.w + rough * 0.6) open = true;
    if (open) ground[r][c] = GROUND.rock;
  }
  // 方山：谷夠寬的地方，谷中間的懸崖島（兩邊至少留 10 格）
  const ROCKY = new Set([GROUND.rock]);
  // 孤峰 / 方山：谷中間的懸崖島，彼此、跟谷壁都至少留 10 格
  const buttes = [];
  const clearFor = (x, y, rm) => { for (let a = 0; a < 16; a++) for (const d of [rm + 10, rm + 5]) { const c = Math.round(x + Math.sin(a / 16 * TAU) * d), r = Math.round(y + Math.cos(a / 16 * TAU) * d); if (!K.inMap(c, r) || ground[r][c] !== GROUND.rock) return false; } return buttes.every(o => Math.hypot(o.x - x, o.y - y) > o.rm + rm + 10); };
  for (let k = 0, tries = 0; k < 9 && tries < 400; tries++) {
    const x = Z.x0 + 10 + R() * (C.zoneW - 20), y = Z.y0 + 10 + R() * (C.zoneH - 20), rm = 3 + R() * 6;
    if (!clearFor(x, y, rm)) continue;
    buttes.push({ x, y, rm }); k++;
  }
  for (const o of buttes) disc(o.x, o.y, o.rm, GROUND.cliff, ROCKY, (a, b) => (N2(a / 4, b / 4) - 0.5) * 3);
  // 乾河床（沙）、土路
  const ROCKSAND = new Set([GROUND.rock, GROUND.sand]);
  for (let c = 1; c < W - 1; c++) {
    const y = yc(c), w = hw(c), sy = y + w * 0.3 * Math.sin(c / 70 + p2), ty = y - w * 0.4 + 2 * Math.sin(c / 23 + p1);
    for (let r = Math.floor(sy - 3); r <= sy + 3; r++) if (K.inMap(c, r) && ground[r][c] === GROUND.rock) ground[r][c] = GROUND.sand;
    for (let r = Math.floor(ty - 2.5); r < ty + 2.5; r++) if (K.inMap(c, r) && ROCKSAND.has(ground[r][c])) ground[r][c] = GROUND.track;
  }
  for (const s of sides) for (let r = 1; r < H - 1; r++) {
    if (s.dir > 0 ? r < yc(s.xc(r)) : r > yc(s.xc(r))) continue;
    const x = s.xc(r);
    for (let c = Math.floor(x - 2); c < x + 2; c++) if (K.inMap(c, r) && ROCKSAND.has(ground[r][c])) ground[r][c] = GROUND.track;
  }
  // 採礦營地：主谷靠一邊挖出一個凹處，中間是平地（據點），四周 5～8 間工寮
  let plazas = 0;
  const camps = [cx + (R() - 0.5) * C.zoneW * 0.3, R() < 0.5 ? Z.x0 + C.zoneW * 0.2 : Z.x1 - C.zoneW * 0.2];
  camps.forEach((x, k) => {
    const sg = R() < 0.5 ? -1 : 1, y = yc(x) + sg * (hw(x) - 2);
    disc(x, y, k ? 10 : 14, GROUND.rock, new Set([GROUND.cliff]), (a, b) => (N2(a / 5, b / 5) - 0.5) * 4);
    disc(x, y, k ? 5.5 : 7, GROUND.plaza); plazas++;
    for (let i = 0, n = k ? ri(2, 4) : ri(5, 8), tries = 0; i < n && tries < 200; tries++) {
      const a = R() * Math.PI * 2, d = (k ? 7 : 9) + R() * 5, w = ri(3, 5), h = ri(3, 4), bx = Math.round(x + Math.sin(a) * d - w / 2), by = Math.round(y + Math.cos(a) * d - h / 2);
      if (fits(bx, by, w, h, ROCKSAND, 1)) { addB([bx, by, w, h, ri(1, 2), 0], 'shack'); i++; }
    }
  });
  // 大石頭（打得碎）：谷底零散，離懸崖至少 3 格（不要堵死）
  const nearCliff = (x, y, w, h, pad) => { for (let r = y - pad; r < y + h + pad; r++) for (let c = x - pad; c < x + w + pad; c++) if (!K.inMap(c, r) || ground[r][c] === GROUND.cliff) return true; return false; };
  for (let i = 0, tries = 0; i < 55 && tries < 2000; tries++) {
    const w = ri(2, 3), h = ri(2, 3), x = ri(Z.x0 - 20, Z.x1 + 20), y = ri(Z.y0 - 20, Z.y1 + 20);
    if (!fits(x, y, w, h, ROCKSAND, 2) || nearCliff(x, y, w, h, 3)) continue;
    addB([x, y, w, h, 0, 0], 'boulder'); i++;
  }
  for (let i = 0; i < 14; i++) { const c = ri(Z.x0, Z.x1), r = ri(Z.y0, Z.y1); if (ground[r][c] === GROUND.track) props.push({ type: 'car', c, r }); }
  // 入口記號：主谷的土路兩頭、支谷的土路
  for (const x of [Z.x0, Z.x1]) stubH(K, x, yc(x), 16);   // 寬 8 以上：入口照兩線道算兩個（主谷寬，兩個入口隔 8 格）
  for (const s of sides) { const r = s.dir > 0 ? Z.y1 : Z.y0; stubV(K, r, s.xc(r), 8); }
  return done(K, 'canyon', { plazas });
}

// ---------- 林道 ----------
function forest(seed, C) {
  const K = kit(seed, C, GROUND.woods), { W, H, R, ri, pick, ground, Z, cx, cy, disc, line, addB, fits, props } = K;
  const N = vnoise(seed + 3), TAU = Math.PI * 2;
  const A = 10 + R() * 12, L = 140 + R() * 80, p = R() * 7;
  const yr = c => cy + (R0 - 0.5) * 30 + A * Math.sin(c / L * TAU + p) + 5 * Math.sin(c / 37 + p * 2);
  const R0 = R();
  // 支路：兩條直的貫穿（六個路口通到作戰區域外面 = 六個入口）
  const vx = [Z.x0 + C.zoneW * (0.25 + R() * 0.15), Z.x0 + C.zoneW * (0.6 + R() * 0.15)];
  const vdir = R() < 0.5 ? -1 : 1, vp = [R() * 7, R() * 7];
  const xr = (k, r) => vx[k] + (8 + k * 3) * Math.sin(r / (70 + k * 25) * TAU + vp[k]);
  const ROAD_W = 3;
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    let on = Math.abs(r - yr(c)) < ROAD_W;
    if (!on && Math.abs(c - xr(0, r)) < ROAD_W) on = true;
    if (!on && Math.abs(c - xr(1, r)) < ROAD_W) on = true;
    if (on) ground[r][c] = GROUND.road;
  }
  // 空地：7～10 塊草地，用林道（土路）接到最近的路
  const OPEN = new Set([GROUND.woods]);
  const clear = [];
  for (let i = 0, n = ri(11, 15), tries = 0; i < n && tries < 600; tries++) {
    const x = Z.x0 + 12 + R() * (C.zoneW - 24), y = Z.y0 + 12 + R() * (C.zoneH - 24), rad = 9 + R() * 10;
    if (clear.some(o => Math.hypot(o.x - x, o.y - y) < o.rad + rad + 6)) continue;
    clear.push({ x, y, rad }); i++;
    disc(x, y, rad, GROUND.park, OPEN, (a, b) => (N(a / 5, b / 5) - 0.5) * rad * 0.5);
    // 最近的路：主路上同一個 x、兩條支路上同一個 y
    const opts = [[x, yr(x)], [xr(0, y), y], [xr(1, y), y]];
    const [tx, ty] = opts.reduce((a, b) => Math.hypot(a[0] - x, a[1] - y) < Math.hypot(b[0] - x, b[1] - y) ? a : b);
    line(x, y, tx, ty, 5, GROUND.track, OPEN);
  }
  // 湖：最大的那塊空地中間
  const lake = clear.slice().sort((a, b) => b.rad - a.rad)[0];
  if (lake) disc(lake.x + lake.rad * 0.2, lake.y, lake.rad * 0.55, GROUND.water, new Set([GROUND.park]), (a, b) => (N(a / 3, b / 3) - 0.5) * 2);
  // 疏林：密林靠路、空地 2～5 格的那圈變成走得過去的林地（樹踩得扁）
  const dist = new Uint8Array(W * H).fill(255), q = [];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (ground[r][c] !== GROUND.woods) { dist[r * W + c] = 0; q.push(r * W + c); }
  for (let h = 0; h < q.length; h++) {
    const i = q[h], c = i % W, r = (i - c) / W, d = dist[i] + 1;
    if (d > 10) continue;
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (r + y) * W + c + x; if (K.inMap(c + x, r + y) && dist[j] > d) { dist[j] = d; q.push(j); } }
  }
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    const d = dist[r * W + c];
    if (ground[r][c] === GROUND.woods && d <= 3 + N(c / 11, r / 11) * 7) { ground[r][c] = GROUND.forest; if (R() < 0.33) props.push({ type: 'tree', c, r }); }
    else if (ground[r][c] === GROUND.park && R() < 0.03) props.push({ type: 'tree', c, r });
  }
  // 小村：主路和貫穿支路的路口旁邊，廣場 + 8～14 間木屋、一間大廳
  let plazas = 0;
  const ix = xr(0, yr(vx[0])), iy = yr(ix), sg = R() < 0.5 ? -1 : 1, px = ix + sg * 12, py = iy + (R() < 0.5 ? -1 : 1) * 10;
  disc(ix, iy, 24, GROUND.forest, new Set([GROUND.woods]), (a, b) => (N(a / 6, b / 6) - 0.5) * 6);
  disc(px, py, 6, GROUND.plaza, new Set([GROUND.forest, GROUND.woods, GROUND.park])); plazas++;
  const VIL = new Set([GROUND.forest, GROUND.park]);
  props.splice(0, props.length, ...props.filter(o => Math.hypot(o.c - ix, o.r - iy) > 26));
  if (fits(Math.round(px - 3), Math.round(py + (py > iy ? 7 : -12)), 6, 5, VIL, 1)) addB([Math.round(px - 3), Math.round(py + (py > iy ? 7 : -12)), 6, 5, 2, 5], 'hall');
  for (let i = 0, n = ri(8, 14), tries = 0; i < n && tries < 400; tries++) {
    const a = R() * Math.PI * 2, d = 9 + R() * 13, w = ri(3, 4), h = ri(3, 5), bx = Math.round(ix + Math.sin(a) * d - w / 2), by = Math.round(iy + Math.cos(a) * d - h / 2);
    if (fits(bx, by, w, h, VIL, 1)) { addB([bx, by, w, h, ri(1, 2), 5], 'cabin'); i++; }
  }
  // 伐木場：離村子最遠的空地：中間一塊平地（據點）、鋸木廠、幾堆木頭
  const far = clear.filter(o => o !== lake).sort((a, b) => Math.hypot(b.x - ix, b.y - iy) - Math.hypot(a.x - ix, a.y - iy))[0];
  if (far) {
    disc(far.x, far.y, Math.min(6, far.rad - 1), GROUND.plaza); plazas++;
    const LOG = new Set([GROUND.park, GROUND.forest, GROUND.track]);
    for (let tries = 0, got = 0; tries < 120 && got < 4; tries++) {
      const big = !got, w = big ? 8 : 4, h = big ? 5 : 2, a = R() * Math.PI * 2, d = far.rad * 0.7 + R() * 3, bx = Math.round(far.x + Math.sin(a) * d - w / 2), by = Math.round(far.y + Math.cos(a) * d - h / 2);
      if (fits(bx, by, w, h, LOG, 1)) { addB([bx, by, w, h, big ? 2 : 1, big ? 0 : 5], big ? 'sawmill' : 'logs'); got++; }
    }
  }
  // 另外兩塊空地中間一塊平地（直升機坪 / 營地；據點的候選）
  for (const o of clear.filter(o => o !== lake && o !== far).slice(0, 2)) { disc(o.x, o.y, 5.5, GROUND.plaza, new Set([GROUND.park, GROUND.forest])); plazas++; }
  for (let i = 0; i < 18; i++) { const c = ri(Z.x0, Z.x1), r = ri(Z.y0, Z.y1); if (ground[r][c] === GROUND.road) props.push({ type: 'car', c, r }); }
  for (const x of [Z.x0, Z.x1]) stubH(K, x, yr(x), 8);
  for (const r of [Z.y0, Z.y1]) stubV(K, r, xr(0, r), 8);
  for (const r of [Z.y0, Z.y1]) stubV(K, r, xr(1, r), 8);
  return done(K, 'forest', { plazas });
}

// ---------- 賭城大道 ----------
function strip(seed, C) {
  const K = kit(seed, C, GROUND.sand), { W, H, R, ri, pick, ground, setG, Z, cx, cy, addB, fits, props, roads } = K;
  const SW = 16, BACK = 34, AV = 5;   // BACK：大道到後街的街區深度（最外面那條後街剛好在作戰區域邊上）
  const y0 = cy - SW / 2;
  // 大道（橫的）、中央分隔島種棕櫚
  setG(0, y0, W, SW, GROUND.road);
  setG(0, cy - 2, W, 4, GROUND.median);
  for (let c = 3; c < W - 3; c += 4) props.push({ type: 'tree', c, r: cy - 1 + (c % 8 ? 0 : 1) });
  roads.push({ x: 0, y: y0, w: W, h: SW, dir: 'h', type: 'strip' });
  // 兩旁的後街（橫的）、再外面一條
  const backs = [y0 - BACK - AV, y0 + SW + BACK, y0 - 2 * BACK - 2 * AV, y0 + SW + 2 * BACK + AV];
  for (const y of backs) { setG(0, y, W, AV, GROUND.road); roads.push({ x: 0, y, w: W, h: AV, dir: 'h', type: 'avenue' }); }
  // 直的路：每 44～56 格一條，接在最外面兩條後街之間；中間那條通到地圖邊（公路）
  const top = backs[2], bot = backs[3] + AV, xs = [];
  for (let x = 6 + ri(0, 10); x < W - 30; x += ri(44, 56)) xs.push(x);
  const mid = xs.reduce((a, x) => Math.abs(x - cx) < Math.abs(a - cx) ? x : a, xs[0]);
  for (const x of xs) {
    const full = x === mid, ya = full ? 0 : top, yb = full ? H : bot;
    for (let r = ya; r < yb; r++) for (let c = x; c < x + AV; c++) if (ground[r]?.[c] !== GROUND.median) ground[r][c] = GROUND.road;
    roads.push({ x, y: ya, w: AV, h: yb - ya, dir: 'v', type: 'avenue' });
  }
  // 街區：路和路之間
  const cutsX = [2, ...xs.flatMap(x => [x, x + AV]), W - 2];
  const rows = [[backs[2] + AV, backs[0], 'back'], [backs[0] + AV, y0, 'front'], [y0 + SW, backs[1], 'front'], [backs[1] + AV, backs[3], 'back']];
  let plazas = 0;
  const LAND = new Set([GROUND.walk, GROUND.lot, GROUND.sand, GROUND.plaza, GROUND.yard]);
  for (const [ya, yb, kind] of rows) for (let i = 0; i < cutsX.length; i += 2) {
    const x = cutsX[i], w = cutsX[i + 1] - x, y = ya, h = yb - ya;
    if (w < 12 || h < 12) continue;
    K.blocks.push([x, y, w, h]);
    setG(x, y, w, h, GROUND.walk);
    const ix = x + 2, iw = w - 4;
    if (kind === 'front') {
      const north = y < cy, face = north ? y + h : y;   // 靠大道那一邊
      const dir = north ? -1 : 1;                        // 往裡面
      const u = R();
      if (u < 0.12) { setG(ix, y + 2, iw, h - 4, GROUND.sand); continue; }   // 還沒蓋的空地
      // 前面的噴水池廣場（8 格深），水池在中間
      const PZ = 8, pz0 = north ? face - 2 - PZ : face + 2;
      setG(ix, pz0, iw, PZ, GROUND.plaza); plazas++;
      const pw = Math.max(4, Math.round(iw * 0.4)), pxs = ix + Math.round((iw - pw) / 2);
      setG(pxs, pz0 + 3, pw, 3, GROUND.water);
      // 裙樓（3～5 層）+ 高塔（10～16 層），後面停車場
      const podD = 10, towD = ri(8, 10);
      const pod0 = north ? pz0 - podD : pz0 + PZ, tow0 = north ? pod0 - towD : pod0 + podD;
      const nT = iw >= 30 ? 2 : 1, tw = Math.min(9, Math.floor((iw - 4) / nT) - 2);
      const pf = ri(3, 5);
      addB([ix, pod0, iw, podD, pf, 4], 'casino');
      let at = ix + 1;
      const towers = [];
      for (let t = 0; t < nT; t++) { const tx = at + ri(0, 2); towers.push(tx); at = tx + tw + 2; }
      // 高塔那一排：塔之間是低一點的翼樓
      let c = ix;
      for (const tx of towers) {
        if (tx - c >= 3) addB([c, tow0, tx - c, towD, ri(4, 6), 4], 'casino');
        addB([tx, tow0, tw, towD, ri(10, 16), 4], 'resort');
        c = tx + tw;
      }
      if (ix + iw - c >= 3) addB([c, tow0, ix + iw - c, towD, ri(4, 6), 4], 'casino');
      const lotA = north ? y + 2 : tow0 + towD, lotB = north ? tow0 : y + h - 2;
      if (lotB - lotA >= 3) { setG(ix, lotA, iw, lotB - lotA, GROUND.lot); for (let k = 0; k < iw * (lotB - lotA) / 7; k++) props.push({ type: 'car', c: ri(ix, ix + iw - 1), r: ri(lotA, lotB - 1) }); }
    } else {
      // 後面：汽車旅館、停車塔、倉庫、教堂、空地
      for (let yy = y + 2; yy < y + h - 4;) {
        const d = ri(6, 12);
        for (let xx = ix; xx < ix + iw - 3;) {
          const wd = Math.min(ri(6, 14), ix + iw - xx), u = R(), dd = Math.min(d, y + h - 2 - yy);
          if (dd < 3 || wd < 3) break;
          if (u < 0.28) setG(xx, yy, wd, dd, GROUND.sand);
          else if (u < 0.45) { setG(xx, yy, wd, dd, GROUND.lot); for (let k = 0; k < wd * dd / 8; k++) props.push({ type: 'car', c: ri(xx, xx + wd - 1), r: ri(yy, yy + dd - 1) }); }
          else if (fits(xx, yy, wd, Math.min(dd, 4), LAND, 0)) addB([xx, yy, wd, Math.min(dd, 4), u < 0.72 ? 2 : u < 0.85 ? ri(4, 6) : 1, u < 0.72 ? 2 : u < 0.85 ? 0 : 3], u < 0.72 ? 'motel' : u < 0.85 ? 'garage' : 'chapel');
          xx += wd + 2;
        }
        yy += d + 2;
      }
    }
  }
  // 沙漠：零星的小屋、沙丘
  for (let i = 0, tries = 0; i < 40 && tries < 1500; tries++) {
    const w = ri(3, 6), h = ri(2, 4), x = ri(4, W - 10), y = ri(4, H - 10);
    if (y > top - 4 && y < bot + 4) continue;
    if (fits(x, y, w, h, new Set([GROUND.sand]), 3)) { addB([x, y, w, h, 0, 0], 'dune'); i++; }
  }
  return done(K, 'strip', { plazas });
}

// ---------- 城市再加工 ----------
// 城郊：沙漠在左邊或右邊（照種子）；t = 0 是另一邊的作戰區域邊界，1 是沙漠那邊的
export function desertT(seed, C) {
  const right = rng(seed * 13 + 5)() < 0.5;
  return (x, y, cx) => right ? (x - (cx - C.zoneW / 2)) / C.zoneW : ((cx + C.zoneW / 2) - x) / C.zoneW;
}
export function postCity(layout, X) {
  if (layout === 'outskirts') return outskirts(X);
  if (layout === 'buried') return buried(X);
}
function outskirts(X) {
  const { seed, W, H, C, ground, buildings, kinds, props, roads, cx, cy, clearOn, R, ri } = X;
  const N = vnoise(seed + 9), T = desertT(seed, C), frontier = r => 0.66 + (N(r / 30, 1.7) - 0.5) * 0.14;
  const tOf = (c, r) => T(c + 0.5, r + 0.5, cx);
  // 主要道路裡往沙漠那邊延伸的（橫的）留著當公路，其他的路過了邊界就變沙地
  const keep = new Uint8Array(W * H);
  for (const o of roads) if (o.dir === 'h' && o.type !== 'street') for (let r = o.y; r < o.y + o.h; r++) for (let c = o.x; c < o.x + o.w; c++) if (r >= 0 && c >= 0 && r < H && c < W) keep[r * W + c] = 1;
  const desert = (c, r) => tOf(c, r) > frontier(r) + (N(c / 7, r / 7) - 0.5) * 0.04;
  // 建築：過了邊界拆掉（留一點當廢棄小屋）；接近邊界的壓低（越往邊緣越矮）
  for (let i = buildings.length - 1; i >= 0; i--) {
    const b = buildings[i], t = tOf(b[0] + b[2] / 2, b[1] + b[3] / 2), f = frontier(b[1] + b[3] / 2);
    if (kinds[i] === 'monument') continue;
    if (t > f) { if (R() < 0.05 && b[2] <= 6 && b[3] <= 6) { b[4] = 1; kinds[i] = 'shack'; b.style = 3; } else { buildings.splice(i, 1); kinds.splice(i, 1); } continue; }
    if (t > f - 0.28) b[4] = Math.max(1, Math.min(b[4], Math.round(1 + (f - t) / 0.28 * 2.5)));
  }
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (!desert(c, r)) continue;
    const g = ground[r][c];
    if (g === GROUND.water || (keep[r * W + c] && (g === GROUND.road || g === GROUND.median))) continue;
    ground[r][c] = GROUND.sand;
  }
  // 路的記號：過了邊界的直路、支路拿掉（入口、據點不要找到沙漠裡的假路口）
  for (let i = roads.length - 1; i >= 0; i--) { const o = roads[i]; if (o.dir === 'v' && desert(o.x + (o.w >> 1), cy)) roads.splice(i, 1); else if (o.type === 'street' && desert(o.x + (o.w >> 1), o.y + (o.h >> 1))) roads.splice(i, 1); }
  for (let i = props.length - 1; i >= 0; i--) { const p = props[i]; if (desert(p.c, p.r) && !(p.type === 'car' && keep[p.r * W + p.c] && R() < 0.3)) props.splice(i, 1); }
  // 沙漠裡：公路邊的加油站、汽車旅館；沙丘
  const sandOK = (x, y, w, h, pad) => { for (let r = y - pad; r < y + h + pad; r++) for (let c = x - pad; c < x + w + pad; c++) if (r < 1 || c < 1 || r >= H - 1 || c >= W - 1 || ground[r][c] !== GROUND.sand || buildings.some(b => c >= b[0] && c < b[0] + b[2] && r >= b[1] && r < b[1] + b[3])) return false; return true; };
  const hw = roads.filter(o => o.dir === 'h' && o.type !== 'street');
  for (const o of hw) {
    for (let tries = 0, got = 0; tries < 60 && got < 2; tries++) {
      const c = ri(2, W - 12), side = R() < 0.5 ? -1 : 1, w = got ? ri(8, 12) : 4, h = got ? 3 : 3, r = side < 0 ? o.y - h - 3 : o.y + o.h + 3;
      if (tOf(c, r) < frontier(r) + 0.04 || !sandOK(c, r, w, h, 2)) continue;
      buildings.push(Object.assign([c, r, w, h, got ? 2 : 1, got ? 2 : 1], { style: got ? 2 : 1 })); kinds.push(got ? 'motel' : 'gas');
      for (let k = 0; k < 4; k++) props.push({ type: 'car', c: c + ri(-2, w + 1), r: side < 0 ? r + h + 1 : r - 2 });
      got++;
    }
  }
  for (let i = 0, tries = 0; i < 26 && tries < 2000; tries++) {
    const w = ri(3, 6), h = ri(2, 4), c = ri(2, W - 10), r = ri(2, H - 8);
    if (tOf(c, r) < frontier(r) + 0.06 || !sandOK(c, r, w, h, 3)) continue;
    buildings.push(Object.assign([c, r, w, h, 0, 0], { rock: true, sand: true })); kinds.push('dune'); i++;
  }
}
function buried(X) {
  const { seed, W, H, ground, buildings, kinds, props, R, ri } = X;
  const N = vnoise(seed + 21);
  const SANDABLE = new Set([GROUND.road, GROUND.walk, GROUND.park, GROUND.lot, GROUND.yard, GROUND.median, GROUND.island, GROUND.plaza]);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const g = ground[r][c];
    if (!SANDABLE.has(g)) continue;
    if (g === GROUND.park || g === GROUND.median || g === GROUND.island || fbm(N, c / 22, r / 22) > 0.47) ground[r][c] = GROUND.sand;
  }
  for (let i = buildings.length - 1; i >= 0; i--) {
    const b = buildings[i];
    if (kinds[i] === 'monument') { b.sink = 1; continue; }
    if (R() < 0.28) {   // 塌成瓦礫
      for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) ground[r][c] = GROUND.vacant;
      buildings.splice(i, 1); kinds.splice(i, 1); continue;
    }
    if (R() < 0.3 && b[2] >= 3 && b[3] >= 3) b[4] = Math.max(b[4], ri(4, 8));   // 留下來的高樓殘骸（之後再斷頂、半埋）
    if (b[4] >= 3 && R() < 0.4) b[4] = ri(Math.ceil(b[4] * 0.5), b[4] - 1);   // 斷頂
    b.sink = b[4] >= 2 ? ri(0, Math.min(2, b[4] - 1)) : 0;
    const up = b[4] - b.sink;
    if (R() < 0.5 && up >= 2) { const a = R() * Math.PI * 2, k = Math.min(0.2, 1.3 / up) * (0.6 + R() * 0.4); b.lean = [Math.sin(a) * k, Math.cos(a) * k]; }   // 頂端最多偏 1.3 格
    if (R() < 0.6) b.style = 3;
  }
  for (let i = props.length - 1; i >= 0; i--) if (props[i].type === 'tree' ? R() < 0.85 : R() < 0.6) props.splice(i, 1);
  // 沙丘：堆在沙地上（街上也會有，可以打掉）
  const occ = new Uint8Array(W * H);
  for (const b of buildings) for (let r = b[1] - 2; r < b[1] + b[3] + 2; r++) for (let c = b[0] - 2; c < b[0] + b[2] + 2; c++) if (r >= 0 && c >= 0 && r < H && c < W) occ[r * W + c] = 1;
  for (let i = 0, tries = 0; i < 60 && tries < 3000; tries++) {
    const w = ri(3, 6), h = ri(2, 4), c = ri(4, W - 10), r = ri(4, H - 8);
    let ok = true;
    for (let y = r; y < r + h && ok; y++) for (let x = c; x < c + w; x++) if (occ[y * W + x] || ground[y][x] !== GROUND.sand) { ok = false; break; }
    if (!ok) continue;
    buildings.push(Object.assign([c, r, w, h, 0, 0], { rock: true, sand: true })); kinds.push('dune'); i++;
    for (let y = r - 2; y < r + h + 2; y++) for (let x = c - 2; x < c + w + 2; x++) occ[y * W + x] = 1;
  }
}
