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
//     斷頂（2026-12-07 傾斜拿掉了：只有外觀、判定不變，玩家覺得沒意思；buildings.js 的 E.lean 還留著）；街上堆著沙丘（可以打掉）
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
  if (layout === 'grove') return grove(seed, C);
  return strip(seed, C);
}

// ---------- 峽谷 ----------
function canyon(seed, C) {
  if (C.ver >= 4) return braid(seed, C);   // 第四版：辮狀河谷（下面的 braid）；第一～三版照舊
  const K = kit(seed, C, GROUND.cliff), { W, H, R, ri, ground, Z, cx, cy, disc, addB, fits, props } = K;
  const N = vnoise(seed), N2 = vnoise(seed + 17), TAU = Math.PI * 2, V2 = C.ver >= 2, R2 = rng(seed * 101 + 7), V3 = C.ver >= 3, R3 = rng(seed * 131 + 7);
  const A1 = 12 + R() * 10, L1 = 150 + R() * 80, p1 = R() * 7, A2 = 4 + R() * 5, L2 = 55 + R() * 30, p2 = R() * 7;
  const yc = c => cy + A1 * Math.sin(c / L1 * TAU + p1) + A2 * Math.sin(c / L2 * TAU + p2);
  const hw = c => 26 + 14 * N(c / 45, 3.3);   // 主谷半寬 26～40（寬 52～80）
  const nS = V2 ? 2 + Math.floor(R2() * 3) : 3 + (R() < 0.5 ? 1 : 0), sides = [];   // 第二版：支谷 2～4 條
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
  const nB = V2 ? 4 + Math.floor(R2() * 6) : 9;   // 第二版：孤峰 4～9 座，第一座是大方山（半徑 12～16）
  for (let k = 0, tries = 0; k < nB && tries < 400; tries++) {
    const x = Z.x0 + 10 + R() * (C.zoneW - 20), y = Z.y0 + 10 + R() * (C.zoneH - 20), rm = V2 && !k && tries < 200 ? 12 + R() * 4 : 3 + R() * 6;
    if (!clearFor(x, y, rm)) continue;
    buttes.push({ x, y, rm }); k++;
  }
  for (const o of buttes) disc(o.x, o.y, o.rm, GROUND.cliff, ROCKY, (a, b) => (N2(a / 4, b / 4) - 0.5) * 3);
  // 乾河床（沙）、土路
  const ROCKSAND = new Set([GROUND.rock, GROUND.sand]);
  // 第二版（評審：谷太直，200 格的射線、整條谷一覽無遺）：
  //   橫嶺：作戰區域 1/3、2/3 的地方，從兩邊谷壁輪流伸出一道 8～12 厚的懸崖，只留 14～20 格的缺口 → 谷變成之字形的三間「房間」
  //   岩鰭：谷中間 10～14 片斜的懸崖片（2.5 × 6～12，跟谷的方向差 ±30°）→ 打不壞的掩護
  //   土路從缺口穿過去（下面的 trackY）
  const ridges = [];
  if (V2) {
    for (const f of [0.33, 0.66]) {
      let xr = Z.x0 + C.zoneW * (f + (R2() - 0.5) * 0.1);
      const t = 8 + R2() * 4, g = 14 + R2() * 6;
      for (let n = 0; n < 6 && sides.some(s => Math.abs(xr - s.xc(yc(xr) + s.dir * hw(xr))) < t / 2 + s.w + 5); n++) xr += 9 * (f < 0.5 ? -1 : 1);
      const sd = (ridges.length ? -ridges[0].sd : (R2() < 0.5 ? -1 : 1));
      // 第三版（評審：缺口是唯一的路）：靠另一邊的谷壁再開第二個缺口（10～14 格），兩個缺口中間至少留 20 格的岩柱
      let g2 = V3 ? Math.min(10 + R3() * 4, 2 * hw(xr) - g - 20) : 0;
      if (g2 < 8) g2 = 0;
      ridges.push({ x: xr, t, g, sd, g2 });
    }
    for (const q of ridges) for (let r = 1; r < H - 1; r++) for (let c = Math.floor(q.x - q.t / 2 - 3); c <= q.x + q.t / 2 + 3; c++) {
      if (!K.inMap(c, r) || Math.abs(c + 0.5 - q.x) > q.t / 2 + (N2(c / 3, r / 3) - 0.5) * 3) continue;
      const d = r + 0.5 - yc(c), w = hw(c);
      if (Math.abs(d) > w + 14) continue;
      if (q.g2 && (q.sd > 0 ? d >= w - q.g2 : d <= -w + q.g2)) continue;   // 第三版的第二個缺口
      if (q.sd > 0 ? d > -w + q.g : d < w - q.g) ground[r][c] = GROUND.cliff;   // 缺口在另一邊的谷壁旁
    }
  }
  // 土路：第一版靠谷的一邊；第二版跟著橫嶺的缺口左右換邊
  const gapY = q => -q.sd * (hw(q.x) - q.g / 2);
  const trackOff = c => {
    if (!ridges.length) return -hw(c) * 0.4;
    if (c <= ridges[0].x) return gapY(ridges[0]);
    if (c >= ridges[1].x) return gapY(ridges[1]);
    const u = (c - ridges[0].x) / (ridges[1].x - ridges[0].x), e = u * u * (3 - 2 * u);
    return gapY(ridges[0]) * (1 - e) + gapY(ridges[1]) * e;
  };
  const trackY = c => yc(c) + trackOff(c) + 2 * Math.sin(c / 23 + p1);
  if (V2) {
    const fins = [];
    for (let i = 0, n = 10 + Math.floor(R2() * 5), tries = 0; i < n && tries < 600; tries++) {
      const x = Z.x0 + 12 + R2() * (C.zoneW - 24), y = yc(x) + (R2() - 0.5) * 1.2 * hw(x), len = 6 + R2() * 6, a = (R2() - 0.5) * 2 * Math.PI / 6;
      const dx = Math.cos(a) * len / 2, dy = Math.sin(a) * len / 2;
      if (fins.some(o => Math.hypot(o.x - x, o.y - y) < (V3 ? 12 : 18)) || ridges.some(q => Math.abs(q.x - x) < q.t / 2 + len / 2 + 8) || buttes.some(o => Math.hypot(o.x - x, o.y - y) < o.rm + len / 2 + 9)) continue;
      if (Math.abs(trackY(x) - y) < 7 || Math.abs(trackY(x + dx) - (y + dy)) < 6 || Math.abs(trackY(x - dx) - (y - dy)) < 6) continue;
      let ok = true;
      for (let k = 0; k < 16 && ok; k++) { const cc = Math.round(x + Math.sin(k / 16 * TAU) * (len / 2 + (V3 ? 4 : 6))), rr = Math.round(y + Math.cos(k / 16 * TAU) * (len / 2 + (V3 ? 4 : 6))); if (!K.inMap(cc, rr) || ground[rr][cc] !== GROUND.rock) ok = false; }
      if (!ok) continue;
      fins.push({ x, y }); i++;
      K.line(x - dx, y - dy, x + dx, y + dy, 2.5, GROUND.cliff, ROCKY);
    }
  }
  // 第三版：同一邊相鄰的兩條支谷，用一條 9 格寬的山徑接起來（谷壁外面 16 格）→ 死路變成繞側翼的路
  if (V3) for (let k = 0; k + 2 < sides.length; k++) {
    const a = sides[k], b = sides[k + 2], xm = (a.xc(yc(cx)) + b.xc(yc(cx))) / 2;
    let ry = yc(xm) + a.dir * (hw(xm) + 16);
    ry = Math.max(Z.y0 + 8, Math.min(Z.y1 - 8, ry));
    K.line(a.xc(ry), ry, b.xc(ry), ry, 9, GROUND.rock, new Set([GROUND.cliff]));
  }
  for (let c = 1; c < W - 1; c++) {
    const y = yc(c), w = hw(c), sy = y + w * 0.3 * Math.sin(c / 70 + p2), ty = V2 ? trackY(c) : y - w * 0.4 + 2 * Math.sin(c / 23 + p1);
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
  // 第二版：盆地中間、支谷谷口各一塊平地（據點 / 目標的候選；第一版只有兩個營地）；出發點在主谷的一頭（土路上）
  let startAt;
  if (V2) {
    const FLAT = new Set([GROUND.rock, GROUND.sand, GROUND.track]);
    const flat = (x, y, rad) => { const c = Math.round(x), r = Math.round(y); if (!K.inMap(c, r) || !FLAT.has(ground[r][c]) || K.occ[r * W + c]) return; K.clearOn((a, b) => Math.hypot(a + 0.5 - x, b + 0.5 - y) < rad + 1.5); disc(x, y, rad, GROUND.plaza, FLAT); plazas++; };
    for (const b of basins) flat(b.x, b.y, 5.5);
    for (const s of sides) { const x0 = s.xc(yc(cx)), y = yc(x0) + s.dir * (V3 ? hw(x0) - 12 : hw(x0) + 6); flat(V3 ? x0 : s.xc(y), y, 4.5); }   // 第三版：往主谷裡面移 12 格（不是死路的盡頭）
    const x = R2() < 0.5 ? Z.x0 + 16 : Z.x1 - 16;
    startAt = [Math.round(x), Math.round(trackY(x))];
  }
  // 第三版（評審：一半以上的空地 8 格內沒有掩護）：據點和橫嶺缺口附近 10 群大石頭（每群 3～5 塊）
  if (V3) {
    const anchors = [];
    for (let r = Z.y0; r < Z.y1; r += 3) for (let c = Z.x0; c < Z.x1; c += 3) if (ground[r][c] === GROUND.plaza) anchors.push([c, r]);
    for (const q of ridges) { anchors.push([q.x, yc(q.x) + gapY(q)]); if (q.g2) anchors.push([q.x, yc(q.x) + q.sd * (hw(q.x) - q.g2 / 2)]); }
    for (let n = 0, t = 0; n < 10 && t < 200 && anchors.length; t++) {
      const [ax, ay] = anchors[Math.floor(R3() * anchors.length)], a = R3() * TAU, d = 8 + R3() * 12, x = ax + Math.cos(a) * d, y = ay + Math.sin(a) * d;
      let got = 0;
      for (let k = 0, m = 3 + Math.floor(R3() * 3); k < 30 && got < m; k++) {
        const w = 2 + Math.floor(R3() * 2), h = 2 + Math.floor(R3() * 2), bx = Math.round(x + (R3() - 0.5) * 10), by = Math.round(y + (R3() - 0.5) * 10);
        if (bx < Z.x0 + 2 || by < Z.y0 + 2 || bx > Z.x1 - 4 || by > Z.y1 - 4 || !fits(bx, by, w, h, ROCKSAND, 1) || nearCliff(bx, by, w, h, 2)) continue;
        addB([bx, by, w, h, 0, 0], 'boulder'); got++;
      }
      if (got) n++;
    }
  }
  // 入口記號：主谷的土路兩頭、支谷的土路
  for (const x of [Z.x0, Z.x1]) stubH(K, x, yc(x), 16);   // 寬 8 以上：入口照兩線道算兩個（主谷寬，兩個入口隔 8 格）
  for (const s of sides) { const r = s.dir > 0 ? Z.y1 : Z.y0; stubV(K, r, s.xc(r), 8); }
  return done(K, 'canyon', { plazas, ...(startAt ? { startAt } : {}) });
}

// ---------- 峽谷第四版：辮狀河谷（2026-12-07，docs/CANYON_PROPOSAL.md 提案 B）----------
// 跟前三版相反：作戰區域先挖一整片谷底（外圈留 12～20 格的谷壁），再把方山「放回去」→ 移動是「繞島」不是「過門」
//   谷壁：上下左右一圈 12～20 格（提案 12～25；薄一點可走地才夠），邊緣是低頻雜訊（不挖小凹口）+ 幾個往內凸的岩嘴；
//     左右兩頭各一個主谷的谷口（寬 40～52，接到地圖外面的谷）
//   支流谷（U 形）：上下各一座貼著谷壁的大方山，跟谷壁之間留 16～22 格 → 兩頭都接回主谷；U 的頂點旁邊一道 10 格寬的隘道穿過谷壁（增援的入口）
//   主谷裡：大方山 1～3 座（長 26～40 × 寬 14～20，豆子形，順著谷 ±25°）、盆地 1～2 個（直徑 50～70，中間一座中方山）、
//     中方山（半徑 6～10，大多順著谷拉長）、孤峰 / 石柱（半徑 2～4）、岩鰭；「邊到邊 ≥ 13 格」（3 × 3 機體 + 側移，也不算隘口；
//     補掩護 / 斷線 / 修門的石柱放寬到 10.5～11.5），位置用「最空的地方先放」（每次抽一批點，挑離懸崖最遠的）→ 間隔自然落在 13～22
//   斷線：> 80 格的視線在中段最空的地方補一根石柱（最多 3 輪）；據點看得到 90 格以上的方向也補
//   修門：每 3 格一條切線（左右 / 上下），段數不夠 → 補石柱 / 貼著方山長鼓包 / 從谷壁伸岩嘴；站得下的段加起來 < 64 格 → 拿掉切線上最小的一座
//   據點（廣場）：主營地（大方山腳下，工寮 5～8 間）、盆地（中方山旁邊）、支流谷的兩個口（小營地）→ ≥ 4 個，彼此 ≥ 48
//   乾河床：從一頭的谷口走到另一頭、離懸崖最遠的一條路（辮子裡最寬的一股）；土路：谷口 → 主營地 → 盆地 → 另一頭的谷口，隘道各接一條支線
//   大石頭：每座大方山兩頭各一群 + 谷底零散（離懸崖 ≥ 5，不塞進缺口）
function braid(seed, C) {
  const K = kit(seed, C, GROUND.cliff), { W, H, R, ri, ground, Z, cy, disc, addB, fits, props, inMap } = K;
  const N = vnoise(seed + 7), N2 = vnoise(seed + 29), TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sm = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const inZ = (c, r) => c >= Z.x0 && r >= Z.y0 && c < Z.x1 && r < Z.y1;
  const CL = GROUND.cliff, RK = GROUND.rock;
  // 1. 谷壁和谷口
  const A = 4 + R() * 4, L = 140 + R() * 80, p = R() * TAU, mU = c => A * Math.sin(c / L * TAU + p);
  const tT = c => clamp(13.5 + mU(c) + (N(c / 16, 1.3) - 0.5) * 10, 12, 20), tB = c => clamp(13.5 - mU(c) + (N(c / 16, 7.7) - 0.5) * 10, 12, 20);
  const tL = r => clamp(13.5 + (N(2.1, r / 16) - 0.5) * 10, 12, 20), tR = r => clamp(13.5 + (N(5.3, r / 16) - 0.5) * 10, 12, 20);
  const yMid = c => (Z.y0 + tT(c) + Z.y1 - tB(c)) / 2;
  const mouths = [Z.x0, Z.x1].map(x => ({ x, y: yMid(x) + (R() - 0.5) * 30, h: 20 + R() * 6, bend: R() < 0.5 ? -1 : 1 }));
  const rough = (c, r) => (N2(c / 8, r / 8) - 0.5) * 3, RC = 22;
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    const e = rough(c, r);
    if (inZ(c, r)) {
      const [ml, mr] = mouths, fl = sm((Math.abs(r - ml.y) - ml.h) / 10), fr = sm((Math.abs(r - mr.y) - mr.h) / 10);
      const eT = r - Z.y0 - tT(c) - e, eB = Z.y1 - 1 - r - tB(c) - e, eL = c - Z.x0 - tL(r) * fl - e, eR = Z.x1 - 1 - c - tR(r) * fr - e;
      const corner = (a, b) => a < RC && b < RC && Math.hypot(RC - a, RC - b) > RC;   // 四個角磨圓（半徑 RC）：角落不留死角
      if (eT > 0 && eB > 0 && eL > 0 && eR > 0 && !corner(eT, eL) && !corner(eT, eR) && !corner(eB, eL) && !corner(eB, eR)) ground[r][c] = RK;
    } else if (r > Z.y0 && r < Z.y1 - 1) {   // 作戰區域外面：谷口接著的谷（背景），出去之後馬上轉彎（從谷口看不穿到地圖外面）
      const m = c < Z.x0 ? mouths[0] : c >= Z.x1 ? mouths[1] : null, d = c < Z.x0 ? Z.x0 - c : c - Z.x1;
      if (m && Math.abs(r - m.y - m.bend * Math.min(60, 0.03 * d * d)) < m.h + e * 1.5) ground[r][c] = RK;
    }
  }
  // 距離場：每格到最近懸崖的距離（倒角距離，8 鄰格）
  const dO = new Float32Array(W * H);
  const calcD = () => {
    for (let i = 0; i < W * H; i++) { const c = i % W, r = (i - c) / W; dO[i] = c < 1 || r < 1 || c > W - 2 || r > H - 2 || ground[r][c] === CL ? 0 : 99; }
    for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) { const i = r * W + c; dO[i] = Math.min(dO[i], dO[i - 1] + 1, dO[i - W] + 1, dO[i - W - 1] + 1.414, dO[i - W + 1] + 1.414); }
    for (let r = H - 2; r >= 1; r--) for (let c = W - 2; c >= 1; c--) { const i = r * W + c; dO[i] = Math.min(dO[i], dO[i + 1] + 1, dO[i + W] + 1, dO[i + W + 1] + 1.414, dO[i + W - 1] + 1.414); }
  };
  // 不能長方山的地方：hard（出發點、谷口、隘道、支流谷、據點）、soft（盆地：只放盆地那座中方山和斷線的石柱）
  const hard = new Uint8Array(W * H), soft = new Uint8Array(W * H), keep = new Uint8Array(W * H), own = new Int16Array(W * H);   // keep：連修門的石柱也不放（谷口、出發點、隘道、據點）
  const mark = (M, x, y, rad) => { for (let r = Math.floor(y - rad); r <= y + rad; r++) for (let c = Math.floor(x - rad); c <= x + rad; c++) if (inMap(c, r) && Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad) M[r * W + c] = 1; };
  for (const m of mouths) for (let r = Math.floor(m.y - m.h - 2); r <= m.y + m.h + 2; r++) for (let c = m.x - 14; c <= m.x + 14; c++) if (inMap(c, r)) hard[r * W + c] = keep[r * W + c] = 1;   // 谷口不長方山
  const sd0 = R() < 0.5 ? 0 : 1, start = { x: sd0 ? Z.x1 - 18 : Z.x0 + 18, y: mouths[sd0].y };
  mark(hard, start.x, start.y, 12); mark(keep, start.x, start.y, 8);
  // 形狀：幾個圓的聯集（邊緣加雜訊）
  const blob = (parts, amp) => {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const [x, y, rd] of parts) { x0 = Math.min(x0, x - rd); x1 = Math.max(x1, x + rd); y0 = Math.min(y0, y - rd); y1 = Math.max(y1, y + rd); }
    const out = [];
    for (let r = Math.floor(y0 - 2); r <= y1 + 2; r++) for (let c = Math.floor(x0 - 2); c <= x1 + 2; c++) {
      if (!inMap(c, r)) continue;
      let d = 1e9; for (const [x, y, rd] of parts) d = Math.min(d, Math.hypot(c + 0.5 - x, r + 0.5 - y) - rd);
      if (d < (N2(c / 4, r / 4) - 0.5) * amp) out.push(r * W + c);
    }
    return out;
  };
  // 豆子形：沿著一段微彎的線排圓（bend = 中間往旁邊偏幾格；凹口很淺，不會變口袋）
  const bean = (x, y, a, len, wid, bend = 0) => {
    const ux = Math.cos(a), uy = Math.sin(a), half = Math.max(0, (len - wid) / 2), n = Math.max(1, Math.ceil(len / 2)), parts = [];
    for (let k = 0; k <= n; k++) { const t = k / n * 2 - 1, o = bend * (1 - t * t); parts.push([x + ux * half * t - uy * o, y + uy * half * t + ux * o, wid / 2 * (1 - 0.25 * t * t)]); }
    return parts;
  };
  const mesas = [];   // { id, x, y, kind: 'rim' | 'big' | 'mid' | 'pillar' | 'fin' | 'plug', cells, len, a }
  const fitsM = (cells, gap, okSoft) => {
    if (cells.length < 4) return false;
    for (const i of cells) { const c = i % W, r = (i - c) / W; if (!inZ(c, r) || c < Z.x0 + 3 || r < Z.y0 + 3 || c > Z.x1 - 4 || r > Z.y1 - 4 || (okSoft === 2 ? keep[i] : hard[i] || (soft[i] && !okSoft)) || dO[i] < gap) return false; }
    return true;
  };
  const stamp = (cells, info) => { const id = mesas.length + 1; for (const i of cells) { ground[(i - i % W) / W][i % W] = CL; own[i] = id; } mesas.push({ id, cells, ...info }); calcD(); return mesas[id - 1]; };
  const unstamp = m => { for (const i of m.cells) if (own[i] === m.id) { ground[(i - i % W) / W][i % W] = RK; own[i] = 0; } m.gone = true; calcD(); };
  const place = (parts, amp, gap, info, okSoft = false) => { const cells = blob(parts, amp); return fitsM(cells, gap, okSoft) ? stamp(cells, info) : null; };
  // 2. 隘道（上下各一道，10 格寬，穿過谷壁到作戰區域外面）和支流谷的大方山
  calcD();
  const GAP = 13, FILL = 13, PLUG = 80, passes = [], halves = R() < 0.5 ? [0, 1] : [1, 0];
  for (const [k, top] of [[0, true], [1, false]]) {
    const h = halves[k];   // 上面的在左半邊、下面的在右半邊（或反過來）
    for (let t = 0; t < 80; t++) {
      const x = Z.x0 + C.zoneW * (h ? 0.55 + R() * 0.25 : 0.2 + R() * 0.25), rim = top ? Z.y0 + tT(x) : Z.y1 - tB(x);
      const len = 32 + R() * 10, wid = 14 + R() * 4, ch = 16 + R() * 6, a = (R() - 0.5) * 0.2;
      const y = top ? rim + ch + wid / 2 : rim - ch - wid / 2;
      const m = place(bean(x, y, a, len, wid, (top ? -1 : 1) * R() * 3), 2.5, ch - 1, { kind: 'rim', x, y, len, wid, a, top });
      if (!m) continue;
      // 支流谷不長別的方山；隘道從谷壁外面挖進來（U 的頂點）
      for (let r = Z.y0; r < Z.y1; r++) for (let c = Math.floor(x - len / 2 - 6); c <= x + len / 2 + 6; c++) if (inZ(c, r) && (top ? r < y : r > y) && ground[r][c] === RK) hard[r * W + c] = 1;
      const px = x + (R() - 0.5) * len * 0.4, e0 = top ? Z.y0 - 14 : Z.y1 + 14, e1 = top ? rim + ch * 0.6 : rim - ch * 0.6;
      K.line(px, e0, px, e1, 10, RK, new Set([CL]));
      mark(hard, px, e1, 8); mark(keep, px, e1, 8);
      passes.push({ x: px, top, m });
      break;
    }
  }
  // 2b. 谷壁往內凸的岩嘴（上下各 2～3 個、左右各 1～2 個，長 14～22、寬 8～12，彼此 ≥ 50）：貼牆的長視線斷掉、靠牆的切線也有幾條路，凹進去的地方夠寬（不是口袋）
  calcD();
  const spurs = [];
  for (const side of [0, 1, 2, 3]) {   // 0 上 1 下 2 左 3 右
    const horiz = side < 2, n = horiz ? ri(2, 3) : ri(1, 2);
    for (let k = 0, t = 0; k < n && t < 60; t++) {
      const u = horiz ? Z.x0 + 32 + R() * (C.zoneW - 64) : Z.y0 + 30 + R() * (C.zoneH - 60);
      if (!horiz && mouths.some(m => (side === 2) === (m.x === Z.x0) && Math.abs(u - m.y) < m.h + 14)) continue;
      const e = side === 0 ? Z.y0 + tT(u) : side === 1 ? Z.y1 - tB(u) : side === 2 ? Z.x0 + tL(u) : Z.x1 - tR(u);
      const x = horiz ? u : e, y = horiz ? e : u;
      if (spurs.some(o => Math.hypot(o.x - x, o.y - y) < 50)) continue;
      const nx = side === 2 ? 1 : side === 3 ? -1 : 0, ny = side === 0 ? 1 : side === 1 ? -1 : 0, len = 14 + R() * 8, wid = 8 + R() * 4, a = Math.atan2(ny, nx) + (R() - 0.5) * 0.7;
      const cells = blob(bean(x + Math.cos(a) * (len / 2 - 3), y + Math.sin(a) * (len / 2 - 3), a, len + 6, wid), 2).filter(i => inZ(i % W, (i - i % W) / W) && ground[(i - i % W) / W][i % W] !== CL);
      if (cells.some(i => hard[i]) || cells.some(i => { for (let yy = -10; yy <= 10; yy++) for (let xx = -10; xx <= 10; xx++) if (own[i + yy * W + xx] && xx * xx + yy * yy < 144) return true; return false; })) continue;   // 支流谷、隘道不長；離支流谷的方山 ≥ 12
      for (const i of cells) ground[(i - i % W) / W][i % W] = CL;
      spurs.push({ x, y }); k++;
    }
  }
  calcD();
  // 3. 主谷的大方山（1～3 座，大約在 1/3、2/3 的地方 → 看不穿的「三間房」，但到處繞得過去）
  const nBig = ri(1, 3);
  for (let k = 0, t = 0; k < nBig && t < 300; t++) {
    const f = nBig === 1 ? 0.35 + R() * 0.3 : (k + 0.5) / nBig + (R() - 0.5) * 0.15;
    const x = Z.x0 + C.zoneW * f, y = yMid(x) + (R() - 0.5) * 50, len = 26 + R() * 14, wid = 14 + R() * 6, a = (R() - 0.5) * 2 * 0.44;
    if (place(bean(x, y, a, len, wid, (R() - 0.5) * 5), 2.5, GAP, { kind: 'big', x, y, len, wid, a })) k++;
  }
  // 4. 盆地（1～2 個，半徑 25～35）：主谷裡最空的地方；中間一座中方山，盆地裡其他方山不長（斷線的石柱可以）
  const basins = [];
  for (let k = 0, n = ri(1, 2); k < n; k++) {
    let best = null;
    for (let t = 0; t < 400; t++) {
      const x = Z.x0 + 30 + R() * (C.zoneW - 60), y = Z.y0 + 40 + R() * (C.zoneH - 80), i = Math.floor(y) * W + Math.floor(x);
      if (hard[i] || dO[i] < 20 || basins.some(b => Math.hypot(b.x - x, b.y - y) < 70) || Math.hypot(start.x - x, start.y - y) < 45) continue;
      const s = dO[i] + R() * 4; if (!best || s > best.s) best = { x, y, s };
    }
    if (!best) break;
    const rad = clamp(best.s, 25, 35), b = { x: best.x, y: best.y, rad };
    const a = R() * TAU, m = place(bean(b.x + Math.cos(a) * 3, b.y + Math.sin(a) * 3, R() * TAU, 13 + R() * 5, 11 + R() * 3), 2, GAP, { kind: 'mid', x: b.x, y: b.y });
    if (m) { b.m = m; basins.push(b); mark(soft, b.x, b.y, rad); }
  }
  // 5. 據點：主營地（大方山腳下）、盆地（中方山旁邊 12 格）、支流谷的口（小營地）；彼此 ≥ 50，離最近的方山 8～16
  const sites = [];
  const freeFor = (x, y, rad) => { const i = Math.floor(y) * W + Math.floor(x); return inZ(Math.floor(x), Math.floor(y)) && !hard[i] && dO[i] >= rad; };
  const appr = (x, y) => { let n = 0; for (let s = 0; s < 8; s++) { let ok = false; for (const off of [-0.25, 0, 0.25]) { const a = (s + 0.5 + off) / 8 * TAU; let t = 0.5; for (; t <= 18; t += 0.5) if (ground[Math.floor(y + Math.cos(a) * t)][Math.floor(x + Math.sin(a) * t)] === CL) break; if (t > 18) { ok = true; break; } } if (ok) n++; } return n; };   // tactics.js siteScore 的 approaches（只看懸崖）
  const putSite = (cands, kind, rad, tries = 60) => {
    for (const [x, y] of cands.slice(0, tries)) {
      if (!freeFor(x, y, 8) || appr(x, y) < 6 || Math.min(x - Z.x0, Z.x1 - x) < 40 && Math.min(y - Z.y0, Z.y1 - y) < 40 || sites.some(s => Math.hypot(s.x - x, s.y - y) < 50) || Math.hypot(start.x - x, start.y - y) < 30) continue;
      const s = { x, y, kind, rad }; sites.push(s); mark(hard, x, y, rad); mark(keep, x, y, 10); return s;
    }
    return null;
  };
  const around = (m, d0, d1, n = 60) => { const out = []; for (let t = 0; t < n; t++) { const a = R() * TAU, d = d0 + R() * (d1 - d0); out.push([m.x + Math.cos(a) * d, m.y + Math.sin(a) * d]); } return out.filter(([x, y]) => { const i = Math.floor(y) * W + Math.floor(x); return dO[i] >= 9 && dO[i] <= 14; }); };
  const bigs = mesas.filter(m => m.kind === 'big');
  for (const m of bigs.slice().sort(() => R() - 0.5)) if (putSite(around(m, m.len / 2, m.len / 2 + 14, 120), 'camp', 15)) break;
  for (const b of basins) putSite(around(b.m, 10, 22), 'basin', 12);
  for (const q of passes) {   // 支流谷的兩個口挑一個
    const m = q.m, ux = Math.cos(m.a), uy = Math.sin(m.a), ends = [1, -1].map(s => [m.x + ux * s * (m.len / 2 + 10), m.y + uy * s * (m.len / 2 + 10) + (q.top ? -1 : 1) * 4]);
    const cands = []; for (const [ex, ey] of ends.sort(() => R() - 0.5)) for (let t = 0; t < 20; t++) cands.push([ex + (R() - 0.5) * 10, ey + (R() - 0.5) * 10]);
    putSite(cands, 'outpost', 12);
  }
  if (!sites.some(s => s.kind === 'camp')) for (const m of mesas.filter(o => o.kind === 'rim')) if (putSite(around(m, m.len / 2, m.len / 2 + 14, 120), 'camp', 15)) break;
  for (let t = 0; t < 4 && sites.length < 5; t++) {   // 不夠 5 個：主谷裡空的地方補
    const c = []; for (let j = 0; j < 80; j++) c.push([Z.x0 + 25 + R() * (C.zoneW - 50), Z.y0 + 30 + R() * (C.zoneH - 60)]);
    putSite(c.filter(([x, y]) => dO[Math.floor(y) * W + Math.floor(x)] >= 10), 'outpost', 12);
  }
  // 6. 中方山、岩鰭、孤峰：每次抽一批點，挑最空的（離懸崖最遠）→ 藍噪聲
  const spot = (n, need, inSoft = 0) => { let best = null; for (let t = 0; t < n; t++) { const x = Z.x0 + 8 + R() * (C.zoneW - 16), y = Z.y0 + 8 + R() * (C.zoneH - 16), i = Math.floor(y) * W + Math.floor(x); if (hard[i] || (soft[i] && !inSoft) || dO[i] < need + (soft[i] ? inSoft : 0)) continue; const s = dO[i] + R() * 6; if (!best || s > best[0]) best = [s, x, y]; } return best; };
  for (let k = 0, n = ri(8, 11), t = 0; k < n && t < 300; t++) {   // 中方山：大多順著谷（±25°）拉長 → 一股一股的河道
    const rad = 6 + R() * 4, b = spot(40, rad + GAP); if (!b) continue;
    const e = 1.2 + R() * 0.6, a = R() < 0.75 ? (R() - 0.5) * 0.88 : R() * TAU;
    if (place(bean(b[1], b[2], a, rad * 2 * e, rad * 2 / e * 1.1, (R() - 0.5) * 3), 2, GAP, { kind: 'mid', x: b[1], y: b[2], a, len: rad * 2 * e })) k++;
  }
  for (let k = 0, n = ri(6, 9), t = 0; k < n && t < 200; t++) {   // 岩鰭（2.5 × 6～12）
    const len = 6 + R() * 6, b = spot(30, len / 2 + GAP); if (!b) continue;
    const a = (R() - 0.5) * 2 * Math.PI / 5, dx = Math.cos(a) * len / 2, dy = Math.sin(a) * len / 2, parts = [];
    for (let s = 0; s <= 8; s++) parts.push([b[1] - dx + dx * s / 4, b[2] - dy + dy * s / 4, 1.4]);
    if (place(parts, 0.8, GAP, { kind: 'fin', x: b[1], y: b[2] })) k++;
  }
  for (let k = 0, n = ri(10, 14), t = 0; k < n && t < 300; t++) {
    const rad = 2 + R() * 2, b = spot(30, rad + GAP); if (!b) continue;
    if (place([[b[1], b[2], rad]], 1.5, GAP, { kind: 'pillar', x: b[1], y: b[2] })) k++;
  }
  // 6b. 掩護：還有離懸崖 ≥ FILL 格的空地 → 最空的地方再補石柱（半徑 2～3），直到沒有
  for (let t = 0, miss = 0; t < 300 && miss < 25; t++) {
    const rad = 2 + R(), b = spot(80, FILL + rad, 3); if (!b) { miss++; continue; }   // 盆地裡也補，但留空一點（再多 3 格）
    place([[b[1], b[2], rad]], 1.2, 11, { kind: 'pillar', x: b[1], y: b[2] }, true);
  }
  // 7. 斷線：每 4 格一點、16 個方向，> PLUG 格的視線在中段最空的地方補一根石柱（盆地裡可以），最多 3 輪
  for (let round = 0; round < 3; round++) {
    const lines = [];
    for (let r = Z.y0 + 2; r < Z.y1 - 2; r += 4) for (let c = Z.x0 + 2; c < Z.x1 - 2; c += 4) {
      if (dO[r * W + c] < 2) continue;
      for (let k = 0; k < 16; k++) {
        const a = k / 16 * TAU, dx = Math.cos(a), dy = Math.sin(a);
        let t = 0.5; for (; t < 150; t += 0.5) { const cc = Math.floor(c + 0.5 + dx * t), rr = Math.floor(r + 0.5 + dy * t); if (!inZ(cc, rr) || ground[rr][cc] === CL) break; }
        if (t > PLUG) lines.push({ x: c + 0.5, y: r + 0.5, dx, dy, t });
      }
    }
    if (!lines.length) break;
    lines.sort((a, b) => b.t - a.t);
    const now = [];
    for (const Ln of lines) {
      if (now.length >= 40) break;
      const mx = Ln.x + Ln.dx * Ln.t / 2, my = Ln.y + Ln.dy * Ln.t / 2;
      if (now.some(q => Math.hypot(q[0] - mx, q[1] - my) < 14)) continue;
      const cand = [];
      for (let f = 0.25; f <= 0.75; f += 2 / Ln.t) for (const s of [0, 2, -2]) {
        const x = Ln.x + Ln.dx * Ln.t * f - Ln.dy * s, y = Ln.y + Ln.dy * Ln.t * f + Ln.dx * s, i = Math.floor(y) * W + Math.floor(x);
        if (inZ(Math.floor(x), Math.floor(y)) && !hard[i] && dO[i] >= 14) cand.push([dO[i] - Math.abs(f - 0.5) * 8, x, y]);
      }
      cand.sort((a, b) => b[0] - a[0]);
      let ok = false;
      for (const [, x, y] of cand.slice(0, 6)) if (place([[x, y, 2 + R() * 0.8]], 1.2, 11.5, { kind: 'plug', x, y }, true)) { ok = true; break; }
      now.push([mx, my]);
      if (!ok) continue;
    }
  }
  // 7a. 據點往外 32 個方向：看得到 90 格以上的（tactics.js siteScore 的 lane90）在線上補一根石柱
  for (const o of sites) for (let k = 0; k < 32; k++) {
    const dx = Math.cos(k / 32 * TAU), dy = Math.sin(k / 32 * TAU);
    let t = 0.5; for (; t < 90; t += 0.5) { const c = Math.floor(o.x + dx * t), r = Math.floor(o.y + dy * t); if (!inMap(c, r) || ground[r][c] === CL) break; }
    if (t < 90) continue;
    const cand = [];
    for (let f = 16; f <= 80; f++) for (const s of [0, 1, -1]) { const x = o.x + dx * f - dy * s, y = o.y + dy * f + dx * s, i = Math.floor(y) * W + Math.floor(x); if (inZ(Math.floor(x), Math.floor(y)) && !keep[i] && dO[i] >= 12.5) cand.push([dO[i] - f * 0.03, x, y]); }
    cand.sort((a, b) => b[0] - a[0]);
    for (const [, x, y] of cand.slice(0, 8)) if (place([[x, y, 2 + R() * 0.5]], 1, 10.5, { kind: 'plug', x, y }, 2)) break;
  }
  // 8. 修門（只看離空氣牆 ≥ 30 格的切線，外圈谷壁裡面的不算；tools/citygen/forestcheck.mjs 同一個量法）：
  //   段數不夠（左右 4、上下 3）→ 在夠長的段上補一根石柱 / 貼著方山長鼓包 / 從谷壁伸岩嘴（多一條路）；加起來 < 64 → 拿掉切線上最小的一座方山（大方山、支流谷的不拿）
  //   修不了的線記在 skip（擦著方山邊、夾在兩座方山中間的縱向通道：硬補會變窄縫），最多 160 次
  const ok3 = new Uint8Array(W * H);
  const calcOk = () => { ok3.fill(0); for (let r = Z.y0 + 1; r < Z.y1 - 1; r++) for (let c = Z.x0 + 1; c < Z.x1 - 1; c++) { let f = 1; for (let y = -1; y <= 1 && f; y++) for (let x = -1; x <= 1; x++) if (ground[r + y][c + x] === CL || K.occ[(r + y) * W + c + x]) { f = 0; break; } ok3[r * W + c] = f; } };
  const badLine = (skip = new Set()) => {
    calcOk();
    for (const vert of [true, false]) {
      const nA = vert ? C.zoneW : C.zoneH, nB = vert ? C.zoneH : C.zoneW, at = (a, b) => vert ? (Z.y0 + b) * W + Z.x0 + a : (Z.y0 + a) * W + Z.x0 + b;
      const pre = new Float64Array(nA + 1);
      for (let a = 0; a < nA; a++) { let n = 0; for (let b = 0; b < nB; b++) n += ok3[at(a, b)]; pre[a + 1] = pre[a] + n; }
      for (let a = 30; a < nA - 30; a += 3) {
        if (Math.min(pre[a], pre[nA] - pre[a + 1]) < pre[nA] * 0.05) continue;
        let sw = 0, sn = 0, run = 0;
        const runs = [];
        for (let b = 0; b <= nB; b++) { if (b < nB && ok3[at(a, b)]) run++; else { if (run) { sn++; sw += run + 2; runs.push([(vert ? Z.y0 : Z.x0) + b - run, run]); } run = 0; } }
        if ((sw < 64 || sn < (vert ? 4 : 3)) && !skip.has(`${vert}${(vert ? Z.x0 : Z.y0) + a}`)) return { vert, a: (vert ? Z.x0 : Z.y0) + a, sw, sn, need: vert ? 4 : 3, runs: runs.sort((p, q) => q[1] - p[1]) };
      }
    }
    return null;
  };
  const idOf = i => own[i] || (ground[(i - i % W) / W][i % W] === CL ? -1 : 0);   // 懸崖是哪一座（-1 = 谷壁）
  const attach = (x, y, rad) => {
    const cells = [], near = new Set();
    for (let r = Math.floor(y - rad - 2); r <= y + rad + 2; r++) for (let c = Math.floor(x - rad - 2); c <= x + rad + 2; c++) {
      const d = Math.hypot(c + 0.5 - x, r + 0.5 - y), i = r * W + c;
      if (d < rad && ground[r][c] !== CL) { if (!inZ(c, r) || keep[i]) return false; cells.push(i); }
      else if (d < rad + 1.5 && idOf(i)) near.add(idOf(i));
    }
    if (near.size !== 1 || !cells.length) return false;
    const id = [...near][0];
    for (const i of cells) for (let yy = -10; yy <= 10; yy++) for (let xx = -10; xx <= 10; xx++) { const j = i + yy * W + xx, k = idOf(j); if (k && k !== id && xx * xx + yy * yy < 110) return false; }
    for (const i of cells) { ground[(i - i % W) / W][i % W] = CL; if (id > 0) { own[i] = id; mesas[id - 1].cells.push(i); } }
    calcD(); return true;
  };
  const skip = new Set();
  for (let n = 0; n < 160; n++) {
    const bad = badLine(skip); if (!bad) break;
    if (bad.sn < bad.need && bad.sw >= 64) {   // 修門的石柱：段裡最空的一點（間隔放寬到 10.5 = 機體 3 + 側移；hard 裡也可以，keep 不行）
      let done = false;
      for (const [u0, len] of bad.runs) {
        if (len < 24 || done) continue;
        const cand = [];
        for (let u = u0 + 10; u <= u0 + len - 10; u += 1) for (const dv of [0, -1, 1, -2, 2]) { const x = bad.vert ? bad.a + dv : u, y = bad.vert ? u : bad.a + dv, i = y * W + x; if (!keep[i] && dO[i] >= 13) cand.push([dO[i] - Math.abs(u - u0 - len / 2) * 0.1, x + 0.5, y + 0.5]); }
        cand.sort((p, q) => q[0] - p[0]);
        for (const [, x, y] of cand.slice(0, 8)) if (place([[x, y, 2 + R() * 0.6]], 0.8, 10.5, { kind: 'pillar', x, y }, 2)) { done = true; break; }
      }
      // 切線擦著一座方山（或谷壁）的邊走：在線上貼著那座方山長一個小鼓包（半徑 = 到它的距離 + 1.5），離別的懸崖 ≥ 10.5
      for (const [u0, len] of bad.runs) {
        if (done || len < 24) continue;
        const cand = [];
        for (let u = u0 + 10; u <= u0 + len - 10; u++) { const x = bad.vert ? bad.a : u, y = bad.vert ? u : bad.a, i = y * W + x; if (!keep[i] && dO[i] >= 1.5 && dO[i] <= 4.5) cand.push([-Math.abs(u - u0 - len / 2), x + 0.5, y + 0.5, dO[i]]); }
        cand.sort((p, q) => q[0] - p[0]);
        for (const [, x, y, d] of cand.slice(0, 10)) if (attach(x, y, d + 1.5)) { done = true; break; }
      }
      // 靠牆的切線（離平行的空氣牆 ≤ 48）：從谷壁伸一個岩嘴過來（貼著谷壁，不用留間隔；長 ≤ 26），離別的方山 ≥ 9.5、別的岩嘴 ≥ 40（凹進去的地方不變口袋）
      const lo = bad.vert ? Z.x0 : Z.y0, hi = bad.vert ? Z.x1 : Z.y1, nearLo = bad.a - lo < 48, nearHi = hi - bad.a < 48;
      for (const [u0, len] of bad.runs) {
        if (done || len < 26 || !(nearLo || nearHi)) continue;
        for (let t = 0; t < 6 && !done; t++) {
          const u = Math.round(u0 + 12 + R() * (len - 24)), dir = nearLo ? 1 : -1;
          let e = nearLo ? lo : hi - 1;   // 這一排（列）從空氣牆往裡面找到谷壁的邊
          while (Math.abs(e - bad.a) > 2 && (bad.vert ? ground[u][e] : ground[e][u]) === CL) e += dir;
          const x = bad.vert ? e : u, y = bad.vert ? u : e, L2 = Math.abs(bad.a - e) + 4, wid = 7 + R() * 3, a = bad.vert ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
          if (L2 > 26 || spurs.some(o => Math.hypot(o.x - x, o.y - y) < 40)) continue;
          const cells = blob(bean(x + Math.cos(a) * (L2 / 2 - 2), y + Math.sin(a) * (L2 / 2 - 2), a, L2 + 4, wid), 1.5);
          let ok = true;
          for (const i of cells) {
            const c = i % W, r = (i - c) / W; if (!inZ(c, r) || keep[i]) { ok = false; break; }
            for (let yy = -10; yy <= 10 && ok; yy++) for (let xx = -10; xx <= 10; xx++) if (own[i + yy * W + xx] && xx * xx + yy * yy < 90) { ok = false; break; }
            if (!ok) break;
          }
          if (!ok) continue;
          for (const i of cells) ground[(i - i % W) / W][i % W] = CL;
          spurs.push({ x, y }); calcD(); done = true;
        }
      }
      if (done) continue;
    }
    const on = bad.sw < 64 ? mesas.filter(m => !m.gone && m.kind !== 'rim' && m.kind !== 'big' && m.cells.some(i => Math.abs((bad.vert ? i % W : (i - i % W) / W) - bad.a) <= 1)) : [];
    if (!on.length) { skip.add(`${bad.vert}${bad.a}`); continue; }
    on.sort((a, b) => a.cells.length - b.cells.length);
    unstamp(on[0]);
  }
  // 9. 被懸崖整個圍住、或只有窄縫進得去（3 × 3 機體走不到）的小空地：填成懸崖
  {
    calcOk();
    const comp = new Int32Array(W * H).fill(-1), sizes = [];
    for (let i = 0; i < W * H; i++) {
      if (!ok3[i] || comp[i] >= 0) continue;
      const id = sizes.length, Q = [i]; comp[i] = id;
      for (let h = 0; h < Q.length; h++) for (const d of [1, -1, W, -W]) { const j = Q[h] + d; if (ok3[j] && comp[j] < 0) { comp[j] = id; Q.push(j); } }
      sizes.push(Q.length);
    }
    const big = sizes.indexOf(Math.max(...sizes)), touch = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (comp[i] === big) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) touch[i + y * W + x] = 1;
    for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) if (ground[r][c] === RK && !touch[r * W + c]) ground[r][c] = CL;
    calcD();
  }
  // 10. 地面：廣場、乾河床（離懸崖最遠的一條路）、土路
  const FLAT = new Set([RK, GROUND.sand, GROUND.track]);
  let plazas = 0;
  for (const s of sites) { disc(s.x, s.y, s.kind === 'camp' ? 7 : 5, GROUND.plaza, FLAT); plazas++; }
  // 最短路（8 鄰格）：cost(i) 每格的代價；回傳路上的點
  const route = (a, b, cost) => {
    const dist = new Float64Array(W * H).fill(Infinity), prev = new Int32Array(W * H).fill(-1), s = Math.round(a[1]) * W + Math.round(a[0]), g = Math.round(b[1]) * W + Math.round(b[0]);
    const hp = [], push = e => { hp.push(e); let i = hp.length - 1; while (i) { const q = (i - 1) >> 1; if (hp[q][0] <= e[0]) break; hp[i] = hp[q]; i = q; } hp[i] = e; };
    const pop = () => { const top = hp[0], e = hp.pop(); if (hp.length) { let i = 0; for (;;) { let m = i * 2 + 1; if (m >= hp.length) break; if (m + 1 < hp.length && hp[m + 1][0] < hp[m][0]) m++; if (hp[m][0] >= e[0]) break; hp[i] = hp[m]; i = m; } hp[i] = e; } return top; };
    dist[s] = 0; push([0, s]);
    while (hp.length) {
      const [d, i] = pop(); if (d > dist[i]) continue; if (i === g) break;
      const c = i % W, r = (i - c) / W;
      for (const [x, y, w] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]]) {
        if (!inMap(c + x, r + y)) continue;
        const j = (r + y) * W + c + x; if (ground[r + y][c + x] === CL) continue;
        const nd = d + w * cost(j); if (nd < dist[j]) { dist[j] = nd; prev[j] = i; push([nd, j]); }
      }
    }
    const out = []; for (let i = g; i >= 0 && i !== s; i = prev[i]) out.push([i % W + 0.5, (i - i % W) / W + 0.5]);
    return out.reverse();
  };
  const smooth = P => P.map((_, k) => { let x = 0, y = 0, n = 0; for (let j = Math.max(0, k - 5); j <= Math.min(P.length - 1, k + 5); j++) { x += P[j][0]; y += P[j][1]; n++; } return [x / n, y / n]; });
  const paint = (P, rad, g, only) => { for (const [x, y] of P) for (let r = Math.floor(y - rad); r <= y + rad; r++) for (let c = Math.floor(x - rad); c <= x + rad; c++) if (inMap(c, r) && only.has(ground[r][c]) && Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad) ground[r][c] = g; };
  const [m0, m1] = mouths, ends = [[Z.x0 - 20, m0.y], [Z.x1 + 20, m1.y]];
  const bed = route(ends[0], ends[1], j => 1 + 40 / Math.max(1, dO[j]) ** 1.5);
  paint(smooth(bed), 3.4 + R() * 0.6, GROUND.sand, new Set([RK]));
  const camp = sites.find(s => s.kind === 'camp'), way = [ends[sd0], [start.x, start.y]];
  const mids = [camp, ...sites.filter(s => s.kind === 'basin')].filter(Boolean).sort((a, b) => Math.abs(a.x - start.x) - Math.abs(b.x - start.x));
  for (const s of mids) way.push([s.x, s.y]);
  way.push(ends[1 - sd0]);
  const roadCost = j => 1 + 12 / Math.max(1, dO[j] - 2) + (ground[(j - j % W) / W][j % W] === GROUND.plaza ? 3 : 0);
  const track = [];
  for (let k = 0; k + 1 < way.length; k++) track.push(...route(way[k], way[k + 1], roadCost));
  const TR = new Set([RK, GROUND.sand]);
  paint(smooth(track), 2.5, GROUND.track, TR);
  for (const q of passes) {   // 隘道的支線：從作戰區域外面接到最近的土路
    const e = [q.x, q.top ? Z.y0 - 10 : Z.y1 + 10];
    let best = track[0]; for (const t of track) if (Math.hypot(t[0] - q.x, t[1] - e[1]) < Math.hypot(best[0] - q.x, best[1] - e[1])) best = t;
    paint(smooth(route(e, best, roadCost)), 2, GROUND.track, TR);
  }
  // 11. 建築：主營地的工寮、小營地 2～4 間；大方山兩頭各一群大石頭；谷底零散的大石頭（離懸崖 ≥ 5）
  const ROCKSAND = new Set([RK, GROUND.sand]);
  for (const s of sites) {
    const n = s.kind === 'camp' ? ri(5, 8) : s.kind === 'outpost' ? ri(2, 4) : ri(0, 1);
    for (let i = 0, t = 0; i < n && t < 200; t++) {
      const a = R() * TAU, d = (s.kind === 'camp' ? 9 : 7) + R() * 5, w = ri(3, 5), h = ri(3, 4), bx = Math.round(s.x + Math.sin(a) * d - w / 2), by = Math.round(s.y + Math.cos(a) * d - h / 2);
      if (dO[by * W + bx] >= 4 && dO[(by + h - 1) * W + bx + w - 1] >= 4 && fits(bx, by, w, h, ROCKSAND, 1)) { addB([bx, by, w, h, ri(1, 2), 0], 'shack'); i++; }
    }
  }
  const okB = (x, y, w, h, pad) => { for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (!inZ(c, r) || dO[r * W + c] < pad || hard[r * W + c] && sites.some(s => Math.hypot(s.x - c, s.y - r) < 9)) return false; return true; };
  for (const m of mesas) if (!m.gone && (m.kind === 'big' || m.kind === 'rim')) for (const s of [1, -1]) {
    const ux = Math.cos(m.a), uy = Math.sin(m.a), x = m.x + ux * s * (m.len / 2 + 7), y = m.y + uy * s * (m.len / 2 + 7);
    for (let k = 0, got = 0, n = ri(3, 5); k < 30 && got < n; k++) {
      const w = ri(2, 3), h = ri(2, 3), bx = Math.round(x + (R() - 0.5) * 10), by = Math.round(y + (R() - 0.5) * 10);
      if (okB(bx, by, w, h, 4) && fits(bx, by, w, h, ROCKSAND, 1)) { addB([bx, by, w, h, 0, 0], 'boulder'); got++; }
    }
  }
  for (let i = 0, t = 0; i < 30 && t < 2000; t++) {
    const w = ri(2, 3), h = ri(2, 3), x = ri(Z.x0 + 4, Z.x1 - 6), y = ri(Z.y0 + 4, Z.y1 - 6);
    if (!okB(x, y, w, h, 5) || !fits(x, y, w, h, ROCKSAND, 2)) continue;
    addB([x, y, w, h, 0, 0], 'boulder'); i++;
  }
  // 大石頭把切線堵到不夠寬：拿掉那條線上的大石頭
  for (let n = 0; n < 10; n++) {
    const bad = badLine(); if (!bad) break;
    const k = K.buildings.findIndex((b, j) => K.kinds[j] === 'boulder' && (bad.vert ? bad.a >= b[0] - 2 && bad.a <= b[0] + b[2] + 1 : bad.a >= b[1] - 2 && bad.a <= b[1] + b[3] + 1));
    if (k < 0) break;
    const [bx, by, bw, bh] = K.buildings[k];
    K.clearOn((c, r) => c >= bx && c < bx + bw && r >= by && r < by + bh);
  }
  for (let i = 0; i < 10; i++) { const c = ri(Z.x0, Z.x1), r = ri(Z.y0, Z.y1); if (ground[r][c] === GROUND.track && !K.occ[r * W + c]) props.push({ type: 'car', c, r }); }
  // 入口記號（objectives.js entriesOf；彼此要 > 8 格才算兩個）：主谷兩頭的谷口各 3 個（上中下隔 13 格）、隘道各 1 個 → 8 個
  for (const m of mouths) for (const d of [-13, 0, 13]) stubH(K, m.x, m.y + d, 5);
  for (const q of passes) stubV(K, q.top ? Z.y0 : Z.y1, q.x, 8);
  return done(K, 'canyon', { plazas, startAt: [Math.round(start.x), Math.round(start.y)] });
}

