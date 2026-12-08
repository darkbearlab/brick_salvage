// ---------- 難度額度（2026-12-07，使用者的想法）：每場作戰有自己的額度，額度決定補給點和信標 ----------
// 額度的單位 = 預期讓玩家失去的耐久（%，以出擊時的總耐久為 100）
//   每個目標 = KIND_K[目標種類] × 這個目標分波一輪的兵種權重加總（THREAT）；最後一個目標再加王牌（THREAT.ace × 台數）
//   THREAT：模擬（node tools/sim/calib.mjs --run --write，日期和樣本數在 CALIB）量到的「生出來一台平均讓玩家失去多少耐久」
//   KIND_K：同一份資料，每種目標實際失去的 ÷ 一輪分波的權重加總（含增援循環、固定目標、砲塔、指揮所、信標那一批）
//   模擬的駕駛比真人笨 → 這些數字大概偏高；真人玩過覺得太鬆就整體調 BUDGET.scale
// 額度 → 資源（aidOf）：
//   補給點：每 BUDGET.supplyPer 點一個（BUDGET.supplies 之間），地圖上的候選點照順序挑
//   信標：一定有一個；額度超過 BUDGET.safe 的部分要靠信標補回來 → 修復量跟著加；一個信標修不夠（超過 BUDGET.second）而且有兩個以上的空檔 → 兩個信標
// 下面 @calib 兩行之間是 tools/sim/calib.mjs --write 自動寫的（手改會被下一次校正蓋掉；樣本不夠的兵種保留舊值）
// 新增兵種 / 菁英怪之後：theseus.mjs --test 會提醒「沒有權重」→ 跑 node tools/sim/calib.mjs --run --write
// @calib-begin
export const THREAT = {
  jeep: 0.43, ifv: 0.36, atgm: 0.36, tank: 0.99, 'gun*': 2.93, gunship: 2.57, grav: 2.2, skull: 1.06, mortar: 0.5,
  spotter: 0.3, brawler: 0.61, charger: 0.37, bomber: 0.58, stick: 0.6, scout: 0.4, trooper: 0.4, marksman: 0.6,
  'rocket*': 1.12, 'blade*': 1, 'rifle*': 1, turret: 1.37, fortress: 6.5, ace: 11.38,
};
export const KIND_K = { capture: 2.11, destroy: 3.64, garrison: 3.96, convoy: 1.12 };
export const CALIB = { date: '2026-12-08', objectives: 219, guessed: ['grav', 'mortar', 'spotter', 'stick', 'scout', 'trooper', 'marksman', 'blade*', 'rifle*'] };
// @calib-end
const DEF_W = 0.6;   // 沒有權重的兵種（--test 會擋下來，不會默默用這個）
export const BUDGET = {
  scale: 1,              // 整體倍率（真人試玩後調）
  safe: 20,              // 不靠修復能吃下的損傷（%；過半擊毀 = 50，模擬的實際損傷常比額度高，留多一點餘裕）
  supplyPer: 15, supplies: [3, 6],   // 2026-12-07 第一版 20 / 最少 2：模擬補給次數掉一半、第 2 場勝率掉 → 放寬
  heal: [0.3, 0.75],     // 一個信標的修復量（每個沒壞的部位回復最大耐久的幾成）：最少、最多
  healK: 1.5,            // 修復量 = 要補的 × healK（壞掉的部位修不回來、滿的部位補不進去 → 實際回來的比帳面少）
  second: 50,            // 要補的超過這麼多（%）而且有兩個以上的空檔 → 兩個信標（每個信標都會多來一批敵人：一個修得夠就不要拆成兩個；第一版 30 → 第 2 場拆成兩個 30%，勝率掉）
  // 每場作戰的目標額度（choices 產生分波時，挑最接近的；照模擬的實際損傷，逐場往上）
  //   產生器自己的分布（每場 400 組）：第 1 場 28～51（中位 38）、第 2 場 50～82（63）、第 3 場 40～79（59）、第 4 場 88～164（120）→ 拉成平順往上
  target: [35, 50, 60, 80], tries: 12,
};
const uKey = u => typeof u === 'string' ? u : u?.id ?? u?.name ?? '';
export const unitThreat = u => THREAT[uKey(u)] ?? DEF_W;
export const passThreat = waves => waves.reduce((a, w) => a + w.groups.reduce((b, g) => b + g.units.reduce((c, u) => c + unitThreat(u), 0), 0), 0);
export const phaseBudget = (obj, waves) => (KIND_K[obj] ?? 3) * passThreat(waves) * BUDGET.scale;
// c = { phases: [{ obj, waves }], aces: [...] } → { total, phases: [每個目標], aces }
export function opBudget(c) {
  const phases = c.phases.map(p => phaseBudget(p.obj, p.waves)), aces = (c.aces?.length ?? 0) * THREAT.ace * BUDGET.scale;
  return { total: phases.reduce((a, b) => a + b, 0) + aces, phases, aces };
}
// 額度 → { supplies 補給點幾個, beacons: [每個信標的修復量], gaps: [第幾個空檔投（0 起算）] }
export function aidOf(total, nPhases) {
  const [s0, s1] = BUDGET.supplies, gaps = Math.max(0, nPhases - 1);
  const supplies = Math.max(s0, Math.min(s1, Math.round(total / BUDGET.supplyPer)));
  const need = Math.max(0, total - BUDGET.safe), n = need > BUDGET.second && gaps >= 2 ? 2 : gaps ? 1 : 0;
  const per = n ? Math.max(BUDGET.heal[0], Math.min(BUDGET.heal[1], need * BUDGET.healK / n / 100)) : 0;
  // 信標投在最後幾個空檔（最後一個目標之前那個一定有）
  const at = Array.from({ length: n }, (_, i) => gaps - n + i);
  return { supplies, beacons: at.map(() => +per.toFixed(2)), gaps: at, need };
}
