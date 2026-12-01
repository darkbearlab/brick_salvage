// ---------- 手臂瞄準（原型，2026-12-01；只有本地玩家的右手）----------
// 自動鎖定（autolock.js）開著時：軀幹和鎖定區照玩家的視角，這隻手臂自己追鎖住的目標；子彈照手臂現在指的方向飛，不會自己轉彎
// 這裡只有數值、幾何和每幀的轉動；追誰、瞄哪一點由 weapons.js updateArms 給。槍口（mech.js muzzleOf）、判定（hitbox.js）、動畫（anim.js）都讀同一份角度
// 狀態 = m.armAim[掛點]（沒有 = 沒這套，照舊跟著軀幹；電腦的機體都沒有）：
//   yaw / pitch 相對軀幹的角度（弧度；yaw 正 = 往左、pitch 正 = 往上）、track 正在追目標、over 目標在活動範圍外、lost 超出太多先放棄
//   o / rem = 目標和槍口到它多遠（散布用）
import { angleDiff } from './core.js';
import { getShape, jointsOf, shapeKeys, slotLayout, V } from './model.js';
import { limbOf } from './parts.js';

const D = Math.PI / 180;
// ===== 要調手感改這裡 =====
export const ARM_AIM = {
  slots: ['armR'],      // 哪些手臂會自己追
  turn: { light: 6.5, std: 4.5, heavy: 3 },   // 轉速（弧度 / 秒，相對軀幹；照手臂種類 parts.js ARMS）。對照：軀幹 輕 6.5 / 標準 5 / 重 3.6（還會照武器重量調）
  out: 75 * D,          // 往外（右手 = 往右）最多轉幾度
  in: 30 * D,           // 往內（右手 = 往左，會擋到自己）最多轉幾度
  up: 35 * D, down: 35 * D,
  keep: 40 * D,         // 超出範圍這麼多以內：停在極限等；再多（目標在背後）就放棄、轉回正前方
  back: 10 * D,         // 放棄之後要回來這麼多才重新追（不會在邊界來回擺）
  stagger: 0.2,         // 失衡時轉速剩幾成（跟軀幹一樣）
};
const MIN = 1.5;        // 目標離槍口至少算這麼遠（貼身時不會歪太多，跟 weapons.js CONV_MIN 一樣）
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const armState = (m, slot) => m.armAim?.[slot] ?? null;
// 手臂繞著轉的點（肩關節；上半身座標，公尺，y 從髖部算）。跟 anim.js armGeo 的 S 同一個算法，這裡只用外型資料（無頭模式也有）
export function armPivot(m, slot) {
  const P = m.armPv ??= {};
  if (P[slot]) return P[slot];
  const K = shapeKeys(m.loadout), armS = getShape(K.arm), L = slotLayout(m.loadout, slot, getShape(K.torso), armS), E = jointsOf(armS, 'arm').elbow ?? [0, 0, 0];
  const ey = Math.round(E[1] * 2) / 2 * V;
  let top = armS.boxes.reduce((t, [, y, , , h]) => Math.max(t, y + h), -Infinity) * V / 2;
  if (!(top > ey + 0.1)) top = ey + 0.5;
  return P[slot] = [(L.mount[0] + L.sx * E[0]) * V, L.mount[1] * V + top - 0.2 * (top - ey), (L.mount[2] + E[2]) * V];
}
// 上半身座標的點，跟著手臂繞肩膀轉
export function armTurn(a, [px, py, pz], [x, y, z]) {
  const cp = Math.cos(a.pitch), sp = Math.sin(a.pitch), c = Math.cos(a.yaw), s = Math.sin(a.yaw);
  const X = x - px, Y = (y - py) * cp + (z - pz) * sp, Z = (z - pz) * cp - (y - py) * sp;
  return [px + X * c + Z * s, py + Y, pz + Z * c - X * s];
}
// 反過來：把向量轉回「手臂朝正前方」的座標（判定用：轉射線，不轉方塊）
export function armUnturn(a, x, y, z) {
  const cp = Math.cos(a.pitch), sp = Math.sin(a.pitch), c = Math.cos(a.yaw), s = Math.sin(a.yaw);
  const X = x * c - z * s, Z = x * s + z * c;
  return [X, y * cp - Z * sp, y * sp + Z * cp];
}
// 這個掛點的武器現在指著哪（世界的水平方向）：有手臂瞄準 = 手臂的方向，沒有 = 上半身正前方
export function armFacing(m, slot) {
  const y = m.torsoYaw + (armState(m, slot)?.yaw ?? 0);
  return { x: Math.sin(y), z: Math.cos(y) };
}