// ---------- 林道 ----------
function forest(seed, C) {
  const K = kit(seed, C, GROUND.woods), { W, H, R, ri, pick, ground, Z, cx, cy, disc, line, addB, fits, props } = K;
  const N = vnoise(seed + 3), TAU = Math.PI * 2, V2 = C.ver >= 2, R2 = rng(seed * 101 + 11), V3 = C.ver >= 3, R3 = rng(seed * 131 + 11);
  // 第三版（評審：疏林占一半的地，敵人隔著疏林看得到 75～80 格；據點只有一個入口；林道是又直又長的線；種子還是很像）：
  //   疏林那圈變窄（3～10 → 2～5 格）、空地都接到最近的兩塊（林道拐一個彎）、角落的空地接到兩條路、支路的位置隨機、灌木叢間隔大一點
  // 第二版（評審：路太直，整條路是一條射擊走廊；空地都是死路；角落是密林，出發點跑掉）：路彎一點、空地之間有林道連起來、
  //   四個角落各挖一塊集結空地、一塊大草原（刻意的長距離戰場）、疏林裡有灌木叢（打得掉的掩護）
  const A = V2 ? 18 + R() * 14 : 10 + R() * 12, L = V2 ? 90 + R() * 50 : 140 + R() * 80, p = R() * 7;
  const yr = c => cy + (R0 - 0.5) * 30 + A * Math.sin(c / L * TAU + p) + 5 * Math.sin(c / 37 + p * 2);
  const R0 = R();
  // 支路：兩條直的貫穿（六個路口通到作戰區域外面 = 六個入口）
  const vx = [Z.x0 + C.zoneW * (0.25 + R() * 0.15), Z.x0 + C.zoneW * (0.6 + R() * 0.15)];
  if (V3) { vx[0] = Z.x0 + C.zoneW * (0.18 + R3() * 0.27); vx[1] = Z.x0 + C.zoneW * (0.55 + R3() * 0.27); }
  const vdir = R() < 0.5 ? -1 : 1, vp = [R() * 7, R() * 7];
  const xr = (k, r) => vx[k] + (V2 ? 12 + k * 4 : 8 + k * 3) * Math.sin(r / (V2 ? 45 + k * 20 : 70 + k * 25) * TAU + vp[k]);
  const ROAD_W = 3;
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    let on = Math.abs(r - yr(c)) < ROAD_W;
    if (!on && Math.abs(c - xr(0, r)) < ROAD_W) on = true;
    if (!on && Math.abs(c - xr(1, r)) < ROAD_W) on = true;
    if (on) ground[r][c] = GROUND.road;
  }
  // 空地：7～10 塊草地，用林道（土路）接到最近的路
  const OPEN = new Set([GROUND.woods]);
  const clear = [], keepOut = [];
  const nearest = (x, y) => [[x, yr(x)], [xr(0, y), y], [xr(1, y), y]].reduce((a, b) => Math.hypot(a[0] - x, a[1] - y) < Math.hypot(b[0] - x, b[1] - y) ? a : b);
  let meadow = null;
  const dog = (x0, y0, x1, y1, w) => {   // 第三版：林道中間拐一個彎（中點往旁邊偏 ±10 格）
    if (!V3) return line(x0, y0, x1, y1, w, GROUND.track, OPEN);
    const L = Math.hypot(x1 - x0, y1 - y0) || 1, k = (R3() - 0.5) * 20, mx = (x0 + x1) / 2 - (y1 - y0) / L * k, my = (y0 + y1) / 2 + (x1 - x0) / L * k;
    line(x0, y0, mx, my, w, GROUND.track, OPEN); line(mx, my, x1, y1, w, GROUND.track, OPEN);
  };
  const near2 = (x, y) => [[x, yr(x)], [xr(0, y), y], [xr(1, y), y]].sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y));
  if (V2) {
    // 四個角落的集結空地（半徑 9，離空氣牆 16 格；出發點就在這裡）+ 一條林道接到最近的路
    for (const [x, y] of [[Z.x0 + 16, Z.y0 + 16], [Z.x1 - 16, Z.y0 + 16], [Z.x0 + 16, Z.y1 - 16], [Z.x1 - 16, Z.y1 - 16]]) {
      disc(x, y, 9, GROUND.park, OPEN, (a, b) => (N(a / 5, b / 5) - 0.5) * 3);
      if (V3) for (const [tx, ty] of near2(x, y).slice(0, 2)) dog(x, y, tx, ty, 5);
      else { const [tx, ty] = nearest(x, y); line(x, y, tx, ty, 5, GROUND.track, OPEN); }
      keepOut.push({ x, y, rad: 9 });
    }
    // 大草原：30 × 20 的橢圓，離村子 35 格以上
    const vx0 = xr(0, yr(vx[0])), vy0 = yr(vx0);
    for (let t = 0; t < 200 && !meadow; t++) {
      const x = Z.x0 + 30 + R2() * (C.zoneW - 60), y = Z.y0 + 25 + R2() * (C.zoneH - 50);
      if (Math.hypot(x - vx0, y - vy0) < 45 || keepOut.some(o => Math.hypot(o.x - x, o.y - y) < 32)) continue;
      meadow = { x, y, rad: 15 };
      for (let r = Math.floor(y - 14); r <= y + 14; r++) for (let c = Math.floor(x - 20); c <= x + 20; c++) if (K.inMap(c, r) && OPEN.has(ground[r][c]) && ((c + 0.5 - x) / 15) ** 2 + ((r + 0.5 - y) / 10) ** 2 < 1 + (N(c / 6, r / 6) - 0.5) * 0.5) ground[r][c] = GROUND.park;
      const [tx, ty] = nearest(x, y); line(x, y, tx, ty, 5, GROUND.track, OPEN);
      keepOut.push(meadow);
    }
  }
  for (let i = 0, n = ri(11, 15), tries = 0; i < n && tries < 600; tries++) {
    const x = Z.x0 + 12 + R() * (C.zoneW - 24), y = Z.y0 + 12 + R() * (C.zoneH - 24), rad = V2 && i < 3 ? 6 + R() * 2 : 9 + R() * 10;   // 第二版：前 3 塊是小林間空地
    if (clear.some(o => Math.hypot(o.x - x, o.y - y) < o.rad + rad + 6) || keepOut.some(o => Math.hypot(o.x - x, o.y - y) < o.rad + rad + 6)) continue;
    clear.push({ x, y, rad }); i++;
    disc(x, y, rad, GROUND.park, OPEN, (a, b) => (N(a / 5, b / 5) - 0.5) * rad * 0.5);
    // 最近的路：主路上同一個 x、兩條支路上同一個 y
    const opts = [[x, yr(x)], [xr(0, y), y], [xr(1, y), y]];
    const [tx, ty] = opts.reduce((a, b) => Math.hypot(a[0] - x, a[1] - y) < Math.hypot(b[0] - x, b[1] - y) ? a : b);
    line(x, y, tx, ty, 5, GROUND.track, OPEN);
  }
  // 第二版：空地之間的林道（第二近的空地在 45 格以內，60% 接起來）→ 繞路、據點有兩個方向進得去
  if (V3) for (const o of clear) {
    const nbs = clear.filter(q => q !== o).sort((a, b) => Math.hypot(a.x - o.x, a.y - o.y) - Math.hypot(b.x - o.x, b.y - o.y)).slice(0, 2);
    for (const nb of nbs) if (Math.hypot(nb.x - o.x, nb.y - o.y) < 60) dog(o.x, o.y, nb.x, nb.y, 4);
  } else if (V2) for (const o of clear) {
    const nb = clear.filter(q => q !== o).sort((a, b) => Math.hypot(a.x - o.x, a.y - o.y) - Math.hypot(b.x - o.x, b.y - o.y))[1];
    if (nb && Math.hypot(nb.x - o.x, nb.y - o.y) < 45 && R2() < 0.6) line(o.x, o.y, nb.x, nb.y, 4, GROUND.track, OPEN);
  }
  // 湖：最大的那塊空地中間（第二版：中等大小的那塊）
  const bySize = clear.slice().sort((a, b) => b.rad - a.rad), lake = V2 ? bySize[Math.floor(bySize.length / 2)] : bySize[0];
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
    if (ground[r][c] === GROUND.woods && d <= (V3 ? 2 + N(c / 11, r / 11) * 3 : 3 + N(c / 11, r / 11) * 7)) { ground[r][c] = GROUND.forest; if (R() < (V2 ? 0.15 : 0.33)) props.push({ type: 'tree', c, r }); }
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
  // 第二版：疏林裡的灌木叢（2～3 格、比機體矮一點、打得掉）：疏林每 50 格一叢，離路、空地 4 格以上（疏林裡樹擋鏡頭、不擋 AI → 給玩家真的掩護）
  if (V2) {
    const FOR = new Set([GROUND.forest]);
    let nF = 0; for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) if (ground[r][c] === GROUND.forest) nF++;
    for (let i = 0, n = Math.round(nF / 50), tries = 0; i < n && tries < n * 30; tries++) {
      const w = 2 + Math.floor(R2() * 2), h = 2 + Math.floor(R2() * 2), x = Math.round(Z.x0 + R2() * (C.zoneW - 3)), y = Math.round(Z.y0 + R2() * (C.zoneH - 3));
      if (dist[y * W + x] < (V3 ? 2 : 4) || dist[(y + h - 1) * W + x + w - 1] < (V3 ? 2 : 4) || !fits(x, y, w, h, FOR, V3 ? 3 : 2)) continue;
      addB(Object.assign([x, y, w, h, 0, 0], { hk: 0.6 + R2() * 0.2 }), 'thicket'); i++;
    }
    const bl = new Set(); for (let i = 0; i < K.buildings.length; i++) if (K.kinds[i] === 'thicket') { const [x, y, w, h] = K.buildings[i]; for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) bl.add(r * W + c); }
    props.splice(0, props.length, ...props.filter(o => !bl.has(o.r * W + o.c)));
  }
  for (const x of [Z.x0, Z.x1]) stubH(K, x, yr(x), 8);
  for (const r of [Z.y0, Z.y1]) stubV(K, r, xr(0, r), 8);
  for (const r of [Z.y0, Z.y1]) stubV(K, r, xr(1, r), 8);
  return done(K, 'forest', { plazas });
}

