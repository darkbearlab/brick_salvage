// ---------- 市區的目標戰（2026-12-06）：規則 + 場上的標示；遊戲（main.js）和模擬（tools/sim）共用 ----------
// 拼裝連戰的市區小兵戰不再是「清完每一波」：每一場有一個目標，達成就過關（場上剩下的敵人不用打完）
//   capture 據點佔領：3 個據點（圓環、廣場、大路口），站進圈裡讀條；圈裡有敵人 = 暫停；佔下的會被敵人站回去（讀條往回掉，掉光就失去）；3 個同時是自己的 = 過關
//   destroy 破壞目標：4 個固定目標（防空砲台、雷達站，砲塔改的、耐久 ×OBJ.tgtHp），各有一批守備；每打掉一個，離它最近的入口來一批反擊（獵殺）；全部打掉 = 過關
//   garrison 攻陷駐防點：一個街區是駐防點 —— 指揮所（要塞砲車，綁在原地）、護盾發電機（不會打）、砲塔、守備；
//     發電機還在：指揮所承受傷害 ×OBJ.coreShield、入口照時間一直來增援；打掉發電機 → 護盾消失、增援停止；打爆指揮所 = 過關
//   convoy 攔截車隊：OBJ.cars 台運輸車（戰車改的，沒有武器、耐久 ×OBJ.carHp）從一個入口開進來，照道路開到最遠的另一個入口，有一批護衛跟著；
//     平常小地圖上看不到，每 OBJ.ping 秒雷達掃一次（亮 OBJ.pingShow 秒）；出口一直標著；全部打掉 = 過關；
//     有車開出去 = 任務失敗但不算被擊毀：這一場照樣結束、沒有過關獎勵（main.js）
// 增援（跟舊地圖的分波不一樣）：
//   入口 = 作戰區域邊上有道路穿過空氣牆的地方；敵人從入口外面沿著馬路開進來（2026-12-06 以前是空降；先放信號彈 OBJ.flareT 秒，小地圖和場上都看得到）
//   定時：每 OBJ.gap 秒一批（不是清完才來 → 拖越久敵人越多）；同時在場最多 OBJ.cap 台
//   這一場的分波（theseus.js makeWaves，強度照關卡）拆成一批一批輪流用：前面幾批當據點的守備（綁在據點旁邊），後面的照順序從入口進來，用完再從頭
//   角色：守備（hold，綁在據點）、搶點（照目標走過去；看到玩家才打）、獵殺（每 OBJ.hunt 批一批，直接找玩家）
//   入口挑離玩家 OBJ.entryAway 格以上、離這批要去的地方最近的（不會空降在臉上）
// 從舊的據點戰（conquest.js，封存）拿來的：讀條規則（站進圈裡、有對手就暫停、佔下的被搶要先讀回去）、圈和填滿的圓盤、光柱標示、照路線走去目標（driveTo）、守備的 hold
import * as THREE from 'three';
import { G, HEADLESS, addMat, scene } from './core.js';
import { H, W, isSolid } from './arena.js';
import { combatZone, inCombatZone } from './combatzone.js';
import { routeDir } from './pathing.js';
import { rayBlock } from './arena.js';
import { ELITES, gruntOf } from './parts.js';
import { analyzeMap, gridPath, nearPath, pathLen, pickNear, siteScore } from './tactics.js';
import { hitMech } from './mech.js';
import { explosion } from './fx.js';
import { sfx } from './audio.js';

export const OBJ_KINDS = {
  capture: { name: '據點佔領', en: 'CAPTURE', desc: '佔下 3 個據點（站進圈裡讀條，圈裡有敵人就暫停）；佔下的會被搶回去，但連續守住 30 秒就鞏固，搶不回去' },
  destroy: { name: '破壞目標', en: 'DESTROY', desc: '打掉 4 個固定目標：防空砲台（加農砲）、雷達站（活著時獵殺隊比較多）、彈藥庫（沒有武器，炸掉會波及附近的敵人）；每打掉一個，最近的入口就來一批反擊' },
  garrison: { name: '攻陷駐防點', en: 'ASSAULT', desc: '打爆駐防點的指揮所；護盾發電機在另一個街區、有自己的守備，還在的時候指揮所很硬、增援一直來' },
  convoy: { name: '攔截車隊', en: 'INTERCEPT', desc: '運輸車隊照畫出來的路線從一個入口開往另一個入口，雷達定時掃描才看得到，半路有一批護衛埋伏；打掉一半以上就算達成，全滅獎勵才完整' },
};
// 2026-12-06 市區作戰區域放大到 216 × 162：據點、目標、駐防點、增援入口的間隔跟著拉開約 1.4 倍
export const OBJ = {
  capR: 5.5, capT: 14, retakeT: 14, decayT: 40,   // 據點：半徑、讀滿幾秒、敵人站著幾秒搶回去、沒人站的時候讀條掉光要幾秒
  sites: 3, siteGap: 48, startGap: 32, edge: 10,  // 據點彼此至少隔幾格、離出發點幾格、離空氣牆幾格
  targets: 4, targetGap: 36, tgtHp: 4.5,             // 破壞目標：幾個、彼此隔幾格、耐久倍率
  fortGap: 55, coreHp: 2.5, coreShield: 0.3, genHp: 4, turrets: 3, fortHold: 6,   // 駐防點：離出發點幾格、指揮所耐久倍率、護盾在時承受傷害倍率、發電機耐久倍率、砲塔幾座
  hpMul: 1,   // 據點和運輸車的血量整體倍率：戰鬥載具開著的時候 heavy.js 設成 0.35（人型雜魚恢復原本血量，這些照舊）
  cars: 3, carHp: 3, carT: 75, carStart: 4, carGap: 1.6, ping: 12, pingShow: 3, exitR: 4,   // 車隊：幾台、耐久倍率、大約幾秒開完全程（照路線長度調速度）、幾秒後進場、每台間隔、雷達幾秒掃一次、亮幾秒、到出口幾格算跑掉
  enterBack: 9, enterGap: 2.8,   // 從入口開進來：第一台在入口外面幾格、每台間隔幾格
  garrison: 2, first: 5, gap: 12, flareT: 2.5, cap: 8, hunt: 3, entryAway: 40, retarget: 3,
  // 2026-12-07 任務設計第 1、2 批（docs/MISSION_PROPOSAL.md）：
  lockT: 30,                // 據點連續守住幾秒 = 鞏固（敵人搶不回去）
  genAt: [30, 45],          // 駐防點的發電機：離指揮所幾格（另一個街區），有一批自己的守備
  ammoR: 9, ammoDmg: 140,   // 彈藥庫：炸掉時波及半徑、傷害
  carsWin: 0.5,             // 車隊：打掉幾成以上就算達成（全滅才給完整獎勵）
  // 每種任務自己的增援節奏（取代全部 first 5 / gap 12）：first 第一批、gap 之後每幾秒一批
  rhythm: { capture: { first: 5, gap: 12 }, destroy: { first: 9, gap: 15 }, garrison: { first: 5, gap: 10 }, convoy: { first: 12, gap: 18 } },
  huntMax: 2,               // 獵殺隊（目標進度觸發）一個目標最多幾隊
  // 敵人角色（enemies.md 第 4 節）：伏擊 near 格內醒、引擎發動後 fire 秒才開火；屏障看到玩家 sight 格內醒；醒來叫醒 alert 格內待命的
  wake: { near: 14, sight: 30, fire: 0.8, alert: 25, flankNear: 22 },
  // 危險預算：同時醒著的鎖定飛彈類 + 加農砲類（飛彈車、旋停機、砲車★、戰車）上限，照作戰的階段（開場 / 中段 / 後段）
  budget: [1, 2, 3],   // garrison：每個據點開場守幾批（2026-12-06 stagelab --exp obj：讀 14 秒、每 12 秒一批、每點守 2 批 → 一場約 75～90 秒、遇到約 22 台，失去耐久 1～11%）
};
const SITE_HEX = { foe: 0xff4fd8, mine: 0x60d0ff, grey: 0x8a909a };
const LETTERS = 'ABCDEF';

