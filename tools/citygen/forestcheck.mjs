// ---------- 林地的量測（2026-12-07，docs/FOREST_GROVES_PROPOSAL.md 第 3 節的表）----------
// 用法：node --import ./tools/sim/register.mjs tools/citygen/forestcheck.mjs [--layout grove|forest|core|…] [--seeds 20] [--seed0 1] [--png 種子,種子 --out 資料夾] [--quiet]
//   每個種子一行，最後是中位 / 最差；--png：把作戰區域畫成 PNG（3 × 放大；顏色見 COL）
// 量法：
//   可走地 = 作戰區域裡不是 '#' / 水 / 建築的格子；硬核心 = 密林（woods）；林緣 = 疏林（forest）
//   最長視線：每 4 格一點（3 × 3 機體站得下的），16 個方向，最多 150 格、出了作戰區域就停；'#' 和高建築擋（灌木叢、大石頭、木頭堆不擋）
//     「林緣也擋」：再加上一條線穿過 ≥ 4 格林緣就擋（提案 B；遊戲裡 arena.js FOLIAGE 的門檻另外看）
//   T.long、隘口、8 格內有掩護：tactics.js analyzeMap（遊戲同一套，只看 '#'）；到最近掩護（'#' 或任何建築）的平均距離另外算
//   繞路比：相距 30～70 格的點對，3 × 3 機體走得通的最短路（16 鄰格的 Dijkstra）÷ 直線
//   單入口口袋（近似）：每一點往外走 22 格以內（機體走得通），走得到半徑 18～22 那一圈的格子照角度分成 64 段，
//     寬 ≥ 3 段（約 6 格）的連續一段算一個出口；出口 ≤ 1 而且看得到的圈 < 20% 的點 = 口袋點（角落是 25%，不算）
//   據點：地面 plaza ≥ 30 格的一塊一塊（objectives.js siteCandidates 同一個規則）→ tactics.js siteScore 的 approaches / lane90；彼此 ≥ 48 挑得出幾個
//   最窄一刀（docs/CANYON_PROPOSAL.md 第 3 節）：每 3 格一條切線（左右 = 直的切線、上下 = 橫的切線），3 × 3 機體站得下的段，每段寬 = 段長 + 2（機體寬），
//     加起來的寬、段數各取最小；只算離空氣牆 ≥ 30 格、而且把作戰區域切成兩大塊的線（兩邊站得下的格子都 ≥ 全部的 5%，--cutmin）
//     → 外圈谷壁（12～25 格）裡面的線量到的是谷壁的凹凸，不是房間之間的門，不算
//   貼牆走廊：離空氣牆 10 格內、垂直於空氣牆量的通道寬 3～12（兩頭被 '#' / 建築 / 空氣牆夾住）的格子連成一塊，順著牆長 ≥ 40 = 一條
// --ver 1/2/3/4：地圖版本（citygen.js MAPGEN；預設照 MAPGEN.ver）；PNG 檔名加 _v版本
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
globalThis.__HEADLESS__ = true;   // 不建畫面物件（arena.js loadMap 只要格子）
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const { cityMap, GROUND } = await import('../../src/citygen.js');
const { loadMap } = await import('../../src/arena.js');
const { setCombatZone } = await import('../../src/combatzone.js');
const { analyzeMap, siteScore } = await import('../../src/tactics.js');

