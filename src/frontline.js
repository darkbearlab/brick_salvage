// ---------- 大戰線（獨立模式，原型，2026-12-11；提案 docs/FRONTLINE_PROPOSAL.md）----------
// 玩家開整備組好的機體（藍軍），跟一千多個步兵、雙方的雜魚機一起搶據點；打下敵方本陣就贏、自己的本陣被打下就輸（被擊墜在本陣重新出擊）
// 地圖 360 × 240：左邊藍軍本陣、右邊紅軍本陣，中間上中下三路，每路雙方各一個據點（共 6 個 + 2 個本陣）
//   地形混搭：據點周圍是廢村（小建築）+ 幾段戰壕和鐵絲網；路跟路之間是岩丘（打不壞）；正中間一條深溝（像河，三座橋 + 兩個淺灘）；無人地帶有彈坑
// 據點：兵站（一直生步兵小隊）、補給站（補彈藥）；本陣兩種都算。圈裡只有一方 → 慢慢佔領（玩家算 10 人、雜魚機 5 人、王牌 8 人）；本陣要先拿下對方那半邊 3 個據點裡的 2 個才能打
// 士氣：每個據點周圍一圈是一個區段，雙方各一個數值（0～100）
//   上升：佔領、打倒敵方王牌、增援到、玩家在附近；下降：失守、短時間死很多人、玩家被擊墜
//   高（≥ attack）→ 往同一路的下一個敵方據點推；中間 → 守在自己的最前面那個據點；低（< shaken）→ 打得少、退回後面那個據點；0 → 潰逃回本陣
// 事件（原型三個）：總攻擊（固定時間，紅軍挑一路全力進攻）、側翼告急（我方據點快丟了）、王牌突襲（敵方王牌帶雜魚從地圖邊切進我方補給站）
import * as THREE from 'three';
import { G, HEADLESS, scene } from './core.js';
import { INF, INF_HOOK, goalField, spawnSquadAt, liveSquads, orderSquad, holdSquad, infCount, startInfantry, updateInfantry } from './infantry.js';
import { mechs } from './mech.js';
import { ROUTE } from './pathing.js';

export const FRONT = {
  W: 360, H: 240,
  limit: 20 * 60,                       // 時間上限（秒）：到了比據點數
  capR: 11, capT: 20, playerW: 10, gruntW: 5, aceW: 8,
  squads0: { blue: 50, red: 52 },       // 開場幾隊（每隊 10 人）
  cap: { blue: 75, red: 78 },           // 最多幾隊（合計 ≤ 1520 人，infantry.js MAX_ALIVE 1600）
  every: { barracks: 9, hq: 7 },        // 兵站 / 本陣每幾秒生一隊
  grunts: { red: { every: 22, n: 3, cap: 14 }, blue: { every: 26, n: 2, cap: 10 } },   // 2026-12-11 試玩：紅軍 24 台全堆在兵站、全部打玩家 → 每秒吃 149 點；改成只從本陣出、最多 14 台
  spawnSafe: 35, spawnBack: 18,         // 兵站附近 35 格有敵人就不生兵；生在據點往自己本陣退 18 格的地方（不在圈裡一直補）
  units: ['jeep', 'jeep', 'ifv', 'ifv', 'tank', 'atgm', 'trooper', 'trooper', 'bazooka', 'mortar'],
  garrison: 3,                          // 每個自己的據點留幾隊守
  push: 1.25,                           // 一路上我方小隊是敵方的幾倍就往前推（不管士氣，只要沒動搖）
  morale: { base: 50, drift: 0.4, capture: 30, lose: 30, ace: 40, aceR: 90, lossN: 30, lossK: 12, near: 0.6, nearR: 28, fear: 0.3, reinforce: 10, attack: 65, shaken: 30, routT: 15, after: 25, down: 10 },
  regen: 0.012, regenR: 30,             // 在自己的區段裡：每秒回 1.2% 耐久（每個沒壞的部位）
  supplyR: 12, supplyK: 0.08,           // 補給站 / 本陣附近：每秒補 8% 彈藥
  killR: 22, ammoPer: 20, ammoK: 0.1,   // 玩家附近倒下 20 個敵兵 → 實彈武器補 10%
  vsPlayer: 0.4, vsPlayerAT: 0.35, capOnMech: 8, capAT: 2, mechFoeCap: 4,   // 刮痧不淹死：步兵機槍打玩家 ×0.4、無後座力砲 ×0.35；同一台機體最多 8 個機槍手、2 個砲手、4 台敵方雜魚機（14 格內的照打）
  capWin: 1.5,                          // 佔領：圈裡攻方的人數是守方的 1.5 倍以上才會讀條（玩家算 10 人）
  follow: 45,                           // 玩家離某一路的下一個敵方據點 45 格內 → 那一路的我軍跟著往前打
  assaults: [180, 540, 900],            // 總攻擊的時間（秒）
  raidAt: 360, raidEvery: 360, raidEarly: 150,   // 王牌突襲：第 6 分鐘起每 6 分鐘；藍軍先拿下紅軍那半邊的據點 → 最早 150 秒就來
  respawn: 6,
  routes: 1,                            // 雜魚機的路線場每幀最多重算幾份（pathing.js ROUTE.perFrame，離開時還原成 3）
};
const LANE_NAMES = ['北', '中', '南'];
const TEAM_HEX = { blue: 0x60d0ff, red: 0xff4fd8 };   // 標示的顏色 = 陣營（marker grammar）
const TEAM_CSS = { blue: '#60d0ff', red: '#ff4fd8' };
const other = t => t === 'blue' ? 'red' : 'blue';