// 站得下一台機體（跟 main.js openAround 一樣）、而且在空氣牆裡面
export function objOpen(x, z) {
  if (!inCombatZone(x, z)) return false;
  for (const a of [-1.2, 0, 1.2]) for (const b of [-1.2, 0, 1.2]) if (isSolid(x + a, z + b)) return false;
  return true;
}
// 中心 c 附近 n 個站得下的位置（彼此 2.2 格以上）
export function spotsAround(c, n, rand = Math.random) {
  const pts = [];
  for (let i = 0; i < 300 && pts.length < n; i++) {
    const a = rand() * Math.PI * 2, r = i < 2 ? 0 : 1.5 + Math.min(1, i / 150) * 6, q = { x: c.x + Math.sin(a) * r, z: c.z + Math.cos(a) * r };
    if (objOpen(q.x, q.z) && pts.every(o => Math.hypot(o.x - q.x, o.z - q.z) > 2.2)) pts.push(q);
  }
  return pts;
}

// ---------- 地圖上的位置 ----------
// 入口：道路穿過空氣牆的地方，往裡面走到站得下為止
export function entriesOf(map) {
  const Z = combatZone(), out = [];
  if (!Z || !map.roads) return out;
  const add = (x, z, dx, dz) => {
    for (let k = 0; k < 14; k++, x += dx, z += dz) if (objOpen(x, z)) { if (out.every(o => Math.hypot(o.x - x, o.z - z) > 8)) out.push({ x, z, dx, dz }); return; }
  };
  for (const R of map.roads) {
    if (R.dir === 'v') {
      const x = R.x + R.w / 2 - W / 2, top = R.y - H / 2, bot = R.y + R.h - H / 2;
      if (x < Z.x0 + 4 || x > Z.x1 - 4) continue;
      for (const s of R.w >= 8 ? [-R.w / 4, R.w / 4] : [0]) {
        if (top < Z.z0 && bot > Z.z0) add(x + s, Z.z0 + 2.5, 0, 1);
        if (top < Z.z1 && bot > Z.z1) add(x + s, Z.z1 - 2.5, 0, -1);
      }
    } else {
      const z = R.y + R.h / 2 - H / 2, lft = R.x - W / 2, rgt = R.x + R.w - W / 2;
      if (z < Z.z0 + 4 || z > Z.z1 - 4) continue;
      for (const s of R.h >= 8 ? [-R.h / 4, R.h / 4] : [0]) {
        if (lft < Z.x0 && rgt > Z.x0) add(Z.x0 + 2.5, z + s, 1, 0);
        if (lft < Z.x1 && rgt > Z.x1) add(Z.x1 - 2.5, z + s, -1, 0);
      }
    }
  }
  return out;
}
// 圈裡有幾成站得下（據點要夠空才放）
function openShare(x, z, r) {
  let n = 0, ok = 0;
  for (let a = 0; a < 12; a++) for (const k of [0.35, 0.7, 1]) { n++; if (objOpen(x + Math.sin(a / 12 * 6.283) * r * k, z + Math.cos(a / 12 * 6.283) * r * k)) ok++; }
  return ok / n;
}
// 據點的候選：圓環（市中心那個有紀念碑，不算）、廣場、大馬路的路口
function siteCandidates(map) {
  const out = [], zx = c => c - W / 2, zz = r => r - H / 2;
  (map.roundabouts ?? []).forEach((q, i) => { if (i > 0) out.push({ x: zx(q.x), z: zz(q.y), w: 3, kind: '圓環' }); });
  // 廣場：地面是 plaza 的格子，一塊一塊的中心
  const G0 = map.ground, PLAZA = 3;
  if (G0) {
    const seen = new Uint8Array(W * H);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      if (G0[r][c] !== PLAZA || seen[r * W + c]) continue;
      let n = 0, sx = 0, sy = 0; const q = [[c, r]]; seen[r * W + c] = 1;
      while (q.length) { const [x, y] = q.pop(); n++; sx += x; sy += y; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && !seen[Y * W + X] && G0[Y][X] === PLAZA) { seen[Y * W + X] = 1; q.push([X, Y]); } } }
      if (n >= 30) out.push({ x: zx(sx / n + 0.5), z: zz(sy / n + 0.5), w: 3, kind: '廣場' });
    }
  }
  const big = (map.roads ?? []).filter(R => R.type !== 'street');
  for (const v of big.filter(R => R.dir === 'v')) for (const h of big.filter(R => R.dir === 'h')) {
    const x = v.x + v.w / 2, y = h.y + h.h / 2;
    if (y >= v.y && y <= v.y + v.h && x >= h.x && x <= h.x + h.w) out.push({ x: zx(x), z: zz(y), w: v.type === 'blvd' || h.type === 'blvd' ? 2 : 1, kind: '路口' });
  }
  return out;
}
function pickSites(map, start, n, rand, siteGap = OBJ.siteGap, startGap = OBJ.startGap, r = OBJ.capR) {
  const Z = combatZone(), E = OBJ.edge;
  let cand = [];
  for (const sg of [startGap, OBJ.startGap, 12]) {
    cand = siteCandidates(map).filter(s => (!Z || (s.x > Z.x0 + E && s.x < Z.x1 - E && s.z > Z.z0 + E && s.z < Z.z1 - E)) && openShare(s.x, s.z, r) > 0.6 && Math.hypot(s.x - start.x, s.z - start.z) > sg);
    if (cand.length >= n) break;
  }
  // 2026-12-07 戰術分析（tactics.js siteScore）：至少 3 個方向進得來的加分、只有 1～2 個的扣分；整圈都在 90 格長線上的扣分（maps.md 第 3 節）
  for (const s of cand) { const q = siteScore(s.x, s.z); s.approaches = q.approaches; s.lane90 = q.lane90; s.score = s.w + rand() * 2.5 + (q.approaches >= 3 ? 1.5 : q.approaches === 2 ? 0 : -3) - Math.max(0, q.lane90 - 8) * 0.25; }
  cand.sort((a, b) => b.score - a.score);
  for (const gap of [siteGap, siteGap * 0.75, siteGap * 0.5, 0]) {
    const got = [];
    for (const s of cand) if (got.length < n && got.every(o => Math.hypot(o.x - s.x, o.z - s.z) > gap)) got.push(s);
    if (got.length === n) return got;
  }
  // 候選不夠（不太會發生）：隨便找空地補
  const got = cand.slice(0, n);
  for (let i = 0; i < 400 && got.length < n; i++) {
    const x = Z.x0 + E + rand() * (Z.x1 - Z.x0 - 2 * E), z = Z.z0 + E + rand() * (Z.z1 - Z.z0 - 2 * E);
    if (openShare(x, z, r) > 0.6 && got.every(o => Math.hypot(o.x - x, o.z - z) > 20)) got.push({ x, z, kind: '空地' });
  }
  return got;
}

