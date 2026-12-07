// ---------- 戰術分析（2026-12-07，任務設計第 1 批）：開場算一次，給目標挑位置、敵人照角色擺、簡報縮圖用 ----------
// 在作戰區域裡每 STEP 格取一點（站得下的），每點往 DIRS 個方向量視線（'#' 擋，水不擋）和走得通的距離（水也擋），分類：
//   LONG  長視線點：最長的一條視線 ≥ T.long 格（加農砲、飛彈車的好位置）
//   HIDE  遮蔽點：8 個方向裡 ≥ 3 個 8 格內就碰到牆、最長視線 < T.hide（伏擊、讓玩家躲）
//   PIT   砲兵窩：8 個方向 15 格內幾乎都被擋（迫擊砲）
//   CHOKE 隘口：某個方向兩側加起來走得通的寬度 ≤ T.choke、順著那個方向兩頭都走得通 ≥ 18 格（橋、谷口、巷子）
//   OPEN  開闊：半徑 12 格內 ≥ 70% 站得下
// 錨點（M.anchors，maps.md 4.1 的簡化版）：不是每種骨架手寫，而是從分析結果挑：
//   key 關鍵位置（隘口、貼著長視線的遮蔽點）、supply 補給點候選（有掩護、不在長線上）
// 位置的評分（目標挑位置用）：approaches 8 個扇區裡幾個走得進來、lane90 32 個方向裡幾個看得到 90 格以上
// 遊戲和模擬共用；結果掛在地圖物件上（M.tac），同一張地圖只算一次
import { tileAt, tileC, tileR } from './arena.js';
import { combatZone, inCombatZone } from './combatzone.js';

export const T = { step: 4, long: 60, hide: 40, choke: 12, keyGap: 26, supplyGap: 40, keys: 6, supplies: 6 };
const DIRS = 16;
const blocked = (x, z) => tileAt(tileC(x), tileR(z)) === '#';
const solid = (x, z) => { const t = tileAt(tileC(x), tileR(z)); return t === '#' || t === 'v'; };
// 快速射線：每 0.5 格看一次（rayBlock 是 0.1 格、還看矮牆高度；這裡只要大概）
export function sight(x, z, dx, dz, max) { for (let t = 0.5; t <= max; t += 0.5) if (blocked(x + dx * t, z + dz * t)) return t; return max; }
export function walk(x, z, dx, dz, max) { for (let t = 0.5; t <= max; t += 0.5) if (solid(x + dx * t, z + dz * t)) return t; return max; }
const open = (x, z) => { if (!inCombatZone(x, z)) return false; for (const a of [-1.2, 0, 1.2]) for (const b of [-1.2, 0, 1.2]) if (solid(x + a, z + b)) return false; return true; };
const U = Array.from({ length: DIRS }, (_, i) => ({ x: Math.sin(i / DIRS * Math.PI * 2), z: Math.cos(i / DIRS * Math.PI * 2) }));

// 一個位置的評分：approaches（8 個扇區，每個扇區試 3 條、寬約 3 格，有一條走得到 18 格就算進得來）、lane90（32 個方向）
export function siteScore(x, z) {
  let approaches = 0, lane90 = 0;
  for (let s = 0; s < 8; s++) {
    let ok = false;
    for (const off of [-0.25, 0, 0.25]) { const a = (s + 0.5 + off) / 8 * Math.PI * 2; if (walk(x, z, Math.sin(a), Math.cos(a), 18) >= 18) { ok = true; break; } }
    if (ok) approaches++;
  }
  for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; if (sight(x, z, Math.sin(a), Math.cos(a), 90) >= 90) lane90++; }
  return { approaches, lane90 };
}

