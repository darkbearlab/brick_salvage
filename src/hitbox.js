// ---------- 命中判定照模型（BAL.geoHit，2026-12-01）----------
// 每台機體的判定 = 零件外型的方塊（shapes.js / parts.js 的資料，跟畫出來的模型同一份；無頭模式也有）
//   上半身（軀幹、頭、手臂、手上的武器、背部）跟著 torsoYaw、腳跟著 legYaw；背部武器照肩後的鉸鏈收起 / 架起（backPose）；走路 / 揮手的動作不算
//   會自己瞄準的手臂（armaim.js）和手上的武器跟著瞄準的方向轉
//   部位被打掉 → 那些方塊就沒有了（子彈穿過去）；腳打壞了還拖著 → 照樣擋子彈，傷害算在軀幹（mech.js hitMech）
// 蟲子、蟲群、旋停機的模型是另外做的 → hasBoxes = false，照舊用圓和機率表
// 沒有彈道的攻擊（火焰、光束劍、飛彈…）：samplePart 從攻擊的方向隨機打一條射線進去，碰到哪裡算哪裡
//   高度照武器的 hit（parts.js HIT_PROF）：at = low 腳 / mid 軀幹 / high 頭，s = 上下散布倍率，w = 左右散布（格）
import { armPivot, armState, armUnturn } from './armaim.js';
import { getShape, pointOf, shapeKeys, shellBox, slotLayout, V } from './model.js';
import { CORES } from './parts.js';

const F = V / 2;   // 外型方塊的單位（1/32）
const SLOTS = ['armL', 'armR', 'backL', 'backR'];
// ---------- 背部武器的鉸鏈（2026-12-06）----------
// 以前：架起來只是整把往上 3/16、往前 7/16 格平移，收著 / 架著都卡在軀幹裡
// 現在：每把背部武器（模組除外）有一個鉸鏈 H，在軀幹背面、軀幹頂往下 HINGE_DROP 的地方
//   架著（readyK = 1）：原本的外型平移 D —— 往外移到頭的外側、底面坐在軀幹頂上、往前 7/16 格（跟以前一樣）
//   收著（readyK = 0）：架著的樣子繞 H 往後翻 90°（炮口朝上、立在背後）
//   中間：角度照 readyK 走（先快後慢、最後稍微回彈）
// 模型（mech.js poseMech）、槍口（mech.js muzzleOf）、被打判定（rayParts）都用同一個 backPose
const READY_DZ = 7 / 16, HINGE_DROP = 0.2, GAP = 0.02;
const easeBack = k => { const s = 1.2, t = k - 1; return 1 + (s + 1) * t * t * t + s * t * t; };   // 0 → 1，最後超過一點點再回來
const PAD = 0.05;                    // 子彈有粗細：每個方塊往外多算一點
const MID_S = 0.45;                  // 上下散布的標準差 = 軀幹高度 × 0.45（標準雙足：腳 15%、軀幹 / 手臂 73%、頭 11%）