// ---------- 開始 / 每幀 ----------
// kind：目標種類；map：這一場的地圖（cityGameMap）；start：玩家出發點；waves：這一場的分波（theseus.js makeWaves）
// opt（2026-12-07，一張地圖連打多個目標）：stage 危險預算的階段 0～2（OBJ.budget）、mods 前一個目標留下的影響 { extra 開場多來幾批增援, fewer 開場少幾批守備 }、
//   used 前面目標用過的位置（不要重疊）、noRoles 不照角色擺（測試用）
export function startObjective(kind, map, start, waves, rand = Math.random, opt = {}) {
  const groups = waves.flatMap(w => w.groups.map(g => ({ units: g.units, squad: g.squad })));
  const R = OBJ.rhythm[kind] ?? { first: OBJ.first, gap: OBJ.gap };
  const O = { kind, t: 0, done: false, failed: false, setup: false, rand, groups, gi: 0, reinT: R.first, gap: R.gap, sent: 0, flares: [], squads: [], retT: 0, events: [], entries: entriesOf(map),
    start: { x: start.x, z: start.z }, tac: analyzeMap(map), stage: opt.stage ?? 1, mods: opt.mods ?? {}, hunts: 0, roles: [], noRoles: !!opt.noRoles, partial: false };
  const used = opt.used ?? [], away = p => used.every(u => Math.hypot(u.x - p.x, u.z - p.z) > 30);
  const pick = (n, gap, sg, r) => { const got = pickSites(map, start, n + used.length * 2, rand, gap, sg, r).filter(away); return got.length >= n ? got.slice(0, n) : pickSites(map, start, n, rand, gap, sg, r); };
  if (kind === 'capture') O.sites = pick(OBJ.sites, OBJ.siteGap, OBJ.startGap, OBJ.capR).map((s, i) => ({ ...s, i, name: LETTERS[i], r: OBJ.capR, prog: 0, owned: false, contested: false, pin: false, ein: false, hold: 0, locked: false }));
  if (kind === 'destroy') O.targets = pick(OBJ.targets, OBJ.targetGap, OBJ.startGap, 3).map((s, i) => ({ ...s, i, name: LETTERS[i], type: TARGET_TYPES[i % TARGET_TYPES.length], e: null, dead: false }));
  if (kind === 'convoy') {
    // 入口和出口：距離最遠的一對（照直線距離挑，路線會更長）；路線先算好（開場就畫出來，maps.md 3.1 的改良）
    const E = O.entries; let best = null, bd = -1;
    for (const a of E) for (const b of E) { const d = Math.hypot(a.x - b.x, a.z - b.z) - 0.6 * Math.hypot(a.x - start.x, a.z - start.z); if (a !== b && d > bd) { bd = d; best = [a, b]; } }
    const path = best ? gridPath(best[0], best[1]) : [];
    O.convoy = { from: best?.[0], to: best?.[1], path, cars: [], left: OBJ.cars, spawnT: OBJ.carStart, pingT: OBJ.carStart + 2, shown: 0, escaped: 0, killed: 0 };
  }
  if (kind === 'garrison') { const F = pick(1, 0, OBJ.fortGap, 6)[0]; O.fort = { ...F, name: 'HQ', core: null, gen: null, shield: true }; }
  O.center = objCenter(O);
  buildMarks(O);
  return O;
}
// 目標的中心（敵人角色照這個擺）
function objCenter(O) {
  const L = O.sites ?? O.targets ?? (O.fort ? [O.fort] : O.convoy?.path?.length ? [O.convoy.path[Math.floor(O.convoy.path.length / 2)]] : []);
  if (!L.length) return { x: 0, z: 0 };
  return { x: L.reduce((a, p) => a + p.x, 0) / L.length, z: L.reduce((a, p) => a + p.z, 0) / L.length };
}
// 這個目標的「位置」清單（多段作戰：後面的目標避開這些）
export const objSpots = O => [...(O.sites ?? []), ...(O.targets ?? []), ...(O.fort ? [O.fort] : [])].map(p => ({ x: p.x, z: p.z }));
const nextGroup = O => O.groups.length ? O.groups[O.gi++ % O.groups.length] : null;
const note = (O, text) => O.events.push(text);
const TARGET_TYPES = ['aa', 'radar', 'ammo', 'aa'];

// ---------- 敵人角色（enemies.md 第 4 節；台數不變，只換位置和醒來的時機）----------
// 一批照兵種分角色：有迫擊砲 / 骷髏砲手 = 砲兵；有砲車★ / 戰車 = 錨點；有飛彈車 = 伏擊；只有吉普 / 步兵戰車 = 屏障；近戰（衝鋒機、突擊兵）= 側翼；其他照舊（守備 / 搶點）
const uKey = u => typeof u === 'string' ? u : u?.id ?? u?.name ?? '';
const DANGER = new Set(['atgm', 'gunship', 'gun*', 'tank', 'heli']);
export const dangerOf = units => units.filter(u => DANGER.has(uKey(u))).length;
export function roleOf(g) {
  const K = g.units.map(uKey);
  if (K.some(k => k === 'mortar' || k === 'skull' || k === '骷髏砲手')) return 'artillery';
  if (K.some(k => k === 'gun*' || k === 'tank')) return 'anchor';
  if (K.includes('atgm')) return 'ambush';
  if (K.some(k => k === 'charger' || k === 'brawler' || k === 'stick' || k === 'bomber')) return 'flank';
  if (K.every(k => k === 'jeep' || k === 'ifv')) return K.includes('jeep') ? 'screen' : 'anchor';
  return 'push';
}
const awakeDanger = alive => alive.filter(e => !e.dormant && e.gkey && DANGER.has(e.gkey)).length;
const budgetOf = O => OBJ.budget[Math.max(0, Math.min(OBJ.budget.length - 1, O.stage - 1))];

