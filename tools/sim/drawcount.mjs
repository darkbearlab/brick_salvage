// 地圖的繪圖量（2026-12-07，畫面打磨）：不開瀏覽器，照遊戲的路蓋好每種地圖骨架（地板、建築、外圍、路邊的東西），數場景裡的
//   網格數（≈ 繪圖呼叫，不算視錐剔除 = 上限）、三角形數（實例 × 幾何）、投影的（陰影那一趟再畫一次的）
// 用法：node --import ./tools/sim/register.mjs tools/sim/drawcount.mjs [--layouts forest,strip] [--seed 1]
//   不能加 --headless（無頭模式不建任何網格）
//   瀏覽器裡的實際數字：設定 → 效能面板（左上角：FPS、CPU / GPU 毫秒、每幀繪圖次數、三角形）
if (globalThis.__HEADLESS__) { console.log('drawcount 要建網格：不要加 --headless'); process.exit(1); }
const arg = k => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : undefined; };
const { scene } = await import('../../src/core.js');
const { loadMap } = await import('../../src/arena.js');
const { setLayout, resetBuildings, isBuilding } = await import('../../src/buildings.js');
const { scatterClutter } = await import('../../src/clutter.js');
const { cityGameMap } = await import('../../src/cityart.js');
const { LAYOUTS, layoutOf } = await import('../../src/citygen.js');

const want = arg('layouts')?.split(',') ?? LAYOUTS;
const seed0 = Number(arg('seed') ?? 1);
const tris = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
function count() {
  const o = { meshes: 0, tris: 0, shadowMeshes: 0, shadowTris: 0, instances: 0 };
  scene.traverse(m => {
    if (!m.isMesh || !m.visible) return;
    let p = m.parent; while (p) { if (!p.visible) return; p = p.parent; }
    const n = m.isInstancedMesh ? m.count : 1;
    if (n <= 0) return;
    const t = tris(m.geometry) * n;
    o.meshes++; o.tris += t; o.instances += n;
    if (m.castShadow) { o.shadowMeshes++; o.shadowTris += t; }
  });
  return o;
}
const rows = [];
for (const L of want) {
  let seed = seed0; while (layoutOf(seed) !== L) seed++;
  const M = cityGameMap(seed);
  loadMap(M); setLayout(M.buildings, M.rocks, true); resetBuildings();
  scatterClutter(isBuilding, M.clutter);
  const c = count();
  rows.push({ layout: L, seed, clutter: M.clutter.length, ...c });
}
const k = v => v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'k' : String(v);
console.log('layout     seed  clutter  meshes  tris     shadowMeshes  shadowTris  instances');
for (const r of rows) console.log(`${r.layout.padEnd(10)} ${String(r.seed).padStart(4)}  ${String(r.clutter).padStart(7)}  ${String(r.meshes).padStart(6)}  ${k(r.tris).padStart(7)}  ${String(r.shadowMeshes).padStart(12)}  ${k(r.shadowTris).padStart(10)}  ${k(r.instances).padStart(9)}`);
console.log('（整張地圖的上限：沒算視錐剔除；建築每 16×16 格一塊，鏡頭外的整塊不畫。粒子、機體、後製另計）');
