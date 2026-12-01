// ---------- 拼裝連戰模擬（無頭）：電腦開玩家機體，用簡單的策略打完整輪 ----------
// 用真的規則（src/theseus.js）和真的戰鬥；看每一場的勝率、出擊時的狀態、廢料、換了幾個零件、原裝剩幾個
// 只是參考：電腦不會為了想要的零件改變打法，也沒有自動鎖定
// 用法：node --import ./tools/sim/register.mjs tools/sim/theseus.mjs --headless [--runs 40] [--seed 1] [--keep 0.15] [--revive 2] [--junk 0.04] [--grunt 8] [--test]
//   --test：只跑規則測試（換裝、庫存、廢料、修理、備用零件…），不打
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const RUNS = +(args.runs ?? 40), SEED = +(args.seed ?? 1), DT = 1 / 60, MAX_T = 180;

const { G } = await import('../../src/core.js');
const { arenaMap, loadMap } = await import('../../src/arena.js');
const { ARENA_LAYOUT, resetBuildings, setLayout, updateBuildings } = await import('../../src/buildings.js');
const { hitMech, collideMechs, damagePart, lifeK, makeMech, mechs, onAceDestroyed, removeMech, setHalfBase } = await import('../../src/mech.js');
const { clearShots, makeGuns, updateShots } = await import('../../src/weapons.js');
const { AI, DIFFS, enemies, spawnEnemy, stepMech } = await import('../../src/ai.js');
const { BOOSTERS, CQ_ACES, GENERATORS, WEAPONS, computeSpec, gruntOf } = await import('../../src/parts.js');
const { updateStatus } = await import('../../src/status.js');
const { clearWrecks, updateWrecks } = await import('../../src/wreck.js');
const { updateDevices, clearDevices } = await import('../../src/devices.js');
const { updateParticles } = await import('../../src/fx.js');
const { applyHeavy } = await import('../../src/heavy.js');
const { TH_ARENA, theseusArena } = await import('../../src/blockgen.js');
const T = await import('../../src/theseus.js');
const { RULES } = T;
applyHeavy();
if (args.keep) RULES.keep = +args.keep;
if (args.revive) RULES.revive = +args.revive;
if (args.grunt) RULES.grunt = +args.grunt;
if (args.junk) RULES.junk = +args.junk;
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// --old：以前的場地（64×48）、撞牆會受傷
const MAP = args.old ? { ...arenaMap(), buildings: ARENA_LAYOUT, side: 26 } : theseusArena();
loadMap(MAP); setLayout(MAP.buildings);
const C = { accent: 0x2255ff, glow: 0x88aaff };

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
    check('收穫：手臂掉了，武器還拿得到；受損的照剩下的耐久', has('wpn', 'autocannon') && has('wpn', 'shield') && !R.pool.some(it => it.kind === 'torso') && near(R.pool.find(it => it.kind === 'legs').k, 0.5));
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
  { // 對手
    const R = T.newRun(); let ok = true;
    for (R.stage = 1; R.stage <= RULES.stages; R.stage++) { const c = T.choices(R), names = c.flatMap(x => x.aces.map(p => p.name)); if (c.length !== 2 || new Set(names).size !== names.length || c.some(x => !x.aces.length || !DIFFS[x.diff])) ok = false; T.choose(R, c[0]); }
    check('每場兩組不同的對手', ok, R.used.join('、'));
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
    const m = build(R);
    check('　裝上就有效：儲備、回復、重量、滑行、耗能', b0.energy === 100 && b0.spec.total === 26 && m.energy === 140 && m.spec.energyRegen === 22 && m.spec.total === 28 && m.spec.drain === 56 && m.spec.glide.speed > b0.spec.glide.speed * 1.2, `總重 ${b0.spec.total} → ${m.spec.total}`);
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
    R.scrap = 130; check('　付錢就直接修到滿、恢復正常', T.repair(R, 'gen') && T.repair(R, 'jet') && near(R.scrap, 10) && R.slots.gen.k === 1 && build(R).energy === 140 && build(R).spec.boost === 1 && T.usable(R, 'wpnL'));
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
    check('紀錄只有視角、過了幾關、路線、最初和最後的構成', Object.keys(r).sort().join() === 'cleared,first,last,route,v,view' && r.view === 'turn');
    check('　過了 1 關；路線包含最後輸掉的那一場', r.cleared === 1 && r.route.length === 2 && r.route[0].aces.join() === c1.aces.map(p => p.name).join() && r.route[1].stage === 2 && r.route[1].aces.join() === c2.aces.map(p => p.name).join());
    check('　最初的構成不會被後來的換裝改到；最後的記得來源', JSON.stringify(r.first) === first && r.first.gen.id === 'std' && r.first.head.from === null && r.last.head.from?.name === '前線修理機' && r.last.head.from.stage === 1 && r.last.head.id === 'dome');
    // 存檔：壞資料略過、最多 50 筆、最新的在前面、存不進去不會出錯
    const { loadRecords, saveRecord } = await import('../../src/threcords.js');
    const box = {}, old = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: k => box[k] ?? null, setItem: (k, v) => { box[k] = v; } } });
    for (let i = 0; i < 55; i++) saveRecord({ ...r, cleared: i });
    const L = loadRecords(), key = Object.keys(box)[0];
    check('存檔：最新的在前面、最多 50 筆', L.length === 50 && L[0].cleared === 54 && key.startsWith('bricksalvage.'));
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
  { // 場地：點對稱、建築之間和外牆留得夠寬、出發點是空的、每次一樣
    const A = theseusArena(), { W, H, gap, edge, side } = TH_ARENA, B = A.buildings, area = B.reduce((s, b) => s + b[2] * b[3], 0);
    const has = ([c, r, w, h]) => B.some(b => b[0] === c && b[1] === r && b[2] === w && b[3] === h);
    const tight = B.filter((a, i) => B.some((b, j) => j > i && Math.max(a[0] - b[0] - b[2], b[0] - a[0] - a[2], a[1] - b[1] - b[3], b[1] - a[1] - a[3]) < gap));
    check('場地大小、點對稱', A.W === 112 && A.H === 84 && B.every(([c, r, w, h]) => has([W - c - w, H - r - h, w, h])) && A.grid.every((row, r) => row.every((t, c) => t === A.grid[H - 1 - r][W - 1 - c])), `${W}×${H}、建築 ${B.length} 棟（${(100 * area / W / H).toFixed(1)}%）`);
    check('建築之間和外牆都夠寬', !tight.length && B.every(([c, r, w, h]) => c > edge && r > edge && c + w < W - edge && r + h < H - edge), `太近 ${tight.length} 棟`);
    check('出發點附近是空的', [-1, 1].every(s => B.every(([c, r, w, h]) => { const x = s * side + W / 2, y = H / 2; return c + w <= x - 7 || c >= x + 7 || r + h <= y - 11 || r >= y + 11; })));
    check('每次都是同一張', JSON.stringify(A) === JSON.stringify(theseusArena()));
  }
  console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
  return fail;
}
if (args.test) process.exit(await rulesTest() ? 1 : 0);

