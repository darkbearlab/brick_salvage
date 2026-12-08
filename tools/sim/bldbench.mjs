// 建築的成本（2026-12-08，引擎最佳化）：每種地圖骨架蓋一次建築，量 蓋的時間、JS 記憶體增加、建築網格的三角形 / 實例數
// 用法：node --expose-gc --import ./tools/sim/register.mjs tools/sim/bldbench.mjs [--layouts core,grid] [--seed 1] [--hit 20]
//   --hit N：再隨機打 N 棟（每棟一發飛彈），量打的時間（第一次打到要把方塊建出來）
//   不能加 --headless
if (globalThis.__HEADLESS__) { console.log('bldbench 要建網格：不要加 --headless'); process.exit(1); }
const arg = k => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : undefined; };
const { scene } = await import('../../src/core.js');
const { loadMap, toWorldX, toWorldZ } = await import('../../src/arena.js');
const B = await import('../../src/buildings.js');
const { cityGameMap } = await import('../../src/cityart.js');
const { LAYOUTS, layoutOf } = await import('../../src/citygen.js');
const want = arg('layouts')?.split(',') ?? LAYOUTS;
const seed0 = Number(arg('seed') ?? 1), hits = Number(arg('hit') ?? 20);
const gc = () => globalThis.gc?.();
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed / 1e6; };
const tris = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
function count() {
  const o = { meshes: 0, tris: 0, inst: 0 };
  scene.traverse(m => {
    if (!m.isMesh || !m.userData.bld) return;
    const n = m.isInstancedMesh ? m.count : 1;
    o.meshes++; o.tris += tris(m.geometry) * n; if (m.isInstancedMesh) o.inst += n;
  });
  return o;
}
let rnd = 12345; const R = () => (rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const k = v => v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'k' : String(Math.round(v));
console.log('layout     seed  bldgs  build ms  heap MB  meshes  tris     inst     hit ms(avg/max)  heap after hits');
for (const L of want) {
  let seed = seed0; while (layoutOf(seed) !== L) seed++;
  const M = cityGameMap(seed);
  loadMap(M); B.setLayout(M.buildings, M.rocks, true);
  B.resetBuildings();   // 暖機（JIT）
  B.setLayout([], [], true); B.resetBuildings();
  const h0 = heap();
  B.setLayout(M.buildings, M.rocks, true);
  const t0 = performance.now();
  B.resetBuildings();
  const ms = performance.now() - t0, h1 = heap();
  const c = count();
  const list = M.buildings.filter(b => b[4] > 0);
  let hs = 0, hm = 0;
  for (let i = 0; i < hits && list.length; i++) {
    const b = list[Math.floor(R() * list.length)];
    const x = toWorldX(b[0]) - 0.55, z = toWorldZ(b[1] + Math.floor(b[3] / 2));
    const t = performance.now();
    B.blastBuildings(x, 0.8, z, 160, 1.2);
    for (let j = 0; j < 3; j++) B.updateBuildings(0.2);
    const d = performance.now() - t; hs += d; hm = Math.max(hm, d);
  }
  const h2 = heap();
  console.log(`${L.padEnd(10)} ${String(seed).padStart(4)}  ${String(list.length).padStart(5)}  ${(ms).toFixed(0).padStart(8)}  ${(h1 - h0).toFixed(0).padStart(7)}  ${String(c.meshes).padStart(6)}  ${k(c.tris).padStart(7)}  ${k(c.inst).padStart(7)}  ${(hs / Math.max(1, hits)).toFixed(1).padStart(6)} / ${hm.toFixed(0).padStart(4)}  ${(h2 - h0).toFixed(0).padStart(6)}`);
}
