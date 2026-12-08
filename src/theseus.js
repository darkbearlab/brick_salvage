// ---------- 拼裝連戰（忒修斯之船，2026-12-01 試玩版）：規則，沒有畫面 ----------
// 一輪 9 場：大部分是純小兵戰（分好幾波從不同方向進場，thwaves.js），每 3 場有一場王牌戰（像頭目，敵人沒壞的零件都能拿）
//   每一關都有「關卡獎勵」（選路線時就看得到）：保底的廢料 + 零件（保底 / 抽選 / 三選一）；小兵戰的小兵不另外給廢料。第 9 關也能先換上獎勵再結束
// 流程：選對手 → 空投 → 打 → 收穫（換裝 / 放庫存）→ 剩下的拆成廢料 → 修理、補彈藥、升級庫存 → 下一場；一輪 RULES.stages 場
//   收穫：敵方王牌沒壞的部位都可以拿（mech.js onAceDestroyed）；晶片 1 要頭還在、晶片 2 和主動裝置要軀幹還在
//   廢料：壞掉的部位（junk）、沒拿的零件（keep）、雜魚；修理、補彈藥、升級庫存用同一種，可以留到下一場
//   自己壞掉的部位：可以修，但貴（revive 倍）而且一次要修到 reviveTo；軀幹壞掉這輪就結束了，不會碰到
//   發電機、噴射器：戰鬥中不會受損、不算總耐久；敵方王牌的軀幹還在就一定拿得到（全新的），軀幹打爆了就壞掉
//     壞掉的完全不能用，付一筆修復費（revive）直接修到滿（目前的規則不會讓自己的壞掉，以後可能會）
//   庫存：只放武器、晶片、主動裝置（還沒壞的）；格數有限，放著不會自己修好
//   零件沒有老化；每個零件記得自己的耐久、彈藥、裝甲、顏色、是誰身上拆來的（from；原裝的 = null）
//   過半擊毀固定開，照出擊時的總耐久算（mech.js halfBase）
// 畫面在 theseusui.js、串起來在 main.js；電腦自動打整輪：tools/sim/theseus.mjs
import { ARMS, BAL, BOOSTERS, CORES, CQ_ACES, GENERATORS, genOf, jetOf, HEADS, HP_MUL, LEGS, WEAPONS, armorOf, backHp, computeSpec, gunSlot, limbOf, wpnHp } from './parts.js';
import { CHIPS, DEVICES } from './tech.js';
import { TH_MAPS, TH_WAVE_MAPS, mapKey, thMapId } from './blockgen.js';
import { layoutOf } from './citygen.js';
import { OBJ_KINDS } from './objectives.js';
import { FORCES, SWARM_DENSE, makeWaves, waveUnits } from './thwaves.js';
import { BUDGET, aidOf, opBudget } from './budget.js';

export const RULES = {
  stages: 4,        // 2026-12-07：9 場 → 4 場作戰（每場 2～3 個目標，operation.js）
  maxFails: 2,      // 目標失敗累計幾次這一輪就結束（作戰裡的階段失敗）
  // 沒壞的零件拆掉：耐久 × 這個比例 = 廢料（1 廢料 = 修 1 點耐久）→ 換零件一定比拆了修划算，所以不用老化
  //   自動打整輪（tools/sim/theseus.mjs）：35% / 20% 整備後幾乎全滿（受傷沒差）、10% 太少；15% 每場後面慢慢累積到 88% 左右
  keep: 0.15,
  junk: 0.04,       // 壞掉的零件：耐久上限 × 這個比例（沒壞的至少也值這麼多 → 保留零件一定不會比較虧）
  revive: 2, reviveTo: 0.5,   // 修自己壞掉的部位：價格 ×2、一次要修到一半（之後照一般價格）
  ammoFull: 40,     // 任何武器補滿彈藥（從 0 到滿）的廢料；拆掉還有彈藥的武器也照這個 × keep
  gear: 10,         // 拆掉一個晶片 / 主動裝置
  grunt: SWARM_DENSE ? 6 : 12,   // 2026-12-06 數量改回去 → 12； 王牌戰的每台雜魚（小兵戰不照台數給）；2026-12-04 8 → 12（試玩：廢料太少）；2026-12-05 12 → 6（弱小兵海：王牌戰的雜魚變兩倍，總量不變）
  scrapK: 1.5,      // 關卡獎勵的廢料 × 這個（2026-12-04 加：試玩時打完一關，撿到的零件全部拆掉拿去修都還不夠）
  refurb: 0.4,      // 從王牌身上拿的零件先整修過：耐久 = refurb + (1 − refurb) × 剩下的（剩 5% → 43%）；試玩時常拿到剩 5% 的，修好才能用 → 等於沒用
  powerHp: 60,      // 發電機、噴射器的耐久（只用來算拆掉和修復的價格）
  cap: 2, capCost: [60, 100],   // 庫存格數、每多一格的價格（最多 2 + 2 格）
  backupK: 0.35,    // 備用零件的耐久（真的沒有腳 / 沒有武器可用又付不起時才給）
};
export const PART_SLOTS = ['head', 'torso', 'armL', 'armR', 'legs', 'wpnL', 'wpnR', 'backL', 'backR'];
export const GEAR_SLOTS = ['chip0', 'chip1', 'device', 'device2'];
export const POWER_SLOTS = ['gen', 'jet'];
export const BUILD_SLOTS = [...PART_SLOTS, ...POWER_SLOTS];   // 有「壞掉」這回事的：受擊部位 + 發電機、噴射器
export const ALL_SLOTS = [...BUILD_SLOTS, ...GEAR_SLOTS];
export const SLOT_LABEL = { head: '頭部', torso: '軀幹', armL: '左手臂', armR: '右手臂', legs: '腳部', wpnL: '左手武器', wpnR: '右手武器', backL: '左背', backR: '右背', gen: '發電機', jet: '噴射器', chip0: '晶片（頭部）', chip1: '晶片（軀幹）', device: '主動裝置（R）', device2: '主動裝置（F）' };
export const kindOf = slot => slot.startsWith('chip') ? 'chip' : slot === 'device2' ? 'device' : slot === 'device' || slot === 'head' || slot === 'torso' || slot === 'legs' || POWER_SLOTS.includes(slot) ? slot : slot.slice(0, -1);
const KINDS = { head: HEADS, torso: CORES, legs: LEGS, arm: ARMS, wpn: WEAPONS, back: WEAPONS, gen: GENERATORS, jet: BOOSTERS, chip: CHIPS, device: DEVICES };
export const KIND_LABEL = { head: '頭部', torso: '軀幹', legs: '腳部', arm: '手臂', wpn: '手持武器', back: '背部武器', gen: '發電機', jet: '噴射器', chip: '晶片', device: '主動裝置' };
export const isGear = it => it.kind === 'chip' || it.kind === 'device';
export const isPower = it => it.kind === 'gen' || it.kind === 'jet';
export const isWeapon = it => it.kind === 'wpn' || it.kind === 'back';
export const stockable = it => (isGear(it) || isWeapon(it)) && it.k > 0;

