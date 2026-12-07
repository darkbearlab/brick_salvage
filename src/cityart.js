// ---------- 都市地圖的素材（2026-12-06，試作）：citygen.js 產生的城市 → 遊戲用的地圖 ----------
// 還沒放進任何模式：只有開發用的入口（網址 ?city=種子，或 __dbg.startCity(種子)）
// cityGameMap(seed) 回傳 loadMap / setLayout 用的地圖，另外帶三個給 arena.js 用的東西：
//   paintFloor(ctx, PX)：地板貼圖 —— 柏油（車道白虛線、對向雙黃線、路口的斑馬線、圓環的環線）、人行道（地磚縫、路緣石）、
//                         分隔島和圓環的島（草地 + 路緣）、公園、廣場（石板）、停車場（白色停車格）、空地（碎石）、前院
//   floorH(c, r)：地板高度 —— 路面最低、人行道和分隔島高一點（路緣石的高低差 arena.js 會自動補側面）
//   decor()：作戰區域外面的城市（看得到、進不去）：便宜的方塊（每層一圈深色的窗帶）、外面那段高架（橋面 + 橋墩）
// 作戰區域裡面的建築、高架道路、紀念碑走 buildings.js（打得壞）；路邊的東西（路燈、紅綠燈、樹、車）走 clutter.js（踩得扁）
import * as THREE from 'three';
import { GFX, HEADLESS, UNIT_BOX } from './core.js';
import { GROUND, cityMap } from './citygen.js';
import { fogMaterial } from './fog.js';

const hash = (c, r, s = 0) => { const v = Math.sin(c * 127.1 + r * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
const STYLE = { downtown: () => 1, midtown: u => (u < 0.5 ? 1 : 2), residential: u => Math.floor(u * 3), industrial: () => 0, container: () => 0,
  // 第二批地圖（wildgen.js）：3 砂岩、4 玻璃帷幕、5 木造
  shack: u => (u < 0.5 ? 3 : 0), cabin: () => 5, hall: () => 5, sawmill: () => 0, logs: () => 5, casino: () => 4, resort: () => 4, motel: () => 2, garage: () => 0, chapel: () => 3, gas: () => 1,
  // 地圖第二版（評審後）：瓦礫堆、倒下的高樓、霓虹塔、售票亭 / 公車亭、河堤矮牆、碼頭吊車
  rubble: () => 3, wreck: () => 3, pylon: () => 4, kiosk: () => 1, barrier: () => 0, crane: () => 0 };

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
    else if (kind === 'boulder' || kind === 'dune') E = Object.assign([c, r, w, h, 0, 0], { rock: true, sand: kind === 'dune' }, b.hk ? { hk: b.hk } : {});   // 打得碎的大石頭、沙丘
    else if (kind === 'thicket') E = Object.assign([c, r, w, h, 0, 0], { rock: true, leaf: true, hk: b.hk ?? 0.7 });   // 灌木叢（林道第二版）
    else E = [c, r, w, h, f, b.style ?? STYLE[kind](hash(c, r, 9))];
    if (b.sink) E.sink = Math.min(b.sink, Math.max(0, E[4] - 1));   // 沙埋廢城：半埋、傾斜
    if (b.lean) E.lean = b.lean;
    (overlap(b) ? inside : outside).push({ E, kind });
  });
  const map = {
    id: M.id, city: true, terrain: 'city', layout: M.layout, W, H, grid: M.grid, combat: Z, ground: M.ground, roads: M.roads, roundabouts: M.roundabouts, center: M.center,
    buildings: inside.map(o => o.E), scenery: outside,
    clutter: cityClutter(M),
  };
  if (M.layout === 'grove') { map.foliage = new Uint8Array(W * H); for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (M.ground[r][c] === GROUND.forest) map.foliage[r * W + c] = 1; }   // 林緣擋 AI 視線（arena.js foliageHides）
  map.floorH = (c, r) => FLOOR_H[M.ground[r]?.[c]] ?? -0.05;
  map.paintFloor = (x2, PX) => paintFloor(M, x2, PX);
  map.decor = () => decor(M, outside);
  // 出發點（2026-12-06 玩家提案）：作戰區域的某一個角落、離空氣牆 START_IN 格左右的路上 → 從邊邊攻進市區；哪個角落照種子
  //   找離那一點最近的車道（不是建築、不是分隔島）；面向市中心（map.startYaw）
  //   地圖第二版：M.startAt = [c, r] 指定出發點附近（峽谷的谷口）；M.startOK(c, r) 這個角落能不能用（河岸：跟市中心同一岸、港區：不在海上）→ 換下一個角落
  const [cx, cy] = M.center, k0 = Math.floor(hash(seed, 7, 3) * 4), corner = k => [k & 1 ? Z.x + Z.w - START_IN : Z.x + START_IN, k & 2 ? Z.y + Z.h - START_IN : Z.y + START_IN];
  let [sx, sy] = M.startAt ?? corner(k0);
  if (!M.startAt && M.startOK) for (const x of [0, 1, 2, 3]) { const p = corner(k0 ^ x); if (M.startOK(p[0], p[1])) { [sx, sy] = p; break; } }
  let best = null, bd = Infinity;
  for (let r = Z.y + 6; r <= Z.y + Z.h - 7; r++) for (let c = Z.x + 6; c <= Z.x + Z.w - 7; c++) {   // 整個作戰區域找最近的（港區的角落可能在海上）
    if (M.grid[r][c] !== '.' || (M.ground[r][c] !== GROUND.road && M.ground[r][c] !== GROUND.track)) continue;   // 野外：土路也算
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
  [GROUND.sand]: -0.05, [GROUND.track]: -0.075, [GROUND.rock]: -0.06, [GROUND.forest]: -0.045,
};