// 開場：守備、固定目標，再照角色擺幾批（錨點、砲兵、伏擊、屏障；側翼留著等觸發）
function setupObjective(O, ctx) {
  const fewer = O.mods.fewer ?? 0;
  let holdLeft = Math.max(0, OBJ.garrison - fewer);
  // 守備：每個據點 holdLeft 批，綁在據點旁邊
  for (let k = 0; k < holdLeft; k++) for (const s of O.sites ?? []) { const g = nextGroup(O); if (g) sendGroup(O, ctx, g, s, 'hold'); }
  if (O.kind === 'destroy') for (const t of O.targets) {
    t.e = placeStatic(O, ctx, targetPreset(t.type), t, 0, 2, OBJ.tgtHp);
    if (fewer && t.i % 2) continue;
    const g = nextGroup(O); if (g) sendGroup(O, ctx, g, t, 'hold');
  }
  if (O.kind === 'garrison') {
    const F = O.fort;
    F.core = placeStatic(O, ctx, { ...ELITES.find(E => E.name === '要塞砲車'), id: 'fortress' }, F, 0, 3, OBJ.coreHp);
    if (F.core) { F.core.hold = { x: F.core.x, z: F.core.z, r: OBJ.fortHold }; F.core.takeK = OBJ.coreShield; F.core.noRepair = true; }
    // 發電機搬到另一個街區（30～45 格外），有自己的一批守備：繞去拆，還是硬打指揮所
    F.gen = placeStatic(O, ctx, { ...gruntOf('turret'), label: '護盾發電機', head: 'radar', armR: null }, F, OBJ.genAt[0], OBJ.genAt[1], OBJ.genHp);
    if (F.gen) { const g = nextGroup(O); if (g) sendGroup(O, ctx, g, F.gen, 'hold'); }
    for (let k = 0; k < OBJ.turrets; k++) placeStatic(O, ctx, gruntOf('turret'), F, 4, 9, 1.5);
    for (let k = 0; k < holdLeft; k++) { const g = nextGroup(O); if (g) sendGroup(O, ctx, g, F, 'hold'); }
  }
  if (O.kind === 'convoy' && O.convoy.path.length > 4) {
    // 第二批護衛先埋伏在路線中段（待命，玩家靠近或車隊開到才醒）
    const P = O.convoy.path, at = P[Math.floor(P.length * (0.45 + O.rand() * 0.15))], g = nextGroup(O);
    if (g && at) { const Q = sendGroup(O, ctx, g, at, 'hold'); if (Q) sleep(O, Q, 'ambush', { at }); }
  }
  if (!O.noRoles) placeRoles(O, ctx);
  // 前一個目標留下的影響：多來幾批（車隊跑掉了 = 運來的部隊）
  for (let k = 0; k < (O.mods.extra ?? 0); k++) { const g = nextGroup(O); const at = g && pickEntry(O, ctx.me, O.center); if (at) O.flares.push({ x: at.x, z: at.z, dx: at.dx, dz: at.dz, t: OBJ.flareT + k * 3, T: OBJ.flareT, g, role: 'push', goal: goalFor(O, ctx.me) ?? O.center }); }
}
// 照角色擺：從分波接下來的幾批裡挑（用掉的就不會再當增援 → 總量不變）
function placeRoles(O, ctx) {
  const T = O.tac, C = O.center, S = O.start, cap = budgetOf(O);
  const route = gridPath(S, C), used = [];
  let danger = 0;
  const look = Math.min(O.groups.length, 4);
  for (let n = 0; n < look; n++) {
    const g = O.groups[O.gi % O.groups.length], role = roleOf(g), dg = dangerOf(g.units);
    O.gi++;   // 沒放成的照樣輪過去（之後輪到時當一般增援）
    let at = null;
    if (role === 'anchor' && danger + dg <= cap) at = pickNear(T.long, C, 10, 28, p => p.maxL + (Math.hypot(p.x - S.x, p.z - S.z) < Math.hypot(C.x - S.x, C.z - S.z) ? 20 : 0), used);
    else if (role === 'artillery') at = pickNear(T.pit, C, 22, 45, p => p.near15, used) ?? pickNear(T.hide, C, 22, 45, () => O.rand(), used);
    else if (role === 'ambush' && danger + dg <= cap) {
      at = pickNear(T.hide, C, 0, 999, p => { const q = nearPath(route, p.x, p.z); return q.d >= 5 && q.d <= 14 && q.k > 0.25 && q.k < 0.85 ? 10 - q.d * 0.3 + O.rand() : -1e9; }, used);
      if (at && nearPath(route, at.x, at.z).d > 14) at = null;
    }
    else if (role === 'screen') { const m = route[Math.floor(route.length * 0.55)]; at = m && Math.hypot(m.x - S.x, m.z - S.z) > 30 ? m : null; }
    else if (role === 'flank' && !O.flank) { O.flank = { g, sent: false }; continue; }
    if (!at) continue;
    used.push(at);
    const Q = sendGroup(O, ctx, g, at, 'hold');
    if (!Q) continue;
    Q.roleTag = role;
    O.roles.push({ role, x: at.x, z: at.z });
    if (role === 'anchor') { for (const e of Q.members) e.hold = { x: at.x, z: at.z, r: 6 }; danger += dg; }
    if (role === 'artillery') for (const e of Q.members) e.hold = { x: at.x, z: at.z, r: 4 };
    if (role === 'ambush') { sleep(O, Q, 'ambush', { at }); danger += dg; }
    if (role === 'screen') { const a = route[Math.floor(route.length * 0.4)], b = route[Math.floor(route.length * 0.7)]; sleep(O, Q, 'screen', { at, patrol: [a, b].filter(Boolean) }); }
  }
}
// 待命的小隊：kind 'ambush'（不動，near 格內 / 被打醒，引擎發動 0.8 秒才開火）、'screen'（巡邏，看到玩家 sight 格內 / 被打醒）
function sleep(O, Q, kind, { at, patrol = null }) {
  Q.sleep = { kind, at, patrol, pi: 0, hp0: Q.members.reduce((a, e) => a + hpSum(e), 0) };
  for (const e of Q.members) { e.dormant = true; e.hold = null; if (patrol?.length) e.patrol = patrol[0]; }
}
const hpSum = e => Object.values(e.parts ?? {}).reduce((a, p) => a + p.hp, 0);
function wakeSquad(O, Q, why, alive) {
  if (!Q.sleep || Q.waking) return;
  // 危險預算：醒著的危險單位已經滿了 → 晚一點醒（除非玩家已經貼臉 8 格內，或被打）
  const dg = Q.members.filter(e => e.alive && e.gkey && DANGER.has(e.gkey)).length;
  if (why !== 'hurt' && why !== 'close' && dg && awakeDanger(alive) + dg > budgetOf(O)) return;
  Q.waking = Q.sleep.kind === 'ambush' ? OBJ.wake.fire : 0.01;
  if (Q.sleep.kind === 'ambush') { const e = Q.members.find(m => m.alive); if (e) { sfx.deploy?.(e); note(O, 'CONTACT · AMBUSH'); } }
}
function stepSleepers(O, dt, me, alive) {
  for (const Q of O.squads) {
    const S = Q.sleep;
    if (!S) continue;
    const live = Q.members.filter(e => e.alive);
    if (!live.length) { Q.sleep = null; continue; }
    if (Q.waking != null) {
      if ((Q.waking -= dt) <= 0) {
        for (const e of live) { e.dormant = false; e.patrol = null; e.hold = null; }
        Q.sleep = null; Q.waking = null; Q.awake = true; Q.hunt = true; Q.x = me.x; Q.z = me.z;
        // 叫醒附近待命的
        for (const R of O.squads) if (R !== Q && R.sleep && R.members.some(e => e.alive && Math.hypot(e.x - live[0].x, e.z - live[0].z) < OBJ.wake.alert)) wakeSquad(O, R, 'alert', alive);
      }
      continue;
    }
    // 巡邏：到了下一個點就換方向
    if (S.patrol?.length > 1) { const P = S.patrol[S.pi]; if (live.every(e => Math.hypot(e.x - P.x, e.z - P.z) < 4)) { S.pi = (S.pi + 1) % S.patrol.length; for (const e of live) e.patrol = S.patrol[S.pi]; } }
    const hurt = live.reduce((a, e) => a + hpSum(e), 0) < S.hp0 * 0.98 || live.length < Q.members.length;
    const d = Math.min(...live.map(e => Math.hypot(e.x - me.x, e.z - me.z)));
    const sees = S.kind === 'screen' && d < OBJ.wake.sight && live.some(e => { const dd = Math.hypot(me.x - e.x, me.z - e.z) || 1; return rayBlock(e.x, e.z, (me.x - e.x) / dd, (me.z - e.z) / dd, dd) >= dd - 1; });
    const carNear = O.convoy && O.convoy.cars.some(c => c.alive && Math.hypot(c.x - S.at.x, c.z - S.at.z) < 15);
    if (hurt) wakeSquad(O, Q, 'hurt', alive);
    else if (d < 8) wakeSquad(O, Q, 'close', alive);
    else if (d < OBJ.wake.near || sees || carNear) wakeSquad(O, Q, 'near', alive);
  }
}

