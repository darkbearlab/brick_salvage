// ---------- 步兵（2026-12-08，步兵測試場：純觀戰，雙方只有雜魚機和步兵；只有畫面這邊跑，無頭模擬沒有）----------
// 十人小隊：機槍組 2 人（射手 + 副射手）、無後座力砲組 2 人（射手 + 裝填手）、步槍兵 6 人
//   機槍：架好（停 1.2 秒）才打，一陣一陣；打機體優先打頭（感測頭壞了才打軀幹），數值照機體的機槍（每發 4）；沒有機體可打就掃敵方步兵
//   無後座力砲：架好才打，裝填 INF.atReload 秒；砲彈看得到、飛得慢、躲得掉；打中照武器和四肢挑一個還在的部位（手臂、手上 / 背上的武器、腳），威力照加農砲（85）
//     近迫機砲不攔它（不在 shots 清單裡）；開火時後面噴一道火光和煙（等於暴露位置）
//   步槍：只打敵方步兵（打機體沒用）
//   射手死了：副射手 / 裝填手過去撿起來接著打，他們也死了就由最近的步槍兵補上 → 要讓小隊失去反裝甲能力得把整組清掉
// 移動：每一邊一份流場（flowfield.js），終點是對面的後方；戰壕格成本比較低 → 順著壕溝走
//   看到敵人就停下：附近 6 格內有戰壕就跳進去（只露頭：被打到的高度只剩 INF.trenchTop），沒有就蹲低
//   機體走近 4 格內就閃開（不然被踩死）；殘骸、坑都照地形
// 機體打步兵：雜魚的目標可以是小隊（squadProxy：小隊最密的那一點，aimY 很低 → 子彈往地上打）；飛彈、垂直飛彈不鎖步兵（ai.js）
//   命中照每個士兵算：子彈從士兵身邊 0.18 格內、夠低地飛過去（fx.js SHOT）、爆炸（fx.js BLAST）、被踩到、殘骸壓到
// 死法和血肉照路人（civilians.js、gore.js；設定的血腥效果）
// 大軍（2026-12-11）：活人最多 MAX_ALIVE（1600）、屍體另外一份環（CORPSES，滿了蓋掉最舊的，停住不再重算）
//   士兵每幀分格（bHead → bNext）：找目標由近到遠一圈一圈找、最多看 SEE_MAX 次視線；機槍 / 砲手的目標每 0.25～0.4 秒才重找
//   流彈、爆炸、機槍掃射只看附近幾格；槍口火光、曳光、槍聲每幀有額度（遠看一樣熱鬧，不會吃光爆炸的特效名額）
import * as THREE from 'three';
import { G, HEADLESS, scene } from './core.js';
import { H, W, grid, gridVer, rayBlock, tileC, tileR, toWorldX, toWorldZ } from './arena.js';
import { BLAST, SHOT, explosion, spawnGlow, spawnPuff, RAMP } from './fx.js';
import { BAL } from './parts.js';
import { mechs, hitMech } from './mech.js';
import { makeExitField } from './flowfield.js';
import { bloodMist, bloodPool, clearGore, gib, meatSpray } from './gore.js';
import { sfx } from './audio.js';
import { extraTargets } from './weapons.js';
import { smokes, smokeHides } from './tech.js';

export const INF = {
  squadN: 10, walk: 1.5, run: 2.2, see: 26, mgRange: 24, atRange: 26, rifleRange: 22,
  setup: 1.2, mgDmg: 4, mgRate: 9, mgBurst: 1.3, mgRest: 1.4, atDmg: 85, atSpeed: 26, atReload: 9, atKb: 6,
  rifleRate: [1.0, 1.7], trenchTop: 0.22, trenchStop: 0.7, boundWait: [2, 4], rush: 3, atHe: true, mgInf: 1,
  // 教戰守則（INF.doctrine）：'old' = 機槍打頭、無後座力砲隨機打還沒壞的武器 / 四肢
  //   'bbr' =「盲、跛、繞背」（2026-12-08，現在的預設）：
  //     盲：機槍先打頭還沒壞的機體（王牌、BAL.gruntParts 開著時雜魚也算；頭壞 → 散布 ×2.5、轉身慢），沒有就打步兵，再沒有才打機體軀幹
  //     跛：無後座力砲打王牌機的腳（腳壞 → 速度剩三成五）；腳壞了改打軀幹，傷害照車身方向（正面 ×0.6、側面 ×0.85、背面 ×1.35）
  //       雜魚機 / 載具：照正常的方向裝甲算（側背面打得斷履帶）
  //     繞背：目標正面對著自己、還在 8 格外 → 先不開（最多等 INF.holdMax 秒），讓別的角度的砲手打，或等它轉過去 / 跨過戰壕
  //     打完就換位：開一砲就沿著壕溝換一格（後焰會暴露位置）
  //     散開：機體 8 格內，人跟人拉開到 0.9 格
  doctrine: 'bbr', holdMax: 6,   // 2026-12-08 戰壕防線 A/B 各 20 場（150 秒）：擊毀機體 5.05 → 6.4 場均、每擊毀一台死的步兵 39 → 32、王牌平均 27 → 24 秒打掉；差距約 1.4 個標準誤，還不算確定
  duck: 2.2, duckR: 6, wireSlow: 0.3, kneelTop: 0.38, standTop: 0.55, avoidMech: 4, maxSquads: 10,
  // 大戰線（frontline.js，2026-12-11）用的開關；其他模式維持預設 = 跟原本一樣
  //   capOnMech：同一台機體同一幀最多被幾個機槍手 / 砲手打（多的改打步兵或等）；vsPlayer：打玩家機體的傷害倍率；noFF：機體的子彈不打自己人的步兵
  capOnMech: Infinity, capAT: Infinity, vsPlayer: 1, vsPlayerAT: 1, noFF: false, mechFoeCap: Infinity,
  //   capAT：同一台機體同時最多幾個無後座力砲手在瞄；vsPlayerAT：砲打玩家的倍率；mechFoeCap：同一台機體最多被幾台敵方雜魚機當目標
};
// 大戰線的鉤子：onDeath(s) = 有人倒下（算玩家附近的擊殺、區段的傷亡）
export const INF_HOOK = { onDeath: null };
const MAX_ALIVE = 1600;   // 活的最多幾個（2026-12-11：300 → 1600）
const CORPSES = 1500;   // 屍體（環狀，滿了蓋掉最舊的）
const LIVE_CAP = MAX_ALIVE + 20, SEE_MAX = 6, FX_FRAME = 90, SND_FRAME = 4;   // SEE_MAX：一次找目標最多做幾次視線檢查；FX_FRAME / SND_FRAME：每幀步兵的火光（glow 數）/ 槍聲額度
const R = (a, b) => a + Math.random() * (b - a);
const TEAM = {
  blue: { shirt: 0x40505e, pants: 0x2c343e, helm: 0x3e6a96, dir: 1 },
  red: { shirt: 0x6a5038, pants: 0x463626, helm: 0x9a3a2e, dir: -1 },
};
// 統計（infDebug().stat，測試場看效果用）
// 火力支援（只有開場時 opts.support 有寫的才有；步兵衝鋒測試場）
//   barrage：攻方的砲擊，打守方戰壕（前線 70%）；離自己人 ART.safe 格內的落點不打 → 自己人衝近了就自動延伸停火
//   sos：守方叫的阻絕射擊：看到敵兵在無人地帶（離自己前線 ART.sosGap 格以外），ART.sosDelay 秒後往敵兵最密的地方打 ART.sosT 秒，冷卻 ART.sosCd
//   smoke：攻方跳下一個掩體前（離敵人 ART.smokeR 格內）有一半機會往前丟煙（每隊 2 顆）：看不穿，機槍、步槍都打不到煙後面
// 2026-12-11 大軍：守方從 8 隊變 48 隊 → 砲擊每秒 5 → 20 發、每隊煙 2 → 3 顆（攻守死傷比回到舊版的約 0.6：步兵衝鋒 80～100 秒時攻方死 0.6 個換守方 1 個）
export const ART = { rate: 20, spread: 1.2, safe: 7, sosDelay: 4, sosT: 8, sosRate: 2.5, sosR: 5, sosCd: 25, sosGap: 6, smokeR: 24, smokeN: 3, smokeLife: 10, smokeRad: 3.2 };
let support = {}, barrageUntil = 0, sos = null, sosReady = 0, arty = [], smokeFx = [];
const STAT = { mgShots: 0, mgHits: 0, atFired: 0, atHits: 0, parts: {}, deaths: {}, byRifle: 0, byMg: 0, through: 0, shells: 0, sos: 0, smoke: 0, wireCut: 0 };
let wire = null, wireMesh = null, wireIdx = null;
let soldiers = [], squads = [], trench = null, trenchMesh = null, meshes = null, fields = {}, shells = [], sqId = 0, map = null;
let cslot = null, cnext = 0, cused = 0, cDirty = false;   // 屍體的環
let bHead = null, bNext = null, bUsed = null, bUsedN = 0, bArr = [];   // 分格（每幀重建；bArr = 建的時候的 soldiers）
let fxB = FX_FRAME, sndB = SND_FRAME;
let goals = [], goalI = 0;   // 大戰線：往各據點的流場
const cand = [];   // 找目標的暫存