// ---------- 地板貼圖 ----------
function paintFloor(M, g, PX) {
  const { W, H } = M, q = PX / 14, wild = M.layout === 'canyon' || M.layout === 'forest' || M.layout === 'grove';
  const isRoad = (c, r) => M.ground[r]?.[c] === GROUND.road;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const t = M.ground[r][c], x = c * PX, y = r * PX, u = hash(c, r), v = hash(c, r, 1);
    if (t === GROUND.cliff) { const k = Math.floor(u * 10); g.fillStyle = `rgb(${104 + k},${72 + k},${54 + k})`; g.fillRect(x, y, PX, PX); continue; }
    if (t === GROUND.woods) { const k = Math.floor(u * 8); g.fillStyle = `rgb(${30 + k},${46 + k},${26 + k})`; g.fillRect(x, y, PX, PX); continue; }
    if (M.grid[r][c] === '#') { g.fillStyle = '#2a2d32'; g.fillRect(x, y, PX, PX); continue; }
    // 野外的地面（2026-12-07）：沙地（風紋）、土路（車轍）、峽谷的岩地（裂紋）、林地（落葉）；野外的「廣場」是夯實的泥地
    if (t === GROUND.sand) {
      const k = Math.floor(u * 8); g.fillStyle = `rgb(${190 + k},${168 + k},${124 + k})`; g.fillRect(x, y, PX, PX);
      g.fillStyle = 'rgba(140,110,70,.28)'; g.fillRect(x, y + ((r * 5 + c * 3) % 7) * PX / 7, PX, Math.max(1, q));
      continue;
    }
    if (t === GROUND.track) {
      const k = Math.floor(u * 8); g.fillStyle = `rgb(${118 + k},${96 + k},${70 + k})`; g.fillRect(x, y, PX, PX);
      if (v < 0.4) { g.fillStyle = 'rgba(60,44,30,.35)'; g.fillRect(x + u * PX * 0.6, y + v * PX * 2, 3 * q, 2 * q); }
      continue;
    }
    if (t === GROUND.rock) {
      const k = Math.floor(u * 10); g.fillStyle = `rgb(${146 + k},${108 + k},${82 + k})`; g.fillRect(x, y, PX, PX);
      if (v < 0.3) { g.fillStyle = 'rgba(70,44,30,.4)'; g.fillRect(x + ((c * 5) % 11) * q, y, Math.max(1, q), PX * 0.6); }
      continue;
    }
    if (t === GROUND.forest) {
      const k = Math.floor(u * 10); g.fillStyle = `rgb(${56 + k},${68 + k},${40 + k})`; g.fillRect(x, y, PX, PX);
      if (v < 0.5) { g.fillStyle = v < 0.25 ? 'rgba(110,80,40,.4)' : 'rgba(30,44,20,.45)'; g.fillRect(x + u * PX * 0.6, y + v * PX, 3 * q, 3 * q); }
      continue;
    }
    if (t === GROUND.plaza && wild) {
      const k = Math.floor(u * 8); g.fillStyle = `rgb(${150 + k},${128 + k},${98 + k})`; g.fillRect(x, y, PX, PX);
      continue;
    }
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
    else if (o.type === 'strip') { for (const k of [2, 4, 12, 14]) line(o, k, WH, true); }   // 賭城大道：兩邊各三線
    else if (o.type === 'track') { /* 只是入口的記號 */ }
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
      out.push({ type: M.layout === 'strip' ? 'lampN' : 'lamp', x: wx(c) + a * 0.35, z: wz(r) + b * 0.35, yaw: Math.atan2(-b, a) });   // 賭城大道（夜裡）：燈會亮
    }
  }
  for (const p of M.props) {
    if (!near(p.c, p.r)) continue;
    if (p.type === 'tree') out.push({ type: M.layout === 'strip' ? 'palm' : 'tree', x: wx(p.c) + (hash(p.c, p.r, 4) - 0.5) * 0.4, z: wz(p.r) + (hash(p.c, p.r, 5) - 0.5) * 0.4, yaw: hash(p.c, p.r, 6) * 3, u: hash(p.c, p.r, 7) });   // 賭城大道的分隔島：棕櫚樹
    else {
      // 車：照所在那條路的方向停（停車場隨便）
      const o = M.roads.find(o => p.c >= o.x && p.c < o.x + o.w && p.r >= o.y && p.r < o.y + o.h);
      const yaw = (o ? (o.dir === 'v' ? Math.PI / 2 : 0) : (hash(p.c, p.r) < 0.5 ? 0 : Math.PI / 2)) + (hash(p.c, p.r, 8) - 0.5) * 0.3;
      out.push({ type: M.layout === 'buried' && hash(p.c, p.r, 10) < 0.6 ? 'sunk' : 'car', x: wx(p.c), z: wz(p.r), yaw, u: hash(p.c, p.r, 9) });   // 沙埋廢城：大多半埋在沙裡
    }
  }
  // 圓環的島：一圈樹
  for (const o of M.roundabouts) for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2, rr = o.island - 0.9;
    out.push({ type: 'tree', x: o.x + Math.cos(a) * rr - W / 2, z: o.y + Math.sin(a) * rr - H / 2, yaw: a, u: hash(i, o.x) });
  }
  if (!HEADLESS) dressing(M, out, near);
  return out;
}