// 已經結束的目標（多段作戰的前一段）：留下的待命小隊照樣會被叫醒（結果延續到下一段，好的壞的都一樣）
export function stepLeftover(O, dt, ctx) { if (O?.squads) stepSleepers(O, dt, ctx.me, ctx.foes.filter(e => e.alive)); }
// ctx = { me 玩家的機體, foes 敵人清單（活的死的都可以）, spawn(兵種 key, 位置, 小隊) → 機體 }
export function stepObjective(O, dt, ctx) {
  if (O.done || O.failed) return;
  const { me, foes } = ctx, alive = foes.filter(e => e.alive);
  if (!O.setup) { O.setup = true; setupObjective(O, ctx); }
  O.t += dt;
  if (O.kind === 'capture') stepCapture(O, dt, me, alive, ctx);
  if (O.kind === 'destroy') {
    for (const t of O.targets) if (!t.dead && !t.e?.alive) {
      t.dead = true; note(O, `TARGET ${t.name} DESTROYED`); counterattack(O, me, t);
      if (t.type === 'ammo') ammoBlast(O, t, alive);
    }
    if (O.targets.every(t => t.dead)) { O.done = true; note(O, 'ALL TARGETS DESTROYED'); }
  }
  if (O.kind === 'convoy') stepConvoy(O, dt, ctx);
  if (O.kind === 'garrison') {
    const F = O.fort;
    if (F.shield && !F.gen?.alive) { F.shield = false; if (F.core) F.core.takeK = 1; note(O, 'SHIELD GENERATOR DOWN'); hunters(O, me); }
    if (!F.core?.alive) { O.done = true; note(O, 'HQ DESTROYED'); }
  }
  stepSleepers(O, dt, me, alive);
  // 側翼：玩家靠近目標、或錨點被打 → 從玩家攻擊方向的側面入口進來（一次）
  if (O.flank && !O.flank.sent && me?.alive) {
    const C = O.center, near = Math.hypot(me.x - C.x, me.z - C.z) < OBJ.wake.flankNear + 20 && (O.sites ?? O.targets ?? [O.fort ?? C]).some(p => p && Math.hypot(me.x - p.x, me.z - p.z) < OBJ.wake.flankNear);
    const anchorHit = O.squads.some(Q => Q.roleTag === 'anchor' && Q.members.some(e => !e.alive || hpSum(e) < (e.hp0 ??= hpSum(e)) * 0.95));
    if (near || anchorHit) {
      O.flank.sent = true;
      const at = flankEntry(O, me);
      if (at) { O.flares.push({ x: at.x, z: at.z, dx: at.dx, dz: at.dz, t: OBJ.flareT + 4, T: OBJ.flareT + 4, g: O.flank.g, role: 'hunt', goal: null }); note(O, 'FLANKING FORCE INBOUND'); }
    }
  }
  // 信號彈時間到 → 那一批開進來
  for (let i = O.flares.length - 1; i >= 0; i--) {
    const F = O.flares[i];
    if ((F.t -= dt) > 0) continue;
    O.flares.splice(i, 1);
    sendGroup(O, ctx, F.g, F, F.role, F.goal);
  }
  // 定時增援（每種任務自己的節奏；2026-12-07 獵殺隊不再是每 3 批一批，改成目標進度觸發：hunters）
  const coming = O.flares.reduce((a, F) => a + F.g.units.length, 0);
  const stopped = O.kind === 'garrison' && !O.fort.shield;   // 駐防點：發電機打掉 → 增援停止
  if (!stopped && (O.reinT -= dt) <= 0 && O.groups.length) {
    // 危險預算：醒著的危險單位滿了 → 跳過含危險單位的批（最多看一輪）
    let g = O.groups[O.gi % O.groups.length];
    for (let k = 0; k < O.groups.length && dangerOf(g.units) && awakeDanger(alive) + dangerOf(g.units) > budgetOf(O); k++) { O.gi++; g = O.groups[O.gi % O.groups.length]; }
    const moving = alive.filter(e => e.squad?.role !== 'hold' && !e.dormant).length;   // 上限只算會走動的（守備綁在據點、待命的不佔名額）
    if (moving + coming + g.units.length <= OBJ.cap || moving === 0) {
      O.gi++; O.reinT = O.gap; O.sent++;
      const radar = O.kind === 'destroy' && O.targets.some(t => t.type === 'radar' && !t.dead) && O.sent % 2 === 0;   // 雷達站還在：每 2 批一批直接找玩家
      const role = radar ? 'hunt' : 'push', goal = role === 'hunt' ? null : goalFor(O, me);
      const at = pickEntry(O, me, goal ?? me);
      if (at) { O.flares.push({ x: at.x, z: at.z, dx: at.dx, dz: at.dz, t: OBJ.flareT, T: OBJ.flareT, g, role, goal }); note(O, 'REINFORCEMENTS INBOUND'); }
    }
  }
  // 搶點的小隊：每幾秒照現在的情況換目標（玩家正在讀條的、被佔下的）
  if ((O.retT -= dt) <= 0) {
    O.retT = OBJ.retarget;
    for (const Q of O.squads) if ((Q.role === 'push' || Q.role === 'escort') && Q.members.some(e => e.alive)) { const g = goalFor(O, me, Q); if (g) { Q.x = g.x; Q.z = g.z; } }
  }
  updateMarks(O, me);
}
// 獵殺隊（目標進度觸發）：從離玩家夠遠的入口直接找玩家；一個目標最多 OBJ.huntMax 隊
function hunters(O, me) {
  if (O.hunts >= OBJ.huntMax || !me) return;
  const g = nextGroup(O), at = g && pickEntry(O, me, me);
  if (!at) return;
  O.hunts++;
  O.flares.push({ x: at.x, z: at.z, dx: at.dx, dz: at.dz, t: OBJ.flareT + 1, T: OBJ.flareT + 1, g, role: 'hunt', goal: null, hunter: true });
  note(O, 'HUNTER TEAM INBOUND');
}
// 側翼的入口：在「玩家 → 目標」連線兩側 60～120 度的入口；沒有就照一般挑法
function flankEntry(O, me) {
  const C = O.center, base = Math.atan2(C.x - me.x, C.z - me.z);
  const side = O.entries.filter(e => { const a = Math.atan2(e.x - C.x, e.z - C.z), d = Math.abs(Math.atan2(Math.sin(a - base), Math.cos(a - base))); return d > Math.PI / 3 && d < Math.PI * 2 / 3 && Math.hypot(e.x - me.x, e.z - me.z) > 30; });
  return side.length ? side[Math.floor(O.rand() * side.length)] : pickEntry(O, me, C);
}
// 彈藥庫被打爆：波及附近的敵人（不傷玩家）
function ammoBlast(O, t, alive) {
  const x = t.e?.x ?? t.x, z = t.e?.z ?? t.z;
  explosion(x, 1, z, 2.2); sfx.explode?.({ x, z }, 1.6);
  for (const e of alive) {
    const d = Math.hypot(e.x - x, e.z - z);
    if (d > OBJ.ammoR || e === t.e) continue;
    const k = 1 - d / OBJ.ammoR * 0.6;
    hitMech(e, OBJ.ammoDmg * k, (e.x - x) / (d || 1), (e.z - z) / (d || 1), 3, 'chemical', 'torso', OBJ.ammoDmg * k, true);
  }
  note(O, 'AMMO DUMP DETONATED');
}
// 增援要去哪：據點戰 → 玩家正在讀條的據點 > 被佔下的據點（搶回來）> 離玩家最近的據點
function goalFor(O, me, Q = null) {
  const near = L => L.slice().sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0] ?? null;
  if (O.kind === 'destroy') return near(O.targets.filter(t => !t.dead));   // 去守離玩家最近、還沒被打掉的
  if (O.kind === 'garrison') return O.fort;
  if (O.kind === 'convoy') { const c = O.convoy.cars.find(e => e.alive); return c ? { x: c.x, z: c.z } : O.convoy.to; }   // 護衛：跟著車隊
  if (O.kind !== 'capture') return null;
  const S = O.sites, d = s => Math.hypot(s.x - me.x, s.z - me.z);
  const taking = S.find(s => s.pin && !s.owned);
  if (taking) return taking;
  const mine = S.filter(s => s.owned);
  if (mine.length) return Q?.goalSite && mine.includes(Q.goalSite) ? Q.goalSite : mine[Math.floor(O.rand() * mine.length)];
  return S.slice().sort((a, b) => d(a) - d(b))[0];
}
// 入口：離玩家夠遠、離目標最近（同一個入口不要連續用）
function pickEntry(O, me, goal) {
  const E = O.entries;
  if (!E.length) return null;
  const far = E.filter(e => Math.hypot(e.x - me.x, e.z - me.z) >= OBJ.entryAway && e !== O.lastEntry), list = far.length ? far : E.slice().sort((a, b) => Math.hypot(b.x - me.x, b.z - me.z) - Math.hypot(a.x - me.x, a.z - me.z)).slice(0, 2);
  let best = null, bd = Infinity;
  for (const e of list) { const d = Math.hypot(e.x - goal.x, e.z - goal.z) + O.rand() * 12; if (d < bd) { bd = d; best = e; } }
  return O.lastEntry = best;
}
// 一批空降：role = hold（綁在 at 旁邊）/ push（照路線去 goal，看到玩家才打）/ hunt（直接找玩家）
// 2026-12-06：從入口來的（at 有 dx / dz）不空降，排成一列從空氣牆外面沿著馬路開進來（e.enter，ai.js updateEnter）；守備（hold）一開場就站在據點旁邊
function sendGroup(O, ctx, g, at, role, goal = null) {
  const road = at.dx != null, pts = road ? g.units.map((u, i) => ({ x: at.x - at.dx * (OBJ.enterBack + i * OBJ.enterGap) + at.dz * (i % 2 ? 1.2 : -1.2), z: at.z - at.dz * (OBJ.enterBack + i * OBJ.enterGap) - at.dx * (i % 2 ? 1.2 : -1.2) })) : spotsAround(at, g.units.length, O.rand);
  const Q = { wave: true, awake: true, obj: true, role, hunt: role === 'hunt', rush: true, members: [], x: (goal ?? at).x, z: (goal ?? at).z, goalSite: goal?.i != null ? goal : null };
  pts.forEach((p, i) => {
    const e = ctx.spawn(g.units[i], p, Q, road || role === 'hold');
    if (!e) return;
    e.gkey = uKey(g.units[i]);
    if (road) e.enter = { x: at.x, z: at.z, dx: at.dx, dz: at.dz, t: 0 };
    e.squad = Q; Q.members.push(e);
    if (role === 'hold') e.hold = { x: at.x, z: at.z, r: OBJ.capR + 3 };
  });
  O.squads.push(Q);
  return Q.members.length ? Q : null;
}
// 空投信標（operation.js）：下一批從離玩家遠的入口直接開往 goal；回傳小隊（沒有可派的 = null）
export function sendTo(O, ctx, goal) {
  const g = nextGroup(O), at = g && pickEntry(O, ctx.me, goal);
  return at ? sendGroup(O, ctx, g, at, 'beacon', goal) : null;
}
// 固定目標、指揮所、砲塔：放在中心 c 外面 r0～r1 格的空地；耐久 × hpK；不空降（一開場就在）
function placeStatic(O, ctx, preset, c, r0, r1, hpK) {
  let p = null;
  for (let i = 0; i < 200 && !p; i++) { const a = O.rand() * Math.PI * 2, r = r0 + O.rand() * (r1 - r0) * (1 + i / 100), q = { x: c.x + Math.sin(a) * r, z: c.z + Math.cos(a) * r }; if (objOpen(q.x, q.z)) p = q; }
  p ??= { x: c.x, z: c.z };
  const Q = { wave: true, awake: true, obj: true, role: 'hold', members: [], x: p.x, z: p.z };
  const e = ctx.spawn(preset, p, Q, true);
  if (!e) return null;
  e.squad = Q; Q.members.push(e); O.squads.push(Q);
  for (const q of Object.values(e.parts)) { q.max *= hpK * OBJ.hpMul; q.hp = q.max; }
  e.objTarget = true;
  return e;
}
// 車隊：照時間一台一台從入口開出來（信號彈先亮）；每台照路線往出口開；到了出口 = 跑掉
function stepConvoy(O, dt, ctx) {
  const C = O.convoy;
  if (!C.from) { O.done = true; return; }
  if (C.left > 0 && (C.spawnT -= dt) <= 0) {
    if (C.left === OBJ.cars) {
      O.flares.push({ x: C.from.x, z: C.from.z, dx: C.from.dx, dz: C.from.dz, t: 0.01, T: 0.01, g: nextGroup(O) ?? { units: [] }, role: 'escort', goal: C.from });   // 護衛先下來
      C.len = Math.hypot(C.to.x - C.from.x, C.to.z - C.from.z) * 1.35;   // 路線長度（大約）：直線 × 1.35
      note(O, 'CONVOY ENTERING');
    }
    const p = spotsAround(C.from, 1, O.rand)[0] ?? C.from;
    const Q = { wave: true, awake: true, obj: true, role: 'car', members: [], x: C.to.x, z: C.to.z };
    const e = ctx.spawn({ ...gruntOf('tank'), label: '運輸車', armL: null, armR: null, backL: null, backR: null }, p, Q, true);
    if (e) {
      e.squad = Q; Q.members.push(e); O.squads.push(Q);
      for (const q of Object.values(e.parts)) { q.max *= OBJ.carHp * OBJ.hpMul; q.hp = q.max; }
      e.convoyCar = true; e.objTarget = true;
      e.spec.vmax = Math.max(2.2, Math.min(e.spec.vmax, C.len / OBJ.carT));
      C.cars.push(e);
    }
    C.left--; C.spawnT = OBJ.carGap;
  }
  // 雷達掃描：每 ping 秒亮 pingShow 秒（小地圖上的車才看得到）
  if ((C.pingT -= dt) <= 0) { C.pingT = OBJ.ping; C.shown = OBJ.pingShow; note(O, 'RADAR PING'); }
  C.shown = Math.max(0, C.shown - dt);
  for (const e of C.cars) {
    if (!e.alive) continue;
    e.fogVis = C.shown > 0 || Math.hypot(e.x - ctx.me.x, e.z - ctx.me.z) < 26;   // 小地圖：掃到的那幾秒、或玩家附近才看得到
    if (Math.hypot(e.x - C.to.x, e.z - C.to.z) < OBJ.exitR) { e.alive = false; e.escaped = true; C.escaped++; ctx.remove?.(e); note(O, 'CONVOY UNIT ESCAPED'); }
  }
  const k0 = C.killed;
  C.killed = C.cars.filter(e => !e.alive && !e.escaped).length;
  if (!k0 && C.killed) hunters(O, ctx.me);   // 第一台運輸車被打掉 → 獵殺隊
  // 2026-12-07：打掉一半以上就算達成（partial = 沒有全滅，獎勵打折）；不到一半 = 失敗
  if (C.left === 0 && C.cars.every(e => !e.alive)) {
    if (C.killed >= OBJ.cars * OBJ.carsWin) { O.done = true; O.partial = C.escaped > 0; note(O, C.escaped ? 'CONVOY MOSTLY DESTROYED' : 'CONVOY DESTROYED'); }
    else { O.failed = true; note(O, 'CONVOY ESCAPED'); }
  }
}
// 敵人每幀（stepMech 的 post）：運輸車照路線往出口開，不管玩家
export function objEnemyPost(O, e) {
  if (!e.convoyCar || !e.alive || e.drop) return;
  const T = O.convoy.to, d = Math.hypot(T.x - e.x, T.z - e.z) || 1;
  const f = routeDir('convoyExit', G.now, e.x, e.z, T.x, T.z) ?? { x: (T.x - e.x) / d, z: (T.z - e.z) / d };
  e.drive = { mx: f.x, mz: f.z }; e.aimYaw = Math.atan2(f.x, f.z); e.hold = null;
}
// 破壞目標的兩種：防空砲台（砲塔 + 加農砲）、雷達站（砲塔 + 長距鎖定頭 + 飛彈）
const targetPreset = type => type === 'radar' ? { ...gruntOf('turret'), label: '雷達站', head: 'radar', armR: null, backL: 'missile' } : type === 'ammo' ? { ...gruntOf('turret'), label: '彈藥庫', armL: null, armR: null, backL: null, backR: null } : { ...gruntOf('turret'), label: '防空砲台', armR: null, backR: 'cannon' };
// 目標被打掉：離它最近的入口（離玩家夠遠的）馬上放信號彈，來一批獵殺
function counterattack(O, me, t) {
  const g = nextGroup(O);
  if (!g) return;
  const at = pickEntry(O, me, t);
  if (at) { O.flares.push({ x: at.x, z: at.z, dx: at.dx, dz: at.dz, t: OBJ.flareT, T: OBJ.flareT, g, role: 'hunt', goal: null }); note(O, 'COUNTERATTACK INBOUND'); }
}
function stepCapture(O, dt, me, alive) {
  const pAlive = me?.alive && !me.drop;
  for (const s of O.sites) {
    const pin = pAlive && Math.hypot(me.x - s.x, me.z - s.z) < s.r;
    const ein = alive.some(e => !e.drop && !e.dormant && Math.hypot(e.x - s.x, e.z - s.z) < s.r);
    s.pin = pin; s.ein = ein; s.contested = pin && ein;
    // 鞏固（2026-12-07）：佔下之後連續守在圈裡 OBJ.lockT 秒（沒有敵人）→ 敵人搶不回去
    if (s.owned && !s.locked) { s.hold = pin && !ein ? s.hold + dt : 0; if (s.hold >= OBJ.lockT) { s.locked = true; s.prog = 1; note(O, `SITE ${s.name} CONSOLIDATED`); } }
    if (s.locked) continue;
    if (pin && !ein) {
      if (!s.owned) { s.prog = Math.min(1, s.prog + dt / OBJ.capT); if (s.prog >= 1) { s.owned = true; note(O, `SITE ${s.name} SECURED`); if (O.sites.filter(q => q.owned).length >= 2 && !O.huntCap) { O.huntCap = true; hunters(O, me); } } }
      else s.prog = Math.min(1, s.prog + dt / OBJ.capT);
    } else if (ein && !pin) {
      if (s.owned) { s.prog -= dt / OBJ.retakeT; if (s.prog <= 0) { s.owned = false; s.prog = 0; note(O, `SITE ${s.name} LOST`); } }
      else s.prog = Math.max(0, s.prog - dt / OBJ.retakeT);
    } else if (!pin && !ein) {
      if (s.owned) s.prog = Math.min(1, s.prog + dt / OBJ.retakeT);
      else s.prog = Math.max(0, s.prog - dt / OBJ.decayT);
    }
  }
  if (O.sites.every(s => s.owned)) { O.done = true; note(O, 'ALL SITES SECURED'); }
}