// ---------- 場地：一片空地 + 兩邊各兩道鋸齒戰壕 ----------
// 150 × 90，四周圍牆；中間幾塊荒地、泥地；戰壕是格子的規則（不是挖下去的地形）：步兵在裡面只露頭，機體照樣走過去
//   opts.oneSide：只有藍軍（左邊）兩道戰壕（防線測試場：紅軍從右邊衝過來）
//   opts.wire：藍軍前線戰壕前面 4～5 格一道鐵絲網（2 格寬，每 12 格留 2 格缺口）：步兵走過去慢（INF.wireSlow），機體、砲彈會把它壓斷 / 炸斷
//   opts.craters：無人地帶的彈坑數（步兵衝鋒測試場）：圓形小坑，跟戰壕一樣算掩護（只露頭）
export function infantryArena(opts = {}) {
  const Wd = 150, Hd = 90;
  const g = Array.from({ length: Hd }, (_, r) => Array.from({ length: Wd }, (_, c) => (r === 0 || c === 0 || r === Hd - 1 || c === Wd - 1) ? '#' : '.'));
  let s = 7;
  const rnd = () => { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (s >>> 0) / 4294967296; };
  for (let k = 0; k < 40; k++) {   // 荒地、泥地斑塊
    const c0 = 10 + Math.floor(rnd() * (Wd - 20)), r0 = 4 + Math.floor(rnd() * (Hd - 8)), rr = 2 + rnd() * 5, ch = rnd() < 0.7 ? 'd' : 'm';
    for (let r = Math.floor(r0 - rr); r <= r0 + rr; r++) for (let c = Math.floor(c0 - rr); c <= c0 + rr; c++) if (r > 0 && c > 0 && r < Hd - 1 && c < Wd - 1 && (r - r0) ** 2 + (c - c0) ** 2 < rr * rr) g[r][c] = ch;
  }
  // 戰壕：c = 中心的欄，鋸齒（每 6 格往前 / 往後折 2 格），2 格寬
  const lines = [];
  for (const [c, dir] of [[25, 1], [43, 1], [Wd - 26, -1], [Wd - 44, -1]]) {
    if (opts.oneSide && dir < 0) continue;
    const cells = [];
    for (let r = 4; r < Hd - 4; r++) { const zig = Math.floor(r / 6) % 2 ? 2 : 0, cc = c + zig * dir; cells.push([cc, r], [cc + 1, r]); if (r % 6 === 0) for (let k = 0; k <= 2; k++) cells.push([c + k * dir, r], [c + 1 + k * dir, r]); }
    lines.push({ c, dir, cells });
  }
  for (let k = 0, tries = 0; k < (opts.craters ?? 0) && tries < 2000; tries++) {
    const c0 = 52 + rnd() * (Wd - 66), r0 = 4 + rnd() * (Hd - 8), rr = 1.1 + rnd() * 0.9, cells = [];
    for (let r = Math.floor(r0 - rr); r <= r0 + rr; r++) for (let c = Math.floor(c0 - rr); c <= c0 + rr; c++) if ((r + 0.5 - r0) ** 2 + (c + 0.5 - c0) ** 2 < rr * rr && g[r]?.[c] && g[r][c] !== '#') cells.push([c, r]);
    if (cells.length < 3 || lines.some(L => L.crater && Math.hypot(L.c - c0, L.r - r0) < rr + L.rr + 1.5)) continue;
    for (const [c, r] of cells) if (rnd() < 0.5) g[r][c] = 'd';
    lines.push({ c: c0, r: r0, rr, dir: 0, crater: true, cells }); k++;
  }
  const wire = [];
  if (opts.wire) for (let r = 2; r < Hd - 2; r++) { if (r % 12 < 2) continue; for (const c of [49, 50]) if (g[r][c] !== '#') wire.push([c, r]); }
  return { wire, id: opts.craters ? 'infantry-assault' : opts.oneSide ? 'infantry-line' : 'infantry-field', W: Wd, H: Hd, grid: g, buildings: [], side: Wd / 2 - 8, trenches: lines, infantry: true };
}

const key = (c, r) => r * W + c;
const inTrench = (x, z) => { if (!trench) return false; const c = tileC(x), r = tileR(z); return c >= 0 && r >= 0 && c < W && r < H && trench[key(c, r)] === 1; };
const walkable = (c, r) => c >= 0 && r >= 0 && c < W && r < H && grid[r][c] !== '#' && grid[r][c] !== 'v';
const free = (x, z) => walkable(tileC(x), tileR(z));

function makeMeshes() {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const mk = (sx, sy, sz, n, cast = true) => {
    const geo = new THREE.BoxGeometry(sx, sy, sz).translate(0, sy / 2, 0);
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    m.frustumCulled = false; m.castShadow = cast; m.count = 0;
    scene.add(m);
    return m;
  };
  return { legs: mk(0.15, 0.22, 0.1, LIVE_CAP), body: mk(0.2, 0.22, 0.13, LIVE_CAP), head: mk(0.12, 0.11, 0.12, LIVE_CAP), gun: mk(0.06, 0.06, 0.34, LIVE_CAP), shell: mk(0.09, 0.09, 0.22, 120),
    cLegs: mk(0.15, 0.22, 0.1, CORPSES), cBody: mk(0.2, 0.22, 0.13, CORPSES), cHead: mk(0.12, 0.11, 0.12, CORPSES) };
}
// 戰壕的畫法：壕底一片暗色、前後兩道沙包（低的方塊）
function buildTrenchMesh(lines) {
  if (trenchMesh) { scene.remove(trenchMesh.floor); scene.remove(trenchMesh.bags); }
  const set = new Set(), pit = new Set();
  for (const L of lines) for (const [c, r] of L.cells) { set.add(key(c, r)); if (L.crater) pit.add(key(c, r)); }
  const cells = [...set], bags = [];
  for (const k of cells) {
    const c = k % W, r = (k - c) / W;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!set.has(key(c + dc, r + dr))) bags.push([toWorldX(c) + dc * 0.55, toWorldZ(r) + dr * 0.55, dc !== 0, pit.has(k)]);
  }
  const floor = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x1e1a16, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), cells.length);
  const M4 = new THREE.Matrix4();
  cells.forEach((k, i) => { const c = k % W, r = (k - c) / W; floor.setMatrixAt(i, M4.makeTranslation(toWorldX(c), 0.004, toWorldZ(r))); });
  floor.receiveShadow = true;
  const bm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0x8a7a5a }), bags.length);
  const Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), col = new THREE.Color();
  bags.forEach(([x, z, alongZ, crater], i) => { bm.setMatrixAt(i, M4.compose(P.set(x, crater ? 0.05 : 0.08, z), Q, alongZ ? S.set(0.24, crater ? 0.1 : 0.16, 1.02) : S.set(1.02, crater ? 0.1 : 0.16, 0.24))); bm.setColorAt(i, col.setHex(crater ? [0x4e4234, 0x5a4c3a, 0x463a2e][i % 3] : [0x8a7a5a, 0x7a6c50, 0x948462][i % 3])); });   // 彈坑：低一點的土堆（翻出來的土）
  bm.castShadow = bm.receiveShadow = true;
  scene.add(floor); scene.add(bm);
  trenchMesh = { floor, bags: bm };
}

export function clearInfantry() {
  for (const k in STAT) if (k.startsWith('dead_') || k === 'holds') delete STAT[k];
  Object.assign(STAT, { mgShots: 0, mgHits: 0, atFired: 0, atHits: 0, parts: {}, deaths: {}, byRifle: 0, byMg: 0, through: 0, shells: 0, sos: 0, smoke: 0, wireCut: 0 });
  support = {}; barrageUntil = 0; sos = null; sosReady = 0; arty = []; smokeFx = []; wire = null;
  if (wireMesh) { scene.remove(wireMesh); wireMesh = null; }
  soldiers = []; squads = []; shells = []; extraTargets.length = 0; trench = null; map = null; goals = [];
  INF.capOnMech = Infinity; INF.capAT = Infinity; INF.vsPlayer = 1; INF.vsPlayerAT = 1; INF.noFF = false; INF.mechFoeCap = Infinity; INF_HOOK.onDeath = null;
  if (cslot) cslot.fill(null);
  cnext = cused = 0; bUsedN = 0; bArr = soldiers; bHead = null;
  if (trenchMesh) { scene.remove(trenchMesh.floor); scene.remove(trenchMesh.bags); trenchMesh = null; }
  if (meshes) for (const k in meshes) meshes[k].count = 0;
  clearGore();
}

// 開場（main.js startInfantryField，resetWorld 之後）
//   opts.defend = 'blue'：只有藍軍步兵，全部守在戰壕裡（前線 opts.front 隊、後線 opts.rear 隊），不往前推
export function startInfantry(M, opts = {}) {
  clearInfantry();
  if (HEADLESS) return;
  map = M;
  meshes ??= makeMeshes();
  cslot ??= new Array(CORPSES).fill(null);
  bHead = new Int32Array(W * H).fill(-1); bNext = new Int32Array(LIVE_CAP + 400); bUsed = new Int32Array(LIVE_CAP + 400); bArr = soldiers;
  trench = new Uint8Array(W * H);
  for (const L of M.trenches) for (const [c, r] of L.cells) trench[key(c, r)] = 1;
  buildTrenchMesh(M.trenches);
  wire = new Uint8Array(W * H);
  for (const [c, r] of M.wire ?? []) wire[key(c, r)] = 1;
  buildWireMesh(M.wire ?? []);
  support = opts.support ?? {};
  // 流場：藍軍往右邊（紅軍的後方）、紅軍往左邊
  const box = { c0: 0, r0: 0, c1: W - 1, r1: H - 1 }, cost = (c, r) => walkable(c, r) ? (trench[key(c, r)] ? 0 : wire[key(c, r)] ? 12 : 3) : -1;   // 鐵絲網：繞缺口
  const col = c => Array.from({ length: H - 2 }, (_, i) => ({ c, r: i + 1 }));
  fields.blue = makeExitField(2); fields.red = makeExitField(2);
  if (!opts.none) { fields.blue.setup(col(W - 3), box, cost); fields.blue.step(1e4, 0); fields.red.setup(col(2), box, cost); fields.red.step(1e4, 0); }   // 大戰線：小隊都照據點的流場走，這兩份不用算
  if (opts.defend) {
    const team = opts.defend, lines = M.trenches.filter(L => L.dir === (team === 'blue' ? 1 : -1)).sort((a, b) => team === 'blue' ? b.c - a.c : a.c - b.c);
    const put = (L, n) => { for (let i = 0; i < n; i++) { const r = 6 + (i + 0.5) * (H - 12) / n, cell = L.cells.reduce((b, q) => Math.abs(q[1] - r) < Math.abs(b[1] - r) ? q : b, L.cells[0]); spawnSquad(team, toWorldX(cell[0]), toWorldZ(cell[1]), true); } };
    put(lines[0], opts.front ?? 6); if (lines[1]) put(lines[1], opts.rear ?? 4);
    if (opts.assault) reinforceInfantry(opts.assault, opts.attackers ?? 6, 'assault', 99);
    return;
  }
  if (opts.none) return;   // 大戰線：小隊由 frontline.js 自己放
  for (const team of ['blue', 'red']) {
    const back = M.trenches.filter(L => L.dir === (team === 'blue' ? 1 : -1)).sort((a, b) => team === 'blue' ? a.c - b.c : b.c - a.c);
    for (let i = 0; i < 8; i++) {
      const L = back[i % 2], r = 8 + (i * 9.3) % (H - 16), cell = L.cells.reduce((b, q) => Math.abs(q[1] - r) < Math.abs(b[1] - r) ? q : b, L.cells[0]);
      spawnSquad(team, toWorldX(cell[0]), toWorldZ(cell[1]));
    }
  }
}

