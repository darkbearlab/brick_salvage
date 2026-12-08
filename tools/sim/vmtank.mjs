// 垂直飛彈打戰車（無頭）：靜止 / 移動的戰車，直接命中（頂部裝甲）vs 只吃爆風 vs 沒打到
// 用法：node --import ./tools/sim/register.mjs tools/sim/vmtank.mjs --headless --heavy [--n 120] [--sp 2.5,3 戰車速度] [--speeds 只印各雜魚極速]
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const { G } = await import('../../src/core.js');
const { loadMap } = await import('../../src/arena.js');
const { resetBuildings, setLayout } = await import('../../src/buildings.js');
const { makeMech, mechs, removeMech } = await import('../../src/mech.js');
const { clearShots, makeGuns, shots, updateGuns, updateShots } = await import('../../src/weapons.js');
const { CQ_ACES, gruntOf, WEAPONS } = await import('../../src/parts.js');
const { CL, logStart, logStop } = await import('../../src/combatlog.js');
if (args.heavy) (await import('../../src/heavy.js')).applyHeavy();
const W = 80, H = 80;
loadMap({ id: 'range', W, H, grid: Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => r === 0 || c === 0 || r === H - 1 || c === W - 1 ? '#' : '.')) });
setLayout([]); resetBuildings();
let seed = 1;
Math.random = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const N = +(args.n ?? 120);
const ACE = CQ_ACES.find(a => a.backR) ?? CQ_ACES[0];
async function run(dist, speed, turnEvery) {
  seed = 777;
  for (const m of mechs.slice()) removeMech(m);
  clearShots(); G.now = 0;
  const lo = { ...ACE, backL: null, backR: 'vmissile', armL: null, armR: null };
  const s = makeMech({ team: 'a', colors: { accent: 0, glow: 0 }, loadout: lo, x: 0, z: -dist / 2, yaw: 0 });
  const T = gruntOf('tank');
  const t = makeMech({ team: 'b', colors: { accent: 0, glow: 0 }, loadout: T, x: 0, z: dist / 2, yaw: Math.PI, grunt: { hp: 1e6 } });
  t.vehicle = true; t.trackHp = 1e9;
  s.guns = makeGuns(lo); s.deployT.R = 0; s.ready.R = true; s.readyK.R = 1;
  let dir = 1, tt = 0, fired = 0; logStart();
  for (let f = 0; f < 60 * 300 && (fired < N || shots.length); f++) {
    const dt = 1 / 60; G.now += dt; tt += dt;
    if (tt > turnEvery) { tt = 0; dir = -dir; }
    s.vx = s.vz = 0; s.x = 0; s.z = -dist / 2; s.energy = 100; s.staggerT = 0;
    t.vx = speed * dir; t.vz = 0; t.x = Math.max(-25, Math.min(25, t.x + t.vx * dt)); t.z = dist / 2; t.legYaw = t.torsoYaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2; t.staggerT = 0;
    for (const g of Object.values(s.guns)) if (g.ammo !== Infinity) g.ammo = 999;
    s.lock = { target: t, t: 9, k: 1 }; s.locks = [t];
    updateGuns(s, { L: false, R: fired < N }, dt, [t], { x: t.x, z: t.z });
    updateShots(dt);
    fired = CL.events.reduce((n, e) => n + (e.type === 'fire' ? e.n : 0), 0);
  }
  let top = 0, splash = 0, dmgTop = 0, dmgSplash = 0;
  for (const e of logStop()) if (e.type === 'hit' && e.tgt === t.id) { if (e.raw >= WEAPONS.vmissile.dmg * 0.9) { top++; dmgTop += e.raw; } else { splash++; dmgSplash += e.raw; } }
  return { fired, top, splash, dmg: 1e6 * 0 + (t.parts.torso.max - t.parts.torso.hp) };
}
{ const { spawnEnemy, AI_TUNE } = await import('../../src/ai.js'); const s0 = makeMech({ team: 'a', colors: { accent: 0, glow: 0 }, loadout: ACE, x: 0, z: 0, yaw: 0 }); for (const k of ['tank', 'jeep', 'ifv', 'atgm', 'trooper']) { try { const e = spawnEnemy(s0, gruntOf(k), { x: 5, z: 5 }, { grunt: true, noDrop: true }); console.log(k, e.spec.vmax.toFixed(2)); } catch (err) { console.log(k, 'n/a'); } } console.log('ace', s0.spec.vmax.toFixed(2)); for (const m of mechs.slice()) removeMech(m); if (args.speeds) process.exit(0); }
if (args.dbg) { const { VMSTAT } = await import('../../src/weapons.js'); VMSTAT.on = true; await run(12, 4, 2.5); for (const r of VMSTAT.rows.filter(r => r.out !== 'direct').slice(0, 12)) { const c = Math.cos(r.yaw), sn = Math.sin(r.yaw); console.log(r.out, 'along', (r.lx * sn + r.lz * c).toFixed(2), 'across', (r.lx * c - r.lz * sn).toFixed(2), 'y', r.y.toFixed(2)); } process.exit(0); }
if (args.size) { const { boxesOf } = await import('../../src/hitbox.js'); const t = makeMech({ team: 'b', colors: { accent: 0, glow: 0 }, loadout: gruntOf('tank'), x: 0, z: 0, yaw: 0, grunt: { hp: 1 } }); const B = boxesOf(t); console.log('r', t.r, 'k', t.k, JSON.stringify(Object.fromEntries(Object.entries(B).filter(([k, v]) => typeof v === 'number')))); process.exit(0); }
for (const dist of [12, 25]) for (const [sp, te] of (args.sp ? String(args.sp).split(",").map(v => [+v, 2.5]) : [[0, 99], [2, 2.5], [4, 2.5], [6, 2.5]])) {
  const r = await run(dist, sp, te);
  console.log(`距離 ${dist} 戰車速度 ${sp}：發射 ${r.fired}，直擊 ${Math.round(100 * r.top / r.fired)}%，只吃爆風 ${Math.round(100 * r.splash / r.fired)}%，平均每發傷害 ${(r.dmg / r.fired).toFixed(1)}`);
}
process.exit(0);
