// ---------- 都市地圖的素材（2026-12-06，試作）：citygen.js 產生的城市 → 遊戲用的地圖 ----------
// 還沒放進任何模式：只有開發用的入口（網址 ?city=種子，或 __dbg.startCity(種子)）
// cityGameMap(seed) 回傳 loadMap / setLayout 用的地圖，另外帶三個給 arena.js 用的東西：
//   paintFloor(ctx, PX)：地板貼圖 —— 柏油（車道白虛線、對向雙黃線、路口的斑馬線、圓環的環線）、人行道（地磚縫、路緣石）、
//                         分隔島和圓環的島（草地 + 路緣）、公園、廣場（石板）、停車場（白色停車格）、空地（碎石）、前院
//   floorH(c, r)：地板高度 —— 路面最低、人行道和分隔島高一點（路緣石的高低差 arena.js 會自動補側面）
//   decor()：作戰區域外面的城市（看得到、進不去）：便宜的方塊（每層一圈深色的窗帶）、外面那段高架（橋面 + 橋墩）
// 作戰區域裡面的建築、高架道路、紀念碑走 buildings.js（打得壞）；路邊的東西（路燈、紅綠燈、樹、車）走 clutter.js（踩得扁）
import * as THREE from 'three';
import { HEADLESS, UNIT_BOX } from './core.js';
import { GROUND, cityMap } from './citygen.js';

