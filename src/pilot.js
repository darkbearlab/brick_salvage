// ---------- 會用新規格的駕駛（2026-12-02）：加在內建王牌 AI 上面 ----------
// 內建 AI 是照舊短衝寫的（按一下噴一段），不會按住滑行 → 換成新規格反而變弱（tools/sim/specab.mjs：56% → 47%）
// setPilot(e, level)：這台改成「新規格的用法」；決策（去哪、打誰、什麼時候開火、躲什麼）照舊，只換怎麼用推進和右手：
//   1 按住滑行：移動距離夠遠、挨打時沿著 AI 想走的方向一直滑；快撞到、快到了就提早放開、往反方向煞車；留能量給閃避；AI 要閃避時按住一小段
//   2 右手自己追目標（跟玩家同一套 armaim.js）：開火節奏跟內建 AI 一樣（打 0.8 秒、休息一下），只是改看手臂有沒有對準
// 開火節奏、瞄準晃動、反應都沒有變強 → 勝率的差別來自新規格，不是駕駛比較厲害
// 觀戰（main.js）和模擬（specab.mjs）用；一般敵人不用
import { G, angleDiff } from './core.js';
import { rayBlock } from './arena.js';
import { activeSlot, muzzleOf, slotBroken } from './mech.js';
import { ARM_AIM, armFacing, armState } from './armaim.js';
import { aiTools } from './ai.js';

export const PILOT = {
  start: 0.4, keep: 0.28,     // 能量（佔儲備）高過 start 才開始滑、低過 keep 就停（留給閃避）
  far: 3,                     // 要移動這麼多格以上才滑（不然走路就好）
  hot: 2,                   // 挨打之後這麼多秒內，邊打邊滑
  dodge: 0.4,                // 閃避按住幾秒（AI 的換位置推進會自己指定更久的，照它的）
  front: -0.3,                 // 想走的方向跟「往目標」的內積超過這個就不滑（1 = 哪裡都滑；不會滑進敵人懷裡）
  brake: 0.5,                 // 閃避推完之後往反方向煞幾秒（0 = 靠慣性滑）
  ahead: 1.5, look: 0.12,     // 前面要空多遠 = 放開後會滑的距離 + ahead + 速度 × look
  arm: 0.1,                   // 右手離目標方向差幾弧度以內才開火
};
const hpOf = e => { let a = 0; for (const q of Object.values(e.parts)) a += Math.max(0, q.hp); return a; };

export function setPilot(e, level = 99, opt = {}) {
  e.pilot = { level, cfg: { ...PILOT, ...opt }, hp: hpOf(e), hot: -9, dodgeT: 0, brakeT: 0, dx: 0, dz: 1, step: pilotStep, burst: 0, rest: 1, track: null };
  if (level >= 2) e.armTrack = true;
}
// 現在的速度放開之後會滑多遠（到走路極速）
const coast = e => { const v = Math.hypot(e.vx, e.vz), w = e.spec.vmax; return v > w ? (v * v - w * w) / (2 * e.spec.glide.slide) : 0; };

