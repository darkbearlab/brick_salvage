// ---------- 被鎖定警示 ----------
// 畫面上方一條警示 + 玩家機體周圍一圈方向箭頭 + 嗶聲：
//   鎖定警告（黃）：有敵人正在鎖你（顯示最快那台的進度條，嗶聲越鎖越快）
//   已被鎖定（紅，閃）：有敵人鎖上了（下一輪就會射飛彈）
//   飛彈接近（紅，快閃）：有追蹤你的飛彈在飛（顯示幾發）
//   雷射照射（2026-12-06）：有狙擊在蓄力照著你（ai.js e.lasing），進度條 = 離開槍還多久；取代以前畫在場上的紅色瞄準雷射
// 顏色（2026-12-06）：危險方向（鎖定、飛彈、雷射）一律洋紅，跟被打中的紅弧（cockpit.js）分開；箭頭圈也跟紅弧的半徑錯開
// 箭頭：指向正在鎖你的敵人（黃 / 紅）和追過來的飛彈（紅、比較大），貼在玩家機體在螢幕上的位置周圍
// 來源：ai.js / brainapi.js 每幀給每台機體的 e.lockOn = { tgt, k 0..1 }；weapons.js 的 shots 裡 target 是玩家的飛彈
import * as THREE from 'three';
import { G, camera } from './core.js';
import { lensNdc } from './lens.js';
import { flatView } from './camview.js';
import { shots } from './weapons.js';
import { mechs } from './mech.js';
import { sfx } from './audio.js';

// 2026-12-06：警示條改成一種一條、固定順序從上往下排（飛彈 → 雷射 → 已被鎖定 → 鎖定警告），不互搶位置、不寫 ×數量
const bar = document.createElement('div');
bar.id = 'lockWarn';
const KINDS = [['missile', 'MISSILE'], ['laser', 'LASER'], ['locked', 'LOCKED'], ['locking', 'LOCKING']];   // 2026-12-06：照真的戰機 HUD 用英文（飛彈接近 / 雷射照射 / 已被鎖定 / 鎖定警告）
const rows = {};
for (const [k, t] of KINDS) {
  const d = document.createElement('div');
  d.className = `lw lw-${k} hidden`; d.innerHTML = `<b>${t}</b><i><s></s></i>`;
  bar.appendChild(d); rows[k] = { d, fill: d.querySelector('s'), on: false };
}
function row(k, on, fillK = 1) {
  const r = rows[k];
  if (r.on !== on) { r.on = on; r.d.classList.toggle('hidden', !on); }
  if (on) r.fill.style.width = `${Math.round(fillK * 100)}%`;
}
const ring = document.createElement('div');
ring.id = 'lockRing';
document.body.append(bar, ring);
const arrows = [];
const arrow = i => { while (arrows.length <= i) { const a = document.createElement('div'); a.className = 'lockArrow'; ring.appendChild(a); arrows.push(a); } return arrows[i]; };
const v0 = new THREE.Vector3(), v1 = new THREE.Vector3();
let beepT = 0, lastState = '';

// 世界方向 (dx, dz) → 螢幕上的角度（從玩家在螢幕上的位置看）
function screenAngle(p, dx, dz) {
  lensNdc(v0.set(p.x, 1, p.z).project(camera)); lensNdc(v1.set(p.x + dx * 3, 1, p.z + dz * 3).project(camera));
  return Math.atan2(-(v1.y - v0.y), v1.x - v0.x);
}

export function updateLockWarn(dt, player, show) {
  if (!show || !player?.alive) { for (const [k] of KINDS) row(k, false); for (const a of arrows) a.style.display = 'none'; lastState = ''; return; }
  const lockers = mechs.filter(e => e.alive && e.lockOn?.tgt === player && e.lockOn.k > 0);
  const missiles = shots.filter(s => s.target === player && (s.kind === 'missile' || s.kind === 'vmissile' || s.kind === 'split'));
  const lasers = mechs.filter(e => e.alive && e.lasing?.tgt === player && G.now - e.lasing.t < 0.12);
  const kMax = lockers.reduce((m, e) => Math.max(m, e.lockOn.k), 0), zMax = lasers.reduce((m, e) => Math.max(m, e.lasing.k), 0);
  const state = missiles.length ? 'missile' : lasers.length ? 'laser' : kMax >= 1 ? 'locked' : kMax > 0 ? 'locking' : '';
  const kWait = lockers.reduce((m, e) => e.lockOn.k < 1 ? Math.max(m, e.lockOn.k) : m, 0);   // 還在鎖、沒鎖上的那幾台裡最快的
  row('missile', missiles.length > 0);
  row('laser', lasers.length > 0, zMax);
  row('locked', kMax >= 1);
  row('locking', kWait > 0, kWait);
  // 嗶聲：鎖定中越鎖越快；鎖上了 / 飛彈來了固定節奏；剛進入新狀態馬上響一次
  beepT -= dt;
  if (state && (state !== lastState || beepT <= 0)) {
    if (state === 'missile') { sfx.missileWarn(); beepT = 0.32; }
    else if (state === 'laser') { sfx.laserWarn(); beepT = 0.16 - 0.08 * zMax; }
    else if (state === 'locked') { sfx.lockedWarn(); beepT = 0.2; }
    else { sfx.lockWarn(); beepT = 0.65 - 0.5 * kMax; }
  }
  lastState = state;
  // 方向箭頭
  // 圈的中心（2026-12-06）：平視追尾 = 畫面中間的準星（四個彈藥數字外面一圈）；其他視角照舊圍著機體
  lensNdc(v0.set(player.x, 1, player.z).project(camera));
  const mid = flatView(), cx = mid ? innerWidth / 2 : (v0.x + 1) / 2 * innerWidth, cy = mid ? innerHeight / 2 : (1 - v0.y) / 2 * innerHeight;
  let i = 0;
  const put = (dx, dz, cls, dist) => {
    const a = arrow(i++), ang = screenAngle(player, dx, dz), r = cls === 'm' ? 84 : cls === 'z' ? 106 : 94;   // 彈藥數字最外到約 75px：圈放在外面，不壓到字
    a.style.display = 'block';
    a.className = `lockArrow la-${cls}`;
    a.style.transform = `translate(${cx + Math.cos(ang) * r}px, ${cy + Math.sin(ang) * r}px) rotate(${ang}rad)`;
    a.style.opacity = cls === 'm' || cls === 'z' ? 1 : Math.max(0.45, 1 - dist / 40);
  };
  for (const e of lockers) { const dx = e.x - player.x, dz = e.z - player.z, d = Math.hypot(dx, dz) || 1; put(dx / d, dz / d, e.lockOn.k >= 1 ? 'l' : 'w', d); }
  for (const e of lasers) { const dx = e.x - player.x, dz = e.z - player.z, d = Math.hypot(dx, dz) || 1; put(dx / d, dz / d, 'z', d); }
  for (const s of missiles) { const dx = s.x - player.x, dz = s.z - player.z, d = Math.hypot(dx, dz) || 1; put(dx / d, dz / d, 'm', d); }
  for (; i < arrows.length; i++) arrows[i].style.display = 'none';
}
