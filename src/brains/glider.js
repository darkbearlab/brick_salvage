// ---------- glider：新規格（按住滑行）的王牌大腦 ----------
// 觀戰「王牌 vs 雜魚包」用：一台王牌（5 種觀戰配裝都能用）打三個雜魚小隊
// 想法：決策（挑目標、選武器、開火節奏、瞄準）照內建王牌，差別在怎麼移動、怎麼用滑行
//   1 閃避（最重要）：火箭 / 飛彈 / 重彈飛過來 → 照自己現在的速度先算會不會被打中，會才推；
//     方向、推幾秒用「推完放開還會滑多遠」挑（滑行放開後滑很遠，內建 AI 要 ~10 格空地才敢推，街區裡常常推不出去；這裡改成照兩邊有多空挑短的推，推完往反方向踩剎車）
//   2 站位：每 1.8 秒左右在自己周圍找一個「看得到目標、其他敵人打不到、離近戰型遠」的點，離 19 格左右（比內建遠：火箭飛得久比較好閃）；遠就滑過去
//     帶火箭的敵人（巡邏兵）看得到自己時不滑去站位（滑行中方向鎖住，火箭來了閃不了），用走的
//   3 被近戰型 / 自爆機貼近、被包夾 → 往外走，太近就往旁邊推
// 公平（跟內建 ai.js 的強敵 DIFFS.hard 一樣）：開火節奏（打 0.8 秒休 1～2.2 秒）、單發武器 / 飛彈的出手機率、瞄準晃動（±0.02 弧度）、
//   預判（照架著的實彈彈速，火箭也一樣）、閃避的反應（看到該閃的東西後每秒 6 成機率反應過來）都照抄；
//   不同的是「什麼東西算要閃」：內建只看彈道前方 6 格內的，這裡看 0.6 秒內會到、而且照現在的速度會打中的
// 介面見 tools/sim/BRAINS.md
import { kindOf, clearLine, ok, activeOf } from './lib-alpha.js';

export const CFG = {
  want: 19,            // 理想交戰距離（內建 12.8 = 8 × 1.6；站遠一點火箭飛久、比較好閃：12.8 → 16 → 19 勝率一路升，22 開始掉）
  spotRe: 1.8,         // 多久重挑一次站位（秒）
  glideFar: 5,         // 站位離這麼遠以上才滑過去
  glideE: 40,          // 滑過去至少要剩多少能量（閃避另算）
  dodgeE: 22,          // 閃避至少要多少能量
  dodgeTs: [0.1, 0.15, 0.2, 0.3],   // 閃避推幾秒（照旁邊有多空挑最久的）
  dodgeRoom: 0.8,      // 閃避：放開後滑完還要留多少空間
  brake: true,         // 閃避推完往反方向踩（滑得比較短，也比較快能再閃）
  dodgeMode: 'plan',   // 閃避：plan 照上面的算法推；對照組：walk 只用走的、off 不閃、builtin 內建的判斷和推法、builtinDet 內建的判斷 + 這裡的推法
  react: 6,            // 閃避的反應（每秒機率，內建 dt × 6）
  mslT: 0.3,           // 追蹤飛彈剩幾秒才閃
  tgtRk: 0,            // 挑目標：帶火箭的敵人加幾分（等於近幾格）
  cover: false,        // 換血虧了退掩體（內建的減員紀律）
  noGlideRk: true,     // 帶火箭的敵人看得到自己時不滑去站位（滑行中方向鎖住，不能閃）
  evade: 0,            // 被帶火箭的敵人看著時：移動裡橫移佔幾成（到了站位就全部橫移）
  evFlip: 0.3,         // 橫移每 2～4.5 秒換邊的機率
  sway: 0.7,          // 到了站位：左右晃多快（0～1）
  rocketK: 1,          // 站位：帶火箭的敵人威脅 ×幾
  margin: 0.7,         // 閃避：要離彈道（含爆風）多遠才算安全
  tCost: 0.5,          // 閃避：推越久扣越多（省能量、早點能再閃）
  look: 0.6,           // 幾秒內會到的東西算威脅
  threatK: 7,          // 站位：每台其他敵人看得到那點扣幾分
};
// 調參用：環境變數 GLIDER_CFG（JSON）蓋掉上面的值（模擬時比較用；遊戲裡沒有這個變數）
try { const j = globalThis.process?.env?.GLIDER_CFG; if (j) Object.assign(CFG, JSON.parse(j)); } catch { /* 忽略 */ }
const SPREAD = { mg: 0.06, autocannon: 0.035, shotgun: 0.22, rocket: 0.05, cannon: 0.02 };
const GUIDED = new Set(['missile', 'split', 'vmissile']);
const MELEEK = new Set(['blade', 'brawler', 'charger', 'bomber', 'bug']);