// ---------- 零件 ----------
// { uid, kind, id, k（耐久剩幾成，0 = 壞掉）, a（彈藥剩幾成；不吃彈藥 = null）, armor, skin, from: null 原裝 / { name, stage } }
let UID = 0;
export const defOf = it => KINDS[it.kind][it.id];
const usesAmmo = (kind, id) => (kind === 'wpn' || kind === 'back') && WEAPONS[id].ammo > 0;
export function makeItem(kind, id, o = {}) {
  return { uid: ++UID, kind, id, k: 1, armor: 'composite', skin: null, from: null, ...o, a: usesAmmo(kind, id) ? o.a ?? 1 : null };
}
// 耐久上限（跟 parts.js computeSpec 一樣；晶片、裝置沒有耐久）
export function itemMax(it) {
  if (isGear(it)) return 0;
  if (isPower(it)) return RULES.powerHp;
  return it.kind === 'arm' ? Math.round(ARMS[it.id].hp * HP_MUL) : it.kind === 'wpn' ? wpnHp(it.id) : it.kind === 'back' ? backHp(it.id) : defOf(it).hp * HP_MUL;
}
// 拆掉換多少廢料
export function scrapOf(it) {
  if (isGear(it)) return RULES.gear;
  if (it.k <= 0) return itemMax(it) * RULES.junk;
  return Math.max(itemMax(it) * RULES.junk, itemMax(it) * it.k * RULES.keep) + (it.a ?? 0) * RULES.ammoFull * RULES.keep;
}

// ---------- 一輪 ----------
const START = { head: 'std', core: 'std', limbL: 'std', limbR: 'std', legs: 'biped', armL: 'mg', armR: 'autocannon', backL: 'missile', backR: null, chips: [null, null], device: null,
  armor: { head: 'composite', torso: 'composite', arms: 'composite', legs: 'composite' } };
const idIn = (lo, slot) => slot === 'gen' ? genOf(lo) : slot === 'jet' ? jetOf(lo) : slot === 'torso' ? lo.core : slot === 'head' || slot === 'legs' ? lo[slot] : slot.startsWith('arm') ? limbOf(lo, slot[3]) : slot.startsWith('chip') ? lo.chips?.[+slot[4]] ?? null : slot === 'device' ? lo.device ?? null : slot === 'device2' ? lo.device2 ?? null : lo[gunSlot(slot)] ?? null;
// 主動防禦（2026-12-07 轉正）：開局兩欄裝近迫機砲（R）和自動煙幕（F）；BAL.activeDef 只有模擬 --nodef 會關
export const startLo = () => BAL.activeDef ? { ...START, device: 'ciws', device2: 'autoSmoke' } : START;
export function newRun(lo = startLo()) {
  const R = { view: null, fails: 0, stage: 1, scrap: 0, cap: RULES.cap, stock: [], pool: [], offer: [], open: false, slots: {}, used: [], swaps: 0, backups: 0, kills: 0, cleared: 0, route: [], first: null };
  for (const s of ALL_SLOTS) { const id = idIn(lo, s); R.slots[s] = id ? makeItem(kindOf(s), id, { armor: PART_SLOTS.includes(s) ? armorOf(lo, s) : null }) : null; }
  R.originals = BUILD_SLOTS.filter(s => R.slots[s]).length;
  R.first = buildOf(R);
  return R;
}
// 還裝在身上的原裝零件有幾個
export const originalsLeft = R => BUILD_SLOTS.filter(s => R.slots[s] && !R.slots[s].from).length;