// hold：守住 (x, z) 那段戰壕（不跟流場走）；沒看到敵人時待在壕溝裡、看到就開火
function spawnSquad(team, x, z, hold = false, home = null) {
  if (soldiers.filter(s => s.alive).length + INF.squadN > MAX_ALIVE) return null;
  const S = { id: ++sqId, team, members: [], state: 'move', holdT: 0, seenT: -99, tgt: null, x, z,
    proxy: { squad: true, id: 'sq' + sqId, team, x, z, vx: 0, vz: 0, r: 1.3, aimY: 0.3, alive: true, firedT: -99, k: 1 } };
  S.proxy.sq = S;
  if (hold) { S.hold = true; S.state = 'wait'; S.home = home ?? { x, z }; S.cover = S.home; }
  const roles = ['mg', 'mg2', 'at', 'at2', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle'];
  roles.forEach((role, i) => {
    const a = i / roles.length * 6.28, rr = 0.6 + (i % 3) * 0.35;
    let px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
    if (!free(px, pz)) { px = x; pz = z; }
    soldiers.push({ sq: S, team, role, x: px, z: pz, vx: 0, vz: 0, yaw: TEAM[team].dir > 0 ? Math.PI / 2 : -Math.PI / 2, alive: true, dead: false, gone: false,
      setT: 0, cd: R(0, 1.5), burst: 0, rest: R(0, 1), ph: Math.random() * 6, kneel: 0, slot: { a, r: rr }, pick: 0, ring: -1, tT: 0, T: null, mT: 0, M: null });
    S.members.push(soldiers[soldiers.length - 1]);
  });
  extraTargets.push(S.proxy);
  squads.push(S);
  return S;
}
// 增援：小隊太少就從自己那一邊進場
//   hold：true = 補進防線（從自己那一邊跑進人最少的那段戰壕）；'assault' = 衝鋒小隊（見 spawnSquad）；max：最多幾隊
export function reinforceInfantry(team, n = 1, hold = false, max = INF.maxSquads) {
  for (let i = 0; i < n; i++) {
    if (squads.filter(S => S.team === team && S.members.some(m => m.alive)).length >= max) return;
    const x = team === 'blue' ? -W / 2 + 4 : W / 2 - 4, z = R(-H / 2 + 8, H / 2 - 8);
    let home = null;
    if (hold === true) {   // 補到人最少的那一段：前線缺人先補前線
      const lines = map.trenches.filter(L => L.dir === (team === 'blue' ? 1 : -1)).sort((a, b) => team === 'blue' ? b.c - a.c : a.c - b.c);
      let best = null, bn = Infinity;
      for (const L of lines) for (let r = 10; r < H - 10; r += 8) {
        const cell = L.cells.find(q => q[1] === r) ?? L.cells[0], hx = toWorldX(cell[0]), hz = toWorldZ(cell[1]);
        const n = soldiers.filter(s => s.alive && s.team === team && Math.hypot(s.x - hx, s.z - hz) < 6).length + (L === lines[0] ? 0 : 3);
        if (n < bn) { bn = n; best = { x: hx, z: hz }; }
      }
      home = best;
    }
    if (hold === 'assault') { const S = spawnSquad(team, x, z); if (S) S.assault = true; }
    else spawnSquad(team, x, z, hold, home);
  }
}

// ---------- 死 ----------
function die(s, cause, dx = 0, dz = 0, power = 1) {
  if (!s.alive) return;
  s.alive = false; s.dead = true;
  STAT.deaths[cause] = (STAT.deaths[cause] ?? 0) + 1;
  STAT['dead_' + s.team] = (STAT['dead_' + s.team] ?? 0) + 1;
  const g = BAL.gore, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, low = inTrench(s.x, s.z) ? -0.3 : 0;
  s.corpse = { fy: Math.atan2(ux, uz), f: 0, flat: 1, vx: 0, vz: 0, low };
  if (cause === 'blast' && g) {
    s.gone = true;
    const pw = 3 + 3 * power;
    const thr = (oy, sx, sy, sz, c, bleed) => gib({ x: s.x, y: oy, z: s.z, vx: ux * pw * R(0.5, 1.2) + R(-1.5, 1.5), vy: (3 + 3 * power) * R(0.6, 1.3), vz: uz * pw * R(0.5, 1.2) + R(-1.5, 1.5), sx, sy, sz, c, bleed, spin: 12 });
    const T = TEAM[s.team];
    if (Math.random() < 0.75) { thr(0.47, 0.12, 0.11, 0.12, T.helm, 0.2); thr(0.32, 0.2, 0.2, 0.13, T.shirt, 0.3); thr(0.11, 0.07, 0.22, 0.1, T.pants, 0.22); if (Math.random() < 0.6) thr(0.11, 0.07, 0.22, 0.1, T.pants, 0.22); }
    meatSpray(s.x, 0.25, s.z, 8 + Math.round(5 * power), 2 + 2 * power, ux * pw * 0.4, uz * pw * 0.4);
    bloodMist(s.x, 0.25, s.z, 7, 1.5 + power, ux * 1.5, uz * 1.5);
    bloodPool(s.x, s.z, R(0.5, 0.8));
  } else if (cause === 'blast' || cause === 'knock') {
    s.corpse.vx = ux * (2 + 2 * power); s.corpse.vz = uz * (2 + 2 * power);
    if (g) { bloodMist(s.x, 0.25, s.z, 2, 0.8, ux, uz); bloodPool(s.x + ux * 0.6, s.z + uz * 0.6, R(0.3, 0.45)); }
  } else if (cause === 'crush') {
    s.corpse.f = 1; s.corpse.flat = 0.25; s.corpse.squashed = true;
    if (g) { bloodPool(s.x, s.z, R(0.5, 0.75)); meatSpray(s.x, 0.08, s.z, 7, 1.4, ux * 1.2, uz * 1.2); bloodMist(s.x, 0.12, s.z, 4, 1.3, ux, uz); }
  } else if (cause === 'buried') { s.gone = true; if (g) bloodPool(s.x, s.z, R(0.5, 0.8)); }
  else if (g) { bloodMist(s.x, 0.32 + low, s.z, 3, 0.9, ux * 1.5, uz * 1.5); bloodPool(s.x + ux * 0.3, s.z + uz * 0.3, R(0.4, 0.55)); meatSpray(s.x, 0.3, s.z, 2, 0.8, ux * 1.5, uz * 1.5); }
  if (s.gone) corpseGone(s); else toRing(s);
  passOn(s);
  INF_HOOK.onDeath?.(s);
}
// 屍體放進環（已經在環裡的：原地重畫）；滿了蓋掉最舊的
function toRing(s) {
  s.corpse.dirty = true;
  if (s.ring >= 0 && cslot[s.ring] === s) return;
  const old = cslot[cnext];
  if (old) old.gone = true;
  cslot[cnext] = s; s.ring = cnext;
  cnext = (cnext + 1) % CORPSES; cused = Math.max(cused, s.ring + 1);
}
// 屍體不見了（炸開、被壓到、被殘骸蓋住）：那一格藏起來
function corpseGone(s) {
  s.gone = true;
  if (s.ring >= 0 && cslot[s.ring] === s) { cslot[s.ring] = null; for (const k of ['cLegs', 'cBody', 'cHead']) meshes[k].instanceMatrix.array.fill(0, s.ring * 16, s.ring * 16 + 16); cDirty = true; }
}
// 射手 / 砲手死了：同一組的副手接，副手也沒了就找最近的步槍兵
function passOn(s) {
  if (s.role !== 'mg' && s.role !== 'at') return;
  const S = s.sq, alt = s.role + '2';
  let heir = S.members.find(m => m.alive && m.role === alt);
  if (!heir) { let bd = Infinity; for (const m of S.members) if (m.alive && m.role === 'rifle') { const d = Math.hypot(m.x - s.x, m.z - s.z); if (d < bd) { bd = d; heir = m; } } }
  if (!heir) return;
  heir.role = s.role; heir.pick = { x: s.x, z: s.z }; heir.setT = 0; heir.cd = Math.max(heir.cd, s.role === 'at' ? INF.atReload * 0.5 : 0.5);
}
// 被打到的高度：在壕溝裡只露頭、蹲著低一點
const topOf = s => inTrench(s.x, s.z) ? INF.trenchTop : s.kneel > 0.5 ? INF.kneelTop : INF.standTop;

// 機體的子彈（weapons.js SHOT）：從士兵身邊夠近、夠低地飛過
//   一發子彈只打倒一個人（最前面那個）；在壕溝裡的大多被胸牆、沙包擋掉（INF.trenchStop）
function onShot(x, y, z, dx, dy, dz, len, team) {
  if (!bHead || !soldiers.length) return;
  let hit = null, ht = Infinity;
  const ff = INF.noFF ? team : null;
  const test = s => {
    if (!s.alive || s.team === ff) return;
    const ox = s.x - x, oz = s.z - z, t = ox * dx + oz * dz;
    if (t < 0 || t > len || t >= ht) return;
    if ((ox - dx * t) ** 2 + (oz - dz * t) ** 2 > 0.034) return;
    if (y + dy * t > topOf(s)) return;
    hit = s; ht = t;
  };
  const ex = x + dx * len, ez = z + dz * len;
  const c0 = Math.max(0, tileC(Math.min(x, ex)) - 1), c1 = Math.min(W - 1, tileC(Math.max(x, ex)) + 1), r0 = Math.max(0, tileR(Math.min(z, ez)) - 1), r1 = Math.min(H - 1, tileR(Math.max(z, ez)) + 1);
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > 600) { for (const s of soldiers) test(s); }   // 一步飛很遠（光束之類）：全部看
  else for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) for (let i = bHead[r * W + c]; i >= 0; i = bNext[i]) test(bArr[i]);
  if (hit && (!inTrench(hit.x, hit.z) || Math.random() > INF.trenchStop)) die(hit, 'shot', dx, dz);
}
// 爆炸（fx.js BLAST）：中心炸開、外圈震倒；在壕溝裡範圍小一半
function onBlast(x, z, sc) {
  for (const S of squads) if (!S.dead && Math.hypot(S.x - x, S.z - z) < INF.duckR * Math.max(0.6, sc)) S.duckT = G.now + INF.duck * R(0.8, 1.3);   // 附近爆炸：小隊趴下、停火一下
  if (wire) { const c0 = tileC(x), r0 = tileR(z), rr = Math.round(sc); for (let r = r0 - rr; r <= r0 + rr; r++) for (let c = c0 - rr; c <= c0 + rr; c++) if (Math.random() < 0.6) cutWire(c, r); }   // 砲彈炸斷鐵絲網
  const K = (0.7 + 0.9 * sc) * 1.7, hit = s => {
    const d = Math.hypot(s.x - x, s.z - z), k = inTrench(s.x, s.z) ? (G.now < (s.sq.duckT ?? 0) ? 0.35 : 0.5) : 1, kr = (0.7 + 0.9 * sc) * k;   // 壕溝裡趴低的：範圍更小
    if (!s.alive) { if (s.corpse && !s.gone && d < kr && BAL.gore) die2(s, x, z, sc); return; }
    if (d < kr) die(s, 'blast', s.x - x, s.z - z, sc);
    else if (d < kr * 1.7) die(s, 'knock', s.x - x, s.z - z, sc);
  };
  if (bHead) { const c0 = tileC(x), r0 = tileR(z), n = Math.ceil(K) + 1; for (let r = Math.max(0, r0 - n); r <= Math.min(H - 1, r0 + n); r++) for (let c = Math.max(0, c0 - n); c <= Math.min(W - 1, c0 + n); c++) for (let i = bHead[r * W + c]; i >= 0; i = bNext[i]) hit(bArr[i]); }
  if (cslot && BAL.gore) for (let i = 0; i < cused; i++) { const s = cslot[i]; if (s && !s.gone && Math.abs(s.x - x) < K && Math.abs(s.z - z) < K) hit(s); }   // 屍體再炸開一次
}
function die2(s, x, z, sc) { s.alive = true; die(s, 'blast', s.x - x, s.z - z, sc); }
SHOT.list.push(onShot);
BLAST.list.push(onBlast);