export const hasBoxes = m => !m.bug && !m.swarm && !m.quad;
// ---------- 反重力砲艦（2026-12-08，ai.js setupShip）----------
// m.ship.boxes：[{ p: 'torso' | 'pod0'…, a: [x, y, z], b: [x, y, z] }]，上半身（torsoG）的本地座標、還沒乘體型、y 從髖關節算
// 世界 → 本地：照 mech.js toWorld 反過來（上半身跟著 torsoYaw）
function shipLocal(m, x, y, z) {
  const s = Math.sin(m.torsoYaw), c = Math.cos(m.torsoYaw), k = m.k ?? 1, X = (x - m.x) / k, Z = (z - m.z) / k;
  return [X * c - Z * s, (y - (m.flyH ?? 0)) / k - m.model.hipY, X * s + Z * c];
}
const shipBoxes = m => m.ship.boxes.filter(B => B.p === 'torso' || !m.ship.pods[+B.p.slice(3)].dead);
// 子彈：(ox, oy, oz) 出發，水平方向 (dx, dz)、每水平一格升 dy，t 在 [t0, t1] 之間打到哪一塊（最近的）
export function shipRay(m, ox, oy, oz, dx, dy, dz, t0, t1, pad = 0.04) {
  const s = Math.sin(m.torsoYaw), c = Math.cos(m.torsoYaw), k = m.k ?? 1;
  const o = shipLocal(m, ox, oy, oz), d = [(dx * c - dz * s) / k, dy / k, (dx * s + dz * c) / k];
  let best = null;
  for (const B of shipBoxes(m)) {
    let lo = t0, hi = t1;
    for (let i = 0; i < 3 && lo <= hi; i++) {
      const a = B.a[i] - pad, b = B.b[i] + pad;
      if (Math.abs(d[i]) < 1e-9) { if (o[i] < a || o[i] > b) hi = -Infinity; continue; }
      let u = (a - o[i]) / d[i], v = (b - o[i]) / d[i];
      if (u > v) [u, v] = [v, u];
      lo = Math.max(lo, u); hi = Math.min(hi, v);
    }
    if (lo <= hi && (!best || lo < best.t)) best = { t: lo, part: B.p };
  }
  return best;
}
// 打在 (x, y, z) 附近（飛彈、爆風）：最近的那一塊；離單元比離船身近才算單元
export function shipPartAt(m, x, y, z, reach = 0.6) {
  const q = shipLocal(m, x, y, z), k = m.k ?? 1;
  let best = 'torso', bd = Infinity;
  for (const B of shipBoxes(m)) {
    let d2 = 0;
    for (let i = 0; i < 3; i++) { const e = Math.max(B.a[i] - q[i], 0, q[i] - B.b[i]); d2 += e * e; }
    const d = Math.sqrt(d2) - (B.p === 'torso' ? 0 : 0.05);
    if (d < bd) { bd = d; best = B.p; }
  }
  return bd * k <= reach ? best : 'torso';
}
export const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(Math.PI * 2 * Math.random());