// 一輪的視角（R.view）：'fixed' 固定俯視 / 'turn' 越肩，開始時選、整輪鎖定（camview.js lockView）
// ---------- 一輪的紀錄（存起來的只有這些，沒有分數；存檔在 threcords.js）----------
// 現在的構成：{ 部位: { id, from: { name, stage } | null（原裝）} }，空的部位沒有
export function buildOf(R) {
  const out = {};
  for (const s of ALL_SLOTS) { const it = R.slots[s]; if (it) out[s] = { id: it.id, from: it.from ? { name: it.from.name, stage: it.from.stage } : null }; }
  return out;
}
// stages 一輪總共幾關、view 視角、cleared 過了幾關、route 每一場選的路線（最後一場可能沒打贏）、first / last 最初和最後的構成
export const recordOf = R => ({ v: 1, stages: RULES.stages, view: R.view, cleared: R.cleared, route: R.route.map(r => ({ ...r })), first: R.first, last: buildOf(R) });
export const partName = (slot, id) => KINDS[kindOf(slot)]?.[id]?.name ?? id;

// 這台現在的配裝（parts.js 的 armor / skin / cond / ammo 都照部位記）
export function loadoutOf(R) {
  const S = R.slots, id = s => S[s]?.id ?? null;
  const lo = { name: '拼裝機', head: id('head'), core: id('torso'), limbL: id('armL'), limbR: id('armR'), legs: id('legs'), armL: id('wpnL'), armR: id('wpnR'), backL: id('backL'), backR: id('backR'),
    gen: id('gen'), jet: id('jet'), chips: [id('chip0'), id('chip1')], device: id('device'), device2: id('device2'), armor: { head: S.head.armor, torso: S.torso.armor, arms: S.armL.armor, legs: S.legs.armor }, skin: {}, cond: {}, ammo: {} };
  for (const s of PART_SLOTS) {
    const it = S[s];
    if (!it) continue;
    lo.armor[s] = it.armor;
    if (it.skin) lo.skin[s] = it.skin;
    if (it.k < 1) lo.cond[s] = it.k;
    if (it.a != null) lo.ammo[gunSlot(s)] = it.a;
  }
  for (const s of POWER_SLOTS) if (S[s]?.k <= 0) lo.cond[s] = 0;
  return lo;
}
const shieldOf = (m, slot) => m.shield && !m.shield.front && m.shield.slot === gunSlot(slot) && slot !== gunSlot(slot) ? m.shield : null;
// 打完：把機體現在的狀態寫回零件
export function readBack(R, m) {
  for (const s of PART_SLOTS) {
    const it = R.slots[s], p = m.parts[s];
    if (!it || !p) continue;
    const sh = shieldOf(m, s), g = m.guns?.[gunSlot(s)];
    it.k = p.broken || !(p.hp > 0) ? 0 : Math.min(1, p.hp / p.max, sh ? sh.hp / sh.max : 1);
    if (it.a != null && g && Number.isFinite(g.max) && g.max > 0 && !s.startsWith('arm')) it.a = it.k > 0 ? Math.max(0, Math.min(1, g.ammo / g.max)) : 0;
  }
}

// 達成過關條件的那一刻：記下現在的耐久和彈藥（結算就用這份），機體之後不再受傷
//   演出還有幾秒，同一幀也可能還有別的傷害 → 沒有這個的話，同歸於盡時會「贏了但軀幹是 0」還能整備、修軀幹
export function lockWin(R, m) { readBack(R, m); m.hpLock = true; }