// 火箭飛到 d 格要幾秒（初速 24、加速 30、最快 38）
function rocketT(d) {
  const tA = (38 - 24) / 30, dA = 24 * tA + 15 * tA * tA;
  return d <= dA ? (-24 + Math.sqrt(576 + 60 * d)) / 30 : tA + (d - dA) / 38;
}
// 這一發打不打得中（內建 hitEst 的寫法）
function hitEst(w, me, t, dist) {
  if (GUIDED.has(w.kind)) return 0.8;
  const spd = w.kind === 'rocket' ? 31 : (w.speed ?? 30);
  const ux = (t.x - me.x) / dist, uz = (t.z - me.z) / dist, lat = Math.abs(t.vx * uz - t.vz * ux);
  const miss = (SPREAD[w.id] ?? 0.04) * dist + lat * dist / spd * 0.35 + 0.05;
  return Math.min(1, (t.r + 0.3 + (w.splash ?? 0) * 0.6) / miss);
}
// 這把現在打出去每秒多少（內建 weaponScore）
function wScore(o, s, t, vis) {
  const w = o.me.weapons[s];
  if (!ok(o.me.weapons, s) || w.kind === 'module') return 0;
  const dist = Math.hypot(t.x - o.me.x, t.z - o.me.z);
  const reach = GUIDED.has(w.kind) ? Math.min(o.lock.range, w.range ?? 99) : w.range;
  if (dist > reach || !vis) return 0;
  const dmg = w.dmg * (w.pellets || 1) * (w.salvo || 1) * (w.id === 'split' ? 6 : 1);
  const ammoK = w.max === Infinity ? 1 : 0.55 + 0.45 * Math.min(1, w.ammo / w.max);
  return dmg / (w.interval || 1) * hitEst(w, o.me, t, dist) * ammoK;
}
const info = e => {
  if (e._i) return e._i;
  const k = kindOf(e);
  let reach = 0;
  for (const s in e.weapons) { const w = e.weapons[s]; if (w && !w.broken && w.kind !== 'shield') reach = Math.max(reach, Math.min(30, w.range ?? 0)); }
  const rk = Object.values(e.weapons).some(w => w && !w.broken && w.kind === 'rocket' && w.ammo > 0);
  return e._i = { k, melee: MELEEK.has(k), reach: MELEEK.has(k) ? 3 : reach || 10, w: rk ? CFG.rocketK : 1, rk };
};
// 某一點有多危險（內建 threatAt）：射程內、看得到那點的敵人；近戰型 7 格內再加
function threatAt(o, api, x, z, except) {
  let t = 0;
  for (const e of o.enemies) {
    if (e.id === except) continue;
    const I = info(e), d = Math.hypot(x - e.x, z - e.z);
    if (I.melee && d < 7) t += (7 - d) / 3;
    if (d < I.reach + 1 && clearLine(api, e.x, e.z, x, z, 1)) t += I.w;
  }
  return t;
}