// 每幀：AI 已經把這一幀的決定寫進 f（control.js 的操作幀），這裡改掉推進和右手的部分。foe = 目標
function pilotStep(e, f, dt, foe) {
  const P = e.pilot, C = P.cfg, hp = hpOf(e);
  if (hp < P.hp - 0.5) P.hot = G.now;
  P.hp = hp;
  if (P.level >= 1) glide(e, f, dt, foe, P, C);
  if (P.level >= 2) arm(e, f, dt, foe, P, C);
}
function glide(e, f, dt, foe, P, C) {
  const en = e.spec.energyMax > 0 ? e.energy / e.spec.energyMax : 0, A = e.ai, free = (x, z, len) => aiTools.clearAhead(e, x, z, len) >= len;
  // AI 這一幀想推進（閃避、換位置；方向它已經檢查過路線）→ 往那邊按住一小段
  if (f.boost) {
    const l = Math.hypot(f.boost.x, f.boost.z) || 1;
    P.dodgeT = f.boost.t ?? C.dodge; P.brakeT = C.brake; P.dx = f.boost.x / l; P.dz = f.boost.z / l;   // AI 有指定推幾秒就照它的（2026-12-04 起閃避會指定 0.1～0.3 秒的短推）
  }
  f.boost = null; f.hold = false;
  if (P.dodgeT > 0) {
    P.dodgeT -= dt;
    if (free(P.dx, P.dz, coast(e) + 0.8)) { press(e, f, P.dx, P.dz); return; }
    P.dodgeT = 0;
  }
  if (P.brakeT > 0) {
    P.brakeT -= dt;
    const v = Math.hypot(e.vx, e.vz);
    if (e.sliding && v > e.spec.vmax) { f.mx = -e.vx / v; f.mz = -e.vz / v; return; }
  }
  const ml = Math.hypot(f.mx, f.mz);
  if (ml < 0.4) return;
  const ux = f.mx / ml, uz = f.mz / ml;
  // 還要走多遠：有要去的點看點，沒有就看跟目標的理想距離差多少
  const dist = foe ? Math.hypot(foe.x - e.x, foe.z - e.z) : 0, goal = A?.spot ? Math.hypot(A.spot.x - e.x, A.spot.z - e.z) : Math.abs(dist - (A?.want ?? 8));
  const c = coast(e), hot = G.now - P.hot < C.hot, need = c + C.ahead + Math.hypot(e.vx, e.vz) * C.look;
  const toFoe = foe ? (ux * (foe.x - e.x) + uz * (foe.z - e.z)) / (dist || 1) : 0;
  const go = toFoe <= C.front && en > (e.glide ? C.keep : C.start) && (goal > C.far + (e.glide ? -C.far + c : 0) || hot);
  if (go && free(ux, uz, Math.max(need, e.glide ? 0 : 4))) { press(e, f, ux, uz); return; }
  // 滑行中不能再往前：放開；前面不夠空就往反方向煞
  const v = Math.hypot(e.vx, e.vz);
  if (e.sliding && v > e.spec.vmax && !free(e.vx / v, e.vz / v, c + 0.5)) { f.mx = -e.vx / v; f.mz = -e.vz / v; }
}
function press(e, f, x, z) {
  f.mx = x; f.mz = z; f.hold = true;
  if (!e.glide && !e.boostReq) f.boost = { x, z };
}
// 右手的槍口沿著手臂現在指的方向，會不會在打到目標之前撞牆（內建的 lineClear 看的是軀幹方向）
function clearLine(e, slot, w, foe) {
  const mz = muzzleOf(e, slot), need = Math.hypot(foe.x - mz.x, foe.z - mz.z) - foe.r;
  return need <= 0 || rayBlock(mz.x, mz.z, w.x, w.z, need, mz.y) >= need;
}
// 右手：目標 = AI 現在的目標（看得到才追；看不到 0.6 秒後放開，跟玩家的自動鎖定一樣）
const ARM_KINDS = new Set(['bullet', 'beam', 'flame', 'stream']);
function arm(e, f, dt, foe, P, C) {
  const slot = ARM_AIM.slots[0], g = e.guns?.[slot], d = g?.def;
  const dx = foe ? foe.x - e.x : 0, dz = foe ? foe.z - e.z : 0, dist = Math.hypot(dx, dz) || 1;
  const sees = !!foe?.alive && !foe.drop && dist > 0.1 && rayBlock(e.x, e.z, dx / dist, dz / dist, dist) >= dist - foe.r;
  let T = P.track;
  if (sees) {
    if (T?.o !== foe) T = P.track = { o: foe, x: foe.x, z: foe.z, vx: foe.vx ?? 0, vz: foe.vz ?? 0, lead: 0.6, lostT: 0 };
    const k = 1 - Math.exp(-dt / 0.2);
    T.x = foe.x; T.z = foe.z; T.vx += ((foe.vx ?? 0) - T.vx) * k; T.vz += ((foe.vz ?? 0) - T.vz) * k; T.lostT = 0;
  } else if (T && (T.lostT += dt) > 0.6) T = P.track = null;
  e.autoAim = T?.o.alive ? T : null;
  // 開火：跟內建 AI 一樣打一陣休一陣，只在右手是手上的槍、而且對準了才打
  const a = armState(e, slot);
  if (!d || !ARM_KINDS.has(d.kind) || activeSlot(e, 'R') !== slot || slotBroken(e, slot) || !a) return;
  P.burst -= dt;
  const w = armFacing(e, slot), err = Math.abs(angleDiff(Math.atan2(w.x, w.z), Math.atan2(dx, dz)));
  const ok = sees && a.track && !a.over && err < C.arm + 0.35 * Math.min(1, 3 / dist) && dist < aiTools.reachOf(d) && clearLine(e, slot, w, foe);
  if (P.burst <= 0) { P.rest -= dt; if (P.rest <= 0 && ok) { P.burst = 0.8; P.rest = (1 + Math.random() * 1.2) * (e.diff?.rest ?? 1); } }
  if (d.kind === 'bullet' && d.speed > 100 && d.interval > 1) return;   // 狙擊照舊（要先亮雷射瞄準）
  f.fire.R = ok && P.burst > 0;
}