// 一台機體的方塊：{ legs: [...], torso: [...] }，每塊 { p: 部位, a: 最小角, b: 最大角 }（公尺、還沒乘體型；y 從腳底算）
function build(m) {
  const lo = m.loadout, K = shapeKeys(lo), hip = m.model.hipY;
  const torsoS = getShape(K.torso), headS = getShape(K.head), armS = getShape(K.arm), pelvis = getShape(K.legs), leg = getShape(K.leg);
  const out = { legs: [], torso: [] };
  const add = (list, p, boxes, [ox, oy, oz], flip = false) => {
    for (const [x0, y, z, w, h, d] of boxes) {
      const x = flip ? -x0 - w : x0;
      list.push({ p, a: [x * F + ox, y * F + oy, z * F + oz], b: [(x + w) * F + ox, (y + h) * F + oy, (z + d) * F + oz] });
    }
  };
  const shell = k => lo.cores?.[k] ? [shellBox(lo.cores[k].box).slice(0, 6).map(v => v * 2)] : [];
  add(out.torso, 'torso', [...shell('torso'), ...torsoS.boxes], [0, hip, 0]);
  const hp = pointOf(torsoS, 'head') ?? [0, CORES[lo.core].top, 0];
  add(out.torso, 'head', [...shell('head'), ...headS.boxes], [hp[0] * V, hip + hp[1] * V, hp[2] * V]);
  for (const slot of SLOTS) {
    if (!m.parts[slot]) continue;
    const L = slotLayout(lo, slot, torsoS, armS), at = [L.mount[0] * V, hip + L.mount[1] * V, L.mount[2] * V];
    if (L.arm) add(out.torso, slot, armS.boxes, at, L.R);
    if (!L.arm && L.W?.kind === 'module') (out.module ??= {})[slot[4]] = true;   // 背部模組不架起來：不裝鉸鏈
    if (L.WS) add(out.torso, L.arm && m.parts['wpn' + slot[3]] ? 'wpn' + slot[3] : slot, L.WS.boxes.map(([x, y, z, w, h, d]) => [x + L.off[0] * 2, y + L.off[1] * 2, z + L.off[2] * 2, w, h, d]), at, L.R);
  }
  if (pelvis) add(out.legs, 'legs', pelvis.boxes, [0, 0, 0]);
  if (leg && pelvis && pointOf(pelvis, 'legL')) for (const side of ['L', 'R']) {
    const [x, y, z] = pointOf(pelvis, 'leg' + side);
    add(out.legs, 'legs', leg.boxes, [x * V, y * V, z * V], side === 'R');
  }
  // 高度（上下散布用）和最遠伸到多遠（粗篩用）
  const range = p => { let a = Infinity, b = -Infinity; for (const q of out.torso) if (q.p === p) { a = Math.min(a, q.a[1]); b = Math.max(b, q.b[1]); } return a < b ? [a, b] : null; };
  const t = range('torso') ?? [hip, hip + 0.7], h = range('head') ?? [t[1], t[1] + 0.3];
  out.lo = t[0]; out.hi = t[1]; out.top = Math.max(h[1], t[1]);
  let R2 = 0;
  for (const q of [...out.legs, ...out.torso]) {
    const x = Math.max(Math.abs(q.a[0]), Math.abs(q.b[0])), z = Math.max(Math.abs(q.a[2]), Math.abs(q.b[2]));
    R2 = Math.max(R2, x * x + z * z);
  }
  out.rig = { L: rigOf(out, 'L'), R: rigOf(out, 'R') };
  for (const side of ['L', 'R']) {   // 背部武器收著 / 架著時伸到多遠也算進粗篩半徑
    const r = out.rig[side];
    if (r) for (const q of out.torso) if (q.p === 'back' + side) for (const th of [0, -Math.PI / 2]) for (const y of [q.a[1], q.b[1]]) for (const z of [q.a[2], q.b[2]]) for (const x of [q.a[0], q.b[0]]) {
      const p = poseP(r, th, x, y, z); R2 = Math.max(R2, p[0] * p[0] + p[2] * p[2]);
    }
  }
  out.R = Math.sqrt(R2) + PAD * 2;
  // 手臂轉到哪都包得住的半徑（粗篩用，只有會自己瞄準的機體用）
  out.RA = out.R;
  for (const slot of ['armL', 'armR']) {
    if (!m.parts[slot]) continue;
    const [px, py, pz] = armPivot(m, slot), c = [px, py + hip, pz];
    let r = 0;
    for (const q of out.torso) if (q.p === slot || q.p === 'wpn' + slot[3]) r = Math.max(r, Math.hypot(...c.map((v, i) => Math.max(Math.abs(q.a[i] - v), Math.abs(q.b[i] - v)))));
    out.RA = Math.max(out.RA, Math.hypot(px, pz) + r + PAD * 2);
  }
  return out;
}
// 一邊背部武器的鉸鏈：H = 鉸鏈（y、z）、D = 架著時相對原本外型的平移；沒有背部武器 / 是模組 → null
function rigOf(B, side) {
  const W = B.torso.filter(q => q.p === 'back' + side);
  if (!W.length || B.module?.[side]) return null;
  const T = B.torso.filter(q => q.p === 'torso'), Hd = B.torso.filter(q => q.p === 'head');
  if (!T.length) return null;
  const mn = (L, i) => Math.min(...L.map(q => q.a[i])), mx = (L, i) => Math.max(...L.map(q => q.b[i]));
  const top = mx(T, 1), back = mn(T, 2);
  const sx = side === 'L' ? 1 : -1, headX = Hd.length ? Math.max(Math.abs(mn(Hd, 0)), Math.abs(mx(Hd, 0))) : 0.15;
  const inner = sx > 0 ? mn(W, 0) : -mx(W, 0);   // 武器靠中間那一邊離中線多遠
  const dx = sx * Math.max(0, headX + GAP - inner), dy = top + GAP - mn(W, 1);
  // A = 支架接在武器上的那一點（原本外型：底面、靠後膛那一端、左右置中）；支架只是外觀，不算判定
  const xc = (mn(W, 0) + mx(W, 0)) / 2;
  return { H: [0, top - HINGE_DROP, back], D: [dx, dy, READY_DZ], A: [xc, mn(W, 1), mn(W, 2) + 0.08] };
}
// 原本外型上的一點 → 角度 th 時的位置（架著 th = 0、收著 th = -90°）
function poseP(r, th, x, y, z) {
  const c = Math.cos(th), s = Math.sin(th), Y = y + r.D[1] - r.H[1], Z = z + r.D[2] - r.H[2];
  return [x + r.D[0], r.H[1] + Y * c - Z * s, r.H[2] + Y * s + Z * c];
}
export const backTheta = k => -Math.PI / 2 * (1 - easeBack(Math.min(1, Math.max(0, k))));
// 給模型 / 槍口用：這台這一邊的鉸鏈和現在的角度（座標跟判定一樣：y 從腳底算、還沒乘體型）；沒有 → null
export function backPose(m, side) {
  if (!hasBoxes(m) || !m.loadout) return null;
  const r = boxesOf(m).rig?.[side];
  return r ? { H: r.H, D: r.D, A: r.A, th: backTheta(m.readyK?.[side] ?? 0) } : null;
}
// 原本外型上的一點（y 從腳底算）→ 現在的位置
export function backPoint(P, x, y, z) { return poseP(P, P.th, x, y, z); }
export const boxesOf = m => m.hitB ??= build(m);
export const hitR = m => (m.armAim ? boxesOf(m).RA : boxesOf(m).R) * (m.k ?? 1);

