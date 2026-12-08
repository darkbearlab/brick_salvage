// ---------- 新數值（重火力，docs/HEAVY_TEST_PLAN.md） ----------
// 叛擊士式的節奏：子彈快到躲不掉、機槍彈量大但燒得快、雜魚攻擊慾和準度高、拿重武器的雜魚比較耐打、交戰距離拉長、迫擊砲
// 套用的地方：遠征（main.js startStage，2026-11-26 起）、觀戰（main.js watchNumbers）
// 不套用：無盡、對戰、試玩場（還是舊數值）；無頭模擬預設也是舊的，加 --patch tools/sim/patches/heavy.mjs 才是新的
// 做法：applyHeavy() 直接改 WEAPONS / HEADS / GRUNTS_LOW / SQUADS / SHOT_TUNE / AI_TUNE 的欄位並記下原值；clearHeavy() 一個一個放回去
//   任何模式重設場地（resetWorld）都先 clearHeavy() → 離開後完全還原
import { AIR_GRUNTS, BAL, ELITES, GENERATORS, GRUNTS, GRUNTS_LOW, GRUNT_WEIGHT, HEADS, HEAVY_GRUNTS, SQUADS, VEHICLE_GRUNTS, WEAPONS } from './parts.js';
import { SHOT_TUNE } from './weapons.js';
import { AI_TUNE } from './ai.js';
import { FORCES, SWARM_DENSE, WAVE } from './thwaves.js';
import { OBJ } from './objectives.js';

export const HEAVY = {
  bulletSpeedK: 2,      // 實彈（kind 'bullet'）飛行速度倍率；飛行時間同時減半 → 射程不變
  enemyShotK: 1,        // 敵人子彈速度（舊數值 0.55，狙擊 0.5：刻意放慢讓玩家躲得掉）
  mg: { interval: 0.025, ammo: 1200, dmg: 2.5 },   // 機槍：扣住約 30 秒打光（舊 0.07 秒、720 發 ≈ 50 秒）；每發 4 → 2.5（每秒傷害 57 → 100，不然拿機槍的精英雜魚 / 王牌每秒 160 太兇）
  lockRangeK: 1.5,      // 頭部鎖定距離倍率（16～34 格 → 24～51 格）
  wantK: 1.6,           // 射擊型的理想交戰距離倍率（8～13 格 → 13～20 格）
  indirectWant: 18,     // 迫擊砲站多遠
  // 雜魚：攻擊慾、準度（DIFFS 的 err / rest 倍率）、耐久照底盤
  grunt: { errK: 0.45, restK: 0.55, speedK: 0.7 },   // speedK：雜魚走路極速 ×0.7（2026-11-27：雜魚明顯比玩家慢；雙足 6.5→4.6、逆關節 7.4→5.2、懸浮 8.2→5.7；自爆機不變）   // 耐久照底盤（AI_TUNE.gruntChassis：履帶 ×1.3、懸浮 / 飛行 ×0.8），跟武器無關
  // 低階武器：射速、散布往正規版靠（雜魚不再只是靶子）
  low: {
    mg_l: { interval: 0.075, spread: 0.06 },
    autocannon_l: { interval: 0.18, spread: 0.035 },
    shotgun_l: { interval: 0.85 },
  },
  packSquadMax: 3,      // 每隊最多幾台：遠征的小隊、雜魚包（觀戰、模擬 squad:）；2026-11-26 從 2 拉回 3（散開部署之後一包 9 台）
  // 弱小兵海（2026-12-05，只有拼裝連戰：main.js thWorld / startStageWatch 呼叫 applySwarm；docs/SWARM_TEST.md 的 denseSoft）
  //   小兵血量 ×0.35、傷害 ×0.2（武器還是制式版，只是打得輕）；場上剩 left 台就放下一波（原本 1）、同時最多 cap 台（原本 8）
  //   台數在 theseus.js STAGES（約 3 倍）；模擬：同時約 9 台、每分鐘擊毀約 40（原本 4 台、20～25），失去耐久跟原本差不多
  swarm: { hpMul: 0.35, dmgK: 0.2, left: 4, cap: 18 },
  // 戰鬥載具（2026-12-06 試玩，只有拼裝連戰：applySwarm 裡；parts.js VEHICLE_GRUNTS）：大部分雜魚換成載具（更脆、一把武器、射得慢、準度差一點）
  //   → 看到人型（突擊兵、衝鋒機、盾兵、菁英、王牌）才是要小心的；人型雜魚的血量改回原本（不再 ×0.35）
  //   swap：小隊名單裡的人型換成哪種載具；intervalK：載具用的武器（_v 版）射擊間隔倍率
  //   hpK：耐久（× 原本那台人型的）；errK：瞄準誤差倍率
  vehicles: { on: true, swap: { scout: 'jeep', trooper: 'ifv', marksman: 'atgm', launcher: 'atgm' }, machines: ['mortar', 'spotter', 'gunship', 'bomber'], intervalK: 2.5, hpK: 0.45, errK: 2 },
  // 拉長交戰距離（2026-12-06 試玩，只有拼裝連戰：applySwarm 裡、BAL.longRange 開著才套；設定「交戰距離（試玩）」可以關）
  //   照真實的算法：有效射程 ≈ 彈速 × √(2 × 半個機身 / 目標加速度)（子彈飛的這段時間，目標臨時加速偏開超過半個機身就打不中）
  //   → 子彈再快 1.5 倍（機槍 72 → 108 格/秒 ≈ 380 公尺/秒），射程約 ×2.3（機槍 22 → 50 格），頭部鎖定 ×3（原本新數值 ×1.5）
  //   霰彈、火焰、近戰維持短距（真的霰彈槍、火焰噴射器也只有 40 公尺上下）
  long: {
    shotK: 1.5,   // 子彈、光束速度（疊在 bulletSpeedK 上）
    reachK: { mg: 2.3, autocannon: 2.3, acidcannon: 2.3, plasma: 2.3, beam: 2.3, sniper: 2.7, cannon: 2.5, shotgun: 1.4 },   // 直射武器射程倍率（低階 _l 照制式版）；沒列的直射武器 2.3
    flyK: 2,      // 飛彈、火箭、分裂飛彈、垂直飛彈（燃料）：飛行時間 ×2
    rangeK: { vmissile: 2, napalm: 1.6, acid_l: 1.6, glauncher: 1.8, demo: 1.3, mortar: 2, mortar_l: 2, howitzer: 2, pulse: 2.5 },   // 有 range 欄位的（拋射、垂直飛彈、脈衝）
    lockK: 3,     // 頭部鎖定距離（取代 lockRangeK）：16～34 格 → 48～102 格；一樣要看得到（長距鎖定頭照舊）
    wantK: 2.4,   // 射擊型的理想交戰距離（取代 wantK 1.6）
    missileG: 0.65,     // 直射 / 分裂飛彈固定過載：最高速時轉向 ×0.65（weapons.js；玩家提案 2026-12-06：對一群敵人、威力不變 → 加速後要比較難轉）
    missileTurnK: 1.5,  // 末段 8 格內的轉向加強（火控）：2.5 → 1.5
    capK: 1.5,    // 2026-12-06 玩家提案：所有發電機的電容量 ×1.5（回復不動）→ 交戰距離拉長、地圖變大，噴射能撐久一點（標準 100 → 150：標準噴射器連噴約 3.1 → 4.7 秒）
  },
};