// ---------- 收穫 ----------
// 王牌身上拿到的零件整修後剩幾成（壞掉的不會在這裡）
export const refurbK = k => Math.min(1, RULES.refurb + (1 - RULES.refurb) * Math.max(0, k));
// infos = 這場擊毀的王牌（onAceDestroyed 的 info）、grunts = 擊毀幾台雜魚；可以拿的放進 R.pool，壞掉的和雜魚直接變廢料
// reward = 關卡獎勵：抽選在這裡抽（got.drawn = 抽到的）、三選一放進 R.offer 等玩家選（takeOffer）
export function harvest(R, infos, grunts = 0, reward = null, rand = Math.random) {
  const got = { junk: 0, grunts: reward?.noDrops ? 0 : grunts * RULES.grunt, reward: reward?.scrap ?? 0, mode: reward?.mode ?? null, noDrops: !!reward?.noDrops, drawn: null, items: 0 };
  R.pool = []; R.offer = []; R.open = true; R.cleared = Math.max(R.cleared, R.stage);
  for (const I of infos) {
    const lo = I.mech.loadout, from = { name: I.name, stage: R.stage }, alive = new Set(I.parts.map(p => p.slot));
    for (const p of I.parts) if (p.id && PART_SLOTS.includes(p.slot)) R.pool.push(makeItem(kindOf(p.slot), p.id, { k: refurbK(p.k), a: p.ammoMax ? p.ammo / p.ammoMax : null, armor: p.armor, skin: p.skin, from }));
    for (const s of I.lost) { const id = idIn(lo, s); if (id && PART_SLOTS.includes(s)) got.junk += scrapOf(makeItem(kindOf(s), id, { k: 0 })); }
    for (const s of POWER_SLOTS) {
      const id = idIn(lo, s);
      if (alive.has('torso')) R.pool.push(makeItem(s, id, { from })); else got.junk += scrapOf(makeItem(s, id, { k: 0 }));
    }
    if (alive.has('head') && CHIPS[lo.chips?.[0]]) R.pool.push(makeItem('chip', lo.chips[0], { from }));
    if (alive.has('torso')) {
      if (CHIPS[lo.chips?.[1]]) R.pool.push(makeItem('chip', lo.chips[1], { from }));
      if (DEVICES[lo.device]) R.pool.push(makeItem('device', lo.device, { from }));
      if (DEVICES[lo.device2]) R.pool.push(makeItem('device', lo.device2, { from }));
    }
    R.kills++;
  }
  if (reward?.mode === 'sure') R.pool.push(...reward.parts);
  else if (reward?.mode === 'draw') R.pool.push(got.drawn = reward.parts[Math.floor(rand() * reward.parts.length)]);
  else if (reward?.mode === 'pick') R.offer = reward.parts.slice();
  got.items = R.pool.length;
  R.scrap += got.junk + got.grunts + got.reward;
  return got;
}
const take = (R, it) => { for (const L of [R.pool, R.stock]) { const i = L.indexOf(it); if (i >= 0) return { L, i }; } return null; };
// 能不能裝在這裡（同類；同一種晶片不能插兩片、同一種裝置不能裝兩欄）
export const fits = (R, slot, it) => it.kind === kindOf(slot) && !(it.kind === 'chip' && R.slots[slot === 'chip0' ? 'chip1' : 'chip0']?.id === it.id) && !(it.kind === 'device' && R.slots[slot === 'device' ? 'device2' : 'device']?.id === it.id);
// 裝上：從收穫拿 → 換下來的回到收穫區；從庫存拿 → 換下來的放進那一格（壞掉的放不進庫存 → 收穫區還開著就放那裡，不然直接拆掉）
export function equip(R, slot, it) {
  const at = take(R, it);
  if (!at || !fits(R, slot, it)) return false;
  const old = R.slots[slot];
  at.L.splice(at.i, 1);
  R.slots[slot] = it;
  R.swaps++;
  if (old) {
    if (at.L === R.stock && stockable(old)) R.stock.splice(at.i, 0, old);
    else if (R.open) R.pool.push(old);
    else R.scrap += scrapOf(old);
  }
  return true;
}
// 拆下武器 / 晶片 / 裝置（不裝東西，例如太重）：收穫區還開著就放那裡，不然要有庫存
export function unequip(R, slot) {
  const it = R.slots[slot];
  if (!it || !(isWeapon(it) || isGear(it))) return false;
  if (R.open) R.pool.push(it); else if (stockable(it) && R.stock.length < R.cap) R.stock.push(it); else return false;
  R.slots[slot] = null;
  return true;
}
export function toStock(R, it) {
  const at = take(R, it);
  if (!at || at.L !== R.pool || !stockable(it) || R.stock.length >= R.cap) return false;
  at.L.splice(at.i, 1); R.stock.push(it);
  return true;
}
// 拆掉庫存裡的一個
export function scrapStock(R, it) {
  const i = R.stock.indexOf(it);
  if (i < 0) return 0;
  const v = scrapOf(it);
  R.stock.splice(i, 1); R.scrap += v;
  return v;
}
export const poolScrap = R => R.pool.reduce((a, it) => a + scrapOf(it), 0);
// 收穫結束：沒拿的全部拆掉
export function closePool(R) { const v = poolScrap(R); R.scrap += v; R.pool = []; R.offer = []; R.open = false; return v; }