// 射線 (x, y, z) + t · (dx, dy, dz)，t0 ≤ t ≤ t1：最先碰到哪個部位 → { t, part }；沒碰到 → null
export function rayParts(m, x, y, z, dx, dy, dz, t0, t1, pad = PAD) {
  const B = boxesOf(m), k = m.k ?? 1;
  let best = null, bt = t1;
  for (const key of ['torso', 'legs']) {
    const yaw = key === 'legs' ? m.legYaw : m.torsoYaw, s = Math.sin(yaw), c = Math.cos(yaw), X = x - m.x, Z = z - m.z;
    // 換成機體本地座標（除以體型；t 不變）
    const ox0 = (X * c - Z * s) / k, oy0 = (y - (m.flyH ?? 0)) / k, oz0 = (X * s + Z * c) / k;
    const ux0 = (dx * c - dz * s) / k, uy0 = dy / k, uz0 = (dx * s + dz * c) / k;
    let ox = ox0, oy = oy0, oz = oz0, ux = ux0, uy = uy0, uz = uz0, cur = null;   // cur：射線現在換到哪隻手臂的座標（null = 上半身）
    for (const q of B[key]) {
      const P = m.parts[q.p];
      if (m.armAim) {
        const slot = q.p.startsWith('wpn') ? 'arm' + q.p[3] : q.p, a = armState(m, slot), to = a ? slot : null;
        if (to !== cur) {
          cur = to;
          if (!a) { ox = ox0; oy = oy0; oz = oz0; ux = ux0; uy = uy0; uz = uz0; } else {
            const pv = armPivot(m, slot), py = pv[1] + m.model.hipY, o = armUnturn(a, ox0 - pv[0], oy0 - py, oz0 - pv[2]);
            ox = o[0] + pv[0]; oy = o[1] + py; oz = o[2] + pv[2];
            [ux, uy, uz] = armUnturn(a, ux0, uy0, uz0);
          }
        }
      }
      if (!P || P.broken && q.p !== 'legs' || q.p.startsWith('wpn') && m.parts['arm' + q.p[3]]?.broken) continue;   // 手臂沒了，手上的武器也不在那裡了
      let X = ox, Y = oy, Z = oz, UX = ux, UY = uy, UZ = uz;
      if ((q.p === 'backL' || q.p === 'backR') && B.rig?.[q.p[4]]) {
        // 背部武器：把射線轉回這把武器原本外型的座標（繞鉸鏈轉回 -th、再扣掉平移 D）；平移、旋轉不改 t
        const r = B.rig[q.p[4]], th = backTheta(m.readyK?.[q.p[4]] ?? 0), c = Math.cos(th), s = Math.sin(th);
        const y0 = oy - r.H[1], z0 = oz - r.H[2];
        X = ox - r.D[0]; Y = r.H[1] + y0 * c + z0 * s - r.D[1]; Z = r.H[2] - y0 * s + z0 * c - r.D[2];
        UY = uy * c + uz * s; UZ = -uy * s + uz * c;
      }
      let lo = t0, hi = bt;
      if (Math.abs(UX) < 1e-9) { if (X < q.a[0] - pad || X > q.b[0] + pad) continue; }
      else { const a = (q.a[0] - pad - X) / UX, b = (q.b[0] + pad - X) / UX; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); if (lo > hi) continue; }
      if (Math.abs(UY) < 1e-9) { if (Y < q.a[1] - pad || Y > q.b[1] + pad) continue; }
      else { const a = (q.a[1] - pad - Y) / UY, b = (q.b[1] + pad - Y) / UY; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); if (lo > hi) continue; }
      if (Math.abs(UZ) < 1e-9) { if (Z < q.a[2] - pad || Z > q.b[2] + pad) continue; }
      else { const a = (q.a[2] - pad - Z) / UZ, b = (q.b[2] + pad - Z) / UZ; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); if (lo > hi) continue; }
      if (!best || lo < best.t) { bt = lo; best = { t: lo, part: q.p }; }
    }
  }
  return best;
}

