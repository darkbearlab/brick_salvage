// ---------- 新舊規格對比（無頭）：同一台王牌打同樣的雜魚包，王牌換規格、敵人固定 ----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/specab.mjs --headless [--n 20] [--seed 1] [--ace new|old|accel|glide|pilot] [--foe old|new] [--lo 觀戰|開場|王牌] [--gen / --jet 換發電機、噴射器（舊規格不吃）] [--json 檔名]
//   規則跟觀戰「王牌 vs 雜魚包」一樣：bigArena、遠征的新數值（heavy.js）、內建王牌 AI（強敵）、三個小隊一次上一隊；每場最長 MAX_T 秒（時間到算輸）
//   --ace：old 舊規格（src/legacy.js：分出專案時的移動和短衝）、new 現在的規格、pilot 現在的規格 + 會用新能力的駕駛（src/pilot.js）
//   --foe：敵人的移動規格。雜魚本來就不能推進，只差起步 / 剎車
//   每一場的亂數種子只看「第幾組雜魚、第幾台王牌、第幾場」→ 換規格時對到同一組條件（打起來之後走向還是會不同）
// --check：只印每一場的結果（打贏了沒、幾秒、剩多少耐久），拿去跟分出專案時的程式碼（fca11e3，放同一個檔案進去跑）比，要完全一樣
import { writeFileSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => { if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]]); return a; }, []));
const { G } = await import('../../src/core.js');
const { loadMap, spreadPack } = await import('../../src/arena.js');
const { resetBuildings, setLayout, updateBuildings } = await import('../../src/buildings.js');
const { collideMechs, mechs, removeMech } = await import('../../src/mech.js');
const { clearShots, updateShots } = await import('../../src/weapons.js');
const { AI, DIFFS, clearEnemies, enemies, spawnEnemy, stepMech } = await import('../../src/ai.js');
const { CQ_ACES, NEW_ACES, SQUADS, gruntOf } = await import('../../src/parts.js');
const { updateStatus } = await import('../../src/status.js');
const { clearWrecks, updateWrecks } = await import('../../src/wreck.js');
const { updateDevices, clearDevices } = await import('../../src/devices.js');
const { updateParticles } = await import('../../src/fx.js');
const { applyHeavy, packUnits } = await import('../../src/heavy.js');
const { bigArena } = await import('../../src/blockgen.js');
const useLegacy = await import('../../src/legacy.js').then(m => m.useLegacy, () => null);   // 分出專案時的程式碼沒有這個檔案：全部本來就是舊規格
const setPilot = await import('../../src/pilot.js').then(m => m.setPilot, () => null);
applyHeavy();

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
loadMap(MAP); setLayout(MAP.buildings);
const A0 = { x: -MAP.side, z: 0 }, B0 = { x: MAP.side, z: 0 };
const hpK = m => { let a = 0, b = 0; for (const q of Object.values(m.parts)) { a += Math.max(0, q.hp); b += q.max; } return a / b; };

function fight(squads, lo, seed) {
  Math.random = mulberry(seed);
  clearEnemies(); for (const m of mechs.slice()) removeMech(m);
  clearShots(); clearWrecks(); clearDevices(); resetBuildings();
  G.now = 0; G.slowMo = 0; G.hitStop = 0; G.paused = false; G.noKillCam = true;
  AI.passive = false; AI.sandbox = false; AI.diff = DIFFS.hard; AI.onEnemyDeath = null;
  const groups = squads.map(k => packUnits(SQUADS, k));
  const ace = spawnEnemy(B0, ACE === 'old' ? { ...lo, gen: 'std', jet: 'std' } : { ...lo, ...(args.gen ? { gen: args.gen } : {}), ...(args.jet ? { jet: args.jet } : {}) }, A0, { team: 'blue', diff: DIFFS.hard });   // 舊規格當時沒有發電機 / 噴射器 = 標準款
  if (useLegacy && ACE === 'old') useLegacy(ace);
  if (ACE === 'accel') useLegacy(ace, { move: false });   // 只有起步 / 剎車是新的（還是短衝）
  if (ACE === 'glide') useLegacy(ace, { boost: false });  // 只有推進是新的（起步 / 剎車是舊的）
  if (ACE === 'pilot') setPilot(ace, +(args.level ?? 99), args.cfg ? JSON.parse(args.cfg) : {});
  const spots = spreadPack(groups, B0.x);
  const mk = (k, at) => { const g = spawnEnemy(A0, gruntOf(k), at, { team: 'red', diff: DIFFS.hard, grunt: true }); if (useLegacy && FOE === 'old') useLegacy(g); g.ai.flank = at.flank; g.foe = ace; return g; };
  let j = 0;
  const waves = groups.map(U => U.map(k => ({ k, at: spots[j++] }))), reds = waves.shift().map(u => mk(u.k, u.at));
  let t = 0, wave = 1;
  while (t < MAX_T && ace.alive) {
    if (!reds.some(g => g.alive)) { if (!waves.length) break; wave++; for (const u of waves.shift()) reds.push(mk(u.k, u.at)); }
    G.now += DT; t += DT;
    let near = null, bd = Infinity;
    for (const g of reds) if (g.alive && !g.drop) { const d = Math.hypot(g.x - ace.x, g.z - ace.z); if (d < bd) { bd = d; near = g; } }
    if (near) ace.foe = near;
    for (const e of enemies.slice()) if (e.alive || e.fall) stepMech(e, DT, e.foe ?? reds[0]);
    collideMechs(); updateShots(DT);
    for (const m of mechs.slice()) updateStatus(m, DT);
    updateWrecks(DT, DT); updateBuildings(DT); updateDevices(DT); updateParticles(DT);
  }
  const win = ace.alive && !reds.some(g => g.alive) && !waves.length;
  return { win: win ? 1 : 0, t: +t.toFixed(3), hp: ace.alive ? +hpK(ace).toFixed(6) : 0, kills: reds.filter(g => !g.alive).length, wave, timeout: !win && ace.alive ? 1 : 0 };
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
  console.log(`王牌 ${ACE}${args.level ? ` ${args.level}` : ''}・敵人 ${FOE}・${args.lo ?? '觀戰'}：${out.length} 場　勝率 ${(100 * p).toFixed(1)}% ±${(196 * Math.sqrt(p * (1 - p) / out.length)).toFixed(1)}　剩餘耐久 ${(100 * mean(r => r.hp)).toFixed(1)}%　擊破 ${mean(r => r.kills).toFixed(2)}　${mean(r => r.t).toFixed(0)} 秒${mean(r => r.timeout) ? `　時間到 ${out.filter(r => r.timeout).length}` : ''}`);
}
process.exit(0);
