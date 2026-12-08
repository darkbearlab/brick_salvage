// ---------- 拼裝連戰模擬（無頭）：電腦開玩家機體，用簡單的策略打完整輪 ----------
// 用真的規則（src/theseus.js）和真的戰鬥；看每一場的勝率、出擊時的狀態、廢料、換了幾個零件、原裝剩幾個
// 只是參考：電腦不會為了想要的零件改變打法，也沒有自動鎖定
// 用法：node --import ./tools/sim/register.mjs tools/sim/theseus.mjs --headless [--runs 40] [--seed 1] [--keep 0.15] [--revive 2] [--junk 0.04] [--grunt 8] [--mapver 2] [--test] [--vm only：玩家雙垂直飛彈，印每發落點]
//   --test：只跑規則測試（換裝、庫存、廢料、修理、備用零件…），不打
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const RUNS = +(args.runs ?? 40), SEED = +(args.seed ?? 1), DT = 1 / 60, MAX_T = 180;

const { G } = await import('../../src/core.js');
const { arenaMap, loadMap } = await import('../../src/arena.js');
const { ARENA_LAYOUT, resetBuildings, setLayout, updateBuildings } = await import('../../src/buildings.js');
const { hitMech, collideMechs, damagePart, lifeK, makeMech, mechs, onAceDestroyed, removeMech, setHalfBase } = await import('../../src/mech.js');
const { clearShots, makeGuns, updateShots, VMSTAT } = await import('../../src/weapons.js');
if (args.vm) VMSTAT.on = true;
const FIRE = {}; if (args.vm) { const { shots } = await import('../../src/weapons.js'); const _p = shots.push.bind(shots); shots.push = (...a) => { for (const s of a) if (s.owner?.team === 'player') FIRE[s.kind ?? '?'] = (FIRE[s.kind ?? '?'] ?? 0) + 1; return _p(...a); }; }
const { AI, AI_TUNE, DIFFS, enemies, spawnEnemy, stepMech } = await import('../../src/ai.js');
const { BAL, BOOSTERS, CQ_ACES, GENERATORS, WEAPONS, computeSpec, gruntOf } = await import('../../src/parts.js');
const { updateStatus } = await import('../../src/status.js');
const { clearWrecks, updateWrecks } = await import('../../src/wreck.js');
const { DEV_STATS } = await import('../../src/devices.js');
const { techWeight } = await import('../../src/tech.js');
const { updateDevices, clearDevices } = await import('../../src/devices.js');
const { updateParticles } = await import('../../src/fx.js');
const { applySwarm, applyHeavy } = await import('../../src/heavy.js');
const { TH_ARENA, TH_MAPS, TH_TERRAINS, TH_WAVE_MAPS, mapKey, thMapDef, thMapId, theseusArena, theseusMap } = await import('../../src/blockgen.js');
const { FORCES, FORMS, WAVE, groupSpots, makeWaves, resupply, startWaves, stepWaves, waveDiff, waveUnits } = await import('../../src/thwaves.js');
const { isSolid, rayBlock, rayWalk, tileAt } = await import('../../src/arena.js');
const { LAYOUT_NAMES, MAPGEN, layoutOf } = await import('../../src/citygen.js');
const T = await import('../../src/theseus.js');
const { aceSpots, opFailed, opPost, refillMech, startOp, stepOp } = await import('../../src/operation.js');
const { combatZone, inCombatZone, setCombatZone, updateCombatZone } = await import('../../src/combatzone.js');
const { OBJ, OBJ_KINDS, objEnemyPost, objOpen, objPost, startObjective, stepObjective } = await import('../../src/objectives.js');
const NOBODY = { x: 0, z: 0, vx: 0, vz: 0, alive: false, team: 'none', r: 1 };
const { RULES } = T;
applyHeavy(); applySwarm();   // 拼裝連戰的弱小兵海（2026-12-05）
if (args.mapver) MAPGEN.ver = +args.mapver;   // --mapver 1/2/3/4：地圖版本（citygen.js MAPGEN）
if (args.sense) AI_TUNE.sense = 'player';   // --sense：測試駕駛會躲照射 / 鎖定（ai.js sensePick、laseDodge）
if (args.nodef) BAL.activeDef = false;   // --nodef：開局不裝主動防禦（對照用）
if (args.keep) RULES.keep = +args.keep;
if (args.revive) RULES.revive = +args.revive;
if (args.grunt) RULES.grunt = +args.grunt;
if (args.junk) RULES.junk = +args.junk;
// --swarm 組名 [--aces keep|last|one]：弱小兵海實驗（tools/sim/patches/swarm.mjs）
if (args.swarm) (await import('./patches/swarm.mjs')).applySwarm(args.swarm, args.aces ?? 'keep', { STAGES: T.STAGES, RULES });
if (args.power) { const P = String(args.power).split(',').map(Number); T.STAGES.filter(s => s.kind === 'waves').forEach((s, i) => { if (Number.isFinite(P[i])) s.power = P[i]; }); }   // --power 0,0.1,…：試小兵戰的強度
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// 換成這一場的地圖（同一張只重蓋建築）
let mapNow = null;
function useMap(id) { const M = theseusMap(id); if (mapNow !== id) { mapNow = id; loadMap(M); setLayout(M.buildings, M.rocks, !!M.city); setCombatZone(M.combat ?? null); } resetBuildings(); return M; }
useMap('ace');
const C = { accent: 0x2255ff, glow: 0x88aaff };