// ---------- 顯示：右上角下面那行（HUD）、小地圖的標記 ----------
export function objText(O, hostiles) {
  if (O.kind === 'capture') {
    const n = O.sites.filter(s => s.owned).length, cur = O.sites.find(s => s.pin && (!s.owned || s.prog < 1));
    const flare = O.flares.length ? ' · REINFORCEMENTS INBOUND' : '';
    const hold = O.sites.find(s => s.pin && s.owned && !s.locked && s.hold > 0);
    return `${OBJ_KINDS.capture.en} ${n}/${O.sites.length}${cur && !cur.owned ? ` · SITE ${cur.name} ${Math.round(cur.prog * 100)}%${cur.contested ? ' CONTESTED' : ''}` : ''}${hold ? ` · HOLD ${hold.name} ${Math.ceil(OBJ.lockT - hold.hold)}s` : ''} · HOSTILE ${hostiles}${flare}`;
  }
  const flare = O.flares.length ? ' · REINFORCEMENTS INBOUND' : '';
  if (O.kind === 'destroy') return `${OBJ_KINDS.destroy.en} ${O.targets.filter(t => t.dead).length}/${O.targets.length} · HOSTILE ${hostiles}${flare}`;
  if (O.kind === 'convoy') { const C = O.convoy; return `${OBJ_KINDS.convoy.en} ${C.killed}/${OBJ.cars}${C.escaped ? ` · ESCAPED ${C.escaped}` : ''}${C.shown > 0 ? ' · RADAR PING' : ` · PING ${Math.ceil(C.pingT)}s`} · HOSTILE ${hostiles}${flare}`; }
  if (O.kind === 'garrison') { const c = O.fort.core, k = c ? Math.max(0, c.parts.torso.hp / c.parts.torso.max) : 0; return `${OBJ_KINDS.garrison.en} · SHIELD ${O.fort.shield ? 'UP' : 'DOWN'} · HQ ${Math.round(k * 100)}% · HOSTILE ${hostiles}${flare}`; }
  return '';
}
// 小地圖：{ x, z, color, kind: 'site' | 'flare', label }
export function objMarks(O) {
  const out = [];
  for (const s of O.sites ?? []) out.push({ x: s.x, z: s.z, kind: 'site', label: s.name, color: s.owned ? '#60d0ff' : '#ff4fd8', locked: s.locked, prog: s.prog, edge: true });   // 鎖定 = 藍色多一圈外框（綠色只給補給 / 修復）
  for (const a of O.tac?.anchors ?? []) if (a.type === 'key') out.push({ x: a.x, z: a.z, kind: 'key', color: '#c8d0dc' });
  if (O.convoy?.path?.length) for (let i = 0; i < O.convoy.path.length; i += 3) out.push({ x: O.convoy.path[i].x, z: O.convoy.path[i].z, kind: 'path', color: '#ffb040' });
  for (const t of O.targets ?? []) if (!t.dead && t.e) out.push({ x: t.e.x, z: t.e.z, kind: 'site', label: t.name, color: t.type === 'ammo' ? '#ffb040' : '#ff4fd8', prog: 0 });
  if (O.fort) { const F = O.fort; if (F.core?.alive) out.push({ x: F.core.x, z: F.core.z, kind: 'site', label: 'H', color: '#ff4fd8', prog: 0 }); if (F.gen?.alive) out.push({ x: F.gen.x, z: F.gen.z, kind: 'site', label: 'G', color: '#ffb040', prog: 0 }); }
  if (O.convoy?.to) { const C = O.convoy; out.push({ x: C.to.x, z: C.to.z, kind: 'site', label: 'X', color: '#ffb040', prog: 0 }); for (const e of C.cars) if (e.alive && e.fogVis) out.push({ x: e.x, z: e.z, kind: 'site', label: '', color: '#ff4fd8', prog: 0 }); }
  for (const F of O.flares) out.push({ x: F.x, z: F.z, kind: 'flare', color: F.hunter || F.role === 'hunt' ? '#ffb040' : '#ff4fd8', edge: true });
  return out;
}

