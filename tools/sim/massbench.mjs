// 大混戰的成本（2026-12-08，引擎最佳化第二輪）：空曠場地兩邊各 N 台（載具、人型、幾台主力機混著），跑 T 秒，
//   量每幀各部分花多少毫秒（AI / 移動、子彈、殘骸、粒子、擺姿勢…），有畫面時再數場景裡的網格（≈ 繪圖呼叫）、三角形，平均每台多少
// 用法：node --expose-gc --import ./tools/sim/register.mjs tools/sim/massbench.mjs [--n 20] [--t 30] [--headless] [--open]
//   --open：拿掉場地裡的建築（一戰式的空曠戰場）；預設保留觀戰大場地的建築
//   --nolod：遠處的單位不換簡化網格（比較用）
const arg = k => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : undefined; };
const N = +(arg('n') ?? 20), T = +(arg('t') ?? 30), OPEN = process.argv.includes('--open'), DT = 1 / 60;
const { G, scene, camera } = await import('../../src/core.js');
const { loadMap } = await import('../../src/arena.js');
const { resetBuildings, setLayout, updateBuildings } = await import('../../src/buildings.js');
const { collideMechs, mechs, removeMech, poseMech } = await import('../../src/mech.js');
const { updateShots } = await import('../../src/weapons.js');
const { spawnEnemy, stepMech } = await import('../../src/ai.js');
const { gruntOf, ENEMY_PRESETS } = await import('../../src/parts.js');
const { updateStatus } = await import('../../src/status.js');
const { updateWrecks } = await import('../../src/wreck.js');
const { updateParticles } = await import('../../src/fx.js');
const { applyHeavy, applySwarm } = await import('../../src/heavy.js');
const { flushVoxBodies, LOD } = await import('../../src/voxbody.js');
const { PATH_STAT } = await import('../../src/pathing.js');
if (process.argv.includes('--nolod')) LOD.on = false;   // 比較用：遠處不簡化
const { bigArena } = await import('../../src/blockgen.js');
applyHeavy(); applySwarm();
const HEADLESS = !!globalThis.__HEADLESS__;
const A = bigArena();
loadMap(A); setLayout(OPEN ? [] : A.buildings, OPEN ? [] : A.rocks ?? []); resetBuildings();
const SIDE = A.side ?? 42;
const MIX = ['jeep', 'ifv', 'tank', 'atgm', 'trooper', 'launcher', 'jeep', 'ifv', 'marksman', 'bazooka'];
let rnd = 4242; const R = () => (rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const dummy = { x: 0, z: 0, alive: true, team: 'none' };
const all = [];
for (const [team, sx] of [['blue', -SIDE + 4], ['red', SIDE - 4]]) {
  for (let i = 0; i < N; i++) {
    const at = { x: sx + (R() - 0.5) * 10, z: (i - N / 2) * 2.2 };
    const ace = i % 10 === 9;
    const m = ace ? spawnEnemy(dummy, ENEMY_PRESETS[i % ENEMY_PRESETS.length], at, { team, noDrop: true })
      : spawnEnemy(dummy, gruntOf(MIX[i % MIX.length]), at, { team, noDrop: true, grunt: true });
    m.torsoYaw = m.legYaw = m.aimYaw = team === 'blue' ? Math.PI / 2 : -Math.PI / 2;
    all.push(m);
  }
}
const tris = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
function sceneCount() {
  const o = { meshes: 0, tris: 0, unitMeshes: 0, unitTris: 0 };
  const unitRoots = new Set(all.filter(m => m.alive).map(m => m.model?.root).filter(Boolean));
  scene.traverse(m => {
    if (!m.isMesh || !m.visible) return;
    let p = m.parent, unit = false; while (p) { if (!p.visible) return; if (unitRoots.has(p)) unit = true; p = p.parent; }
    const n = m.isInstancedMesh ? m.count : 1, t = tris(m.geometry) * n;
    o.meshes++; o.tris += t; if (unit) { o.unitMeshes++; o.unitTris += t; }
  });
  return o;
}
// 鏡頭：藍方後面（跟玩家差不多的位置），遠近簡化照它算
camera.position.set(-SIDE - 4, 6, 0); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
const ph = { ai: 0, collide: 0, shots: 0, status: 0, wrecks: 0, bld: 0, fx: 0, pose: 0 };
let frames = 0, worst = 0;
const c0 = HEADLESS ? null : sceneCount();
const pw = {};
const tm = (k, f) => { const t = performance.now(); f(); const d = performance.now() - t; ph[k] += d; if (d > (pw[k]?.[0] ?? 0)) pw[k] = [d, frames]; };
for (let t = 0; t < T; t += DT) {
  G.now += DT;
  const f0 = performance.now();
  const p0 = PATH_STAT.ms, n0 = PATH_STAT.n;
  tm('ai', () => {
    for (const m of all) {
      if (!m.alive) continue;
      let bd = Infinity, near = null;
      for (const o of all) if (o.alive && o.team !== m.team) { const d = (o.x - m.x) ** 2 + (o.z - m.z) ** 2; if (d < bd) { bd = d; near = o; } }
      m.foe = near;
      if (near) stepMech(m, DT, near, null, false);
    }
  });
  const pm = PATH_STAT.ms - p0; if (pm > (pw.path?.[0] ?? 0)) pw.path = [pm, frames, PATH_STAT.n - n0]; ph.path = (ph.path ?? 0) + pm;
  tm('collide', collideMechs);
  tm('shots', () => updateShots(DT));
  tm('status', () => { for (const m of mechs.slice()) updateStatus(m, DT); });
  tm('wrecks', () => updateWrecks(DT, DT));
  tm('bld', () => updateBuildings(DT));
  tm('fx', () => updateParticles(DT));
  if (!HEADLESS) tm('pose', () => { for (const m of mechs) poseMech(m, DT); flushVoxBodies(); });   // 跟遊戲一樣：擺姿勢、畫之前重建網格（post.js）
  worst = Math.max(worst, performance.now() - f0);
  frames++;
  if (frames === 30 && !HEADLESS) { const c = sceneCount(); console.log(`第 30 幀（遠近簡化建好之後）：網格 ${c.meshes}・三角形 ${(c.tris / 1e3).toFixed(0)}k（單位 ${(c.unitTris / 1e3).toFixed(0)}k，每台 ${(c.unitTris / all.length / 1e3).toFixed(1)}k）`); }
  if (all.filter(m => m.alive && m.team === 'blue').length === 0 || all.filter(m => m.alive && m.team === 'red').length === 0) break;
}
const alive = all.filter(m => m.alive).length;
console.log('各部分最慢一幀：' + Object.entries(pw).map(([k, [d, f, n]]) => `${k} ${d.toFixed(1)}（第 ${f} 幀${n ? `，重算 ${n} 次` : ''}）`).join(' / '));
const tot = Object.values(ph).reduce((a, b) => a + b, 0);
console.log(`${N} vs ${N}${OPEN ? '（空曠）' : ''}${HEADLESS ? '（無頭）' : ''}：跑了 ${(frames * DT).toFixed(1)} 秒，剩 ${alive} 台`);
console.log(`每幀平均 ${(tot / frames).toFixed(2)} ms（最慢一幀 ${worst.toFixed(1)} ms）：` + Object.entries(ph).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${(v / frames).toFixed(2)}`).join(' / '));
if (c0) {
  const per = all.length;
  console.log(`開場場景：網格 ${c0.meshes}（單位 ${c0.unitMeshes}，平均每台 ${(c0.unitMeshes / per).toFixed(1)}）・三角形 ${(c0.tris / 1e3).toFixed(0)}k（單位 ${(c0.unitTris / 1e3).toFixed(0)}k，每台 ${(c0.unitTris / per / 1e3).toFixed(1)}k）`);
  const c1 = sceneCount();
  console.log(`結束場景：網格 ${c1.meshes}・三角形 ${(c1.tris / 1e3).toFixed(0)}k`);
}
for (const m of mechs.slice()) removeMech(m);