// ---------- 打一場 ----------
let killed = [];
onAceDestroyed(i => { killed.push(i); });
function fight(R, c) {
  for (const m of mechs.slice()) removeMech(m);
  enemies.length = 0;
  clearShots(); clearWrecks(); clearDevices(); resetBuildings();
  G.now = 0; G.paused = false; G.slowMo = 0; G.hitStop = 0; G.noKillCam = true; G.noCrashDmg = !args.old; killed = [];
  AI.passive = false; AI.sandbox = false; AI.diff = DIFFS.hard;
  const dummy = { x: 0, z: 0, alive: true, team: 'none' }, D = DIFFS[c.diff];
  const me = spawnEnemy(dummy, T.loadoutOf(R), { x: -MAP.side, z: 0 }, { team: 'player', diff: DIFFS.hard, noDrop: true });
  setHalfBase(me);
  const reds = c.aces.map((P, i) => { const e = spawnEnemy(me, P, { x: MAP.side, z: (i - (c.aces.length - 1) / 2) * 8 }, { team: 'enemy', diff: D, noDrop: true }); setHalfBase(e); return e; });
  c.grunts.forEach((k, i) => reds.push(spawnEnemy(me, gruntOf(k), { x: MAP.side - 4, z: (i - (c.grunts.length - 1) / 2) * 5 + 2 }, { team: 'enemy', diff: D, noDrop: true, grunt: true })));
  const all = [me, ...reds];
  let t = 0;
  while (t < MAX_T && me.alive && reds.some(e => e.alive)) {
    G.now += DT; t += DT;
    for (const e of all) {
      if (!e.alive) continue;
      let near = null, bd = Infinity;
      if (e === me) { for (const o of reds) if (o.alive) { const d = Math.hypot(o.x - e.x, o.z - e.z); if (d < bd) { bd = d; near = o; } } } else near = me;
      if (near) { e.foe = near; stepMech(e, DT, near); }
    }
    collideMechs(); updateShots(DT);
    for (const m of mechs.slice()) updateStatus(m, DT);
    updateWrecks(DT, DT); updateBuildings(DT); updateDevices(DT); updateParticles(DT);
  }
  const win = me.alive && !reds.some(e => e.alive);
  if (win) T.readBack(R, me);
  return { win, timeout: me.alive && !win, t, infos: killed.filter(i => i.team === 'enemy'), grunts: reds.filter(e => e.grunt && !e.alive).length, left: lifeK(me) };
}
// ---------- 換裝策略：差很多（耐久多一成半以上）就換；不要超重；剩下的好武器放庫存 ----------
const worth = it => it ? it.k * T.itemMax(it) : 0;
const over = R => { const s = computeSpec(T.loadoutOf(R)); return s.loadK > 1.05 || s.armOver || s.backOver; };
function dress(R) {
  for (const slot of T.ALL_SLOTS) {
    const cur = R.slots[slot], cand = R.pool.filter(it => T.fits(R, slot, it)).sort((a, b) => (T.isGear(a) ? 0 : worth(b) - worth(a)))[0];
    if (!cand) continue;
    const better = T.isGear(cand) ? !cur : !cur || worth(cand) > worth(cur) + T.itemMax(cand) * 0.15 || T.isWeapon(cand) && cur.a === 0 && (cand.a ?? 1) > 0.3;
    if (!better || cand.k <= 0) continue;
    const was = over(R);
    T.equip(R, slot, cand);
    if (!was && over(R)) { if (cur) T.equip(R, slot, cur); else T.unequip(R, slot); R.swaps -= cur ? 2 : 1; }
  }
  for (const it of R.pool.filter(T.stockable).filter(T.isWeapon).sort((a, b) => worth(b) - worth(a))) T.toStock(R, it);
}
const total = R => { let a = 0, b = 0; for (const s of T.PART_SLOTS) if (R.slots[s]) { a += worth(R.slots[s]); b += T.itemMax(R.slots[s]); } return a / b; };