// ---------- 目標 ----------
const hostileMechs = team => mechs.filter(m => m.alive && !m.drop && m.team !== team && m.team !== 'none');
const sees = (x, z, tx, tz, y = 0.45) => { const dx = tx - x, dz = tz - z, d = Math.hypot(dx, dz) || 1; return rayBlock(x, z, dx / d, dz / d, d, y) >= d - 0.6 && !smokeHides(x, z, tx, tz); };
function nearestMech(s, range) {
  let best = null, bd = range;
  for (const m of hostileMechs(s.team)) { const d = Math.hypot(m.x - s.x, m.z - s.z); if (d < bd && sees(s.x, s.z, m.x, m.z)) { bd = d; best = m; } }
  return best;
}
// 最近的敵兵（看得到的）：由近到遠一圈一圈找，每圈照距離排、最多做 SEE_MAX 次視線檢查
function nearestSoldier(s, range) {
  if (!bHead) return null;
  const c0 = tileC(s.x), r0 = tileR(s.z), RR = Math.ceil(range);
  let best = null, bd = range, looks = 0;
  for (let rad = 0; rad <= RR; rad++) {
    if (rad - 1.5 > bd || looks >= SEE_MAX) break;
    cand.length = 0;
    for (let r = r0 - rad; r <= r0 + rad; r++) {
      if (r < 0 || r >= H) continue;
      const edge = r === r0 - rad || r === r0 + rad, step = edge || !rad ? 1 : 2 * rad;
      for (let c = c0 - rad; c <= c0 + rad; c += step) {
        if (c < 0 || c >= W) continue;
        for (let i = bHead[r * W + c]; i >= 0; i = bNext[i]) { const o = bArr[i]; if (!o.alive || o.team === s.team) continue; const d = Math.hypot(o.x - s.x, o.z - s.z); if (d < bd) cand.push(d, i); }
      }
    }
    if (!cand.length) continue;
    const order = [];
    for (let k = 0; k < cand.length; k += 2) order.push(k);
    order.sort((a, b) => cand[a] - cand[b]);
    for (const k of order) {
      if (cand[k] >= bd || looks >= SEE_MAX) break;
      const o = bArr[cand[k + 1]];
      looks++;
      if (sees(s.x, s.z, o.x, o.z, 0.3)) { bd = cand[k]; best = o; break; }
    }
  }
  return best;
}
// 半徑 r 內某一隊的活人（分格找）
function eachNear(team, x, z, r, fn) {
  if (!bHead) return;
  const c0 = tileC(x), r0 = tileR(z), n = Math.ceil(r);
  for (let rr = Math.max(0, r0 - n); rr <= Math.min(H - 1, r0 + n); rr++) for (let c = Math.max(0, c0 - n); c <= Math.min(W - 1, c0 + n); c++)
    for (let i = bHead[rr * W + c]; i >= 0; i = bNext[i]) { const v = bArr[i]; if (v.alive && v.team === team && Math.hypot(v.x - x, v.z - z) < r) fn(v); }
}
// 快取的目標還能打嗎（活著、在射程內）
const stillOk = (T, s, range) => T && T.alive && !T.drop && Math.hypot(T.x - s.x, T.z - s.z) < range;

