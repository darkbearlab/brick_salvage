// 「弱小兵海」實驗（2026-12-05，只在模擬裡，遊戲沒改）：小兵血少、武器弱、數量多很多；拼裝連戰的王牌關變少
// 用法（stagelab.mjs / theseus.mjs）：--swarm 組名 [--aces keep|last|one]
//   組名（SWARM）：hp 小兵血量倍率、dmg 小兵傷害倍率、low 武器換回低階版（_l）、size 每波台數倍率、waves 波數倍率、cap 同時在場上限、left 場上剩幾台就放下一波、scrap 每台小兵的廢料倍率
//   --aces：keep 照舊（第 3、6、9 關王牌）；last 只剩第 9 關（第 3、6 關改成小兵戰）；one 再把第 9 關改成 1 台王牌 + 一群小兵
// 2026-12-05 已經把 denseSoft 導入遊戲（heavy.js applySwarm、theseus.js STAGES）：模擬一開始就是 denseSoft，再加 --swarm 會疊上去；這些數字是在導入前的數值上量的
// 要在 applyHeavy() 之後呼叫（heavy.js 會把小兵武器換成制式版）
import { AI_TUNE } from '../../../src/ai.js';
import { GRUNTS_LOW, WEAPONS } from '../../../src/parts.js';
import { WAVE } from '../../../src/thwaves.js';

export const SWARM = {
  base: {},
  lite: { hp: 0.5, dmg: 0.5, size: 2, cap: 14, scrap: 0.5 },
  low: { hp: 0.5, low: true, size: 2, cap: 14, scrap: 0.5 },
  mass: { hp: 0.35, dmg: 0.35, size: 2, waves: 1.5, cap: 18, scrap: 0.35 },
  massLow: { hp: 0.35, low: true, dmg: 0.7, size: 2, waves: 1.5, cap: 18, scrap: 0.35 },
  // dense：場上還剩 left 台就放下一波（照舊是剩 1 台）→ 真的同時一大群
  dense: { hp: 0.35, dmg: 0.35, size: 2, waves: 1.5, cap: 18, left: 6, scrap: 0.35 },
  denseSoft: { hp: 0.35, dmg: 0.2, size: 2, waves: 1.5, cap: 18, left: 4, scrap: 0.35 },   // 一大群但更軟：放下一波的門檻 4 台、傷害 ×0.2
  denseLow: { hp: 0.35, low: true, dmg: 0.7, size: 2, waves: 1.5, cap: 18, left: 6, scrap: 0.35 },
};
const ACE_TO_WAVES = { 3: { tier: 1, power: 0.05, scrap: 150, waves: 4, size: [2, 3] }, 6: { tier: 2, power: 0.12, scrap: 150, waves: 4, size: [2, 3] } };

export function applySwarm(name, aces = 'keep', { STAGES, RULES } = {}) {
  const o = SWARM[name];
  if (!o) throw new Error(`--swarm 要是：${Object.keys(SWARM).join('、')}`);
  AI_TUNE.gruntHpMul = o.hp ?? 1;
  AI_TUNE.gruntDmgK = o.dmg ?? 1;
  if (o.cap) WAVE.cap = o.cap;
  if (o.left) WAVE.left = o.left;
  if (o.low) for (const G of Object.values(GRUNTS_LOW)) for (const s of ['armL', 'armR', 'backL', 'backR']) if (G[s] && WEAPONS[G[s] + '_l']) G[s] = G[s] + '_l';
  if (RULES && o.scrap) RULES.grunt *= o.scrap;
  if (!STAGES) return o;
  STAGES.forEach((S, i) => {
    if (S.kind === 'ace' && (aces === 'last' || aces === 'one') && ACE_TO_WAVES[i + 1]) {
      for (const k of Object.keys(S)) delete S[k];
      Object.assign(S, { kind: 'waves', ...structuredClone(ACE_TO_WAVES[i + 1]) });
    }
    if (S.kind === 'ace' && aces === 'one') { S.aces = 1; S.grunts = 3; }
    if (S.kind === 'waves') {
      // 每波最多 9 台（陣型最多 3 批 × 3 台）；突擊部隊每波多 1 台 → 上限 8
      S.size = S.size.map(v => Math.min(8, Math.round(v * (o.size ?? 1))));
      S.waves = Math.round(S.waves * (o.waves ?? 1));
    } else S.grunts = Math.round(S.grunts * (o.size ?? 1));
  });
  return o;
}