// 武器打在這台身上的高度（世界座標）：g = 常態亂數（0 = 正中間）
const DEF = { at: 'mid', s: 1 };
export function aimHeight(m, prof = DEF, g = 0) {
  if (m.aimY != null) return m.aimY + g * 0.08;   // 步兵小隊的代理點（infantry.js）：瞄地上
  const k = m.k ?? 1, base = m.flyH ?? 0;
  if (m.ship) return base + (m.model.hipY + m.ship.aimY) * k;   // 反重力砲艦：瞄船身和下排單元之間
  if (!hasBoxes(m)) return base + (m.quad ? m.model.hipY * k + 0.15 : m.swarm || m.bug ? 0.4 * k : 1);
  const B = boxesOf(m), at = prof.at ?? 'mid', H = B.hi - B.lo;
  const [c, s] = at === 'low' ? [B.lo * 0.5, B.lo * 0.4] : at === 'high' ? [(B.hi + B.top) / 2, H * 0.3] : [(B.lo + B.hi) / 2, H * MID_S];
  return base + Math.max(0.05, c + g * s * (prof.s ?? 1)) * k;
}

// 沒有彈道的攻擊：從 (dx, dz) 的方向打進去，隨機選一條射線
export function samplePart(m, dx, dz, prof = DEF) {
  const l = Math.hypot(dx, dz), k = m.k ?? 1, D = hitR(m) + 0.5;
  const ux = l > 1e-6 ? dx / l : 0, uz = l > 1e-6 ? dz / l : 1;
  for (let i = 0; i < 8; i++) {
    const w = gauss() * (prof.w ?? 0.35) * k;
    const r = rayParts(m, m.x - ux * D - uz * w, aimHeight(m, prof, gauss()), m.z - uz * D + ux * w, ux, 0, uz, 0, D * 2);
    if (r) return r.part;
  }
  return 'torso';
}
// 從正上方砸下來（垂直飛彈）：在機體中心附近隨機一點往下找最上面的東西
export function samplePartTop(m, w = 0.28) {
  const k = m.k ?? 1, top = (m.flyH ?? 0) + (boxesOf(m).top + 1.5) * k;
  for (let i = 0; i < 8; i++) {
    const r = rayParts(m, m.x + gauss() * w * k, top, m.z + gauss() * w * k, 0, -1, 0, 0, top + 1);
    if (r) return r.part;
  }
  return 'torso';
}
