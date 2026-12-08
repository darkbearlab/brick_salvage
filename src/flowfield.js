// ---------- 出口流場（2026-12-08）----------
// 很多個起點（出口）同時往外算「走到最近的出口要多遠」（Dijkstra，8 方向、不切牆角），範圍是一個方框（作戰區域外面多留幾格）
// 給一大群小東西用：逃難的人車（civilians.js），以後一戰模式的步兵、小型載具從戰壕往前推也走這個（起點換成敵方的壕溝 / 目標）
// 跟 pathing.js 的路線場不同：
//   - 不排除 1 格寬的縫（人很小，過得去）
//   - cost(c, r)：每格額外的成本（例如不是馬路 +6 → 人車盡量走馬路）；回傳 < 0 = 不能走
//   - 分好幾幀算完（step 每幀給一點時間），算的時候照舊用上一份 → 大地圖、地形一直變也不會卡一下
// 用法：const F = makeExitField(); F.setup(sources, box, cost)；每幀 F.step(ms)；F.dirAt(x, z) / F.distAt(x, z)
//   地形變了（gridVer）呼叫 F.dirty()：最快每 minGap 秒重算一次
import { H, W, gridVer } from './arena.js';

const INF = 0x7fffffff;
const DIRS = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]];
const DC = Int8Array.from(DIRS, d => d[0]), DR = Int8Array.from(DIRS, d => d[1]), DW = Int8Array.from(DIRS, d => d[2]);

export function makeExitField(minGap = 1.5) {
  const F = { ready: null, ver: -1, busy: null, wantT: 0, sources: [], box: null, cost: null, minGap, builds: 0 };
  // box：{ c0, r0, c1, r1 }（含）
  F.setup = (sources, box, cost) => {
    F.sources = sources; F.cost = cost;
    F.box = { c0: Math.max(0, box.c0), r0: Math.max(0, box.r0), c1: Math.min(W - 1, box.c1), r1: Math.min(H - 1, box.r1) };
    F.ready = null; F.busy = null; F.ver = -1; F.wantT = 0;
  };
  // 開始一次新的計算（舊的照用到新的算完）
  const begin = () => {
    const b = F.box, w = b.c1 - b.c0 + 1, h = b.r1 - b.r0 + 1, n = w * h;
    const S = { w, h, n, ox: b.c0, oy: b.r0, dist: new Int32Array(n).fill(INF), add: new Int16Array(n), heap: new Int32Array(n * 8), hk: new Int32Array(n * 8), hn: 0, ver: gridVer };
    // 每格的額外成本先算好（-1 = 不能走）
    for (let lr = 0; lr < h; lr++) for (let lc = 0; lc < w; lc++) S.add[lr * w + lc] = F.cost(lc + b.c0, lr + b.r0);
    for (const s of F.sources) {
      const lc = s.c - b.c0, lr = s.r - b.r0;
      if (lc < 0 || lr < 0 || lc >= w || lr >= h) continue;
      const i = lr * w + lc;
      if (S.add[i] < 0 || S.dist[i] === 0) continue;
      S.dist[i] = 0; push(S, i, 0);
    }
    F.busy = S;
  };
  F.dirty = () => { F.ver = -2; };
  // 每幀：給它 ms 毫秒的時間繼續算
  F.step = (ms, now) => {
    if (!F.box || !F.sources.length) return;
    if (!F.busy && (F.ver !== gridVer || !F.ready) && now >= F.wantT) { F.ver = gridVer; F.wantT = now + F.minGap; begin(); }
    const S = F.busy;
    if (!S) return;
    const t0 = performance.now(), w = S.w, h = S.h, dist = S.dist, add = S.add;
    let k = 0;
    while (S.hn) {
      if ((++k & 255) === 0 && performance.now() - t0 > ms) return;
      const d0 = S.hk[0], i = pop(S);
      if (d0 > dist[i]) continue;
      const lc = i % w, lr = (i - lc) / w;
      for (let d = 0; d < 8; d++) {
        const dc = DC[d], dr = DR[d], nc = lc + dc, nr = lr + dr;
        if (nc < 0 || nr < 0 || nc >= w || nr >= h) continue;
        const j = nr * w + nc, a = add[j];
        if (a < 0) continue;
        if (dc && dr && (add[lr * w + nc] < 0 || add[nr * w + lc] < 0)) continue;   // 不切牆角
        const nd = d0 + DW[d] + a;
        if (nd < dist[j]) { dist[j] = nd; push(S, j, nd); }
      }
    }
    S.heap = S.hk = null;
    F.ready = S; F.busy = null; F.builds++;
  };
  const at = (c, r) => { const S = F.ready; if (!S) return INF; const lc = c - S.ox, lr = r - S.oy; return lc < 0 || lr < 0 || lc >= S.w || lr >= S.h ? INF : S.dist[lr * S.w + lc]; };
  const open = (c, r) => { const S = F.ready, lc = c - S.ox, lr = r - S.oy; return lc >= 0 && lr >= 0 && lc < S.w && lr < S.h && S.add[lr * S.w + lc] >= 0; };
  // 到最近出口的路程（格）；算不到 = Infinity
  F.distAt = (x, z) => { const d = at(Math.floor(x + W / 2), Math.floor(z + H / 2)); return d === INF ? Infinity : d / 10; };
  // 往出口的方向：沿著距離往下走 2 步，往那格中心走；到了（距離 0）/ 算不到 = null
  F.dirAt = (x, z, out) => {
    if (!F.ready) return null;
    let c = Math.floor(x + W / 2), r = Math.floor(z + H / 2);
    if (at(c, r) === INF) {
      let best = INF, bc = c, br = r;
      for (let d = 0; d < 8; d++) { const v = at(c + DC[d], r + DR[d]); if (v < best) { best = v; bc = c + DC[d]; br = r + DR[d]; } }
      if (best === INF) return null;
      c = bc; r = br;
    }
    for (let step = 0; step < 2; step++) {
      let best = at(c, r), bc = c, br = r;
      for (let d = 0; d < 8; d++) {
        const dc = DC[d], dr = DR[d];
        if (dc && dr && (!open(c + dc, r) || !open(c, r + dr))) continue;
        const v = at(c + dc, r + dr);
        if (v < best) { best = v; bc = c + dc; br = r + dr; }
      }
      if (bc === c && br === r) break;
      c = bc; r = br;
    }
    const tx = c - W / 2 + 0.5 - x, tz = r - H / 2 + 0.5 - z, l = Math.hypot(tx, tz);
    if (l < 0.05) return null;
    out.x = tx / l; out.z = tz / l;
    return out;
  };
  return F;
}

function push(S, i, k) {
  const heap = S.heap, hk = S.hk;
  let n = S.hn++;
  while (n > 0) { const p = (n - 1) >> 1; if (hk[p] <= k) break; heap[n] = heap[p]; hk[n] = hk[p]; n = p; }
  heap[n] = i; hk[n] = k;
}
function pop(S) {
  const heap = S.heap, hk = S.hk, top = heap[0], li = heap[--S.hn], lk = hk[S.hn];
  let n = 0;
  for (;;) {
    let c = 2 * n + 1;
    if (c >= S.hn) break;
    if (c + 1 < S.hn && hk[c + 1] < hk[c]) c++;
    if (hk[c] >= lk) break;
    heap[n] = heap[c]; hk[n] = hk[c]; n = c;
  }
  heap[n] = li; hk[n] = lk;
  return top;
}