// 每幀：往 P 轉。P = { x, y, z 世界座標的點, o 那裡的機體, track 在追鎖住的目標, level 不管高低 }；null = 轉回正前方
//   槍口不在轉軸上 → 要多轉一點，讓「槍口射出去的線」通過 P，不是讓肩膀到 P 的線通過
export function stepArm(m, slot, P, dt, turnK = 1) {
  const a = (m.armAim ??= {})[slot] ??= { yaw: 0, pitch: 0, track: false, over: false, lost: false, o: null, rem: 12 };
  const side = slot.endsWith('L') ? 1 : -1, mu = m.model.muzzles[slot];
  let yaw = 0, pitch = 0;
  a.track = a.over = false; a.o = P?.o ?? null;
  if (!P?.track) a.lost = false;
  if (P && mu) {
    const pv = armPivot(m, slot), k = m.k ?? 1, s = Math.sin(m.torsoYaw), c = Math.cos(m.torsoYaw), wx = P.x - m.x, wz = P.z - m.z;
    let X = (wx * c - wz * s) / k - pv[0], Z = (wx * s + wz * c) / k - pv[2];
    const ax = mu[0] - pv[0], ay = mu[1] - pv[1], az = mu[2] - pv[2], h0 = Math.hypot(X, Z), h = Math.max(h0, az + MIN);
    if (h0 > 1e-4) { X *= h / h0; Z *= h / h0; } else { X = 0; Z = h; }
    const fwd = Math.sqrt(Math.max(0.01, h * h - ax * ax));
    yaw = angleDiff(0, Math.atan2(X, Z) - Math.asin(clamp(ax / h, -1, 1)));
    if (!P.level) {
      const Y = (P.y - (m.flyH ?? 0)) / k - m.model.hipY - pv[1], r = Math.hypot(Y, fwd);
      pitch = Math.atan2(Y, fwd) - Math.asin(clamp(ay / r, -1, 1));
    }
    a.rem = Math.max(MIN, fwd - az) * k;
    if (P.track) {
      const o = yaw * side, past = Math.max(o - ARM_AIM.out, -ARM_AIM.in - o);   // 超出範圍幾弧度（負 = 還在範圍內）
      a.lost = past > (a.lost ? ARM_AIM.keep - ARM_AIM.back : ARM_AIM.keep);
      a.over = past > 0; a.track = !a.lost;
    }
    if (a.lost) { yaw = pitch = 0; a.o = null; }
    yaw = side * clamp(yaw * side, -ARM_AIM.in, ARM_AIM.out);
    pitch = clamp(pitch, -ARM_AIM.down, ARM_AIM.up);
  }
  // 兩個方向一起轉（走直線），不會先轉完一個再轉另一個
  const dy = yaw - a.yaw, dp = pitch - a.pitch, l = Math.hypot(dy, dp);
  const max = (ARM_AIM.turn[limbOf(m.loadout, slot[3])] ?? ARM_AIM.turn.std) * (m.staggerT > 0 ? ARM_AIM.stagger : 1) * turnK * dt;
  const q = l > max ? max / l : 1;
  a.yaw += dy * q; a.pitch += dp * q;
  return a;
}
