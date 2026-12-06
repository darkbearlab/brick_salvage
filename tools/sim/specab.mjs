// ---------- 新舊規格對比（無頭）：同一台王牌打同樣的雜魚包，王牌換規格、敵人固定 ----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/specab.mjs --headless [--n 20] [--seed 1] [--ace new|old|accel|glide|pilot] [--foe old|new] [--lo 觀戰|開場|王牌] [--gen / --jet 換發電機、噴射器（舊規格不吃）] [--json 檔名]
//   規則跟觀戰「王牌 vs 雜魚包」一樣：bigArena、遠征的新數值（heavy.js）、內建王牌 AI（強敵）、三個小隊一次上一隊；每場最長 MAX_T 秒（時間到算輸）
//   --ace：old 舊規格（src/legacy.js：分出專案時的移動和短衝）、new 現在的規格、pilot 現在的規格 + 會用新能力的駕駛（src/pilot.js）
//   --foe：敵人的移動規格。雜魚本來就不能推進，只差起步 / 剎車
//   每一場的亂數種子只看「第幾組雜魚、第幾台王牌、第幾場」→ 換規格時對到同一組條件（打起來之後走向還是會不同）
// 部位破壞的規則（只套在王牌；雜魚一條血不受影響）：
//   --parts split 現在的（預設）、merged 手上的武器併回手臂（= 拆分前 9c723f1 的規則：武器的方塊算手臂、手臂壞了武器一起沒、盾破了手臂也沒）、wpn2 / wpn4 手上的槍耐久 ×2 / ×4、
//           keepguns 部位照樣會壞，但槍還是能用（盾牌、模組照舊）
//   --half 總耐久過半擊毀（拼裝連戰的規則；觀戰「王牌 vs 雜魚包」平常沒有）
//   --log：每一場多記什麼時候壞了哪個部位、輸的原因、各部位吃了多少傷害、打出多少傷害（寫進 --json）。紀錄不會動到亂數，結果一樣
//   --reseed：王牌用固定的亂數生出來，之後再重設（每個部位生出來會用掉一個亂數，AI 一開始的狀態也會跟著錯開；部位數不同的版本要這樣才能逐場比）
//   --brain <名字>：王牌改由大腦控制（src/brains/<名字>.js 或 .js 檔路徑；介面見 BRAINS.md），配 --ace new / old 決定規格；目標用大腦選的（act.target）
// --check：只印每一場的結果（打贏了沒、幾秒、剩多少耐久），拿去跟分出專案時的程式碼（fca11e3，放同一個檔案進去跑）比，要完全一樣
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const { G } = await import('../../src/core.js');
const { loadMap, spreadPack } = await import('../../src/arena.js');
const { resetBuildings, setLayout, updateBuildings } = await import('../../src/buildings.js');
const { collideMechs, mechs, removeMech, setHalfBase, slotBroken, GLIDE } = await import('../../src/mech.js');
const { clearShots, updateShots } = await import('../../src/weapons.js');
const { AI, AI_TUNE, DIFFS, clearEnemies, enemies, spawnEnemy, stepMech } = await import('../../src/ai.js');
const { CQ_ACES, NEW_ACES, SQUADS, gruntOf } = await import('../../src/parts.js');
const { updateStatus } = await import('../../src/status.js');
const { clearWrecks, updateWrecks } = await import('../../src/wreck.js');
const { updateDevices, clearDevices } = await import('../../src/devices.js');
const { updateParticles } = await import('../../src/fx.js');
const { applyHeavy, packUnits } = await import('../../src/heavy.js');
const { bigArena } = await import('../../src/blockgen.js');
const { CL, logStart } = await import('../../src/combatlog.js');
const useLegacy = await import('../../src/legacy.js').then(m => m.useLegacy, () => null);   // 分出專案時的程式碼沒有這個檔案：全部本來就是舊規格
const { attachBrain, brainFoe } = await import('../../src/brainapi.js');
const BRAIN = args.brain && args.brain !== true ? (await import(pathToFileURL(existsSync(args.brain) ? resolve(args.brain) : resolve('src', 'brains', args.brain.endsWith('.js') ? args.brain : args.brain + '.js')).href)).default : null;
const setPilot = await import('../../src/pilot.js').then(m => m.setPilot, () => null);
applyHeavy();