export function analyzeMap(M) {
  if (M?.tac) return M.tac;
  const Z = combatZone(), out = { pts: [], long: [], hide: [], pit: [], choke: [], open: [], anchors: [] };
  if (!Z) return out;
  for (let x = Z.x0 + 6; x < Z.x1 - 6; x += T.step) for (let z = Z.z0 + 6; z < Z.z1 - 6; z += T.step) {
    if (!open(x, z)) continue;
    const ray = U.map(u => sight(x, z, u.x, u.z, 120));
    const maxL = Math.max(...ray), best = ray.indexOf(maxL);
    const near8 = U.filter((u, i) => i % 2 === 0 && ray[i] < 8).length, near15 = U.filter((u, i) => i % 2 === 0 && ray[i] < 15).length;
    let ok = 0, n = 0;
    for (let a = 0; a < 12; a++) for (const r of [6, 12]) { n++; if (open(x + Math.sin(a / 12 * 6.283) * r, z + Math.cos(a / 12 * 6.283) * r)) ok++; }
    // 隘口：找一個方向，兩側（垂直）走得通的寬度加起來 ≤ choke，順著走兩頭都 ≥ 18
    let choke = null;
    for (let i = 0; i < DIRS / 2 && !choke; i++) {
      const u = U[i], p = { x: -u.z, z: u.x };
      const w = walk(x, z, p.x, p.z, 14) + walk(x, z, -p.x, -p.z, 14);
      if (w <= T.choke && walk(x, z, u.x, u.z, 18) >= 18 && walk(x, z, -u.x, -u.z, 18) >= 18) choke = { w, dir: Math.atan2(u.x, u.z) };
    }
    const P = { x, z, maxL, dir: Math.atan2(U[best].x, U[best].z), near8, near15, openK: ok / n, choke };
    out.pts.push(P);
    if (maxL >= T.long) out.long.push(P);
    if (near8 >= 3 && maxL < T.hide) out.hide.push(P);
    if (near15 >= 7) out.pit.push(P);
    if (choke) out.choke.push(P);
    if (P.openK >= 0.7) out.open.push(P);
  }
  // 錨點：關鍵位置 = 隘口 + 「旁邊 10 格內有長視線點」的遮蔽點（從那裡探頭就看得到長線）；補給點 = 有掩護、不在長線上、不在隘口
  const thin = (L, gap, max) => { const got = []; for (const p of L) if (got.length < max && got.every(q => Math.hypot(q.x - p.x, q.z - p.z) > gap)) got.push(p); return got; };
  const nearLong = p => out.long.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 10);
  const keys = thin([...out.choke.slice().sort((a, b) => a.choke.w - b.choke.w), ...out.hide.filter(nearLong)], T.keyGap, T.keys);
  keys.forEach((p, i) => out.anchors.push({ type: 'key', x: p.x, z: p.z, name: '甲乙丙丁戊己'[i], choke: !!p.choke }));
  let sup = thin(out.pts.filter(p => p.near8 >= 2 && p.maxL < T.long && !p.choke && p.openK > 0.5).sort((a, b) => b.near8 - a.near8), T.supplyGap, T.supplies);
  if (sup.length < 3) sup = thin([...sup, ...out.pts.filter(p => !p.choke && p.openK > 0.5).sort((a, b) => b.near8 - a.near8 || a.maxL - b.maxL)], T.supplyGap, T.supplies);   // 長直路的地圖（賭城大道）：放寬
  for (const p of sup) out.anchors.push({ type: 'supply', x: p.x, z: p.z });
  if (M) M.tac = out;
  return out;
}
// 離 c 在 r0 ~ r1 格之間、照 score 挑最好的一點（L = 分類清單）；挑不到 = null
export function pickNear(L, c, r0, r1, score = () => 0, used = []) {
  let best = null, bs = -Infinity;
  for (const p of L) {
    const d = Math.hypot(p.x - c.x, p.z - c.z);
    if (d < r0 || d > r1 || used.some(u => Math.hypot(u.x - p.x, u.z - p.z) < 10)) continue;
    const s = score(p, d);
    if (s > bs) { bs = s; best = p; }
  }
  return best;
}

// 兩點之間的路線（車隊路線預覽、伏擊放在玩家可能走的路上）：2 格一格的 BFS，走得通 = 機體站得下；回傳每 ~4 格一點
export function gridPath(a, b, stepK = 2) {
  const Z = combatZone();
  if (!Z) return [a, b];
  const cw = Math.ceil((Z.x1 - Z.x0) / stepK), ch = Math.ceil((Z.z1 - Z.z0) / stepK);
  const idx = (x, z) => { const c = Math.round((x - Z.x0) / stepK), r = Math.round((z - Z.z0) / stepK); return c < 0 || r < 0 || c >= cw || r >= ch ? -1 : r * cw + c; };
  const pos = i => ({ x: Z.x0 + (i % cw) * stepK, z: Z.z0 + Math.floor(i / cw) * stepK });
  const ok = new Int8Array(cw * ch).fill(-1), prev = new Int32Array(cw * ch).fill(-1);
  const pass = i => { if (ok[i] < 0) { const p = pos(i); ok[i] = !solid(p.x, p.z) && !solid(p.x + 1, p.z) && !solid(p.x - 1, p.z) && !solid(p.x, p.z + 1) && !solid(p.x, p.z - 1) ? 1 : 0; } return ok[i] === 1; };
  const s = idx(a.x, a.z), t = idx(b.x, b.z);
  if (s < 0 || t < 0) return [a, b];
  const q = [s]; prev[s] = s;
  for (let h = 0; h < q.length; h++) {
    const i = q[h];
    if (i === t) break;
    const c = i % cw, r = Math.floor(i / cw);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const C = c + dc, Rr = r + dr; if (C < 0 || Rr < 0 || C >= cw || Rr >= ch) continue;
      const j = Rr * cw + C; if (prev[j] >= 0 || (!pass(j) && j !== t)) continue;
      prev[j] = i; q.push(j);
    }
  }
  if (prev[t] < 0) return [a, b];
  const out = [];
  for (let i = t; ; i = prev[i]) { out.push(pos(i)); if (i === s) break; }
  out.reverse();
  return out.filter((p, i) => i % 2 === 0 || i === out.length - 1);
}
export const pathLen = P => P.reduce((a, p, i) => i ? a + Math.hypot(p.x - P[i - 1].x, p.z - P[i - 1].z) : 0, 0);
// 點到路線的最短距離、和最近的那一點在路線的第幾成
export function nearPath(P, x, z) {
  let bd = Infinity, bk = 0;
  P.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; bk = i / Math.max(1, P.length - 1); } });
  return { d: bd, k: bk };
}