// ---------- 開火 ----------
// 曳光彈（2026-12-08 調顯眼）：一串 4 顆前後跟著的光點（頭大尾小）、飛慢一點，看得出一條線
const TRACER = { sp: 55, n: 4, gap: 0.012, s0: 0.11, tail: 0.55 };
function tracer(x, y, z, tx, ty, tz, hex = RAMP.spark) {
  if (fxB < TRACER.n) return;
  fxB -= TRACER.n;
  const dx = tx - x, dy = ty - y, dz = tz - z, d = Math.hypot(dx, dy, dz) || 1, sp = TRACER.sp;
  for (let i = 0; i < TRACER.n; i++) {
    const k = 1 - i / TRACER.n * TRACER.tail;
    spawnGlow({ x, y, z, vx: dx / d * sp, vy: dy / d * sp, vz: dz / d * sp, life: d / sp, delay: i * TRACER.gap, s0: TRACER.s0 * k, s1: TRACER.s0 * 0.8 * k, ramp: hex, drag: 0, vr: 0 });
  }
}
function flash(x, y, z, k = 1) { if (fxB-- <= 0) return; spawnGlow({ x, y, z, life: 0.06, s0: 0.12 * k, s1: 0.02, ramp: RAMP.spark }); }
const ASPECT_MUL = { front: 0.6, side: 0.85, rear: 1.35 };
// 從 (x, z) 看過去，打在機體的哪一面（照車身 legYaw）
function aspectOf(m, x, z) {
  let a = Math.atan2(x - m.x, z - m.z) - (m.legYaw ?? m.torsoYaw ?? 0);
  a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
  return a < 0.7 ? 'front' : a < 2.27 ? 'side' : 'rear';
}
function nearestMechWhere(s, range, ok) {
  let best = null, bd = range;
  for (const m of hostileMechs(s.team)) { if (!ok(m)) continue; const d = Math.hypot(m.x - s.x, m.z - s.z); if (d < bd && sees(s.x, s.z, m.x, m.z)) { bd = d; best = m; } }
  return best;
}
const PARTS_AT = ['armL', 'armR', 'wpnL', 'wpnR', 'backL', 'backR', 'legs'];
function mgFire(s, m, dt) {
  // 一陣一陣：每秒 INF.mgRate 發；打機體：命中率照距離，打中先打頭（頭壞了打軀幹）
  s.burst -= dt;
  if (s.burst <= 0) { if ((s.rest -= dt) > 0) return; s.burst = INF.mgBurst; s.rest = INF.mgRest * R(0.7, 1.3); }
  s.cd -= dt;
  while (s.cd <= 0) {
    s.cd += 1 / INF.mgRate;
    const y0 = topOf(s) - 0.05;
    if (!m.sq && m.parts) {   // 打機體（小隊代理點有 .sq）
      STAT.mgShots++;
      const d = Math.hypot(m.x - s.x, m.z - s.z), p = Math.max(0.15, 0.85 - d / 40) * (Math.hypot(m.vx, m.vz) > 4 ? 0.7 : 1);
      const hy = (m.model?.hipY ?? 1) * (m.k ?? 1) + 0.9;
      if (Math.random() < p) {
        const part = m.parts.head && !m.parts.head.broken ? 'head' : 'torso';
        STAT.mgHits++; STAT.parts['mg:' + part] = (STAT.parts['mg:' + part] ?? 0) + 1;
        hitMech(m, INF.mgDmg * (m.isPlayer ? INF.vsPlayer : 1), (m.x - s.x) / d, (m.z - s.z) / d, 0.02, 'kinetic', part, INF.mgDmg);
        if (Math.random() < 0.6) tracer(s.x, y0, s.z, m.x, hy, m.z, RAMP.fire);
      } else if (Math.random() < 0.5) tracer(s.x, y0, s.z, m.x + R(-1.2, 1.2), hy + R(-0.6, 0.8), m.z + R(-1.2, 1.2), RAMP.fire);
    } else {
      const o = m, d = Math.hypot(o.x - s.x, o.z - s.z);
      if (Math.random() < 0.5) tracer(s.x, y0, s.z, o.x + R(-0.5, 0.5), 0.3, o.z + R(-0.5, 0.5), RAMP.fire);
      // 掃射：目標附近的人都可能中
      eachNear(o.team, o.x, o.z, 1.2, v => { if (v.team !== s.team && Math.random() < (0.1 - d / 400) * INF.mgInf * (inTrench(v.x, v.z) ? 0.3 : 1)) { STAT.byMg++; die(v, 'shot', v.x - s.x, v.z - s.z); } });
    }
    if (Math.random() < 0.5) flash(s.x + Math.sin(s.yaw) * 0.3, y0, s.z + Math.cos(s.yaw) * 0.3, 0.8);
  }
  if (Math.random() < dt * 6 && sndB-- > 0) sfx.mg?.({ x: s.x, z: s.z });
}
//   ty：瞄的高度（打步兵用高爆彈：瞄地面，落在人堆裡炸）
function atFire(s, m, ty = null) {
  // 照目標現在的速度補一半的提前量，加一點誤差
  const d = Math.hypot(m.x - s.x, m.z - s.z), t = d / INF.atSpeed;
  const tx = m.x + m.vx * t * 0.6 + R(-0.5, 0.5) * d / 20, tz = m.z + m.vz * t * 0.6 + R(-0.5, 0.5) * d / 20;
  const dx = tx - s.x, dz = tz - s.z, l = Math.hypot(dx, dz) || 1, y0 = topOf(s) + 0.05;
  shells.push({ x: s.x, y: y0, z: s.z, dx: dx / l, dz: dz / l, dy: ((ty ?? (m.model?.hipY ?? 1) * (m.k ?? 1) + 0.3) - y0) / l, left: INF.atRange * 1.3, team: s.team, from: s, doc: INF.doctrine, fx: s.x, fz: s.z });
  // 後焰：往後噴一道火光 + 一團煙（暴露位置）
  for (let i = 0; i < 6; i++) spawnGlow({ x: s.x, y: y0, z: s.z, vx: -dx / l * R(4, 9) + R(-1, 1), vy: R(0, 1.5), vz: -dz / l * R(4, 9) + R(-1, 1), life: R(0.12, 0.25), s0: 0.16, s1: 0.04, ramp: RAMP.fire, drag: 2 });
  for (let i = 0; i < 5; i++) spawnPuff({ x: s.x - dx / l * R(0.3, 1.2), y: y0, z: s.z - dz / l * R(0.3, 1.2), vx: -dx / l * R(0.5, 1.5), vy: R(0.2, 0.6), vz: -dz / l * R(0.5, 1.5), life: R(1.2, 2), s: R(0.3, 0.5), c0: 0xb0aca4, c1: 0x6e6a64, drag: 1.4 });
  flash(s.x + dx / l * 0.4, y0, s.z + dz / l * 0.4, 1.6);
  sfx.cannon?.({ x: s.x, z: s.z });
  s.cd = INF.atReload * R(0.9, 1.1);
  STAT.atFired++;
}
function stepShells(dt) {
  for (let i = shells.length - 1; i >= 0; i--) {
    const b = shells[i], step = INF.atSpeed * dt;
    let hit = null, ht = step;
    for (const m of mechs) {
      if (!m.alive || m.drop || m.team === b.team) continue;
      const ox = m.x - b.x, oz = m.z - b.z, t = ox * b.dx + oz * b.dz;
      if (t < 0 || t > ht) continue;
      if ((ox - b.dx * t) ** 2 + (oz - b.dz * t) ** 2 < m.r * m.r * 0.8) { hit = m; ht = t; }
    }
    const wall = rayBlock(b.x, b.z, b.dx, b.dz, ht, b.y, b.dy);
    if (wall < ht) { hit = null; ht = wall; }
    b.x += b.dx * ht; b.z += b.dz * ht; b.y += b.dy * ht; b.left -= ht;
    if (Math.random() < 0.7) spawnPuff({ x: b.x, y: b.y, z: b.z, life: 0.5, s: 0.1, c0: 0xc8c4bc, c1: 0x7a7670, drag: 1 });
    if (hit) {
      const atD = INF.atDmg * (hit.isPlayer ? INF.vsPlayerAT : 1);
      if (b.doc === 'bbr') {
        // 盲跛繞背：雜魚機照方向裝甲；王牌機腳沒壞打腳，壞了打軀幹（照從哪一面打進去）
        const asp = aspectOf(hit, b.fx, b.fz);
        STAT.atHits++; STAT.parts['at:' + asp] = (STAT.parts['at:' + asp] ?? 0) + 1;
        if (hit.grunt) hitMech(hit, atD, b.dx, b.dz, INF.atKb, 'kinetic', BAL.gruntParts && !hit.vehicle && hit.parts.legs && !hit.parts.legs.broken ? 'legs' : undefined, INF.atDmg);   // 人型雜魚：先打腳；載具照方向裝甲（側背打得斷履帶）
        else if (hit.parts.legs && !hit.parts.legs.broken) { STAT.parts['at:legs'] = (STAT.parts['at:legs'] ?? 0) + 1; hitMech(hit, atD, b.dx, b.dz, INF.atKb, 'kinetic', 'legs', INF.atDmg); }
        else { STAT.parts['at:torso'] = (STAT.parts['at:torso'] ?? 0) + 1; hitMech(hit, atD * ASPECT_MUL[asp], b.dx, b.dz, INF.atKb, 'kinetic', 'torso', INF.atDmg); }
      } else {
        const opts = PARTS_AT.filter(k => hit.parts[k] && !hit.parts[k].broken && hit.parts[k].g?.visible !== false);
        const part = opts.length ? opts[Math.floor(Math.random() * opts.length)] : 'torso';
        STAT.atHits++; STAT.parts['at:' + part] = (STAT.parts['at:' + part] ?? 0) + 1;
        hitMech(hit, atD, b.dx, b.dz, INF.atKb, 'kinetic', part, INF.atDmg);
      }
      explosion(b.x, Math.max(0.4, b.y), b.z, 0.5);
      shells.splice(i, 1); continue;
    }
    if (wall <= step - 1e-3 || b.left <= 0 || b.y < 0.05) { explosion(b.x, Math.max(0.2, b.y), b.z, 0.45); shells.splice(i, 1); }
  }
}