export default {
  name: 'glider',
  init(mem) {
    Object.assign(mem, { seed: Math.random() * 100, strafe: Math.random() < 0.5 ? 1 : -1, flip: 2, burst: 0, rest: 1 + Math.random(), commit: { L: 0, R: 0 }, tgtT: 0, tgt: null,
      spot: null, spotT: 0, evSide: 1, pain: 0, hpPrev: null, hot: -9 });
  },
  think(o, mem, api) {
    const me = o.me, W = me.weapons, dt = o.dt, now = o.t, C = CFG;
    if (!o.enemies.length) return { move: { x: 0, z: 0 } };
    // ---- 挨打紀錄 ----
    let hp = 0, max = 0;
    for (const k in me.hp) { hp += Math.max(0, me.hp[k].hp); max += me.hp[k].max; }
    const lost = Math.max(0, (mem.hpPrev ?? hp) - hp);
    mem.pain = mem.pain * Math.exp(-dt / 2.5) + lost; mem.hpPrev = hp;
    if (lost > 0.5) mem.hot = now;
    const painK = mem.pain / (max || 1);
    // ---- 看得到誰 ----
    for (const e of o.enemies) e.vis = clearLine(api, me.x, me.z, e.x, e.z, 0.9);
    // ---- 挑目標（內建 aceTarget：每 0.35 秒）----
    let T = o.enemies.find(e => e.id === mem.tgt);
    if ((mem.tgtT -= dt) <= 0 || !T) {
      mem.tgtT = 0.35;
      let best = null, bs = Infinity;
      for (const e of o.enemies) {
        const hk = e.hp.torso ? e.hp.torso.hp / Math.max(1, e.hp.torso.max) : 1, cur = e.id === mem.tgt;
        let s = e.dist - (e.vis ? 8 : 0) - (1 - hk) * 14 - (cur ? 6 + (hk < 0.45 ? 8 : 0) : 0);
        if (e.dist < 9 && info(e).melee) s -= 6;
        if (info(e).w > 1 || info(e).rk) s -= C.tgtRk;   // 帶火箭的（巡邏兵）先打
        if (s < bs) { bs = s; best = e; }
      }
      T = best; mem.tgt = T.id;
    }
    const tdx = T.x - me.x, tdz = T.z - me.z, dist = Math.hypot(tdx, tdz) || 1e-6, nx = tdx / dist, nz = tdz / dist;
    const vis = T.vis;

    // ---- 武器：每一邊架背部還是手臂（內建紀律：照期望傷害，另一把要好 1.6 倍才換，換了用 4 秒）----
    const back = {};
    for (const side of ['L', 'R']) {
      const a = 'arm' + side, b = 'back' + side;
      if (!W[b] || W[b].kind === 'module') continue;
      if (!W[a] || W[a].kind === 'shield' || !ok(W, a)) { back[side] = ok(W, b); continue; }
      if (!ok(W, b)) { back[side] = false; continue; }
      if ((mem.commit[side] -= dt) > 0 || me.deploying[side]) { back[side] = me.ready[side]; continue; }
      const cs = activeOf(me, side), as = cs === a ? b : a;
      const sc = wScore(o, cs, T, vis), sa = wScore(o, as, T, vis);
      if (sc > 0 && GUIDED.has(W[cs].kind) && o.lock.progress > 0.15) { back[side] = me.ready[side]; continue; }
      if (sa > sc * 1.6 + 1) { back[side] = as === b; mem.commit[side] = 4; }
      else back[side] = me.ready[side];
    }

    // ---- 站位 ----
    // 被包夾 / 近戰型貼近：往外
    let kn = 0, kx = 0, kz = 0, mel = null;
    for (const e of o.enemies) {
      const I = info(e);
      if (e.dist < 7.5) { const w = I.melee ? 2 : 1; kn += w; kx += e.x * w; kz += e.z * w; }
      if (I.melee && e.vis && e.dist < 12) {
        const dx = me.x - e.x, dz = me.z - e.z, d = e.dist || 1, closing = (e.vx * dx + e.vz * dz) / d;
        if (!mel || e.dist < mel.d) mel = { e, d, closing, ux: dx / d, uz: dz / d };
      }
    }
    let mx = 0, mz = 0, mode = '', urgent = false;
    if ((mem.flip -= dt) <= 0) { mem.flip = 2 + Math.random() * 2.5; if (Math.random() < 0.5) mem.strafe *= -1; if (Math.random() < C.evFlip) mem.evSide *= -1; }
    mem.spotT -= dt;
    const hurt = lost > 0.5 && mem.spotT < C.spotRe - 0.6;
    // 減員紀律（內建 updateCover）：換血虧了 / 軀幹低還在挨打 → 退到看不到目標、威脅低的地方喘一下，之後冷卻 3 秒
    const hk = me.hp.torso.hp / me.hp.torso.max;
    mem.coverCd = (mem.coverCd ?? 0) - dt;
    if (mem.cover && ((mem.cover.t -= dt) <= 0 || !mem.spot)) { mem.cover = null; mem.coverCd = 3; mem.spotT = 0; }
    if (C.cover && !mem.cover && vis && mem.coverCd <= 0 && (painK > 0.1 && hk < 0.75 || hk < 0.4 && painK > 0.03)) {
      const cs = pickSpot(o, api, mem, T, vis, true);
      if (cs) { mem.cover = { t: hk < 0.4 ? 3.5 : 2.2 }; mem.spot = cs; mem.spotT = 9; } else mem.coverCd = 1;
    }
    if (!mem.cover && (!mem.spot || mem.spotT <= 0 || hurt)) {
      mem.spot = pickSpot(o, api, mem, T, vis); mem.spotT = C.spotRe * (0.8 + Math.random() * 0.4);
    }
    if (mel && mel.d < 9) {
      // 反近戰：往側後方斜著退，選比較空的一側
      const px = -mel.uz, pz = mel.ux;
      let side = 1, bl = -1;
      for (const sg of [1, -1]) { const ux = mel.ux * 0.6 + px * sg * 0.8, uz = mel.uz * 0.6 + pz * sg * 0.8, l = api.clearAhead(ux, uz, 6) - threatAt(o, api, me.x + ux * 4, me.z + uz * 4, mel.e.id); if (l > bl) { bl = l; side = sg; } }
      mx = mel.ux * 0.6 + px * side * 0.8; mz = mel.uz * 0.6 + pz * side * 0.8; mode = '退近戰';
      if (mel.d < 5 && mel.closing > 1) urgent = { x: px * side, z: pz * side, t: 0.35 };
      mem.spot = null;
    } else if (kn >= 2) {
      const ax = me.x - kx / kn, az = me.z - kz / kn, l = Math.hypot(ax, az) || 1;
      mx = ax / l - az / l * mem.strafe * 0.3; mz = az / l + ax / l * mem.strafe * 0.3; mode = '拉開';
      if (kn >= 3) urgent = { x: ax / l, z: az / l, t: 0.6 };
      mem.spot = null;
    } else if (mem.spot) {
      const sx = mem.spot.x - me.x, sz = mem.spot.z - me.z, sd = Math.hypot(sx, sz);
      if (sd > 1.2) { mx = sx / sd; mz = sz / sd; mode = mem.cover ? '去掩體' : '站位'; }
      else if (mem.cover) { mode = '掩體'; }
      else { mx = -nz * mem.strafe * C.sway; mz = nx * mem.strafe * C.sway; mode = '晃'; }
      // 被帶火箭的敵人看著：火箭慢、雜魚照機槍的彈速預判 → 一直橫著走（對它的視線）就很難打中
      const R = C.evade > 0 ? o.enemies.find(e => e.vis && info(e).rk && e.dist < 26) : null;
      if (R) {
        const ux = (R.x - me.x) / R.dist, uz = (R.z - me.z) / R.dist;
        let px = -uz * mem.evSide, pz = ux * mem.evSide;
        if (api.clearAhead(px, pz, 2.5) < 2.5) { mem.evSide *= -1; px = -px; pz = -pz; }
        const k = mode === '晃' ? 1 : C.evade;
        mx = mx * (1 - k) + px * k; mz = mz * (1 - k) + pz * k;
        const l = Math.hypot(mx, mz); if (l > 1e-3 && mode === '晃') { mx /= l; mz /= l; }
        mode += '・橫移';
      }
    }
    ({ mx, mz } = api.steer(mx, mz));
    // 閃避推完：往反方向踩剎車（不然會一路滑出去）
    if (mem.brakeT != null) {
      mem.brakeT -= dt;
      const v = Math.hypot(me.vx, me.vz);
      if (mem.brakeT <= 0 && C.brake && !me.boosting && v > me.vmax * 1.05 && mem.brakeT > -0.6) { mx = -me.vx / v; mz = -me.vz / v; }
      else if (mem.brakeT <= -0.6) mem.brakeT = null;
    }

    if (mem.walkDodge && (mem.walkDodge.t -= dt) > 0) { mx = mem.walkDodge.x; mz = mem.walkDodge.z; } else mem.walkDodge = null;
    // ---- 推進 ----
    if (me.boosting) mem.top = Math.max(mem.top ?? 0, Math.hypot(me.vx, me.vz));
    let boost = null;
    const canB = me.canBoost && me.boostCd <= 0 && !me.boosting && !me.staggered;
    if (canB) {
      // 閃避：火箭 / 飛彈 / 重彈 / 拋射物
      const DM = C.dodgeMode;
      if (DM !== 'off' && me.energy >= C.dodgeE) for (const s of o.incoming) {
        if (s.tti == null || s.tti > C.look) continue;
        if (!(s.heavy || s.kind !== 'bullet' || s.dmg > 20)) continue;
        const guided = s.target && (s.kind === 'missile' || s.kind === 'split');
        let D;
        if (DM === 'builtin' || DM === 'builtinDet') {
          // 對照組：內建 AI 的判斷（彈道前方 6 格內、離彈道 1.26 格內才算要閃；不看自己的速度）
          if (s.point || s.tti * s.speed > 6 || s.miss * s.miss >= 1.6) continue;
          if (Math.random() >= dt * C.react) break;
          if (DM === 'builtin') {
            // 內建的推法：推 0.4 秒，往旁邊 / 斜的 / 反方向試，前面要空到整段滑完（glideLen + 1.5）才推
            const sg = (me.x - s.x) * s.uz - (me.z - s.z) * s.ux > 0 ? 1 : -1, ux = s.uz * sg, uz = -s.ux * sg;
            for (const [cx, cz] of [[ux, uz], [ux * 0.7 - uz * 0.7, uz * 0.7 + ux * 0.7], [ux * 0.7 + uz * 0.7, uz * 0.7 - ux * 0.7], [-ux, -uz]]) {
              const L = api.boostLen(cx, cz, 0.4);
              if (api.clearAhead(cx, cz, L) >= L) { D = { x: cx, z: cz, t: 0.4 }; break; }
            }
          } else D = planDodge(o, api, mem, s, true);   // 內建的判斷 + 這裡的推法（照兩邊多空挑短的推）
          if (D) { boost = D; mode = '閃'; mem.brakeT = D.t + 0.05; }
          break;
        }
        // 追蹤飛彈：太早閃它會轉回來 → 快到了才閃
        if (guided && s.tti > C.mslT) continue;
        D = planDodge(o, api, mem, s, guided);
        if (D === 0) continue;          // 照現在的速度本來就打不到
        if (Math.random() >= dt * C.react) break;   // 反應：跟內建一樣每秒 6 成機率
        if (D && DM === 'walk') { mem.walkDodge = { x: D.x, z: D.z, t: 0.45 }; mode = '走閃'; }   // 對照組：只用走的閃
        else if (D) { boost = D; mode = '閃'; mem.brakeT = D.t + 0.05; }
        break;
      }
      if (!boost && urgent && me.energy >= C.dodgeE) {
        const L = api.boostLen(urgent.x, urgent.z, urgent.t);
        if (api.clearAhead(urgent.x, urgent.z, L) >= L) boost = { x: urgent.x, z: urgent.z, t: urgent.t };
      }
      // 去站位：遠就滑過去，推的時間抓到放開後剛好滑到
      const rkSee = C.noGlideRk && o.enemies.some(e => e.vis && info(e).rk && e.dist < 26);   // 巡邏兵看著：滑行中不能閃，先不滑
      if (!boost && mem.spot && me.energy >= C.glideE && !rkSee) {
        const sx = mem.spot.x - me.x, sz = mem.spot.z - me.z, sd = Math.hypot(sx, sz);
        if (sd > C.glideFar) {
          const ux = sx / sd, uz = sz / sd;
          let pick = null;
          for (const t of [0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.3]) { const L = api.boostLen(ux, uz, t) - 1.5; if (L > sd + 0.5) break; pick = t; }
          if (pick) { const L = api.boostLen(ux, uz, pick); if (api.clearAhead(ux, uz, L) >= L - 1) { boost = { x: ux, z: uz, t: pick }; mode = '滑'; } }
        }
      }
    }

    // ---- 瞄準（內建：照子彈實際速度預判 + 晃動 ±0.02）----
    // 預判照內建 shotSpeedOf：右、左現在架著的實彈 / 光束的彈速，都沒有就當 36（火箭也照這個速度預判，跟內建一樣）
    const bs = ['R', 'L'].map(sd => W[activeOf(me, sd)]).find(w => w && !w.broken && (w.kind === 'bullet' || w.kind === 'beam'));
    const lt = dist / (bs?.speed ?? 36);
    let aimYaw = Math.atan2(T.x + T.vx * lt - me.x, T.z + T.vz * lt - me.z) + Math.sin(now * 1.7 + mem.seed) * 0.02;
    if (!vis) aimYaw = Math.atan2(nx, nz);
    const onTarget = vis && Math.abs(api.angleDiff(me.yaw, aimYaw)) < 0.14;
    // ---- 開火（內建節奏）----
    if (mem.burst > 0) mem.burst -= dt;
    else { mem.rest -= dt; if (mem.rest <= 0 && onTarget) { mem.burst = 0.8; mem.rest = 1 + Math.random() * 1.2; } }
    const fire = {};
    for (const side of ['L', 'R']) {
      const s = activeOf(me, side), w = W[s];
      if (!ok(W, s) || !w.live || me.deploying[side]) continue;
      const clear = o.foe.id === T.id ? o.lineClear[s] : true;
      const inRange = clear && dist < w.range;
      let t = false;
      if (w.kind === 'missile' || w.kind === 'split') t = vis && clear && o.lock.locked && Math.random() < dt * 1.6;
      else if (w.interval >= 1) t = onTarget && inRange && Math.random() < dt * 1.2;
      else t = mem.burst > 0 && onTarget && inRange;
      if (t && w.ammo <= 60 && !GUIDED.has(w.kind) && hitEst(w, me, T, dist) < 0.3) t = false;
      fire[side] = t;
    }
    return { move: { x: mx, z: mz }, aimYaw, fire, back, boost, target: T.id, note: mode };
  },
};

