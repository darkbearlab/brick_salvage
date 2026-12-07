// ---------- 難度額度的校正（2026-12-07）：量每個兵種和每種目標實際讓玩家失去多少耐久，寫回 src/budget.js ----------
// 什麼時候跑：加了新兵種 / 菁英怪、改了敵人或玩家的數值、改了目標規則之後（theseus.mjs --test 會提醒沒有權重的兵種）
// 用法：
//   node tools/sim/calib.mjs --run [--seeds 1,2,3] [--runs 16] [--headless] [--write] [--min 30] [--dir 資料夾]
//     --run：平行跑 theseus.mjs --calib（每個種子一個行程，16 輪約 20 分鐘），資料存在 --dir（預設系統暫存資料夾 brick-calib）
//   node tools/sim/calib.mjs a.json b.json ... [--write]：只分析已經跑好的資料
//   --write：把新的 THREAT / KIND_K 寫進 src/budget.js 的 @calib-begin ～ @calib-end 之間；樣本少於 --min 台的兵種保留舊值（列在 CALIB.guessed）
//   最後印出每場作戰的額度分布（tools/sim/budgetdist.mjs）：目標額度 BUDGET.target 要不要跟著調，看這個
// 算法：
//   THREAT[兵種] = 這個兵種最後打中玩家造成的耐久損失合計 ÷ 生出來的台數（%）
//   KIND_K[目標] = 這種目標（沒陣亡的）實際失去的耐久（不算王牌）÷ 照一輪分波算的 THREAT 加總
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2), flag = k => argv.includes('--' + k), val = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const MIN = +val('min', 30);
let files = argv.filter((a, i) => !a.startsWith('--') && !(i && argv[i - 1].startsWith('--') && ['seeds', 'runs', 'min', 'dir'].includes(argv[i - 1].slice(2))));