const PARTS = args.parts ?? 'split';
// --cruise 0.5：滑到極速附近每秒耗能少一半；--drainK 0.75：滑行每秒耗能全部 ×0.75（mech.js GLIDE；舊規格的短衝不吃）
if (args.olddodge) AI_TUNE.oldDodge = true;   // --olddodge：內建 AI 用 2026-12-03 以前的閃避
if (args.cruise != null) GLIDE.cruise = +args.cruise; if (args.from != null) GLIDE.from = +args.from; if (args.drainK != null) GLIDE.drainK = +args.drainK;
if (!['split', 'merged', 'wpn2', 'wpn4', 'keepguns'].includes(PARTS)) { console.log('--parts 沒有這個：' + PARTS); process.exit(1); }
const N = +(args.n ?? 20), SEED = +(args.seed ?? 1), ACE = args.ace ?? 'new', FOE = args.foe ?? 'old', DT = 1 / 60, MAX_T = 360;
// 觀戰那六組（main.js ACE_PACKS）
export const PACKS = [
  ['衝鋒＋自爆＋砲車', ['breakers', 'kamikaze', 'gunline']], ['飛彈＋自爆＋遊獵', ['missile', 'kamikaze', 'hunters']], ['巡邏＋衝鋒＋砲車', ['patrol', 'breakers', 'gunline']],
  ['巡邏＋遊獵＋精英', ['patrol', 'hunters', 'elite']], ['精英×2＋重裝（難）', ['elite', 'elite', 'heavy']], ['裝甲＋自爆＋遊獵（難）', ['armor', 'kamikaze', 'hunters']],
];
const START = { name: '開場機', head: 'std', core: 'std', limbL: 'std', limbR: 'std', legs: 'biped', armL: 'mg', armR: 'autocannon', backL: 'missile', backR: null, chips: [null, null], device: null,
  armor: { head: 'composite', torso: 'composite', arms: 'composite', legs: 'composite' } };
const LOS = args.lo === '開場' ? [START] : args.lo === '王牌' ? CQ_ACES : NEW_ACES;
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const MAP = bigArena();
loadMap(MAP); setLayout(MAP.buildings, MAP.rocks);
const A0 = { x: -MAP.side, z: 0 }, B0 = { x: MAP.side, z: 0 };
const hpK = m => { let a = 0, b = 0; for (const q of Object.values(m.parts)) { a += Math.max(0, q.hp); b += q.max; } return a / b; };