const theseusSym = (id, T0) => (theseusSym.c ??= {})[id] ??= theseusArena(T0).grid;
// ---------- 規則測試 ----------
async function rulesTest() {
  let fail = 0;
  const check = (name, ok, extra = '') => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `　${extra}` : ''}`); };
  const near = (a, b, e = 0.01) => Math.abs(a - b) < e;
  const ace = name => { const lo = CQ_ACES.find(p => p.name === name), m = makeMech({ team: 'enemy', colors: { accent: 0xff0000, glow: 0xff8080 }, loadout: lo }); m.guns = makeGuns(lo); return m; };
  const info = m => { damagePart(m, 'torso', 1e9); return m.destroyed; };
  const build = R => { const m = makeMech({ team: 'player', colors: C, loadout: T.loadoutOf(R) }); m.guns = makeGuns(m.loadout); return m; };
  { // 配裝和耐久上限對得上真的機體
    const R = T.newRun(), m = build(R);
    const bad = T.PART_SLOTS.filter(s => R.slots[s] && !near(T.itemMax(R.slots[s]), m.parts[s].max, 0.51)).map(s => `${s} ${T.itemMax(R.slots[s])}/${m.parts[s].max}`);
    check('零件的耐久上限跟真的機體一樣', !bad.length, bad.join('、'));
    check('一開始全部是原裝', T.originalsLeft(R) === R.originals && R.originals === 10, `${R.originals} 個`);
    R.slots.armL.k = 0.4; R.slots.wpnL.a = 0.25; R.slots.backL.k = 0; R.slots.backL.a = 0; R.slots.head.armor = 'mirror'; R.slots.legs.skin = { accent: 1, glow: 2 };
    const n = build(R);
    check('狀態帶進機體：耐久、彈藥、裝甲、壞掉的部位', near(n.parts.armL.hp / n.parts.armL.max, 0.4) && near(n.guns.armL.ammo / n.guns.armL.max, 0.25) && n.parts.head.armor === 'mirror' && n.parts.backL.broken);
    const keep = JSON.stringify(T.PART_SLOTS.map(s => R.slots[s] && [R.slots[s].k.toFixed(2), R.slots[s].a?.toFixed(2)]));
    T.readBack(R, n);
    check('再讀回來不變', JSON.stringify(T.PART_SLOTS.map(s => R.slots[s] && [R.slots[s].k.toFixed(2), R.slots[s].a?.toFixed(2)])) === keep);
  }
  { // 盾牌、彈藥架
    const R = T.newRun();
    R.slots.wpnL = T.makeItem('wpn', 'shield', { k: 0.5 }); R.slots.backL = T.makeItem('back', 'ammorack'); R.slots.wpnR.a = 0.5;
    const m = build(R);
    check('盾牌的防護耐久、有彈藥架時的彈藥', near(m.shield.hp / m.shield.max, 0.5) && near(m.guns.armR.ammo / m.guns.armR.max, 0.5) && m.guns.armR.max > WEAPONS.autocannon.ammo);
    m.shield.hp = m.shield.max * 0.2; T.readBack(R, m);
    check('盾牌的狀態寫得回來', near(R.slots.wpnL.k, 0.2));
  }
  { // 收穫
    const R = T.newRun(), e = ace('堡壘佔點機');   // 左手盾、右手機砲、護盾發生器、晶片 1 反應裝甲
    damagePart(e, 'armR', 1e5); damagePart(e, 'head', 1e5); damagePart(e, 'legs', e.parts.legs.max * 0.5);
    const I = info(e), g = T.harvest(R, [I], 3), has = (k, id) => R.pool.some(it => it.kind === k && it.id === id);
    const lost = ['torso', 'head', 'armR'].reduce((a, s) => a + e.parts[s].max * RULES.junk, 0) + 2 * RULES.powerHp * RULES.junk;   // 軀幹打爆：發電機、噴射器也壞了
    check('收穫：手臂掉了，武器還拿得到；受損的先整修（refurb）', has('wpn', 'autocannon') && has('wpn', 'shield') && !R.pool.some(it => it.kind === 'torso') && near(R.pool.find(it => it.kind === 'legs').k, T.refurbK(0.5)));
    check('　頭沒了 → 拿不到晶片；軀幹沒了 → 拿不到裝置', !R.pool.some(T.isGear));
    check('　壞掉的部位和雜魚馬上變廢料', near(R.scrap, lost + 3 * RULES.grunt, 1.5) && near(g.junk, lost, 1.5), `${R.scrap.toFixed(1)}`);
    check('　記得來歷、裝甲、顏色', R.pool.every(it => it.from?.name === '堡壘佔點機' && it.from.stage === 1) && R.pool.find(it => it.kind === 'arm').skin.accent === 0xff0000);
    const before = R.scrap, pool = T.poolScrap(R), arm = R.pool.find(it => it.kind === 'arm'), old = R.slots.armL;
    check('換上左手臂：舊的回到收穫區', T.equip(R, 'armL', arm) && R.slots.armL === arm && R.pool.includes(old) && T.originalsLeft(R) === R.originals - 1);
    check('不同類的裝不上', !T.equip(R, 'head', R.pool[0]) && !T.fits(R, 'backL', R.pool.find(it => it.kind === 'wpn')));
    check('庫存只能放武器和裝備、最多 2 格', !T.toStock(R, old) && T.toStock(R, R.pool.find(it => it.id === 'autocannon')) && T.toStock(R, R.pool.find(it => it.id === 'shield')) && !T.toStock(R, R.pool.find(T.isWeapon) ?? old));
    const left = T.poolScrap(R), v = T.closePool(R);
    check('沒拿的全部拆成廢料', near(v, left) && near(R.scrap, before + left) && !R.pool.length && left < pool);
    const st = R.stock[0], w = R.slots.wpnR;
    check('整備時從庫存換：換下來的放回那一格', T.equip(R, 'wpnR', st) && R.stock.includes(w) && R.stock.length === 2);
    R.slots.wpnR.k = 0;
    T.equip(R, 'wpnR', w);
    check('　壞掉的放不進庫存：直接拆掉', R.stock.length === 1 && R.slots.wpnR === w);
  }
  { // 軀幹還在 → 晶片 2、裝置拿得到
    const R = T.newRun(), e = ace('穿甲狙擊機');
    setHalfBase(e);
    for (const k of ['legs', 'armL', 'armR', 'backL', 'backR', 'wpnL', 'wpnR']) damagePart(e, k, 1e5);
    const I = e.destroyed;
    T.harvest(R, [I]);
    check('過半擊毀：拿得到軀幹、頭部晶片和主動裝置', I?.cause === 'half' && R.pool.some(it => it.kind === 'torso') && R.pool.some(it => it.id === 'decoy') && R.pool.some(it => it.id === 'steady'), R.pool.map(it => it.id).join(' '));
    const chip = R.pool.find(it => it.kind === 'chip');
    T.equip(R, 'chip0', chip); R.pool.push(T.makeItem('chip', chip.id));
    check('同一種晶片不能插兩片', !T.equip(R, 'chip1', R.pool.at(-1)));
  }
  { // 廢料和修理
    const a = T.makeItem('arm', 'std', { k: 1 }), b = T.makeItem('arm', 'std', { k: 0 }), m = T.itemMax(a);
    const worn = T.makeItem('arm', 'std', { k: 0.01 });
    check('拆掉：沒壞的照比例、壞掉的最少、快壞的也不會比壞掉的少', near(T.scrapOf(a), m * RULES.keep) && near(T.scrapOf(b), m * RULES.junk) && T.scrapOf(b) < T.scrapOf(a) && T.scrapOf(worn) >= T.scrapOf(b), `手臂 ${T.scrapOf(a).toFixed(0)} / ${T.scrapOf(b).toFixed(0)}`);
    const R = T.newRun(); R.slots.armL.k = 0; R.scrap = m - 1;
    check('修壞掉的：兩倍價格、一次要修到一半，廢料不夠就不能修', !T.repair(R, 'armL') && R.slots.armL.k === 0);
    R.scrap = m + 10;
    check('　夠了就修到一半，之後照一般價格', T.repair(R, 'armL') && near(R.slots.armL.k, 0.5) && near(R.scrap, 10) && T.repair(R, 'armL') && near(R.slots.armL.k, 0.5 + 10 / m) && near(R.scrap, 0));
    R.scrap = 100; R.slots.wpnL.a = 0;
    check('補彈藥', T.refill(R, 'wpnL') && R.slots.wpnL.a === 1 && near(R.scrap, 100 - RULES.ammoFull));
    R.scrap = 1000;
    check('升級庫存：最多 4 格', T.upgradeCap(R) && T.upgradeCap(R) && !T.upgradeCap(R) && R.cap === 4 && near(R.scrap, 1000 - RULES.capCost[0] - RULES.capCost[1]));
    R.slots.armL.k = 1; for (const s of T.PART_SLOTS) if (R.slots[s]) { R.slots[s].k = 0.5; if (R.slots[s].a != null) R.slots[s].a = 0.2; }
    R.scrap = 200; T.autoFix(R);
    check('自動整備：用完廢料、沒有變成負的、每一項都有補', R.scrap < 1 && R.scrap >= 0 && T.PART_SLOTS.every(s => !R.slots[s] || R.slots[s].k >= 0.5), `剩 ${R.scrap.toFixed(2)}`);
    let free = true; for (const it of [a, T.makeItem('wpn', 'sniper'), T.makeItem('legs', 'tread')]) if (T.scrapOf(it) >= T.itemMax(it)) free = false;
    check('不能靠拆零件賺耐久（拆掉一定比原本少）', free);
  }
  { // 備用零件
    const R = T.newRun(); for (const s of ['wpnL', 'wpnR', 'backL', 'legs', 'armL', 'armR']) R.slots[s].k = 0;
    R.scrap = 0;
    check('沒有腳也沒有武器、付不起 → 給備用零件', T.needBackup(R).join() === 'legs,gun' && !T.canLaunch(R));
    T.giveBackup(R);
    check('　拿到之後可以出擊', T.canLaunch(R) && R.slots.legs.k > 0 && T.needBackup(R).length === 0 && R.slots.wpnR.from.name === '備用零件', `${R.slots.armR.id}/${R.slots.wpnR.id}`);
    const Q = T.newRun(); Q.slots.legs.k = 0; Q.scrap = 1000;
    check('付得起就不給', T.needBackup(Q).length === 0);
    Q.open = true; Q.scrap = 0; check('收穫區還開著先不給', T.needBackup(Q).length === 0 && !T.canLaunch(Q));
  }
  { // 過半擊毀照出擊時算
    const R = T.newRun(); for (const s of T.PART_SLOTS) if (R.slots[s]) R.slots[s].k = 0.6;
    const m = build(R); setHalfBase(m);
    const sum = () => Object.values(m.parts).reduce((a, p) => a + Math.max(0, p.hp), 0), s0 = sum();
    let n = 0; while (m.alive && n++ < 5000) for (const k of ['legs', 'armL', 'armR', 'backL', 'wpnL', 'wpnR', 'head', 'torso']) if (m.alive && m.parts[k].hp > 1.5) damagePart(m, k, 1);
    check('帶傷出擊：被打掉出擊時的一半才擊毀', near(sum() / s0, 0.5, 0.01), `出擊 ${s0.toFixed(0)} → 擊毀時 ${sum().toFixed(0)}`);
    const hp0 = r => { const x = build(r); setHalfBase(x); return x.halfBase / 2; }, A = T.newRun(), B = T.newRun();
    for (const r of [A, B]) r.slots.backL.k = 0;
    B.open = true; T.unequip(B, 'backL');
    check('拆掉壞零件不會比較耐打', near(hp0(A), hp0(B)), `${hp0(A).toFixed(0)} / ${hp0(B).toFixed(0)}`);
    check('一開始的總耐久條是 100%', near(lifeK(build(A)) <= 1 ? 1 : 0, 1));
  }
  { // 2026-12-07 一輪 = 4 場作戰：每場 2～3 個不重複的目標、同一張地圖；最後一個目標有王牌；兩組的部隊、王牌、骨架盡量不一樣
    const R = T.newRun(); let ok = true, okAce = true, sameLay = 0, lastMap = null, same = 0; const kinds = {};
    for (R.stage = 1; R.stage <= RULES.stages; R.stage++) {
      const c = T.choices(R), S = T.STAGES[R.stage - 1];
      if (c.length !== 2 || S.kind !== 'op' || c.some(x => x.kind !== 'op' || x.phases.length !== S.phases || new Set(x.phases.map(p => p.obj)).size !== S.phases || x.phases.some(p => !OBJ_KINDS[p.obj] || p.waves.length !== S.waves) || x.aces.length !== S.aces || !thMapDef(x.map)?.city || !(waveDiff(DIFFS, x.power).dmg > 0) || !DIFFS[x.diff])) ok = false;
      if (c[0].force === c[1].force) ok = false;
      const names = c.flatMap(x => x.aces.map(q => q.name)); if (new Set(names).size !== names.length || names.some(n => CQ_ACES.find(P => P.name === n)?.tier > 2)) okAce = false;
      if (layoutOf(thMapDef(c[0].map).seed) === layoutOf(thMapDef(c[1].map).seed)) sameLay++;
      if (c.some(x => x.map === lastMap)) same++;
      for (const x of c) for (const p of x.phases) kinds[p.obj] = (kinds[p.obj] ?? 0) + 1;
      T.choose(R, c[0]); lastMap = c[0].map;
    }
    check('一輪 4 場作戰；每場 2～3 個不重複的目標、同一張市區地圖；部隊類型不同', ok && T.STAGES.length === RULES.stages && RULES.stages === 4 && T.STAGES.map(S => S.phases).join() === '2,3,2,3', JSON.stringify(kinds));
    check('作戰的王牌：兩組不同、沒有第 3 階', okAce, R.used.join('、'));
    check('兩組的地圖骨架不一樣、不會連續同一張地圖', !sameLay && !same);
    check('路線記得作戰的部隊、目標、台數、王牌', R.route.length === 4 && R.route[0].force in FORCES && R.route[0].phases.length === 2 && R.route[0].grunts >= 6 && R.route[3].aces.length === 2);
    // 難度額度（budget.js）：每組作戰都有額度和支援；額度越高補給越多、修復越多；平均額度逐場往上
    { const { aidOf, BUDGET } = await import('../../src/budget.js'), avg = [];
      for (let op = 1; op <= 4; op++) { let a = 0, n = 0, okA = true; for (let k = 0; k < 30; k++) { const Q = T.newRun(); Q.stage = op; for (const x of T.choices(Q)) { a += x.budget.total; n++; if (!x.aid || x.aid.supplies < BUDGET.supplies[0] || !x.aid.beacons.length) okA = false; } } avg.push(a / n); if (!okA) avg.bad = true; }
      const lo = aidOf(30, 3), mid = aidOf(45, 3), hi = aidOf(100, 3), two = aidOf(100, 2);
      check('難度額度：每組作戰都有額度、補給點、至少一個信標；平均額度逐場往上', !avg.bad && avg.every((v, i) => !i || v > avg[i - 1]), avg.map(v => v.toFixed(0)).join(' → '));
      check('額度越高補給點越多、修越多；超過門檻有兩個空檔就給兩個信標，只有一個空檔就修多一點', hi.supplies > lo.supplies && mid.beacons[0] > lo.beacons[0] && hi.beacons.length === 2 && two.beacons.length === 1 && two.beacons[0] > mid.beacons[0] && hi.gaps.join() === '0,1' && lo.gaps.join() === '1', JSON.stringify({ lo, mid, hi, two })); }
    // 校正機制（budget.js @calib，tools/sim/calib.mjs）：作戰裡會出現的每個兵種都要有權重；新加的兵種 / 菁英怪 → 這裡擋下來，提醒重跑校正
    { const { THREAT } = await import('../../src/budget.js'), keys = new Set(['ace', 'turret', 'fortress']);
      for (let op = 1; op <= 4; op++) for (let k = 0; k < 60; k++) { const Q = T.newRun(); Q.stage = op; for (const x of T.choices(Q)) for (const w of x.waves) for (const g of w.groups) for (const u of g.units) keys.add(typeof u === 'string' ? u : u?.id ?? u?.name); }
      const miss = [...keys].filter(k => THREAT[k] == null);
      check('難度額度：作戰會出現的兵種都有權重（沒有 → node tools/sim/calib.mjs --run --write）', !miss.length, miss.length ? `沒有權重：${miss.join('、')}` : `${keys.size} 種`); }
    // 目標 × 骨架的權重：× 的很少出現但不是不會
    let conv = 0, convCore = 0, cap = 0; for (let k = 0; k < 4000; k++) { const L = T.pickKinds('core', 1); if (L[0] === 'convoy') convCore++; if (T.pickKinds('river', 1)[0] === 'convoy') conv++; if (T.pickKinds('oldtown', 1)[0] === 'capture') cap++; }
    check('目標照地圖加權但不禁止（市中心的車隊、舊城的據點很少）', convCore > 0 && convCore < conv / 3 && cap > 0 && cap < 400, `市中心車隊 ${convCore}、河岸車隊 ${conv}、舊城據點 ${cap}（各 4000 次）`);
  }
  { // 關卡獎勵：每一關、兩條路線都有；取得方式不同；零件照規則
    let bad = 0, sameMode = 0, dupIn = 0, useless = 0, tierBad = 0, gearBad = 0, none = 0, share = 0, n = 0; const modes = {}, kinds = {};
    const tierOf = {}; for (const P of CQ_ACES) { for (const [s, id] of [['head', P.head], ['torso', P.core], ['legs', P.legs], ['wpn', P.armL], ['wpn', P.armR], ['back', P.backL], ['back', P.backR], ['gen', P.gen], ['jet', P.jet], ['device', P.device], ...(P.chips ?? []).map(c => ['chip', c])]) tierOf[`${s}:${id}`] = Math.min(tierOf[`${s}:${id}`] ?? 9, P.tier); }
    for (const [i, S] of T.STAGES.entries()) for (let k = 0; k < 120; k++) {
      const R = T.newRun(); R.stage = i + 1; R.slots.legs.k = 0.3;
      const c = T.choices(R); n++;
      if (c.length !== 2 || c.some(x => !x.reward)) { none++; continue; }
      const [a, b] = c.map(x => x.reward);
      if (a.mode === b.mode) sameMode++;
      if (a.parts.some(p => b.parts.some(q => q.kind === p.kind))) share++;
      for (const r of [a, b]) {
        const M = T.REWARDS[r.mode]; modes[r.mode] = (modes[r.mode] ?? 0) + 1;
        if (!M || r.parts.length !== M.n || r.scrap !== Math.round(S.scrap * M.scrap * RULES.scrapK) || r.noDrops !== (S.kind !== 'ace')) bad++;
        if (new Set(r.parts.map(p => p.kind)).size !== r.parts.length) dupIn++;
        for (const q of r.parts) {
          kinds[q.kind] = (kinds[q.kind] ?? 0) + 1;
          const fullK = T.isPower(q) || T.isGear(q);
          if (!T.defOf(q) || T.defOf(q).low || (fullK ? q.k !== 1 : q.k < M.k[0] - 0.001 || q.k > M.k[1] + 0.001) || q.from?.name !== '關卡獎勵' || q.from.stage !== i + 1 || q.a != null && q.a !== q.k) bad++;
          if (T.isGear(q) && S.kind === 'waves') gearBad++;
          if (T.ALL_SLOTS.some(s => T.kindOf(s) === q.kind && R.slots[s]?.id === q.id && R.slots[s].k >= q.k)) useless++;
          if (q.kind !== 'arm' && tierOf[`${q.kind}:${q.id}`] > S.tier) tierBad++;
        }
      }
    }
    check('每一關的兩條路線都有獎勵（王牌戰也有），取得方式不同', !none && !sameMode && Object.keys(modes).length === 3, `${n} 次：${Object.entries(modes).map(([k, v]) => `${T.REWARDS[k].name} ${v}`).join('、')}`);
    check('　零件數量、完整度、廢料照取得方式', !bad && !tierBad, Object.entries(kinds).map(([k, v]) => `${T.KIND_LABEL[k]} ${v}`).join('、'));
    check('　同一份候選不會有兩個同類；晶片、裝置只在有王牌的關；不給已經有而且沒有比較差的', !dupIn && !gearBad && !useless && kinds.chip > 0 && kinds.device > 0);
    check('　兩條路線的零件類別大多不一樣', share / n < 0.05, `重複 ${(100 * share / n).toFixed(1)}%`);
  }
  { // 三種取得方式
    const S = T.STAGES_OLD[0], mk = mode => { const R = T.newRun(); return [R, T.makeReward(R, S, mode)]; };
    const [R1, r1] = mk('sure'), g1 = T.harvest(R1, [], 99, r1);
    check('保底：拿到預覽的那個零件；廢料固定，擊毀幾台都一樣', R1.pool.length === 1 && R1.pool[0] === r1.parts[0] && R1.scrap === Math.round(110 * RULES.scrapK) && g1.grunts === 0 && !R1.offer.length);
    const cnt = [0, 0, 0];
    for (let k = 0; k < 3000; k++) { const [R2, r2] = mk('draw'), g = T.harvest(R2, [], 0, r2); if (R2.pool.length !== 1 || R2.pool[0] !== g.drawn || R2.scrap !== Math.round(110 * 1.1 * RULES.scrapK)) cnt[0] = -1e9; cnt[r2.parts.indexOf(g.drawn)]++; }
    check('抽選：只拿到 1 個、三個候選機率相同，沒抽到的不會變成廢料', cnt.every(v => Math.abs(v - 1000) < 110), cnt.join(' / '));
    const [R3, r3] = mk('pick'); T.harvest(R3, [], 0, r3);
    const before = R3.scrap, wrong = T.takeOffer(R3, 999999), still = R3.offer.length, it = T.takeOffer(R3, r3.parts[1].uid);
    check('三選一：選之前拿不到；選 1 個，其他消失，不會變成廢料', before === Math.round(88 * RULES.scrapK) && wrong === null && still === 3 && it === r3.parts[1] && R3.pool.length === 1 && !R3.offer.length && R3.scrap === before);
    check('　選過就不能再選', T.takeOffer(R3, r3.parts[0].uid) === null && R3.pool.length === 1);
    const [R4, r4] = mk('pick'); T.harvest(R4, [], 0, r4); const none4 = T.takeOffer(R4, null); check('　可以都不拿', none4 === null && !R4.pool.length && !R4.offer.length && T.closePool(R4) === 0);
    { // 自動駕駛的換裝（nextDress）：會停下來，不會換來換去；沒子彈的槍換成有子彈的
      const R6 = T.newRun(); R6.open = true; R6.slots.wpnL.a = 0; R6.slots.armR.k = 0.3;
      R6.pool.push(T.makeItem('wpn', 'mg', { k: 0.8, a: 1 }), T.makeItem('arm', 'std', { k: 0.95 }), T.makeItem('wpn', 'mg', { k: 1, a: 0 }));
      let n = 0; const seen = []; for (let mv; n < 30 && (mv = T.nextDress(R6)); n++) { seen.push(mv.slot + ':' + mv.why); T.equip(R6, mv.slot, mv.it); }
      check('自動駕駛換裝：幾步就停、沒子彈的換掉、受損的手臂換掉', n <= 3 && R6.slots.wpnL.a === 1 && R6.slots.armR.k === 0.95, `${n} 步：${seen.join('、')}`);
    }
    const R5 = T.newRun(); R5.stage = 3; const r5 = T.makeReward(R5, T.STAGES_OLD[2], 'sure'), e = ace('前線修理機'); e.halfBase = 1; const I5 = info(e), g5 = T.harvest(R5, [I5], 2, r5);
    check('王牌戰：關卡獎勵 + 王牌沒壞的零件 + 雜魚的廢料', R5.pool.includes(r5.parts[0]) && R5.pool.length > 5 && g5.reward === Math.round(60 * RULES.scrapK) && g5.grunts === 2 * RULES.grunt && g5.junk > 0 && near(R5.scrap, g5.reward + g5.grunts + g5.junk));
    const R6 = T.newRun(); T.choose(R6, T.choices(R6)[0]); check('沒過關什麼都沒有；紀錄的路線不存獎勵', R6.scrap === 0 && !R6.pool.length && !R6.offer.length && !('reward' in T.recordOf(R6).route[0]));
  }
  { // 強度一場比一場高、介於新手和普通之間
    const P = T.STAGES.filter(q => q.kind !== 'ace').map(q => q.power), a = waveDiff(DIFFS, 0), b = waveDiff(DIFFS, 1), m = waveDiff(DIFFS, 0.5);
    check('小兵強度逐場提高', P.every((v, i) => v >= 0 && v <= 1 && (!i || v > P[i - 1])), P.join(' → '));
    check('　0 = 新手、1 = 普通、中間照比例', a.dmg === DIFFS.easy.dmg && near(b.rest, DIFFS.normal.rest) && near(m.err, (DIFFS.easy.err + DIFFS.normal.err) / 2) && !a.dodge && b.dodge);
  }
  { // 分波：階級、台數、方向、每隊最多 3 台
    let bad = 0, turn = 9, n = 0; const forms = new Set(), units = new Set(), sizes = [];
    const LAST = T.STAGES.at(-1);
    for (const S of T.STAGES.filter(q => q.kind !== 'ace')) for (const force in FORCES) for (let k = 0; k < 60; k++) {
      const W = makeWaves(S, force); n++;
      W.forEach((w, i) => {
        const size = w.groups.reduce((a, g) => a + g.units.length, 0);
        forms.add(w.form); w.groups.forEach(g => g.units.forEach(u => units.add(u))); if (S === LAST) (sizes[i] ??= []).push(size);
        const more = FORCES[force].more ?? 0;
        if (size < S.size[0] + more || size > S.size[1] + more || w.groups.some(g => g.units.length < 1 || g.units.length > 3 || !FORCES[force].pools[S.tier - 1].includes(g.squad) || g.units.some(u => !gruntOf(u).hp && typeof gruntOf(u).elite !== 'object')) || w.groups.length !== FORMS[w.form].groups.length) bad++;
        if (i) { const d = Math.abs(Math.atan2(Math.sin(w.base - W[i - 1].base), Math.cos(w.base - W[i - 1].base))); turn = Math.min(turn, d); }
      });
    }
    const avg = sizes.map(a => a.reduce((x, y) => x + y, 0) / a.length);
    check('每一波的台數、小隊、陣型都照設定', !bad, `${n} 場、陣型 ${forms.size} 種、兵種 ${units.size} 種`);
    // 一批最多 3 台 → 每波台數超過 3 就不會用單一方向（2026-12-05 弱小兵海之後每波 4～6 台）
    const fits = Object.keys(FORMS).filter(f => FORMS[f].groups.length * 3 >= Math.min(...T.STAGES.filter(S => S.kind !== 'ace').map(S => S.size[0])));
    check('放得下的陣型都會出現；每一波換方向（至少差 60 度）', fits.every(f => forms.has(f)) && turn > Math.PI / 3, `最少差 ${(turn * 57.3).toFixed(0)}°`);
    check('越後面的波越多台', avg.at(-1) > avg[0] + 0.6 * (LAST.size[1] - LAST.size[0]), avg.map(v => v.toFixed(1)).join(' → '));
    check('小兵戰沒有封存的小隊和砲塔', ![...units].some(u => ['turret', 'pyro', 'igniter', 'needler', 'spitter'].includes(u)));
  }
  { // 投入的節奏：同時在場的上限、剩太少或拖太久就進下一波、全部投入才算完
    const mkW = () => makeWaves({ tier: 3, waves: 5, size: [6, 6] }, 'mixed');
    for (const mode of ['馬上打完', '都不打']) {
      const W = startWaves(mkW()); let alive = 0, peak2 = 0, t = 0, total = 0, starts = [], early = false;
      for (; t < 600 && !W.done; t += DT) {
        const k = stepWaves(W, DT, alive, g => { alive += g.units.length; total += g.units.length; return g.units.length; });
        if (k) starts.push(t);
        peak2 = Math.max(peak2, alive);
        if (mode === '馬上打完' && alive && !W.queue.length) alive = 0;
        if (mode === '都不打' && t > 150) alive = Math.max(0, alive - 0.02);   // 一直不打會停在上限；之後慢慢打掉
        if (W.done && total !== waveUnits(W.waves)) early = true;
      }
      check(`${mode}：每一波都會投入、同時最多 ${WAVE.cap} 台`, W.done && starts.length === 5 && total === 30 && !early && peak2 <= WAVE.cap + 1e-9, `各波開始 ${starts.map(v => v.toFixed(0)).join('、')} 秒、最多 ${peak2.toFixed(0)} 台`);
    }
    const W = startWaves(mkW()); let alive = 0, wrong = 0, spawned = 0;
    for (let t = 0; t < 120 && !W.done; t += DT) {
      stepWaves(W, DT, alive, g => { alive += g.units.length; spawned += g.units.length; return g.units.length; });
      if (W.done && spawned < 30) wrong++;
      if (!W.queue.length && alive && Math.random() < 0.02) alive = 0;   // 每一波隨機過一下才清掉
    }
    check('場上清空但還有波次：不算過關，最後一波投入後才算', !wrong && W.done && spawned === 30, `投入 ${spawned} 台`);
  }
  { // 敵人打光 → 補一點；還有能打的、武器壞了就不補
    const gun = spawnEnemy({ x: 0, z: 0 }, gruntOf('gun*'), { x: 5, z: 5 }, { team: 'enemy', diff: DIFFS.easy, noDrop: true, grunt: true }), g = gun.guns.backR, no = resupply(gun);
    g.ammo = 0; const yes = resupply(gun), got = g.ammo;
    const a = ace('騎槍突破機'); for (const q of Object.values(a.guns)) if (Number.isFinite(q.max)) q.ammo = 0;   // 光束、騎槍不吃彈藥
    const b = ace('穿甲狙擊機'); for (const q of Object.values(b.guns)) q.ammo = 0; damagePart(b, 'wpnL', 1e9);
    check('敵人的武器全部打光才補三成', !no && yes && got === Math.ceil(g.max * 0.3) && !resupply(gun), `${got} / ${g.max}`);
    check('　有不吃彈藥的武器不補；壞掉的不補', !resupply(a) && resupply(b) && b.guns.armL.ammo === 0 && b.guns.armR.ammo > 0);
  }
  { // 地圖：每張都點對稱、障礙留得夠寬、每一塊空地都走得通、空降位置正確
    const { W, H, gap, edge, side } = TH_ARENA;
    // 2026-12-06：每關用隨機種子產生 → 每種地形再抽 12 個種子檢查
    const KEYS = Object.keys(TH_MAPS).filter(k => !TH_MAPS[k].city);   // 市區另外檢查（下面）
    const ids = [...KEYS, ...KEYS.flatMap(k => Array.from({ length: 12 }, (_, i) => `${k}#${(i * 2654435761 + 977) >>> 0}`))];
    for (const id of ids) {
      const D = thMapDef(id), A = useMap(id), obs = [...A.buildings, ...A.pits, ...A.rocks], pc = L => (100 * L.reduce((a, b) => a + b[2] * b[3], 0) / W / H).toFixed(1);
      const tight = obs.filter((a, i) => obs.some((b, j) => j > i && Math.max(a[0] - b[0] - b[2], b[0] - a[0] - a[2], a[1] - b[1] - b[3], b[1] - a[1] - a[3]) < gap));
      const sym = theseusArena(D).grid.every((row, r2) => row.every((t, c) => t === theseusSym(A.id, D)[H - 1 - r2][W - 1 - c]));
      // 機體寬 1.7 格：用 3 × 3 都空的格子走，從中間走得到全部
      const ok = (c, r2) => { for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const t = tileAt(c + x, r2 + y); if (t === '#' || t === 'v') return false; } return true; };
      const seen = new Set(), q = []; let cells = 0;
      for (let r2 = 0; r2 < H; r2++) for (let c = 0; c < W; c++) if (ok(c, r2)) { cells++; if (!q.length && Math.hypot(c - W / 2, r2 - H / 2) < 9) { q.push([c, r2]); seen.add(r2 * W + c); } }
      while (q.length) { const [c, r2] = q.pop(); for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = (r2 + y) * W + c + x; if (!seen.has(k) && ok(c + x, r2 + y)) { seen.add(k); q.push([c + x, r2 + y]); } } }
      const startOk = D.center ? openAt(0, 0) && openAt(6, 6) && openAt(-6, 6) : openAt(side, 0) && openAt(-side, 0) && openAt(-side, 8);
      check(`　${id} 同時有掩體和坑洞`, A.buildings.length >= 10 && A.pits.length >= 4);
      check(`地圖 ${id}（${TH_TERRAINS[D.terrain]}）`, W === A.W && A.W === TH_ARENA.W && A.H === TH_ARENA.H && sym && !tight.length && seen.size === cells && startOk && obs.every(([c, r2, w, h]) => c > edge && r2 > edge && c + w < W - edge && r2 + h < H - edge), `建築 ${A.buildings.length}（${pc(A.buildings)}%）、坑洞 ${A.pits.length}（${pc(A.pits)}%）、岩石 ${A.rocks.length}（${pc(A.rocks)}%）`);
      // 空降：中央、四個角落、牆邊都放得下，離玩家夠遠、站得住、彼此不重疊；方向大致對
      let miss = 0, close = 0, badSpot = 0, offSum = 0, offN = 0;
      for (const [px, pz] of [[0, 0], [50, 36], [-50, 36], [50, -36], [-50, -36], [0, 38], [-52, 0]]) for (let k = 0; k < 12; k++) {
        const p2 = { x: px, z: pz }, used = [];
        for (const a of [k * 0.52, k * 0.52 + 2.1, k * 0.52 + 4.2]) {
          const pts = groupSpots(p2, { a, units: [1, 2, 3] }, openAt, used);
          if (pts.length !== 3) { miss++; continue; }
          for (const u of pts) { if (!openAt(u.x, u.z) || Math.abs(u.x) > W / 2 || Math.abs(u.z) > H / 2) badSpot++; if (Math.hypot(u.x - px, u.z - pz) < WAVE.near - 4.01) close++; }
          if (!px && !pz) { const d = Math.atan2(pts[0].x, pts[0].z) - a; offSum += Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); offN++; }
        }
      }
      check('　空降位置：放得下、不會貼臉、方向對得上', !miss && !close && !badSpot && offSum / offN < 0.35, `方向平均差 ${(offSum / offN * 57.3).toFixed(0)}°、太近 ${close}、站不住 ${badSpot}、放不下 ${miss}`);
    }
    { // 市區（2026-12-06）：作戰區域跟其他地圖差不多大、出發點站得住、小兵只會空降在空氣牆裡面
      let bad = [];
      for (const id of ['city', ...Array.from({ length: 5 }, (_, i) => `city#${(i * 2654435761 + 977) >>> 0}`)]) {
        const A = useMap(id), Zc = combatZone(), zw = Zc.x1 - Zc.x0, zh = Zc.z1 - Zc.z0, s = A.start;
        let miss = 0, out = 0;
        for (let k = 0; k < 12; k++) { const used = []; for (const a of [k * 0.52, k * 0.52 + 2.1, k * 0.52 + 4.2]) { const pts = groupSpots(s, { a, units: [1, 2, 3] }, openAt, used); if (pts.length !== 3) miss++; for (const u of pts) if (!inCombatZone(u.x, u.z) || !openAt(u.x, u.z)) out++; } }
        // 2026-12-06 市區作戰區域放大到約 216 × 162（citygen.js CITY）
        if (zw < 185 || zw > 250 || zh < 140 || zh > 185 || !inCombatZone(s.x, s.z, 10) || !openAt(s.x, s.z) || miss || out || A.buildings.length < 40) bad.push(`${id} 區域 ${zw.toFixed(0)}×${zh.toFixed(0)} 放不下 ${miss} 出界 ${out} 建築 ${A.buildings.length}`);
      }
      check('地圖 市區：作戰區域大小、出發點、空降都在空氣牆裡面', !bad.length, bad.join('；'));
      // 目標戰（objectives.js）：每種目標在幾張市區上都擺得出來、開場的守備和固定目標生得出來、都在空氣牆裡面
      bad = [];
      for (const id of ['city', 'city#977', 'city#2654436738', 'city#2', 'city#5', 'city#20', 'city#25']) for (const kind of Object.keys(OBJ_KINDS)) {   // 2026-12-07：峽谷（city = 種子 1）、城郊、賭城、林道、沙埋廢城
        const A = useMap(id), s = A.start, waves = makeWaves({ tier: 2, waves: 5, size: [4, 6] }, 'mixed', mulberry(5));
        for (const m of mechs.slice()) removeMech(m); enemies.length = 0;
        const O = startObjective(kind, A, s, waves, mulberry(7)), got = [];
        stepObjective(O, 0.1, { me: { x: s.x, z: s.z, alive: true }, foes: got, spawn: (k, p) => { const e = spawnEnemy({ x: s.x, z: s.z, alive: true, team: 'none' }, typeof k === 'string' ? gruntOf(k) : k, p, { team: 'enemy', noDrop: true, grunt: !k.elite }); got.push(e); return e; } });
        const pts = kind === 'capture' ? O.sites : kind === 'destroy' ? O.targets.map(t => t.e) : kind === 'garrison' ? [O.fort.core, O.fort.gen] : [O.convoy.from, O.convoy.to];
        const far = kind === 'convoy' ? Math.hypot(O.convoy.from.x - O.convoy.to.x, O.convoy.from.z - O.convoy.to.z) : 99;
        const need = { capture: OBJ.sites, destroy: OBJ.targets, garrison: 2, convoy: 2 }[kind];
        const why = [];
        if (O.entries.length < 6) why.push(`入口 ${O.entries.length}`);
        if (pts.filter(p => p && inCombatZone(p.x, p.z)).length !== need) why.push('目標不夠或在牆外');
        if (kind !== 'convoy' && !got.length) why.push('沒有守備');
        if (got.some(e => !inCombatZone(e.x, e.z, 0.5) || !Number.isFinite(e.parts.torso.max))) why.push('生在牆外或耐久壞掉');
        if (far < 80) why.push(`車隊路線太短 ${far.toFixed(0)}`);
        if (why.length) bad.push(`${id} ${kind}：${why.join('、')}`);
        for (const m of mechs.slice()) removeMech(m); enemies.length = 0;
      }
      check('目標戰：四種目標都擺得出來（入口、據點 / 目標 / 駐防點 / 車隊路線、守備）', !bad.length, bad.join('；'));
    }
    // 坑洞只擋移動；岩石都擋
    const A = useMap('chasm1'), [c, r2, w, h] = A.pits[0], z = r2 + Math.floor(h / 2) - H / 2 + 0.5, x0 = c - W / 2 - 2, B = useMap('mixed1').rocks[0];
    const bx = B[0] - W / 2 - 2, bz = B[1] - H / 2 + 0.5, rock = rayBlock(bx, bz, 1, 0, 8) < 8 && rayWalk(bx, bz, 1, 0, 8) < 8;
    useMap('chasm1');
    check('坑洞擋移動、不擋子彈和視線；岩石兩種都擋', rayWalk(x0, z, 1, 0, w + 3) < 3 && rayBlock(x0, z, 1, 0, w + 3) >= w + 3 && rock);
    useMap('ace');
  }
  { // 發電機、噴射器
    const R = T.newRun(), e = ace('騎槍突破機'), all = () => JSON.stringify(T.POWER_SLOTS.map(s => R.slots[s]));
    const I0 = { ...info(e) };   // 軀幹打爆
    T.harvest(R, [I0], 0);
    check('敵方軀幹打爆：拿不到發電機、噴射器', !R.pool.some(T.isPower));
    T.closePool(R);
    const f = ace('騎槍突破機'); f.halfBase = Object.values(f.parts).reduce((a, p) => a + p.hp, 0);
    damagePart(f, 'torso', f.parts.torso.max * 0.99);
    for (const k of ['legs', 'armL', 'armR', 'head', 'backL']) if (f.alive) damagePart(f, k, 1e9);
    T.harvest(R, [f.destroyed], 0);
    const got = k => R.pool.find(it => it.kind === k);
    check('軀幹還在（只剩 1%）：一定拿得到，而且是全新的', f.destroyed?.cause === 'half' && got('gen')?.id === 'large' && got('jet')?.id === 'race' && got('gen').k === 1 && got('jet').k === 1);
    check('　不能放庫存、不能拆下來空著', !T.stockable(got('gen')) && !T.toStock(R, got('jet')) && !T.unequip(R, 'gen'));
    const b0 = build(R); T.equip(R, 'gen', got('gen')); T.equip(R, 'jet', got('jet'));
    const dw = techWeight({ device: R.slots.device?.id, device2: R.slots.device2?.id });   // 開局的主動防禦（設定「主動防禦（試玩）」）也算重量
    const m = build(R);
    check('　裝上就有效：儲備、回復、重量、滑行、耗能', b0.energy === GENERATORS.std.cap && b0.spec.total === 26 + dw && m.energy === GENERATORS.large.cap && m.spec.energyRegen === 22 && m.spec.total === 28 + dw && m.spec.drain === 56 && m.spec.glide.speed > b0.spec.glide.speed * 1.2, `總重 ${b0.spec.total} → ${m.spec.total}`);
    check('　換下來的回到收穫區，不再是原裝', R.pool.filter(T.isPower).length === 2 && T.originalsLeft(R) === 8);
    const before = all(); damagePart(m, 'legs', 20); damagePart(m, 'torso', 50); T.readBack(R, m);
    check('　打完不會受損、不是受擊部位', all() === before && !m.parts.gen && !m.parts.jet);
    T.closePool(R);
    // 壞掉（目前的規則不會發生，先準備好）
    R.slots.gen.k = 0; R.slots.jet.k = 0; R.scrap = 59; R.slots.wpnL = T.makeItem('wpn', 'beam'); R.slots.wpnR = T.makeItem('wpn', 'mg', { k: 0 }); R.slots.backL = null;
    const x = build(R);
    check('壞掉：沒有能量、不能推進、能量武器不算能用', x.energy === 0 && x.spec.energyRegen === 0 && x.spec.boost === 0 && !T.usable(R, 'wpnL') && !T.canLaunch(R));
    const cost = 60 + 0;
    check('　修復要 60、廢料不夠不能修', T.repairQuote(R, 'gen').cost === cost && !T.repair(R, 'gen') && R.slots.gen.k === 0);
    R.scrap = 30; check('　沒錢修、沒有別的武器：可以領備用武器（不會卡關）', T.needBackup(R).includes('gun') && (T.giveBackup(R), T.canLaunch(R)));
    R.scrap = 130; check('　付錢就直接修到滿、恢復正常', T.repair(R, 'gen') && T.repair(R, 'jet') && near(R.scrap, 10) && R.slots.gen.k === 1 && build(R).energy === GENERATORS.large.cap && build(R).spec.boost === 1 && T.usable(R, 'wpnL'));
    check('每台王牌的發電機、噴射器都存在，最小儲備高過騎槍一次的耗能', CQ_ACES.every(p => GENERATORS[p.gen] && BOOSTERS[p.jet]) && Math.min(...Object.values(GENERATORS).map(g => g.cap)) > WEAPONS.lance.energy);
    const J = Object.values(BOOSTERS).sort((a, b) => a.thrust - b.thrust);
    check('噴射器：推力越大，每點能量滑得越短', J.every((j, i) => !i || j.drain > J[i - 1].drain && j.thrust / j.drain < J[i - 1].thrust / J[i - 1].drain));
    const over = CQ_ACES.filter(p => computeSpec(p).loadK > 1 && computeSpec({ ...p, gen: null }).loadK <= 1).map(p => p.name);
    check('沒有王牌因為換了發電機才超重', !over.length, over.join('、'));
  }
  { // 紀錄
    const R = T.newRun(); R.view = 'turn';
    const first = JSON.stringify(R.first), c1 = T.choices(R)[1];
    T.choose(R, c1);
    const e = ace('前線修理機'); e.halfBase = 1; T.harvest(R, [info(e)], 2);
    T.equip(R, 'head', R.pool.find(it => it.kind === 'head')); T.closePool(R);
    R.stage = 2; const c2 = T.choices(R)[0]; T.choose(R, c2);   // 第 2 場輸了：沒有 harvest
    const r = JSON.parse(JSON.stringify(T.recordOf(R)));
    check('紀錄只有視角、過了幾關（和總關數）、路線、最初和最後的構成', Object.keys(r).sort().join() === 'cleared,first,last,route,stages,v,view' && r.view === 'turn');
    check('　過了 1 關；路線包含最後輸掉的那一場', r.cleared === 1 && r.stages === RULES.stages && r.route.length === 2 && r.route[0].force === c1.force && r.route[1].stage === 2 && r.route[1].map === c2.map);
    check('　最初的構成不會被後來的換裝改到；最後的記得來源', JSON.stringify(r.first) === first && r.first.gen.id === 'std' && r.first.head.from === null && r.last.head.from?.name === '前線修理機' && r.last.head.from.stage === 1 && r.last.head.id === 'dome');
    // 最後一關：先存一筆，換裝後更新同一筆（下面的 replace）
    // 存檔：壞資料略過、最多 50 筆、最新的在前面、存不進去不會出錯
    const { loadRecords, saveRecord } = await import('../../src/threcords.js');
    const box = {}, old = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: k => box[k] ?? null, setItem: (k, v) => { box[k] = v; } } });
    for (let i = 0; i < 55; i++) saveRecord({ ...r, cleared: i });
    const L = loadRecords(), key = Object.keys(box)[0];
    check('存檔：最新的在前面、最多 50 筆', L.length === 50 && L[0].cleared === 54 && key.startsWith('bricksalvage.'));
    saveRecord({ ...r, cleared: 99 }, true); const L2 = loadRecords();
    check('　更新最新的那一筆：不會多一筆、其他不變', L2.length === 50 && L2[0].cleared === 99 && L2[1].cleared === L[1].cleared);
    box[key] = JSON.stringify([null, 5, { v: 1 }, r, { ...r, route: null }]); const some = loadRecords().length;
    box[key] = '{壞掉'; const none = loadRecords().length;
    globalThis.localStorage = { getItem: () => null, setItem: () => { throw new Error('滿了'); } };
    check('　壞掉的資料略過、存不進去不會出錯', some === 1 && none === 0 && saveRecord(r) === false);
    globalThis.localStorage = old;
  }
  { // 過關的那一刻鎖定耐久：之後的傷害、修理、開火都不影響結算
    const R = T.newRun(); R.slots.wpnL = T.makeItem('wpn', 'shield');
    const m = build(R), st = () => JSON.stringify(T.PART_SLOTS.map(s => R.slots[s] && [R.slots[s].k, R.slots[s].a]));
    damagePart(m, 'torso', m.parts.torso.max * 0.9); damagePart(m, 'legs', 20); m.guns.armR.ammo = 100;
    T.lockWin(R, m);
    const saved = st(), hp = m.parts.torso.hp, sh = m.shield.hp;
    damagePart(m, 'torso', 1e9); damagePart(m, 'legs', 1e9);
    for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) hitMech(m, 1e9, dx, dz, 5, 'kinetic');
    m.parts.legs.hp = m.parts.legs.max; m.guns.armR.ammo = 0;
    check('過關後不再受傷、不會被擊毀（連盾牌）', m.alive && m.parts.torso.hp === hp && m.shield.hp === sh && !m.parts.legs.broken, `軀幹 ${hp.toFixed(0)}`);
    check('結算用過關那一刻的耐久和彈藥', st() === saved && near(R.slots.torso.k, 0.1) && R.slots.legs.k < 1 && R.slots.wpnR.a > 0);
  }
  console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
  return fail;
}
if (args.test) process.exit(await rulesTest() ? 1 : 0);