// ---- 閃避計畫 ----
// 推進 t 秒（往 (dx, dz)）之後 T 秒內會移動多少（照滑行的物理粗估：起手 +4、每秒 +acc 到極速、放開後每秒 slide 降下來；橫向速度每秒 turn 吃掉）
// t = 0：不推，照現在的速度走
function drift(me, mem, dx, dz, t, T) {
  const top = Math.min(14, mem.top ?? 11.5), acc = 38, turn = 24, slide = 16, h = 1 / 60;
  let va = me.vx * dx + me.vz * dz, wx = me.vx - dx * va, wz = me.vz - dz * va, x = 0, z = 0;
  if (t <= 0) return { x: me.vx * T, z: me.vz * T };
  if (va < top) va += Math.min(4, top - va);
  for (let k = 0; k * h < T; k++) {
    const gl = k * h < t;
    if (gl) { va = va < top ? Math.min(top, va + acc * h) : va; const wl = Math.hypot(wx, wz), cut = wl > turn * h ? 1 - turn * h / wl : 0; wx *= cut; wz *= cut; }
    else if (va > me.vmax) va = Math.max(me.vmax, va - slide * h);
    x += (dx * va + wx) * h; z += (dz * va + wz) * h;
  }
  return { x, z };
}
// 一發東西飛過來：挑一個推進（方向、秒數）讓它最接近的時候離自己最遠；照現在的速度本來就打不到 → 0；沒辦法 → null
export function planDodge(o, api, mem, s, guided) {
  const me = o.me, C = CFG, need = me.r + (s.splash ?? 0) + C.margin;
  if (s.point) {
    const dx = me.x - s.point.x, dz = me.z - s.point.z, d = Math.hypot(dx, dz) || 1;
    if (d > (s.splash || 1.5) + 1.5) return 0;
    for (const t of [0.3, 0.2, 0.15]) { const L = api.boostLen(dx / d, dz / d, t); if (api.clearAhead(dx / d, dz / d, L) >= L - 1.5 + C.dodgeRoom) return { x: dx / d, z: dz / d, t }; }
    return null;
  }
  // n：從彈道指向自己的垂直方向；off = 現在離彈道多遠
  const rx = me.x - s.x, rz = me.z - s.z, along = rx * s.ux + rz * s.uz;
  let nx = rx - s.ux * along, nz = rz - s.uz * along;
  const off = Math.hypot(nx, nz);
  if (off > 1e-3) { nx /= off; nz /= off; } else { nx = s.uz; nz = -s.ux; }
  const T = s.tti;
  const missOf = (d) => Math.abs(off + d.x * nx + d.z * nz);
  const stay = missOf(drift(me, mem, 0, 0, 0, T));
  if (!guided && stay > need) return 0;
  if (guided && off > need + 1) return 0;
  let best = null, bs = -1e9;
  for (const sg of [1, -1]) for (const k of [0, 0.5]) {
    let cx = nx * sg - s.ux * k, cz = nz * sg - s.uz * k; const cl = Math.hypot(cx, cz); cx /= cl; cz /= cl;
    const room = api.clearAhead(cx, cz, 12);
    for (const t of C.dodgeTs) {
      if (api.boostLen(cx, cz, t) - 1.5 + C.dodgeRoom > room) break;
      const m = guided ? 9 : missOf(drift(me, mem, cx, cz, t, T));
      const sc = guided ? t - k * 0.05 : Math.min(m, need + 0.6) - t * C.tCost - k * 0.05;
      if (sc > bs) { bs = sc; best = { x: cx, z: cz, t }; }
    }
  }
  if (!best || (!guided && bs <= stay)) return null;
  return best;
}