function fight(squads, lo, seed) {
  Math.random = mulberry(seed);
  clearEnemies(); for (const m of mechs.slice()) removeMech(m);
  clearShots(); clearWrecks(); clearDevices(); resetBuildings();
  G.now = 0; G.slowMo = 0; G.hitStop = 0; G.paused = false; G.noKillCam = true;
  AI.passive = false; AI.sandbox = false; AI.diff = DIFFS.hard; AI.onEnemyDeath = null;
  const groups = squads.map(k => packUnits(SQUADS, k));
  if (args.reseed) Math.random = () => 0.37;
  const ace = spawnEnemy(B0, ACE === 'old' ? { ...lo, gen: 'std', jet: 'std' } : { ...lo, ...(args.gen ? { gen: args.gen } : {}), ...(args.jet ? { jet: args.jet } : {}) }, A0, { team: 'blue', diff: DIFFS.hard });   // 舊規格當時沒有發電機 / 噴射器 = 標準款
  if (useLegacy && ACE === 'old') useLegacy(ace);
  if (ACE === 'accel') useLegacy(ace, { move: false });   // 只有起步 / 剎車是新的（還是短衝）
  if (ACE === 'glide') useLegacy(ace, { boost: false });  // 只有推進是新的（起步 / 剎車是舊的）
  if (BRAIN) attachBrain(ace, BRAIN);
  if (ACE === 'pilot') setPilot(ace, +(args.level ?? 99), args.cfg ? JSON.parse(args.cfg) : {});
  if (PARTS === 'merged') { delete ace.parts.wpnL; delete ace.parts.wpnR; }
  if (PARTS === 'wpn2' || PARTS === 'wpn4') for (const k of ['wpnL', 'wpnR']) { const q = ace.parts[k]; if (q && ace.guns['arm' + k[3]]?.def.kind !== 'shield') q.hp = q.max *= +PARTS[3]; }
  const guns = Object.keys(ace.guns).filter(s => !['shield', 'module'].includes(ace.guns[s].def.kind));
  if (PARTS === 'keepguns') ace.keepGuns = guns;
  if (args.half) setHalfBase(ace);
  if (args.reseed) Math.random = mulberry(seed ^ 0x5bd1e995);
  const spots = spreadPack(groups, B0.x);
  const mk = (k, at) => { const g = spawnEnemy(A0, gruntOf(k), at, { team: 'red', diff: DIFFS.hard, grunt: true }); if (useLegacy && FOE === 'old') useLegacy(g); g.ai.flank = at.flank; g.foe = ace; return g; };
  let j = 0;
  const waves = groups.map(U => U.map(k => ({ k, at: spots[j++] }))), reds = waves.shift().map(u => mk(u.k, u.at));
  let t = 0, wave = 1;
  if (args.log) logStart();
  const lost = {}, mv = { glide: 0, spd: 0, en: 0, n: 0 };   // 每把槍什麼時候不能用了；mv：滑行秒數、平均速度、平均能量比例
  while (t < MAX_T && ace.alive) {
    if (!reds.some(g => g.alive)) { if (!waves.length) break; wave++; for (const u of waves.shift()) reds.push(mk(u.k, u.at)); }
    G.now += DT; t += DT; CL.t = t;
    let near = null, bd = Infinity;
    for (const g of reds) if (g.alive && !g.drop) { const d = Math.hypot(g.x - ace.x, g.z - ace.z); if (d < bd) { bd = d; near = g; } }
    if (near) ace.foe = BRAIN ? brainFoe(ace, near) : near;
    for (const e of enemies.slice()) if (e.alive || e.fall) stepMech(e, DT, e.foe ?? reds[0]);
    collideMechs(); updateShots(DT);
    for (const m of mechs.slice()) updateStatus(m, DT);
    if (args.log && ace.alive) for (const s of guns) if (lost[s] == null && slotBroken(ace, s)) lost[s] = +t.toFixed(2);
    if (args.log && ace.alive) { mv.n++; mv.glide += ace.glide ? DT : 0; mv.spd += Math.hypot(ace.vx, ace.vz); mv.en += ace.spec.energyMax ? ace.energy / ace.spec.energyMax : 0; }
    updateWrecks(DT, DT); updateBuildings(DT); updateDevices(DT); updateParticles(DT);
  }
  const win = ace.alive && !reds.some(g => g.alive) && !waves.length;
  const extra = args.log ? { ...digest(ace, reds, guns, lost), glideT: +mv.glide.toFixed(2), spd: +(mv.spd / (mv.n || 1)).toFixed(2), enK: +(mv.en / (mv.n || 1)).toFixed(3) } : {};
  return { win: win ? 1 : 0, t: +t.toFixed(3), hp: ace.alive ? +hpK(ace).toFixed(6) : 0, kills: reds.filter(g => !g.alive).length, wave, timeout: !win && ace.alive ? 1 : 0, ...extra };
}
// 戰鬥紀錄（combatlog.js）整理成一場一筆
function digest(ace, reds, guns, lost) {
  const brk = {}, took = {}, by = {}, ids = new Set(reds.map(g => g.id));
  let dealt = 0, guard = 0, boosts = 0, rk = 0, rhit = 0;
  for (const E of CL.events) {
    if (E.type === 'break' && E.tgt === ace.id) brk[E.part] ??= E.t;
    else if (E.type === 'dmg' && E.tgt === ace.id) { took[E.part] = (took[E.part] ?? 0) + E.amt; const w = (E.src === ace.id ? '自己的' : '') + (E.w ?? '其他'); by[w] = (by[w] ?? 0) + E.amt; }
    else if (E.type === 'dmg' && ids.has(E.tgt)) dealt += E.amt;
    else if (E.type === 'hit' && E.tgt === ace.id && E.part === 'shield') guard += E.amt ?? 0;
    if (E.type === 'hit' && E.tgt === ace.id && E.w === 'rocket') rhit++;
    else if (E.type === 'boost' && E.m === ace.id) boosts++;
  }
  CL.on = false; CL.events = [];
  return { cause: ace.alive ? null : ace.destroyed?.cause ?? '?', guns, lost, brk, took, by, dealt, guard, boosts, max: Object.fromEntries(Object.entries(ace.parts).map(([k, q]) => [k, q.max])) };
}

const out = [];
for (const [p, [name, squads]] of PACKS.entries()) for (const [l, lo] of LOS.entries()) for (let k = 0; k < N; k++) {
  const r = fight(squads, lo, SEED * 1000003 + p * 10007 + l * 1009 + k);
  out.push({ pack: p, lo: lo.name, k, ...r });
  if (args.check) console.log(name, lo.name, k, r.win, r.t, r.hp, r.kills, r.wave);
}
if (args.json) writeFileSync(args.json, JSON.stringify(out));
if (!args.check) {
  const mean = f => out.reduce((a, r) => a + f(r), 0) / out.length, p = mean(r => r.win);
  console.log(`王牌 ${ACE}${args.level ? ` ${args.level}` : ''}${BRAIN ? `（大腦 ${BRAIN.name}）` : ''}・敵人 ${FOE}・${args.lo ?? '觀戰'}${PARTS === 'split' ? '' : `・${PARTS}`}${args.half ? '・過半擊毀' : ''}：${out.length} 場　勝率 ${(100 * p).toFixed(1)}% ±${(196 * Math.sqrt(p * (1 - p) / out.length)).toFixed(1)}　剩餘耐久 ${(100 * mean(r => r.hp)).toFixed(1)}%　擊破 ${mean(r => r.kills).toFixed(2)}　${mean(r => r.t).toFixed(0)} 秒${mean(r => r.timeout) ? `　時間到 ${out.filter(r => r.timeout).length}` : ''}`);
}
process.exit(0);
