// ---------- 來襲標記（2026-12-06，拼裝連戰；設定「來襲標記」BAL.threatMarks）----------
// 仿真實的來襲警告：F-35 分散式孔徑系統（頭盔上把飛彈的符號疊在它真的位置上）、戰車主動防護（偵測來襲的火箭 / 反戰車彈）、
//   反砲兵雷達 + C-RAM（算出砲彈落點，落地前廣播「Incoming」）
//   飛彈（追蹤你的）：洋紅三角形跟著飛彈走，旁邊寫幾秒會到
//   火箭、加農砲（不追蹤）：照直線算會不會從你身邊 HIT_R 格內經過，會的才標（洋紅方括號跟著彈走）；第一次看到響一聲短音
//   拋射（迫擊砲、榴彈砲、燒夷彈、榴彈）：標落點（地上的圈 + 倒數），只標落在你附近的；「來襲」警報
// 同時最多 MAX 個，照還剩幾秒排序，越近越亮；看不到（畫面外）的不畫（飛彈另外有 lockwarn.js 的方向箭頭）
import * as THREE from 'three';
import { G, camera } from './core.js';
import { lensNdc } from './lens.js';
import { shots } from './weapons.js';
import { sfx } from './audio.js';

export const THREAT = { max: 6, hitR: 3, lobR: 2.5, far: 3 };   // hitR：直線彈離你多近算會打到；lobR：落點離你多近（加上爆風半徑）；far：幾秒以上的不標
const root = document.createElement('div');
root.id = 'incLayer';
document.body.appendChild(root);
const SHAPES = {
  m: '<path d="M0,-9 L8,6 L-8,6Z"/>',                                          // 飛彈：三角形
  r: '<path d="M-5,-8 L-8,-8 L-8,8 L-5,8 M5,-8 L8,-8 L8,8 L5,8"/>',            // 火箭、加農砲：方括號
  a: '<circle r="9"/><path d="M0,-13 L0,-6 M0,6 L0,13 M-13,0 L-6,0 M6,0 L13,0"/>',   // 落點：圈 + 十字
};
const pool = [], V = new THREE.Vector3();
function item(i) {
  while (pool.length <= i) {
    const d = document.createElement('div');
    d.className = 'inc'; d.innerHTML = '<svg viewBox="-14 -14 28 28"></svg><b></b>'; root.appendChild(d);
    pool.push({ d, svg: d.querySelector('svg'), t: d.querySelector('b'), k: '', txt: '' });
  }
  return pool[i];
}
const heard = new WeakSet();
let incT = 0;

const isMissile = s => s.kind === 'missile' || s.kind === 'vmissile' || s.kind === 'split';
const isCannon = s => s.kind === 'bullet' && /^cannon/.test(s.wid ?? '');
// 直線彈（火箭、加農砲）：沿著目前方向，離玩家最近會差幾格、幾秒後到；不會靠近 / 已經飛過去 → null
function straight(s, p, dx, dz, speed) {
  const rx = p.x - s.x, rz = p.z - s.z, along = rx * dx + rz * dz;
  if (along <= 0) return null;
  const miss = Math.abs(rx * dz - rz * dx);
  return miss <= THREAT.hitR + (p.r ?? 0.85) ? along / Math.max(1, speed) : null;
}

export function updateThreats(dt, p, show) {
  const list = [];
  incT -= dt;
  if (show && p?.alive) {
    for (const s of shots) {
      if (s.ghost || s.team === p.team || s.owner === p) continue;
      let k = null, tti = null, x = s.x, y = s.y, z = s.z;
      if (isMissile(s)) { if (s.target !== p) continue; k = 'm'; tti = Math.hypot(p.x - s.x, p.z - s.z) / Math.max(1, s.speed); }
      else if (s.kind === 'rocket') { k = 'r'; tti = straight(s, p, s.vx / (s.speed || 1), s.vz / (s.speed || 1), s.speed); }
      else if (isCannon(s)) { k = 'r'; tti = straight(s, p, s.dx, s.dz, s.speed); }
      else if (s.kind === 'napalm' && s.tx != null) {
        if (Math.hypot(s.tx - p.x, s.tz - p.z) > THREAT.lobR + (s.splash ?? 1)) continue;
        k = 'a'; tti = Math.max(0, s.T - (G.now - s.born)); x = s.tx; y = 0.1; z = s.tz;
      }
      if (k == null || tti == null || tti > THREAT.far) continue;
      if (!heard.has(s)) {
        heard.add(s);
        if (k === 'r') sfx.shellWarn();
        else if (k === 'a' && incT <= 0) { sfx.incomingWarn(); incT = 0.8; }
      }
      list.push({ k, tti, x, y, z });
    }
    list.sort((a, b) => a.tti - b.tti);
  }
  let i = 0;
  for (const t of list) {
    if (i >= THREAT.max) break;
    V.set(t.x, t.y, t.z).project(camera);
    if (V.z > 1) continue;
    lensNdc(V);
    if (Math.abs(V.x) > 1 || Math.abs(V.y) > 1) continue;
    const m = item(i++), sx = (V.x + 1) / 2 * innerWidth, sy = (1 - V.y) / 2 * innerHeight;
    if (m.k !== t.k) { m.k = t.k; m.d.className = `inc inc-${t.k}`; m.svg.innerHTML = SHAPES[t.k]; }
    const txt = t.tti.toFixed(1);
    if (txt !== m.txt) { m.txt = txt; m.t.textContent = txt; }
    m.d.style.cssText = `display:block;transform:translate(${(sx - 14).toFixed(1)}px,${(sy - 14).toFixed(1)}px);opacity:${(t.tti < 1 ? 1 : Math.max(0.5, 1 - (t.tti - 1) * 0.25)).toFixed(2)}`;
  }
  for (; i < pool.length; i++) if (pool[i].d.style.display !== 'none') pool[i].d.style.display = 'none';
}