// ---------- 一輪一輪打 ----------
const S = Array.from({ length: RULES.stages }, () => ({ n: 0, win: 0, t: 0, start: 0, end: 0, gain: 0, loot: 0, swaps: 0, orig: 0, after: 0, kills: {}, broke: 0, timeout: 0, torso: 0, aces: 0 }));
let full = 0, backups = 0, origEnd = 0, zero = 0;
for (let run = 0; run < RUNS; run++) {
  Math.random = mulberry(SEED * 1000 + run);
  const R = T.newRun();
  for (R.stage = 1; R.stage <= RULES.stages; R.stage++) {
    const s = S[R.stage - 1], c = T.choices(R)[0];
    T.choose(R, c); s.n++; s.start += total(R);
    const f = fight(R, c);
    s.t += f.t; if (f.timeout) s.timeout++;
    if (!f.win) break;
    s.win++; s.end += total(R);
    for (const I of f.infos) { s.aces++; s.kills[I.cause] = (s.kills[I.cause] ?? 0) + 1; if (I.parts.some(p => p.slot === 'torso')) s.torso++; }
    s.broke += T.PART_SLOTS.filter(k => R.slots[k]?.k === 0).length;
    const before = R.scrap, sw = R.swaps, g = T.harvest(R, f.infos, f.grunts);
    s.loot += g.items;
    dress(R);
    T.closePool(R);
    s.gain += R.scrap - before; s.swaps += R.swaps - sw;
    T.autoFix(R);
    if (T.needBackup(R).length) { backups++; T.giveBackup(R); }
    s.orig += T.originalsLeft(R); s.after += total(R);
  }
  if (R.stage > RULES.stages) { full++; origEnd += T.originalsLeft(R); if (!T.originalsLeft(R)) zero++; }
}
const p = v => `${Math.round(100 * v)}%`;
console.log(`拼裝連戰・${RUNS} 輪（電腦開玩家機體）　拆零件 ${p(RULES.keep)}・復原 ×${RULES.revive}　打完五場 ${full} 輪（${p(full / RUNS)}）　備用零件 ${backups} 次`);
S.forEach((s, i) => {
  if (!s.n) return;
  const w = Math.max(1, s.win);
  console.log(`第 ${i + 1} 場　${s.win}/${s.n} 勝（${p(s.win / s.n)}${s.timeout ? `，時間到 ${s.timeout}` : ''}）　${(s.t / s.n).toFixed(0)} 秒　總耐久：出擊 ${p(s.start / s.n)} → 打完 ${p(s.end / w)} → 整備後 ${p(s.after / w)}　壞 ${(s.broke / w).toFixed(1)} 個　可拿 ${(s.loot / w).toFixed(1)} 個　廢料 +${(s.gain / w).toFixed(0)}　換 ${(s.swaps / w).toFixed(1)} 個　原裝剩 ${(s.orig / w).toFixed(1)}　擊毀 ${JSON.stringify(s.kills)}　拿得到軀幹 ${p(s.torso / Math.max(1, s.aces))}`);
});
if (full) console.log(`打完的 ${full} 輪：原裝平均剩 ${(origEnd / full).toFixed(1)} 個，完全沒有原裝的 ${zero} 輪`);
process.exit(0);