// ---------- 打一場 ----------
function openAt(x, z) { if (!inCombatZone(x, z)) return false; for (const a of [-1.2, 0, 1.2]) for (const b of [-1.2, 0, 1.2]) if (isSolid(x + a, z + b)) return false; return true; }   // 跟 main.js openAround 一樣
let peak = 0;
let killed = [];
onAceDestroyed(i => { killed.push(i); });
function fight(R, c) {
  for (const m of mechs.slice()) removeMech(m);
  enemies.length = 0;
  clearShots(); clearWrecks(); clearDevices();
  if (c.kind === 'op') return fightOp(R, c);
  const MAP = useMap(c.map), obj = c.kind === 'waves' && c.obj, waves = c.kind === 'waves' && !obj ? startWaves(c.waves) : null;   // 市區的目標戰（objectives.js）：不照分波
  G.now = 0; G.paused = false; G.slowMo = 0; G.hitStop = 0; G.noKillCam = true; G.noCrashDmg = true; killed = [];
  AI.passive = false; AI.sandbox = false; AI.diff = DIFFS.hard;
  const dummy = { x: 0, z: 0, alive: true, team: 'none' }, D = c.kind === 'waves' ? waveDiff(DIFFS, c.power) : DIFFS[c.diff];
  const me = spawnEnemy(dummy, T.loadoutOf(R), MAP.start ?? { x: waves ? 0 : -MAP.side, z: 0 }, { team: 'player', diff: DIFFS.hard, noDrop: true });
  setHalfBase(me);
  const O = obj ? startObjective(obj, MAP, me, c.waves) : null, post = O ? e => objPost(O, e, reds) : null;
  const reds = c.aces.map((P, i) => { const e = spawnEnemy(me, P, MAP.foeSpots?.[i] ?? { x: MAP.side, z: (i - (c.aces.length - 1) / 2) * 8 }, { team: 'enemy', diff: D, noDrop: true }); setHalfBase(e); return e; });   // 市區王牌戰：cityart.js foeSpots
  c.grunts.forEach((k, i) => reds.push(spawnEnemy(me, gruntOf(k), MAP.foeSpots?.[(c.aces.length + i) % MAP.foeSpots.length] ?? { x: MAP.side - 4, z: (i - (c.grunts.length - 1) / 2) * 5 + 2 }, { team: 'enemy', diff: D, noDrop: true, grunt: true })));
  let t = 0;
  const spawn = (g, used) => {
    const pts = groupSpots(me, g, openAt, used), S = { wave: true, hunt: true, awake: true, members: [], x: pts[0]?.x, z: pts[0]?.z };
    pts.forEach((p, i) => { const e = spawnEnemy(me, gruntOf(g.units[i]), p, { team: 'enemy', diff: D, noDrop: true, grunt: true }); e.squad = S; S.members.push(e); reds.push(e); });
    return pts.length;
  };
  const ospawn = (k, p) => { const e = spawnEnemy(me, typeof k === 'string' ? gruntOf(k) : k, p, { team: 'enemy', diff: D, noDrop: true, grunt: !k.elite }); reds.push(e); if (e) { e._ck = calKey(k); if (CAL.on) { const ph = CAL.ph(c, P); ph.sp[e._ck] = (ph.sp[e._ck] ?? 0) + 1; } } return e; };
  while (t < (waves || O ? MAX_T * 1.5 : MAX_T) && me.alive && (O ? !O.done : reds.some(e => e.alive) || waves && !waves.done)) {
    G.now += DT; t += DT;
    if (waves) { stepWaves(waves, DT, reds.filter(e => e.alive).length, spawn); peak = Math.max(peak, reds.filter(e => e.alive).length); }
    if (O) { stepObjective(O, DT, { me, foes: reds, spawn: ospawn, remove: e => removeMech(e) }); O.events.length = 0; peak = Math.max(peak, reds.filter(e => e.alive).length); }
    for (const e of reds) if (e.alive) resupply(e);
    for (const e of [me, ...reds]) {
      if (!e.alive) continue;
      let near = null, bd = Infinity;
      if (e === me) { for (const o of reds) if (o.alive) { const d = Math.hypot(o.x - e.x, o.z - e.z); if (d < bd) { bd = d; near = o; } } } else near = me;
      if (near) { e.foe = near; stepMech(e, DT, near, e === me ? post : O?.convoy ? q => objEnemyPost(O, q) : null); }
      else if (e === me && post) stepMech(e, DT, NOBODY, post);
    }
    collideMechs(); updateCombatZone(DT, mechs, null); updateShots(DT);
    for (const m of mechs.slice()) updateStatus(m, DT);
    updateWrecks(DT, DT); updateBuildings(DT); updateDevices(DT); updateParticles(DT);
  }
  const win = me.alive && (O ? O.done : !reds.some(e => e.alive) && (!waves || waves.done));
  if (win) T.readBack(R, me);
  return { win, timeout: me.alive && !win, t, infos: killed.filter(i => i.team === 'enemy'), grunts: reds.filter(e => e.grunt && !e.alive).length, left: lifeK(me) };
}
// 作戰（operation.js）：一張地圖連打 2～3 個目標，最後一個目標開場時王牌出現；死掉 / 時間到 = 輸，目標失敗只記次數
function fightOp(R, c) {
  for (const m of mechs.slice()) removeMech(m);
  enemies.length = 0;
  clearShots(); clearWrecks(); clearDevices();
  const MAP = useMap(c.map);
  G.now = 0; G.paused = false; G.slowMo = 0; G.hitStop = 0; G.noKillCam = true; G.noCrashDmg = true; killed = [];
  AI.passive = false; AI.sandbox = false; AI.diff = DIFFS.hard;
  const dummy = { x: 0, z: 0, alive: true, team: 'none' }, D = waveDiff(DIFFS, c.power);
  const me = spawnEnemy(dummy, T.loadoutOf(R), MAP.start ?? { x: 0, z: 0 }, { team: 'player', diff: DIFFS.hard, noDrop: true });
  setHalfBase(me); me._maxSum = Object.values(me.parts).reduce((a, q) => a + q.max, 0);
  const reds = [], P = startOp(c, MAP, me, Math.random, { noRoles: !!args.noroles }), post = args.nosupply ? e => { if (P.gapT > 0) e.hold = null; else objPost(P.O, e, reds); } : e => opPost(P, e, reds);   // 自動駕駛：彈藥不夠先去補給點（--nosupply = 舊的：只照目標走）
  const ospawn = (k, p) => { const e = spawnEnemy(me, typeof k === 'string' ? gruntOf(k) : k, p, { team: 'enemy', diff: D, noDrop: true, grunt: !k.elite }); reds.push(e); if (e) { e._ck = calKey(k); if (CAL.on) { const ph = CAL.ph(c, P); ph.sp[e._ck] = (ph.sp[e._ck] ?? 0) + 1; } } return e; };
  const ctx = { me, foes: reds, spawn: ospawn, remove: e => removeMech(e), refill: refillMech };
  let t = 0;
  const LIM = MAX_T * 1.5 * c.phases.length;
  while (t < LIM && me.alive && !P.done && R.fails + P.fails < RULES.maxFails) {
    G.now += DT; t += DT;
    const ph0 = P.i, gap0 = P.gapT > 0;
    stepOp(P, DT, ctx); if (P.events.includes('RESUPPLIED')) OPS.sup++; if (P.events.includes('REPAIRED · RESUPPLIED')) { OPS.rep++; OPS.repK.push(lifeK(me)); } if (P.events.includes('BEACON SECURED · REPAIR AVAILABLE')) OPS.won++; P.events.length = 0;
    if (P.gapT > 0 && !gap0 || P.done) (OPS.lifeAt[`${c.op}-${ph0 + 1}`] ??= []).push(lifeK(me));
    if (P.aceDue) aceSpots(P, c.aces.length).forEach((p, i) => { const e = spawnEnemy(me, c.aces[i], p, { team: 'enemy', diff: DIFFS[c.diff], noDrop: true }); setHalfBase(e); e._ck = 'ace'; reds.push(e); if (CAL.on) { const ph = CAL.ph(c, P); ph.sp.ace = (ph.sp.ace ?? 0) + 1; } });
    const hp0 = CAL.on ? hpSum(me) : 0;
    peak = Math.max(peak, reds.filter(e => e.alive).length);
    for (const e of reds) if (e.alive) resupply(e);
    for (const e of [me, ...reds]) {
      if (!e.alive) continue;
      let near = null, bd = Infinity;
      if (e === me) { for (const o of reds) if (o.alive && !o.dormant) { const d = Math.hypot(o.x - e.x, o.z - e.z); if (d < bd) { bd = d; near = o; } } } else near = me;
      if (near) { e.foe = near; stepMech(e, DT, near, e === me ? post : P.O?.convoy ? q => objEnemyPost(P.O, q) : null); }
      else if (e === me) stepMech(e, DT, NOBODY, post);
    }
    collideMechs(); updateCombatZone(DT, mechs, null); updateShots(DT);
    for (const m of mechs.slice()) updateStatus(m, DT);
    updateWrecks(DT, DT); updateBuildings(DT); updateDevices(DT); updateParticles(DT);
    if (CAL.on) { const drop = hp0 - hpSum(me); if (drop > 0) { const ph = CAL.ph(c, P), k = me.lastHitBy?._ck ?? 'other', f = drop / me._maxSum; ph.loss += f; ph.by[k] = (ph.by[k] ?? 0) + f; } }
  }
  if (CAL.on) { for (const ph of CAL.cur) ph.dead = !me.alive && ph === CAL.cur.at(-1); CAL.rows.push(...CAL.cur); CAL.cur = []; }
  const failOut = R.fails + P.fails >= RULES.maxFails, win = me.alive && P.done && !failOut;
  if (win) T.readBack(R, me);
  if (!me.alive && args.deaths) {
    const D = me.destroyed, by = D?.by, guns = Object.entries(me.guns ?? {}).filter(([, g]) => g.def.kind !== 'module').map(([sl, g]) => `${sl}:${g.def.name} ${g.max === Infinity ? '∞' : Math.round(100 * g.ammo / g.max) + '%'}`);
    const broken = Object.entries(me.parts).filter(([, p]) => p.hp <= 0).map(([k]) => k);
    DEATHS.push(`第 ${c.op} 場第 ${P.i + 1} 段${P.gapT > 0 ? '（空檔）' : ''}　${D?.cause === 'half' ? '總損傷' : D?.cause === 'torso' ? '軀幹' : D?.cause ?? '?'}　軀幹 ${Math.round(100 * me.parts.torso.hp / me.parts.torso.max)}%　壞掉 [${broken.join(',')}]　武器 ${guns.join('、')}　最後打中的 ${by?.loadout?.name ?? by?.preset?.name ?? by?.id ?? '?'}`);
  }
  if (!me.alive) { const k = `${c.op}-${P.gapT > 0 ? 'gap' + (P.i + 1) : P.i + 1}`; OPS.deathAt[k] = (OPS.deathAt[k] ?? 0) + 1; }
  OPS.phases += P.results.length; OPS.fails += P.fails; OPS.partial += P.results.filter(r => r.partial).length;
  for (const r of P.results) { const o = OPS.by[r.obj] ??= { n: 0, ok: 0 }; o.n++; if (r.ok) o.ok++; }
  return { win, failOut, timeout: me.alive && !win && !failOut, t, fails: P.fails, opFailed: opFailed(P), results: P.results, infos: killed.filter(i => i.team === 'enemy'), grunts: reds.filter(e => e.grunt && !e.alive).length, left: lifeK(me) };
}
const DEATHS = [];
// --calib 檔名（2026-12-07 難度額度）：每個目標記下照分波排的一輪部隊、實際生出來的各兵種台數、玩家失去的耐久（照最後打中的兵種分）→ 寫成 JSON 給 tools/sim/calib.mjs 算權重
const calKey = k => typeof k === 'string' ? k : k?.id ?? k?.name ?? '?';
const hpSum = m => Object.values(m.parts).reduce((a, q) => a + Math.max(0, q.hp), 0) + (m.shield?.hp > 0 ? m.shield.hp : 0);
const CAL = { on: !!args.calib, rows: [], cur: [], ph(c, P) {
  const i = Math.max(0, P.i), op = c.op;
  let r = this.cur.find(q => q.i === i);
  if (!r) { const ph = c.phases[i]; r = { op, i, obj: ph.obj, last: i === c.phases.length - 1, pass: ph.waves.flatMap(w => w.groups.flatMap(g => g.units.map(calKey))), sp: {}, loss: 0, by: {}, t: 0 }; this.cur.push(r); }
  return r;
} };
const OPS = { rep: 0, won: 0, repK: [], sup: 0, lifeAt: {}, deathAt: {}, phases: 0, fails: 0, partial: 0, by: {}, endFails: 0 };
// ---------- 換裝策略（src/theseus.js nextDress / nextStock / bestOffer，遊戲的自動駕駛用同一套）：差很多（耐久多一成半以上）就換；不要超重；剩下的好武器放庫存 ----------
const worth = T.worthOf;
function dress(R) {
  for (let mv, n = 0; n < 40 && (mv = T.nextDress(R)); n++) T.equip(R, mv.slot, mv.it);
  for (let it, n = 0; n < 10 && (it = T.nextStock(R)); n++) T.toStock(R, it);
}
const total = R => { let a = 0, b = 0; for (const s of T.PART_SLOTS) if (R.slots[s]) { a += worth(R.slots[s]); b += T.itemMax(R.slots[s]); } return a / b; };