// 雜魚重整（新數值）：照射程分
//   近距突擊：突擊兵 = 霰彈槍 + 光束劍（電擊兵併進來）
//   中距火力：巡邏兵 = 機槍 + 火箭莢艙（火箭兵併進來）；機砲兵 = 機砲 + 直射飛彈（小飛彈兵併進來）
//   遠距：射手 = 狙擊槍
//   特殊兵種維持單一（或原本的）武器：迫擊砲車、噴火兵、燒夷兵、砲塔、盾兵、旋停機、自爆機、衝鋒機、戰車、無人機；蟲不動
//   武器一律換成制式（全威力）版：低階版（_l）只剩迫擊砲 mortar_l（它沒有制式版）
const GRUNT_ROSTER = {
  scout: { armR: 'mg', backL: 'rocket' },
  trooper: { armR: 'autocannon', backL: 'missile' },
  brawler: { armL: 'saber', armR: 'shotgun' },
  marksman: { armR: 'sniper' },
  mortar: { backR: 'mortar_l' },
  pyro: { armR: 'flamer' },
  igniter: { armR: 'mg', backL: 'napalm' },
  turret: { armR: 'autocannon' },
  shielder: { armL: 'shield', armR: 'autocannon' },
  gunship: { armR: 'mg', backL: 'missile' },
};
// 併掉的機種 → 改用哪一種（小隊名單、空投權重跟著換）
const GRUNT_MERGE = { stick: 'brawler', bazooka: 'scout', launcher: 'trooper' };

let saved = null;   // [[物件, 欄位, 原值]]
const set = (o, k, v) => { saved.push([o, k, o[k], k in o]); o[k] = v; };

