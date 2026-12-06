// ---------- 關卡資料（無頭）：拆開量波數、台數、強度、陣型、地形、小隊、王牌、零件各自的影響 ----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/stagelab.mjs --headless --exp 實驗 [--n 60] [--seed 1] [--ai default] [--json 檔名]
//   實驗：base（STAGES 每一關）、size、power、tier、form、terrain、squad、ace、part（每種零件換到開場機上）、custom（--file 檔名：自己寫的候選關卡，格式看 EXP.custom）
//   戰鬥規則跟拼裝連戰一樣（地圖、分波、補彈、過半擊毀、撞牆不扣血）；我方 = 滿耐久的開場機（part 實驗換一個零件）
//   駕駛：會用新規格的駕駛（src/pilot.js）；--ai default = 內建 AI
//   失去耐久 = 打完（或被擊毀時）少了幾成；過半就會被擊毀 → 輸的場次大約是 50%。同一個實驗裡每一組設定用同一串種子
import { readFileSync, writeFileSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const { G } = await import('../../src/core.js');
const { isSolid, loadMap } = await import('../../src/arena.js');
const { resetBuildings, setLayout, updateBuildings } = await import('../../src/buildings.js');
const { collideMechs, lifeK, makeMech, mechs, removeMech, setHalfBase } = await import('../../src/mech.js');
const { makeGuns } = await import('../../src/weapons.js');
const { clearShots, updateShots } = await import('../../src/weapons.js');
const { AI, DIFFS, enemies, spawnEnemy, stepMech, takeOver } = await import('../../src/ai.js');
const { ARMS, BOOSTERS, CORES, CQ_ACES, GENERATORS, HEADS, LEGS, SQUADS, WEAPONS, computeSpec, gruntOf } = await import('../../src/parts.js');
const { updateStatus } = await import('../../src/status.js');
const { clearWrecks, updateWrecks } = await import('../../src/wreck.js');
const { updateDevices, clearDevices } = await import('../../src/devices.js');
const { updateParticles } = await import('../../src/fx.js');
const { applySwarm, applyHeavy, packUnits } = await import('../../src/heavy.js');
const { TH_MAPS, TH_TERRAINS, TH_WAVE_MAPS, thMapId, theseusMap } = await import('../../src/blockgen.js');
// 2026-12-06 起每一關的地圖是隨機種子產生的：這裡每個地形輪流用 8 個固定種子（k % 8），結果可以重現
const mapOf = (key, k) => thMapId(key, 100 + (k % 8));
const { FORCES, FORMS, groupSpots, makeWaves, resupply, startWaves, stepWaves, waveDiff, waveUnits } = await import('../../src/thwaves.js');
const { setPilot } = await import('../../src/pilot.js');
const T = await import('../../src/theseus.js');
const { inCombatZone, setCombatZone, updateCombatZone } = await import('../../src/combatzone.js');
const { OBJ, objEnemyPost, objPost, startObjective, stepObjective } = await import('../../src/objectives.js');
// --objset capT=14,gap=15：試目標戰的數值（objectives.js OBJ）
if (args.objset) for (const kv of String(args.objset).split(',')) { const [k, v] = kv.split('='); if (k in OBJ) OBJ[k] = +v; }
const NOBODY = { x: 0, z: 0, vx: 0, vz: 0, alive: false, team: 'none', r: 1 };
if (args.short) (await import('../../src/parts.js')).BAL.longRange = false;   // --short：原本的交戰距離（2026-12-06 拉長試玩之前）
// --veh intervalK=2,hpK=0.5,errK=1.6,on=0：戰鬥載具（heavy.js HEAVY.vehicles）的數值
if (args.veh) { const { HEAVY } = await import('../../src/heavy.js'); for (const kv of String(args.veh).split(',')) { const [k, v] = kv.split('='); HEAVY.vehicles[k] = k === 'on' ? v !== '0' : +v; } }
applyHeavy(); applySwarm();   // 拼裝連戰的弱小兵海（2026-12-05）
// --swarm 組名 [--aces keep|last|one]：弱小兵海實驗（tools/sim/patches/swarm.mjs）
if (args.swarm) (await import('./patches/swarm.mjs')).applySwarm(args.swarm, args.aces ?? 'keep', { STAGES: T.STAGES });

const N = +(args.n ?? 60), SEED = +(args.seed ?? 1), DT = 1 / 60, MAX_T = 240;
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function openAt(x, z) { if (!inCombatZone(x, z)) return false; for (const a of [-1.2, 0, 1.2]) for (const b of [-1.2, 0, 1.2]) if (isSolid(x + a, z + b)) return false; return true; }
let mapNow = null;
const BASE = T.loadoutOf(T.newRun());

// 打一場：c = { map, waves | aces + grunts, diff }（跟 tools/sim/theseus.mjs 的 fight 一樣）
function fight(c, lo, seed) {
  Math.random = mulberry(seed);
  for (const m of mechs.slice()) removeMech(m);
  enemies.length = 0; clearShots(); clearWrecks(); clearDevices();
  const MAP = theseusMap(c.map);
  if (mapNow !== c.map) { mapNow = c.map; loadMap(MAP); setLayout(MAP.buildings, MAP.rocks, !!MAP.city); setCombatZone(MAP.combat ?? null); }
  resetBuildings();
  G.now = 0; G.paused = false; G.slowMo = 0; G.hitStop = 0; G.noKillCam = true; G.noCrashDmg = true;
  AI.passive = false; AI.sandbox = false; AI.diff = DIFFS.hard; AI.onEnemyDeath = null;
  // 市區的小兵戰 = 目標戰（objectives.js）：c.obj，沒給就用 --obj（預設 capture；--obj none = 照分波清完）
  const list = typeof c.waves === 'function' ? c.waves() : c.waves, obj = c.obj ?? (MAP.city && list && !c.aces?.length && args.obj !== 'none' ? (args.obj ?? 'capture') : null);
  const W = list && !obj ? startWaves(list) : null, D = c.diff, dummy = { x: 0, z: 0, alive: true, team: 'none' };
  // --me auto：跟遊戲的自動駕駛一樣（main.js spawnPlayer 做出玩家機體 → ai.js takeOver + pilot.js）；預設 = spawnEnemy 做出來的我方
  const at = (W || obj) && !c.aces?.length && MAP.start ? { ...MAP.start } : { x: W && !c.aces?.length ? 0 : -MAP.side, z: 0 };
  const me = args.me === 'auto' ? (() => { const m = makeMech({ team: 'player', colors: { accent: 0, glow: 0 }, loadout: lo, ...at, yaw: Math.PI / 2 }); m.isPlayer = true; m.guns = makeGuns(lo); m.dmgMul = 1; m.rateMul = 1; m.lockMul = 1; takeOver(m); return m; })()
    : spawnEnemy(dummy, lo, at, { team: 'player', diff: DIFFS.hard, noDrop: true });
  setHalfBase(me);
  if (args.ai !== 'default') setPilot(me);
  if (args.olddodge === 'me' || args.olddodge === 'all') me.oldDodge = true;   // --olddodge me / foe / all：哪一邊的內建 AI 用 2026-12-03 以前的閃避
  const base = me.halfBase, reds = [];
  (c.aces ?? []).forEach((P, i) => { const e = spawnEnemy(me, P, { x: MAP.side, z: (i - (c.aces.length - 1) / 2) * 8 }, { team: 'enemy', diff: D, noDrop: true }); setHalfBase(e); if (args.olddodge === 'foe' || args.olddodge === 'all') e.oldDodge = true; reds.push(e); });
  (c.grunts ?? []).forEach((k, i) => reds.push(spawnEnemy(me, gruntOf(k), { x: MAP.side - 4, z: (i - (c.grunts.length - 1) / 2) * 5 + 2 }, { team: 'enemy', diff: D, noDrop: true, grunt: true })));
  const spawn = (g, used) => {
    const pts = groupSpots(me, g, openAt, used), S = { wave: true, hunt: true, awake: true, members: [], x: pts[0]?.x, z: pts[0]?.z };
    pts.forEach((p, i) => { const e = spawnEnemy(me, gruntOf(g.units[i]), p, { team: 'enemy', diff: c.gruntDiff ?? D, noDrop: true, grunt: true }); e.squad = S; S.members.push(e); reds.push(e); });
    return pts.length;
  };
  const O = obj ? startObjective(obj, MAP, me, list) : null, post = O ? e => objPost(O, e, reds) : null;
  const ospawn = (k, p) => { const e = spawnEnemy(me, typeof k === 'string' ? gruntOf(k) : k, p, { team: 'enemy', diff: c.gruntDiff ?? D, noDrop: true, grunt: !k.elite }); reds.push(e); return e; };
  let t = 0, peak = 0;
  while (t < MAX_T * (O ? 1.5 : 1) && me.alive && (O ? !O.done : reds.some(e => e.alive) || W && !W.done)) {
    G.now += DT; t += DT;
    if (O) { stepObjective(O, DT, { me, foes: reds, spawn: ospawn, remove: e => removeMech(e) }); O.events.length = 0; }
    if (W && t >= (c.delay ?? 0)) stepWaves(W, DT, reds.filter(e => e.alive && e.squad?.wave).length, spawn);   // 王牌 + 增援：波次只看小兵剩幾台
    for (const e of reds) if (e.alive) resupply(e);
    peak = Math.max(peak, reds.filter(e => e.alive).length);
    for (const e of [me, ...reds]) {
      if (!e.alive && !e.fall) continue;
      let near = null, bd = Infinity;
      if (e === me) { for (const o of reds) if (o.alive) { const d = Math.hypot(o.x - e.x, o.z - e.z); if (d < bd) { bd = d; near = o; } } } else near = me;
      if (near) { e.foe = near; stepMech(e, DT, near, e === me ? post : O?.convoy ? q => objEnemyPost(O, q) : null); }
      else if (e === me && post) stepMech(e, DT, NOBODY, post);
    }
    collideMechs(); updateCombatZone(DT, mechs, null); updateShots(DT);
    for (const m of mechs.slice()) updateStatus(m, DT);
    updateWrecks(DT, DT); updateBuildings(DT); updateDevices(DT); updateParticles(DT);
  }
  const win = me.alive && (O ? O.done : !reds.some(e => e.alive) && (!W || W.done));
  const hp = Object.values(me.parts).reduce((a, q) => a + Math.max(0, q.hp), 0), broke = Object.values(me.parts).filter(q => q.broken).length;
  const ammo = Object.values(me.guns).filter(g => Number.isFinite(g.max) && g.max > 0).map(g => 1 - g.ammo / g.max);
  return { win: win ? 1 : 0, loss: Math.min(1, 1 - hp / base), t, broke, timeout: me.alive && !win ? 1 : 0, n: list && !O ? waveUnits(list) : reds.length, ammo: ammo.length ? ammo.reduce((a, b) => a + b, 0) / ammo.length : 0, peak, kills: reds.filter(e => !e.alive).length };
}
const WMAPS = TH_WAVE_MAPS, FKEYS = Object.keys(FORCES);
const rows = [];
// 一組設定打 N 場（每一場換地圖和部隊：make(k) 給這一場的設定）
function run(group, label, make, lo = BASE) {
  const R = Array.from({ length: N }, (_, k) => fight(make(k), lo, SEED * 100003 + k * 7919));
  const m = f => R.reduce((a, r) => a + f(r), 0) / N, L = m(r => r.loss), sd = Math.sqrt(m(r => (r.loss - L) ** 2));
  const o = { group, label, n: N, win: m(r => r.win), loss: L, se: sd / Math.sqrt(N), t: m(r => r.t), units: m(r => r.n), broke: m(r => r.broke), ammo: m(r => r.ammo), peak: m(r => r.peak), kpm: m(r => r.kills) / m(r => r.t) * 60, timeout: R.filter(r => r.timeout).length };
  rows.push(o);
  console.log(`${label.padEnd(22, '　')}　贏 ${(100 * o.win).toFixed(0).padStart(3)}%　失去耐久 ${(100 * L).toFixed(1).padStart(4)}% ±${(196 * o.se).toFixed(1)}　${o.t.toFixed(0)} 秒　敵人 ${o.units.toFixed(1)}　壞 ${o.broke.toFixed(2)}　彈藥用掉 ${(100 * o.ammo).toFixed(0)}%　同時最多 ${o.peak.toFixed(1)} 台　每分鐘擊毀 ${o.kpm.toFixed(1)}${o.timeout ? `　時間到 ${o.timeout}` : ''}`);
  return o;
}
// 標準小兵戰：第 2 階小隊、4 波 × 2～3 台、強度 15%，地圖和部隊輪流
const STD = { tier: 2, waves: 4, size: [2, 3] }, P0 = 0.15;
const waves = (spec = STD, power = P0, o = {}) => k => { const f = o.force ?? FKEYS[k % 3]; return { map: o.map ?? mapOf(WMAPS[(k * 5 + (k / 3 | 0)) % WMAPS.length], k), diff: waveDiff(DIFFS, power), waves: () => makeWaves(spec, f) }; };
const withForm = (form, spec) => k => { const c = waves()(k); return { ...c, waves: () => { const old = FORCES.mixed.forms; FORCES.mixed.forms = [form]; const W = makeWaves(spec, 'mixed'); FORCES.mixed.forms = old; return W; } }; };

const EXP = {
  base() { T.STAGES.forEach((S, i) => run('base', `第 ${i + 1} 關（${S.kind === 'ace' ? '王牌' : '小兵'}）`, k => {
    if (S.kind === 'waves') return waves(S, S.power)(k);
    const L = CQ_ACES.filter(p => S.tiers.includes(p.tier)), a = [L[k % L.length]]; if (S.aces > 1) a.push(L[(k * 3 + 1) % L.length] === a[0] ? L[(k + 1) % L.length] : L[(k * 3 + 1) % L.length]);
    return { map: mapOf('ace', k), diff: DIFFS[S.diff], aces: a, grunts: Array.from({ length: S.grunts }, (_, i) => ['scout', 'trooper', 'brawler', 'marksman'][(k % 3 + i) % 4]) };
  })); },
  size() { for (const w of [3, 4, 5, 6, 7]) run('waves', `${w} 波 × 2～3 台`, waves({ ...STD, waves: w })); for (const z of [[2, 2], [2, 3], [3, 3], [3, 4], [4, 4], [4, 5]]) run('size', `4 波 × ${z.join('～')} 台`, waves({ ...STD, size: z }));
    for (const [w, z] of [[2, [6, 6]], [3, [4, 4]], [4, [3, 3]], [6, [2, 2]]]) run('same12', `同樣 12 台：${w} 波 × ${z[0]} 台`, k => ({ ...waves({ ...STD, waves: w, size: z }, P0, { force: 'mixed' })(k) })); },
  power() { for (const p of [0, 0.15, 0.3, 0.5, 0.75, 1]) run('power', `強度 ${Math.round(100 * p)}%`, waves(STD, p)); for (const t of [1, 2, 3]) run('tier', `第 ${t} 階小隊`, waves({ ...STD, tier: t })); },
  form() { for (const f of Object.keys(FORMS)) run('form', `${FORMS[f].name}（每波 3 台）`, withForm(f, { tier: 2, waves: 4, size: [3, 3] })); },
  // 市區目標戰：每種部隊、第 1 / 5 / 8 關的強度（--obj 指定目標）；比較：同一張市區照分波清完（--obj none）
  obj() { for (const s of [T.STAGES[0], T.STAGES[4], T.STAGES[7]]) for (const f of FKEYS) run('obj', `${args.obj ?? 'capture'}・${FORCES[f].name}・強度 ${Math.round(s.power * 100)}%`, k => waves(s, s.power, { force: f, map: mapOf('city', k) })(k)); },
  terrain() { for (const t of ['cover', 'chasm', 'mixed', 'city']) for (const f of FKEYS) run('terrain', `${TH_TERRAINS[t]}・${FORCES[f].name}`, k => waves(STD, P0, { force: f, map: mapOf(t, k) })(k)); },
  squad() { for (const s of Object.keys(SQUADS).filter(s => !SQUADS[s].sealed && !SQUADS[s].hold)) { const U = packUnits(SQUADS, s); run('squad', `${SQUADS[s].name}（${U.map(u => gruntOf(u).name + (u.endsWith('*') ? '★' : '')).join('、')}）`, k => ({ map: WMAPS[k % WMAPS.length], diff: waveDiff(DIFFS, P0), waves: [0, 2, 4].map(a => ({ form: 'front', base: a + k, groups: [{ squad: s, units: U, a: a + k, t: 0 }] })) })); } },
  ace() { for (const P of CQ_ACES) for (const d of ['easy', 'normal']) run('ace', `${P.name}（第 ${P.tier} 階・${DIFFS[d].name}）`, k => ({ map: mapOf('ace', k), diff: DIFFS[d], aces: [P], grunts: [] })); },
  // 每種零件換到開場機上（全新的），打標準小兵戰；基準 = 開場機
  part() {
    run('part', '開場機（基準）', waves());
    const w = (mount, skip = []) => [...new Set(CQ_ACES.flatMap(p => mount === 'arm' ? [p.armL, p.armR] : [p.backL, p.backR]))].filter(id => id && !skip.includes(id) && WEAPONS[id].kind !== 'module');
    const put = (kind, name, o) => { const lo = { ...BASE, ...o }, S = computeSpec(lo); run('part', `${kind}：${name}${S.loadK > 1 ? '（超重）' : S.armOver ? '（手臂超重）' : S.backOver ? '（背部超重）' : ''}`, waves(), lo); };
    for (const id of Object.keys(HEADS)) if (id !== BASE.head) put('頭', HEADS[id].name, { head: id });
    for (const id of Object.keys(CORES)) if (id !== BASE.core) put('軀幹', CORES[id].name, { core: id });
    for (const id of Object.keys(ARMS)) if (id !== 'std') put('兩手臂', ARMS[id].name, { limbL: id, limbR: id });
    for (const id of Object.keys(LEGS)) if (id !== BASE.legs) put('腳', LEGS[id].name, { legs: id });
    for (const id of Object.keys(GENERATORS)) if (id !== 'std') put('發電機', GENERATORS[id].name, { gen: id });
    for (const id of Object.keys(BOOSTERS)) if (id !== 'std') put('噴射器', BOOSTERS[id].name, { jet: id });
    for (const id of w('arm', [BASE.armL])) put('左手', WEAPONS[id].name, { armL: id });
    for (const id of w('back')) put('右背', WEAPONS[id].name, { backR: id });
  },
};
// 候選關卡：[{ label, power 小兵強度, waves 幾波, forms: [陣型], pool: [[兵種], …]（每一批輪流拿一組）, maps: [地圖],
//   aces: [王牌名字]（每場輪流）, pick 一次幾台, diff 王牌難度, delay 有王牌時增援晚幾秒開始 }]；沒有 pool 就用 tier + size（跟 STAGES 一樣）+ force
EXP.custom = () => {
  for (const C of JSON.parse(readFileSync(args.file, 'utf8'))) {
    const L = (C.aces ?? []).map(n => CQ_ACES.find(P => P.name === n) ?? (() => { throw new Error('沒有這台王牌：' + n); })()), maps = C.maps ?? (L.length ? ['ace'] : WMAPS);
    const build = () => {
      if (!C.pool) return makeWaves(C, C.force ?? FKEYS[Math.floor(Math.random() * FKEYS.length)]);
      let base = Math.random() * Math.PI * 2, n = 0;
      return Array.from({ length: C.waves }, (_, w) => {
        const form = C.forms[w % C.forms.length];
        base += 1.1 + Math.random() * 4.1;
        return { form, base, groups: FORMS[form].groups.map(([deg, t]) => ({ squad: 'custom', units: C.pool[n++ % C.pool.length], a: base + deg * Math.PI / 180, t })) };
      });
    };
    const G2 = waveDiff(DIFFS, C.power ?? 0);
    run('custom', C.label, k => ({ map: maps[k % maps.length], delay: L.length ? C.delay ?? 8 : 0, gruntDiff: G2, diff: L.length ? DIFFS[C.diff ?? 'normal'] : G2,
      aces: L.length ? Array.from({ length: C.pick ?? 1 }, (_, i) => L[(k + i * (1 + (k / L.length | 0) % (L.length - 1))) % L.length]) : [], waves: C.waves ? build : null }));
  }
};
if (!EXP[args.exp]) { console.log(`--exp 要是：${Object.keys(EXP).join('、')}`); process.exit(1); }
EXP[args.exp]();
{ const S = (await import('../../src/ai.js')).AI.enterStats; if (S) console.log(`從場邊開進來：${S.in} 台開到、${S.warp} 台被擋住（6 秒後直接放到入口）、平均 ${(S.t / Math.max(1, S.in + S.warp)).toFixed(1)} 秒`); }
if (args.json) writeFileSync(args.json, JSON.stringify(rows));
process.exit(0);
