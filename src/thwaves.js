// ---------- 拼裝連戰：純小兵戰的分波（2026-12-02）：規則，沒有畫面 ----------
// 一場 = 好幾波；一波 = 照陣型（FORMS）從幾個方向各投入一小批；每一批從現有的小隊（parts.js SQUADS，跟觀戰的雜魚包一樣每隊最多 3 台）拿前幾台
//   強度 = 小隊的階級（pools）× 每波台數（theseus.js STAGES 的 size）× 難度；越後面的波越多台
// 場上剩 left 台（或拖超過 maxT 秒）就進下一波；同時在場最多 cap 台，超過就等
// 生成的小隊名單在 heavy.js 套用之後才對（兵種會換），所以 makeWaves 要在 applyHeavy 之後呼叫
// 遊戲（main.js）和模擬（tools/sim/theseus.mjs）都用這裡的 makeWaves / startWaves / stepWaves / groupSpots
import { packUnits } from './heavy.js';
import { slotBroken } from './mech.js';
import { SQUADS } from './parts.js';

// 弱小兵海（2026-12-05 denseSoft：數量約 3 倍、傷害 ×0.2、剩 4 台放下一波、同時最多 18 台）開不開；2026-12-06 試玩改回去 = false（theseus.js STAGES、heavy.js applySwarm 看這個；血量 ×0.35 不管開關都在）
export const SWARM_DENSE = false;
export const WAVE = { cap: 8, left: 1, maxT: 26, first: 1.2, gap: 1.6, near: 15, far: 25 };   // first / gap：第一波 / 之後每一波前的空檔（秒）；near ~ far：離玩家多遠空降
// 陣型：每一批 [方向（度，跟這一波的基準方向差多少）, 晚幾秒]
export const FORMS = {
  front: { name: '單一方向', groups: [[0, 0]] },
  pincer: { name: '兩面夾擊', groups: [[-90, 0], [90, 0]] },
  rear: { name: '前後包夾', groups: [[0, 0], [180, 3.5]] },
  flank: { name: '側翼包抄', groups: [[0, 0], [100, 2]] },
  triangle: { name: '三面包圍', groups: [[0, 0], [120, 0.8], [240, 1.6]] },
  sweep: { name: '輪番進場', groups: [[0, 0], [75, 2.5], [150, 5]] },
};
// 2026-12-02 用模擬比過每一種小隊（滿耐久、3 隊輪流來，AI 失去的耐久）：砲車隊、巡邏隊、火箭伏擊約 31%，旋停機、飛彈、精英、衝鋒隊約 25%，自爆、遊獵、狙擊約 18%，突擊隊和砲擊陣地 3%；
//   裝甲小隊（兩台戰車）49%、12 場只贏 3 場 → 太硬，不放
// 部隊類型：more = 每波多幾台（近戰的比較好應付，多來一點才公平）；pools[階級 - 1] = 這一階會出現的小隊、forms = 會用的陣型
export const FORCES = {
  mixed: { name: '混合部隊', desc: '遠近都有，陣型變化最多', pools: [['patrol', 'missile', 'hunters'], ['patrol', 'missile', 'gunline', 'hunters', 'breakers'], ['gunline', 'breakers', 'gunships', 'elite']], forms: ['front', 'pincer', 'flank', 'rear', 'triangle', 'sweep'] },
  rush: { name: '突擊部隊', more: 1, desc: '從好幾面貼上來，要一直移動', pools: [['hunters', 'kamikaze', 'rush'], ['hunters', 'kamikaze', 'rush', 'breakers'], ['hunters', 'kamikaze', 'breakers', 'elite']], forms: ['pincer', 'triangle', 'sweep', 'rear'] },
  fire: { name: '火力部隊', desc: '遠距離交叉射擊，要靠掩體和走位切斷火線', pools: [['missile', 'snipers'], ['missile', 'snipers', 'gunline'], ['snipers', 'gunline', 'gunships', 'mortar']], forms: ['front', 'flank', 'pincer', 'sweep'] },
};

// 小兵的強度：k = 0 新手、1 普通（ai.js DIFFS），中間照比例 → 每一場慢慢變強，不會忽然跳一階。k 到 0.5 才會閃避
export function waveDiff(D, k) {
  const out = { ...D.easy, name: '小兵', dodge: k >= 0.5 };
  for (const q of ['dmg', 'hp', 'rest', 'err', 'lock']) out[q] = D.easy[q] + (D.normal[q] - D.easy[q]) * k;
  return out;
}

