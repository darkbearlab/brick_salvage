// ---------- 移動手感的量測（無頭）：起步、急停、反向、轉向、推進 ----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/moverange.mjs --headless
//   每台都在空曠的混凝土地上走，跟早期的算法比（當時的算法和 acc，從 git 抄來的）：
//     11/06 初版  = 3431f39：起步、剎車、轉向都是同一個加速度（3431f39 還沒有腳的種類，這裡用 bf429f1 的腳）
//     11/06 重感  = d14a4c6：同一天改成剎車最多 ×2.2，起步照舊（一直用到 11/25 的起步加速期 5a5a1e5 之前）
//   早期的兩版都不看總重（11/25 才加），只有超過腳的負重才變慢
const { G } = await import('../../src/core.js');
const { loadMap } = await import('../../src/arena.js');
const { resetBuildings, setLayout } = await import('../../src/buildings.js');
const { GRIP, driveMech, makeMech, mechs, removeMech, tryBoost } = await import('../../src/mech.js');
const { makeGuns } = await import('../../src/weapons.js');

const W = 140, DT = 1 / 60, C = { accent: 0, glow: 0 };
loadMap({ id: 'move', W, H: W, grid: Array.from({ length: W }, (_, r) => Array.from({ length: W }, (_, c) => r === 0 || c === 0 || r === W - 1 || c === W - 1 ? '#' : '.')) });
setLayout([]); resetBuildings();
const BASE = { head: 'std', core: 'std', limbL: 'std', limbR: 'std', legs: 'biped', armL: 'mg', armR: 'autocannon', backL: 'missile', backR: null, armor: { head: 'composite', torso: 'composite', arms: 'composite', legs: 'composite' }, chips: [], device: null };
const LIST = [
  ['拼裝連戰開場機', {}],
  ['輕裝逆關節', { core: 'light', limbL: 'light', limbR: 'light', legs: 'reverse', armL: null, armR: 'mg', backL: null }],
  ['重裝雙足', { core: 'heavy', limbL: 'heavy', limbR: 'heavy', armL: 'shield', armR: 'autocannon', backL: 'cannon' }],
  ['履帶', { legs: 'tread' }],
  ['懸浮', { legs: 'hover' }],
  ['開場機、腳壞了', {}, m => { m.parts.legs.hp = 0; m.parts.legs.broken = true; }],
];

// 早期的算法：只有直線 / 平面的速度更新（不含車身轉向，所以履帶不比）
const OLD = { biped: 11, reverse: 13, hover: 7 };   // 早期的腳的 acc（vmax 沒變過）
function early(heavy, S, lk) {
  const L = S.legs, vmax = L.vmax * S.moveK * lk, accS = OLD[L.type] * S.moveK, grip = (L.slide ?? 1) * (L.grip ?? 1) * GRIP, hover = L.type === 'hover';
  return (v, x, z) => {
    const dx = x * vmax - v.x, dz = z * vmax - v.z, dl = Math.hypot(dx, dz), sp = Math.hypot(v.x, v.z);
    let a = accS * lk;
    if (heavy) {
      const b = sp > 0.3 && dl > 1e-4 ? Math.max(0, -(dx * v.x + dz * v.z) / (dl * sp)) : 0;
      a *= 1 + (hover ? 0.3 : 1.2) * b;
    }
    const cap = Math.min(a, grip) * DT, k = dl > cap ? cap / dl : 1, drag = Math.exp(-0.1 * DT);
    v.x = (v.x + dx * k) * drag; v.z = (v.z + dz * k) * drag;
  };
}
// go(x, z)：走一幀，回傳現在的速度；先往 +z 跑到極速再測急停 / 反向 / 轉向
function measure(make) {
  const run = (pre, x, z, secs) => {
    const { go, pos } = make(), out = [];
    for (let i = 0; i < pre * 60; i++) go(0, 1);
    const u = go(0, pre ? 1 : 0), v0 = Math.hypot(u.x, u.z), p0 = { ...pos() };
    for (let i = 0; i < secs * 60; i++) { const v = go(x, z), p = pos(); out.push({ t: (i + 1) * DT, x: v.x, z: v.z, d: Math.hypot(p.x - p0.x, p.z - p0.z) }); }
    return { v0, out };
  };
  const first = (o, f) => o.find(f)?.t ?? null, f2 = v => v == null ? '  - ' : v.toFixed(2), start = run(0, 0, 1, 3), top = start.out.at(-1).z;
  const at = t => start.out[Math.round(t * 60) - 1], stop = run(3, 0, 0, 3), rev = run(3, 0, -1, 3), turn = run(3, 1, 0, 3);
  const s = stop.out.find(q => Math.hypot(q.x, q.z) < 0.1 * stop.v0);
  return `0.1 / 0.2 秒 ${f2(at(0.1).z)} / ${f2(at(0.2).z)}　到九成 ${f2(first(start.out, q => q.z > 0.9 * top))} 秒（極速 ${top.toFixed(1)}）　前半秒走 ${f2(at(0.5).d)} 格　` +
    `急停 ${f2(s?.t)} 秒、滑 ${f2(s?.d)} 格　反向到九成 ${f2(first(rev.out, q => -q.z > 0.9 * top))} 秒　轉 90° 到九成 ${f2(first(turn.out, q => q.x > 0.9 * top && Math.abs(q.z) < 0.1 * top))} 秒`;
}
for (const [name, lo, prep] of LIST) {
  const mk = () => {
    for (const m of mechs.slice()) removeMech(m);
    G.now = 0;
    const m = makeMech({ team: 'a', colors: C, loadout: { ...BASE, ...lo }, x: 0, z: -30, yaw: 0 });
    m.guns = makeGuns(m.loadout); prep?.(m);
    return m;
  };
  const S = mk().spec, lk = prep ? 0.35 : 1;
  console.log(`\n${name}（總重 ${S.total}、負重比 ${S.loadK.toFixed(2)}、極速 ${S.vmax.toFixed(1)}、加速 ${S.acc.toFixed(1)}${S.brake ? `、剎車 ${S.brake.toFixed(1)}` : ''}）`);
  console.log('  現在　　　　' + measure(() => { const m = mk(); return { go: (x, z) => { driveMech(m, DT, x, z, m.torsoYaw); return { x: m.vx, z: m.vz }; }, pos: () => m }; }));
  if (S.legs.type !== 'tread') for (const [n, heavy] of [['11/06 重感', true], ['11/06 初版', false]]) {
    console.log(`  ${n}　` + measure(() => { const v = { x: 0, z: 0 }, p = { x: 0, z: 0 }, f = early(heavy, S, lk); return { go: (x, z) => { f(v, x, z); p.x += v.x * DT; p.z += v.z * DT; return v; }, pos: () => p }; }));
  }
  const m = mk();
  let top = 0;
  tryBoost(m, 0, 1);
  const z0 = m.z;
  for (let i = 0; i < 60; i++) { driveMech(m, DT, 0, 1, 0); top = Math.max(top, m.vz); }
  console.log(`  電腦推一下（之後按著前進，共 1 秒；按住滑行看 glidetest.mjs）：最快 ${top.toFixed(1)}、走 ${(m.z - z0).toFixed(1)} 格`);
}
process.exit(0);
