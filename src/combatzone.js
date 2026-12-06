// ---------- 作戰區域的空氣牆（2026-12-06，都市地圖試作）----------
// setCombatZone(Z)：Z = { x, y, w, h }（格子座標，地圖的 combat）；null = 沒有
// updateCombatZone(dt, mechs, player)：每幀
//   1. 每台機體夾在區域裡面（扣掉機體半徑），往外的速度歸零 → 沿著牆滑，不扣血、不算撞擊
//   2. 只有玩家貼到牆上時才有反應（2026-12-06 改：不佔畫面中間那些示警的位置）：
//      碰到的那個點浮出英文訊息 COMBAT AREA LIMIT / RETURN TO OPERATION AREA（洋紅色 = 危險警示同一個顏色，跟著那個點投影到畫面上）
//      那一段牆浮出一片半透明的格子（以碰到的點為中心，往上、往兩邊淡掉）；碰到的那一下一聲警報
//      離開牆 HOLD 秒後收起來（沿著牆滑的時候不會一直閃）
import * as THREE from 'three';
import { HEADLESS, camera, scene } from './core.js';
import { lensNdc } from './lens.js';
import { H, W } from './arena.js';
import { sfx } from './audio.js';

export const ZONE = { wallH: 7, fade: 9, hold: 0.5, labelY: 2.6 };
let Z = null, walls = [], el = null, holdT = 0, side = null, wasOn = false;
const P = new THREE.Vector3();

const VERT = `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = `uniform vec3 uP; uniform float uK; uniform float uWall; uniform float uFade; uniform float uH; varying vec3 vW;
void main() {
  float d = distance(vW.xz, uP.xz);
  float a = uK * clamp(1.0 - d / uFade, 0.0, 1.0);
  float along = vW.x + vW.z;
  float gx = step(0.955, fract(along * 0.5)), gy = step(0.93, fract(vW.y * 0.8));
  float line = max(gx, gy);
  float up = 1.0 - smoothstep(uH * 0.35, uH, vW.y);
  vec3 col = vec3(1.0, 0.31, 0.85);
  float alpha = a * up * (0.06 + 0.42 * line);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}`;

function clearWalls() { for (const w of walls) { scene.remove(w.mesh); w.mesh.geometry.dispose(); w.mesh.material.dispose(); } walls = []; }
export function setCombatZone(zone) {
  clearWalls();
  Z = zone ? { x0: zone.x - W / 2, x1: zone.x + zone.w - W / 2, z0: zone.y - H / 2, z1: zone.y + zone.h - H / 2 } : null;
  holdT = 0; side = null; showLabel(null);
  if (!Z || HEADLESS) return;
  const mk = (x, z, len, rotY, side) => {
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uP: { value: new THREE.Vector3() }, uK: { value: 0 }, uWall: { value: 0 }, uFade: { value: ZONE.fade }, uH: { value: ZONE.wallH } } });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, ZONE.wallH), mat);
    mesh.position.set(x, ZONE.wallH / 2, z); mesh.rotation.y = rotY; mesh.renderOrder = 5; mesh.frustumCulled = false;
    scene.add(mesh); walls.push({ mesh, side });
  };
  const cx = (Z.x0 + Z.x1) / 2, cz = (Z.z0 + Z.z1) / 2, w = Z.x1 - Z.x0, h = Z.z1 - Z.z0;
  mk(Z.x0, cz, h, Math.PI / 2, 'x0'); mk(Z.x1, cz, h, Math.PI / 2, 'x1');
  mk(cx, Z.z0, w, 0, 'z0'); mk(cx, Z.z1, w, 0, 'z1');
}
export const combatZone = () => Z;

// 碰到的點的訊息：投影到畫面（跟著魚眼）；null = 收起來
function showLabel(pt) {
  if (HEADLESS) return;
  if (!el) {
    el = document.createElement('div'); el.id = 'zoneWarn';
    el.innerHTML = '<div class="t">COMBAT AREA LIMIT</div><div class="s">RETURN TO OPERATION AREA</div>';
    document.body.appendChild(el);
  }
  if (!pt) { el.style.opacity = 0; return; }
  P.set(pt.x, ZONE.labelY, pt.z).project(camera);
  if (P.z > 1) { el.style.opacity = 0; return; }
  lensNdc(P);
  el.style.left = `${((P.x + 1) / 2 * innerWidth).toFixed(1)}px`;
  el.style.top = `${((1 - P.y) / 2 * innerHeight).toFixed(1)}px`;
  el.style.opacity = 1;
}

export function updateCombatZone(dt, mechs, player) {
  if (!Z) return;
  let touch = null;
  for (const m of mechs) {
    if (!m.alive) continue;
    const r = m.r ?? 0.85;
    let hit = null;
    if (m.x < Z.x0 + r) { m.x = Z.x0 + r; if (m.vx < 0) m.vx = 0; hit = 'x0'; }
    if (m.x > Z.x1 - r) { m.x = Z.x1 - r; if (m.vx > 0) m.vx = 0; hit = 'x1'; }
    if (m.z < Z.z0 + r) { m.z = Z.z0 + r; if (m.vz < 0) m.vz = 0; hit = 'z0'; }
    if (m.z > Z.z1 - r) { m.z = Z.z1 - r; if (m.vz > 0) m.vz = 0; hit = 'z1'; }
    if (hit && m === player) touch = hit;
  }
  if (!player?.alive) touch = null, holdT = 0;
  // 貼著牆（或剛離開 HOLD 秒內）：記住是哪一面
  const r = player?.r ?? 0.85, gap = { x0: player.x - Z.x0 - r, x1: Z.x1 - player.x - r, z0: player.z - Z.z0 - r, z1: Z.z1 - player.z - r };
  if (touch || (side && gap[side] < 0.15 && player.alive)) { side = touch ?? side; holdT = ZONE.hold; }
  else if ((holdT -= dt) <= 0) side = null;
  const on = !!side;
  if (on && !wasOn) sfx.alarm();
  wasOn = on;
  // 碰到的點：牆上、玩家正對的那個位置
  const pt = !on ? null : side === 'x0' ? { x: Z.x0, z: player.z } : side === 'x1' ? { x: Z.x1, z: player.z } : side === 'z0' ? { x: player.x, z: Z.z0 } : { x: player.x, z: Z.z1 };
  showLabel(pt);
  for (const w of walls) {
    const U = w.mesh.material.uniforms, k = w.side === side ? 1 : 0;
    U.uK.value += (k - U.uK.value) * Math.min(1, dt * (k ? 10 : 4));
    if (pt) U.uP.value.set(pt.x, 0, pt.z);
  }
}