// ---------- 地圖 ----------
export function frontMap(seed = 11) {
  const Wd = FRONT.W, Hd = FRONT.H;
  let s = seed;
  const rnd = () => { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (s >>> 0) / 4294967296; };
  const g = Array.from({ length: Hd }, (_, r) => Array.from({ length: Wd }, (_, c) => (r === 0 || c === 0 || r === Hd - 1 || c === Wd - 1) ? '#' : '.'));
  const inside = (c, r) => c > 0 && r > 0 && c < Wd - 1 && r < Hd - 1;
  const blob = (c0, r0, rr, ch, ok = () => true) => { for (let r = Math.floor(r0 - rr); r <= r0 + rr; r++) for (let c = Math.floor(c0 - rr); c <= c0 + rr; c++) if (inside(c, r) && (r - r0) ** 2 + (c - c0) ** 2 < rr * rr && ok(c, r)) g[r][c] = ch; };
  // 據點（c, r）
  const LR = [48, 120, 192];
  const P = [
    { label: 'H', team: 'blue', type: 'hq', lane: -1, c: 34, r: 120 },
    { label: 'A', team: 'blue', type: 'barracks', lane: 0, c: 112, r: LR[0] },
    { label: 'B', team: 'blue', type: 'supply', lane: 1, c: 120, r: LR[1] },
    { label: 'C', team: 'blue', type: 'barracks', lane: 2, c: 112, r: LR[2] },
    { label: 'D', team: 'red', type: 'barracks', lane: 0, c: 248, r: LR[0] },
    { label: 'E', team: 'red', type: 'supply', lane: 1, c: 240, r: LR[1] },
    { label: 'F', team: 'red', type: 'barracks', lane: 2, c: 248, r: LR[2] },
    { label: 'H', team: 'red', type: 'hq', lane: -1, c: 326, r: 120 },
  ];
  const nearPt = (c, r, d) => P.some(p => Math.hypot(p.c - c, p.r - r) < d);
  // 地面：荒地、泥地斑塊
  for (let k = 0; k < 160; k++) blob(4 + rnd() * (Wd - 8), 4 + rnd() * (Hd - 8), 2 + rnd() * 7, rnd() < 0.7 ? 'd' : 'm');
  // 岩丘：路跟路之間（r ≈ 84、156）一串，留缺口；據點、本陣、各路主要通道附近不放
  const laneFree = (c, r) => LR.every(y => Math.abs(r - y) > 12) && !nearPt(c, r, 22) && Math.abs(c - 180) > 9;
  for (const band of [84, 156]) for (let c = 50; c < 312; c += 7 + rnd() * 6) {
    if (rnd() < 0.22) { c += 10; continue; }   // 缺口
    blob(c, band + (rnd() - 0.5) * 14, 3 + rnd() * 5, '#', laneFree);
  }
  for (let k = 0; k < 14; k++) blob(60 + rnd() * 240, 10 + rnd() * 220, 2 + rnd() * 3, '#', laneFree);   // 零星的大石頭
  // 深溝（河）：正中間蜿蜒，寬 5；三座橋（三路）+ 兩個淺灘（4 格）
  const rc = r => 180 + 9 * Math.sin(r / 38) + 4 * Math.sin(r / 13 + 1);
  const cross = r => LR.some(y => Math.abs(r - y) < 5) || [84, 156].some(y => Math.abs(r - y) < 2.5);
  for (let r = 1; r < Hd - 1; r++) { if (cross(r)) continue; const x = rc(r); for (let c = Math.floor(x - 2.5); c <= x + 2.5; c++) if (inside(c, r)) g[r][c] = 'v'; }
  // 彈坑（無人地帶）：當掩護
  const lines = [];
  for (let k = 0, tries = 0; k < 90 && tries < 3000; tries++) {
    const c0 = 140 + rnd() * 80, r0 = 6 + rnd() * (Hd - 12), rr = 1.1 + rnd() * 0.9, cells = [];
    if (Math.abs(c0 - rc(r0)) < 6) continue;
    for (let r = Math.floor(r0 - rr); r <= r0 + rr; r++) for (let c = Math.floor(c0 - rr); c <= c0 + rr; c++) if ((r + 0.5 - r0) ** 2 + (c + 0.5 - c0) ** 2 < rr * rr && inside(c, r) && g[r][c] !== '#' && g[r][c] !== 'v') cells.push([c, r]);
    if (cells.length < 3 || lines.some(L => Math.hypot(L.c - c0, L.r - r0) < rr + L.rr + 1.5)) continue;
    for (const [c, r] of cells) if (rnd() < 0.5) g[r][c] = 'd';
    lines.push({ c: c0, r: r0, rr, dir: 0, crater: true, cells }); k++;
  }
  // 廢村：每個據點周圍 5～7 棟小建築（1～2 層），中間留一塊空地（佔領的圈）
  const buildings = [];
  const free = (c, r, w, h) => { for (let y = r - 1; y <= r + h; y++) for (let x = c - 1; x <= c + w; x++) if (!inside(x, y) || g[y][x] === '#' || g[y][x] === 'v' || g[y][x] === 'B') return false; return true; };
  const addB = (c, r, w, h, f, st) => { buildings.push([c, r, w, h, f, st]); for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) g[y][x] = 'B'; };
  for (const p of P) {
    const n = p.type === 'hq' ? 8 : 5 + Math.floor(rnd() * 3);
    for (let k = 0, tries = 0; k < n && tries < 200; tries++) {
      const a = rnd() * 6.28, d = 12 + rnd() * 7, w = 3 + Math.floor(rnd() * 4), h = 3 + Math.floor(rnd() * 4);
      const c = Math.round(p.c + Math.cos(a) * d - w / 2), r = Math.round(p.r + Math.sin(a) * d - h / 2);
      if (free(c, r, w, h)) { addB(c, r, w, h, 1 + (rnd() < 0.35 ? 1 : 0), Math.floor(rnd() * 3)); k++; }
    }
  }
  // 戰壕：每個據點朝敵方那一邊兩段鋸齒（約 26 格長），本陣前面一段長的；前面一道鐵絲網（留缺口）
  const wire = [];
  const trenchAt = (c, r0, r1, dir) => {
    const cells = [];
    for (let r = r0; r < r1; r++) {
      const zig = Math.floor(r / 6) % 2 ? 2 : 0, cc = c + zig * dir;
      for (const x of [cc, cc + 1]) if (inside(x, r) && (g[r][x] === '.' || g[r][x] === 'd' || g[r][x] === 'm')) cells.push([x, r]);
      if (r % 6 === 0) for (let k = 0; k <= 2; k++) { const x = c + k * dir; if (inside(x, r) && g[r][x] !== '#' && g[r][x] !== 'v' && g[r][x] !== 'B') cells.push([x, r], [x + 1, r]); }
    }
    if (cells.length) lines.push({ c, dir, cells });
    for (let r = r0; r < r1; r++) { if (r % 10 < 2) continue; for (const x of [c + dir * 6, c + dir * 7]) if (inside(x, r) && g[r][x] !== '#' && g[r][x] !== 'v' && g[r][x] !== 'B') wire.push([x, r]); }
  };
  for (const p of P) {
    const dir = p.team === 'blue' ? 1 : -1;
    if (p.type === 'hq') trenchAt(p.c + dir * 20, p.r - 34, p.r + 34, dir);
    else { trenchAt(p.c + dir * 16, p.r - 16, p.r - 2, dir); trenchAt(p.c + dir * 13, p.r + 3, p.r + 17, dir); }
  }
  const pts = P.map((p, i) => ({ ...p, id: i, home: p.team, x: p.c - Wd / 2 + 0.5, z: p.r - Hd / 2 + 0.5 }));
  return { id: 'frontline', W: Wd, H: Hd, grid: g, buildings, rocks: [], side: Wd / 2 - 8, trenches: lines, wire, infantry: true, points: pts };
}