const LAYOUT = String(args.layout ?? 'grove'), SEEDS = +(args.seeds ?? 20), SEED0 = +(args.seed0 ?? 1), VER = args.ver ? +args.ver : undefined;
const CUTMIN = +(args.cutmin ?? 0.05);
const gen = seed => cityMap(seed, { layout: LAYOUT, ...(VER ? { ver: VER } : {}) });
const LOW = new Set(['thicket', 'boulder', 'logs', 'dune', 'rubble', 'barrier']);   // 不擋視線的矮東西
const TAU = Math.PI * 2;
const q = (A, p) => { const s = A.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const med = A => q(A, 0.5);

function measure(seed) {
  const M = gen(seed), { W, H, grid, ground, combat: Z } = M;
  const inZ = (c, r) => c >= Z.x && r >= Z.y && c < Z.x + Z.w && r < Z.y + Z.h;
  const bld = new Uint8Array(W * H), tall = new Uint8Array(W * H);
  M.buildings.forEach((b, k) => { const low = LOW.has(M.kinds[k]) || !b[4]; for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) { bld[r * W + c] = 1; if (!low) tall[r * W + c] = 1; } });
  const wall = i => grid[(i / W) | 0][i % W] === '#';
  const solid = new Uint8Array(W * H), sightB = new Uint8Array(W * H), rim = new Uint8Array(W * H);
  let zoneN = 0, walkN = 0, coreN = 0, rimN = 0;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c, g = grid[r][c];
    if (g === '#' || g === 'v' || bld[i]) solid[i] = 1;
    if (g === '#' || tall[i]) sightB[i] = 1;
    if (ground[r][c] === GROUND.forest) rim[i] = 1;
    if (!inZ(c, r)) continue;
    zoneN++; if (!solid[i]) walkN++; if (ground[r][c] === GROUND.woods) coreN++; if (rim[i]) rimN++;
  }
  const ok = (c, r) => { if (!inZ(c - 1, r - 1) || !inZ(c + 1, r + 1)) return false; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (solid[(r + y) * W + c + x]) return false; return true; };
  const pts = [];
  for (let r = Z.y + 2; r < Z.y + Z.h - 2; r += 4) for (let c = Z.x + 2; c < Z.x + Z.w - 2; c += 4) if (ok(c, r)) pts.push([c, r]);
  // 視線
  const ray = (c, r, dx, dy, rimStop) => {
    let t = 0.5, n = 0, last = -1;
    for (; t < 150; t += 0.5) {
      const cc = Math.floor(c + 0.5 + dx * t), rr = Math.floor(r + 0.5 + dy * t), i = rr * W + cc;
      if (!inZ(cc, rr) || sightB[i]) break;
      if (rimStop && rim[i] && i !== last) { last = i; if (++n >= 4) break; }
    }
    return t;
  };
  const sight = [], sightRim = [];
  for (const [c, r] of pts) {
    let a = 0, b = 0;
    for (let k = 0; k < 16; k++) { const dx = Math.cos(k / 16 * TAU), dy = Math.sin(k / 16 * TAU); a = Math.max(a, ray(c, r, dx, dy, false)); b = Math.max(b, ray(c, r, dx, dy, true)); }
    sight.push(a); sightRim.push(b);
  }
  // 到最近掩護
  const coverD = pts.map(([c, r]) => { let bd = 30; for (let y = -20; y <= 20; y++) for (let x = -20; x <= 20; x++) { const C = c + x, Rr = r + y; if (C < 0 || Rr < 0 || C >= W || Rr >= H) continue; const i = Rr * W + C; if ((grid[Rr][C] === '#' || bld[i]) && inZ(C, Rr)) { const d = Math.hypot(x, y); if (d < bd) bd = d; } } return bd; });
  // tactics.js
  loadMap(M); setCombatZone(Z);
  const T = analyzeMap(null), nP = Math.max(1, T.pts.length);
  // 繞路比
  const okM = new Uint8Array(W * H); for (let r = Z.y; r < Z.y + Z.h; r++) for (let c = Z.x; c < Z.x + Z.w; c++) if (ok(c, r)) okM[r * W + c] = 1;
  const NB = []; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { if (!x && !y) continue; const a = Math.abs(x), b = Math.abs(y); if ((a === 2 && b === 2) || (a === 2 && b === 0) || (a === 0 && b === 2)) continue; NB.push([x, y, Math.hypot(x, y)]); }
  const dist = new Float64Array(W * H);
  const dijk = s => {
    dist.fill(Infinity); dist[s] = 0;
    const heap = [[0, s]];
    const push = e => { heap.push(e); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= e[0]) break; heap[i] = heap[p]; i = p; } heap[i] = e; };
    const pop = () => { const top = heap[0], e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let m = i * 2 + 1; if (m >= heap.length) break; if (m + 1 < heap.length && heap[m + 1][0] < heap[m][0]) m++; if (heap[m][0] >= e[0]) break; heap[i] = heap[m]; i = m; } heap[i] = e; } return top; };
    while (heap.length) {
      const [d, i] = pop(); if (d > dist[i]) continue;
      const c = i % W, r = (i - c) / W;
      for (const [x, y, w] of NB) {
        const j = (r + y) * W + c + x; if (!okM[j]) continue;
        if ((Math.abs(x) === 2 || Math.abs(y) === 2) && (!okM[(r + Math.trunc(y / 2)) * W + c + Math.trunc(x / 2)] || !okM[(r + Math.round(y / 2)) * W + c + Math.round(x / 2)])) continue;
        if (d + w < dist[j]) { dist[j] = d + w; push([d + w, j]); }
      }
    }
  };
  const ratios = [];
  let rs = seed * 9301 + 49297;
  const rnd = () => (rs = (rs * 233280 + 49297) % 2147483647) / 2147483647;
  for (let k = 0; k < 24; k++) {
    const [sc, sr] = pts[Math.floor(rnd() * pts.length)];
    dijk(sr * W + sc);
    for (const [c, r] of pts) { const e = Math.hypot(c - sc, r - sr); if (e >= 30 && e <= 70 && isFinite(dist[r * W + c])) ratios.push(dist[r * W + c] / e); }
  }
  // 單入口口袋（近似）
  let pocket = 0;
  const seen = new Int32Array(W * H).fill(-1);
  pts.forEach(([c0, r0], pi) => {
    const s = r0 * W + c0, Q = [s]; seen[s] = pi;
    const bins = new Uint8Array(64);
    for (let h = 0; h < Q.length; h++) {
      const i = Q[h], c = i % W, r = (i - c) / W, d = Math.hypot(c - c0, r - r0);
      if (d >= 18) bins[Math.floor(((Math.atan2(r - r0, c - c0) + TAU) % TAU) / TAU * 64) % 64] = 1;
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = i + y * W + x; if (seen[j] !== pi && okM[j] && Math.hypot(c + x - c0, r + y - r0) <= 22) { seen[j] = pi; Q.push(j); } }
    }
    let on = 0, arcs = 0; for (let b = 0; b < 64; b++) on += bins[b];
    if (on < 64) { let st = bins.indexOf(0); for (let k = 1, run = 0; k <= 64; k++) { const b = (st + k) % 64; if (bins[b]) run++; else { if (run >= 3) arcs++; run = 0; } } } else arcs = 2;
    if (arcs <= 1 && on / 64 < 0.2) pocket++;
  });
  // 據點
  const sites = [], sn = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (ground[r][c] !== GROUND.plaza || sn[r * W + c]) continue;
    let n = 0, sx = 0, sy = 0; const Q = [[c, r]]; sn[r * W + c] = 1;
    while (Q.length) { const [x, y] = Q.pop(); n++; sx += x; sy += y; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && !sn[Y * W + X] && ground[Y][X] === GROUND.plaza) { sn[Y * W + X] = 1; Q.push([X, Y]); } } }
    if (n >= 30 && inZ(Math.round(sx / n), Math.round(sy / n))) { const x = sx / n + 0.5, y = sy / n + 0.5, S = siteScore(x - W / 2, y - H / 2); sites.push({ x, y, ...S }); }
  }
  // 最窄一刀：vert = 直的切線（量左右方向的通道）
  const cut = vert => {
    const A = vert ? Z.w : Z.h, B = vert ? Z.h : Z.w, at = (a, b) => vert ? (Z.y + b) * W + Z.x + a : (Z.y + a) * W + Z.x + b;
    const pre = new Float64Array(A + 1);
    for (let a = 0; a < A; a++) { let n = 0; for (let b = 0; b < B; b++) n += okM[at(a, b)]; pre[a + 1] = pre[a] + n; }
    const tot = pre[A]; let w = Infinity, n = Infinity;
    for (let a = 30; a < A - 30; a += 3) {
      if (Math.min(pre[a], tot - pre[a + 1]) < tot * CUTMIN) continue;
      let sw = 0, sn = 0, run = 0;
      for (let b = 0; b <= B; b++) { if (b < B && okM[at(a, b)]) run++; else { if (run) { sn++; sw += run + 2; } run = 0; } }
      w = Math.min(w, sw); n = Math.min(n, sn);
    }
    return [w, n];
  };
  const [cutLR, cutLRn] = cut(true), [cutTB, cutTBn] = cut(false);
  // 貼牆走廊
  const wallC = new Uint8Array(W * H), blk = (c, r) => !inZ(c, r) || solid[r * W + c];
  const span = (c, r, dx, dy) => { let a = 0, b = 0; while (a < 40 && !blk(c - dx * (a + 1), r - dy * (a + 1))) a++; while (b < 40 && !blk(c + dx * (b + 1), r + dy * (b + 1))) b++; return a + b + 1; };
  for (let r = Z.y; r < Z.y + Z.h; r++) for (let c = Z.x; c < Z.x + Z.w; c++) {
    if (solid[r * W + c]) continue;
    const nearTB = r - Z.y < 10 || Z.y + Z.h - 1 - r < 10, nearLR = c - Z.x < 10 || Z.x + Z.w - 1 - c < 10;
    if (nearTB) { const L = span(c, r, 0, 1); if (L >= 3 && L <= 12) wallC[r * W + c] = 1; }
    if (nearLR) { const L = span(c, r, 1, 0); if (L >= 3 && L <= 12) wallC[r * W + c] = 1; }
  }
  let corr = 0, corrL = 0;
  for (let i = 0; i < W * H; i++) {
    if (wallC[i] !== 1) continue;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const Q = [i]; wallC[i] = 2;
    for (let h = 0; h < Q.length; h++) { const j = Q[h], c = j % W, r = (j - c) / W; x0 = Math.min(x0, c); x1 = Math.max(x1, c); y0 = Math.min(y0, r); y1 = Math.max(y1, r); for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const k = j + y * W + x; if (wallC[k] === 1) { wallC[k] = 2; Q.push(k); } } }
    const L = Math.max(x1 - x0, y1 - y0) + 1; corrL = Math.max(corrL, L); if (L >= 40) corr++;
  }
  const spread = []; for (const s of sites) if (spread.every(o => Math.hypot(o.x - s.x, o.y - s.y) >= 48)) spread.push(s);
  const st = M.stats;
  return {
    seed, M, walk: 100 * walkN / zoneN, core: 100 * coreN / zoneN, rim: 100 * rimN / zoneN,
    sMed: med(sight), sP90: q(sight, 0.9), sMax: Math.max(...sight), rMed: med(sightRim), rP90: q(sightRim, 0.9),
    long: 100 * T.long.length / nP, choke: 100 * T.choke.length / nP, near8: 100 * T.pts.filter(p => p.near8 >= 1).length / nP, coverD: coverD.reduce((a, b) => a + b, 0) / coverD.length,
    detP90: q(ratios, 0.9), det16: 100 * ratios.filter(x => x > 1.6).length / Math.max(1, ratios.length), pocket, pocketPct: 100 * pocket / pts.length,
    sites: sites.length, spread: spread.length, appMin: sites.length ? Math.min(...sites.map(s => s.approaches)) : NaN, lane90: sites.length ? Math.max(...sites.map(s => s.lane90)) : NaN,
    cutLR, cutLRn, cutTB, cutTBn, corr, corrL,
    conn: st.connected, dead: st.deadPct, stranded: st.strandedPct,
  };
}