// ---------- 整備 ----------
// 修理：{ cost 要多少、to 修到幾成 }；壞掉的一次要修到 reviveTo（廢料不夠就不能修）；其他的有多少修多少
export function repairQuote(R, slot) {
  const it = R.slots[slot];
  if (!it || isGear(it) || it.k >= 1) return null;
  const max = itemMax(it);
  if (it.k <= 0) { const cost = reviveCost(it); return { cost, full: cost, to: isPower(it) ? 1 : RULES.reviveTo, revive: true, ok: R.scrap >= cost }; }
  const full = max * (1 - it.k), cost = Math.min(full, R.scrap);
  return { cost, full, to: Math.min(1, it.k + cost / max), revive: false, ok: cost > 0.5 || full <= 0.5 };
}
export function repair(R, slot, limit = Infinity) {
  const q = repairQuote(R, slot);
  if (!q?.ok) return false;
  const it = R.slots[slot], max = itemMax(it);
  if (q.revive) { R.scrap -= q.cost; it.k = q.to; return true; }
  const pay = Math.min(q.cost, limit);
  R.scrap = Math.max(0, R.scrap - pay); it.k = Math.min(1, it.k + pay / max);
  if (it.k > 0.999) it.k = 1;
  return true;
}
export function refillQuote(R, slot) {
  const it = R.slots[slot];
  if (!it || it.a == null || it.a >= 1 || it.k <= 0) return null;
  const full = (1 - it.a) * RULES.ammoFull, cost = Math.min(full, R.scrap);
  return { cost, full, to: Math.min(1, it.a + cost / RULES.ammoFull), ok: cost > 0.2 || full <= 0.2 };
}
export function refill(R, slot, limit = Infinity) {
  const q = refillQuote(R, slot);
  if (!q?.ok) return false;
  const it = R.slots[slot], pay = Math.min(q.cost, limit);
  R.scrap = Math.max(0, R.scrap - pay); it.a = Math.min(1, it.a + pay / RULES.ammoFull);
  if (it.a > 0.999) it.a = 1;
  return true;
}
export const capCost = R => RULES.capCost[R.cap - RULES.cap] ?? null;
export function upgradeCap(R) {
  const c = capCost(R);
  if (c == null || R.scrap < c) return false;
  R.scrap -= c; R.cap++;
  return true;
}
// 自動整備：壞掉的腳先修；然後一直補「剩最少」的那一項（部位耐久或彈藥），每次補 10%；都滿了還有剩才修其他壞掉的
// ---------- 自動駕駛的選擇（tools/sim/theseus.mjs 和遊戲的自動駕駛共用）----------
// 零件值多少：剩下的耐久（點數）
export const worthOf = it => it ? it.k * itemMax(it) : 0;
const overLoad = R => { const s = computeSpec(loadoutOf(R)); return s.loadK > 1.05 || s.armOver || s.backOver; };
// 三選一：挑比身上同類最差的那個好最多的
export function bestOffer(R) {
  const gain = it => isGear(it) ? 0 : worthOf(it) - Math.min(...ALL_SLOTS.filter(q => kindOf(q) === it.kind).map(q => worthOf(R.slots[q])));
  return R.offer.slice().sort((a, b) => gain(b) - gain(a))[0] ?? null;
}
// 下一個要換的：每個部位從收穫裡最好的開始看；差很多（耐久多一成半以上）、或原本的槍沒子彈了才換；換了會超重就不換
//   回傳 { slot, it, why } 或 null
export function nextDress(R) {
  for (const slot of ALL_SLOTS) {
    const cur = R.slots[slot];
    for (const cand of R.pool.filter(it => fits(R, slot, it) && it.k > 0).sort((a, b) => (isGear(a) ? 0 : worthOf(b) - worthOf(a)))) {
      const noAmmo = isWeapon(cand) && cur && cur.a === 0 && (cand.a ?? 1) > 0.3;
      const dry = isWeapon(cand) && cand.a === 0 && cur && (cur.a ?? 1) > 0;   // 沒子彈的不會比有子彈的好（不然會換來換去）
      const better = isGear(cand) ? !cur : !cur || !dry && worthOf(cand) > worthOf(cur) + itemMax(cand) * 0.15 || noAmmo;
      if (!better) continue;
      const was = overLoad(R);
      R.slots[slot] = cand; const over = !was && overLoad(R); R.slots[slot] = cur;
      if (over) continue;
      return { slot, it: cand, why: !cur ? 'empty' : noAmmo ? 'ammo' : isGear(cand) ? 'gear' : 'hp' };
    }
  }
  return null;
}
// 收穫裡還能用的武器：放庫存（好的先放，滿了就算了）
export function nextStock(R) {
  if (R.stock.length >= R.cap) return null;
  return R.pool.filter(stockable).filter(isWeapon).sort((a, b) => worthOf(b) - worthOf(a))[0] ?? null;
}
export function autoFix(R) {
  if (R.slots.legs.k <= 0) repair(R, 'legs');
  for (let n = 0; n < 400 && R.scrap > 0.5; n++) {
    let best = null;
    for (const s of BUILD_SLOTS) {
      const it = R.slots[s];
      if (!it || it.k <= 0) continue;
      if (it.k < 1 && (!best || it.k < best.v)) best = { v: it.k, s, hp: true };
      if (it.a != null && it.a < 1 && (!best || it.a < best.v)) best = { v: it.a, s, hp: false };
    }
    if (!best) { const b = BUILD_SLOTS.filter(s => R.slots[s]?.k <= 0 && repairQuote(R, s)?.ok).sort((x, y) => repairQuote(R, x).cost - repairQuote(R, y).cost)[0]; if (!b) break; repair(R, b); continue; }
    if (!(best.hp ? repair(R, best.s, itemMax(R.slots[best.s]) * 0.1) : refill(R, best.s, RULES.ammoFull * 0.1))) break;
  }
}

// ---------- 出擊前：要能走、要有一把能用的武器 ----------
const isGun = it => it && isWeapon(it) && !['shield', 'module'].includes(WEAPONS[it.id].kind);
const armOk = (R, slot) => !slot.startsWith('wpn') || R.slots['arm' + slot[3]]?.k > 0;
const noPower = (R, it) => WEAPONS[it.id].energy > 0 && !(R.slots.gen?.k > 0);   // 能量武器要有發電機
export const usable = (R, slot) => { const it = R.slots[slot]; return !!isGun(it) && it.k > 0 && (it.a == null || it.a > 0) && armOk(R, slot) && !noPower(R, it); };
const GUN_SLOTS = ['wpnL', 'wpnR', 'backL', 'backR'];
export const armed = R => GUN_SLOTS.some(s => usable(R, s));
const reviveCost = it => itemMax(it) * RULES.reviveTo * RULES.revive;
// 讓哪一把能用最便宜、要多少廢料（庫存裡有能用的 = 0）
function cheapestGun(R) {
  if (R.stock.some(it => isGun(it) && !noPower(R, it) && (it.a == null || it.a > 0) && (it.kind === 'back' || ['L', 'R'].some(s => R.slots['arm' + s].k > 0)))) return 0;
  let best = Infinity;
  for (const s of GUN_SLOTS) {
    const it = R.slots[s];
    if (!isGun(it)) continue;
    let c = it.k <= 0 ? reviveCost(it) : 0;
    if (!armOk(R, s)) c += reviveCost(R.slots['arm' + s[3]]);
    if (noPower(R, it)) c += reviveCost(R.slots.gen);
    if (it.a != null && (it.a <= 0 || it.k <= 0)) c += RULES.ammoFull * 0.1;
    best = Math.min(best, c);
  }
  return best;
}
// 缺什麼又付不起（'legs' / 'gun'）→ 可以領備用零件；收穫區還開著時先不給（可能換得到）
export function needBackup(R) {
  if (R.open) return [];
  const out = [];
  if (R.slots.legs.k <= 0 && R.scrap < reviveCost(R.slots.legs)) out.push('legs');
  if (!armed(R) && cheapestGun(R) > R.scrap) out.push('gun');
  return out;
}
export function giveBackup(R) {
  const from = { name: '備用零件', stage: R.stage }, k = RULES.backupK, put = (slot, it) => { const old = R.slots[slot]; if (old) R.scrap += scrapOf(old); R.slots[slot] = it; };
  for (const n of needBackup(R)) {
    R.backups++;
    if (n === 'legs') { put('legs', makeItem('legs', 'biped', { k, from })); continue; }
    const side = ['R', 'L'].find(s => R.slots['arm' + s].k > 0) ?? 'R';
    if (R.slots['arm' + side].k <= 0) put('arm' + side, makeItem('arm', 'light', { k, from }));
    put('wpn' + side, makeItem('wpn', 'mg', { k, a: 0.5, from }));
  }
}
export const canLaunch = R => !R.open && armed(R);

