// ---------- 靶場（無頭）：自動鎖定打移動的靶，不同預判比例各打中幾成 ----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/leadrange.mjs --headless [--old] [--w 手上的武器,…] [--dist 6,15,25] [--secs 40] [--arm std|light|heavy] [--side 0]
//   射手和軀幹都不動（一直朝靶的活動範圍中間），只有右手追鎖定的目標（src/armaim.js）；--side 度數 = 靶在軀幹右邊幾度（負 = 左邊），可以看活動範圍邊緣的命中率
//   背部武器不會自己瞄，不能測。靶跟射手保持固定距離橫向移動（最多偏 LAT 格、也不超過左右 SWING 度，靶有慣性，6 格、快 7 的時候會衝出左邊的極限，那幾個數字比較低是因為轉不到；--side 20 就整段都在範圍裡），每 0.6～1.8 秒隨機停下或換方向（速度照 ACC 加減速）
//   預設用遠征的新數值（heavy.js），--old = 舊數值
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const { G } = await import('../../src/core.js');
const { loadMap } = await import('../../src/arena.js');
const { resetBuildings, setLayout } = await import('../../src/buildings.js');
const { driveMech, makeMech, mechs, removeMech } = await import('../../src/mech.js');
const { clearShots, makeGuns, shots, updateArms, updateGuns, updateShots } = await import('../../src/weapons.js');
const { CQ_ACES, WEAPONS } = await import('../../src/parts.js');
const { clearStatus } = await import('../../src/status.js');
const { autoCfg, clearAuto, updateAuto } = await import('../../src/autolock.js');
const { CL, logStart, logStop } = await import('../../src/combatlog.js');
if (!args.old) (await import('../../src/heavy.js')).applyHeavy();

const W = 80, H = 80, LAT = 8, SWING = 24 * Math.PI / 180, ACC = 14, DT = 1 / 60;
loadMap({ id: 'range', W, H, grid: Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => r === 0 || c === 0 || r === H - 1 || c === W - 1 ? '#' : '.')) });
setLayout([]); resetBuildings();
let seed = 1;
Math.random = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// 靶的動作用自己的亂數：每種預判比例遇到一模一樣的走位
const mover = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

const T = CQ_ACES.find(p => p.name === '爆破工兵'), SECS = +(args.secs ?? 40);
const ARM = args.arm ?? 'std', SIDE = +(args.side ?? 0) * Math.PI / 180;
const LIST = args.w ? args.w.split(',') : ['mg', 'autocannon', 'shotgun', 'sniper', 'beam', 'fuel'], DIST = String(args.dist ?? '6,15,25').split(',').map(Number);

function run(id, dist, speed, lead) {
  seed = 99; autoCfg.lead = lead;
  for (const m of mechs.slice()) removeMech(m);
  clearShots(); clearAuto(); G.now = 0;
  const d = WEAPONS[id], slot = 'armR', rnd = mover(7), lat = Math.min(LAT, dist * Math.tan(SWING));
  if (d?.mount !== 'arm') throw new Error(`${id} 不是手上的武器（背部武器不會自己瞄）`);
  const base = { head: 'radar', core: 'std', legs: 'biped', limbR: ARM, armL: null, armR: null, backL: null, backR: null, armor: { head: 'composite', torso: 'composite', arms: 'composite', legs: 'composite' }, chips: [], device: null };
  const s = makeMech({ team: 'a', colors: { accent: 0, glow: 0 }, loadout: { ...base, [slot]: id }, x: 0, z: -30, yaw: SIDE });
  const t = makeMech({ team: 'b', colors: { accent: 0, glow: 0 }, loadout: T, x: 0, z: -30 + dist, yaw: Math.PI, hpMul: 1e6 });
  s.isPlayer = s.armTrack = true; t.shield = null; s.guns = makeGuns(s.loadout); t.guns = makeGuns(T);
  let x = 0, v = 0, want = speed, next = 1;
  logStart();
  for (let f = 0, fire = true; f < 60 * (SECS + 4) && (fire || shots.length); f++) {
    fire = f < 60 * SECS; G.now += DT;
    if (G.now > next) { next = G.now + 0.6 + rnd() * 1.2; const r = rnd(); want = r < 0.15 ? 0 : r < 0.575 ? speed : -speed; }
    if (x > lat) want = -speed; else if (x < -lat) want = speed;
    v += Math.max(-ACC * DT, Math.min(ACC * DT, want - v)); x += v * DT;
    t.x = x; t.z = -30 + dist; t.vx = v; t.vz = 0; t.staggerT = 0; clearStatus(t);
    s.x = 0; s.z = -30; s.vx = s.vz = 0; s.energy = 100; s.staggerT = 0;
    for (const g of Object.values(s.guns)) if (g.ammo !== Infinity) g.ammo = 999;
    const A = updateAuto(s, [t], () => 1, DT);
    driveMech(s, DT, 0, 0, SIDE);
    updateArms(s, DT, { x: t.x, z: t.z });
    updateGuns(s, { L: false, R: fire && !!A }, DT, [], { x: t.x, z: t.z });
    updateShots(DT);
    t.vx = v;
  }
  let fired = 0, hits = 0;
  for (const e of logStop()) if (e.type === 'fire') fired += e.n * (d.pellets ?? 1); else if (e.type === 'hit' && e.tgt === t.id && e.src === s.id) hits++;
  return fired ? Math.round(100 * hits / fired) : null;
}

const LEADS = [0, 0.3, 0.6, 1];
console.log(`命中率（%）　預判 ${LEADS.map(l => `${l * 100}%`).join(' / ')}${args.old ? '　舊數值' : '　遠征新數值'}　${ARM} 手臂、靶在軀幹${SIDE < 0 ? '左' : '右'}邊 ${Math.abs(+(args.side ?? 0))}°`);
for (const id of LIST) {
  console.log(`\n${WEAPONS[id].name}（${id}，彈速 ${WEAPONS[id].speed ?? '-'}）`);
  for (const dist of DIST) console.log(`  ${String(dist).padStart(3)} 格　` + [['慢 4.6', 4.6], ['快 7', 7]].map(([n, sp]) => `${n}：${LEADS.map(l => String(run(id, dist, sp, l) ?? '-').padStart(3)).join(' /')}`).join('　　'));
}
process.exit(0);