export function applyHeavy() {
  if (saved) return;
  saved = [];
  // 子彈
  for (const d of Object.values(WEAPONS)) if (d.kind === 'bullet') { set(d, 'speed', d.speed * HEAVY.bulletSpeedK); set(d, 'life', d.life / HEAVY.bulletSpeedK); }
  set(SHOT_TUNE, 'enemy', HEAVY.enemyShotK);
  set(SHOT_TUNE, 'sniper', HEAVY.enemyShotK);
  set(SHOT_TUNE, 'carry', true);   // 射速不被幀率卡住
  set(SHOT_TUNE, 'speedK', HEAVY.bulletSpeedK);
  // 武器
  set(WEAPONS.mg, 'interval', HEAVY.mg.interval);
  set(WEAPONS.mg, 'ammo', HEAVY.mg.ammo);
  set(WEAPONS.mg, 'dmg', HEAVY.mg.dmg);
  // 連射武器的後座加大：扛著連射有持續的推力感（REALISM_REPORT M2）
  for (const id of ['mg', 'autocannon', 'mg_l', 'autocannon_l']) set(WEAPONS[id], 'recoil', WEAPONS[id].recoil * 2);
  for (const [id, o] of Object.entries(HEAVY.low)) for (const [k, v] of Object.entries(o)) if (WEAPONS[id]) set(WEAPONS[id], k, v);
  for (const h of Object.values(HEADS)) if (h.lockRange) set(h, 'lockRange', h.lockRange * HEAVY.lockRangeK);
  // 迫擊砲：迫擊砲車換成真的迫擊砲（拋射、落點預告、越過建築），砲擊陣地也會出現在街區
  set(GRUNTS_LOW.mortar, 'backR', 'mortar_l');
  set(SQUADS.mortar, 'themes', { ...SQUADS.mortar.themes, city: 3 });
  // 戰車、偵察無人機（parts.js HEAVY_GRUNTS）：放進雜魚池；砲擊陣地 = 迫擊砲車 + 無人機（觀測者）；新的裝甲小隊 = 戰車 + 機砲兵
  for (const [k, G] of Object.entries(HEAVY_GRUNTS)) { set(GRUNTS_LOW, k, G); set(GRUNTS, k, G); set(GRUNT_WEIGHT, k, k === 'tank' ? 1 : 0.6); }
  set(SQUADS.mortar, 'units', ['mortar', 'spotter', 'mortar']);
  set(SQUADS, 'armor', { name: '裝甲小隊', faction: 'base', units: ['tank', 'trooper', 'tank'], themes: { city: 2, open: 2, plaza: 1 }, minDepth: 1 });
  // 雜魚重整（2026-11-26）：照射程把選項整合在較少的機種上，武器全部換成制式（全威力）版
  for (const [k, lo] of Object.entries(GRUNT_ROSTER)) if (GRUNTS_LOW[k]) for (const s of ['armL', 'armR', 'backL', 'backR']) set(GRUNTS_LOW[k], s, lo[s] ?? null);
  for (const [k, to] of Object.entries(GRUNT_MERGE)) { set(GRUNT_WEIGHT, to, (GRUNT_WEIGHT[to] ?? 0) + (GRUNT_WEIGHT[k] ?? 0)); set(GRUNT_WEIGHT, k, 0); }
  for (const S of Object.values(SQUADS)) if (S.units.some(u => GRUNT_MERGE[u])) set(S, 'units', S.units.map(u => GRUNT_MERGE[u] ?? u));
  // 飛彈小隊（2026-11-25）：機砲兵 ×2 + 射手 單獨對王牌只打得出 76 → 射手換成巡邏兵（火箭莢艙壓制），模擬 222
  set(SQUADS.missile, 'units', ['trooper', 'trooper', 'scout']);
  // 遠征的隊伍池（2026-11-26）：蟲族封存（之後重設計）、縱火隊封存（衝進來只是送分）；
  //   單獨對王牌打不出傷害的（砲擊陣地、狙擊組、突擊隊、旋停機隊）改成支援隊：只跟同區的一隊主力一起出現（main.js startStage）
  for (const k of ['hive', 'stampede', 'swarm', 'arson']) set(SQUADS[k], 'sealed', true);
  for (const k of ['mortar', 'snipers', 'rush', 'gunships']) set(SQUADS[k], 'support', true);
  set(SQUADS.snipers, 'hold', 4);   // 狙擊組：守著自己的位置（掩護主力），不跟著衝
  // 火控（FCS，2026-11-26）：新數值下飛彈一直被斷鎖（轉角多、每射一輪就清掉鎖定）→ 一場射不到上限的六成
  //   玩家的火控改成：頭部隨時在追蹤（不用先架起飛彈）、鎖上的目標躲起來保留 1.5 秒（鎖定框閃爍）、射一輪只扣 40% 鎖定進度、
  //   直射飛彈末段轉向 ×2.5、標準頭扇形 40° → 60°；直射飛彈玩家一次 3 發（彈藥 48 → 72，一樣 24 輪）
  //   2026-11-26 也給王牌級（觀戰王牌、遠征頭目：BAL.fcsAI 'ace'），雜魚照舊；基準測試（一直瞄最近的敵人、有鎖就射）每分鐘傷害 1191 → 約 1880，火箭莢艙 2213
  set(BAL, 'fcsAI', 'ace');
  set(BAL, 'fcsPassive', true);
  set(BAL, 'lockHold', 0.5);   // 2026-11-28：1.5 → 0.5 秒（目標躲起來很快就斷鎖）
  set(BAL, 'relock', 'heat');
  set(BAL, 'missileTurnK', 2.5);
  set(HEADS.std, 'lockArc', 60);
  set(WEAPONS.missile, 'playerSalvo', 3);
  set(WEAPONS.missile, 'ammo', 72);
  // AI
  set(AI_TUNE, 'gruntErrK', HEAVY.grunt.errK);
  set(AI_TUNE, 'gruntRestK', HEAVY.grunt.restK);
  set(AI_TUNE, 'gruntSpeedK', HEAVY.grunt.speedK);
  set(AI_TUNE, 'gruntChassis', true);
  set(AI_TUNE, 'wantK', HEAVY.wantK);
  set(AI_TUNE, 'indirectWant', HEAVY.indirectWant);
  set(AI_TUNE, 'leadReal', true);   // 預判照實際子彈速度
  set(AI_TUNE, 'ace', true);        // 王牌新戰術
  set(AI_TUNE, 'memory', true);     // 感知與最後已知位置（REALISM_REPORT A2）
  set(AI_TUNE, 'spotter', true);    // 迫擊砲要有觀測者（A1）
  set(AI_TUNE, 'aware', true);      // 王牌的戰場意識（威脅、包圍、出現點）
  set(AI_TUNE, 'gruntLanes', true); // 雜魚小隊分三路接近（ai.js laneGoal）
  set(AI_TUNE, 'discipline', true); // 王牌的紀律：武器照期望傷害選、推進要有理由、減員（集火殘血、換血虧了退掩體）
}
// 要在 applyHeavy() 之後呼叫；clearHeavy() 一起還原
// 2026-12-06 試玩：數量和武器威力改回去（thwaves.js SWARM_DENSE = false）→ 只留血量 ×0.35；傷害、波次規則（剩 1 台放下一波、同時最多 8 台）照原本
export function applySwarm() {
  if (!saved || swarmOn) return;
  swarmOn = true;
  if (SWARM_DENSE || !HEAVY.vehicles.on) set(AI_TUNE, 'gruntHpMul', HEAVY.swarm.hpMul);   // 有載具的時候人型雜魚用原本的血量
  if (HEAVY.vehicles.on) applyVehicles();
  if (SWARM_DENSE) {
    set(AI_TUNE, 'gruntDmgK', HEAVY.swarm.dmgK);
    set(WAVE, 'left', HEAVY.swarm.left);
    set(WAVE, 'cap', HEAVY.swarm.cap);
  }
  if (BAL.longRange) applyLong();
}
function applyVehicles() {
  const V = HEAVY.vehicles;
  for (const [id, from] of [['mg_v', 'mg'], ['autocannon_v', 'autocannon'], ['missile_v', 'missile']]) set(WEAPONS, id, { ...WEAPONS[from], id, low: true, interval: WEAPONS[from].interval * V.intervalK });
  for (const [k, G0] of Object.entries(VEHICLE_GRUNTS)) { const G = { ...G0, hp: Math.round(G0.hp * V.hpK), errK: V.errK }; set(GRUNTS_LOW, k, G); set(GRUNT_WEIGHT, k, GRUNT_WEIGHT[Object.keys(V.swap).find(h => V.swap[h] === k)] ?? 1); }
  for (const S of Object.values(SQUADS)) if (S.units.some(u => V.swap[u])) set(S, 'units', S.units.map(u => V.swap[u] ?? u));
  for (const [h, k] of Object.entries(V.swap)) set(GRUNT_WEIGHT, h, 0);
  // 敵人池（2026-12-07 任務提案第 10 節）：飛彈小隊換回飛彈車 + 步兵戰車 + 吉普；新增戰車小隊、攻城小隊（骷髏砲手當小兵出場）
  //   只加在混合 / 火力部隊的第 2、3 階；危險單位（飛彈車、戰車）同時醒著幾隊由 objectives.js 的危險預算管
  set(SQUADS.missile, 'units', ['atgm', 'ifv', 'jeep']);
  set(GRUNTS_LOW, 'skull', { ...ELITES.find(E => E.name === '骷髏砲手') });
  set(GRUNT_WEIGHT, 'skull', 0);
  set(SQUADS, 'tanks', { name: '戰車小隊', faction: 'base', units: ['tank', 'ifv', 'jeep'], themes: { city: 2, open: 2, plaza: 1 } });
  set(SQUADS, 'siege', { name: '攻城小隊', faction: 'base', units: ['skull', 'ifv', 'jeep'], themes: { city: 2, open: 2, plaza: 1 } });
  for (const [f, add] of [['mixed', 'tanks'], ['fire', 'siege']]) for (const t of [1, 2]) set(FORCES[f].pools, t, [...FORCES[f].pools[t], add]);
  // 2026-12-08 重型武裝直升機（parts.js AIR_GRUNTS）：只從「武裝直升機」小隊出場，混合 / 火力部隊的第 3 階
  set(GRUNTS_LOW, 'heli', AIR_GRUNTS.heli); set(GRUNT_WEIGHT, 'heli', 0);
  set(SQUADS, 'air', { name: '武裝直升機', faction: 'base', units: ['heli', 'jeep', 'ifv'], themes: { city: 2, open: 2, plaza: 1 } });
  for (const f of ['mixed', 'fire']) set(FORCES[f].pools, 2, [...FORCES[f].pools[2], 'air']);
  // 本來就不是人型的機械（迫擊砲車、偵察無人機、旋停機、自爆機）：跟載具一樣脆、準度差 → 看到人型才需要謹慎
  // 目標戰的據點（指揮所、發電機、砲塔、目標）和運輸車：照舊血量 ×0.35（OBJ tgtHp / carHp / coreHp 是照這個調的）
  set(OBJ, 'hpMul', HEAVY.swarm.hpMul);
  for (const k of V.machines) if (GRUNTS_LOW[k]) set(GRUNTS_LOW, k, { ...GRUNTS_LOW[k], hp: Math.round(GRUNTS_LOW[k].hp * V.hpK), errK: V.errK });
}
function applyLong() {
  const L = HEAVY.long, base = id => String(id).replace(/_l$/, '');
  for (const [id, d] of Object.entries(WEAPONS)) {
    if (d.kind === 'bullet' || d.kind === 'beam') {
      const k = L.reachK[id] ?? L.reachK[base(id)] ?? 2.3;
      set(d, 'speed', d.speed * L.shotK); set(d, 'life', d.life * k / L.shotK);
    } else if (d.kind === 'missile' || d.kind === 'rocket' || d.kind === 'split' || d.kind === 'vmissile') set(d, 'life', d.life * L.flyK);
    if (d.range != null && (L.rangeK[id] ?? L.rangeK[base(id)])) set(d, 'range', d.range * (L.rangeK[id] ?? L.rangeK[base(id)]));
  }
  set(SHOT_TUNE, 'speedK', SHOT_TUNE.speedK * L.shotK);   // AI 認狙擊槍用原本的速度
  for (const h of Object.values(HEADS)) if (h.lockRange) set(h, 'lockRange', h.lockRange * L.lockK / HEAVY.lockRangeK);
  set(AI_TUNE, 'wantK', L.wantK);
  for (const g of Object.values(GENERATORS)) set(g, 'cap', Math.round(g.cap * L.capK));
  set(BAL, 'missileG', L.missileG);
  set(BAL, 'missileTurnK', L.missileTurnK);
}
let swarmOn = false;
export function clearHeavy() {
  if (!saved) return;
  for (let i = saved.length - 1; i >= 0; i--) { const [o, k, v, had] = saved[i]; if (had) o[k] = v; else delete o[k]; }   // 原本沒有的欄位（新加的雜魚、小隊）整個拿掉
  saved = null; swarmOn = false;
}
export const heavyOn = () => !!saved;
// 雜魚包（觀戰、模擬 squad:）的成員：新數值下每隊最多 packSquadMax 台
export const packUnits = (SQ, k) => saved ? SQ[k].units.slice(0, HEAVY.packSquadMax) : SQ[k].units;