// ---------- 狀態 ----------
let F = null;   // { map, pts, ctx, t, ... }
export const frontInfo = () => F;

// ctx：{ toast(text), spawn(team, kind, at, opts) → 機體, player() → 玩家機體, enemies }
export function startFront(map, ctx) {
  clearFront();
  F = { map, ctx, t: 0, tick: 0, pts: map.points.map(p => ({ ...p, owner: p.team, prog: 0, capBy: null, morale: { blue: FRONT.morale.base, red: FRONT.morale.base }, loss: { blue: 0, red: 0 }, rout: { blue: 0, red: 0 }, spT: 3 + Math.random() * 4, warnT: 0 })),
    gT: { blue: 8, red: 4 }, assaultI: 0, raidT: FRONT.raidAt, raid: null, aces: [], kills: 0, banner: null, result: null, stat: { caps: { blue: 0, red: 0 }, aces: 0, downs: 0 } };
  startInfantry(map, { none: true });
  INF.capOnMech = FRONT.capOnMech; INF.capAT = FRONT.capAT; INF.vsPlayer = FRONT.vsPlayer; INF.vsPlayerAT = FRONT.vsPlayerAT; INF.mechFoeCap = FRONT.mechFoeCap; INF.noFF = true;
  INF_HOOK.onDeath = onDeath;
  ROUTE.perFrame = FRONT.routes;   // 整張圖都算得到的路線場一份 5～9 毫秒：大地圖上每幀最多重算 1 份（不然 3 份一起算會卡到 26 毫秒）
  for (const p of F.pts) p.F = goalField(p.x, p.z, 4);
  // 開場：每個據點先放守備，剩下的放在本陣 / 兵站，分到三路
  for (const team of ['blue', 'red']) {
    const own = F.pts.filter(p => p.owner === team);
    let n = FRONT.squads0[team];
    for (const p of own) for (let k = 0; k < FRONT.garrison && n > 0; k++, n--) newSquad(team, p, p.lane < 0 ? k % 3 : p.lane, 'garrison');
    for (let k = 0; n > 0; k++, n--) { const p = own[k % own.length]; newSquad(team, p, p.lane < 0 ? k % 3 : p.lane); }
  }
  buildMarks();
  buildBar();
  // 雜魚機：開場各一些
  for (const team of ['blue', 'red']) for (let i = 0; i < (team === 'red' ? 12 : 5); i++) spawnGrunt(team);
}
function newSquad(team, p, lane, task = null, back = 0) {
  const S = spawnSquadAt(team, p.x - (team === 'blue' ? 1 : -1) * back + (Math.random() - 0.5) * 14, p.z + (Math.random() - 0.5) * 14);
  if (!S) return null;
  S.fr = { lane, task, pt: task === 'garrison' ? p.id : null };
  return S;
}
function spawnGrunt(team, at = null) {
  const p = F.pts.find(q => q.type === 'hq' && q.home === team && q.owner === team) ?? F.pts.find(q => q.owner === team);
  if (!p) return null;
  if (!at && p.type === 'hq' && threatened(p, team)) return null;   // 本陣被攻：不在圈裡生雜魚機（2026-12-11 試玩：生在圈裡 → 清空了也讀不了條）
  const back = team === 'blue' ? -1 : 1;
  const pos = at ?? { x: p.x + back * (FRONT.capR + 6 + Math.random() * 6), z: p.z + (Math.random() - 0.5) * 30 };   // 生在本陣後面、圈外
  return F.ctx.spawn(team, FRONT.units[Math.floor(Math.random() * FRONT.units.length)], pos);
}
export function clearFront() {
  if (!F) return;
  ROUTE.perFrame = 3;
  for (const m of F.marks ?? []) scene.remove(m.g);
  F.bar?.remove();
  F = null;
}