// PNG（作戰區域，3 倍）
const COL = { [GROUND.park]: [150, 186, 110], [GROUND.forest]: [86, 128, 64], [GROUND.woods]: [30, 60, 30], [GROUND.water]: [70, 120, 190], [GROUND.track]: [170, 130, 85], [GROUND.plaza]: [215, 195, 150], [GROUND.road]: [70, 70, 75], [GROUND.rock]: [196, 160, 120], [GROUND.sand]: [228, 208, 160] };
function png(M, file) {
  const Z = M.combat, S = 3, w = Z.w * S, h = Z.h * S, raw = Buffer.alloc((w * 3 + 1) * h);
  const bk = new Map(); M.buildings.forEach((b, k) => { for (let r = b[1]; r < b[1] + b[3]; r++) for (let c = b[0]; c < b[0] + b[2]; c++) bk.set(r * M.W + c, M.kinds[k]); });
  const tree = new Set(M.props.filter(p => p.type === 'tree').map(p => p.r * M.W + p.c));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const c = Z.x + Math.floor(x / S), r = Z.y + Math.floor(y / S), i = r * M.W + c, k = bk.get(i);
      let col = COL[M.ground[r][c]] ?? [120, 120, 120];
      if (M.grid[r][c] === '#' && M.ground[r][c] !== GROUND.woods) col = [40, 40, 40];
      if (k) col = k === 'thicket' ? [110, 140, 40] : k === 'boulder' ? [130, 120, 110] : k === 'logs' ? [120, 80, 40] : [190, 60, 50];
      else if (tree.has(i) && x % S === 1 && y % S === 1) col = [40, 80, 30];
      raw.set(col, y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const crc = b => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const L = Buffer.alloc(4); L.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]), C = Buffer.alloc(4); C.writeUInt32BE(crc(td)); return Buffer.concat([L, td, C]); };
  const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 2;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const COLS = [['walk', '可走%', 1], ['core', '核心%', 1], ['rim', '林緣%', 1], ['sMed', '視線中', 0], ['sP90', 'p90', 0], ['sMax', '最長', 0], ['rMed', '林緣擋中', 0], ['rP90', 'p90', 0],
  ['long', 'long%', 1], ['choke', '隘口%', 1], ['near8', '8格掩護%', 0], ['coverD', '到掩護', 1], ['detP90', '繞路p90', 2], ['det16', '>1.6%', 1], ['pocket', '口袋點', 0],
  ['sites', '據點', 0], ['spread', '隔48', 0], ['appMin', '入口min', 0], ['lane90', 'lane90', 0], ['cutLR', '左右刀寬', 0], ['cutLRn', '段', 0], ['cutTB', '上下刀寬', 0], ['cutTBn', '段', 0], ['corr', '貼牆廊', 0], ['corrL', '最長', 0], ['dead', '死角%', 1], ['stranded', '困住%', 1], ['conn', '連通', -1]];