// ---------- 每幀 ----------
let decideT = 0;
export function updateInfantry(dt, enemies) {
  if (HEADLESS || !map) return;
  fxB = FX_FRAME; sndB = SND_FRAME;
  if (INF.capOnMech < Infinity || INF.capAT < Infinity) for (const m of mechs) { m.infN = 0; m.atN = 0; }
  pickFoes(enemies, dt);
  for (const team of ['blue', 'red']) fields[team].step(1.5, G.now);
  if (goals.length) { const t0 = performance.now(); for (let k = 0; k < goals.length && performance.now() - t0 < 2; k++) goals[(goalI++) % goals.length].step(1, G.now); }
  // 小隊：中心、代理目標（給機體瞄）、要不要停下來打
  decideT -= dt;
  const decide = decideT <= 0;
  if (decide) decideT = 0.3;
  for (const S of squads) {
    const live = S.members.filter(m => m.alive);
    if (!live.length) { S.dead = true; S.proxy.alive = false; continue; }
    let cx = 0, cz = 0;
    for (const m of live) { cx += m.x; cz += m.z; }
    cx /= live.length; cz /= live.length;
    // 代理目標放在最密的那個人身上（隊形散開時中心可能是空地）
    let best = live[0], bn = -1;
    for (const m of live) { let n = 0; for (const o of live) if (Math.hypot(o.x - m.x, o.z - m.z) < 1.5) n++; if (n > bn) { bn = n; best = m; } }
    const P = S.proxy;
    P.vx = (best.x - P.x) / Math.max(dt, 1e-3) * 0.1 + P.vx * 0.9; P.vz = (best.z - P.z) / Math.max(dt, 1e-3) * 0.1 + P.vz * 0.9;
    P.x = best.x; P.z = best.z; P.aimY = live.every(m => inTrench(m.x, m.z)) ? 0.15 : 0.3;
    P.alive = live.length >= 2 || live.some(m => m.role === 'at' || m.role === 'mg');   // 剩一兩個沒武器的：不再算一個目標
    S.x = cx; S.z = cz;
    if (decide) {
      const foeM = nearestMech({ x: cx, z: cz, team: S.team }, INF.see), foeS = nearestSoldier({ x: cx, z: cz, team: S.team }, INF.see - 4);
      if (S.rout) { S.state = 'move'; S.cover = null; continue; }   // 潰逃：一路跑回本陣，不停下來打
      if (foeM || foeS) { S.seenT = G.now; S.state = 'fight'; }
      else if (S.state === 'fight' && G.now - S.seenT > 4) S.state = S.hold ? 'wait' : 'move';
      if (S.hold) { S.cover = S.home; continue; }
      // 衝鋒（assault）：接敵後躲進掩體（彈坑 / 戰壕），躲幾秒再跳到前面 3～9 格的下一個掩體；前面沒有掩體就在空地上衝 3 秒
      if (S.assault) {
        if (G.now < (S.rushT ?? -1)) { S.state = 'move'; S.cover = null; continue; }
        if (S.state === 'fight' && (!S.cover || G.now > S.nextT)) {
          const N = nextCover(S.team, cx, cz);
          if (N) { S.cover = N; S.nextT = G.now + Math.hypot(N.x - cx, N.z - cz) / INF.run + R(INF.boundWait[0], INF.boundWait[1]); maybeSmoke(S, cx, cz); }
          else { S.cover = null; S.rushT = G.now + INF.rush; S.state = 'move'; maybeSmoke(S, cx, cz); }
        }
        continue;
      }
      // 打的時候：附近 6 格有戰壕就進去（每人挑一格）
      if (S.state === 'fight' && !S.cover) S.cover = trenchNear(cx, cz, 6);
      if (S.state === 'move') S.cover = null;
    }
  }
  extraTargets.splice(0, extraTargets.length, ...squads.filter(S => !S.dead && S.proxy.alive).map(S => S.proxy));
  if (squads.length > 40) squads = squads.filter(S => !S.dead);
  // 士兵
  const ms = mechs.filter(m => m.alive && !m.drop && !m.fly && (m.flyH ?? 0) < 0.3);
  // 活人名單（屍體在環裡）→ 分格
  let j = 0;
  for (let i = 0; i < soldiers.length; i++) if (soldiers[i].alive) soldiers[j++] = soldiers[i];
  soldiers.length = j;
  for (let i = 0; i < bUsedN; i++) bHead[bUsed[i]] = -1;
  bUsedN = 0; bArr = soldiers;
  for (let i = 0; i < soldiers.length && i < bNext.length; i++) {
    const s = soldiers[i], c = tileC(s.x), r = tileR(s.z);
    if (c < 0 || r < 0 || c >= W || r >= H) continue;
    const k = r * W + c;
    if (bHead[k] < 0) bUsed[bUsedN++] = k;
    bNext[i] = bHead[k]; bHead[k] = i;
  }
  // 屍體：還在動的才重畫
  for (let i = 0; i < cused; i++) { const s = cslot[i]; if (!s || s.gone) continue; if (corpse(s, dt, ms) || s.corpse.dirty) { if (!s.gone) { drawCorpse(s, i); cDirty = true; } s.corpse.dirty = false; } }
  const tmpD = { x: 0, z: 0 };
  for (let si = 0, sn = soldiers.length; si < sn; si++) {
    const s = soldiers[si];
    if (!s.alive) continue;
    if (!free(s.x, s.z)) { die(s, 'buried'); continue; }
    if (s.sq.assault && (s.team === 'red' ? s.x < -W / 2 + 4 : s.x > W / 2 - 4)) { s.alive = false; s.gone = true; STAT.through++; continue; }   // 衝鋒的人走到對面的邊：突破（離開戰場）
    const S = s.sq;
    let fx = 0, fz = 0, flee = 0;
    let md = Infinity;
    for (const m of ms) {
      const dx = s.x - m.x, dz = s.z - m.z, d = Math.hypot(dx, dz);
      if (d < md) md = d;
      if (d < m.r * 0.85) {
        if (INF.noFF && m.team === s.team) { const k = (m.r * 0.85 - d) / (d || 1); const nx = s.x + dx * k, nz = s.z + dz * k; if (free(nx, nz)) { s.x = nx; s.z = nz; } }   // 大戰線：自己人被擠開、不會被輾
        else { die(s, 'crush', m.vx + dx, m.vz + dz); if (sndB-- > 0) sfx.crunch?.({ x: s.x, z: s.z }); break; }
      }
      if (d < INF.avoidMech) { flee = 1; const k = (INF.avoidMech - d) / INF.avoidMech * 2.2 / (d || 1); fx += dx * k; fz += dz * k; }
    }
    if (!s.alive) continue;
    // 撿起倒下同伴的武器
    if (s.pick) { const dx = s.pick.x - s.x, dz = s.pick.z - s.z, d = Math.hypot(dx, dz); if (d < 0.3) s.pick = 0; else { fx += dx / d * 1.5; fz += dz / d * 1.5; } }
    let want = 0;   // 想走的速度（0 = 停下）
    if (S.state === 'move' || flee || s.pick) {
      const F = (S.goalF ?? fields[s.team]).dirAt(s.x, s.z, tmpD);
      if (S.state === 'move' && !s.pick) { if (F) { fx += F.x; fz += F.z; } }
      // 隊形：靠回小隊中心
      const cx = S.x + Math.cos(s.slot.a) * s.slot.r * 1.6, cz = S.z + Math.sin(s.slot.a) * s.slot.r * 1.6, ox = cx - s.x, oz = cz - s.z, od = Math.hypot(ox, oz);
      if (od > 1.2) { fx += ox / od * 0.6; fz += oz / od * 0.6; }
      want = flee || s.pick || S.rout ? INF.run : INF.walk;
    } else if (S.cover) {
      // 打的時候進壕溝：每人照自己的位置排開
      const c = S.cover;
      if (s.spotFor !== c) { const z = c.z + (s.slot.a / 6.28 - 0.5) * 7; s.spot = trenchNear(c.x, z, 3) ?? { x: c.x, z }; s.spotFor = c; }   // 每人在壕溝裡挑自己的一格
      const tx = s.spot.x, tz = s.spot.z;
      if (!inTrench(s.x, s.z) || Math.hypot(tx - s.x, tz - s.z) > 1.5) {
        const dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz) || 1;
        if (d > 0.4) { fx += dx / d; fz += dz / d; want = INF.run; }
      }
    }
    // 分散（盲跛繞背：機體 8 格內拉開到 0.9 格）
    const sep = INF.doctrine === 'bbr' && md < 8 ? 0.9 : 0.45;
    const c0 = tileC(s.x), r0 = tileR(s.z);
    let seen = 0;
    for (let rr = r0 - 1; rr <= r0 + 1 && seen < 10; rr++) for (let cc = c0 - 1; cc <= c0 + 1 && seen < 10; cc++) {
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
      for (let i = bHead[rr * W + cc]; i >= 0 && seen < 10; i = bNext[i]) { const o = bArr[i]; if (o === s) continue; const dx = s.x - o.x, dz = s.z - o.z, l2 = dx * dx + dz * dz; if (l2 < sep * sep && l2 > 1e-6) { const l = Math.sqrt(l2); fx += dx / l * (sep - l) * 3; fz += dz / l * (sep - l) * 3; if (!want) want = 0.6; seen++; } }
    }
    const fl = Math.hypot(fx, fz);
    if (want && wire[key(tileC(s.x), tileR(s.z))]) want *= INF.wireSlow;   // 鐵絲網：一步一步爬過去
    const tx = fl > 1e-3 && want ? fx / fl * want : 0, tz = fl > 1e-3 && want ? fz / fl * want : 0;
    const a = Math.min(1, dt * 6);
    s.vx += (tx - s.vx) * a; s.vz += (tz - s.vz) * a;
    const nx = s.x + s.vx * dt, nz = s.z + s.vz * dt;
    if (free(nx, s.z)) s.x = nx; else s.vx = 0;
    if (free(s.x, nz)) s.z = nz; else s.vz = 0;
    const v = Math.hypot(s.vx, s.vz);
    s.ph += dt * v * 9;
    // 停下來的時候：架槍計時、蹲低
    const still = v < 0.35;
    s.setT = still ? s.setT + dt : 0;
    s.kneel += ((still && S.state === 'fight' ? 1 : 0) - s.kneel) * Math.min(1, dt * 5);
    if (v > 0.3) s.yaw = Math.atan2(s.vx, s.vz);
    // 開火
    if (S.state !== 'fight' || s.pick || G.now < (S.duckT ?? 0) || S.rout) continue;
    if (S.fireK != null && S.fireK < 1 && Math.random() > S.fireK) continue;   // 大戰線：士氣動搖的小隊打得少
    if (s.role === 'mg') {
      if (G.now >= s.tT || (s.T && !stillOk(s.T, s, INF.mgRange))) {   // 目標每 0.25～0.4 秒重找一次（目標死了 / 跑出射程就馬上重找）
        if (INF.doctrine === 'bbr') s.T = nearestMechWhere(s, INF.mgRange, m => m.parts.head && !m.parts.head.broken && (!m.grunt || BAL.gruntParts)) ?? nearestSoldier(s, INF.mgRange) ?? nearestMech(s, INF.mgRange);
        else { const m = nearestMech(s, INF.mgRange); s.T = m ?? nearestSoldier(s, INF.mgRange); }
        s.tT = G.now + R(0.25, 0.4);
      }
      const T = s.T;
      if (T && T.parts && !T.sq && (T.infN ?? 0) >= INF.capOnMech) { s.T = nearestSoldier(s, INF.mgRange); continue; }   // 這台已經被夠多人打了：改打步兵
      if (T && T.parts && !T.sq) T.infN = (T.infN ?? 0) + 1;
      if (T) { s.yaw = Math.atan2(T.x - s.x, T.z - s.z); if (s.setT > INF.setup) mgFire(s, T, dt); }
    } else if (s.role === 'at') {
      s.cd -= dt;
      if (G.now >= s.mT || (s.M && !stillOk(s.M, s, INF.atRange))) { s.M = nearestMech(s, INF.atRange); s.mT = G.now + R(0.25, 0.4); }
      let m = s.M;
      if (m && (m.atN ?? 0) >= INF.capAT) m = null; else if (m) m.atN = (m.atN ?? 0) + 1;
      if (m) {
        s.yaw = Math.atan2(m.x - s.x, m.z - s.z);
        if (s.setT > INF.setup && s.cd <= 0) {
          // 繞背：要打的是正面裝甲（雜魚機、或腳已經壞的王牌機）而且還遠 → 先等
          const bbr = INF.doctrine === 'bbr', armorShot = m.grunt || !m.parts.legs || m.parts.legs.broken;
          const hold = bbr && armorShot && aspectOf(m, s.x, s.z) === 'front' && Math.hypot(m.x - s.x, m.z - s.z) > 8 && (s.holdT = (s.holdT ?? 0) + dt) < INF.holdMax;
          if (!hold) {
            atFire(s, m); s.holdT = 0;
            if (bbr && inTrench(s.x, s.z)) { const n = trenchNear(s.x + R(-1.5, 1.5), s.z + (Math.random() < 0.5 ? -1 : 1) * R(2, 4), 2); if (n) { s.spot = n; s.spotFor = S.cover; } }   // 打完就換位
          } else STAT.holds = (STAT.holds ?? 0) + dt;
        }
      }
      else if (INF.atHe && s.cd <= 0 && s.setT > INF.setup && G.now >= (s.hT ?? 0)) {
        // 沒有機體：對 3 人以上擠在一起的敵兵打高爆彈（INF.atHe）；每 0.5 秒看一次
        s.hT = G.now + R(0.4, 0.6);
        const o = nearestSoldier(s, INF.atRange);
        let n = 0;
        if (o) eachNear(o.team, o.x, o.z, 2, () => n++);
        if (n >= 3) { s.yaw = Math.atan2(o.x - s.x, o.z - s.z); atFire(s, o, 0.02); }
      }
    } else if (s.role === 'rifle') {
      s.cd -= dt;
      if (s.cd <= 0) {
        s.cd = R(INF.rifleRate[0], INF.rifleRate[1]);
        const o = nearestSoldier(s, INF.rifleRange);
        if (o) {
          s.yaw = Math.atan2(o.x - s.x, o.z - s.z);
          const d = Math.hypot(o.x - s.x, o.z - s.z), y0 = topOf(s) - 0.05;
          flash(s.x + Math.sin(s.yaw) * 0.25, y0, s.z + Math.cos(s.yaw) * 0.25, 0.5);
          if (Math.random() < 0.45) tracer(s.x, y0, s.z, o.x, 0.3, o.z, RAMP.spark);
          if (Math.random() < (d < 3 ? 0.55 : Math.max(0.05, 0.28 - d / 90) * (inTrench(o.x, o.z) ? 0.35 : o.kneel > 0.5 ? 0.65 : 1))) STAT.byRifle++, die(o, 'shot', o.x - s.x, o.z - s.z);
          if (Math.random() < 0.15 && sndB-- > 0) sfx.enemyShot?.({ x: s.x, z: s.z });
        }
      }
    }
  }
  stepShells(dt);
  stepSupport(dt, ms);
  draw();
}
// 雜魚機挑目標（每 0.5 秒）：最近的敵方機體或步兵小隊；有砲的小隊、機體看起來近一點（優先打）
let foeT = 0;
function pickFoes(list, dt) {
  if ((foeT -= dt) > 0) return;
  foeT = 0.5;
  const n = INF.mechFoeCap < Infinity ? new Map() : null;   // 每台機體已經被幾台雜魚機當目標（近的先挑）
  const order = n ? list.filter(e => e.alive).sort((a, b) => (a.grunt ? 1 : 0) - (b.grunt ? 1 : 0)) : list;   // 王牌先挑，不受限
  for (const e of order) {
    if (!e.alive) continue;
    let best = null, bd = Infinity;
    for (const m of mechs) { if (!m.alive || m.drop || m.team === e.team || m.team === 'none') continue; if (n && e.grunt && (n.get(m) ?? 0) >= INF.mechFoeCap && Math.hypot(m.x - e.x, m.z - e.z) > 14) continue; const d = Math.hypot(m.x - e.x, m.z - e.z) * 0.85; if (d < bd) { bd = d; best = m; } }
    for (const P of extraTargets) { if (!P.alive || P.team === e.team) continue; const at = P.sq.members.some(m => m.alive && m.role === 'at'); const d = Math.hypot(P.x - e.x, P.z - e.z) * (at ? 0.8 : 1); if (d < bd) { bd = d; best = P; } }
    if (best) { e.foe = best; if (n && best.parts) n.set(best, (n.get(best) ?? 0) + 1); }
  }
}
// 衝鋒的下一個掩體：往敵方那一邊前進 3～9 格的戰壕 / 彈坑格（橫向偏太多的扣分），挑前進最多的
function nextCover(team, x, z) {
  const sgn = team === 'blue' ? 1 : -1, c0 = tileC(x), r0 = tileR(z);
  let best = null, bs = -Infinity;
  for (let r = r0 - 9; r <= r0 + 9; r++) for (let c = c0 - 9; c <= c0 + 9; c++) {
    if (c < 0 || r < 0 || c >= W || r >= H || !trench[key(c, r)]) continue;
    const gain = (c - c0) * sgn, side = Math.abs(r - r0);
    if (gain < 3 || gain > 9) continue;
    const sc = gain - side * 0.6 + Math.random() * 0.5;
    if (sc > bs) { bs = sc; best = { x: toWorldX(c), z: toWorldZ(r) }; }
  }
  return best;
}
// 附近的戰壕：回傳那一段的中心（同一欄、往上下延伸）
function trenchNear(x, z, rad) {
  let best = null, bd = rad;
  const c0 = tileC(x), r0 = tileR(z);
  for (let r = r0 - rad; r <= r0 + rad; r++) for (let c = c0 - rad; c <= c0 + rad; c++) {
    if (c < 0 || r < 0 || c >= W || r >= H || !trench[key(c, r)]) continue;
    const d = Math.hypot(c - c0, r - r0);
    if (d < bd) { bd = d; best = { x: toWorldX(c), z: toWorldZ(r) }; }
  }
  return best;
}
// 回傳有沒有動（動了才重畫）
function corpse(s, dt, ms) {
  const C = s.corpse;
  let ch = false;
  if (C.f < 1) { C.f = Math.min(1, C.f + dt * 3.2); ch = true; }
  if (C.vx || C.vz) {
    const nx = s.x + C.vx * dt, nz = s.z + C.vz * dt;
    if (free(nx, nz)) { s.x = nx; s.z = nz; } else C.vx = C.vz = 0;
    const k = Math.max(0, 1 - dt * 5); C.vx *= k; C.vz *= k;
    if (Math.abs(C.vx) + Math.abs(C.vz) < 0.05) C.vx = C.vz = 0;
    ch = true;
  }
  if (!free(s.x, s.z)) { corpseGone(s); return false; }
  if (C.squashed) return ch;
  for (const m of ms) if (Math.abs(s.x - m.x) < m.r && Math.abs(s.z - m.z) < m.r && Math.hypot(s.x - m.x, s.z - m.z) < m.r * 0.85) {
    C.squashed = true; C.flat = 0.25; C.f = 1; ch = true;
    if (BAL.gore) { bloodPool(s.x, s.z, R(0.45, 0.6)); meatSpray(s.x, 0.06, s.z, 4, 1.1); }
    break;
  }
  return ch;
}

