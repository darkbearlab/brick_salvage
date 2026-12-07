// 難度額度的分布（2026-12-07）：每場作戰產生 N 組選項（choices，已經照 BUDGET.target 挑過），印出額度的 10% / 中位 / 90%，
// 以及「沒挑之前」產生器自己的分布（target 關掉）→ 看目標額度設得合不合理、分波要不要改
// 用法：node --import ./tools/sim/register.mjs tools/sim/budgetdist.mjs [--n 200]
await import('../../src/core.js'); await import('../../src/arena.js'); await import('../../src/mech.js');   // 載入順序跟 theseus.mjs 一樣
const T = await import('../../src/theseus.js');
const { BUDGET, aidOf } = await import('../../src/budget.js');
const N = +(process.argv[process.argv.indexOf('--n') + 1] || 200) || 200;
const q = (v, p) => v[Math.floor(p * (v.length - 1))].toFixed(0);
const dist = () => [1, 2, 3, 4].map(op => {
  const v = [];
  for (let i = 0; i < N / 2; i++) { const R = T.newRun(); R.stage = op; for (const c of T.choices(R)) v.push(c.budget.total); }
  return v.sort((a, b) => a - b);
});
const picked = dist(), tries = BUDGET.tries;
BUDGET.tries = 1; const raw = dist(); BUDGET.tries = tries;
console.log('場　目標　挑過（10% / 中位 / 90%）　產生器原本（10% / 中位 / 90%）　中位數拿到的支援');
picked.forEach((v, i) => {
  const a = aidOf(+q(v, 0.5), T.STAGES[i].phases);
  console.log(`${i + 1}　${String(BUDGET.target[i]).padStart(4)}　${q(v, 0.1)} / ${q(v, 0.5)} / ${q(v, 0.9)}　　${q(raw[i], 0.1)} / ${q(raw[i], 0.5)} / ${q(raw[i], 0.9)}　　補給 ${a.supplies}・信標 ${a.beacons.map(h => Math.round(h * 100) + '%').join(' + ')}`);
});
process.exit(0);