const hash = (c, r, s = 0) => { const v = Math.sin(c * 127.1 + r * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
const STYLE = { downtown: () => 1, midtown: u => (u < 0.5 ? 1 : 2), residential: u => Math.floor(u * 3), industrial: () => 0, container: () => 0 };

const START_IN = 16;   // 出發點離作戰區域邊界幾格
export function cityGameMap(seed = 1) {
  const M = cityMap(seed), Z = M.combat, { W, H } = M;
  const overlap = ([c, r, w, h]) => c < Z.x + Z.w && c + w > Z.x && r < Z.y + Z.h && r + h > Z.y;
  const inside = [], outside = [];
  M.buildings.forEach((b, i) => {
    const kind = M.kinds[i], [c, r, w, h, f] = b;
    let E;
    if (kind === 'highway') E = Object.assign([c, r, w, h, 2, 0], { hwy: true });
    else if (kind === 'monument') E = Object.assign([c, r, w, h, 4, 0], { monument: true });
    else E = [c, r, w, h, f, STYLE[kind](hash(c, r, 9))];
    (overlap(b) ? inside : outside).push({ E, kind });
  });
  const map = {
    id: M.id, city: true, terrain: 'city', W, H, grid: M.grid, combat: Z, ground: M.ground, roads: M.roads, roundabouts: M.roundabouts, center: M.center,
    buildings: inside.map(o => o.E), scenery: outside,
    clutter: cityClutter(M),
  };
  map.floorH = (c, r) => FLOOR_H[M.ground[r]?.[c]] ?? -0.05;
  map.paintFloor = (x2, PX) => paintFloor(M, x2, PX);
  map.decor = () => decor(M, outside);
  // 出發點（2026-12-06 玩家提案）：作戰區域的某一個角落、離空氣牆 START_IN 格左右的路上 → 從邊邊攻進市區；哪個角落照種子
  //   找離那一點最近的車道（不是建築、不是分隔島）；面向市中心（map.startYaw）
  const [cx, cy] = M.center, k = Math.floor(hash(seed, 7, 3) * 4), sx = k & 1 ? Z.x + Z.w - START_IN : Z.x + START_IN, sy = k & 2 ? Z.y + Z.h - START_IN : Z.y + START_IN;
  let best = null, bd = Infinity;
  for (let r = Z.y + 6; r <= Z.y + Z.h - 7; r++) for (let c = Z.x + 6; c <= Z.x + Z.w - 7; c++) {   // 整個作戰區域找最近的（港區的角落可能在海上）
    if (M.grid[r][c] !== '.' || M.ground[r][c] !== GROUND.road) continue;
    let ok = true;
    for (let dr = -2; dr <= 2 && ok; dr++) for (let dc = -2; dc <= 2 && ok; dc++) if (M.grid[r + dr]?.[c + dc] !== '.') ok = false;   // 周圍 5 × 5 都空（機體寬 1.7 格）
    const d = Math.hypot(c - sx, r - sy);
    if (ok && d < bd) { bd = d; best = [c, r]; }
  }
  const [bc, br] = best ?? [cx, cy + M.roundabouts[0].R + 3];
  map.start = { x: bc + 0.5 - W / 2, z: br + 0.5 - H / 2 };
  map.startYaw = Math.atan2(cx - bc, cy - br);
  // 王牌戰（2026-12-07：王牌戰也改在市區）：對手在出發點往市中心 55% 的地方，附近的路上找 8 個站得住、彼此隔 5 格的點
  const fx = bc + (cx - bc) * 0.55, fy = br + (cy - br) * 0.55, spots = [], cands = [];
  for (let r = Z.y + 6; r <= Z.y + Z.h - 7; r++) for (let c = Z.x + 6; c <= Z.x + Z.w - 7; c++) {
    if (M.grid[r][c] !== '.' || Math.abs(c - fx) > 40 || Math.abs(r - fy) > 40) continue;
    let ok = true;
    for (let dr = -2; dr <= 2 && ok; dr++) for (let dc = -2; dc <= 2 && ok; dc++) if (M.grid[r + dr]?.[c + dc] !== '.') ok = false;
    if (ok) cands.push([c, r, Math.hypot(c - fx, r - fy)]);
  }
  cands.sort((a, b) => a[2] - b[2]);
  for (const [c, r] of cands) { if (spots.length >= 8) break; if (spots.every(q => Math.hypot(q[0] - c, q[1] - r) >= 5)) spots.push([c, r]); }
  map.foeSpots = spots.map(([c, r]) => ({ x: c + 0.5 - W / 2, z: r + 0.5 - H / 2 }));
  return map;
}

// 地板高度：柏油最低，人行道 / 廣場 / 前院高 0.04（≈ 14 公分的路緣石），分隔島、圓環的島、公園的土再高一點點
const FLOOR_H = {
  [GROUND.road]: -0.08, [GROUND.walk]: -0.04, [GROUND.plaza]: -0.04, [GROUND.yard]: -0.04, [GROUND.lot]: -0.07,
  [GROUND.median]: -0.03, [GROUND.island]: -0.03, [GROUND.park]: -0.035, [GROUND.vacant]: -0.06,
};

// ---------- 地板貼圖 ----------
function paintFloor(M, g, PX) {
  const { W, H } = M, q = PX / 14;
  const isRoad = (c, r) => M.ground[r]?.[c] === GROUND.road;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const t = M.ground[r][c], x = c * PX, y = r * PX, u = hash(c, r), v = hash(c, r, 1);
    if (M.grid[r][c] === '#') { g.fillStyle = '#2a2d32'; g.fillRect(x, y, PX, PX); continue; }
    if (t === GROUND.road || t === GROUND.lot) {
      const k = 50 + Math.floor(u * 6); g.fillStyle = `rgb(${k},${k + 2},${k + 6})`; g.fillRect(x, y, PX, PX);
      // 柏油的小補丁、油漬
      if (v < 0.12) { g.fillStyle = 'rgba(20,22,26,.35)'; g.fillRect(x + u * PX * 0.5, y + v * PX * 4, PX * 0.5, PX * 0.35); }
      if (u > 0.93) { g.fillStyle = 'rgba(30,30,30,.4)'; g.beginPath(); g.arc(x + PX / 2, y + PX / 2, PX * 0.3, 0, 7); g.fill(); }
      if (t === GROUND.lot) {   // 停車格：直的白線，每格一條
        g.fillStyle = 'rgba(220,220,210,.55)'; g.fillRect(x, y + 2 * q, Math.max(1, q), PX - 4 * q);
      }
    } else if (t === GROUND.walk || t === GROUND.plaza || t === GROUND.yard) {
      const base = t === GROUND.plaza ? 150 : t === GROUND.yard ? 98 : 128, k = base + Math.floor(u * 8);
      g.fillStyle = t === GROUND.yard ? `rgb(${k - 10},${k},${k - 18})` : `rgb(${k},${k - 2},${k - 8})`; g.fillRect(x, y, PX, PX);
      // 地磚縫（人行道一格四塊、廣場一格九塊）
      const n = t === GROUND.plaza ? 3 : 2;
      g.fillStyle = 'rgba(40,40,40,.22)';
      for (let i = 0; i < n; i++) { g.fillRect(x + i * PX / n, y, Math.max(1, q * 0.7), PX); g.fillRect(x, y + i * PX / n, PX, Math.max(1, q * 0.7)); }
      // 路緣石：貼著馬路那一邊一條淺色
      g.fillStyle = 'rgba(205,200,188,.85)';
      if (isRoad(c - 1, r)) g.fillRect(x, y, 2 * q, PX);
      if (isRoad(c + 1, r)) g.fillRect(x + PX - 2 * q, y, 2 * q, PX);
      if (isRoad(c, r - 1)) g.fillRect(x, y, PX, 2 * q);
      if (isRoad(c, r + 1)) g.fillRect(x, y + PX - 2 * q, PX, 2 * q);
    } else if (t === GROUND.median || t === GROUND.island || t === GROUND.park) {
      const k = Math.floor(u * 10);
      g.fillStyle = `rgb(${62 + k},${88 + k},${48 + k})`; g.fillRect(x, y, PX, PX);
      if (v < 0.35) { g.fillStyle = 'rgba(30,50,20,.35)'; g.fillRect(x + v * PX, y + u * PX * 0.6, PX * 0.4, PX * 0.3); }
      if (t !== GROUND.park) {   // 分隔島 / 圓環的島：一圈路緣石
        g.fillStyle = 'rgba(200,196,184,.9)';
        if (isRoad(c - 1, r)) g.fillRect(x, y, 2 * q, PX);
        if (isRoad(c + 1, r)) g.fillRect(x + PX - 2 * q, y, 2 * q, PX);
        if (isRoad(c, r - 1)) g.fillRect(x, y, PX, 2 * q);
        if (isRoad(c, r + 1)) g.fillRect(x, y + PX - 2 * q, PX, 2 * q);
      }
    } else if (t === GROUND.vacant) {
      const k = Math.floor(u * 10); g.fillStyle = `rgb(${96 + k},${86 + k},${72 + k})`; g.fillRect(x, y, PX, PX);
      g.fillStyle = 'rgba(50,44,36,.5)';
      for (let i = 0; i < 4; i++) g.fillRect(x + hash(c, r, 10 + i) * (PX - 3 * q), y + hash(c, r, 20 + i) * (PX - 3 * q), 3 * q, 2 * q);
    }
  }
  // 車道線：只畫在只屬於一條路、不在圓環裡的格子（路口不畫）
  const cover = new Uint8Array(W * H);
  for (const o of M.roads) for (let r = o.y; r < o.y + o.h; r++) for (let c = o.x; c < o.x + o.w; c++) if (r >= 0 && c >= 0 && r < H && c < W) cover[r * W + c]++;
  const inRound = (c, r) => M.roundabouts.some(o => Math.hypot(c + 0.5 - o.x, r + 0.5 - o.y) < o.R + 0.5);
  const free = (c, r) => r >= 0 && c >= 0 && r < H && c < W && M.ground[r][c] === GROUND.road && cover[r * W + c] === 1 && !inRound(c, r);
  const WH = 'rgba(228,226,214,.8)', YE = 'rgba(226,182,60,.9)', lw = Math.max(1, 1.3 * q);
  const line = (o, off, col, dash) => {
    g.fillStyle = col;
    const n = o.dir === 'v' ? H : W;
    for (let i = 0; i < n; i++) {
      const c = o.dir === 'v' ? o.x + Math.floor(off) : i, r = o.dir === 'v' ? i : o.y + Math.floor(off);
      if (!free(c, r) || (dash && i % 2)) continue;
      if (o.dir === 'v') g.fillRect((o.x + off) * PX - lw / 2, i * PX, lw, dash ? PX * 0.75 : PX);
      else g.fillRect(i * PX, (o.y + off) * PX - lw / 2, dash ? PX * 0.75 : PX, lw);
    }
  };
  for (const o of M.roads) {
    if (o.type === 'blvd') { for (const k of [1, 2, 3, 7, 8, 9]) line(o, k, WH, true); }
    else if (o.type === 'hwy') { for (const k of [1, 2, 3, 8, 9, 10]) line(o, k, WH, true); }
    else if (o.type === 'avenue') { line(o, 1, WH, true); line(o, 2.42, YE, false); line(o, 2.58, YE, false); line(o, 4, WH, true); }
    else { line(o, 1.94, YE, false); line(o, 2.06, YE, false); }
  }
  // 斑馬線：路進路口之前那一格，整條路寬橫的白條
  g.fillStyle = 'rgba(230,228,218,.75)';
  for (const o of M.roads) {
    const n = o.dir === 'v' ? H : W, wd = o.dir === 'v' ? o.w : o.h;
    for (let i = 1; i < n - 1; i++) for (const d of [-1, 1]) {
      const at = (j, k) => o.dir === 'v' ? [o.x + k, j] : [j, o.y + k];
      const [c, r] = at(i, Math.floor(wd / 2)), [c2, r2] = at(i + d, Math.floor(wd / 2));
      if (!free(c, r) || free(c2, r2) || !(M.ground[r2]?.[c2] === GROUND.road) || inRound(c2, r2)) continue;
      for (let k = 0; k < wd; k++) {
        const [cc, rr] = at(i, k);
        if (M.ground[rr]?.[cc] !== GROUND.road) continue;
        for (let s = 0; s < 3; s++) {
          if (o.dir === 'v') g.fillRect(cc * PX + (s * 5 + 1) * q, rr * PX + 2 * q, 3 * q, PX - 4 * q);
          else g.fillRect(cc * PX + 2 * q, rr * PX + (s * 5 + 1) * q, PX - 4 * q, 3 * q);
        }
      }
    }
  }
  // 圓環：繞一圈的白虛線
  for (const o of M.roundabouts) {
    g.strokeStyle = WH; g.lineWidth = lw; g.setLineDash([PX * 0.8, PX * 0.8]);
    g.beginPath(); g.arc(o.x * PX, o.y * PX, (o.island + (o.R - o.island) / 2) * PX, 0, 7); g.stroke();
    g.setLineDash([]);
  }
}

// ---------- 路邊的東西（clutter.js 的物件）----------
// 路燈：路緣那一圈人行道每 5 格左右一支，燈朝馬路；紅綠燈：街角（兩邊都是路）；樹：分隔島、公園、圓環的島；車：路上 / 停車場
function cityClutter(M) {
  const { W, H } = M, Z = M.combat, out = [], pad = 10;
  const near = (c, r) => c >= Z.x - pad && r >= Z.y - pad && c < Z.x + Z.w + pad && r < Z.y + Z.h + pad;
  const G_ = (c, r) => M.ground[r]?.[c];
  const road = (c, r) => G_(c, r) === GROUND.road;
  const wx = c => c - W / 2 + 0.5, wz = r => r - H / 2 + 0.5;
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    if (!near(c, r) || G_(c, r) !== GROUND.walk) continue;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => road(c + a, r + b));
    if (!dirs.length) continue;
    const hx = dirs.some(([a]) => a), hz = dirs.some(([, b]) => b);
    if (hx && hz && road(c + dirs.find(([a]) => a)[0], r + dirs.find(([, b]) => b)[1])) {   // 街角：紅綠燈
      const [a] = dirs.find(([a]) => a), [, b] = dirs.find(([, b]) => b);
      out.push({ type: 'signal', x: wx(c) + a * 0.3, z: wz(r) + b * 0.3, yaw: Math.atan2(-b, a) });
      continue;
    }
    if (dirs.length === 1 && hash(c, r, 3) < 0.2) {
      const [a, b] = dirs[0];
      out.push({ type: 'lamp', x: wx(c) + a * 0.35, z: wz(r) + b * 0.35, yaw: Math.atan2(-b, a) });
    }
  }
  for (const p of M.props) {
    if (!near(p.c, p.r)) continue;
    if (p.type === 'tree') out.push({ type: 'tree', x: wx(p.c) + (hash(p.c, p.r, 4) - 0.5) * 0.4, z: wz(p.r) + (hash(p.c, p.r, 5) - 0.5) * 0.4, yaw: hash(p.c, p.r, 6) * 3, u: hash(p.c, p.r, 7) });
    else {
      // 車：照所在那條路的方向停（停車場隨便）
      const o = M.roads.find(o => p.c >= o.x && p.c < o.x + o.w && p.r >= o.y && p.r < o.y + o.h);
      const yaw = (o ? (o.dir === 'v' ? Math.PI / 2 : 0) : (hash(p.c, p.r) < 0.5 ? 0 : Math.PI / 2)) + (hash(p.c, p.r, 8) - 0.5) * 0.3;
      out.push({ type: 'car', x: wx(p.c), z: wz(p.r), yaw, u: hash(p.c, p.r, 9) });
    }
  }
  // 圓環的島：一圈樹
  for (const o of M.roundabouts) for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2, rr = o.island - 0.9;
    out.push({ type: 'tree', x: o.x + Math.cos(a) * rr - W / 2, z: o.y + Math.sin(a) * rr - H / 2, yaw: a, u: hash(i, o.x) });
  }
  return out;
}

