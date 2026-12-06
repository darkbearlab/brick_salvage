// ---------- 全景駕駛艙的位置警示（2026-12-06，平視追尾）----------
// 畫面外的敵人：貼在畫面邊緣、箭頭指著那個方向，下面寫距離（公尺，1 格 ≈ 3.5 公尺）
//   琥珀 = 一般、橘 = 王牌；危險（洋紅）：閃 = 正在鎖你 / 已經鎖上、快閃 = 追著你的飛彈、條紋閃 = 雷射照著你（狙擊蓄力，ai.js e.lasing）
// 被打中：攻擊來的那個方向閃一道紅弧（mech.js hitMech 記在玩家的 hitDir）
//   2026-12-06：紅只給「已經被打中」，危險方向一律洋紅；紅弧收到畫面中間一圈（0.27），跟貼邊的危險標記錯開
// 只有畫面；位置用跟 HUD 一樣的魚眼投影（lens.js）
import * as THREE from 'three';
import { G, camera } from './core.js';
import { lensNdc } from './lens.js';
import { mechs } from './mech.js';
import { shots } from './weapons.js';

const root = document.createElement('div');
root.id = 'threats'; root.className = 'hidden';
document.body.appendChild(root);
const marks = [], arcs = [];
const mark = i => { while (marks.length <= i) { const d = document.createElement('div'); d.innerHTML = '<i></i><b></b>'; root.appendChild(d); marks.push({ d, b: d.querySelector('b'), txt: '' }); } return marks[i]; };
const arc = i => { while (arcs.length <= i) { const d = document.createElement('div'); d.className = 'dmgArc'; d.innerHTML = '<i></i>'; root.appendChild(d); arcs.push(d); } return arcs[i]; };
const V = new THREE.Vector3(), C = new THREE.Vector3();
const M_PER_CELL = 3.5, EDGE = 34, ARC_T = 0.55, ARC_R = 0.27;
const hits = [];   // 最近的被打中方向 { ang, t }

// 畫面上的方向（從畫面中心看，x 右、y 下）：在鏡頭前面 = 投影（含魚眼）後的位置；在鏡頭後面 = 水平方向壓到畫面下半
function screenDir(x, y, z) {
  V.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
  if (V.z < -0.1) {
    V.set(x, y, z).project(camera); lensNdc(V);
    return [V.x * innerWidth / 2, -V.y * innerHeight / 2];
  }
  return [V.x, Math.abs(V.z) + 0.2];
}
// 從畫面中心往 (dx, dy) 方向，碰到（內縮 EDGE 的）畫面邊框的那一點
function edgePoint(dx, dy) {
  const hw = innerWidth / 2 - EDGE, hh = innerHeight / 2 - (dy > 0 ? 150 : EDGE);   // 下緣多留一點：不要壓到左下的自機資訊
  const k = Math.min(Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity);
  return [innerWidth / 2 + dx * k, innerHeight / 2 + dy * k];
}
function onScreen(x, y, z) {
  V.set(x, y, z).project(camera);
  if (V.z > 1) return false;
  lensNdc(V);
  return Math.abs(V.x) < 0.96 && Math.abs(V.y) < 0.94;
}

export function updateCockpit(show, player) {
  if (!show || !player?.alive) { root.classList.add('hidden'); hits.length = 0; return; }
  root.classList.remove('hidden');
  camera.updateMatrixWorld();
  let i = 0;
  const put = (x, y, z, cls, dist) => {
    const [dx, dy] = screenDir(x, y, z), m = mark(i++), [px, py] = edgePoint(dx, dy), ang = Math.atan2(dy, dx);
    m.d.className = `thr ${cls}`; m.d.style.display = 'block';
    m.d.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    m.d.firstChild.style.transform = `rotate(${ang.toFixed(3)}rad)${cls === 'msl' ? ' scale(1.35)' : ''}`;
    const t = `${Math.round(dist * M_PER_CELL)}m`;
    if (t !== m.txt) { m.txt = t; m.b.textContent = t; }
  };
  for (const e of mechs) {
    if (e === player || !e.alive || e.drop || e.team === player.team || e.team === 'none' || i >= 24) continue;
    const y = 1.2 * (e.k ?? 1) + (e.flyH ?? 0);
    if (onScreen(e.x, y, e.z)) continue;
    const cls = e.lasing?.tgt === player && G.now - e.lasing.t < 0.12 ? 'lase' : e.lockOn?.tgt === player && e.lockOn.k > 0 ? 'lock' : e.grunt ? '' : 'ace';
    put(e.x, y, e.z, cls, Math.hypot(e.x - player.x, e.z - player.z));
  }
  for (const s of shots) {
    if (i >= 32) break;
    if (s.target !== player || !(s.kind === 'missile' || s.kind === 'vmissile' || s.kind === 'split')) continue;
    if (Math.hypot(s.x - player.x, s.z - player.z) > 60) continue;   // 飛遠了（追丟、往外掉）的不算
    if (onScreen(s.x, s.y ?? 1, s.z)) continue;
    put(s.x, s.y ?? 1, s.z, 'msl', Math.hypot(s.x - player.x, s.z - player.z));
  }
  for (; i < marks.length; i++) marks[i].d.style.display = 'none';
  // 被打中的方向：hitDir 是傷害「飛過來」的方向 → 攻擊來自反方向
  const H = player.hitDir;
  if (H && H.t !== H.seen) {
    H.seen = H.t;
    C.set(-H.x, 0, -H.z).transformDirection(camera.matrixWorldInverse);
    const ang = Math.atan2(C.x, -C.z);
    const old = hits.find(h => Math.abs(Math.atan2(Math.sin(h.ang - ang), Math.cos(h.ang - ang))) < 0.35);
    if (old) { old.t = G.now; old.ang = ang; } else hits.push({ ang, t: G.now });
  }
  let j = 0;
  const r = Math.min(innerWidth, innerHeight) * ARC_R;
  for (let k = hits.length - 1; k >= 0; k--) {
    const h = hits[k], age = G.now - h.t;
    if (age > ARC_T || age < 0) { hits.splice(k, 1); continue; }
    const a = arc(j++);
    a.style.display = 'block'; a.style.opacity = (1 - age / ARC_T).toFixed(2);
    a.style.transform = `rotate(${h.ang.toFixed(3)}rad) translateY(${-r}px)`;
  }
  for (; j < arcs.length; j++) arcs[j].style.display = 'none';
}
