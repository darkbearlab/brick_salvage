// ---------- 手臂瞄準的測試：src/armaim.js（玩家右手自己追目標）----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/armtest.mjs [--headless]；全部通過 = 結束碼 0
//   不加 --headless 會連模型和動畫一起測（畫面上的槍口跟判定用的槍口對不對得上）
const { G, HEADLESS, angleDiff } = await import('../../src/core.js');
const { loadMap, rayBlock } = await import('../../src/arena.js');
const { resetBuildings, setLayout } = await import('../../src/buildings.js');
const { activeSlot, damagePart, driveMech, facing, makeMech, mechs, muzzleOf, poseMech, removeMech, toggleReady } = await import('../../src/mech.js');
const { aimLine, clearShots, makeGuns, shots, updateArms, updateGuns } = await import('../../src/weapons.js');
const { ARMS, WEAPONS } = await import('../../src/parts.js');
const { aimHeight, hitR, rayParts } = await import('../../src/hitbox.js');
const { armFacing, armLimits, armPivot, armTurn } = await import('../../src/armaim.js');
const { autoCfg, clearAuto, updateAuto } = await import('../../src/autolock.js');

const W = 80, H = 80, DT = 1 / 60, DEG = 180 / Math.PI;
// 第 43 欄（x = 3～4）、z = 20～40 那一段是牆：測槍口會不會伸過去
loadMap({ id: 'range', W, H, grid: Array.from({ length: H }, (_, r) => Array.from({ length: W }, (_, c) => r === 0 || c === 0 || r === H - 1 || c === W - 1 || c === 43 && r > 60 ? '#' : '.')) });
setLayout([]); resetBuildings();
autoCfg.on = true; autoCfg.lead = 0.6;
let fail = 0;
const check = (name, ok, extra = '') => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `　${extra}` : ''}`); };
const near = (a, b, e) => Math.abs(a - b) <= e, dg = v => `${(v * DEG).toFixed(1)}°`;
const LIM = k => armLimits({ loadout: { limbR: k } }, 'armR'), STD = LIM('std');
const C = { accent: 0, glow: 0 }, BASE = { head: 'radar', core: 'std', legs: 'biped', armL: 'mg', armR: 'mg', backL: null, backR: null, armor: { head: 'composite', torso: 'composite', arms: 'composite', legs: 'composite' }, chips: [], device: null };

// 射手在原點朝 +z（yaw 0，左邊 = +x）；靶在 deg 度（正 = 右邊）、dist 格外
function setup(lo = {}, deg = 0, dist = 12) {
  for (const m of mechs.slice()) removeMech(m);
  clearShots(); clearAuto(); G.now = 0;
  const p = makeMech({ team: 'player', colors: C, loadout: { ...BASE, ...lo }, x: 0, z: 0, yaw: 0 });
  p.isPlayer = true; p.armTrack = true; p.guns = makeGuns(p.loadout);
  const e = makeMech({ team: 'enemy', colors: C, loadout: BASE, x: 0, z: 0, yaw: Math.PI, hpMul: 1e6 });
  e.guns = makeGuns(BASE);
  put(e, deg, dist);
  return { p, e };
}
const put = (e, deg, dist) => { e.x = -Math.sin(deg / DEG) * dist; e.z = Math.cos(deg / DEG) * dist; };
function step({ p, e }, n = 1, o = {}) {
  const yaw0 = p.torsoYaw;
  for (let i = 0; i < n; i++) {
    G.now += DT;
    if (o.free) clearAuto(p); else updateAuto(p, [e], () => 1, DT);
    driveMech(p, DT, 0, 0, o.look ?? yaw0);
    p.x = p.z = p.vx = p.vz = 0; p.energy = 100;
    updateArms(p, DT, o.aim ?? { x: 0, z: 10 });
    updateGuns(p, { L: false, R: false, ...o.fire }, DT, [], o.aim ?? { x: 0, z: 10 });
    if (!HEADLESS) poseMech(p, DT);
    o.each?.(i);
  }
  return p.armAim?.armR;
}
// 從槍口沿瞄準線飛到離目標最近的地方，偏多少（水平、垂直）
function miss(p, e, slot = 'armR') {
  const mz = muzzleOf(p, slot), L = aimLine(p, mz, null, p.guns[slot].def.hit, slot), t = (e.x - mz.x) * L.dx + (e.z - mz.z) * L.dz;
  return { side: Math.hypot(e.x - mz.x - L.dx * t, e.z - mz.z - L.dz * t), up: mz.y + L.sl * t - aimHeight(e, p.guns[slot].def.hit) };
}

{ // 追目標：軀幹不動，槍口射出去的線通過目標
  for (const [deg, dist] of [[0, 12], [40, 12], [70, 20], [-25, 12], [20, 5], [-15, 3]]) {
    const T = setup({}, deg, dist), a = step(T, 90), q = miss(T.p, T.e);
    check(`靶在${deg >= 0 ? '右' : '左'} ${Math.abs(deg)}°、${dist} 格：軀幹不動，瞄準線通過靶`, T.p.torsoYaw === 0 && a.track && !a.over && q.side < 0.03 && Math.abs(q.up) < 0.03, `手臂 ${dg(-a.yaw)}、上下 ${dg(a.pitch)}、左右差 ${q.side.toFixed(3)} 格、上下差 ${q.up.toFixed(3)}`);
  }
}
{ // 活動範圍
  for (const [deg, lim] of [[90, STD.out], [-50, -STD.in]]) {
    const T = setup({}, deg, 12);
    let max = 0;
    const a = step(T, 120, { each: () => { max = Math.max(max, Math.abs(T.p.armAim.armR.yaw)); } });
    check(`靶在${deg > 0 ? '右' : '左'} ${Math.abs(deg)}°：停在極限`, near(-a.yaw, lim, 1e-6) && max <= Math.abs(lim) + 1e-9 && a.over && a.track && T.p.torsoYaw === 0, `${dg(-a.yaw)}`);
    const f0 = armFacing(T.p, 'armR');
    clearShots(); T.p.guns.armR.cd = 0; step(T, 1, { fire: { R: true } });
    const s = shots.find(q => q.kind === 'bullet'), off = s && Math.abs(angleDiff(Math.atan2(f0.x, f0.z), Math.atan2(s.dx, s.dz)));
    check('　子彈照手臂的方向飛，沒有往靶轉彎', !!s && off <= T.p.guns.armR.def.spread * T.p.spec.spreadMul + 1e-6, s && `差 ${dg(off)}（散布 ±${dg(T.p.guns.armR.def.spread)}）、離靶的方向 ${dg(Math.abs(angleDiff(Math.atan2(s.dx, s.dz), Math.atan2(T.e.x, T.e.z))))}`);
  }
  const T = setup({}, 130, 12), a = step(T, 120);
  check('靶在背後（右 130°）：放棄，轉回正前方', a.lost && !a.track && Math.abs(a.yaw) < 1e-6);
  put(T.e, 110, 12); step(T, 60);
  check('　回到 110°：還不追（要再近一點）', T.p.armAim.armR.lost);
  put(T.e, 100, 12); step(T, 120);
  check('　回到 100°：重新追', !T.p.armAim.armR.lost && near(-T.p.armAim.armR.yaw, STD.out, 1e-6));
}
{ // 轉速照手臂種類；追上之前子彈就往手臂的方向飛
  const ts = {};
  for (const limbR of ['light', 'std', 'heavy']) {
    const T = setup({ limbR }, 0, 12);
    step(T, 60); put(T.e, 60, 12);
    let last = T.p.armAim.armR.yaw, max = 0, done = 0;
    step(T, 120, { each: i => { const y = T.p.armAim.armR.yaw; max = Math.max(max, Math.abs(y - last) / DT); last = y; if (!done && miss(T.p, T.e).side < 0.1) done = (i + 1) * DT; } });
    ts[limbR] = done;
    check(`${limbR} 手臂：轉速不超過設定`, max <= ARMS[limbR].aim.turn + 1e-6 && max > ARMS[limbR].aim.turn * 0.95, `最快 ${max.toFixed(2)}（設定 ${ARMS[limbR].aim.turn}）弧度 / 秒，0 → 60° 花 ${done.toFixed(2)} 秒`);
  }
  check('輕的比重的快', ts.light < ts.std && ts.std < ts.heavy);
  const T = setup({ limbR: 'heavy' }, 0, 12);
  step(T, 60); put(T.e, 60, 12); clearShots(); T.p.guns.armR.cd = 0; step(T, 3, { fire: { R: true } });
  const s = shots[0], f = armFacing(T.p, 'armR'), want = Math.atan2(T.e.x, T.e.z);
  check('　還沒追上時開火：往手臂現在指的方向飛', !!s && Math.abs(angleDiff(Math.atan2(s.dx, s.dz), want)) > 0.7 && Math.abs(angleDiff(Math.atan2(f.x, f.z), Math.atan2(s.dx, s.dz))) < 0.2, `離靶 ${dg(Math.abs(angleDiff(Math.atan2(s.dx, s.dz), want)))}`);
}
{ // 範圍照手臂種類，換手臂就跟著換；左手的資料不影響右手
  for (const limbR of ['light', 'std', 'heavy']) for (const deg of [95, -50]) {
    const T = setup({ limbR, limbL: limbR === 'light' ? 'heavy' : 'light' }, deg, 12), a = step(T, 150), want = deg > 0 ? ARMS[limbR].aim.out : -ARMS[limbR].aim.in;
    check(`${limbR} 手臂：往${deg > 0 ? '右' : '左'}停在自己的極限`, a.over && near(-a.yaw * DEG, want, 1e-4), `${dg(-a.yaw)}（設定 ${want}°）`);
  }
  const old = ARMS.std.aim;
  ARMS.std.aim = { ...old, out: 50, turn: 2 };
  const T = setup({}, 70, 12), a = step(T, 150);
  check('改一種手臂的資料：只有那種手臂變', near(-a.yaw * DEG, 50, 1e-4) && armLimits({ loadout: { limbR: 'heavy' } }, 'armR').out * DEG > 60);
  ARMS.std.aim = old;
}
{ // 軀幹照玩家的方向轉，手臂反過來補
  const T = setup({}, 0, 12);
  step(T, 60); step(T, 90, { look: 0.6 });   // 往左看 34°：靶在右邊
  const q = miss(T.p, T.e);
  check('玩家往左看：軀幹轉過去，手臂還在瞄靶', near(T.p.torsoYaw, 0.6, 1e-3) && q.side < 0.03, `軀幹 ${dg(T.p.torsoYaw)}、手臂 ${dg(T.p.armAim.armR.yaw)}`);
}
{ // 預判
  const T = setup({ armR: 'beam' }, 0, 15);
  T.e.vx = 5; step(T, 90);
  const L = aimLine(T.p, muzzleOf(T.p, 'armR'), null, null, 'armR'), mz = muzzleOf(T.p, 'armR'), x = mz.x + L.dx / L.dz * (T.e.z - mz.z), want = 5 * 15 / WEAPONS.beam.speed * 0.6;
  check('手臂瞄的是提前 60% 的位置', near(x, want, 0.1), `提前 ${x.toFixed(2)} 格（應該 ${want.toFixed(2)}）`);
}
{ // 沒有目標、按住 C、背部武器、壞掉、近戰、盾牌
  const back = a => Math.abs(a.yaw) < 1e-6 && Math.abs(a.pitch) < 1e-6 && !a.track;
  let T = setup({}, 60, 12); step(T, 60); let a = step(T, 60, { free: true });
  const mz = muzzleOf(T.p, 'armR'), L = aimLine(T.p, mz, null, null, 'armR');
  check('按住 C：回到正前方（收攏到你指的點）', !a.track && Math.abs(mz.x + L.dx / L.dz * (10 - mz.z)) < 0.02, `手臂 ${dg(-a.yaw)}`);
  T = setup({ backR: 'rocket' }, 60, 12); step(T, 60); toggleReady(T.p, 'R'); a = step(T, 60);
  check('這一邊在用背部武器：手臂轉回正前方', activeSlot(T.p, 'R') === 'backR' && back(a));
  clearShots(); step(T, 30, { fire: { R: true } });
  check('　背部火箭照軀幹正前方飛', shots.length > 0 && shots.every(s => Math.abs(Math.atan2(s.vx, s.vz)) <= WEAPONS.rocket.spread + 1e-6), `${shots.length} 發`);
  T = setup({}, 60, 12); step(T, 60); damagePart(T.p, 'wpnR', 1e5); check('武器壞了：轉回正前方', back(step(T, 60)));
  T = setup({}, 60, 12); step(T, 60); damagePart(T.p, 'armR', 1e5); check('手臂壞了：不追', back(step(T, 60)));
  T = setup({}, 60, 12); step(T, 60); T.p.guns.armR.ammo = 0; check('沒子彈：轉回正前方', back(step(T, 60)));
  for (const armR of ['saber', 'pile', 'lance', 'shield']) { T = setup({ armR }, 60, 12); check(`${WEAPONS[armR].name}：不追`, back(step(T, 60))); }
  T = setup({}, 40, 12); step(T, 60); clearShots(); T.p.guns.armL.cd = 0; step(T, 1, { fire: { L: true } });
  check('左手：照軀幹正前方打，不往靶修正', shots.length > 0 && shots.every(s => Math.abs(Math.atan2(s.dx, s.dz)) < 0.15), dg(Math.atan2(shots[0].dx, shots[0].dz)));
  T = setup({}, 40, 12); step(T, 60); T.p.armTrack = false; step(T, 1);
  check('自動鎖定關掉：沒有手臂瞄準這一套', T.p.armAim === null && near(armFacing(T.p, 'armR').x, facing(T.p).x, 1e-9));
}
{ // 拋射：往手臂的方向、跟目標一樣遠
  const T = setup({ armR: 'glauncher' }, 40, 9);
  step(T, 90); clearShots(); T.p.guns.armR.cd = 0; step(T, 1, { fire: { R: true } });
  const s = shots.find(q => q.kind === 'napalm');
  const lx = s && s.x + s.vx * s.T, lz = s && s.z + s.vz * s.T;
  check('榴彈落在靶上', !!s && Math.hypot(lx - T.e.x, lz - T.e.z) < 0.3, s && `差 ${Math.hypot(lx - T.e.x, lz - T.e.z).toFixed(2)} 格`);
}
{ // 判定跟著手臂
  const T = setup({ armR: 'sniper' }, 70, 12), m = T.p;
  step(T, 90);
  const a = m.armAim.armR, b = m.model.muzzles.armR, pv = armPivot(m, 'armR');
  // 槍管中間那一點（槍口往後 0.25 格）：從正上方往下打
  const at = yaw => { const [x, , z] = yaw ? armTurn(a, pv, [b[0], b[1], b[2] - 0.25]) : [b[0], b[1], b[2] - 0.25]; return rayParts(m, x, 5, z, 0, -1, 0, 0, 6)?.part ?? null; };
  check('手臂轉開：轉過去的槍打得到，原本的位置打不到', at(true) === 'wpnR' && at(false) !== 'wpnR', `現在 ${at(true)}、原本 ${at(false)}`);
  const tip = armTurn(a, pv, b);
  check('　粗篩的半徑包得住槍口', hitR(m) >= Math.hypot(tip[0], tip[2]), `${hitR(m).toFixed(2)} ≥ ${Math.hypot(tip[0], tip[2]).toFixed(2)}`);
}
{ // 貼著牆：槍口不會伸到牆後面
  const T = setup({ armR: 'sniper' }, 60, 12), p = T.p;
  let worst = 0, bad = 0;
  for (const d of [1, 1.2, 1.5]) for (const yaw of [0, 0.5, 1, Math.PI / 2, 2, 2.5, 3]) {
    p.x = 3 - d; p.z = 30; p.torsoYaw = yaw;
    for (const y of [-LIM('light').out, -0.6, 0, LIM('light').in]) {
      p.armAim = { armR: { yaw: y, pitch: 0 } };
      const mz = muzzleOf(p, 'armR'), l = Math.hypot(mz.x - p.x, mz.z - p.z);
      worst = Math.max(worst, mz.x);
      if (l > 0.1 && rayBlock(p.x, p.z, (mz.x - p.x) / l, (mz.z - p.z) / l, l - 0.01) < l - 0.02) bad++;
    }
  }
  check('貼著牆：槍口留在牆的這一邊', bad === 0 && worst <= 3.01, `最遠 x = ${worst.toFixed(2)}（牆從 3 開始）`);
}
if (!HEADLESS) { // 畫面上的槍跟判定用的槍口對得上（不含走路、後座力那些動作）
  const { Vector3 } = await import('three');
  for (const limbR of ['light', 'heavy']) for (const deg of [0, 60, -25]) {
    const T = setup({ limbR, armR: 'autocannon' }, deg, 8);
    step(T, 240);
    T.p.model.root.updateMatrixWorld(true);
    const g = T.p.parts.wpnR.g, o = T.p.model.muzzles.armR, pv = armPivot(T.p, 'armR'), L = T.p.parts.armR.g;
    const v = new Vector3(0, 0, 1).transformDirection(g.matrixWorld), f = armFacing(T.p, 'armR');
    const off = Math.abs(angleDiff(Math.atan2(f.x, f.z), Math.atan2(v.x, v.z)));
    const sh = T.p.model.anim.arms.armR.geo, S = sh.base.clone().add(sh.S);
    check(`畫面：${limbR}、靶 ${deg}°，武器指的方向 = 手臂瞄準的方向`, off < 0.05 && Math.hypot(S.x - pv[0], S.y - pv[1], S.z - pv[2]) < 0.02 && !!o && !!L, `差 ${dg(off)}、肩膀差 ${Math.hypot(S.x - pv[0], S.y - pv[1], S.z - pv[2]).toFixed(3)} 格`);
  }
  const T = setup({ armR: 'autocannon' }, 60, 8);
  step(T, 120); T.p.armTrack = false; step(T, 60);
  const g = T.p.parts.armR.g, base = T.p.model.anim.arms.armR.geo.base;
  check('關掉之後手臂回到原位', g.position.distanceTo(base) < 1e-6 && Math.abs(g.rotation.y) < 1e-3);
}
console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
process.exit(fail ? 1 : 0);