// spec = { tier 1～3, waves 幾波, size: [最少, 最多] 每波台數 }；回傳 [{ form, base 基準方向（弧度）, groups: [{ squad, units: [兵種 key], a 方向（弧度）, t 晚幾秒 }] }]
export function makeWaves(spec, force, rand = Math.random) {
  const F = FORCES[force], pool = F.pools[spec.tier - 1], pick = L => L[Math.floor(rand() * L.length)], out = [];
  const [lo, hi] = spec.size.map(v => v + (F.more ?? 0));
  let base = rand() * Math.PI * 2, last = null;
  for (let w = 0; w < spec.waves; w++) {
    const k = spec.waves > 1 ? w / (spec.waves - 1) : 1;
    const size = Math.max(lo, Math.min(hi, Math.round(lo + (hi - lo) * k + rand() - 0.5)));
    const ok = F.forms.filter(f => FORMS[f].groups.length <= size && FORMS[f].groups.length * 3 >= size), fresh = ok.filter(f => f !== last);
    const form = last = pick(fresh.length ? fresh : ok), G = FORMS[form].groups;
    // 台數分給每一批（每批 1～3 台）
    const n = G.map(() => 1);
    for (let left = size - n.length; left > 0; left--) { const c = n.map((v, i) => i).filter(i => n[i] < 3); n[pick(c)]++; }
    out.push({ form, base, groups: G.map(([deg, t], i) => {
      const squad = pick(pool), U = packUnits(SQUADS, squad);
      return { squad, units: Array.from({ length: n[i] }, (_, j) => U[j % U.length]), a: base + deg * Math.PI / 180, t };
    }) });
    base += Math.PI * (0.35 + rand() * 1.3);   // 下一波換方向：至少差 63 度
  }
  return out;
}
export const waveUnits = waves => waves.reduce((a, w) => a + w.groups.reduce((b, g) => b + g.units.length, 0), 0);

// 進行中的狀態：i 已經投入幾波、queue 這一波還沒投入的批、t 這一波全部投入之後過了幾秒
export const startWaves = waves => ({ waves, i: 0, queue: [], wait: WAVE.first, t: 0, done: false });
// 每幀：alive = 場上還活著的敵人、spawn(批, 這一波其他批的位置) → 投入幾台。開始新的一波 → 回傳第幾波（1 起算）；全部投入完 → W.done（還要打完才算贏）
export function stepWaves(W, dt, alive, spawn) {
  if (W.done) return 0;
  for (const q of W.queue) q.t -= dt;
  for (let i = 0; i < W.queue.length;) {
    const q = W.queue[i];
    // 同時在場的上限；場上沒有敵人時一定放得出來
    if (q.t > 0 || alive > 0 && alive + q.units.length > WAVE.cap) { i++; continue; }
    alive += spawn(q, W.spots);
    W.queue.splice(i, 1);
  }
  if (W.queue.length) return 0;
  if (W.i >= W.waves.length) { W.done = true; return 0; }
  W.t += dt;
  if (W.i > 0 && alive > WAVE.left && W.t < WAVE.maxT) return 0;
  if ((W.wait -= dt) > 0) return 0;
  W.queue = W.waves[W.i].groups.map(g => ({ ...g }));
  W.spots = []; W.i++; W.t = 0; W.wait = WAVE.gap;
  return W.i;
}

// 敵人（小兵、王牌都算）沒壞的武器全部打光 → 每把補回 RESUPPLY 成。還有一把能打（或有不吃彈藥的）就不補
//   沒有這個的話：玩家的武器都壞了 / 打光、敵人也打光，兩邊都沒有武器，這一場永遠打不完（模擬 120 輪遇到 2 次）
export const RESUPPLY = 0.3;
export function resupply(e) {
  let empty = [];
  for (const [slot, g] of Object.entries(e.guns ?? {})) {
    if (g.def.kind === 'module' || g.def.kind === 'shield' || slotBroken(e, slot)) continue;
    if (g.ammo > 0) return false;   // Infinity = 不吃彈藥
    empty.push(g);
  }
  for (const g of empty) g.ammo = Math.ceil(g.max * RESUPPLY);
  return empty.length > 0;
}

// 一批要空降在哪：從玩家往方向 a，離玩家 near ~ far 格的空地。那邊是牆外、坑洞、建築就往兩邊偏（最多 100 度），再不行就近一點
//   open(x, z) = 那一點周圍站得下、used = 這一波其他批的中心（盡量離 8 格以上；這次的中心會加進去）。回傳 units 台數那麼多的位置
export function groupSpots(p, g, open, used = [], rand = Math.random) {
  const at = (a, r) => ({ x: p.x + Math.sin(a) * r, z: p.z + Math.cos(a) * r }), n = g.units.length;
  const place = c => {
    const pts = [c];
    for (let i = 0; i < 60 && pts.length < n; i++) {
      const b = rand() * Math.PI * 2, r = 2.4 + rand() * 3.2, q = { x: c.x + Math.sin(b) * r, z: c.z + Math.cos(b) * r };
      if (open(q.x, q.z) && Math.hypot(q.x - p.x, q.z - p.z) > WAVE.near - 4 && pts.every(o => Math.hypot(o.x - q.x, o.z - q.z) > 2.2)) pts.push(q);
    }
    return pts.length === n ? pts : null;
  };
  const jitter = (rand() - 0.5) * 0.3;
  for (const apart of [8, 0]) for (let off = 0; off <= 100; off += 10) for (const s of off ? [1, -1] : [1]) for (let r = WAVE.far; r >= WAVE.near; r -= 2.5) {
    const c = at(g.a + jitter + s * off * Math.PI / 180, r);
    if (!open(c.x, c.z) || used.some(u => Math.hypot(u.x - c.x, u.z - c.z) < apart)) continue;
    const pts = place(c);
    if (pts) { used.push(c); return pts; }
  }
  // 真的找不到（被逼在角落）：任何方向
  for (let i = 0; i < 400; i++) {
    const c = at(rand() * Math.PI * 2, WAVE.near + rand() * 20), pts = open(c.x, c.z) && place(c);
    if (pts) { used.push(c); return pts; }
  }
  return [];
}
