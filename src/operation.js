// ---------- 作戰（2026-12-07，docs/MISSION_PROPOSAL.md 第 10 節）：一張地圖上連續 2～3 個目標（階段）----------
// 一輪 = 4 場作戰；作戰之間完整整備，作戰裡面不能整備，只能走去地圖上的補給點補彈藥和主動裝置（不修理，每個點用一次）
// 一個階段結束 → OP.gap 秒空檔（敵人留在場上）→ 下一個目標從玩家現在的位置算；結果延續：
//   車隊跑掉（失敗或只打掉一半多）→ 下一段開場多一批增援；車隊全滅 → 下一段少一批守備
// 最後一段開場時王牌出現在目標旁邊（打不打隨意；沒打掉就沒有王牌零件）
// 階段失敗照樣往下打；失敗 2 次 = 這一輪結束（theseus.js RULES.maxFails）；有失敗的作戰沒有關卡獎勵
// 遊戲（main.js）和模擬（tools/sim/theseus.mjs）共用：這裡只有規則，生成 / 補給的實際動作由 ctx 給
import * as THREE from 'three';
import { HEADLESS, addMat, scene } from './core.js';
import { OBJ_KINDS, clearObjective, objMarks, objPost, objSpots, objText, postTo, startObjective, stepLeftover, stepObjective } from './objectives.js';
import { analyzeMap, pickNear } from './tactics.js';
import { DEVICES } from './tech.js';

export const OP = { gap: 25, supplyR: 4.5, supplyT: 3, stillV: 2.5, stage: [1, 2, 2, 3] };