// ---------- 街景（2026-12-07，畫面打磨）：每種骨架多擺一些路邊的東西 ----------
// 全部是 clutter.js 的物件（踩得扁、不擋路、不擋子彈、不影響任何數值）；照地圖已經有的地面種類 / 建築種類決定擺什麼，
//   位置用格子座標的雜湊（同一張地圖每次一樣，不吃亂數）；只放在空的格子（不是建築、不是 '#' / 'v'、還沒放別的東西）
//   市區（市中心 / 河岸 / 港區 / 舊城 / 新市鎮，城郊和賭城大道的市區那段也算）：人行道邊的長椅、垃圾桶、消防栓、路牌；廣場的花台；偶爾一小段施工三角錐
//   港區：碼頭邊一排繫船柱、照明燈柱（燈頭會亮）、貨櫃旁的油桶
//   賭城大道（夜裡）：分隔島的樹換成棕櫚、人行道邊再一排棕櫚；賭場、度假村、霓虹塔、汽車旅館前面的霓虹招牌（發光 + 地上一圈光）；路燈會亮
//   峽谷：礦場營地（小屋附近）的礦車、油桶、木箱；岩地上零星的仙人掌
//   林道：林地上倒下的木頭、樹樁；伐木場旁邊一堆一堆的木材
//   沙埋廢城：沙堆；路上的車大多半埋在沙裡
//   城郊：公路邊一排電線桿；沙漠裡的仙人掌、沙堆
const CITYISH = new Set(['core', 'river', 'port', 'oldtown', 'grid', 'outskirts', 'strip']);
function dressing(M, out, near) {
  const { W, H } = M, L = M.layout;
  const occ = new Uint8Array(W * H), kindAt = new Array(W * H);
  M.buildings.forEach((b, i) => { for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) if (c >= 0 && r >= 0 && c < W && r < H) { occ[r * W + c] = 1; kindAt[r * W + c] = M.kinds[i]; } });
  const used = new Set();
  for (const o of out) used.add(Math.floor(o.z + H / 2) * W + Math.floor(o.x + W / 2));
  const G_ = (c, r) => M.ground[r]?.[c];
  const wx = c => c - W / 2 + 0.5, wz = r => r - H / 2 + 0.5;
  const free = (c, r) => c > 0 && r > 0 && c < W - 1 && r < H - 1 && near(c, r) && M.grid[r][c] === '.' && !occ[r * W + c] && !used.has(r * W + c) && G_(c, r) !== GROUND.water;
  // 長的道具（沙堆、半埋的車、倒木、木頭堆）會轉任意角度：周圍 8 格也要是空地，才不會插進房子、崖壁、密林
  const LONG = new Set(['drift', 'sunk', 'log', 'logpile']);
  const roomy = (c, r) => { for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const cc = c + dc, rr = r + dr; if (M.grid[rr]?.[cc] !== '.' || occ[rr * W + cc] || G_(cc, rr) === GROUND.water) return false; } return true; };
  const put = (type, c, r, yaw = 0, u = 0, ox = 0, oz = 0) => { if (LONG.has(type) && !roomy(c, r)) return; out.push({ type, x: wx(c) + ox, z: wz(r) + oz, yaw, u }); used.add(r * W + c); };
  const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  // 附近 d 格內有沒有某些種類的建築
  const nearKind = (c, r, d, set) => { for (let y = r - d; y <= r + d; y++) for (let x = c - d; x <= c + d; x++) if (x >= 0 && y >= 0 && x < W && y < H && set.has(kindAt[y * W + x])) return true; return false; };
  const yawTo = (a, b) => Math.atan2(a, b);   // 物件的 +z（長椅的正面、招牌的字面）朝 (a, b)
  const cityish = CITYISH.has(L);
  const NEON = new Set(['casino', 'resort', 'pylon', 'motel', 'gas']), PORTK = new Set(['container', 'crane', 'industrial']), CAMP = new Set(['shack', 'garage']), MILL = new Set(['sawmill', 'logs', 'cabin']);
  // 城郊：公路旁一排電線桿（橫的公路上緣外面那一排，每 7 格一根）
  if (L === 'outskirts') for (const o of M.roads) {
    if (o.dir !== 'h' || o.type === 'street') continue;
    for (let c = o.x + 2; c < o.x + o.w; c += 7) if (free(c, o.y - 1)) put('pole', c, o.y - 1, 0, 0, 0, 0.3);
  }
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    if (!free(c, r)) continue;
    const t = G_(c, r), h = hash(c, r, 21), u = hash(c, r, 22);
    const roads = D4.filter(([a, b]) => G_(c + a, r + b) === GROUND.road);
    // 賭城大道：賭場 / 度假村 / 霓虹塔 / 汽車旅館 / 加油站 2 格內（不在車道上）立霓虹招牌，字面朝馬路（旁邊沒有馬路就背對建築）
    if (L === 'strip' && t !== GROUND.road && h < 0.045 && nearKind(c, r, 2, NEON)) {
      const bd = D4.find(([a, b]) => occ[(r + b) * W + c + a]);
      const [a, b] = roads[0] ?? (bd ? [-bd[0], -bd[1]] : D4[Math.floor(u * 4)]);
      put('neon', c, r, yawTo(a, b), u, -a * 0.2, -b * 0.2);
      continue;
    }
    if (cityish && t === GROUND.walk && roads.length === 1) {
      const [a, b] = roads[0];
      if (L === 'strip' && (c + r) % 4 === 0 && hash(c, r, 23) < 0.7) { put('palm', c, r, u * 6, u, a * 0.2, b * 0.2); continue; }
      if (h < 0.035) put('bench', c, r, yawTo(a, b), u, -a * 0.22, -b * 0.22);
      else if (h < 0.06) put('bin', c, r, 0, u, a * 0.32 + b * 0.2, b * 0.32 + a * 0.2);
      else if (h < 0.072) put('hydrant', c, r, 0, 0, a * 0.36, b * 0.36);
      else if (h < 0.095) put('sign', c, r, yawTo(a, b), u, a * 0.4, b * 0.4);
      continue;
    }
    if (cityish && t === GROUND.plaza) {
      if (h < 0.03) put('planter', c, r, 0, u);
      else if (h < 0.05) put('bench', c, r, Math.floor(u * 4) * Math.PI / 2, u);
      else if (h < 0.06) put('bin', c, r, 0, u);
      continue;
    }
    // 施工的一小段三角錐（車道上順著路排三個）
    if (cityish && t === GROUND.road && h < 0.0008) {
      const o = M.roads.find(o => c >= o.x && c < o.x + o.w && r >= o.y && r < o.y + o.h), v = o?.dir === 'v';
      for (let k = 0; k < 3; k++) out.push({ type: 'cone', x: wx(c) + (v ? 0 : (k - 1) * 0.35), z: wz(r) + (v ? (k - 1) * 0.35 : 0), yaw: 0, u: 0 });
      used.add(r * W + c);
      continue;
    }
    // 港區：碼頭邊（旁邊就是水）
    if (L === 'port') {
      const wet = D4.find(([a, b]) => G_(c + a, r + b) === GROUND.water);
      if (wet && t !== GROUND.road) {
        const [a, b] = wet;
        if (h < 0.035) put('mast', c, r, yawTo(a, b), u, -a * 0.15, -b * 0.15);
        else if ((c + r) % 2 === 0) put('bollard', c, r, 0, 0, a * 0.36, b * 0.36);
        continue;
      }
      if (h < 0.025 && nearKind(c, r, 2, PORTK)) {
        for (let k = 0; k < 2 + Math.floor(u * 2); k++) out.push({ type: 'drum', x: wx(c) + (hash(c, r, 30 + k) - 0.5) * 0.6, z: wz(r) + (hash(c, r, 40 + k) - 0.5) * 0.6, yaw: 0, u: hash(c, r, 50 + k) });
        used.add(r * W + c);
        continue;
      }
    }
    if (L === 'canyon') {
      if (nearKind(c, r, 4, CAMP)) {
        if (h < 0.06) { for (let k = 0; k < 2 + Math.floor(u * 2); k++) out.push({ type: 'drum', x: wx(c) + (hash(c, r, 30 + k) - 0.5) * 0.6, z: wz(r) + (hash(c, r, 40 + k) - 0.5) * 0.6, yaw: 0, u: hash(c, r, 50 + k) * 0.5 }); used.add(r * W + c); }
        else if (h < 0.1) put('cart', c, r, Math.floor(u * 2) * Math.PI / 2, u);
        else if (h < 0.13) { for (let k = 0; k < 2; k++) out.push({ type: 'crate', x: wx(c) + (hash(c, r, 60 + k) - 0.5) * 0.6, z: wz(r) + (hash(c, r, 70 + k) - 0.5) * 0.6, yaw: hash(c, r, 80 + k) * 3, u: hash(c, r, 90 + k) }); used.add(r * W + c); }
        continue;
      }
      if (t === GROUND.rock && h < 0.006) put('cactus', c, r, u * 6, u);
      continue;
    }
    if (L === 'forest' || L === 'grove') {
      if (h < 0.12 && nearKind(c, r, 3, MILL)) { put('logpile', c, r, Math.floor(u * 2) * Math.PI / 2, u); continue; }
      if (t === GROUND.forest || t === GROUND.park) {
        if (h < 0.022) put('log', c, r, u * 6, u);
        else if (h < 0.055) put('stump', c, r, 0, u, (u - 0.5) * 0.4, (hash(c, r, 24) - 0.5) * 0.4);
      }
      continue;
    }
    if (L === 'buried') {
      if (t === GROUND.sand && h < 0.02) put('drift', c, r, u * 3, u);
      else if ((t === GROUND.road || t === GROUND.sand) && h < 0.024) put('sunk', c, r, Math.floor(u * 2) * Math.PI / 2 + (hash(c, r, 25) - 0.5) * 0.6, u);
      continue;
    }
    if (L === 'outskirts' && t === GROUND.sand) {
      if (h < 0.007) put('cactus', c, r, u * 6, u);
      else if (h < 0.014) put('drift', c, r, u * 3, u);
    }
  }
}