// 站位：自己周圍 16 方向 × 幾種距離（走得過去的）打分
function pickSpot(o, api, mem, T, vis, hide = false) {
  const me = o.me, C = CFG;
  let best = null, bs = -1e9;
  const cand = [[me.x, me.z, 0]];
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2, ux = Math.sin(a), uz = Math.cos(a), c = Math.min(api.clearAhead(ux, uz, 11), 11);
    for (const r of [3, 6, 10]) if (r <= c - 0.8) cand.push([me.x + ux * r, me.z + uz * r, r]);
  }
  for (const [x, z, r] of cand) {
    const td = Math.hypot(T.x - x, T.z - z), see = clearLine(api, x, z, T.x, T.z, 1);
    if (hide) {   // 找掩體：看不到目標、威脅最低、9 格內
      if (see || r > 9 || r < 1) continue;
      const s = -threatAt(o, api, x, z, null) * C.threatK - r * 0.3;
      if (s > bs) { bs = s; best = { x, z }; }
      continue;
    }
    let s = (see ? 10 : -20) - threatAt(o, api, x, z, T.id) * C.threatK - r * 0.15;
    for (const e of o.enemies) { const d = Math.hypot(e.x - x, e.z - z); if (d < 6) s -= 12; }
    if (td > C.want + 4) s -= (td - C.want - 4) * 1.5;
    if (td < C.want - 4) s -= (C.want - 4 - td) * 1.0;
    let open = 0;
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (api.rayBlock(x, z, Math.sin(a), Math.cos(a), 6) >= 6) open++; }
    s -= open * 0.8;
    if (!see && !vis) s -= td * 0.5;   // 都看不到：往目標靠
    if (s > bs) { bs = s; best = { x, z }; }
  }
  return best;
}