// c = { op 第幾場作戰 1～4, phases: [{ obj, waves }], aces }；start 玩家出發點
export function startOp(c, map, start, rand = Math.random, opt = {}) {
  const tac = analyzeMap(map);
  const P = { c, map, rand, noRoles: !!opt.noRoles, i: -1, O: null, old: [], gapT: 0, mods: {}, used: [], results: [], done: false, fails: 0, events: [], aceDue: false,
    supplies: tac.anchors.filter(a => a.type === 'supply').map(a => ({ x: a.x, z: a.z, used: false, t: 0 })), meshes: [] };
  buildSupplyMarks(P);
  nextPhase(P, start);
  return P;
}
function nextPhase(P, at) {
  P.i++;
  const ph = P.c.phases[P.i], last = P.i === P.c.phases.length - 1;
  P.O = startObjective(ph.obj, P.map, at, ph.waves, P.rand, { stage: OP.stage[Math.min(OP.stage.length, P.c.op ?? 1) - 1], mods: P.mods, used: P.used, noRoles: P.noRoles });
  P.mods = {};
  P.events.push(`PHASE ${P.i + 1}/${P.c.phases.length} · ${OBJ_KINDS[ph.obj].en}`);
  if (last && P.c.aces?.length) P.aceDue = true;   // 呼叫的一方看到就把王牌放在 P.O.center 附近，然後設回 false
}
// ctx = stepObjective 的 ctx + { refill(me) 補彈藥和主動裝置 }
export function stepOp(P, dt, ctx) {
  if (P.done) return;
  const { me } = ctx;
  for (const O of P.old) stepLeftover(O, dt, ctx);
  stepSupplies(P, dt, ctx);
  if (P.gapT > 0) {
    if ((P.gapT -= dt) <= 0) nextPhase(P, me);
    return;
  }
  const O = P.O;
  stepObjective(O, dt, ctx);
  P.events.push(...O.events.splice(0));
  if (!O.done && !O.failed) return;
  P.results.push({ obj: O.kind, ok: O.done, partial: !!O.partial });
  if (O.failed) { P.fails++; P.events.push('PHASE FAILED'); }
  if (O.kind === 'convoy') { if (O.failed || O.partial) P.mods.extra = 1; else P.mods.fewer = 1; }
  P.used.push(...objSpots(O));
  clearObjective(O); P.old.push(O);
  if (P.i >= P.c.phases.length - 1) { P.done = true; return; }
  P.gapT = OP.gap;
  P.events.push(P.supplies.some(s => !s.used) ? `NEXT PHASE IN ${OP.gap}s · RESUPPLY AVAILABLE` : `NEXT PHASE IN ${OP.gap}s`);
}
// 補給點：OP.supplyR 格內幾乎不動 OP.supplyT 秒 → 補滿彈藥和主動裝置（每個點一次）
function stepSupplies(P, dt, ctx) {
  const me = ctx.me;
  if (!me?.alive || me.drop) return;
  for (const s of P.supplies) {
    if (s.used) continue;
    const v = Math.hypot(me.vx ?? 0, me.vz ?? 0), inR = Math.hypot(me.x - s.x, me.z - s.z) < OP.supplyR;
    s.t = inR && v < OP.stillV ? s.t + dt : inR ? s.t : 0;
    if (s.t >= OP.supplyT) { s.used = true; ctx.refill?.(me); P.events.push('RESUPPLIED'); if (s.mesh) s.mesh.visible = false; }
  }
}
// 補給的內容：武器彈藥補滿、主動裝置次數補滿（不修理）
export function refillMech(m) {
  for (const g of Object.values(m.guns ?? {})) if (g.max !== Infinity && g.max != null) g.ammo = g.max;
  for (const d of [m.device, m.device2]) if (d && DEVICES[d.id]?.charges) d.charges = DEVICES[d.id].charges;
}
// 王牌的位置：目標中心 6～16 格的空地（彼此錯開）；找不到就用中心
export function aceSpots(P, n) {
  const C = P.O.center, T = P.O.tac, used = [], out = [];
  for (let i = 0; i < n; i++) { const p = pickNear(T.open, C, 6, 16, () => P.rand(), used) ?? pickNear(T.pts, C, 4, 20, () => P.rand(), used) ?? { x: C.x + i * 4, z: C.z }; used.push(p); out.push({ x: p.x, z: p.z }); }
  P.aceDue = false;
  return out;
}
// ---------- 自動駕駛 / 模擬的我方：照目標走，彈藥不夠就先去補給點（2026-12-07）----------
// 彈藥量 = 會吃彈藥、還能用的武器平均剩幾成；戰鬥中低於 OP.autoLow、目標之間的空檔低於 OP.autoGap 就去最近的補給點（戰鬥中只找 OP.autoReach 格內的）
// 彈藥快沒了：只有貼臉（8 格內）的敵人才停下來打，不然先走
Object.assign(OP, { autoLow: 0.35, autoGap: 0.8, autoReach: 70 });
export function ammoK(m) {
  const L = Object.values(m.guns ?? {}).filter(g => g.max !== Infinity && g.max > 0 && g.def.kind !== 'module' && g.def.kind !== 'shield');
  return L.length ? L.reduce((a, g) => a + g.ammo / g.max, 0) / L.length : 1;
}
export function opPost(P, e, foes) {
  const k = ammoK(e), gap = P.gapT > 0 || P.done;
  const S = P.supplies.filter(s => !s.used).sort((a, b) => Math.hypot(a.x - e.x, a.z - e.z) - Math.hypot(b.x - e.x, b.z - e.z))[0];
  if (S && (k < OP.autoLow && Math.hypot(S.x - e.x, S.z - e.z) < OP.autoReach || gap && k < OP.autoGap)) {
    const d = Math.hypot(S.x - e.x, S.z - e.z);
    if (d < OP.supplyR - 1.2) { e.hold = { x: S.x, z: S.z, r: 1.5 }; e.drive = { mx: 0, mz: 0 }; return; }   // 到了：站著不動讀條
    postTo(e, { x: S.x, z: S.z, r: OP.supplyR - 1.2, hold: false, key: `sup${Math.round(S.x)}_${Math.round(S.z)}` }, foes, k < 0.15 ? 8 : 12, k < 0.15 ? 8 : 22);
    return;
  }
  if (gap || !P.O) { e.hold = null; return; }
  objPost(P.O, e, foes);
}
export const opFailed = P => P.results.some(r => !r.ok);
export function opText(P, hostile) {
  const head = `OP · PHASE ${Math.min(P.i + 1, P.c.phases.length)}/${P.c.phases.length}`;
  const near = P.supplies.find(s => !s.used && s.t > 0);
  const sup = near ? ` · RESUPPLY ${Math.round(100 * near.t / OP.supplyT)}%` : '';
  if (P.gapT > 0) return `${head} · NEXT ${Math.ceil(P.gapT)}s · HOSTILE ${hostile}${sup}`;
  return `${head} · ${objText(P.O, hostile)}${sup}`;
}
export function opMarks(P) {
  const out = P.O && !P.done && P.gapT <= 0 ? objMarks(P.O) : [];
  for (const s of P.supplies) if (!s.used) out.push({ x: s.x, z: s.z, kind: 'supply', color: '#7fffb0' });
  return out;
}
export function clearOp(P) {
  if (!P) return;
  for (const O of [...P.old, P.O]) if (O) clearObjective(O);
  for (const m of P.meshes) scene.remove(m);
  P.meshes = [];
}
// 補給點的樣子：綠色的低矮光柱 + 地上一圈
const SUP_G = new THREE.CylinderGeometry(0.35, 0.35, 6, 8), SUP_RING = new THREE.RingGeometry(OP.supplyR - 0.35, OP.supplyR, 32);
function buildSupplyMarks(P) {
  if (HEADLESS) return;
  for (const s of P.supplies) {
    const g = new THREE.Group(), beam = new THREE.Mesh(SUP_G, addMat(0x7fffb0, 0.35)), ring = new THREE.Mesh(SUP_RING, addMat(0x7fffb0, 0.6));
    beam.position.y = 3; ring.rotation.x = -Math.PI / 2; ring.position.y = 0.07;
    for (const m of [beam, ring]) m.material.depthWrite = false;
    g.add(beam, ring); g.position.set(s.x, 0, s.z); scene.add(g);
    s.mesh = g; P.meshes.push(g);
  }
}
