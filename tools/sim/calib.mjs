// 難度額度的校正（2026-12-07）：讀 theseus.mjs --calib 寫出來的 JSON（可以好幾個檔），算
//   1. 每個兵種：生出來一台平均讓玩家失去多少耐久（%）→ src/budget.js THREAT
//   2. 每種目標：實際失去的耐久 ÷ 照一輪分波算的額度 → src/budget.js KIND_K（含循環增援、固定目標、信標那一批）
// 用法：node tools/sim/calib.mjs a.json b.json ...
import { readFileSync } from 'node:fs';
const rows = process.argv.slice(2).flatMap(f => JSON.parse(readFileSync(f, 'utf8')));
const sp = {}, by = {};
for (const r of rows) { for (const [k, n] of Object.entries(r.sp)) sp[k] = (sp[k] ?? 0) + n; for (const [k, v] of Object.entries(r.by)) by[k] = (by[k] ?? 0) + v; }
const W = {};
console.log(`${rows.length} 個目標`);
console.log('兵種　生出來　每台讓玩家失去（%）');
for (const k of Object.keys(sp).sort((a, b) => sp[b] - sp[a])) { W[k] = 100 * (by[k] ?? 0) / sp[k]; console.log(`${k.padEnd(14)} ${String(sp[k]).padStart(5)}  ${W[k].toFixed(2)}`); }
console.log(`不知道是誰（other）合計 ${(100 * (by.other ?? 0)).toFixed(1)}%，佔全部 ${(100 * (by.other ?? 0) / Object.values(by).reduce((a, b) => a + b, 0)).toFixed(1)}%`);
// 照一輪分波算的額度：不算王牌（另外加）
const pass = r => r.pass.reduce((a, k) => a + (W[k] ?? 0), 0);
console.log('目標　個數　實際失去（平均 %）　一輪分波額度（平均）　比例');
const K = {};
for (const obj of [...new Set(rows.map(r => r.obj))]) {
  const L = rows.filter(r => r.obj === obj && !r.dead), lost = L.reduce((a, r) => a + 100 * (r.loss - (r.by.ace ?? 0)), 0), P = L.reduce((a, r) => a + pass(r), 0);
  K[obj] = lost / P;
  console.log(`${obj.padEnd(9)} ${String(L.length).padStart(4)}  ${(lost / L.length).toFixed(1).padStart(6)}  ${(P / L.length).toFixed(1).padStart(6)}  ${K[obj].toFixed(2)}`);
}
const A = rows.filter(r => r.sp.ace);
console.log(`王牌：${A.reduce((a, r) => a + r.sp.ace, 0)} 台、每台讓玩家失去 ${W.ace?.toFixed(1)}%`);
console.log('THREAT = ' + JSON.stringify(Object.fromEntries(Object.entries(W).filter(([k]) => k !== 'other').map(([k, v]) => [k, +v.toFixed(2)]))));
console.log('KIND_K = ' + JSON.stringify(Object.fromEntries(Object.entries(K).map(([k, v]) => [k, +v.toFixed(2)]))));
// 每場作戰（照 op 分）：實際失去的總和（沒死的）
for (const op of [1, 2, 3, 4]) { const L = rows.filter(r => r.op === op); if (L.length) console.log(`第 ${op} 場：目標 ${L.length} 個，平均每個失去 ${(100 * L.reduce((a, r) => a + r.loss, 0) / L.length).toFixed(1)}%`); }