// ---------- 林地（2026-12-07，docs/FOREST_GROVES_PROPOSAL.md 提案 B）----------
// 跟林道相反：作戰區域整片先是走得通的草地，樹林是一塊一塊的島（「空地上種樹叢」，不是「牆裡挖路」）
//   一片樹林 = 硬核心（woods → '#'：走不過去、打不壞、擋子彈和視線）+ 外圈 2～4 格的林緣（forest：走得過去、樹踩得倒；
//     AI 的視線被林緣擋 → cityart.js map.foliage、arena.js FOLIAGE，不在這裡）
//   大小混合：大林 1～2（中間一條 5 格的林中小徑，兩頭都通）、中林 5～8（橢圓 / 彎月 / L 形，方向隨機、不對齊格線）、
//     小林（填到核心約佔兩成）、樹叢（有的只有林緣、中間一叢灌木）
//   核心彼此邊到邊 ≥ 7 格（3 × 3 機體 + 側移）；密 / 疏照低頻雜訊（疏的地方間隔放寬到 15）；碰到空氣牆的要嘛貼著牆、要嘛留 7 格
//   草地 2～4 塊（直徑 25～40，最大那塊是小村）、伐木場、獵寮 / 營地（據點候選 ≥ 4，彼此 ≥ 48）、湖（岸邊 2～3 片小林遮住對岸）、
//   四個角落的集結空地（出發點）；一條 5 格土路穿過 2～3 塊草地（兩頭 + 1～2 條岔路 + 幾條短的林間小路通到區域邊 = 入口 ≥ 6），路的兩邊不夾林子
//   擺完之後斷線：> 70 格的視線在中點補一小片樹林（同賭城大道第三版補招牌塔），最多 3 輪
//   作戰區域外面照舊是密林（背景）；地圖版本（MAPGEN.ver）不分
function grove(seed, C) {
  const K = kit(seed, C, GROUND.woods), { W, H, R, ri, ground, Z, cx, cy, disc, addB, fits, props, setG, inMap } = K;
  const N = vnoise(seed + 5), N2 = vnoise(seed + 41), N3 = vnoise(seed + 77), TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), zA = C.zoneW * C.zoneH;
  setG(Z.x0, Z.y0, C.zoneW, C.zoneH, GROUND.park);
  const inZ = (c, r) => c >= Z.x0 && r >= Z.y0 && c < Z.x1 && r < Z.y1;
  const edgeD = (c, r) => Math.min(c - Z.x0, Z.x1 - 1 - c, r - Z.y0, Z.y1 - 1 - r);
  // 密度（0 疏 ～ 1 密）：低頻雜訊，同一張圖裡有密林區和開闊區
  const dens = (x, y) => clamp((fbm(N, x / 55, y / 55) - 0.32) / 0.36, 0, 1);
  // 佔用：core 樹林核心的編號（0 = 沒有）、dO 到最近障礙（核心 / 水 / 建築）的距離、dC / own 到最近核心的距離和是哪一片
  const core = new Int16Array(W * H), dO = new Float32Array(W * H).fill(99), dC = new Float32Array(W * H).fill(99), own = new Int16Array(W * H);
  const hard = new Uint8Array(W * H), soft = new Uint8Array(W * H);   // 不能長核心：hard 路、廣場、湖、角落；soft 草地、空地（斷線和草地裡的樹叢可以）
  const tall = new Uint8Array(W * H), bld = new Uint8Array(W * H), keep = new Uint8Array(W * H);   // keep：林緣也不要長（廣場、角落、湖）    // 擋視線的建築（木屋、大廳、鋸木廠）、所有建築
  const mark = (M, x, y, rad, v = 1) => { for (let r = Math.floor(y - rad); r <= y + rad; r++) for (let c = Math.floor(x - rad); c <= x + rad; c++) if (inMap(c, r) && Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad) M[r * W + c] = v; };
  const near = (F, i, rad, upd) => { const c0 = i % W, r0 = (i - c0) / W; for (let r = r0 - rad; r <= r0 + rad; r++) for (let c = c0 - rad; c <= c0 + rad; c++) if (inMap(c, r)) upd(r * W + c, Math.hypot(c - c0, r - r0)); };
  const obstacle = i => near(dO, i, 13, (j, d) => { if (d < dO[j]) dO[j] = d; });
  const rimW = [0];
  const stamp = (cells, rim) => {
    const id = rimW.length; rimW.push(rim);
    const S = new Set(cells);
    for (const i of cells) core[i] = id;
    for (const i of cells) {
      if (S.has(i - 1) && S.has(i + 1) && S.has(i - W) && S.has(i + W)) continue;   // 只從邊上的格子更新距離
      obstacle(i);
      near(dC, i, 6, (j, d) => { if (d < dC[j]) { dC[j] = d; own[j] = id; } });
    }
    return id;
  };
  const addBld = (b, kind, isTall) => { addB(b, kind); for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) { const i = r * W + c; bld[i] = 1; if (isTall) tall[i] = 1; if (r === b[1] || c === b[0] || r === b[1] + b[3] - 1 || c === b[0] + b[2] - 1) obstacle(i); } return b; };
  // 形狀：幾個圓的聯集（邊緣加雜訊），cut = 挖掉的（林中小徑）
  const blob = (parts, amp, cut = null) => {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const [x, y, rd] of parts) { x0 = Math.min(x0, x - rd); x1 = Math.max(x1, x + rd); y0 = Math.min(y0, y - rd); y1 = Math.max(y1, y + rd); }
    const out = [];
    for (let r = Math.floor(y0 - 2); r <= y1 + 2; r++) for (let c = Math.floor(x0 - 2); c <= x1 + 2; c++) {
      if (!inMap(c, r) || r < 3 || c < 3 || r > H - 4 || c > W - 4) continue;
      let d = 1e9; for (const [x, y, rd] of parts) d = Math.min(d, Math.hypot(c + 0.5 - x, r + 0.5 - y) - rd);
      if (d < (N2(c / 4, r / 4) - 0.5) * amp && !(cut && cut(c, r))) out.push(r * W + c);
    }
    out.cut = cut;   // place() 先用沒填的形狀快速篩，放得下才 closeUp
    return out;
  };
  // 填平窄於 7 格的凹口（L 形的內角、彎月的尖端、雜訊的缺口）：膨脹 3.5 再收縮 3.5 → 機體走不進去的窄縫不會留成死角
  const closeUp = (cells, cut) => {
    if (cells.length < 5) return cells;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const i of cells) { const c = i % W, r = (i - c) / W; x0 = Math.min(x0, c); x1 = Math.max(x1, c); y0 = Math.min(y0, r); y1 = Math.max(y1, r); }
    const P = 5, bw = x1 - x0 + 1 + 2 * P, bh = y1 - y0 + 1 + 2 * P, at = (c, r) => (r - y0 + P) * bw + c - x0 + P;
    const inS = new Uint8Array(bw * bh), edge = [];
    for (const i of cells) { const c = i % W, r = (i - c) / W; inS[at(c, r)] = 1; }
    for (let r = y0 - P; r <= y1 + P; r++) for (let c = x0 - P; c <= x1 + P; c++) if (!inZ(c, r)) inS[at(c, r)] = 1;   // 作戰區域外面（密林）也算 → 貼著空氣牆的樹林跟牆之間的窄縫也填掉
    for (let r = y0 - P + 1; r < y1 + P; r++) for (let c = x0 - P + 1; c < x1 + P; c++) if (inS[at(c, r)] && (!inS[at(c - 1, r)] || !inS[at(c + 1, r)] || !inS[at(c, r - 1)] || !inS[at(c, r + 1)])) edge.push([c, r]);
    const dil = new Uint8Array(bw * bh);
    for (let r = y0 - P; r <= y1 + P; r++) for (let c = x0 - P; c <= x1 + P; c++) { const k = at(c, r); if (inS[k]) { dil[k] = 1; continue; } for (const [a, b] of edge) if ((a - c) ** 2 + (b - r) ** 2 <= 12.25) { dil[k] = 1; break; } }
    const hole = []; for (let r = y0 - P; r <= y1 + P; r++) for (let c = x0 - P; c <= x1 + P; c++) if (!dil[at(c, r)] && (dil[at(c - 1, r)] || dil[at(c + 1, r)] || dil[at(c, r - 1)] || dil[at(c, r + 1)])) hole.push([c, r]);   // 只要貼著膨脹邊的那圈
    const out = cells.slice();
    for (let r = y0; r <= y1; r++) for (let c = x0; c <= x1; c++) {
      const k = at(c, r); if (inS[k] || !dil[k] || (cut && cut(c, r)) || !inZ(c, r)) continue;
      let far = true; for (const [a, b] of hole) if ((a - c) ** 2 + (b - r) ** 2 <= 12.25) { far = false; break; }
      if (far) out.push(r * W + c);
    }
    return out;
  };
  const capsule = (x, y, a, len, wid) => {
    const ux = Math.cos(a), uy = Math.sin(a), half = Math.max(0, (len - wid) / 2), n = Math.max(1, Math.ceil(len / 2)), parts = [];
    for (let k = 0; k <= n; k++) { const t = k / n * 2 - 1; parts.push([x + ux * half * t, y + uy * half * t, wid / 2 * (1 - 0.22 * t * t)]); }
    return parts;
  };
  // 彎月：沿著一段圓弧排圓（凹口深度 R(1 - cos(A/2)) ≤ 6、開口 > 100°，不會變成只有一個入口的口袋）
  const crescent = (x, y, a, len, wid) => {
    const A = 1.75 + R() * 0.75; let Rc = len / A; if (Rc * (1 - Math.cos(A / 2)) > 6) Rc = 6 / (1 - Math.cos(A / 2));
    const ox = x - Math.cos(a) * Rc, oy = y - Math.sin(a) * Rc, n = Math.ceil(Rc * A / 1.5), parts = [];
    for (let k = 0; k <= n; k++) { const t = k / n * 2 - 1, th = a + t * A / 2; parts.push([ox + Math.cos(th) * Rc, oy + Math.sin(th) * Rc, wid / 2 * (1 - 0.35 * t * t)]); }
    return parts;
  };
  const elbow = (x, y, a, len, wid) => {   // L 形：兩條從同一個角伸出去的橢圓
    const b = a + (R() < 0.5 ? -1 : 1) * (1.2 + R() * 0.7), l2 = len * (0.6 + R() * 0.3);
    return [...capsule(x + Math.cos(a) * len / 2, y + Math.sin(a) * len / 2, a, len, wid), ...capsule(x + Math.cos(b) * l2 / 2, y + Math.sin(b) * l2 / 2, b, l2, wid * 0.9)];
  };
  // 放得下嗎：不碰 hard（soft 看 okSoft）、跟其他障礙的距離 ≥ gap、碰到空氣牆的要嘛貼著要嘛 ≥ 7
  const place = (raw, gap, rim, okSoft = false) => {
    if (!fitsCore(raw, gap, okSoft)) return 0;
    const cells = closeUp(raw, raw.cut);
    return cells.length === raw.length || fitsCore(cells, gap, okSoft) ? stamp(cells, rim) : 0;
  };
  const fitsCore = (cells, gap, okSoft) => {
    if (cells.length < 5) return false;
    let minE = 1e9, nIn = 0;
    for (const i of cells) {
      const c = i % W, r = (i - c) / W, e = edgeD(c, r);
      if (e < minE) minE = e;
      if (!inZ(c, r)) continue;
      nIn++;
      if (hard[i] || (soft[i] && !okSoft) || dO[i] < gap) return false;
    }
    return !((minE > 0 && minE < 7) || nIn < cells.length * 0.5);   // 大半在作戰區域外面的不算（外面本來就是密林）
  };
  const gapAt = (x, y) => 7 + (1 - dens(x, y)) * 4;

  // 1. 角落的集結空地（出發點；半徑 10 不長核心 → 三個方向都出得去）
  const corners = [[Z.x0 + 16, Z.y0 + 16], [Z.x1 - 16, Z.y0 + 16], [Z.x0 + 16, Z.y1 - 16], [Z.x1 - 16, Z.y1 - 16]];
  for (const [x, y] of corners) { mark(hard, x, y, 10); mark(keep, x, y, 8); }
  // 2. 草地 2～4 塊（第一塊最大，是小村）、伐木場、營地：彼此 ≥ 54（據點 ≥ 48）
  const holders = [], farC = (x, y, d) => corners.every(([a, b]) => Math.hypot(a - x, b - y) > d);
  const putHolder = (kind, rad, minGap, tries = 400) => {
    for (let t = 0; t < tries; t++) {
      const x = Z.x0 + rad + 12 + R() * (C.zoneW - 2 * rad - 24), y = Z.y0 + rad + 12 + R() * (C.zoneH - 2 * rad - 24);
      if (!farC(x, y, rad + 28) || holders.some(o => Math.hypot(o.x - x, o.y - y) < Math.max(minGap, o.rad + rad + 18))) continue;
      const o = { kind, x, y, rad }; holders.push(o); return o;
    }
    return null;
  };
  const nM = ri(2, 4);
  for (let k = 0; k < nM; k++) putHolder('meadow', k ? 12.5 + R() * 6 : 16 + R() * 4, 56);
  putHolder('yard', 12 + R() * 2, 56, 800);
  for (let t = 0; t < 6 && holders.length < 6; t++) putHolder('camp', 9, 56, 300);
  for (const o of holders) { mark(soft, o.x, o.y, o.rad + (N3(o.x, o.y) - 0.5) * 3); }
  // 3. 土路：從左邊（或右邊）進來，穿過 2～3 塊草地，從另一邊出去；岔路 1～2 條（經過伐木場 / 營地）通到上下邊
  const meadows = holders.filter(o => o.kind === 'meadow');
  const onRoad = meadows.slice().sort((a, b) => Math.abs(a.y - cy) - Math.abs(b.y - cy)).slice(0, 3).sort((a, b) => a.x - b.x);
  const yIn = y => clamp(y, Z.y0 + 28, Z.y1 - 28);
  const way = [[Z.x0 - 26, yIn((onRoad[0]?.y ?? cy) + (R() - 0.5) * 50)]];
  // 路從草地靠一邊穿過（中間偏 0.45 個半徑），另一邊留給廣場
  const side = o => { const a = R() * TAU; o.ra = a; return [o.x + Math.cos(a) * o.rad * 0.45, o.y + Math.sin(a) * o.rad * 0.45]; };
  for (const o of onRoad) way.push(side(o));
  way.push([Z.x1 + 26, yIn((onRoad[onRoad.length - 1]?.y ?? cy) + (R() - 0.5) * 50)]);
  // 太遠的兩點中間加一個偏一邊的點（路彎一點）
  const bend = P => { const out = [P[0]]; for (let k = 1; k < P.length; k++) { const [a, b] = P[k - 1], [c, d] = P[k], L = Math.hypot(c - a, d - b); if (L > 70) { const s = (R() - 0.5) * 0.4 * L; out.push([(a + c) / 2 - (d - b) / L * s, (b + d) / 2 + (c - a) / L * s]); } out.push(P[k]); } return out; };
  const spline = P => {   // Catmull-Rom：每 0.5 格一點
    const out = [];
    for (let k = 0; k < P.length - 1; k++) {
      const p0 = P[Math.max(0, k - 1)], p1 = P[k], p2 = P[k + 1], p3 = P[Math.min(P.length - 1, k + 2)], n = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 2);
      for (let s = 0; s < n; s++) { const t = s / n, t2 = t * t, t3 = t2 * t; out.push([0, 1].map(j => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3))); }
    }
    out.push(P[P.length - 1]);
    return out;
  };
  const main = spline(bend(way));
  const dR = new Float32Array(W * H).fill(99), dB = new Float32Array(W * H).fill(99);
  const trace = (P, F) => { for (const [x, y] of P) for (let r = Math.floor(y - 10); r <= y + 10; r++) for (let c = Math.floor(x - 10); c <= x + 10; c++) if (inMap(c, r)) { const d = Math.hypot(c + 0.5 - x, r + 0.5 - y); if (d < F[r * W + c]) F[r * W + c] = d; } };
  trace(main, dR);
  const branches = [];
  const sideOf = o => (o.y < yAt(o.x) ? -1 : 1);
  function yAt(x) { let b = main[0]; for (const p of main) if (Math.abs(p[0] - x) < Math.abs(b[0] - x)) b = p; return b[1]; }
  const brT = [holders.find(o => o.kind === 'yard'), ...holders.filter(o => o.kind === 'camp' || (o.kind === 'meadow' && !onRoad.includes(o)))].filter(Boolean);
  const usedSide = new Set();
  for (const o of brT) {
    if (branches.length >= 2) break;
    const sd = sideOf(o);
    if (usedSide.has(sd) || Math.abs(o.y - yAt(o.x)) < 25) continue;
    usedSide.add(sd);
    let s = main[0]; for (const p of main) if (Math.hypot(p[0] - o.x, p[1] - o.y) < Math.hypot(s[0] - o.x, s[1] - o.y)) s = p;
    const ex = clamp(o.x + (R() - 0.5) * 40, Z.x0 + 30, Z.x1 - 30), ey = sd < 0 ? Z.y0 - 26 : Z.y1 + 26;
    const P = spline(bend([s, side(o), [ex, ey]]));
    trace(P, dB); branches.push({ P, ex, sd });
  }
  // 林間小路（4 格）：從區域邊往裡面 25～40 格的短路（增援、車隊從這裡開進來）；入口湊到 6 個以上（objectives.js entriesOf），彼此 ≥ 35、離角落 ≥ 26
  const ends = [[Z.x0, yAt(Z.x0)], [Z.x1, yAt(Z.x1)]], trails = [];
  for (const b of branches) { const ey = b.sd < 0 ? Z.y0 : Z.y1; let p = b.P[0]; for (const q of b.P) if (Math.abs(q[1] - ey) < Math.abs(p[1] - ey)) p = q; b.at = p[0]; ends.push([p[0], ey]); }
  for (let t = 0; t < 300 && ends.length < 7; t++) {
    const sd = Math.floor(R() * 4), u = R(), horiz = sd < 2;   // 0 上 1 下 2 左 3 右
    const x = horiz ? Z.x0 + 26 + u * (C.zoneW - 52) : sd === 2 ? Z.x0 : Z.x1, y = horiz ? (sd === 0 ? Z.y0 : Z.y1) : Z.y0 + 26 + u * (C.zoneH - 52);
    if (ends.some(([a, b]) => Math.hypot(a - x, b - y) < 35)) continue;
    const nx = horiz ? 0 : sd === 2 ? 1 : -1, ny = horiz ? (sd === 0 ? 1 : -1) : 0, depth = 25 + R() * 15, sw = (R() - 0.5) * 14;
    const P = spline([[x - nx * 26, y - ny * 26], [x + nx * depth * 0.5 + ny * sw * 0.3, y + ny * depth * 0.5 + nx * sw * 0.3], [x + nx * depth + ny * sw, y + ny * depth + nx * sw]]);
    if (P.some(([a, b]) => { return holders.some(o => Math.hypot(o.x - a, o.y - b) < o.rad) || corners.some(([cx0, cy0]) => Math.hypot(cx0 - a, cy0 - b) < 14); })) continue;
    trace(P, dB); ends.push([x, y]); trails.push({ x, y, horiz });
  }
  for (let i = 0; i < W * H; i++) {
    const c = i % W, r = (i - c) / W;
    if (c < 2 || r < 2 || c > W - 3 || r > H - 3) continue;
    if (dR[i] < 2.5 || dB[i] < 2) ground[r][c] = GROUND.track;
    if (dR[i] < 6 || dB[i] < 5.5) hard[i] = 1;   // 樹林核心離路邊至少 3 格
  }
  // 4. 據點：每塊草地 / 空地一塊廣場（半徑 4.5 ≈ 60 格），離路中線 ≥ 9；小村、伐木場、獵寮
  let plazas = 0;
  const PARK = new Set([GROUND.park]);
  for (const o of holders) {
    let best = null;
    for (let t = 0; t < 200; t++) {
      const a = o.ra != null && t < 40 ? o.ra + Math.PI + (R() - 0.5) * 1.2 : R() * TAU, d = t < 5 ? 0 : R() * Math.max(1, o.rad - 3), x = o.x + Math.cos(a) * d, y = o.y + Math.sin(a) * d, i = Math.floor(y) * W + Math.floor(x);
      if (Math.min(dR[i], dB[i]) < 8.5 || bld[i]) continue;
      if (!best || d < best.d) best = { x, y, d };
      if (d < 3) break;
    }
    if (!best) continue;
    o.px = best.x; o.py = best.y;
    disc(o.px, o.py, 4.5, GROUND.plaza, PARK); plazas++;
    mark(hard, o.px, o.py, 10); mark(keep, o.px, o.py, 9);
    const ring = (n, d0, d1, w0, w1, h0, h1, f, kind, tallK = true, pad = 2) => {
      let got = 0;
      for (let t = 0; t < 300 && got < n; t++) {
        const a = R() * TAU, d = d0 + R() * (d1 - d0), w = ri(w0, w1), h = ri(h0, h1), bx = Math.round(o.px + Math.cos(a) * d - w / 2), by = Math.round(o.py + Math.sin(a) * d - h / 2);
        if (!fits(bx, by, w, h, PARK, pad) || dO[by * W + bx] < 3 || dO[(by + h - 1) * W + bx + w - 1] < 3) continue;
        addBld([bx, by, w, h, typeof f === 'function' ? f() : f, kind === 'logs' ? 5 : kind === 'sawmill' ? 0 : 5], kind, tallK); got++;
      }
      return got;
    };
    if (o === holders[0]) { ring(1, 8, 10, 6, 6, 5, 5, 2, 'hall'); ring(ri(6, 10), 8, Math.min(14, o.rad - 1), 3, 4, 3, 4, () => ri(1, 2), 'cabin'); o.kind = 'village'; }
    else if (o.kind === 'yard') { ring(1, 7.5, 9, 8, 8, 5, 5, 2, 'sawmill'); ring(ri(3, 5), 6.5, 10, 4, 4, 2, 2, 1, 'logs', false, 1); }
    else ring(1, 7, 9, 4, 5, 4, 4, 1, 'cabin');   // 獵寮 / 營地的小屋（另一半當直升機坪：只有廣場）
  }
  // 5. 湖：密的那一區（半徑 8～12），岸邊 2～3 片小林（擋住橫過湖面的長射線）
  let lake = null;
  for (let t = 0, bd = -1; t < 600; t++) {
    const rad = 8 + R() * 4, x = Z.x0 + rad + 14 + R() * (C.zoneW - 2 * rad - 28), y = Z.y0 + rad + 14 + R() * (C.zoneH - 2 * rad - 28), i = Math.floor(y) * W + Math.floor(x);
    if (!farC(x, y, rad + 26) || holders.some(o => Math.hypot(o.x - x, o.y - y) < o.rad + rad + 12) || Math.min(dR[i], dB[i]) < rad + 10) continue;
    const s = dens(x, y) + R() * 0.2;
    if (s > bd) { bd = s; lake = { x, y, rad }; }
  }
  if (lake) {
    const cells = [];
    for (let r = Math.floor(lake.y - lake.rad - 3); r <= lake.y + lake.rad + 3; r++) for (let c = Math.floor(lake.x - lake.rad - 3); c <= lake.x + lake.rad + 3; c++)
      if (Math.hypot(c + 0.5 - lake.x, (r + 0.5 - lake.y) * 1.15) < lake.rad + (N2(c / 5, r / 5) - 0.5) * 4) { ground[r][c] = GROUND.water; cells.push(r * W + c); hard[r * W + c] = keep[r * W + c] = 1; }
    const a0 = R() * TAU, nS = ri(2, 3);
    for (let k = 0; k < nS; k++) {
      const a = a0 + k / nS * TAU + (R() - 0.5) * 0.6, rad = 3 + R() * 1.5, x = lake.x + Math.cos(a) * (lake.rad + 1), y = lake.y + Math.sin(a) * (lake.rad + 1) / 1.15;
      const g = blob([[x, y, rad]], 2).filter(i => ground[(i - i % W) / W][i % W] !== GROUND.water);
      if (g.length) stamp(g, 2 + R() * 1.5);
    }
    for (const i of cells) obstacle(i);
  }
  // 6. 樹林：大 → 中 → 小（小的一直放到核心約佔兩成）→ 樹叢；位置隨機（越密的地方越容易放），間隔照密度
  const spot = (m = 6) => { for (let t = 0; t < 50; t++) { const x = Z.x0 - m + R() * (C.zoneW + 2 * m), y = Z.y0 - m + R() * (C.zoneH + 2 * m); if (R() < 0.2 + 0.8 * dens(x, y)) return [x, y]; } return [cx, cy]; };
  let coreN = 0;
  const zoneCore = () => { let n = 0; for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) if (core[r * W + c]) n++; return n; };
  const paths = [];
  for (let k = 0, n = ri(1, 2), t = 0; k < n && t < 500; t++) {   // 大林：中間一條 5 格的林中小徑（提案 4 格；斜的 4 格 3 × 3 機體卡住）（橫過短的那一邊）
    const [x, y] = spot(-14), a = R() * Math.PI, len = 24 + R() * 10, wid = 12 + R() * 6;
    const s = (R() - 0.5) * len / 3, px = x + Math.cos(a) * s, py = y + Math.sin(a) * s, pa = a + Math.PI / 2 + (R() - 0.5) * 0.5, ux = Math.cos(pa), uy = Math.sin(pa);
    const onPath = (c, r) => Math.abs((c + 0.5 - px) * uy - (r + 0.5 - py) * ux) < 2.6;   // 寬 5（斜的時候 3 × 3 機體也過得去）
    if (place(blob(capsule(x, y, a, len, wid), 3, onPath), gapAt(x, y), 2.5 + R() * 0.8)) { k++; paths.push({ px, py, ux, uy, len: wid + 10 }); }
  }
  for (let k = 0, n = ri(5, 8), t = 0; k < n && t < 1500; t++) {   // 中林：橢圓 / 彎月 / L 形
    const [x, y] = spot(), a = R() * TAU, len = 14 + R() * 8, wid = 8 + R() * 4, u = R();
    const parts = u < 0.4 ? capsule(x, y, a, len, wid) : u < 0.7 ? crescent(x, y, a, len, wid * 0.75) : elbow(x, y, a, len * 0.7, wid * 0.75);
    if (place(blob(parts, 2.5), gapAt(x, y), 2.5 + R() * 0.8)) k++;
  }
  coreN = zoneCore();
  // 小林：先大後小（不然小的先把縫塞滿、大的放不進去）；六成是長條（長 8～16、寬 4～7，方向隨機：同樣的面積擋得到更多條視線），其他是圓
  for (let t = 0, T = 30000; t < T && coreN < zA * 0.22; t++) {
    const [x, y] = spot(), k = 1 - 0.6 * t / T, a = R() * TAU;
    const i0 = Math.floor(y) * W + Math.floor(x), g0 = gapAt(x, y);
    if (inZ(Math.floor(x), Math.floor(y)) && (hard[i0] || soft[i0] || dO[i0] < g0 + 2)) continue;   // 中心就放不下：不用畫形狀
    let parts, need;
    if (R() < 0.6) { const len = (11 + R() * 9) * k, wid = Math.min(len - 1, (5.5 + R() * 3) * Math.sqrt(k)); parts = capsule(x, y, a, len, wid); need = len * wid * 0.55; }
    else { const rad = (4.8 + R() * 2) * k; parts = [[x, y, rad]]; need = rad * rad * 2.2; }
    const g = blob(parts, 2);
    if (g.length < need) continue;
    if (place(g, g0, 2 + R() * 0.6)) coreN += g.filter(i => inZ(i % W, (i - i % W) / W)).length;
  }
  // 有核心的樹叢（半徑 2～3）：每次抽 30 個點挑離障礙最遠的（最空曠、8 格內沒有掩護的地方，草地裡也可以）
  for (let k = 0, n = ri(14, 22), t = 0; k < n && t < 300; t++) {
    let best = null;
    for (let j = 0; j < 30; j++) { const [x, y] = spot(0), i = Math.floor(y) * W + Math.floor(x); if (inZ(Math.floor(x), Math.floor(y)) && !hard[i] && (!best || dO[i] > best[0])) best = [dO[i], x, y]; }
    if (best && best[0] >= 10 && place(blob([[best[1], best[2], 2 + R()]], 1.5), 7, 1.5 + R(), true)) k++;
  }
  // 7. 斷線：每 4 格一點、16 個方向，> 70 格的視線在中點附近補一小片樹林（核心半徑 2.5；草地裡可以、路上和廣場不行），最多 3 輪
  const sightBlk = i => core[i] || tall[i];
  const plugs = [];
  for (let round = 0; round < 3; round++) {
    const lines = [];
    for (let r = Z.y0 + 2; r < Z.y1 - 2; r += 4) for (let c = Z.x0 + 2; c < Z.x1 - 2; c += 4) {
      const i = r * W + c; if (core[i] || bld[i] || ground[r][c] === GROUND.water) continue;
      for (let k = 0; k < 16; k++) {
        const a = k / 16 * TAU, dx = Math.cos(a), dy = Math.sin(a);
        let t = 0.5;
        for (; t < 150; t += 0.5) { const cc = Math.floor(c + 0.5 + dx * t), rr = Math.floor(r + 0.5 + dy * t); if (!inZ(cc, rr) || sightBlk(rr * W + cc)) break; }
        if (t > 70) lines.push({ x: c + 0.5, y: r + 0.5, dx, dy, t });
      }
    }
    if (!lines.length) break;
    lines.sort((a, b) => b.t - a.t);
    const now = [];
    for (const L of lines) {
      if (now.length >= 90) break;
      const mx = L.x + L.dx * L.t / 2, my = L.y + L.dy * L.t / 2;
      if (now.some(p => Math.hypot(p[0] - mx, p[1] - my) < 12)) continue;
      // 沿著這條線（兩頭各留兩成）找最空的地方（離障礙最遠），不一定是正中間
      let ok = false;
      const cand = [];
      for (let f = 0.2; f <= 0.8; f += 2 / L.t) for (const s of [0, 1, -1]) {
        const x = L.x + L.dx * L.t * f - L.dy * s, y = L.y + L.dy * L.t * f + L.dx * s, c = Math.floor(x), r = Math.floor(y), i = r * W + c;
        if (inZ(c, r) && !hard[i] && dO[i] >= 9) cand.push([dO[i] - Math.abs(f - 0.5) * 6, x, y]);
      }
      cand.sort((a, b) => b[0] - a[0]);
      for (const [, x, y] of cand.slice(0, 8)) if (place(blob([[x, y, 2 + R() * 0.8]], 1.2), 7, 2 + R(), true)) { now.push([x, y]); plugs.push([x, y]); ok = true; break; }
      if (!ok) now.push([mx, my]);   // 這條補不了：附近的線也別試了
    }
  }
  // 7a. 據點（廣場）往外 32 個方向：看得到 90 格以上的（tactics.js siteScore 的 lane90）也在線上補一小片樹林
  for (const o of holders) if (o.px != null) for (let k = 0; k < 32; k++) {
    const dx = Math.cos(k / 32 * TAU), dy = Math.sin(k / 32 * TAU);
    let t = 0.5; for (; t < 90; t += 0.5) { const c = Math.floor(o.px + dx * t), r = Math.floor(o.py + dy * t); if (!inMap(c, r) || core[r * W + c] || ground[r][c] === GROUND.woods) break; }
    if (t < 90) continue;
    const cand = [];
    for (let f = 14; f <= 80; f += 1) for (const s of [0, 1, -1]) { const x = o.px + dx * f - dy * s, y = o.py + dy * f + dx * s, c = Math.floor(x), r = Math.floor(y), i = r * W + c; if (inZ(c, r) && !hard[i] && dO[i] >= 9) cand.push([dO[i] - f * 0.02, x, y]); }
    cand.sort((a, b) => b[0] - a[0]);
    for (const [, x, y] of cand.slice(0, 6)) if (place(blob([[x, y, 2 + R() * 0.8]], 1.2), 7, 2 + R(), true)) { plugs.push([x, y]); break; }
  }
  // 8. 修邊：核心凹進去一格的縫補起來、孤零零的一格拿掉（不然留下機體碰不到的死角）
  for (let r = Z.y0 - 2; r < Z.y1 + 2; r++) for (let c = Z.x0 - 2; c < Z.x1 + 2; c++) {
    const i = r * W + c; if (!inMap(c, r)) continue;
    let n = 0, id = 0;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if ((x || y) && core[i + y * W + x]) { n++; id = core[i + y * W + x]; }
    if (!core[i] && n >= 5 && ground[r][c] === GROUND.park && !bld[i]) core[i] = id;
    else if (core[i] && n <= 1) core[i] = 0;
  }
  // 8b. 被樹林（和空氣牆）整個圍住的小空地（U 形貼著牆之類）：填成樹林（走不進去的地方留著只是死角）
  {
    const comp = new Int32Array(W * H).fill(-1), sizes = [];
    for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) {
      const s0 = r * W + c; if (comp[s0] >= 0 || core[s0] || ground[r][c] === GROUND.water) continue;
      const id = sizes.length, Q = [s0]; comp[s0] = id;
      for (let h = 0; h < Q.length; h++) { const i = Q[h], x = i % W, y = (i - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = i + dy * W + dx; if (inZ(x + dx, y + dy) && comp[j] < 0 && !core[j] && ground[y + dy][x + dx] !== GROUND.water) { comp[j] = id; Q.push(j); } } }
      sizes.push(Q.length);
    }
    const big = sizes.indexOf(Math.max(...sizes));
    for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) { const i = r * W + c, k = comp[i]; if (k >= 0 && k !== big && sizes[k] < 400 && !bld[i]) core[i] = own[i] || 1; }
  }
  // 同上，照 3 × 3 機體走不走得到（finishMap 的連通檢查同一個規則）：從窄縫才進得去的小空地也填掉
  {
    const free = i => !core[i] && !bld[i] && ground[(i - i % W) / W][i % W] !== GROUND.water;
    const ok3 = new Uint8Array(W * H);
    for (let r = Z.y0 + 1; r < Z.y1 - 1; r++) for (let c = Z.x0 + 1; c < Z.x1 - 1; c++) { let f = 1; for (let y = -1; y <= 1 && f; y++) for (let x = -1; x <= 1; x++) if (!free((r + y) * W + c + x)) { f = 0; break; } ok3[r * W + c] = f; }
    const comp = new Int32Array(W * H).fill(-1), sizes = [];
    for (let i = 0; i < W * H; i++) {
      if (!ok3[i] || comp[i] >= 0) continue;
      const id = sizes.length, Q = [i]; comp[i] = id;
      for (let h = 0; h < Q.length; h++) for (const d of [1, -1, W, -W]) { const j = Q[h] + d; if (ok3[j] && comp[j] < 0) { comp[j] = id; Q.push(j); } }
      sizes.push(Q.length);
    }
    const big = sizes.indexOf(Math.max(...sizes)), nearB = new Uint8Array(sizes.length);   // 被建築擋住的不填（finishMap 會拆建築打通）
    for (let i = 0; i < W * H; i++) if (comp[i] >= 0) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (bld[i + y * W + x]) nearB[comp[i]] = 1;
    for (let i = 0; i < W * H; i++) {
      const k = comp[i]; if (k < 0 || k === big || sizes[k] >= 300 || nearB[k]) continue;
      const c = i % W, r = (i - c) / W;
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const j = i + y * W + x; if (!bld[j] && ground[r + y][c + x] === GROUND.park) core[j] = own[j] || 1; }
    }
  }
  // 9. 地面：核心 → 密林；林緣（離核心 2～4 格）→ 疏林 + 樹；大林的小徑也是疏林
  for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) {
    const i = r * W + c;
    if (core[i]) { ground[r][c] = GROUND.woods; continue; }
    if (ground[r][c] !== GROUND.park || bld[i] || dR[i] < 4 || dB[i] < 3.5) continue;
    if (own[i] && dC[i] <= rimW[own[i]] + (N3(c / 6, r / 6) - 0.5) * 1.5) ground[r][c] = GROUND.forest;
  }
  for (const p of paths) for (let t = -p.len / 2; t <= p.len / 2; t += 0.5) for (let s = -2.6; s < 2.6; s += 0.5) {
    const c = Math.floor(p.px + p.ux * t - p.uy * s), r = Math.floor(p.py + p.uy * t + p.ux * s);
    if (inZ(c, r) && !core[r * W + c] && ground[r][c] === GROUND.park) ground[r][c] = GROUND.forest;
  }
  // 只有林緣的樹叢（純遮眼，一半中間一叢灌木）：放在空的地方（離障礙 ≥ 7、離路 ≥ 7）
  const FOR = new Set([GROUND.forest]);
  for (let k = 0, n = ri(14, 20), t = 0; k < n && t < 2000; t++) {
    const [x, y] = spot(-8), i = Math.floor(y) * W + Math.floor(x);
    if (dO[i] < 7 || Math.min(dR[i], dB[i]) < 8 || hard[i] || !inZ(Math.floor(x), Math.floor(y)) || ground[Math.floor(y)][Math.floor(x)] !== GROUND.park) continue;
    disc(x, y, 2.5 + R() * 2, GROUND.forest, PARK, (a, b) => (N2(a / 3, b / 3) - 0.5) * 2);
    k++;
    if (R() < 0.6) {
      const w = ri(2, 3), h = ri(2, 3), bx = Math.round(x - w / 2), by = Math.round(y - h / 2);
      if (fits(bx, by, w, h, FOR, 2)) addBld(Object.assign([bx, by, w, h, 0, 0], { hk: 0.6 + R() * 0.2 }), 'thicket', false);
    }
  }
  // 7b. 林緣斷線（提案 B：穿過 ≥ 4 格林緣 = AI 看不到）：照林緣也擋的規則，> 45 格的視線在線上最空的地方補一叢只有林緣的樹叢（走得過去），最多 3 輪
  const rimHit = (x, y, dx, dy, max) => {
    let t = 0.5, n = 0, last = -1;
    for (; t < max; t += 0.5) { const c = Math.floor(x + dx * t), r = Math.floor(y + dy * t), i = r * W + c; if (!inZ(c, r) || sightBlk(i)) break; if (ground[r][c] === GROUND.forest && i !== last) { last = i; if (++n >= 4) break; } }
    return t;
  };
  let rimPlugs = 0;
  for (let round = 0; round < 3; round++) {
    const lines = [];
    for (let r = Z.y0 + 2; r < Z.y1 - 2; r += 4) for (let c = Z.x0 + 2; c < Z.x1 - 2; c += 4) {
      const i = r * W + c; if (core[i] || bld[i] || ground[r][c] === GROUND.water) continue;
      for (let k = 0; k < 16; k++) { const a = k / 16 * TAU, dx = Math.cos(a), dy = Math.sin(a), t = rimHit(c + 0.5, r + 0.5, dx, dy, 150); if (t > 45) lines.push({ x: c + 0.5, y: r + 0.5, dx, dy, t }); }
    }
    if (!lines.length) break;
    lines.sort((a, b) => b.t - a.t);
    const now = [];
    for (const L of lines) {
      if (now.length >= 120) break;
      const mx = L.x + L.dx * L.t / 2, my = L.y + L.dy * L.t / 2;
      if (now.some(p => Math.hypot(p[0] - mx, p[1] - my) < 10)) continue;
      let best = null;
      for (let f = 0.25; f <= 0.75; f += 1 / L.t) {
        const x = L.x + L.dx * L.t * f, y = L.y + L.dy * L.t * f, c = Math.floor(x), r = Math.floor(y), i = r * W + c;
        if (!inZ(c, r) || keep[i] || ground[r][c] !== GROUND.park || Math.min(dR[i], dB[i]) < 5 || dO[i] < 4) continue;
        const sc = Math.min(dO[i], 9) - Math.abs(f - 0.5) * 4;
        if (!best || sc > best[0]) best = [sc, x, y];
      }
      now.push(best ? [best[1], best[2]] : [mx, my]);
      if (!best) continue;
      const [, x, y] = best, rad = 2.3 + R() * 1.2;
      for (let r = Math.floor(y - rad - 1); r <= y + rad + 1; r++) for (let c = Math.floor(x - rad - 1); c <= x + rad + 1; c++) {
        const i = r * W + c;
        if (inZ(c, r) && ground[r][c] === GROUND.park && !keep[i] && !bld[i] && Math.min(dR[i], dB[i]) >= 4 && Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad + (N2(c / 3, r / 3) - 0.5) * 2) ground[r][c] = GROUND.forest;
      }
      rimPlugs++;
      if (R() < 0.35 && dO[Math.floor(y) * W + Math.floor(x)] >= 7) {   // 有的中間一叢灌木（打得掉的掩護）
        const w = ri(2, 3), h = ri(2, 3), bx = Math.round(x - w / 2), by = Math.round(y - h / 2);
        if (fits(bx, by, w, h, FOR, 2)) addBld(Object.assign([bx, by, w, h, 0, 0], { hk: 0.6 + R() * 0.2 }), 'thicket', false);
      }
    }
  }
  // 草地 / 空地裡的石堆（矮掩護，打得碎）
  for (const o of holders) for (let k = 0, n = ri(1, 2), t = 0; k < n && t < 60; t++) {
    const a = R() * TAU, d = 7 + R() * (o.rad - 6), x = o.x + Math.cos(a) * d, y = o.y + Math.sin(a) * d, i = Math.floor(y) * W + Math.floor(x);
    if (Math.min(dR[i], dB[i]) < 6 || dO[i] < 6 || (o.px != null && Math.hypot(o.px - x, o.py - y) < 9)) continue;
    let got = 0;
    for (let j = 0; j < 12 && got < 3; j++) { const w = ri(2, 3), h = ri(2, 3), bx = Math.round(x + (R() - 0.5) * 5), by = Math.round(y + (R() - 0.5) * 5); if (fits(bx, by, w, h, PARK, 1)) { addBld([bx, by, w, h, 0, 0], 'boulder', false); got++; } }
    if (got) k++;
  }
  // 樹：林緣 2 成、小徑 1 成、草地零星
  for (let r = Z.y0; r < Z.y1; r++) for (let c = Z.x0; c < Z.x1; c++) {
    const i = r * W + c; if (bld[i]) continue;
    if (ground[r][c] === GROUND.forest && R() < (own[i] && dC[i] <= 4.5 ? 0.2 : 0.12)) props.push({ type: 'tree', c, r });
    else if (ground[r][c] === GROUND.park && !soft[i] && R() < 0.008) props.push({ type: 'tree', c, r });
  }
  // 角落的集結點：一小塊土路（遊戲的出發點找最近的路）
  for (const [x, y] of corners) disc(x, y, 3.5, GROUND.track, new Set([GROUND.park, GROUND.forest]));
  // 入口記號：主路兩頭、岔路
  stubH(K, Z.x0, yAt(Z.x0), 5); stubH(K, Z.x1, yAt(Z.x1), 5);
  for (const b of branches) stubV(K, b.sd < 0 ? Z.y0 : Z.y1, b.at, 4);
  for (const t of trails) if (t.horiz) stubV(K, t.y, t.x, 4); else stubH(K, t.x, t.y, 4);
  return done(K, 'grove', { plazas });
}