// ---------- 作戰區域外面：便宜的方塊城市 ----------
const ZC = { container: 0x7a5a48, downtown: 0x9a8a6a, midtown: 0x7c8590, residential: 0x8e7462, industrial: 0x7a8072, monument: 0xc9c3b4 };
function decor(M, outside) {
  if (HEADLESS) return [];
  const { W, H } = M, boxes = [];
  const box = (x, y, z, sx, sy, sz, c) => boxes.push([x, y, z, sx, sy, sz, c]);
  for (const { E, kind } of outside) {
    const [c, r, w, h, f] = E, x = c + w / 2 - W / 2, z = r + h / 2 - H / 2;
    if (kind === 'highway') {
      const alongX = w >= h, L = alongX ? w : h;
      box(x, 1.75, z, w, 0.5, h, 0x5a5d63);                                         // 橋面
      box(x, 2.08, z, alongX ? w : 0.1, 0.16, alongX ? 0.1 : h, 0x9da0a5);           // 護欄（中間一道當作分隔）
      for (let t = 1; t < L; t += 3) {
        const px = alongX ? c + t + 0.5 - W / 2 : x, pz = alongX ? z : r + t + 0.5 - H / 2;
        box(px, 0.75, pz, alongX ? 0.5 : 1, 1.5, alongX ? 1 : 0.5, 0x84878c);       // 橋墩
      }
      continue;
    }
    const hgt = f + 0.25, col = ZC[kind] ?? 0x888888;
    box(x, hgt / 2, z, w, hgt, h, col);
    box(x, hgt + 0.04, z, w - 0.3, 0.08, h - 0.3, 0x4a4844);                          // 屋頂
    for (let k = 0; k < f; k++) if (kind !== 'industrial' || k === 0) box(x, k + 0.55, z, w + 0.04, 0.32, h + 0.04, k === 0 ? 0x2a2e34 : 0x30363e);   // 每層一圈窗帶
  }
  // 水面（河岸、港區，2026-12-07）：水的格子在遊戲裡是懸空 'v'（地板挖掉）→ 下面鋪一層水；一列一列合併成長條
  //   橋（路的格子旁邊就是水）和碼頭邊：一道矮護欄（只是外觀，水本來就走不過去）
  const isW = (c, r) => M.ground[r]?.[c] === GROUND.water;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (!isW(c, r)) continue;
    let e = c; while (e < W && isW(e, r)) e++;
    box((c + e) / 2 - W / 2, -0.32, r + 0.5 - H / 2, e - c, 0.06, 1, 0x1e4256);
    c = e - 1;
  }
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    if (isW(c, r) || M.grid[r][c] === '#') continue;
    const x = c + 0.5 - W / 2, z = r + 0.5 - H / 2, rail = M.ground[r][c] === GROUND.road ? 0x9aa0a6 : 0x6c6a64;
    if (isW(c, r - 1)) box(x, 0.22, z - 0.45, 1, 0.44, 0.1, rail);
    if (isW(c, r + 1)) box(x, 0.22, z + 0.45, 1, 0.44, 0.1, rail);
    if (isW(c - 1, r)) box(x - 0.45, 0.22, z, 0.1, 0.44, 1, rail);
    if (isW(c + 1, r)) box(x + 0.45, 0.22, z, 0.1, 0.44, 1, rail);
  }
  const mesh = new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshLambertMaterial({ color: 0xffffff }), Math.max(1, boxes.length));
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  boxes.forEach(([x, y, z, sx, sy, sz, c], i) => { m4.makeScale(sx, sy, sz).setPosition(x, y, z); mesh.setMatrixAt(i, m4); mesh.setColorAt(i, col.setHex(c)); });
  mesh.count = boxes.length;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return [mesh];
}
