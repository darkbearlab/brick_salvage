// ---------- 作戰區域的空氣牆（2026-12-06，都市地圖試作）----------
// setCombatZone(Z)：Z = { x, y, w, h }（格子座標，地圖的 combat）；null = 沒有
// updateCombatZone(dt, mechs, player)：每幀
//   1. 每台機體夾在區域裡面（扣掉機體半徑），往外的速度歸零 → 沿著牆滑，不扣血、不算撞擊
//   2. 玩家離邊界 NEAR 格內：畫面上方浮出英文警示（琥珀色 WARNING · LEAVING COMBAT AREA + 剩幾公尺）；
//      貼到牆上：洋紅色閃爍 COMBAT AREA LIMIT / RETURN TO THE OPERATION AREA（危險警示同一個顏色）
//   3. 牆本身平常看不到；玩家靠近時，靠近的那一段浮出一片半透明的格子牆（離玩家越近越清楚，往上、往兩邊淡掉）
import * as THREE from 'three';
import { HEADLESS, scene } from './core.js';
import { H, W } from './arena.js';
import { sfx } from './audio.js';

export const ZONE = { near: 12, wallH: 7, fade: 16 };
let Z = null, walls = [], el = null, state = '', beepT = 0;

const VERT = `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = `uniform vec3 uP; uniform float uK; uniform float uWall; uniform float uFade; uniform float uH; varying vec3 vW;
void main() {
  float d = distance(vW.xz, uP.xz);
  float a = uK * clamp(1.0 - d / uFade, 0.0, 1.0);
  float along = vW.x + vW.z;
  float gx = step(0.955, fract(along * 0.5)), gy = step(0.93, fract(vW.y * 0.8));
  float line = max(gx, gy);
  float up = 1.0 - smoothstep(uH * 0.35, uH, vW.y);
  vec3 col = mix(vec3(1.0, 0.71, 0.28), vec3(1.0, 0.31, 0.85), uWall);
  float alpha = a * up * (0.06 + 0.42 * line);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}`;

function clearWalls() { for (const w of walls) { scene.remove(w.mesh); w.mesh.geometry.dispose(); w.mesh.material.dispose(); } walls = []; }
export function setCombatZone(zone) {
  clearWalls();
  Z = zone ? { x0: zone.x - W / 2, x1: zone.x + zone.w - W / 2, z0: zone.y - H / 2, z1: zone.y + zone.h - H / 2 } : null;
  setWarn('');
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

function setWarn(kind, d = 0) {
  if (HEADLESS) return;
  if (!el) {
    el = document.createElement('div'); el.id = 'zoneWarn';
    el.innerHTML = '<div class="t"></div><div class="s"></div>';
    document.body.appendChild(el);
  }
  if (kind !== state) {
    state = kind;
    el.className = kind;
    el.querySelector('.t').textContent = kind === 'wall' ? 'COMBAT AREA LIMIT' : 'WARNING  ·  LEAVING COMBAT AREA';
    el.querySelector('.s').textContent = kind === 'wall' ? 'RETURN TO THE OPERATION AREA' : '';
  }
  if (kind === 'near') { el.querySelector('.s').textContent = `BOUNDARY ${Math.round(d * 3.5)} M`; el.style.opacity = (0.55 + 0.45 * (1 - d / ZONE.near)).toFixed(2); }
  else el.style.opacity = kind ? 1 : 0;
}

export function updateCombatZone(dt, mechs, player) {
  if (!Z) return;
  let touch = false;
  for (const m of mechs) {
    if (!m.alive) continue;
    const r = m.r ?? 0.85;
    let hit = false;
    if (m.x < Z.x0 + r) { m.x = Z.x0 + r; if (m.vx < 0) m.vx = 0; hit = true; }
    if (m.x > Z.x1 - r) { m.x = Z.x1 - r; if (m.vx > 0) m.vx = 0; hit = true; }
    if (m.z < Z.z0 + r) { m.z = Z.z0 + r; if (m.vz < 0) m.vz = 0; hit = true; }
    if (m.z > Z.z1 - r) { m.z = Z.z1 - r; if (m.vz > 0) m.vz = 0; hit = true; }
    if (hit && m === player) touch = true;
  }
  if (!player?.alive) { setWarn(''); for (const w of walls) w.mesh.material.uniforms.uK.value = 0; return; }
  const r = player.r ?? 0.85;
  const dist = { x0: player.x - Z.x0 - r, x1: Z.x1 - player.x - r, z0: player.z - Z.z0 - r, z1: Z.z1 - player.z - r };
  const d = Math.min(dist.x0, dist.x1, dist.z0, dist.z1);
  const kind = touch || d < 0.25 ? 'wall' : d < ZONE.near ? 'near' : '';
  if (kind === 'wall' && state !== 'wall') sfx.alarm();
  else if (kind === 'near' && (beepT -= dt) <= 0) { sfx.lockWarn(); beepT = 0.25 + d / ZONE.near * 1.2; }   // 越近嗶得越快
  setWarn(kind, Math.max(0, d));
  for (const w of walls) {
    const U = w.mesh.material.uniforms, k = Math.max(0, 1 - dist[w.side] / ZONE.near);
    U.uK.value += (k - U.uK.value) * Math.min(1, dt * 8);
    U.uWall.value = kind === 'wall' ? 1 : 0;
    U.uP.value.set(player.x, 0, player.z);
  }
}