// ---------- 每幀 ----------
// 回傳 'win' / 'lose' / 'draw'（結束時一次）
export function stepFront(dt, enemies) {
  if (!F || F.result) return null;
  F.t += dt;
  updateInfantry(dt, enemies);
  const me = F.ctx.player();
  stepPlayer(dt, me);
  if ((F.tick -= dt) <= 0) {
    const k = 0.5 + -F.tick; F.tick = 0.5;
    stepCapture(k);
    stepMorale(k, me);
    stepSpawns(k, enemies);
    stepEvents(k, enemies, me);
    if (Math.floor(F.t / 2) !== Math.floor((F.t - k) / 2)) command();
    drawBar();
  }
  updateMarks(me);
  // 本陣被打下 = 結束；時間到 = 比據點數
  const hq = t => F.pts.find(p => p.type === 'hq' && p.home === t);
  if (hq('red').owner === 'blue') F.result = 'win';
  else if (hq('blue').owner === 'red') F.result = 'lose';
  else if (F.t >= FRONT.limit) { const n = t => F.pts.filter(p => p.owner === t).length; F.result = n('blue') > n('red') ? 'win' : n('blue') < n('red') ? 'lose' : 'draw'; }
  return F.result;
}
// 玩家：自己的區段裡回耐久、補給站附近補彈藥
function stepPlayer(dt, me) {
  if (!me?.alive || me.drop) return;
  const ehq = F.pts.find(p => p.type === 'hq' && p.home === 'red');
  if (ehq.owner === 'red' && !canTake(ehq, 'blue') && Math.hypot(me.x - ehq.x, me.z - ehq.z) < FRONT.capR + 8 && F.t > (F.lockT ?? 0)) {
    F.lockT = F.t + 20;
    const left = F.pts.filter(q => q.type !== 'hq' && q.home === 'red' && q.owner === 'red').map(q => q.label).join('、');
    banner(`敵方本陣還鎖著：先拿下 ${left} 其中 ${2 - F.pts.filter(q => q.type !== 'hq' && q.home === 'red' && q.owner === 'blue').length} 個`, 6);
  }
  const near = nearestPt(me.x, me.z);
  if (near.owner === 'blue' && Math.hypot(near.x - me.x, near.z - me.z) < FRONT.regenR)
    for (const p of Object.values(me.parts ?? {})) if (p.hp > 0 && !p.broken) p.hp = Math.min(p.max, p.hp + p.max * FRONT.regen * dt);
  for (const p of F.pts) if (p.owner === 'blue' && p.type !== 'barracks' && Math.hypot(p.x - me.x, p.z - me.z) < FRONT.supplyR)
    for (const g of Object.values(me.guns ?? {})) if (g.max !== Infinity && g.max != null) g.ammo = Math.min(g.max, g.ammo + g.max * FRONT.supplyK * dt);
}
const nearestPt = (x, z) => { let b = F.pts[0], bd = Infinity; for (const p of F.pts) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = p; } } return b; };
function onDeath(s) {
  if (!F) return;
  const p = nearestPt(s.x, s.z);
  p.loss[s.team]++;
  const me = F.ctx.player();
  if (s.team === 'red' && me?.alive && Math.hypot(s.x - me.x, s.z - me.z) < FRONT.killR && ++F.kills % FRONT.ammoPer === 0)
    for (const g of Object.values(me.guns ?? {})) if (g.max !== Infinity && g.max != null) g.ammo = Math.min(g.max, g.ammo + Math.ceil(g.max * FRONT.ammoK));
}
// 玩家被擊墜：那一區藍軍士氣下降
export function frontPlayerDown(me) {
  if (!F) return;
  F.stat.downs++;
  const p = nearestPt(me.x, me.z);
  p.morale.blue = Math.max(0, p.morale.blue - FRONT.morale.down);
}
export const frontRespawnAt = map => { const p = (map?.points ?? F.pts).find(q => q.type === 'hq' && (q.home ?? q.team) === 'blue'); return { x: p.x + 8, z: p.z }; };