// ---------- 火力支援、鐵絲網、煙 ----------
// 攻方開始砲擊 sec 秒（main.js 開場、之後每隔一段時間叫一次）
export function startBarrage(sec) { if (support.barrage) barrageUntil = Math.max(barrageUntil, G.now) + sec; }
const enemyOf = t => t === 'blue' ? 'red' : 'blue';
const nearOwn = (team, x, z, r) => soldiers.some(s => s.alive && s.team === team && Math.abs(s.x - x) < r && Math.abs(s.z - z) < r && Math.hypot(s.x - x, s.z - z) < r);
function incoming(x, z, sc) {
  // 落彈：0.6～1.1 秒後落地；先在地上閃一下（看得出要落在哪），落地爆炸、掀土
  arty.push({ x, z, sc, t: R(0.6, 1.1) });
}
function stepSupport(dt, ms) {
  // 機體走過鐵絲網：壓斷
  if (wire) for (const m of ms) { const c0 = tileC(m.x), r0 = tileR(m.z), rr = Math.ceil(m.r); for (let r = r0 - rr; r <= r0 + rr; r++) for (let c = c0 - rr; c <= c0 + rr; c++) cutWire(c, r); }
  // 攻方砲擊：落在守方戰壕
  const B = support.barrage;
  if (B && G.now < barrageUntil && Math.random() < dt * ART.rate) {
    const lines = map.trenches.filter(L => L.dir === (enemyOf(B) === 'blue' ? 1 : -1)).sort((a, b) => B === 'red' ? b.c - a.c : a.c - b.c);
    if (lines.length) {
      const L = lines[Math.random() < 0.7 || lines.length < 2 ? 0 : 1], cell = L.cells[Math.floor(Math.random() * L.cells.length)];
      const x = toWorldX(cell[0]) + R(-ART.spread, ART.spread) * 2, z = toWorldZ(cell[1]) + R(-ART.spread, ART.spread);
      if (!nearOwn(B, x, z, ART.safe)) { incoming(x, z, R(0.8, 1.1)); STAT.shells++; }
    }
  }
  // 守方阻絕射擊
  const D = support.sos;
  if (D) {
    if (!sos && G.now > sosReady) {
      const sgn = D === 'blue' ? 1 : -1, lines = map.trenches.filter(L => L.dir === sgn).sort((a, b) => (b.c - a.c) * sgn);
      const front = lines.length ? toWorldX(lines[0].c) : 0;
      const foes = soldiers.filter(s => s.alive && s.team === enemyOf(D) && (s.x - front) * sgn > ART.sosGap + 2);
      if (foes.length >= 6) {
        let best = foes[0], bn = 0;   // 敵兵最密的地方
        for (let i = 0; i < foes.length; i += 3) { const f = foes[i]; let n = 0; for (const o of foes) if (Math.hypot(o.x - f.x, o.z - f.z) < ART.sosR) n++; if (n > bn) { bn = n; best = f; } }
        sos = { x: best.x, z: best.z, t0: G.now + ART.sosDelay, t1: G.now + ART.sosDelay + ART.sosT }; STAT.sos++;
      }
    }
    if (sos && G.now > sos.t0) {
      if (Math.random() < dt * ART.sosRate) { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * ART.sosR, x = sos.x + Math.cos(a) * r, z = sos.z + Math.sin(a) * r; if (!nearOwn(D, x, z, ART.safe)) { incoming(x, z, R(0.7, 1)); STAT.shells++; } }
      if (G.now > sos.t1) { sos = null; sosReady = G.now + ART.sosCd; }
    }
  }
  for (let i = arty.length - 1; i >= 0; i--) {
    const a = arty[i];
    if ((a.t -= dt) > 0) { if (a.t < 0.35 && !a.lit) { a.lit = true; spawnGlow({ x: a.x, y: 0.05, z: a.z, life: 0.35, s0: 0.25, s1: 0.6, ramp: RAMP.spark }); } continue; }
    arty.splice(i, 1);
    if (free(a.x, a.z)) {
      explosion(a.x, 0.15, a.z, a.sc);
      for (let k = 0; k < 6; k++) spawnPuff({ x: a.x + R(-0.4, 0.4), y: 0.2, z: a.z + R(-0.4, 0.4), vx: R(-1.5, 1.5), vy: R(2.5, 5), vz: R(-1.5, 1.5), life: R(0.8, 1.4), s: R(0.3, 0.6), c0: 0x6a5a46, c1: 0x4a3e30, drag: 1.5, g: 9 });   // 掀起來的土
    }
  }
  // 煙：自己畫（tech.js smokes 只管擋視線）
  for (let i = smokeFx.length - 1; i >= 0; i--) {
    const F = smokeFx[i];
    if (G.now > F.S.until) { smokeFx.splice(i, 1); const j = smokes.indexOf(F.S); if (j >= 0) smokes.splice(j, 1); continue; }
    if ((F.acc += dt) > 0.06) { F.acc = 0; const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * F.S.r; spawnPuff({ x: F.S.x + Math.cos(a) * r, y: R(0.2, 1.2), z: F.S.z + Math.sin(a) * r, vx: R(-0.2, 0.2), vy: R(0.05, 0.25), vz: R(-0.2, 0.2), life: R(1.8, 2.8), s: R(0.9, 1.4), c0: 0xb4b6b8, c1: 0x84888c, drag: 1.2 }); }
  }
}
// 攻方小隊往前跳之前：敵人在 ART.smokeR 格內、還有煙 → 一半機會往敵人方向 5 格丟一顆
function maybeSmoke(S, cx, cz) {
  if (support.smoke !== S.team || (S.smokes ?? ART.smokeN) <= 0 || Math.random() < 0.5) return;
  const o = nearestSoldier({ x: cx, z: cz, team: S.team }, ART.smokeR);
  if (!o) return;
  S.smokes = (S.smokes ?? ART.smokeN) - 1;
  const dx = o.x - cx, dz = o.z - cz, d = Math.hypot(dx, dz) || 1, k = Math.min(5, d * 0.45);
  const X = { x: cx + dx / d * k, z: cz + dz / d * k, r: ART.smokeRad, until: G.now + ART.smokeLife };
  smokes.push(X); smokeFx.push({ S: X, acc: 0 }); STAT.smoke++;
}
// 鐵絲網：每格一根木樁 + 兩道交叉的鐵絲（壓斷 / 炸斷就縮成 0）
function buildWireMesh(cells) {
  if (wireMesh) scene.remove(wireMesh);
  wireMesh = null; wireIdx = new Map();
  if (!cells.length) return;
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0x5a5650 }), cells.length * 3);
  const M4 = new THREE.Matrix4(), Q1 = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), E = new THREE.Euler();
  cells.forEach(([c, r], i) => {
    const x = toWorldX(c), z = toWorldZ(r);
    m.setMatrixAt(i * 3, M4.compose(P.set(x, 0.2, z), Q1.identity(), S.set(0.05, 0.4, 0.05)));
    m.setMatrixAt(i * 3 + 1, M4.compose(P.set(x, 0.22, z), Q1.setFromEuler(E.set(0, 0.7, 0.25)), S.set(1.3, 0.025, 0.025)));
    m.setMatrixAt(i * 3 + 2, M4.compose(P.set(x, 0.22, z), Q1.setFromEuler(E.set(0, -0.7, -0.25)), S.set(1.3, 0.025, 0.025)));
    wireIdx.set(key(c, r), i);
  });
  m.castShadow = true;
  scene.add(m);
  wireMesh = m;
}
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function cutWire(c, r) {
  if (!wire || c < 0 || r < 0 || c >= W || r >= H || !wire[key(c, r)]) return;
  wire[key(c, r)] = 0; STAT.wireCut++;
  const i = wireIdx?.get(key(c, r));
  if (i != null && wireMesh) { for (let k = 0; k < 3; k++) wireMesh.setMatrixAt(i * 3 + k, ZERO); wireMesh.instanceMatrix.needsUpdate = true; }
}

