// ---------- 重量感（2026-12-05，只有鏡頭和聲音，數值完全不動）----------
// 腳步：鏡頭往下沉一下（越重沉越多）、腳步聲越重越低沉
// 重武器開火：鏡頭往上抬一下（後座）
// 滑行：視野稍微變寬；上半身轉動：伺服馬達聲
// 只存狀態；鏡頭在 main.js updateCamera 讀，聲音走 audio.js（無頭模式下 sfx 本來就不出聲）
import { sfx } from './audio.js';

export const FEEL = {
  dip: 0, dipV: 0,          // 鏡頭下沉（負 = 往下）跟它的速度：彈簧拉回 0
  kick: 0, kickV: 0,        // 後座抬頭
  fov: 42, glideFov: 6,     // 滑行時視野多開幾度
  servoT: 0, yaw: null,     // 伺服聲的間隔、上一幀的上半身角度
  lagX: null, lagZ: null, lagVX: 0, lagVZ: 0,   // 平視追尾：鏡頭跟機體之間的彈簧（慢半拍）
};
// 0 = 很輕（總重 20 以下）～ 1 = 很重（50 以上）
export const weightOf = m => Math.max(0, Math.min(1, (((m.spec?.mass ?? m.spec?.total) ?? 30) - 20) / 30));

export function feelStep(m) {
  const w = weightOf(m);
  FEEL.dipV -= 0.55 + 1.1 * w;
  sfx.step(w, m);   // m：照腳下的地面換腳步聲
}
export function feelLand(k = 1) { FEEL.dipV -= 2.2 * k; }
// 開火的後座：k = 0.4 加農砲、0.2 狙擊、0.15 霰彈
export function feelKick(k) { FEEL.kickV += k * 2.4; }

const spring = (x, v, w, z, dt) => { v += (-w * w * x - 2 * z * w * v) * dt; return [x + v * dt, v]; };
// 每幀（main.js）：dt = 沒有慢動作的實際秒數
export function stepFeel(dt, player, live) {
  dt = Math.min(dt, 0.05);
  [FEEL.dip, FEEL.dipV] = spring(FEEL.dip, FEEL.dipV, 16, 0.55, dt);
  [FEEL.kick, FEEL.kickV] = spring(FEEL.kick, FEEL.kickV, 13, 0.6, dt);
  if (!live || !player?.alive) { FEEL.yaw = null; return; }
  // 伺服聲：上半身轉得夠快才響，越快音越高
  if (FEEL.yaw != null) {
    let d = player.torsoYaw - FEEL.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const rate = Math.abs(d) / Math.max(dt, 1e-3);
    if (rate > 0.9 && (FEEL.servoT -= dt) <= 0) { FEEL.servoT = 0.075; sfx.servo(Math.min(1, rate / 5), weightOf(player)); }
  }
  FEEL.yaw = player.torsoYaw;
}
// 平視追尾的鏡頭跟隨點：臨界阻尼的彈簧追機體，起步、煞車時鏡頭慢半拍；離太遠（傳送、換場）直接貼上
export function lagPoint(x, z, dt, on) {
  if (!on || FEEL.lagX == null || Math.hypot(x - FEEL.lagX, z - FEEL.lagZ) > 5) { FEEL.lagX = x; FEEL.lagZ = z; FEEL.lagVX = FEEL.lagVZ = 0; return [x, z]; }
  dt = Math.min(dt, 0.05);
  const w = 15;
  FEEL.lagVX += (w * w * (x - FEEL.lagX) - 2 * w * FEEL.lagVX) * dt; FEEL.lagX += FEEL.lagVX * dt;
  FEEL.lagVZ += (w * w * (z - FEEL.lagZ) - 2 * w * FEEL.lagVZ) * dt; FEEL.lagZ += FEEL.lagVZ * dt;
  return [FEEL.lagX, FEEL.lagZ];
}