// ---------- 佔領 ----------
const canTake = (p, t) => {
  if (p.type !== 'hq') return true;
  return F.pts.filter(q => q.type !== 'hq' && q.home === p.home && q.owner === t).length >= 2;   // 本陣：要先拿下那半邊 3 個據點裡的 2 個
};
function stepCapture(dt) {
  for (const p of F.pts) {
    const n = infCount(p.x, p.z, FRONT.capR), st = { blue: n.blue, red: n.red };
    for (const m of mechs) if (m.alive && !m.drop && (m.team === 'blue' || m.team === 'red') && Math.hypot(m.x - p.x, m.z - p.z) < FRONT.capR) st[m.team] += m.isPlayer ? FRONT.playerW : m.grunt ? FRONT.gruntW : FRONT.aceW;
    const t = other(p.owner), win = st[t] > 0 && st[t] >= st[p.owner] * FRONT.capWin;   // 攻方壓過守方 1.5 倍就讀條（不用清到一個不剩）
    p.contested = st.blue > 0 && st.red > 0 && !win;
    if (win && canTake(p, t)) {
      if (p.capBy !== t) { p.capBy = t; p.prog = 0; }
      p.prog += dt * Math.min(3, Math.max(0.5, (st[t] - st[p.owner]) / 10)) / FRONT.capT;
      if (p.prog >= 1) capture(p, t);
    } else if (!p.contested) { p.prog = Math.max(0, p.prog - dt / FRONT.capT); if (!p.prog) p.capBy = null; }
  }
}
function capture(p, t) {
  const M = FRONT.morale, l = p.owner;
  p.owner = t; p.prog = 0; p.capBy = null; p.spT = 6;
  F.stat.caps[t]++;
  p.morale[t] = Math.min(100, p.morale[t] + M.capture); p.morale[l] = Math.max(0, p.morale[l] - M.lose);
  for (const q of F.pts) if (q !== p && Math.hypot(q.x - p.x, q.z - p.z) < 160) { q.morale[t] = Math.min(100, q.morale[t] + M.capture / 2); q.morale[l] = Math.max(0, q.morale[l] - M.lose / 2); }
  const name = p.type === 'hq' ? (p.home === 'blue' ? '我方本陣' : '敵方本陣') : `${p.label} 據點`;
  F.ctx.toast(t === 'blue' ? `拿下${name}` : `${name}失守`);
  if (t === 'red' && p.home === 'blue' && p.type === 'supply') banner('補給站失守：回本陣補彈藥', 6);
}

// ---------- 士氣 ----------
function stepMorale(dt, me) {
  const M = FRONT.morale;
  for (const p of F.pts) for (const t of ['blue', 'red']) {
    let v = p.morale[t];
    if (p.rout[t] > 0) { if ((p.rout[t] -= dt) <= 0) { p.rout[t] = 0; v = M.after; } p.morale[t] = v; continue; }
    v += Math.sign(M.base - v) * Math.min(Math.abs(M.base - v), M.drift * dt);   // 慢慢回到 50
    if (me?.alive && Math.hypot(me.x - p.x, me.z - p.z) < M.nearR) v += (t === 'blue' ? M.near : -M.fear) * dt;   // 玩家在附近：己方安心、敵方害怕
    p.loss[t] *= Math.pow(0.9, dt);   // 傷亡慢慢淡掉（約 10 秒）
    if (p.loss[t] > M.lossN) { p.loss[t] -= M.lossN; v -= M.lossK; }
    v = Math.max(0, Math.min(100, v));
    if (v <= 0) { p.rout[t] = M.routT; if (p.owner === t || nearSquads(t, p) > 2) F.ctx.toast(t === 'blue' ? `${p.label} 一帶我軍潰逃` : `${p.label} 一帶敵軍潰逃`); }
    p.morale[t] = v;
  }
  // 王牌：打倒 → 附近敵方士氣大跌、我方大振
  for (const A of F.aces) if (!A.done && !A.e.alive) {
    A.done = true; F.stat.aces++;
    for (const p of F.pts) if (Math.hypot(p.x - A.e.x, p.z - A.e.z) < M.aceR) { p.morale.red = Math.max(0, p.morale.red - M.ace); p.morale.blue = Math.min(100, p.morale.blue + M.ace); }
    F.ctx.toast('擊倒敵方王牌：附近我軍士氣大振');
  }
}
const threatened = (p, t) => infCount(p.x, p.z, FRONT.spawnSafe)[other(t)] > 0 || mechs.some(m => m.alive && m.team === other(t) && Math.hypot(m.x - p.x, m.z - p.z) < FRONT.spawnSafe);
const nearSquads = (t, p) => liveSquads().filter(S => S.team === t && Math.hypot(S.x - p.x, S.z - p.z) < 30).length;