// ---------- 畫 ----------
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), QF = new THREE.Quaternion(), QY = new THREE.Quaternion(), QP = new THREE.Quaternion();
const P3 = new THREE.Vector3(), S3 = new THREE.Vector3(), OFF = new THREE.Vector3(), AX = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), XA = new THREE.Vector3(1, 0, 0), FLAT = new THREE.Matrix4(), col = new THREE.Color();
function put(mesh, i, x, y, z, q, hex, flat = 1, sx = 1) {
  M4.compose(P3.set(x, y, z), q, S3.set(sx, 1, 1));
  if (flat !== 1) M4.premultiply(FLAT.makeScale(1, flat, 1));
  mesh.setMatrixAt(i, M4);
  col.setHex(hex); mesh.instanceColor.setXYZ(i, col.r, col.g, col.b);
}
// 矩陣直接寫進陣列：先轉 pitch（繞 x）再轉 yaw（繞 y），x / y 方向縮放 sx / sy
function setM(m, i, x, y, z, yaw, pitch, sy = 1, sx = 1) {
  const e = m.instanceMatrix.array, o = i * 16, cy = Math.cos(yaw), sY = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  e[o] = cy * sx; e[o + 1] = 0; e[o + 2] = -sY * sx; e[o + 3] = 0;
  e[o + 4] = sY * sp * sy; e[o + 5] = cp * sy; e[o + 6] = cy * sp * sy; e[o + 7] = 0;
  e[o + 8] = sY * cp; e[o + 9] = -sp; e[o + 10] = cy * cp; e[o + 11] = 0;
  e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
}
const linC = new Map();
const lin = hex => { let v = linC.get(hex); if (!v) { col.setHex(hex); v = [col.r, col.g, col.b]; linC.set(hex, v); } return v; };
function setC(m, i, hex) { const v = lin(hex), a = m.instanceColor.array, o = i * 3; a[o] = v[0]; a[o + 1] = v[1]; a[o + 2] = v[2]; }
function upload(m, n) {
  m.count = n;
  const a = m.instanceMatrix, c = m.instanceColor;
  a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, n) * 16); a.needsUpdate = true;
  c.clearUpdateRanges(); c.addUpdateRange(0, Math.max(1, n) * 3); c.needsUpdate = true;
}
// 屍體：整個人繞著腳底往 fy 倒下（f：0 站著 → 1 躺平），壓扁 = 世界座標的 y 縮小
function drawCorpse(s, n) {
  const T = TEAM[s.team], C = s.corpse, f = C.f * C.f * (3 - 2 * C.f), sx = Math.sin(C.fy), sz = Math.cos(C.fy);
  QF.setFromAxisAngle(AX.set(sz, 0, -sx), f * Math.PI / 2 * 0.97); QY.setFromAxisAngle(UP, s.yaw); Q.copy(QF).multiply(QY);
  const lift = 0.065 * f + (C.low ?? 0) * (1 - f);
  const part = (mesh, oy, hex) => { OFF.set(0, oy, 0).applyQuaternion(QF); put(mesh, n, s.x + OFF.x, OFF.y + lift, s.z + OFF.z, Q, hex, C.flat); };
  part(meshes.cLegs, 0, T.pants); part(meshes.cBody, 0.21, T.shirt); part(meshes.cHead, 0.43, T.helm);
}
function draw() {
  const { legs, body, head, gun, shell, cLegs, cBody, cHead } = meshes;
  let n = 0, ng = 0;
  for (const s of soldiers) {
    if (!s.alive || n >= LIVE_CAP) continue;
    const T = TEAM[s.team];
    const v = Math.hypot(s.vx, s.vz), run = Math.min(1, v / 1.4), bob = Math.abs(Math.sin(s.ph)) * 0.05 * run;
    const sink = inTrench(s.x, s.z) ? -0.3 : -0.12 * s.kneel;   // 壕溝裡：整個人往下（地面擋住下半身）
    const lean = 0.3 * run + 0.25 * s.kneel;
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    setM(legs, n, s.x, sink + bob * 0.5, s.z, s.yaw, 0, 1 - 0.3 * s.kneel); setC(legs, n, T.pants);
    setM(body, n, s.x + fx * 0.05 * (run + s.kneel), sink + 0.21 - 0.06 * s.kneel + bob, s.z + fz * 0.05 * (run + s.kneel), s.yaw, lean); setC(body, n, T.shirt);
    setM(head, n, s.x + fx * 0.11 * (run + s.kneel), sink + 0.43 - 0.08 * s.kneel + bob, s.z + fz * 0.11 * (run + s.kneel), s.yaw, lean); setC(head, n, T.helm);
    if (s.role === 'mg' || s.role === 'at') {
      const at = s.role === 'at';
      setM(gun, ng, s.x + fx * 0.12 + fz * (at ? 0.08 : 0), sink + (at ? 0.42 : 0.3) - 0.08 * s.kneel, s.z + fz * 0.12 - fx * (at ? 0.08 : 0), s.yaw, 0, 1, at ? 1.25 : 1); setC(gun, ng, at ? 0x4a5236 : 0x1c1c1e);
      ng++;
    }
    n++;
  }
  for (const m of [legs, body, head]) upload(m, n);
  upload(gun, ng);
  if (cDirty) { for (const m of [cLegs, cBody, cHead]) upload(m, cused); cDirty = false; }
  let k = 0;
  for (const b of shells) { if (k >= 120) break; QY.setFromAxisAngle(UP, Math.atan2(b.dx, b.dz)); put(shell, k++, b.x, b.y - 0.045, b.z, QY, 0x3a3a2e); }
  shell.count = k; shell.instanceMatrix.needsUpdate = true; shell.instanceColor.needsUpdate = true;
}

export const infInfo = () => {
  const o = { blue: { men: 0, squads: 0, mg: 0, at: 0 }, red: { men: 0, squads: 0, mg: 0, at: 0 }, dead: cslot ? cslot.filter(s => s && !s.gone).length : 0, shells: shells.length, through: STAT.through, barrage: G.now < barrageUntil, sos: !!sos && G.now > sos.t0 };
  for (const s of soldiers) if (s.alive) { o[s.team].men++; if (s.role === 'mg') o[s.team].mg++; if (s.role === 'at') o[s.team].at++; }
  for (const S of squads) if (!S.dead) o[S.team].squads++;
  return o;
};
export const infDebug = () => ({ INF, soldiers, squads, shells, fields, stat: STAT, inTrench, cslot });

// ---------- 大戰線（frontline.js）用 ----------
const fieldCost = (c, r) => walkable(c, r) ? (trench[key(c, r)] ? 0 : wire[key(c, r)] ? 12 : 3) : -1;
// 往 (x, z) 半徑 rad 格的流場（一開場就算好；之後地形變了最快每 minGap 秒重算，每幀跟其他的分 2 毫秒）
export function goalField(x, z, rad = 4, minGap = 8) {
  const F = makeExitField(minGap), c0 = tileC(x), r0 = tileR(z), src = [];
  for (let r = r0 - rad; r <= r0 + rad; r++) for (let c = c0 - rad; c <= c0 + rad; c++) if (Math.hypot(c - c0, r - r0) <= rad && walkable(c, r)) src.push({ c, r });
  F.setup(src, { c0: 0, r0: 0, c1: W - 1, r1: H - 1 }, fieldCost); F.step(1e4, 0);
  goals.push(F);
  return F;
}
export const spawnSquadAt = (team, x, z) => spawnSquad(team, x, z);
export const liveSquads = () => squads.filter(S => !S.dead);
// 派小隊：goal = { F 流場, x, z }；hold = 到了就守（frontline.js 判斷到了沒）
export function orderSquad(S, F) { S.goalF = F; S.hold = false; S.cover = null; if (S.state === 'wait') S.state = 'move'; }
export function holdSquad(S, x, z) { S.hold = true; S.state = 'wait'; S.home = { x, z }; S.cover = S.home; S.goalF = null; }
// (x, z) 半徑 r 格內雙方各幾個活人
export function infCount(x, z, r) {
  const o = { blue: 0, red: 0 };
  if (!bHead) return o;
  const c0 = tileC(x), r0 = tileR(z), n = Math.ceil(r), r2 = r * r;
  for (let rr = Math.max(0, r0 - n); rr <= Math.min(H - 1, r0 + n); rr++) for (let cc = Math.max(0, c0 - n); cc <= Math.min(W - 1, c0 + n); cc++)
    for (let i = bHead[rr * W + cc]; i >= 0; i = bNext[i]) { const s = bArr[i]; if (s.alive && (s.x - x) ** 2 + (s.z - z) ** 2 < r2) o[s.team]++; }
  return o;
}