if (flag('run')) {
  const seeds = val('seeds', '1,2,3').split(','), runs = val('runs', '16'), dir = val('dir', join(tmpdir(), 'brick-calib'));
  mkdirSync(dir, { recursive: true });
  console.log(`校正：${seeds.length} 個種子 × ${runs} 輪，平行跑（資料 → ${dir}）`);
  const t0 = Date.now();
  files = await Promise.all(seeds.map(sd => new Promise((ok, bad) => {
    const out = join(dir, `calib-${sd}.json`);
    const p = spawn(process.execPath, ['--import', './tools/sim/register.mjs', 'tools/sim/theseus.mjs', '--runs', runs, '--seed', sd, '--brief', '--calib', out, ...(flag('headless') ? ['--headless'] : [])], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
    let log = ''; p.stdout.on('data', d => log += d);
    p.on('exit', code => code ? bad(new Error(`種子 ${sd} 失敗（${code}）`)) : (console.log(`種子 ${sd}：${log.trim().split('\n').at(-1)}`), ok(out)));
  })));
  console.log(`跑完，${Math.round((Date.now() - t0) / 60000)} 分鐘`);
}
if (!files.length) { console.log('沒有資料：給 JSON 檔，或用 --run'); process.exit(1); }

const rows = files.flatMap(f => JSON.parse(readFileSync(f, 'utf8')));
const { THREAT: OLD_T, KIND_K: OLD_K, CALIB: OLD_C } = await import('../../src/budget.js');
const sp = {}, by = {};
for (const r of rows) { for (const [k, n] of Object.entries(r.sp)) sp[k] = (sp[k] ?? 0) + n; for (const [k, v] of Object.entries(r.by)) by[k] = (by[k] ?? 0) + v; }
const W = { ...OLD_T }, guessed = new Set(OLD_C?.guessed ?? []);
console.log(`\n${rows.length} 個目標`);
console.log('兵種           生出來  舊權重  新權重');
for (const k of Object.keys(sp).sort((a, b) => sp[b] - sp[a])) {
  const w = 100 * (by[k] ?? 0) / sp[k], enough = sp[k] >= MIN;
  if (enough) { W[k] = +w.toFixed(2); guessed.delete(k); } else if (!(k in OLD_T)) { W[k] = +w.toFixed(2); guessed.add(k); }
  console.log(`${k.padEnd(14)} ${String(sp[k]).padStart(6)}  ${OLD_T[k] != null ? OLD_T[k].toFixed(2).padStart(6) : '     -'}  ${w.toFixed(2).padStart(6)}${enough ? '' : `　樣本不到 ${MIN}，${k in OLD_T ? '保留舊值' : '先用這個（猜的）'}`}`);
}
const unseen = Object.keys(OLD_T).filter(k => !(k in sp));
if (unseen.length) console.log(`這次沒出現（保留舊值）：${unseen.join('、')}`);
const other = by.other ?? 0, all = Object.values(by).reduce((a, b) => a + b, 0);
if (other / all > 0.05) console.log(`注意：${(100 * other / all).toFixed(0)}% 的損傷不知道是誰打的（other）`);

const pass = r => r.pass.reduce((a, k) => a + (W[k] ?? 0.6), 0);
const K = { ...OLD_K };
console.log('\n目標       個數  實際失去（平均 %）  一輪分波額度  舊係數  新係數');
for (const obj of [...new Set(rows.map(r => r.obj))]) {
  const L = rows.filter(r => r.obj === obj && !r.dead);
  if (!L.length) continue;
  const lost = L.reduce((a, r) => a + 100 * (r.loss - (r.by.ace ?? 0)), 0), P = L.reduce((a, r) => a + pass(r), 0);
  if (L.length >= 10) K[obj] = +(lost / P).toFixed(2);
  console.log(`${obj.padEnd(9)} ${String(L.length).padStart(5)}  ${(lost / L.length).toFixed(1).padStart(8)}  ${(P / L.length).toFixed(1).padStart(10)}  ${(OLD_K[obj] ?? 0).toFixed(2).padStart(6)}  ${(lost / P).toFixed(2).padStart(6)}${L.length < 10 ? '　不到 10 個，保留舊值' : ''}`);
}
// 準度：每個目標的預測（新權重）和實際
const xs = [], ys = [];
for (const r of rows) if (!r.dead) { xs.push((K[r.obj] ?? 3) * pass(r) + (r.sp.ace ?? 0) * W.ace); ys.push(100 * r.loss); }
const m = a => a.reduce((x, y) => x + y, 0) / a.length, mx = m(xs), my = m(ys);
const rr = m(xs.map((x, i) => (x - mx) * (ys[i] - my))) / Math.sqrt(m(xs.map(x => (x - mx) ** 2)) * m(ys.map(y => (y - my) ** 2)));
console.log(`\n準度：每個目標預測 ${mx.toFixed(1)}%、實際 ${my.toFixed(1)}%，相關係數 ${rr.toFixed(2)}`);

if (flag('write')) {
  const path = join(ROOT, 'src', 'budget.js'), src = readFileSync(path, 'utf8');
  const a = src.indexOf('// @calib-begin'), b = src.indexOf('// @calib-end');
  if (a < 0 || b < 0) { console.log('src/budget.js 找不到 @calib-begin / @calib-end，沒寫'); process.exit(1); }
  const keys = Object.keys(W).filter(k => k !== 'other').sort((x, y) => x === 'ace' ? 1 : y === 'ace' ? -1 : 0);
  const lines = []; let line = '  ';
  for (const k of keys) { const s = `${/^[a-z]+$/i.test(k) ? k : `'${k}'`}: ${W[k]}, `; if (line.length + s.length > 120) { lines.push(line.trimEnd()); line = '  '; } line += s; }
  lines.push(line.trimEnd());
  const today = new Date().toISOString().slice(0, 10);
  const block = `// @calib-begin\nexport const THREAT = {\n${lines.join('\n')}\n};\nexport const KIND_K = ${JSON.stringify(K).replace(/"/g, '').replace(/:/g, ': ').replace(/,/g, ', ').replace('{', '{ ').replace(/}$/, ' }')};\nexport const CALIB = { date: '${today}', objectives: ${rows.length}, guessed: ${JSON.stringify([...guessed]).replace(/"/g, "'").replace(/,/g, ', ')} };\n`;
  writeFileSync(path, src.slice(0, a) + block + src.slice(b));
  console.log(`\n寫進 src/budget.js（${today}，${rows.length} 個目標；猜的：${[...guessed].join('、') || '沒有'}）`);
}
// 每場作戰的額度分布（用寫回去之後的權重）
console.log('');
spawnSync(process.execPath, ['--import', './tools/sim/register.mjs', 'tools/sim/budgetdist.mjs'], { cwd: ROOT, stdio: 'inherit' });