// ---------- 場上的標示（只有畫面；無頭跳過）----------
// 據點：地上一圈 + 讀條的圓盤 + 一道光柱（遠遠隔著大樓也看得到）+ 光柱頂端的字母；信號彈：入口一道閃的光柱
const RING_G = HEADLESS ? null : new THREE.RingGeometry(OBJ.capR - 0.3, OBJ.capR, 56), DISC_G = HEADLESS ? null : new THREE.CircleGeometry(OBJ.capR - 0.35, 48);
const BEAM_G = HEADLESS ? null : new THREE.BoxGeometry(0.3, 18, 0.3);
function letterSprite(ch) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.font = '600 46px Bahnschrift, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 32, 34);
  const m = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, depthTest: false, fog: false });
  const s = new THREE.Sprite(m); s.scale.set(2.2, 2.2, 1); s.renderOrder = 7; return s;
}
function buildMarks(O) {
  O.meshes = [];
  if (HEADLESS) return;
  for (const s of O.sites ?? []) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(RING_G, addMat(SITE_HEX.foe, 0.8)); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.07;
    const disc = new THREE.Mesh(DISC_G, addMat(SITE_HEX.mine, 0.28)); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.06; disc.scale.setScalar(0.001);
    const beam = new THREE.Mesh(BEAM_G, addMat(SITE_HEX.foe, 0.3)); beam.position.y = 9;
    const tag = letterSprite(s.name); tag.position.y = 19;
    g.add(ring, disc, beam, tag); g.position.set(s.x, 0, s.z); scene.add(g);
    for (const m of [ring, disc, beam]) m.material.depthWrite = false;
    s.mesh = { g, ring, disc, beam, tag }; O.meshes.push(g);
  }
}
function updateMarks(O, me) {
  if (HEADLESS) return;
  for (const s of O.sites ?? []) {
    const M = s.mesh; if (!M) continue;
    const hex = s.owned ? SITE_HEX.mine : SITE_HEX.foe;
    M.ring.material.color.setHex(hex); M.beam.material.color.setHex(hex);
    M.ring.material.opacity = s.contested ? 0.35 + 0.45 * Math.abs(Math.sin(G.now * 8)) : 0.8;
    M.disc.scale.setScalar(Math.max(0.001, s.prog));
    M.disc.material.color.setHex(s.owned && s.ein ? SITE_HEX.foe : SITE_HEX.mine);
    M.tag.material.color.setHex(hex);
    // 站在圈裡的時候光柱淡一點（不擋視線）
    M.beam.material.opacity = me && Math.hypot(me.x - s.x, me.z - s.z) < s.r + 4 ? 0.1 : 0.3;
  }
  // 固定目標、指揮所、發電機：頭上一道光柱 + 字母（打掉就收起來）
  const exitMark = O.convoy?.to ? { alive: !O.done && !O.failed, x: O.convoy.to.x, z: O.convoy.to.z } : null;
  const tg = [...(O.targets ?? []).map(t => [t.e, t.name, SITE_HEX.foe]), ...(O.fort ? [[O.fort.core, 'H', SITE_HEX.foe], [O.fort.gen, 'G', 0xffb040]] : []), ...(exitMark ? [[exitMark, 'X', 0xffb040]] : [])];
  O.tgtMesh ??= tg.map(([, ch, hex]) => { const g = new THREE.Group(), b = new THREE.Mesh(BEAM_G, addMat(hex, 0.3)); b.material.depthWrite = false; b.position.y = 12; const t = letterSprite(ch); t.position.y = 22; t.material.color.setHex(hex); g.add(b, t); scene.add(g); O.meshes.push(g); return g; });
  tg.forEach(([e], i) => { const g = O.tgtMesh[i]; g.visible = !!e?.alive; if (e?.alive) g.position.set(e.x, 0, e.z); });
  // 信號彈：入口一道閃的光柱
  O.flareMesh ??= [];
  while (O.flareMesh.length < O.flares.length) { const b = new THREE.Mesh(BEAM_G, addMat(SITE_HEX.foe, 0.6)); b.material.depthWrite = false; b.scale.set(2, 1.4, 2); scene.add(b); O.flareMesh.push(b); O.meshes.push(b); }
  O.flareMesh.forEach((b, i) => { const F = O.flares[i]; b.visible = !!F; if (F) { b.position.set(F.x, 12, F.z); b.material.opacity = 0.25 + 0.45 * Math.abs(Math.sin(G.now * 10)); } });
}
export function clearObjective(O) {
  if (!O?.meshes) return;
  for (const m of O.meshes) scene.remove(m);
  O.meshes = [];
}