// ---------- 生兵 ----------
function stepSpawns(dt, enemies) {
  const count = { blue: 0, red: 0 };
  for (const S of liveSquads()) count[S.team]++;
  for (const p of F.pts) {
    if (p.type === 'supply' || (p.spT -= dt) > 0) continue;
    p.spT = FRONT.every[p.type];
    const t = p.owner;
    if (count[t] >= FRONT.cap[t] || p.contested || threatened(p, t)) continue;
    const me = F.ctx.player(), lane = p.lane >= 0 ? p.lane : t === 'blue' && me?.alive && Math.random() < 0.5 ? nearestPt(me.x, me.z).lane >= 0 ? nearestPt(me.x, me.z).lane : weakLane(t) : weakLane(t);
    if (newSquad(t, p, lane, null, p.type === 'hq' ? 0 : FRONT.spawnBack)) { count[t]++; p.morale[t] = Math.min(100, p.morale[t] + FRONT.morale.reinforce * 0.2); }
  }
  for (const t of ['blue', 'red']) {
    const R = FRONT.grunts[t];
    if ((F.gT[t] -= dt) > 0) continue;
    F.gT[t] = R.every;
    for (const e of enemies.slice()) if (!e.alive && !F.aces.some(A => A.e === e && !A.done)) F.ctx.remove?.(e);
    const live = enemies.filter(e => e.alive && e.grunt && e.team === t).length;
    for (let i = 0; i < R.n && live + i < R.cap; i++) spawnGrunt(t);
  }
}
// 這一隊要去哪一路：我方在那一路的據點越少、敵方越多 → 越需要人
function weakLane(t) {
  let best = 1, bs = Infinity;
  for (let L = 0; L < 3; L++) {
    const mine = liveSquads().filter(S => S.team === t && S.fr?.lane === L).length;
    const foe = liveSquads().filter(S => S.team !== t && S.fr?.lane === L).length;
    const sc = mine - foe * 0.8 + Math.random() * 2;
    if (sc < bs) { bs = sc; best = L; }
  }
  return best;
}

// ---------- 指揮（每 2 秒）：守備、推進、後退、潰逃 ----------
// 每一路照順序：藍軍本陣 → 藍軍那一路的據點 → 紅軍那一路的據點 → 紅軍本陣
function laneOrder(L) {
  const hb = F.pts.find(p => p.type === 'hq' && p.home === 'blue'), hr = F.pts.find(p => p.type === 'hq' && p.home === 'red');
  const mid = F.pts.filter(p => p.lane === L).sort((a, b) => a.x - b.x);
  return [hb, ...mid, hr];
}
function command() {
  const M = FRONT.morale;
  const sq = liveSquads().filter(S => S.fr);
  // 潰逃
  for (const S of sq) {
    const p = nearestPt(S.x, S.z), hq = F.pts.find(q => q.type === 'hq' && q.home === S.team);
    if (S.rout) { if (Math.hypot(S.x - hq.x, S.z - hq.z) < 16) { S.rout = false; S.fireK = 1; S.fr.task = null; holdSquad(S, hq.x + (Math.random() - 0.5) * 16, hq.z + (Math.random() - 0.5) * 20); } continue; }
    if (p.rout[S.team] > 0 && Math.hypot(S.x - p.x, S.z - p.z) < 40) { S.rout = true; S.fr.task = 'rout'; S.hold = false; S.goalF = hq.F; S.state = 'move'; }
  }
  for (const team of ['blue', 'red']) {
    const mine = sq.filter(S => S.team === team && !S.rout);
    // 守備：每個自己的據點留 FRONT.garrison 隊（先找已經在那裡的、再找最近的）
    for (const S of mine) if (S.fr.task === 'garrison' && F.pts[S.fr.pt]?.owner !== team) S.fr.task = null;
    for (const p of F.pts) {
      if (p.owner !== team) continue;
      let have = mine.filter(S => S.fr.task === 'garrison' && S.fr.pt === p.id).length;
      while (have < FRONT.garrison) {
        let best = null, bd = Infinity;
        for (const S of mine) if (S.fr.task !== 'garrison') { const d = Math.hypot(S.x - p.x, S.z - p.z); if (d < bd) { bd = d; best = S; } }
        if (!best || bd > 90) break;
        best.fr.task = 'garrison'; best.fr.pt = p.id; have++;
      }
    }
    for (const S of mine) if (S.fr.task === 'garrison') goHold(S, F.pts[S.fr.pt]);
    // 其他：照那一路的最前線、士氣決定
    for (let L = 0; L < 3; L++) {
      const ord = team === 'blue' ? laneOrder(L) : laneOrder(L).reverse();
      let fi = 0;
      for (let i = 0; i < ord.length; i++) if (ord[i].owner === team) fi = i; else break;
      const front = ord[fi], target = ord[fi + 1] && canTake(ord[fi + 1], team) ? ord[fi + 1] : null, back = ord[Math.max(0, fi - 1)];
      const mor = front.morale[team];
      // 人多就推：這一路我方的小隊比敵方多 FRONT.push 倍（士氣沒有動搖）→ 也往前打
      const n = { blue: 0, red: 0 }; for (const S of sq) if (!S.rout && S.fr.lane === L && S.fr.task !== 'garrison') n[S.team]++;
      const strong = n[team] >= Math.max(4, n[other(team)] * FRONT.push);
      const me = F.ctx.player(), lead = team === 'blue' && target && me?.alive && Math.hypot(me.x - target.x, me.z - target.z) < FRONT.follow;   // 玩家打到前面去了：跟上
      for (const S of mine) {
        if (S.fr.task === 'garrison' || S.fr.lane !== L) continue;
        S.fireK = mor < M.shaken ? 0.5 : 1;
        if (target && mor >= M.shaken && (mor >= M.attack || strong || lead || target.morale[team] >= M.attack || target.capBy === team)) { S.fr.task = 'attack'; goHold(S, target, 0.6); }
        else if (mor < M.shaken && back !== front) { S.fr.task = 'fallback'; goHold(S, back); }
        else { S.fr.task = 'front'; goHold(S, front, 1, team === 'blue' ? 1 : -1); }
      }
    }
  }
}
// 往據點走，到了（離中心 < 圈的 k 倍）就在附近守；fw：往前（敵方那一邊）偏一點守
function goHold(S, p, k = 1, fw = 0) {
  const d = Math.hypot(S.x - p.x, S.z - p.z);
  if (d < FRONT.capR * Math.max(0.6, k) + 2) {
    if (!S.hold || S.fr.holdAt !== p.id) { holdSquad(S, p.x + fw * 8 + (Math.random() - 0.5) * 12, p.z + (Math.random() - 0.5) * 18); S.fr.holdAt = p.id; }
  } else if (S.goalF !== p.F || S.hold) { orderSquad(S, p.F); S.fr.holdAt = null; }
}

