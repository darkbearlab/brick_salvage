// ---------- 作戰（2026-12-07，docs/MISSION_PROPOSAL.md 第 10 節）：一張地圖上連續 2～3 個目標（階段）----------
// 一輪 = 4 場作戰；作戰之間完整整備，作戰裡面不能整備，只能走去地圖上的補給點補彈藥和主動裝置（不修理，每個點用一次）
// 一個階段結束 → OP.gap 秒空檔（敵人留在場上）→ 下一個目標從玩家現在的位置算；結果延續：
//   車隊跑掉（失敗或只打掉一半多）→ 下一段開場多一批增援；車隊全滅 → 下一段少一批守備
// 最後一段開場時王牌出現在目標旁邊（打不打隨意；沒打掉就沒有王牌零件）
// 階段失敗照樣往下打；失敗 2 次 = 這一輪結束（theseus.js RULES.maxFails）；有失敗的作戰沒有關卡獎勵
// 難度額度（budget.js，2026-12-07）：補給點幾個、信標幾個、每個修多少照這場作戰的額度（c.aid）
// 空投信標（2026-12-07 使用者的設計）：在最後一個（額度高：最後兩個）目標之前的空檔投下；敵人派一批直接往信標打（一次）
//   那一批全滅才能用：走過去站著 OP.supplyT 秒 → 每個沒壞的部位回復最大耐久的 B.heal（照額度）、彈藥和主動裝置補滿（壞掉的部位不會修好）
//   信標還在打的時候空檔暫停倒數（最多多停 OP.beaconHold 秒）；打完沒去拿，下一個目標進行中也還能拿
// 遊戲（main.js）和模擬（tools/sim/theseus.mjs）共用：這裡只有規則，生成 / 補給的實際動作由 ctx 給
import * as THREE from 'three';
import { HEADLESS, addMat, scene } from './core.js';
import { OBJ_KINDS, clearObjective, objMarks, objPost, objSpots, objText, postTo, sendTo, startObjective, stepLeftover, stepObjective } from './objectives.js';
import { analyzeMap, pickNear } from './tactics.js';
import { DEVICES } from './tech.js';
import { aidOf, opBudget } from './budget.js';

export const OP = { gap: 25, supplyR: 4.5, supplyT: 3, stillV: 2.5, stage: [1, 2, 2, 3], beaconDrop: 3, beaconHeal: 0.5, beaconHold: 75, beaconR: [14, 30] };