// ---------- 一輪一輪打 ----------
const S = Array.from({ length: RULES.stages }, () => ({ n: 0, win: 0, t: 0, start: 0, end: 0, gain: 0, loot: 0, swaps: 0, orig: 0, after: 0, kills: {}, broke: 0, timeout: 0, torso: 0, aces: 0, salvN: 0, salvK: 0, salvLow: 0, need: 0, have: 0 }));
let full = 0, backups = 0, origEnd = 0, zero = 0;
const LAYS = args.layouts ? String(args.layouts).split(',') : null;
const BYL = {};   // --bylayout：每種市區骨架 × 王牌 / 小兵（目標）的勝率、失去耐久
const bylAdd = (c, a, b, f) => { const D = thMapDef(c.map); if (!D?.city) return; const k = `${LAYOUT_NAMES[layoutOf(D.seed)]}・${c.kind === 'ace' ? '王牌' : c.obj ?? '分波'}`, o = BYL[k] ??= { n: 0, win: 0, lost: 0, dead: 0, t: 0 }; o.n++; o.t += f.t; if (f.win) { o.win++; o.lost += a - b; } else if (!f.timeout) o.dead++; };
for (let run = 0; run < RUNS; run++) {
  Math.random = mulberry(SEED * 1000 + run);
  const R = T.newRun(args.vm ? { ...T.startLo(), backL: "vmissile", backR: "vmissile", ...(args.vm === "only" ? { armL: null, armR: null } : {}) } : undefined);
  for (R.stage = 1; R.stage <= RULES.stages; R.stage++) {
    const s = S[R.stage - 1], c = T.choices(R)[0];
    if (LAYS) { const D = thMapDef(c.map); if (D?.city && !LAYS.includes(layoutOf(D.seed))) { let sd = D.seed + 1; while (!LAYS.includes(layoutOf(sd))) sd++; c.map = thMapId('city', sd); } }   // --layouts canyon,forest：只打這幾種骨架
    T.choose(R, c); s.n++; s.start += total(R);
    const a0 = total(R), f = fight(R, c);
    s.t += f.t; if (f.timeout) s.timeout++;
    if (args.bylayout) bylAdd(c, a0, f.win ? total(R) : a0, f);
    if (f.failOut) OPS.endFails++;   // 目標失敗兩次：這一輪結束
    if (!f.win) break;
    R.fails += f.fails ?? 0;
    s.win++; s.end += total(R);
    for (const I of f.infos) for (const q of I.parts) if (q.id && T.PART_SLOTS.includes(q.slot)) { s.salvN++; s.salvK += Math.min(1, q.k); if (q.k < 0.2) s.salvLow++; }   // 王牌身上拿得到的部位剩幾成
    for (const I of f.infos) { s.aces++; s.kills[I.cause] = (s.kills[I.cause] ?? 0) + 1; if (I.parts.some(p => p.slot === 'torso')) s.torso++; }
    s.broke += T.PART_SLOTS.filter(k => R.slots[k]?.k === 0).length;
    const before = R.scrap, sw = R.swaps, g = T.harvest(R, f.infos, f.grunts, f.opFailed ? null : c.reward);
    if (R.offer.length) T.takeOffer(R, T.bestOffer(R).uid);   // 三選一：挑比身上最差的那個好最多的
    s.loot += g.items;
    dress(R);
    T.closePool(R);
    s.have += R.scrap; s.need += T.BUILD_SLOTS.reduce((a, k) => { const it = R.slots[k]; return it ? a + T.itemMax(it) * (1 - it.k) * (it.k <= 0 ? RULES.revive : 1) + (it.a != null ? (1 - it.a) * RULES.ammoFull : 0) : a; }, 0);   // 整備前：手上的廢料 vs 全部修好、補滿要多少
    s.gain += R.scrap - before; s.swaps += R.swaps - sw;
    T.autoFix(R);
    if (T.needBackup(R).length) { backups++; T.giveBackup(R); }
    s.orig += T.originalsLeft(R); s.after += total(R);
  }
  if (R.stage > RULES.stages) { full++; origEnd += T.originalsLeft(R); if (!T.originalsLeft(R)) zero++; }
}
const p = v => `${Math.round(100 * v)}%`;
console.log(`小兵戰同時在場最多 ${peak} 台`); if (!args.brief && OPS.phases) console.log(opLine());
if (args.bylayout) for (const k of Object.keys(BYL).sort()) { const o = BYL[k]; console.log(`${k.padEnd(12, '　')} ${o.n} 場　贏 ${Math.round(100 * o.win / o.n)}%　陣亡 ${o.dead}　贏的平均失去耐久 ${o.win ? Math.round(100 * o.lost / o.win) : '-'}%　${Math.round(o.t / o.n)} 秒`); }
function opLine() { return (DEATHS.length ? DEATHS.join(String.fromCharCode(10)) + String.fromCharCode(10) : '') + (OPS.phases ? `補給 ${OPS.sup} 次　信標打贏 ${OPS.won}・修了 ${OPS.rep}（修完剩 ${OPS.repK.length ? Math.round(100 * OPS.repK.reduce((a, b) => a + b, 0) / OPS.repK.length) : '-'}%）　陣亡在 ${JSON.stringify(OPS.deathAt)}　目標結束時剩 ${Object.entries(OPS.lifeAt).map(([k, L]) => `${k}:${Math.round(100 * L.reduce((a, b) => a + b, 0) / L.length)}%`).join(' ')}
` + `目標 ${OPS.phases} 個・失敗 ${OPS.fails}・車隊部分 ${OPS.partial}・失敗兩次出局 ${OPS.endFails} 輪　` + Object.entries(OPS.by).map(([k, o]) => `${k} ${o.ok}/${o.n}`).join(' ') : ''); }
if (CAL.on) { (await import('node:fs')).writeFileSync(String(args.calib), JSON.stringify(CAL.rows)); console.log(`calib: ${CAL.rows.length} 個目標 → ${args.calib}`); }
if (args.brief) { console.log(opLine()); console.log(`${args.tag ?? ''} 打完 ${full}/${RUNS}　迎擊 ${DEV_STATS.downed}（${DEV_STATS.rounds} 發）煙幕 ${DEV_STATS.smokes}　` + S.map((s, i) => `${{ ace: '王', op: '戰' }[T.STAGES[i].kind] ?? '兵'}${s.n ? p(s.win / s.n) : '-'}(${s.n ? Math.round(100 * s.start / s.n) : 0}→${s.win ? Math.round(100 * s.end / s.win) : 0})${s.timeout ? `時間到${s.timeout}` : ''}`).join(' ')); process.exit(0); }
console.log(`拼裝連戰・${RUNS} 輪（電腦開玩家機體）　拆零件 ${p(RULES.keep)}・復原 ×${RULES.revive}　打完 ${RULES.stages} 場 ${full} 輪（${p(full / RUNS)}）　備用零件 ${backups} 次`);
S.forEach((s, i) => {
  if (!s.n) return;
  const w = Math.max(1, s.win);
  console.log(`第 ${i + 1} 場（${{ ace: '王牌', op: '作戰' }[T.STAGES[i].kind] ?? '小兵'}）　${s.win}/${s.n} 勝（${p(s.win / s.n)}${s.timeout ? `，時間到 ${s.timeout}` : ''}）　${(s.t / s.n).toFixed(0)} 秒　總耐久：出擊 ${p(s.start / s.n)} → 打完 ${p(s.end / w)} → 整備後 ${p(s.after / w)}　壞 ${(s.broke / w).toFixed(1)} 個　可拿 ${(s.loot / w).toFixed(1)} 個　廢料 +${(s.gain / w).toFixed(0)}　換 ${(s.swaps / w).toFixed(1)} 個　原裝剩 ${(s.orig / w).toFixed(1)}　擊毀 ${JSON.stringify(s.kills)}　拿得到軀幹 ${p(s.torso / Math.max(1, s.aces))}　整備前廢料 ${(s.have / w).toFixed(0)} / 修滿要 ${(s.need / w).toFixed(0)}${s.salvN ? `　王牌部位剩 ${p(s.salvK / s.salvN)}（兩成以下 ${p(s.salvLow / s.salvN)}）` : ''}`);
});
if (args.vm) {   // --vm：玩家雙垂直飛彈，看每發落在哪（weapons.js VMSTAT）
  const R = VMSTAT.rows.filter(r => r.owner === 'player'), by = {}; console.log('玩家發射', JSON.stringify(FIRE));
  for (const r of R) { const k = r.grunt ? r.tgt : '王牌'; const o = by[k] ??= { n: 0, direct: 0, other: 0, wall: 0, ground: 0, spent: 0, dead: 0, miss: [], sp: [] }; o.n++; o[r.out]++; if (!r.alive) o.dead++; if (r.out === 'ground') { o.miss.push(r.miss); o.sp.push(r.sp); } }
  const P = (a, n) => `${Math.round(100 * a / Math.max(1, n))}%`.padStart(4), med = a => a.length ? a.sort((x, y) => x - y)[a.length >> 1].toFixed(1) : '-';
  console.log('\n垂直飛彈落點（玩家）');
  for (const [k, o] of Object.entries(by).sort((a, b) => b[1].n - a[1].n)) console.log(`  ${k.padEnd(8)} ${String(o.n).padStart(5)} 發　直擊 ${P(o.direct, o.n)}　打到別台 ${P(o.other, o.n)}　撞建築 ${P(o.wall, o.n)}　落地 ${P(o.ground, o.n)}（離目標中位 ${med(o.miss)} 格、目標速度中位 ${med(o.sp)}）　燃料用完 ${P(o.spent, o.n)}　目標落地前已死 ${P(o.dead, o.n)}`);
}
if (full) console.log(`打完的 ${full} 輪：原裝平均剩 ${(origEnd / full).toFixed(1)} 個，完全沒有原裝的 ${zero} 輪`);
process.exit(0);