// ---------- 事件 ----------
function banner(text, sec) { F.banner = { text, until: F.t + sec }; }
function stepEvents(dt, enemies, me) {
  // 總攻擊：紅軍挑藍軍士氣最低的那一路，全力推（士氣 +40、補 10 隊 + 6 台雜魚）
  const at = FRONT.assaults[F.assaultI];
  if (at != null && F.t >= at) {
    F.assaultI++;
    let L = 1, low = Infinity;
    for (let k = 0; k < 3; k++) { const ord = laneOrder(k), bf = ord.filter(p => p.owner === 'blue').pop(); if (bf.morale.blue < low) { low = bf.morale.blue; L = k; } }
    const ord = laneOrder(L), src = [...ord].reverse().find(p => p.owner === 'red' && p.type !== 'supply') ?? ord[ord.length - 1];
    for (const p of ord) p.morale.red = Math.min(100, p.morale.red + 40);
    for (let i = 0; i < 10; i++) newSquad('red', src, L);
    for (let i = 0; i < 6; i++) spawnGrunt('red', { x: src.x + (Math.random() - 0.5) * 18, z: src.z + (Math.random() - 0.5) * 18 });
    banner(`敵軍總攻擊：${LANE_NAMES[L]}路`, 10); F.ctx.toast(`敵軍總攻擊・${LANE_NAMES[L]}路`);
  }
  // 側翼告急：我方據點快被拿下、或那一區我軍快崩
  for (const p of F.pts) {
    if (p.owner !== 'blue' || F.t < p.warnT) continue;
    if ((p.capBy === 'red' && p.prog > 0.35) || (p.morale.blue < 30 && nearSquads('red', p) > 1)) {
      p.warnT = F.t + 45;
      banner(`${p.type === 'hq' ? '本陣' : p.label + ' 據點'}告急`, 8); F.ctx.toast(`${p.type === 'hq' ? '本陣' : p.label + ' 據點'}告急`);
    }
  }
  // 王牌突襲：從地圖上 / 下邊切進我方的補給站（沒有就挑離紅軍最近的我方據點），帶 5 台雜魚
  const pushed = F.pts.some(p => p.home === 'red' && p.type !== 'hq' && p.owner === 'blue');
  if (F.t >= F.raidT || (pushed && !F.raidN && F.t >= FRONT.raidEarly)) {
    F.raidT = F.t + FRONT.raidEvery; F.raidN = (F.raidN ?? 0) + 1;
    const tgt = F.pts.find(p => p.owner === 'blue' && p.type === 'supply' && p.home === 'blue') ?? F.pts.filter(p => p.owner === 'blue').sort((a, b) => b.x - a.x)[0];
    if (tgt) {
      const top = tgt.z < 0, z = top ? -FRONT.H / 2 + 6 : FRONT.H / 2 - 6, at = { x: tgt.x + 10, z };
      const e = F.ctx.spawn('red', null, at, { ace: true });
      if (e) { F.aces.push({ e, done: false }); F.raid = { at: tgt, e }; }
      for (let i = 0; i < 5; i++) spawnGrunt('red', { x: at.x + (i - 2) * 5, z: at.z + (top ? 4 : -4) });
      banner(`敵方王牌突襲：${tgt.type === 'supply' ? '補給站' : tgt.label + ' 據點'}（從${top ? '北' : '南'}邊）`, 10);
      F.ctx.toast('敵方王牌突襲');
    }
  }
  if (F.raid && !F.raid.e.alive) F.raid = null;
}