// ---------- 賭城大道 ----------
function strip(seed, C) {
  const K = kit(seed, C, GROUND.sand), { W, H, R, ri, pick, ground, setG, Z, cx, cy, addB, fits, props, roads } = K;
  const V2 = C.ver >= 2, R2 = rng(seed * 101 + 13), V3 = C.ver >= 3, R3 = rng(seed * 131 + 13);
  // 第三版（評審：車道上還是有 200 格的直線、路障 1 層看得過去、服務巷正對噴水池、空地一多峽谷更寬、據點全在大道上、路網每個種子都一樣）：
  //   兩邊車道靠人行道那側每 40～55 格輪流一座 6～10 層的招牌塔（3 × 4，留 2 格車道 + 分隔島）、服務巷避開噴水池（20 格寬就切）、
  //   每邊最多一塊空地、兩邊後排各一塊 10 × 7 的廣場（大道外面的據點）、直的路間隔 30～60 隨機
  // 第二版（評審：大道兩側 36 格寬的峽谷、200 格以上的射線、裙樓一整排只能從幹道離開、每個種子都一樣）：
  //   分隔島上每 30～36 格一座霓虹塔（6～8 層）、兩邊車道交錯一道路障；廣場上 2～3 間售票亭；寬的裙樓中間切一條 3 格的服務巷；
  //   廣場深度 4～14 隨機、空地機率 0.12 → 0.2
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
  for (let x = 6 + ri(0, 10); x < W - 30; x += V3 ? 30 + Math.floor(R3() * 31) : ri(44, 56)) xs.push(x);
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
  const empty = [0, 0];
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
      if (u < (V2 ? 0.2 : 0.12) && (!V3 || !empty[north ? 0 : 1]++)) { setG(ix, y + 2, iw, h - 4, GROUND.sand); continue; }   // 還沒蓋的空地
      // 前面的噴水池廣場（8 格深），水池在中間
      const PZ = V2 ? 4 + Math.floor(R2() * 11) : 8, pz0 = north ? face - 2 - PZ : face + 2;
      setG(ix, pz0, iw, PZ, GROUND.plaza); plazas++;
      const pw = Math.max(4, Math.round(iw * 0.4)), pxs = ix + Math.round((iw - pw) / 2);
      if (!V2 || PZ >= 7) setG(pxs, pz0 + Math.floor(PZ / 2) - 1, pw, 3, GROUND.water);
      if (V2) for (let k = 0, n = 2 + Math.floor(R2() * 2), t = 0; k < n && t < 40; t++) {   // 售票亭 / 計程車亭
        const kx = ix + 1 + Math.floor(R2() * (iw - 4)), ky = pz0 + (PZ >= 6 ? 1 + Math.floor(R2() * (PZ - 3)) : 1);
        if (PZ >= 4 && fits(kx, ky, 3, 2, new Set([GROUND.plaza]), 1)) { addB([kx, ky, 3, 2, 1, 1], 'kiosk'); k++; }
      }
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
      if (V2 && iw >= (V3 ? 20 : 30)) {   // 服務巷：切開裙樓和高塔那一排（3 格寬，接到後面的停車場）
        let ax = ix + Math.floor(iw / 2) - 1 + Math.floor((R2() - 0.5) * 8);
        if (V3) { const fx = pxs + pw / 2, sd = R3() < 0.5 ? -1 : 1; ax = Math.round(fx + sd * (pw / 2 + 3 + R3() * 4)) - (sd < 0 ? 3 : 0); ax = Math.max(ix + 2, Math.min(ix + iw - 5, ax)); }   // 第三版：避開噴水池
        const ya = Math.min(pod0, tow0), yb = Math.max(pod0 + podD, tow0 + towD);
        for (let i = K.buildings.length - 1; i >= 0; i--) {
          const b = K.buildings[i];
          if (b[1] >= yb || b[1] + b[3] <= ya || b[0] >= ax + 3 || b[0] + b[2] <= ax) continue;
          const kind = K.kinds[i]; K.buildings.splice(i, 1); K.kinds.splice(i, 1);
          for (let r = b[1]; r < b[1] + b[3]; r++) for (let c2 = b[0]; c2 < b[0] + b[2]; c2++) K.occ[r * W + c2] = 0;
          if (ax - b[0] >= 2) addB([b[0], b[1], ax - b[0], b[3], b[4], b[5]], kind);
          if (b[0] + b[2] - ax - 3 >= 2) addB([ax + 3, b[1], b[0] + b[2] - ax - 3, b[3], b[4], b[5]], kind);
        }
        setG(ax, ya, 3, yb - ya, GROUND.walk);
      }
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
  // 第二版：分隔島的霓虹塔、車道上的路障（兩邊車道交錯）
  if (V2) {
    const nearAv = x => xs.some(a => x + 4 > a - 4 && x < a + AV + 4);
    let lane = R2() < 0.5 ? 0 : 1;
    for (let x = 4 + Math.floor(R2() * 20); x < W - 8; x += 30 + Math.floor(R2() * 7)) {
      if (!nearAv(x)) addB([x, cy - 2, 3, 4, 6 + Math.floor(R2() * 3), 4], 'pylon');
      const bx = x + 13 + Math.floor(R2() * 6);
      if (!nearAv(bx) && bx < W - 8) { addB([bx, lane ? cy + 4 : y0 + 2, 5, 2, 1, 0], 'barrier'); lane ^= 1; }
    }
    if (V3) {   // 第三版：車道靠人行道那側的招牌塔（擋住沿著車道的長射線）
      let sd = R3() < 0.5 ? 0 : 1;
      for (let x = 10 + Math.floor(R3() * 20); x < W - 10; x += 40 + Math.floor(R3() * 16)) {
        const r = sd ? cy + 4 : y0, free = () => { for (let rr = r; rr < r + 4; rr++) for (let c = x; c < x + 3; c++) if (K.occ[rr * W + c]) return false; return true; };
        if (!nearAv(x) && free()) { addB([x, r, 3, 4, 6 + Math.floor(R3() * 5), 4], 'pylon'); sd ^= 1; }
      }
    }
    const bl = new Set(); for (let i = 0; i < K.buildings.length; i++) if (K.kinds[i] === 'pylon' || K.kinds[i] === 'barrier') { const [x, y, w, h] = K.buildings[i]; for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) bl.add(r * W + c); }
    props.splice(0, props.length, ...props.filter(o => !bl.has(o.r * W + o.c)));
  }
  // 第三版：兩邊後排各一塊 10 × 7 的廣場（離中間最近的那個街區）
  if (V3) for (const by of [backs[2] + AV, backs[1] + AV]) {
    const b = K.blocks.filter(q => q[1] === by).sort((a, q) => Math.abs(a[0] + a[2] / 2 - cx) - Math.abs(q[0] + q[2] / 2 - cx))[0];
    if (!b) continue;
    const px = Math.round(b[0] + b[2] / 2 - 5 + (R3() - 0.5) * 8), py = by === backs[1] + AV ? b[1] + 2 : b[1] + b[3] - 9;
    K.clearOn((c, r) => c >= px - 1 && c < px + 11 && r >= py - 1 && r < py + 8);
    setG(px, py, 10, 7, GROUND.plaza); plazas++;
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
  const { seed, W, H, C, ground, buildings, kinds, props, roads, rounds, cx, cy, clearOn, R, ri } = X;
  // 第二版（評審：沙漠沒有掩護、邊界是一條直線像被切掉、沙漠裡還有圓環當據點、出發點常在沙漠）：
  //   邊界雜訊加大（0.14 → 0.30，波長 60）、公路兩旁 12 格內邊界往外推（一條條沿路的汽車旅館、停車場）；
  //   變矮的那一段 0.28 → 0.40，裡面的建築越靠邊越常拆掉（變成空地 / 停車場）；廢棄小屋 5% → 15%；
  //   沙丘 26 → 70、公路邊的岩塊；沙漠裡的圓環拿掉（不當據點）；出發點挑市區那邊的角落
  const V2 = C.ver >= 2, R2 = rng(seed * 101 + 17), BAND = V2 ? 0.4 : 0.28, V3 = C.ver >= 3, R3 = rng(seed * 131 + 17);
  // 第三版（評審：每條公路都往外伸 → 四條一樣的尖沙地，梳子更明顯；沙漠的掩護都比機體矮；沙丘大多落在區域外面）：
  //   只有 1～2 條公路往外伸（強度 0.05～0.2、範圍 8～20 格）、邊界加二維雜訊（±0.12：海灣、市區的小島）、
  //   沙漠裡 3～5 座擋視線的小方山（懸崖，半徑 4～7）、沙丘只放在作戰區域附近、邊界上一座加油站廣場（據點）
  const hwRows = roads.filter(o => o.dir === 'h' && o.type !== 'street').map(o => [o.y, o.y + o.h]);
  const dRow = (r, [a, b]) => r < a ? a - r : r >= b ? r - b + 1 : 0;
  const rib3 = V3 ? hwRows.slice().sort(() => R3() - 0.5).slice(0, 1 + (R3() < 0.5 ? 1 : 0)).map(q => ({ q, k: 0.05 + R3() * 0.15, L: 8 + R3() * 12 })) : [];
  const ribbon = r => V3 ? Math.max(0, ...rib3.map(o => o.k * Math.max(0, 1 - dRow(r, o.q) / o.L))) : V2 ? 0.15 * Math.max(0, 1 - Math.min(...hwRows.map(q => dRow(r, q))) / 12) : 0;
  const N = vnoise(seed + 9), T = desertT(seed, C), frontier = r => V2 ? 0.66 + (N(r / 60, 1.7) - 0.5) * 0.3 + ribbon(r) : 0.66 + (N(r / 30, 1.7) - 0.5) * 0.14;
  const N3 = vnoise(seed + 33), fr = (c, r) => frontier(r) + (V3 ? (N3(c / 25, r / 25) - 0.5) * 0.24 : 0);
  const tOf = (c, r) => T(c + 0.5, r + 0.5, cx);
  // 主要道路裡往沙漠那邊延伸的（橫的）留著當公路，其他的路過了邊界就變沙地
  const keep = new Uint8Array(W * H);
  for (const o of roads) if (o.dir === 'h' && o.type !== 'street') for (let r = o.y; r < o.y + o.h; r++) for (let c = o.x; c < o.x + o.w; c++) if (r >= 0 && c >= 0 && r < H && c < W) keep[r * W + c] = 1;
  const desert = (c, r) => tOf(c, r) > fr(c, r) + (N(c / 7, r / 7) - 0.5) * 0.04;
  // 建築：過了邊界拆掉（留一點當廢棄小屋）；接近邊界的壓低（越往邊緣越矮）
  for (let i = buildings.length - 1; i >= 0; i--) {
    const b = buildings[i], t = tOf(b[0] + b[2] / 2, b[1] + b[3] / 2), f = fr(b[0] + b[2] / 2, b[1] + b[3] / 2);
    if (kinds[i] === 'monument') continue;
    if (t > f) { if (R() < (V2 ? 0.15 : 0.05) && b[2] <= 6 && b[3] <= 6) { b[4] = 1; kinds[i] = 'shack'; b.style = 3; } else { buildings.splice(i, 1); kinds.splice(i, 1); } continue; }
    if (V2 && t > f - BAND && R2() < 0.6 * (1 - (f - t) / BAND)) {   // 越靠邊越常是空地 / 停車場
      const g = R2() < 0.5 ? GROUND.yard : GROUND.lot;
      for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) ground[r][c] = g;
      buildings.splice(i, 1); kinds.splice(i, 1); continue;
    }
    if (t > f - BAND) b[4] = Math.max(1, Math.min(b[4], Math.round(1 + (f - t) / BAND * 2.5)));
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
      if (tOf(c, r) < fr(c, r) + 0.04 || !sandOK(c, r, w, h, 2)) continue;
      buildings.push(Object.assign([c, r, w, h, got ? 2 : 1, got ? 2 : 1], { style: got ? 2 : 1 })); kinds.push(got ? 'motel' : 'gas');
      for (let k = 0; k < 4; k++) props.push({ type: 'car', c: c + ri(-2, w + 1), r: side < 0 ? r + h + 1 : r - 2 });
      got++;
    }
  }
  for (let i = 0, tries = 0; i < (V2 ? 70 : 26) && tries < (V2 ? 5000 : 2000); tries++) {
    const w = ri(3, 6), h = ri(2, 4), c = V3 ? Math.round(cx - C.zoneW / 2 - 10 + R3() * (C.zoneW + 14)) : ri(2, W - 10), r = V3 ? Math.round(cy - C.zoneH / 2 - 10 + R3() * (C.zoneH + 14)) : ri(2, H - 8);
    if (tOf(c, r) < fr(c, r) + 0.06 || !sandOK(c, r, w, h, V2 ? 2 : 3)) continue;
    buildings.push(Object.assign([c, r, w, h, 0, 0], { rock: true, sand: true })); kinds.push('dune'); i++;
  }
  if (!V2) return;
  // 公路兩旁的岩塊（2 × 2，打得碎）
  for (const [a, b] of hwRows) for (let i = 0, tries = 0; i < 14 && tries < 300; tries++) {
    const c = 2 + Math.floor(R2() * (W - 6)), r = R2() < 0.5 ? a - 3 - Math.floor(R2() * 6) : b + 1 + Math.floor(R2() * 6);
    if (tOf(c, r) < fr(c, r) + 0.04 || !sandOK(c, r, 2, 2, 1)) continue;
    buildings.push([c, r, 2, 2, 0, 0]); kinds.push('boulder'); i++;
  }
  for (let i = rounds.length - 1; i > 0; i--) if (desert(Math.floor(rounds[i].x), Math.floor(rounds[i].y))) rounds.splice(i, 1);
  if (V3) {
    // 擋視線的小方山（懸崖，打不壞）：沙漠那一段的作戰區域裡 3～5 座，彼此隔 40 格以上
    const mesas = [];
    for (let t = 0, n = 3 + Math.floor(R3() * 3); mesas.length < n && t < 400; t++) {
      const x = cx - C.zoneW / 2 + 8 + R3() * (C.zoneW - 16), y = cy - C.zoneH / 2 + 8 + R3() * (C.zoneH - 16), rad = 4 + R3() * 3;
      if (tOf(x, y) < fr(x, y) + 0.05 || mesas.some(m => Math.hypot(m.x - x, m.y - y) < 40) || hwRows.some(q => dRow(y, q) < rad + 4) || !sandOK(Math.round(x - rad), Math.round(y - rad), Math.round(rad * 2), Math.round(rad * 2), 2)) continue;
      mesas.push({ x, y });
      for (let r = Math.floor(y - rad - 2); r <= y + rad + 2; r++) for (let c = Math.floor(x - rad - 2); c <= x + rad + 2; c++) if (Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad + (N3(c / 3, r / 3) - 0.5) * 2.5) ground[r][c] = GROUND.cliff;
    }
    // 邊界上的加油站廣場（10 × 8，公路旁邊）
    const o = hw[Math.floor(R3() * hw.length)];
    if (o) for (let t = 0; t < 80; t++) {
      const c = Math.round(cx - C.zoneW / 2 + R3() * C.zoneW), r = R3() < 0.5 ? o.y - 9 : o.y + o.h + 1, tt = tOf(c + 5, r + 4) - fr(c + 5, r + 4);
      if (Math.abs(c + 5 - cx) > C.zoneW / 2 - 12 || tt < -0.03 || tt > 0.06) continue;
      clearOn((a, b) => a >= c && a < c + 10 && b >= r && b < r + 8);
      for (let y = r; y < r + 8; y++) for (let x = c; x < c + 10; x++) ground[y][x] = GROUND.plaza;
      buildings.push(Object.assign([c + 3, r + (r < o.y ? 1 : 5), 4, 2, 1, 1], { style: 1 })); kinds.push('gas');
      break;
    }
  }
  return { startOK: (c, r) => !desert(c, r) && tOf(c, r) < fr(c, r) - 0.08 };
}
function buried(X) {
  const { seed, W, H, C, ground, buildings, kinds, props, roads, rounds, R, ri } = X;
  const N = vnoise(seed + 21), V2 = C.ver >= 2, R2 = rng(seed * 101 + 19), V3 = C.ver >= 3, R3 = rng(seed * 131 + 19);
  // 第三版（評審：瓦礫太多變成擠的舊城、沙地不見了、倒下的高樓太少、街道還是新市鎮的）：
  //   塌掉的地只在 6 × 6 以上的地留 1～2 堆瓦礫；還站著的 5 層以上的樓 35% 倒下來（長度 = 樓層 × 1.5，最多 14）；
  //   2～3 片清空的沙地盆地（直徑 25～35，裡面 3～5 座大沙丘、一棟倒下的樓）；兩成多的街道被橫過街的沙丘埋住（打得掉，逼人繞路）
  // 第二版（評審：街道就是新市鎮、塌掉的地整片空掉沒有掩護、沙丘太矮太少）：
  //   塌掉的地留 2～4 堆瓦礫（1～2 層）；5 層以上塌掉的有一半倒在旁邊的街上（2 層高、3 寬、長度 = 樓層數，前端留 4 格的路）；
  //   沒有斜的大道（citygen.js），改成主要橫路中間一段一段半埋的高架殘骸；沙丘 60 → 110、大一點、順著同一個風向排
  const occ = new Uint8Array(W * H);
  const mark = (b, v) => { for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) if (r >= 0 && c >= 0 && r < H && c < W) occ[r * W + c] = v; };
  if (V2) for (const b of buildings) mark(b, 1);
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
      buildings.splice(i, 1); kinds.splice(i, 1);
      if (V2) {
        mark(b, 0);
        const RB = V3 ? R3 : R2;
        for (let k = 0, n = V3 ? (b[2] >= 6 && b[3] >= 6 ? 1 + Math.floor(R3() * 2) : 0) : 2 + Math.floor(R2() * 3); k < n && b[2] >= 2 && b[3] >= 2; k++) {
          const w = Math.min(b[2], 1 + Math.floor(RB() * 3)), h = Math.min(b[3], 1 + Math.floor(RB() * 3)), x = b[0] + Math.floor(RB() * (b[2] - w + 1)), y = b[1] + Math.floor(RB() * (b[3] - h + 1));
          let free = true; for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (occ[r * W + c]) free = false;
          if (!free) continue;
          const nb = Object.assign([x, y, w, h, 1 + Math.floor(RB() * 2), 3], { style: 3 }); buildings.push(nb); kinds.push('rubble'); mark(nb, 1);
        }
        if (b[4] >= 5 && R2() < 0.5) fall(b, R2, Math.min(14, b[4]));   // 倒下的高樓
      }
      continue;
    }
    if (R() < 0.3 && b[2] >= 3 && b[3] >= 3) b[4] = Math.max(b[4], ri(4, 8));   // 留下來的高樓殘骸（之後再斷頂、半埋）
    if (b[4] >= 3 && R() < 0.4) b[4] = ri(Math.ceil(b[4] * 0.5), b[4] - 1);   // 斷頂
    b.sink = b[4] >= 2 ? ri(0, Math.min(2, b[4] - 1)) : 0;
    const up = b[4] - b.sink;
    if (R() < 0.6) b.style = 3;
  }
  function fall(b, RF, L) {
          const d = Math.floor(RF() * 4), horiz = d < 2, sg = d % 2 ? 1 : -1;
          const along = horiz ? b[3] : b[2], off = Math.floor(RF() * Math.max(1, along - 3));
          let run = 0;
          for (; run < L + 4; run++) {
            let hit = false;
            for (let k = 0; k < 3 && !hit; k++) {
              const c = horiz ? (sg > 0 ? b[0] + b[2] + run : b[0] - 1 - run) : b[0] + off + k, r = horiz ? b[1] + off + k : (sg > 0 ? b[1] + b[3] + run : b[1] - 1 - run);
              if (c < 2 || r < 2 || c >= W - 2 || r >= H - 2 || occ[r * W + c] || ground[r][c] === GROUND.water) hit = true;
            }
            if (hit) break;
          }
          const len = Math.min(L, run - 4);
          if (len >= 4) {
            const nb = horiz ? [sg > 0 ? b[0] + b[2] : b[0] - len, b[1] + off, len, 3, 2, 3] : [b[0] + off, sg > 0 ? b[1] + b[3] : b[1] - len, 3, len, 2, 3];
            if (nb[2] > 0 && nb[3] > 0 && (horiz ? b[3] : b[2]) >= 3) { buildings.push(Object.assign(nb, { style: 3 })); kinds.push('wreck'); mark(nb, 1); return true; }
          }
  }
  // 第三版：還站著的高樓 35% 倒下來
  if (V3) for (let i = buildings.length - 1; i >= 0; i--) {
    const b = buildings[i];
    if (b[4] < 5 || !['downtown', 'midtown', 'residential', 'industrial'].includes(kinds[i]) || R3() >= 0.35) continue;
    mark(b, 0);
    const keep = buildings.length;
    if (fall(b, R3, Math.min(14, Math.floor(b[4] * 1.5)))) { buildings.splice(i, 1); kinds.splice(i, 1); for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) ground[r][c] = GROUND.vacant; }
    else mark(b, 1);
  }
  for (let i = props.length - 1; i >= 0; i--) if (props[i].type === 'tree' ? R() < 0.85 : R() < 0.6) props.splice(i, 1);
  // 第二版：主要橫路中間一段一段半埋的高架殘骸（8～14 格、中間斷 4～6 格；跟直的路交叉的地方不蓋）
  if (V2) {
    const main = roads.filter(o => o.dir === 'h' && o.type !== 'street').sort((a, b) => Math.abs(a.y + a.h / 2 - X.cy) - Math.abs(b.y + b.h / 2 - X.cy))[0];
    const crossV = c => roads.some(o => o.dir === 'v' && o.type !== 'street' && c >= o.x - 2 && c < o.x + o.w + 2);
    const nearR = (c, r) => rounds.some(o => Math.hypot(c - o.x, r - o.y) < o.R + 3);
    if (main) for (let c = 4 + Math.floor(R2() * 6); c < W - 18;) {
      const len = 8 + Math.floor(R2() * 7), r = main.y + Math.floor(main.h / 2) - 1;
      let ok = true; for (let x = c; x < c + len; x++) if (crossV(x) || nearR(x, r)) ok = false;
      if (ok) { const nb = Object.assign([c, r, len, 3, 3, 3], { sink: 1 }); buildings.push(nb); kinds.push('highway'); c += len + 4 + Math.floor(R2() * 3); }
      else c += 3;
    }
    const hc = new Set(); buildings.forEach((b, i) => { if (kinds[i] === 'highway') for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) hc.add(r * W + c); });
    for (let i = props.length - 1; i >= 0; i--) if (hc.has(props[i].r * W + props[i].c)) props.splice(i, 1);
  }
  // 第三版：清空的沙地盆地（2～3 片，直徑 25～35）：裡面 3～5 座大沙丘、一棟倒下的樓
  if (V3) {
    const { cx, cy } = X, basins = [];
    for (let t = 0, n = 2 + Math.floor(R3() * 2); basins.length < n && t < 200; t++) {
      const x = cx + (R3() - 0.5) * (C.zoneW - 50), y = cy + (R3() - 0.5) * (C.zoneH - 50), rad = 12.5 + R3() * 5;
      if (basins.some(o => Math.hypot(o.x - x, o.y - y) < o.rad + rad + 12) || rounds.some(o => Math.hypot(o.x - x, o.y - y) < o.R + rad + 4)) continue;
      basins.push({ x, y, rad });
      const inB = (c, r) => Math.hypot(c + 0.5 - x, r + 0.5 - y) < rad + (N(c / 4, r / 4) - 0.5) * 3;
      X.clearOn(inB);
      for (let r = Math.floor(y - rad - 2); r <= y + rad + 2; r++) for (let c = Math.floor(x - rad - 2); c <= x + rad + 2; c++) if (inB(c, r) && ground[r]?.[c] != null && ground[r][c] !== GROUND.water) ground[r][c] = GROUND.sand;
      const solid = new Set(); for (const b of buildings) for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) solid.add(r * W + c);
      const free = (x0, y0, w, h, pad) => { for (let r = y0 - pad; r < y0 + h + pad; r++) for (let c = x0 - pad; c < x0 + w + pad; c++) if (solid.has(r * W + c) || !inB(c, r)) return false; return true; };
      const put = (b, kind, extra) => { buildings.push(Object.assign(b, extra)); kinds.push(kind); for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) solid.add(r * W + c); };
      for (let k = 0, m = 3 + Math.floor(R3() * 3), tt = 0; k < m && tt < 60; tt++) {
        const along = 8 + Math.floor(R3() * 5), thick = 4 + Math.floor(R3() * 3), hz = R3() < 0.5, w = hz ? along : thick, h = hz ? thick : along;
        const bx = Math.round(x - rad + 2 + R3() * (2 * rad - w - 4)), by = Math.round(y - rad + 2 + R3() * (2 * rad - h - 4));
        if (free(bx, by, w, h, 3)) { put([bx, by, w, h, 0, 0], 'dune', { rock: true, sand: true, hk: 0.62 }); k++; }
      }
      for (let tt = 0; tt < 40; tt++) {
        const L = 8 + Math.floor(R3() * 5), hz = R3() < 0.5, w = hz ? L : 3, h = hz ? 3 : L, bx = Math.round(x - rad + 2 + R3() * (2 * rad - w - 4)), by = Math.round(y - rad + 2 + R3() * (2 * rad - h - 4));
        if (free(bx, by, w, h, 3)) { put([bx, by, w, h, 2, 3], 'wreck', { style: 3 }); break; }
      }
    }
    // 埋住街道的沙丘：兩成多的路（支路 / 幹道）在區域裡某一段，橫過整條路的沙丘（2～3 格厚）
    const solid = new Set(); for (const b of buildings) for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) solid.add(r * W + c);
    for (const o of roads) {
      if ((o.type !== 'street' && o.type !== 'avenue') || R3() >= 0.25) continue;
      const v = o.dir === 'v', a0 = v ? Math.max(o.y, cy - C.zoneH / 2 + 8) : Math.max(o.x, cx - C.zoneW / 2 + 8), a1 = v ? Math.min(o.y + o.h, cy + C.zoneH / 2 - 8) : Math.min(o.x + o.w, cx + C.zoneW / 2 - 8);
      if (a1 - a0 < 12 || (v ? Math.abs(o.x - cx) > C.zoneW / 2 - 4 : Math.abs(o.y - cy) > C.zoneH / 2 - 4)) continue;
      for (let t = 0; t < 10; t++) {
        const a = Math.round(a0 + 3 + R3() * (a1 - a0 - 8)), th = 2 + Math.floor(R3() * 2), b = v ? [o.x, a, o.w, th] : [a, o.y, th, o.h];
        let ok = true;
        for (let r = b[1] - 1; r < b[1] + b[3] + 1 && ok; r++) for (let c = b[0]; c < b[0] + b[2]; c++) if (solid.has(r * W + c) || ground[r]?.[c] === GROUND.water || rounds.some(q => Math.hypot(c - q.x, r - q.y) < q.R + 3)) { ok = false; break; }
        if (!ok) continue;
        buildings.push(Object.assign([...b, 0, 0], { rock: true, sand: true, hk: 0.62 })); kinds.push('dune');
        for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) { solid.add(r * W + c); if (ground[r][c] !== GROUND.water) ground[r][c] = GROUND.sand; }
        break;
      }
    }
    for (let i = props.length - 1; i >= 0; i--) if (solid.has(props[i].r * W + props[i].c)) props.splice(i, 1);
  }
  // 沙丘：堆在沙地上（街上也會有，可以打掉）
  occ.fill(0);
  for (const b of buildings) for (let r = b[1] - 2; r < b[1] + b[3] + 2; r++) for (let c = b[0] - 2; c < b[0] + b[2] + 2; c++) if (r >= 0 && c >= 0 && r < H && c < W) occ[r * W + c] = 1;
  const windX = R2() < 0.5;   // 第二版：沙丘順著風向排（長邊跟風向平行）
  for (let i = 0, tries = 0; i < (V2 ? 110 : 60) && tries < (V2 ? 6000 : 3000); tries++) {
    const a = V2 ? 5 + Math.floor(R2() * 8) : 0, b2 = V2 ? 3 + Math.floor(R2() * 4) : 0;
    const w = V2 ? (windX ? a : b2) : ri(3, 6), h = V2 ? (windX ? b2 : a) : ri(2, 4), c = ri(4, W - (V2 ? 16 : 10)), r = ri(4, H - (V2 ? 14 : 8));
    let ok = true;
    for (let y = r; y < r + h && ok; y++) for (let x = c; x < c + w; x++) if (occ[y * W + x] || ground[y][x] !== GROUND.sand) { ok = false; break; }
    if (!ok) continue;
    buildings.push(Object.assign([c, r, w, h, 0, 0], { rock: true, sand: true }, V2 ? { hk: 0.62 } : {})); kinds.push('dune'); i++;
    for (let y = r - 2; y < r + h + 2; y++) for (let x = c - 2; x < c + w + 2; x++) occ[y * W + x] = 1;
  }
}