// ---------- 自動駕駛 / 模擬的我方：照目標走 ----------
// stepMech 的 post：附近沒有看得到的敵人 → 照路線走去現在的目標；到了據點就綁在圈裡打
export function objGoal(O, e) {
  if (O.kind === 'capture') {
    const left = O.sites.filter(s => !s.owned || s.prog < 0.6);
    if (!left.length) return null;
    // 正在讀的先讀完；不然最近的
    const cur = left.find(s => Math.hypot(s.x - e.x, s.z - e.z) < s.r);
    const s = cur ?? left.slice().sort((a, b) => Math.hypot(a.x - e.x, a.z - e.z) - Math.hypot(b.x - e.x, b.z - e.z))[0];
    return { x: s.x, z: s.z, r: s.r, hold: true, key: s.name };
  }
  const go = (m, key) => m?.alive ? { x: m.x, z: m.z, r: 7, hold: false, key } : null;
  if (O.kind === 'destroy') { const t = O.targets.filter(q => !q.dead).sort((a, b) => Math.hypot(a.x - e.x, a.z - e.z) - Math.hypot(b.x - e.x, b.z - e.z))[0]; return t ? go(t.e, t.name) : null; }
  if (O.kind === 'garrison') return O.fort.shield ? go(O.fort.gen, 'G') : go(O.fort.core, 'H');
  if (O.kind === 'convoy') { const c = O.convoy.cars.filter(q => q.alive).sort((a, b) => Math.hypot(a.x - e.x, a.z - e.z) - Math.hypot(b.x - e.x, b.z - e.z))[0]; return c ? { x: c.x, z: c.z, r: 5, hold: false, key: `car${c.id}` } : O.convoy.left ? { x: O.convoy.from.x, z: O.convoy.from.z, r: 6, hold: false, key: 'from' } : null; }
  return null;
}
const seesFoe = (e, o, d) => rayBlock(e.x, e.z, (o.x - e.x) / d, (o.z - e.z) / d, d) >= d - (o.r ?? 1) - 0.5;
export function objPost(O, e, foes) { postTo(e, objGoal(O, e), foes); }
// 走去 g（{ x, z, r, hold, key }）；near / far：多近的敵人（或看得到的多遠）就先打（operation.js 補給：彈藥快沒了只理會貼臉的）
export function postTo(e, g, foes, near = 12, far = 22) {
  if (!g) { e.hold = null; return; }
  const d = Math.hypot(g.x - e.x, g.z - e.z);
  e.hold = g.hold && d < g.r + 6 ? { x: g.x, z: g.z, r: g.r - 1.5 } : null;
  // 12 格內有敵人、或 22 格內看得到 → 照原本的打（hold 會把它留在圈裡）
  for (const o of foes) { if (!o.alive || o.drop || o.dormant) continue; const od = Math.hypot(o.x - e.x, o.z - e.z); if (od < near || (od < far && seesFoe(e, o, od))) return; }
  if (d < g.r - 2) { e.drive = { mx: 0, mz: 0 }; return; }
  const f = routeDir(`obj${g.key ?? ''}`, G.now, e.x, e.z, g.x, g.z) ?? { x: (g.x - e.x) / d, z: (g.z - e.z) / d };
  e.drive = { mx: f.x, mz: f.z };
  e.aimYaw = Math.atan2(f.x, f.z);
}