// ---------- 作戰區域外面：便宜的方塊城市 ----------
const ZC = { container: 0x7a5a48, downtown: 0x9a8a6a, midtown: 0x7c8590, residential: 0x8e7462, industrial: 0x7a8072, monument: 0xc9c3b4,
  shack: 0x9a8264, boulder: 0x7a5c46, dune: 0xc4a878, cabin: 0x7a5636, hall: 0x7a5636, sawmill: 0x7a8072, logs: 0x6a4a2e, casino: 0x3a3450, resort: 0x4a6a8a, motel: 0xa47a5c, garage: 0x8a8a8a, chapel: 0xd8ccb8, gas: 0xb85a40,
  thicket: 0x34502a, rubble: 0x8a7a62, wreck: 0x8a7a62, pylon: 0x6a4a9a, kiosk: 0x9a9a8a, barrier: 0x9a968c, crane: 0xc08a30 };
function decor(M, outside) {
  if (HEADLESS) return [];
  const { W, H } = M, boxes = [], glows = [], night = M.layout === 'strip';
  const box = (x, y, z, sx, sy, sz, c) => boxes.push([x, y, z, sx, sy, sz, c]);
  const glow = (x, y, z, sx, sy, sz, c, k = 1) => glows.push([x, y, z, sx, sy, sz, c, k]);   // 發光的（2026-12-07）：夜裡的窗帶、霓虹、吊車頂的紅燈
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
    if (E.rock) { const hh = 2.6 * (E.hk ?? (E.sand ? 0.5 : 1)); box(x, hh / 2, z, w, hh, h, ZC[kind] ?? 0x7a5c46); continue; }
    const f2 = Math.max(1, f - (E.sink ?? 0)), hgt = f2 + 0.25, col = ZC[kind] ?? 0x888888;
    box(x, hgt / 2, z, w, hgt, h, col);
    box(x, hgt + 0.04, z, w - 0.3, 0.08, h - 0.3, 0x4a4844);                          // 屋頂
    for (let k = 0; k < f2; k++) if (kind !== 'industrial' || k === 0) box(x, k + 0.55, z, w + 0.04, 0.32, h + 0.04, k === 0 ? 0x2a2e34 : 0x30363e);   // 每層一圈窗帶
    // 夜裡（賭城大道）：賭場、度假村、霓虹塔每隔一層一圈霓虹；其他的建築有些樓層亮燈（窗帶換成暖色的光）
    if (night) {
      const neon = kind === 'casino' || kind === 'resort' || kind === 'pylon', nc = [0xff3cb4, 0x38e0ff, 0x8a5cff, 0xffd040][Math.floor(hash(c, r, 31) * 4)];
      for (let k = 0; k < f2; k++) {
        if (neon && k % 2 === 1) glow(x, k + 0.92, z, w + 0.08, 0.05, h + 0.08, nc, 1.2);
        else if (!neon && hash(c + k, r, 32) < 0.3) glow(x, k + 0.55, z, w + 0.05, 0.2, h + 0.05, 0xffc070, 0.35);
      }
      if (neon) glow(x, hgt + 0.12, z, w - 0.2, 0.06, h - 0.2, nc, 1.4);
    }
    if (kind === 'crane') glow(x, hgt + 0.2, z, 0.12, 0.12, 0.12, 0xff2010, 1.5);   // 吊車頂：紅色的航空警示燈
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
  const out = [mesh, ...wildDecor(M)];
  if (glows.length) {   // 一個 InstancedMesh（一次繪圖）；顏色超過白 → 泛光（post.js）
    const gm = new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), glows.length);
    glows.forEach(([x, y, z, sx, sy, sz, c, k], i) => { m4.makeScale(sx, sy, sz).setPosition(x, y, z); gm.setMatrixAt(i, m4); gm.setColorAt(i, col.setHex(c).multiplyScalar(k * 1.6 * GFX.hdr)); });
    gm.computeBoundingSphere();
    out.push(gm);
  }
  return out;
}