const fmt = (v, d) => d < 0 ? String(v) : Number.isFinite(v) ? v.toFixed(d) : '-';
const rows = [];
const pngSeeds = args.png ? String(args.png).split(',').map(Number) : [];
if (pngSeeds.length) mkdirSync(String(args.out ?? '.'), { recursive: true });
if (!args.quiet) console.log(['種子', ...COLS.map(c => c[1])].join('\t'));
for (let s = SEED0; s < SEED0 + SEEDS; s++) {
  const o = measure(s); rows.push(o);
  if (!args.quiet) console.log([s, ...COLS.map(([k, , d]) => fmt(o[k], d))].join('\t'));
  if (pngSeeds.includes(s)) png(o.M, `${args.out ?? '.'}/${LAYOUT}${VER ? `_v${VER}` : ''}_${s}.png`);
}
for (const s of pngSeeds) if (s < SEED0 || s >= SEED0 + SEEDS) png(gen(s), `${args.out ?? '.'}/${LAYOUT}${VER ? `_v${VER}` : ''}_${s}.png`);
// 最差：越大越差的取最大，越小越差的取最小
const LOWBAD = new Set(['walk', 'near8', 'sites', 'spread', 'appMin', 'cutLR', 'cutLRn', 'cutTB', 'cutTBn']), RANGE = new Set(['core', 'rim']);
console.log(`${LAYOUT}${VER ? ` v${VER}` : ''}（${SEEDS} 個種子）`);
console.log(['', ...COLS.map(c => c[1])].join('\t'));
console.log(['中位', ...COLS.map(([k, , d]) => d < 0 ? `${rows.filter(o => o[k]).length}/${rows.length}` : fmt(med(rows.map(o => o[k])), d))].join('\t'));
console.log(['最差', ...COLS.map(([k, , d]) => d < 0 ? '' : RANGE.has(k) ? `${fmt(Math.min(...rows.map(o => o[k])), d)}～${fmt(Math.max(...rows.map(o => o[k])), d)}` : fmt((LOWBAD.has(k) ? Math.min : Math.max)(...rows.map(o => o[k])), d))].join('\t'));