// ---------- 對手：每場兩組選一組 ----------
// kind 'waves' 小兵戰：tier 小隊的階級、power 強度（0 新手 ~ 1 普通，thwaves.js waveDiff）、waves 幾波、size 每波台數 [最少, 最多]（thwaves.js makeWaves）；兩組的部隊類型和地形都不一樣
// kind 'ace' 王牌戰：tiers 從哪幾階的王牌挑（parts.js CQ_ACES 的 tier）、aces 幾台、grunts 幾台雜魚
//   diff 王牌戰的難度（ai.js DIFFS）
// 兩種都有：tier 關卡獎勵的零件最高到第幾階、scrap 關卡獎勵的基本廢料
// 2026-12-05 弱小兵海（docs/SWARM_TEST.md 的 denseSoft）：小兵血少、傷害低（heavy.js applySwarm），數量約 3 倍：每波台數 ×2（2～3 → 4～6）、波數 ×1.5、王牌戰的雜魚 ×2
// 2026-12-06 試玩：數量和武器威力改回去（SWARM_DENSE = false → STAGES 用原本的台數、heavy.js 小兵傷害 ×1、場上剩 1 台才放下一波、同時最多 8 台）；血量還是 ×0.35
//   改回弱小兵海：thwaves.js SWARM_DENSE = true
const STAGES_DENSE = [
  { kind: 'waves', tier: 1, power: 0, scrap: 110, waves: 5, size: [4, 6] },
  { kind: 'waves', tier: 1, power: 0.05, scrap: 150, waves: 6, size: [4, 6] },
  { kind: 'ace', tier: 1, tiers: [1], scrap: 60, aces: 1, diff: 'easy', grunts: 4 },
  { kind: 'waves', tier: 2, power: 0.1, scrap: 150, waves: 6, size: [4, 6] },
  { kind: 'waves', tier: 2, power: 0.12, scrap: 150, waves: 6, size: [4, 6] },
  { kind: 'ace', tier: 2, tiers: [1, 2], scrap: 80, aces: 1, diff: 'normal', grunts: 4 },
  { kind: 'waves', tier: 2, power: 0.15, scrap: 185, waves: 8, size: [4, 6] },
  { kind: 'waves', tier: 3, power: 0.2, scrap: 185, waves: 8, size: [4, 6] },
  { kind: 'ace', tier: 3, tiers: [1, 2], scrap: 100, aces: 2, diff: 'normal', grunts: 2 },
];
const STAGES_BASE = [
  { kind: 'waves', tier: 1, power: 0, scrap: 110, waves: 3, size: [2, 3] },
  { kind: 'waves', tier: 1, power: 0.05, scrap: 150, waves: 4, size: [2, 3] },
  { kind: 'ace', tier: 1, tiers: [1], scrap: 60, aces: 1, diff: 'easy', grunts: 2 },
  { kind: 'waves', tier: 2, power: 0.1, scrap: 150, waves: 4, size: [2, 3] },
  { kind: 'waves', tier: 2, power: 0.12, scrap: 150, waves: 4, size: [2, 3] },
  { kind: 'ace', tier: 2, tiers: [1, 2], scrap: 80, aces: 1, diff: 'normal', grunts: 2 },
  { kind: 'waves', tier: 2, power: 0.15, scrap: 185, waves: 5, size: [2, 3] },
  { kind: 'waves', tier: 3, power: 0.2, scrap: 185, waves: 5, size: [2, 3] },
  { kind: 'ace', tier: 3, tiers: [1, 2], scrap: 100, aces: 2, diff: 'normal', grunts: 1 },
];
// 2026-12-07 一輪 = 4 場作戰（docs/MISSION_PROPOSAL.md 第 10 節）：kind 'op'，op 第幾場（危險預算 operation.js OP.stage）、phases 幾個目標、
//   每個目標的分波 = makeWaves(tier / waves / size)；最後一個目標開場時 aces 台王牌（從 tiers 挑、diff 難度）出現在目標旁邊；scrap ≈ 原本 9 場的總和分給 4 場
// 2026-12-07 難度額度：第 4 場的分波 4 → 3（產生器的額度中位數 120 → 約 82，對準 budget.js BUDGET.target）
const STAGES_OPS = [
  { kind: 'op', op: 1, tier: 1, power: 0, scrap: 230, phases: 2, waves: 3, size: [2, 3], tiers: [1], aces: 1, diff: 'easy' },
  { kind: 'op', op: 2, tier: 2, power: 0.1, scrap: 300, phases: 3, waves: 3, size: [2, 3], tiers: [1, 2], aces: 1, diff: 'normal' },
  { kind: 'op', op: 3, tier: 2, power: 0.15, scrap: 300, phases: 2, waves: 4, size: [2, 3], tiers: [1, 2], aces: 1, diff: 'normal' },
  { kind: 'op', op: 4, tier: 3, power: 0.2, scrap: 360, phases: 3, waves: 3, size: [2, 3], tiers: [1, 2], aces: 2, diff: 'normal' },
];
export const STAGES_OLD = SWARM_DENSE ? STAGES_DENSE : STAGES_BASE;   // 舊的 9 場（封存）
export const STAGES = STAGES_OPS;
// 目標 × 地圖骨架的權重（提案 4.3：◎ 3、○ 2、△ 1、× 0.4 → 加權但不禁止）
const PAIR = {
  core: { capture: 3, destroy: 2, garrison: 3, convoy: 0.4 }, river: { capture: 3, destroy: 2, garrison: 2, convoy: 3 }, port: { capture: 2, destroy: 3, garrison: 2, convoy: 3 },
  oldtown: { capture: 0.4, destroy: 3, garrison: 3, convoy: 0.4 }, grid: { capture: 3, destroy: 2, garrison: 2, convoy: 3 }, canyon: { capture: 1, destroy: 2, garrison: 3, convoy: 3 },
  outskirts: { capture: 0.4, destroy: 2, garrison: 3, convoy: 2 }, strip: { capture: 1, destroy: 3, garrison: 2, convoy: 2 }, forest: { capture: 3, destroy: 3, garrison: 2, convoy: 2 }, grove: { capture: 3, destroy: 3, garrison: 2, convoy: 2 },
  buried: { capture: 1, destroy: 3, garrison: 1, convoy: 0.4 },
};
// 一場作戰的目標：照權重抽、不重複
export function pickKinds(layout, n, rand = Math.random) {
  const W = PAIR[layout] ?? {}, left = Object.keys(OBJ_KINDS), out = [];
  for (let i = 0; i < n && left.length; i++) {
    let r = rand() * left.reduce((a, k) => a + (W[k] ?? 1), 0);
    const k = left.find(q => (r -= W[q] ?? 1) < 0) ?? left[0];
    out.push(k); left.splice(left.indexOf(k), 1);
  }
  return out;
}
const GRUNT_POOL = ['scout', 'trooper', 'brawler', 'marksman'];
const shuffle = (L, rand) => { const a = L.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// ---------- 關卡獎勵（每一關都有，選路線時就看得到；不是敵人掉的）----------
// { mode, scrap 保底的廢料, parts 零件（候選）, noDrops 小兵戰：擊毀幾台都不另外給廢料 }；兩條路線的取得方式不一樣
//   sure 保底：一個確定的零件；draw 抽選：3 個候選、機率相同，過關時抽 1 個；pick 三選一：過關後自己選 1 個（也可以不拿）
//   n 幾個、k 零件剩幾成 [最少, 最多]（彈藥一樣；發電機、噴射器、晶片、裝置一定全新）、scrap 廢料倍率（× STAGES 的 scrap）
//   沒抽到、沒選的就沒了，不會變成廢料
export const REWARDS = {
  sure: { name: '保底', n: 1, k: [0.6, 0.9], scrap: 1 },
  draw: { name: '抽選', n: 3, k: [0.8, 1], scrap: 1.1 },
  pick: { name: '三選一', n: 3, k: [0.5, 0.7], scrap: 0.8 },
};
// 零件從王牌的配裝挑（階級不超過這一關的 tier）：先抽類別（同一組裡不重複，盡量也不跟另一條路線的 used 重複）再抽型號
//   晶片、主動裝置只出現在王牌戰的獎勵。身上已經有同一型、而且沒有比較差的不給
const rewardSlots = S => S.kind === 'waves' ? BUILD_SLOTS : ALL_SLOTS;   // 作戰最後有王牌 → 跟王牌戰一樣可能給晶片、裝置
export function makeReward(R, S, mode, used = new Set(), rand = Math.random) {
  const draw = L => L[Math.floor(rand() * L.length)], M = REWARDS[mode], [k0, k1] = M.k, pool = {}, SL = rewardSlots(S);
  for (const P of CQ_ACES) if (P.tier <= S.tier) for (const s of SL) { const id = idIn(P, s); if (id && KINDS[kindOf(s)][id]) (pool[kindOf(s)] ??= new Set()).add(id); }
  const full = kind => kind === 'chip' || kind === 'device' || POWER_SLOTS.includes(kind);
  const parts = [];
  for (let n = 0; n < M.n; n++) {
    const k = Math.round((k0 + (k1 - k0) * rand()) * 20) / 20, kOf = kind => full(kind) ? 1 : k;
    const useful = (kind, id) => !SL.some(s => kindOf(s) === kind && R.slots[s]?.id === id && R.slots[s].k >= kOf(kind));
    const kinds = Object.keys(pool).filter(kind => !parts.some(q => q.kind === kind) && [...pool[kind]].some(id => useful(kind, id))), fresh = kinds.filter(kind => !used.has(kind));
    const kind = draw(fresh.length ? fresh : kinds), id = draw([...pool[kind]].filter(q => useful(kind, q)));
    parts.push(makeItem(kind, id, { k: kOf(kind), a: kOf(kind), armor: kind === 'chip' || kind === 'device' ? null : draw(['composite', 'ceramic', 'mirror']), from: { name: '關卡獎勵', stage: R.stage } }));
  }
  return { mode, scrap: Math.round(S.scrap * M.scrap * RULES.scrapK), parts, noDrops: S.kind !== 'ace' };
}
// 兩條路線各一份：取得方式一定不同
function makeRewards(R, S, rand) {
  const [m1, m2] = shuffle(Object.keys(REWARDS), rand), a = makeReward(R, S, m1, new Set(), rand);
  return [a, makeReward(R, S, m2, new Set(a.parts.map(q => q.kind)), rand)];
}
// 三選一：選一個（uid）放進收穫區，或都不拿（null）；其他的消失。回傳選到的零件
export function takeOffer(R, uid) {
  const it = R.offer.find(q => q.uid === +uid) ?? null;
  if (uid != null && !it) return null;
  if (it) R.pool.push(it);
  R.offer = [];
  return it;
}
// 每一組 { kind, map（blockgen.js：'地形#種子'，每一關都是新產生的一張）, diff, aces, grunts（王牌戰的雜魚）, reward 關卡獎勵, force / waves（小兵戰）}
export function choices(R, rand = Math.random) {
  const S = STAGES[Math.min(R.stage, STAGES.length) - 1], out = [], seen = new Set(R.used);
  const draw = list => list[Math.floor(rand() * list.length)];
  const rewards = makeRewards(R, S, rand);
  if (S.kind === 'op') {
    const forces = shuffle(Object.keys(FORCES), rand), seeds = [];
    for (let n = 0; n < 2; n++) {
      // 兩組的地圖骨架盡量不一樣
      let sd = Math.floor(rand() * 2 ** 31);
      for (let k = 0; k < 12 && n && layoutOf(sd) === layoutOf(seeds[0]); k++) sd = Math.floor(rand() * 2 ** 31);
      seeds.push(sd);
      const aces = [];
      for (let i = 0; i < S.aces; i++) {
        const all = CQ_ACES.filter(p => S.tiers.includes(p.tier) && !aces.includes(p)), fresh = all.filter(p => !seen.has(p.name));
        const P = draw(fresh.length ? fresh : all);
        seen.add(P.name); aces.push(P);
      }
      // 2026-12-07 難度額度（budget.js）：分波產生 BUDGET.tries 次，挑額度最接近這一場目標額度的；補給點和信標照額度給
      const kinds = pickKinds(layoutOf(sd), S.phases, rand), goal = BUDGET.target[Math.min(BUDGET.target.length, S.op) - 1];
      let phases = null, B = null;
      for (let k = 0; k < BUDGET.tries; k++) {
        const ph = kinds.map(obj => ({ obj, waves: makeWaves(S, forces[n], rand) })), b = opBudget({ phases: ph, aces });
        if (!B || Math.abs(b.total - goal) < Math.abs(B.total - goal)) { phases = ph; B = b; }
      }
      out.push({ kind: 'op', op: S.op, map: thMapId('city', sd), power: S.power, diff: S.diff, force: forces[n], phases, waves: phases.flatMap(p => p.waves), obj: phases[0].obj, aces, grunts: [], reward: rewards[n], budget: B, aid: aidOf(B.total, phases.length) });
    }
    return out;
  }
  if (S.kind === 'waves') {
    const forces = shuffle(Object.keys(FORCES), rand), last = R.route.at(-1)?.map, fresh = TH_WAVE_MAPS.filter(id => id !== mapKey(last ?? '')), ids = shuffle(fresh.length ? fresh : [...TH_WAVE_MAPS], rand);
    const a = ids[0], b = ids.find(id => TH_MAPS[id].terrain !== TH_MAPS[a].terrain) ?? a;   // 只剩一種地形（舊地圖封存了）就兩邊都用它，靠部隊和目標分開
    // 市區（2026-12-06）：每一場有一個目標（objectives.js OBJ_KINDS），達成就過關；舊地圖照樣清完每一波；兩邊都是市區時目標不重複
    const kinds = shuffle(Object.keys(OBJ_KINDS), rand), objOf = (key, i) => TH_MAPS[key].city ? kinds[i % kinds.length] : null;
    // 2026-12-07：兩邊都是市區 → 骨架（citygen.js LAYOUTS）盡量不一樣
    const seeds = [Math.floor(rand() * 2 ** 31)];
    for (let k = 0, sd = Math.floor(rand() * 2 ** 31); k < 12; k++, sd = Math.floor(rand() * 2 ** 31)) { seeds[1] = sd; if (!TH_MAPS[a].city || layoutOf(sd) !== layoutOf(seeds[0])) break; }
    return [a, b].map((key, i) => ({ kind: 'waves', map: thMapId(key, seeds[i]), power: S.power, aces: [], grunts: [], force: forces[i], waves: makeWaves(S, forces[i], rand), obj: objOf(key, i), reward: rewards[i] }));
  }
  for (let n = 0; n < 2; n++) {
    const aces = [];
    for (let i = 0; i < S.aces; i++) {
      const all = CQ_ACES.filter(p => S.tiers.includes(p.tier) && !aces.includes(p)), fresh = all.filter(p => !seen.has(p.name));
      const P = draw(fresh.length ? fresh : all);
      seen.add(P.name); aces.push(P);
    }
    out.push({ kind: 'ace', map: thMapId('city', Math.floor(rand() * 2 ** 31)), diff: S.diff, aces, grunts: Array.from({ length: S.grunts }, () => draw(GRUNT_POOL)), reward: rewards[n] });
  }
  return out;
}
export function choose(R, c) {
  for (const P of c.aces) R.used.push(P.name);
  const r = { stage: R.stage, kind: c.kind, map: c.map, aces: c.aces.map(P => P.name), grunts: c.grunts.length };
  if (c.kind === 'op') Object.assign(r, { op: c.op, power: c.power, diff: c.diff, force: c.force, phases: c.phases.map(p => p.obj), grunts: waveUnits(c.waves), results: [] });
  else if (c.kind === 'waves') Object.assign(r, { power: c.power, force: c.force, waves: c.waves.length, grunts: waveUnits(c.waves), obj: c.obj ?? null });
  else r.diff = c.diff;
  R.route.push(r);
}