// ---------- 標示：圈 + 讀條 + 光柱 + 字母 ----------
const RING_G = HEADLESS ? null : new THREE.RingGeometry(FRONT.capR - 0.4, FRONT.capR, 64), DISC_G = HEADLESS ? null : new THREE.CircleGeometry(FRONT.capR - 0.45, 48), BEAM_G = HEADLESS ? null : new THREE.BoxGeometry(0.35, 22, 0.35);
const addMat = (hex, op) => new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
function letter(ch) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.font = '600 46px Bahnschrift, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 32, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, depthTest: false, fog: false })); s.scale.set(2.6, 2.6, 1); s.renderOrder = 7; return s;
}
function buildMarks() {
  F.marks = [];
  if (HEADLESS) return;
  for (const p of F.pts) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(RING_G, addMat(TEAM_HEX[p.owner], 0.8)); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.07;
    const disc = new THREE.Mesh(DISC_G, addMat(0xffffff, 0.25)); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.06; disc.scale.setScalar(0.001);
    const beam = new THREE.Mesh(BEAM_G, addMat(TEAM_HEX[p.owner], 0.3)); beam.position.y = 11; if (p.type === 'hq') beam.scale.set(2, 1.4, 2);   // 本陣：光柱粗一點、高一點（重要度）
    const tag = letter(p.label); tag.position.y = p.type === 'hq' ? 33 : 24;
    g.add(ring, disc, beam, tag); g.position.set(p.x, 0, p.z); scene.add(g);
    F.marks.push({ p, g, ring, disc, beam, tag });
  }
}
function updateMarks(me) {
  for (const M of F.marks ?? []) {
    const p = M.p, hex = TEAM_HEX[p.owner];
    M.ring.material.color.setHex(hex); M.beam.material.color.setHex(hex); M.tag.material.color.setHex(hex);
    M.ring.material.opacity = p.contested ? 0.35 + 0.45 * Math.abs(Math.sin(G.now * 8)) : 0.8;
    M.disc.scale.setScalar(Math.max(0.001, p.prog)); M.disc.material.color.setHex(p.capBy ? TEAM_HEX[p.capBy] : 0xffffff);
    M.beam.material.opacity = me && Math.hypot(me.x - p.x, me.z - p.z) < FRONT.capR + 4 ? 0.08 : 0.3;
  }
}
// 小地圖（minimap.js）的標記
export const frontMarks = () => F ? F.pts.map(p => ({ x: p.x, z: p.z, kind: 'site', label: p.label, color: TEAM_CSS[p.owner], prog: p.prog, edge: true })) : null;

// ---------- 上方的戰況列：三路 × 據點，各一個字母（顏色 = 誰的）+ 雙方士氣兩條 + 佔領讀條 ----------
function buildBar() {
  if (HEADLESS) return;
  const el = document.createElement('div');
  el.id = 'frontBar';
  el.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:30;pointer-events:none;font:12px Bahnschrift,"Segoe UI",sans-serif;color:#d8dee8;text-align:center;text-shadow:0 1px 2px #000';
  document.body.appendChild(el);
  F.bar = el;
}
function chip(p) {
  const bar = (v, c) => `<div style="height:3px;margin-top:2px;background:rgba(255,255,255,.12)"><div style="height:3px;width:${v.toFixed(0)}%;background:${c}"></div></div>`;
  const rout = p.rout.blue > 0 || p.rout.red > 0;
  return `<div style="display:inline-block;width:46px;margin:0 3px;vertical-align:top">
    <div style="border:1px solid ${TEAM_CSS[p.owner]};background:rgba(10,14,20,.55);padding:1px 0;font-weight:600;color:${TEAM_CSS[p.owner]};${p.contested ? 'animation:none;opacity:.75' : ''}">${p.label}${p.type === 'supply' ? '＋' : ''}${rout ? '！' : ''}${p.type === 'hq' && !canTake(p, other(p.owner)) ? '<span style="opacity:.7;font-weight:400">鎖</span>' : ''}</div>
    ${p.prog > 0 ? `<div style="height:2px;background:${TEAM_CSS[p.capBy] ?? '#fff'};width:${(p.prog * 100).toFixed(0)}%"></div>` : ''}
    ${bar(p.morale.blue, TEAM_CSS.blue)}${bar(p.morale.red, TEAM_CSS.red)}</div>`;
}
function drawBar() {
  if (!F.bar) return;
  const mm = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const hb = F.pts.find(p => p.type === 'hq' && p.home === 'blue'), hr = F.pts.find(p => p.type === 'hq' && p.home === 'red');
  const rows = [0, 1, 2].map(L => `<div style="margin:2px 0"><span style="display:inline-block;width:16px;opacity:.7">${LANE_NAMES[L]}</span>${F.pts.filter(p => p.lane === L).sort((a, b) => a.x - b.x).map(chip).join('')}</div>`).join('');
  const sq = { blue: 0, red: 0 }; for (const S of liveSquads()) sq[S.team]++;
  F.bar.innerHTML = `<div style="opacity:.85;margin-bottom:3px">大戰線（試作）・${mm(F.t)} / ${mm(FRONT.limit)}・<span style="color:${TEAM_CSS.blue}">我軍 ${sq.blue} 隊</span>・<span style="color:${TEAM_CSS.red}">敵軍 ${sq.red} 隊</span></div>
    <div style="display:flex;align-items:center;gap:6px;justify-content:center">${chip(hb)}<div>${rows}</div>${chip(hr)}</div>
    ${F.banner && F.t < F.banner.until ? `<div style="margin-top:4px;font-size:15px;letter-spacing:.1em;color:#ffd27a">${F.banner.text}</div>` : ''}`;
}