// ---------- 懸崖、密林（2026-12-07，峽谷、林道）----------
// 地圖格子是 '#'（打不壞、擋子彈和視線）；arena.js 不畫城市地圖的 '#' → 這裡畫：
//   懸崖：靠谷底 3 格內每格一根岩柱，越往裡越高（5 → 10 格，一階一階的崖壁）；再裡面每一列合併成一長條（崖頂）
//   密林：靠空地 2 格內每格一棵樹（樹幹 + 樹冠，高低、顏色不一）；再裡面每一列合併成一長條樹冠
//   材質跟建築一樣會在擋到鏡頭的時候鏤空（fog.js FOG_CUT）
function wildDecor(M) {
  const { W, H } = M, isB = (c, r) => M.ground[r]?.[c] === GROUND.cliff || M.ground[r]?.[c] === GROUND.woods;
  if (!M.ground.some(row => row.some((t, c) => t === GROUND.cliff || t === GROUND.woods))) return [];
  const D = new Uint8Array(W * H).fill(255), q = [];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (!isB(c, r)) { D[r * W + c] = 0; q.push(r * W + c); }
  for (let h = 0; h < q.length; h++) {
    const i = q[h], c = i % W, r = (i - c) / W, d = D[i] + 1;
    if (d > 4) continue;
    for (let y = r - 1; y <= r + 1; y++) for (let x = c - 1; x <= c + 1; x++) { const j = y * W + x; if (x >= 0 && y >= 0 && x < W && y < H && D[j] > d) { D[j] = d; q.push(j); } }
  }
  const boxes = [], box = (x, y, z, sx, sy, sz, c) => boxes.push([x, y, z, sx, sy, sz, c]);
  const wx = c => c + 0.5 - W / 2, wz = r => r + 0.5 - H / 2, cl = new THREE.Color();
  const rgb = (r, g, b) => cl.setRGB(r, g, b, THREE.SRGBColorSpace).getHex();
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const t = M.ground[r][c], d = D[r * W + c];
    if (t !== GROUND.cliff && t !== GROUND.woods) continue;
    const u = hash(c, r, 11), v = hash(c, r, 12);
    if (t === GROUND.cliff) {
      if (d <= 3) {
        // 崖壁：每格一塊寬窄、高低、位置都不一的岩塊（彼此重疊，不會看起來像一排柵欄）；上面再疊一塊小一點的（崖頂參差）
        const hgt = 3 + d * 2 + u * 1.2, k = 0.88 + v * 0.24, sz = 1.25 + v * 0.5, band = hash(0, Math.floor(hgt * 2), 13);
        box(wx(c) + (v - 0.5) * 0.5, hgt / 2, wz(r) + (u - 0.5) * 0.5, sz, hgt, sz, rgb((0.48 + band * 0.08) * k, (0.32 + band * 0.05) * k, 0.23 * k));
        if (u > 0.45) box(wx(c) + (u - 0.5) * 0.6, hgt + 0.35, wz(r) + (v - 0.5) * 0.6, sz * 0.6, 0.7 + v, sz * 0.6, rgb(0.56 * k, 0.39 * k, 0.28 * k));
      } else {
        let e = c; while (e < W && M.ground[r][e] === GROUND.cliff && D[r * W + e] > 3) e++;
        box((c + e) / 2 - W / 2, 5.4, wz(r), e - c, 10.8, 1, rgb(0.46, 0.31, 0.22));
        c = e - 1;
      }
    } else {
      if (d <= 2) {
        const th = 1.4 + u * 1.2, cw = 1.2 + v * 0.6, k = 0.75 + u * 0.4;
        box(wx(c), th / 2, wz(r), 0.22, th, 0.22, 0x4a3424);
        box(wx(c) + (u - 0.5) * 0.3, th + 0.7, wz(r) + (v - 0.5) * 0.3, cw, 1.6 + v * 0.8, cw, rgb(0.16 * k, 0.3 * k, 0.13 * k));
      } else {
        let e = c; while (e < W && M.ground[r][e] === GROUND.woods && D[r * W + e] > 2) e++;
        box((c + e) / 2 - W / 2, 2.9, wz(r), e - c, 1.8, 1, rgb(0.13, 0.24, 0.11));
        c = e - 1;
      }
    }
  }
  const mesh = new THREE.InstancedMesh(UNIT_BOX, fogMaterial(new THREE.MeshLambertMaterial({ color: 0xffffff }), undefined, true), Math.max(1, boxes.length));
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  boxes.forEach(([x, y, z, sx, sy, sz, c], i) => { m4.makeScale(sx, sy, sz).setPosition(x, y, z); mesh.setMatrixAt(i, m4); mesh.setColorAt(i, col.setHex(c)); });
  mesh.count = boxes.length;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return [mesh];
}