// c = { op 第幾場作戰 1～4, phases: [{ obj, waves }], aces }；start 玩家出發點
export function startOp(c, map, start, rand = Math.random, opt = {}) {
  const tac = analyzeMap(map);
  // 難度額度（budget.js）：補給點幾個、信標幾個 / 修多少照額度；舊的存檔或測試沒帶 → 這裡算
  const budget = c.budget ?? opBudget(c), aid = c.aid ?? aidOf(budget.total, c.phases.length);
  const P = { c, map, rand, noRoles: !!opt.noRoles, i: -1, O: null, old: [], gapT: 0, mods: {}, used: [], results: [], done: false, fails: 0, events: [], aceDue: false, budget, aid,
    supplies: tac.anchors.filter(a => a.type === 'supply').slice(0, aid.supplies).map(a => ({ x: a.x, z: a.z, used: false, t: 0 })), meshes: [] };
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
  stepBeacon(P, dt, ctx);
  updateOpMarks(P);
  if (P.gapT > 0) {
    const B = P.beacon, wait = B && (B.state === 'drop' || B.state === 'fight') && B.held < OP.beaconHold;   // 信標還在打：空檔先不倒數
    if (wait) { B.held += dt; return; }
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
  const bk = P.aid.gaps.indexOf(P.i);
  if (bk >= 0) dropBeacon(P, me, P.aid.beacons[bk]);
  P.events.push(P.supplies.some(s => !s.used) ? `NEXT PHASE IN ${OP.gap}s · RESUPPLY AVAILABLE` : `NEXT PHASE IN ${OP.gap}s`);
}
// ---------- 空投信標 ----------
// 上一個信標還沒用掉：不再投新的，修復量加到舊的上面
function dropBeacon(P, me, heal) {
  if (P.beacon && P.beacon.state !== 'used') { P.beacon.heal = Math.min(1, P.beacon.heal + heal); P.events.push('BEACON UPGRADED'); return; }
  const T = P.O.tac, at = pickNear(T.open, me, OP.beaconR[0], OP.beaconR[1], () => P.rand()) ?? pickNear(T.pts, me, 8, 40, () => P.rand()) ?? { x: me.x, z: me.z };
  P.beacon = { heal, n: (P.beacon?.n ?? 0) + 1, x: at.x, z: at.z, state: 'drop', t: OP.beaconDrop, held: 0, Q: null, hold: 0, mesh: null };
  buildBeaconMark(P);
  P.events.push('SUPPLY BEACON INBOUND');
}
const still = me => Math.hypot(me.vx ?? 0, me.vz ?? 0) < OP.stillV;
function stepBeacon(P, dt, ctx) {
  const B = P.beacon, me = ctx.me;
  if (!B || B.state === 'used') return;
  if (B.state === 'drop') {
    if ((B.t -= dt) > 0) return;
    B.Q = sendTo(P.old.at(-1) ?? P.O, ctx, { x: B.x, z: B.z });
    B.state = B.Q ? 'fight' : 'ready';
    P.events.push(B.Q ? 'BEACON DOWN · HOSTILES CLOSING ON BEACON' : 'BEACON DOWN');
    return;
  }
  if (B.state === 'fight') {
    if (B.Q.members.some(e => e.alive)) return;
    B.state = 'ready'; P.events.push('BEACON SECURED · REPAIR AVAILABLE');
    return;
  }
  if (!me?.alive || me.drop) return;
  const inR = Math.hypot(me.x - B.x, me.z - B.z) < OP.supplyR;
  B.hold = inR && still(me) ? B.hold + dt : inR ? B.hold : 0;
  if (B.hold >= OP.supplyT) {
    B.state = 'used'; repairMech(me, B.heal ?? OP.beaconHeal); ctx.refill?.(me); P.events.push('REPAIRED · RESUPPLIED');
    if (B.mesh) B.mesh.visible = false;
  }
}
// 每個沒壞的部位回復最大耐久的 k（盾牌一樣）
export function repairMech(m, k) {
  for (const p of Object.values(m.parts ?? {})) if (p.hp > 0) p.hp = Math.min(p.max, p.hp + p.max * k);
  if (m.shield && m.shield.hp > 0 && m.shield.max) m.shield.hp = Math.min(m.shield.max, m.shield.hp + m.shield.max * k);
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
  const k = ammoK(e), gap = P.gapT > 0 || P.done, B = P.beacon;
  // 信標：在打就往那邊去（路上照樣打）；打完了就去拿
  if (B && (B.state === 'fight' || B.state === 'ready')) {
    const d = Math.hypot(B.x - e.x, B.z - e.z);
    if (B.state === 'ready' && d < OP.supplyR - 1.2) { e.hold = { x: B.x, z: B.z, r: 1.5 }; e.drive = { mx: 0, mz: 0 }; return; }
    postTo(e, { x: B.x, z: B.z, r: B.state === 'ready' ? OP.supplyR - 1.2 : 8, hold: false, key: 'beacon' }, foes);
    return;
  }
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
  const near = P.supplies.find(s => !s.used && s.t > 0), B = P.beacon;
  const sup = near ? ` · RESUPPLY ${Math.round(100 * near.t / OP.supplyT)}%` : B?.state === 'ready' && B.hold > 0 ? ` · REPAIR ${Math.round(100 * B.hold / OP.supplyT)}%` : '';
  const bTag = !B || B.state === 'used' ? '' : B.state === 'ready' ? ' · BEACON READY' : ` · BEACON CONTESTED ${B.Q ? B.Q.members.filter(e => e.alive).length : ''}`;
  if (P.gapT > 0) return `${head} · ${B && (B.state === 'drop' || B.state === 'fight') && B.held < OP.beaconHold ? 'HOLD' : `NEXT ${Math.ceil(P.gapT)}s`} · HOSTILE ${hostile}${bTag}${sup}`;
  return `${head} · ${objText(P.O, hostile)}${bTag}${sup}`;
}
export function opMarks(P) {
  const out = P.O && !P.done && P.gapT <= 0 ? objMarks(P.O) : [];
  for (const s of P.supplies) if (!s.used) out.push({ x: s.x, z: s.z, kind: 'supply', color: '#7fffb0' });
  const B = P.beacon;
  if (B && B.state !== 'used') out.push({ x: B.x, z: B.z, kind: 'site', label: '+', color: B.state === 'ready' ? '#7fffb0' : '#ffb040', prog: B.state === 'ready' ? B.hold / OP.supplyT : 0, edge: true });
  return out;
}
export function clearOp(P) {
  if (!P) return;
  for (const O of [...P.old, P.O]) if (O) clearObjective(O);
  for (const m of P.meshes) scene.remove(m);
  P.meshes = [];
}
function buildBeaconMark(P) {
  if (HEADLESS) return;
  const B = P.beacon, g = new THREE.Group(), beam = new THREE.Mesh(BEACON_G, addMat(0xffb040, 0.45)), ring = new THREE.Mesh(SUP_RING, addMat(0xffb040, 0.7));
  beam.position.y = 12; ring.rotation.x = -Math.PI / 2; ring.position.y = 0.08;
  for (const m of [beam, ring]) m.material.depthWrite = false;
  g.add(beam, ring); g.position.set(B.x, 0, B.z); scene.add(g);
  B.mesh = g; B.beam = beam; B.ring = ring; P.meshes.push(g);
}
export function updateOpMarks(P) {
  const B = P?.beacon;
  if (!B?.mesh || B.state === 'used') return;
  const hex = B.state === 'ready' ? 0x7fffb0 : 0xffb040;
  B.beam.material.color.setHex(hex); B.ring.material.color.setHex(hex);
}
const BEACON_G = new THREE.CylinderGeometry(0.25, 0.25, 24, 6);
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
