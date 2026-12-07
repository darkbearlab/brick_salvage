// ---------- 主動裝置（第 1 欄 R / 滑鼠中鍵 / 手把 Y；第 2 欄 F，2026-12-07） ----------
// 資料在 tech.js（DEVICES）；這裡是用的時候發生什麼、場上的東西（手榴彈、煙、地雷、標記、誘餌）每幀怎麼動
// 次數型（手榴彈、地雷、煙霧彈）：用完要到彈藥補給站補；冷卻型（其他）：冷卻好了就能再用
// 開關型（近迫機砲、自動煙幕）：按一下開 / 關，開著每幀自己動作（TICK），彈藥用完自己關掉；裝上時是開著的
import * as THREE from 'three';
import { G, HEADLESS, UNIT_BOX, VOID, addMat, addTrauma, scene } from './core.js';
import { isBlock } from './arena.js';
import { PLAYER_COLORS, facing, hitMech, makeMech, mechs, removeMech } from './mech.js';
import { enemies } from './ai.js';
import { blastBuildings } from './buildings.js';
import { RAMP, burst, explosion, hitSparks, smoke, spawnGlow, spawnPuff, sparks } from './fx.js';
import { downShot, shots } from './weapons.js';
import { sensors } from './sensors.js';
import { sfx } from './audio.js';
import { DEVICES, smokes } from './tech.js';
import { applyStatus, hasStatus } from './status.js';

const R = (a, b) => a + Math.random() * (b - a);
const things = [];   // 場上的東西：{ kind, ..., update(dt) → false 就收掉, dispose() }

// 第幾欄的裝置（0 = R、1 = F）
export const devOf = (m, slot = 0) => slot ? m.device2 : m.device;
// 能不能用：次數 / 冷卻；開關型：開著（可以關）或還有彈藥（可以開）
export function deviceReady(m, slot = 0) {
  const d = devOf(m, slot);
  if (!d || !m.alive) return false;
  const D = DEVICES[d.id];
  if (D.toggle) return d.on || d.charges > 0;
  return D.charges ? d.charges > 0 : d.cd <= 0;
}
// 每幀：冷卻 + 開著的開關型裝置動作
export function updateDeviceCd(m, dt) {
  for (const d of [m.device, m.device2]) {
    if (!d) continue;
    if (d.cd > 0) d.cd -= dt;
    if (d.on && TICK[d.id]) TICK[d.id](m, d, dt);
  }
}

// 用：aim = 游標在地上的點；回傳有沒有用出去
export function useDevice(m, aim, slot = 0) {
  if (!deviceReady(m, slot)) { sfx.click(); return false; }
  const d = devOf(m, slot), D = DEVICES[d.id];
  if (D.toggle) { d.on = !d.on && d.charges > 0; if (m.isPlayer) d.on ? sfx.deploy() : sfx.stow(); return true; }
  const ok = USE[d.id](m, aim);
  if (!ok) { sfx.click(); return false; }
  if (D.charges) d.charges--; else d.cd = D.cd;
  return true;
}

// 範圍爆炸：owner 的敵人吃傷害（爆風）、建築也會壞
function areaBlast(owner, x, z, rad, dmg) {
  explosion(x, 0.6, z, rad / 2.4);
  sfx.blast(); addTrauma(0.25);
  blastBuildings(x, 0.6, z, dmg * 0.8, rad * 0.6);
  for (const o of mechs.slice()) {
    if (!o.alive || o.team === owner.team || o.decoy) continue;
    const dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz);
    if (d > rad + o.r) continue;
    const k = 1 - 0.55 * Math.max(0, d - o.r) / rad;
    hitMech(o, dmg * k, dx / (d || 1), dz / (d || 1), 3, 'chemical', 'torso', dmg * k, true);
  }
}

// 拋物線丟出去：0.22 + 每格 0.022 秒落地（最遠 14 格 ≈ 0.53 秒），弧線比較平，落地呼叫 land(x, z)
// 無頭（core.js HEADLESS）：手榴彈、地雷、標記圈、護盾的網格都是 VOID（只有畫面）
const LOB_G = 22, NADE = HEADLESS ? null : new THREE.BoxGeometry(0.22, 0.22, 0.22);
function lob(m, aim, color, land) {
  let tx = aim?.x ?? m.x + facing(m).x * 8, tz = aim?.z ?? m.z + facing(m).z * 8;
  const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
  if (d > 14) { tx = m.x + dx / d * 14; tz = m.z + dz / d * 14; }
  const d2 = Math.min(d, 14);   // 飛行時間照距離：14 格 0.53 秒、6 格 0.35 秒（原本一律 0.7 秒）
  const T = 0.22 + d2 * 0.022, mesh = HEADLESS ? VOID : new THREE.Mesh(NADE, new THREE.MeshLambertMaterial({ color })), glow = HEADLESS ? VOID : new THREE.Mesh(NADE, addMat(color, 0.6));
  if (!HEADLESS) { glow.scale.setScalar(1.8); mesh.add(glow); }
  const p = { x: m.x, y: 1.6, z: m.z, vx: (tx - m.x) / T, vz: (tz - m.z) / T, vy: (0.15 - 1.6 + 0.5 * LOB_G * T * T) / T };
  mesh.position.set(p.x, p.y, p.z); scene.add(mesh);
  things.push({
    update(dt) {
      p.vy -= LOB_G * dt;
      const nx = p.x + p.vx * dt, nz = p.z + p.vz * dt;
      if (isBlock(nx, nz)) { p.vx *= -0.3; p.vz *= -0.3; } else { p.x = nx; p.z = nz; }   // 撞牆彈回來一點
      p.y += p.vy * dt;
      mesh.position.set(p.x, p.y, p.z); mesh.rotation.x += dt * 9; mesh.rotation.z += dt * 7;
      if (p.y > 0.15) return true;
      land(p.x, p.z);
      return false;
    },
    dispose() { scene.remove(mesh); mesh.material.dispose(); glow.material.dispose(); },
  });
  sfx.reload();
  return true;
}

// 一團煙 8 秒（煙霧彈、自動煙幕）
function cloud(x, z) {
  const S = { x, z, r: 5.6, until: G.now + 8 };   // 煙的半徑 4.2 → 5.6（2026-11-28）
  smokes.push(S);
  sfx.boost();
  let acc = 0;
  things.push({
    update(dt) {
      if (G.now > S.until) return false;
      if ((acc += dt) > 0.035) {   // 範圍變大：煙冒得密一點
        acc = 0;
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * S.r;
        spawnPuff({ x: x + Math.cos(a) * r, y: R(0.3, 1.8), z: z + Math.sin(a) * r, vx: R(-0.3, 0.3), vy: R(0.05, 0.3), vz: R(-0.3, 0.3), life: R(1.6, 2.6), s: R(1.1, 1.8), c0: 0x9a9ea6, c1: 0x6c7078, drag: 1.2 });
      }
      return true;
    },
    dispose() { const i = smokes.indexOf(S); if (i >= 0) smokes.splice(i, 1); },
  });
}

const RING = HEADLESS ? null : new THREE.RingGeometry(0.85, 1, 40);
const USE = {
  grenade: (m, aim) => lob(m, aim, 0x6a7a3a, (x, z) => areaBlast(m, x, z, 3.8, 75)),   // 爆炸半徑 2.8 → 3.8（2026-11-28）
  smoke: (m, aim) => lob(m, aim, 0x9aa0a8, cloud),
  mine: m => {
    const mine = { x: m.x - facing(m).x * 1.4, z: m.z - facing(m).z * 1.4, arm: G.now + 0.8, owner: m };
    const g = HEADLESS ? VOID : new THREE.Group(), base = HEADLESS ? VOID : new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.12, 12), new THREE.MeshLambertMaterial({ color: 0x3a3d34 }));
    const lamp = HEADLESS ? VOID : new THREE.Mesh(UNIT_BOX, addMat(0xff3020, 0.9));
    if (!HEADLESS) { lamp.scale.setScalar(0.1); lamp.position.y = 0.1; base.position.y = 0.06; g.add(base, lamp); }
    g.position.set(mine.x, 0, mine.z); scene.add(g);
    // 場上最多 3 顆：多的把最舊的引爆
    const mine3 = things.filter(t => t.mine);
    if (mine3.length >= 3) mine3[0].boom = true;
    things.push({
      mine: true,
      update() {
        lamp.visible = G.now < mine.arm ? Math.sin(G.now * 30) > 0 : Math.sin(G.now * 6) > 0.6;
        const near = G.now >= mine.arm && enemies.some(e => e.alive && e.team !== m.team && !e.fly && Math.hypot(e.x - mine.x, e.z - mine.z) < 1.6 + e.r);
        if (!near && !this.boom) return true;
        areaBlast(m, mine.x, mine.z, 2.6, 110);
        return false;
      },
      dispose() { scene.remove(g); base.geometry.dispose(); base.material.dispose(); lamp.material.dispose(); },
    });
    sfx.reload();
    return true;
  },
  mark: (m, aim) => {
    // 游標 6 格內、看得到（迷霧裡的不算）、最近的那台
    let best = null, bd = 6;
    for (const e of enemies) {
      if (!e.alive || e.team === m.team || e.fogVis === false || e.dormant && Math.hypot(e.x - m.x, e.z - m.z) > 30) continue;
      const d = Math.hypot(e.x - (aim?.x ?? m.x), e.z - (aim?.z ?? m.z));
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) return false;
    applyStatus(best, 'mark', { dur: 8 });
    const ring = HEADLESS ? VOID : new THREE.Mesh(RING, addMat(0xffc040, 0.9)); ring.rotation.x = -Math.PI / 2; scene.add(ring);
    const cross = HEADLESS ? VOID : new THREE.Group();
    if (!HEADLESS) for (const a of [0, Math.PI / 2]) { const b = new THREE.Mesh(UNIT_BOX, ring.material); b.scale.set(2.6, 0.03, 0.06); b.rotation.y = a; cross.add(b); }
    scene.add(cross);
    things.push({
      update() {
        if (!best.alive || !hasStatus(best, 'mark')) return false;
        const k = best.boss ? 1.4 : 1;
        ring.position.set(best.x, 0.08, best.z); ring.scale.setScalar(k * (1.1 + 0.08 * Math.sin(G.now * 8)));
        cross.position.set(best.x, 0.09, best.z); cross.rotation.y = G.now * 1.5; cross.scale.setScalar(k);
        ring.visible = cross.visible = best.model.root.visible;
        return true;
      },
      dispose() { scene.remove(ring, cross); ring.material.dispose(); },
    });
    sfx.lock();
    return true;
  },
  emp: m => {
    const RAD = 7;
    for (const e of enemies) {
      if (!e.alive || e.team === m.team || Math.hypot(e.x - m.x, e.z - m.z) > RAD + e.r) continue;
      applyStatus(e, 'emp', { dur: 2 });
      e.staggerT = e.staggerMax = e.grunt ? 1.5 : 0.8;
      e.stagDir = { x: (e.x - m.x) / RAD, z: (e.z - m.z) / RAD };
      if (e.ai) e.ai.lockT = 0;
      if (e.bomber && e.bomber.fuse >= 0) { e.bomber.fuse = -1; e.model.root.scale.setScalar(e.k); }
      sparks(e.x, 1.2, e.z, 0x80e0ff, 8, 0, 0, 0.8);
    }
    const ring = HEADLESS ? VOID : new THREE.Mesh(RING, addMat(0x80e0ff, 0.9)); ring.rotation.x = -Math.PI / 2; ring.position.set(m.x, 0.3, m.z); scene.add(ring);
    let t = 0;
    things.push({
      update(dt) { t += dt; ring.scale.setScalar(0.5 + t / 0.35 * RAD); ring.material.opacity = 0.9 * (1 - t / 0.35); return t < 0.35; },
      dispose() { scene.remove(ring); ring.material.dispose(); },
    });
    sfx.beam(); addTrauma(0.2);
    return true;
  },
  shieldGen: m => {
    m.eshield = { until: G.now + 3 };
    const mesh = HEADLESS ? VOID : new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 2.4, 20, 1, true, -1.2, 2.4), addMat(0x60d0ff, 0.22));
    if (!HEADLESS) {
      mesh.material.side = THREE.DoubleSide;
      mesh.position.y = 0.4;
      m.model.torsoG.add(mesh);
    }
    things.push({
      update() { mesh.material.opacity = 0.16 + 0.08 * Math.sin(G.now * 20); return m.alive && G.now < m.eshield.until; },
      dispose() { m.model.torsoG.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); },
    });
    sfx.deploy();
    return true;
  },
  overload: m => {
    m.overload = { until: G.now + 5 };
    let acc = 0;
    things.push({
      update(dt) {
        if (!m.alive || G.now > m.overload.until + 3) return false;
        if ((acc += dt) > 0.12) { acc = 0; const hot = G.now > m.overload.until; sparks(m.x, 1.4, m.z, hot ? 0xff5020 : 0xffd040, 2, 0, 0, 0.5); if (hot) smoke(m.x, 1.6, m.z, 1, 0.6); }
        return true;
      },
      dispose() {},
    });
    sfx.reloadDone();
    return true;
  },
  decoy: m => {
    const d = makeMech({ team: m.team, colors: m.colors ?? PLAYER_COLORS, loadout: m.loadout, x: m.x, z: m.z, yaw: m.torsoYaw, hpMul: 0.45, ace: false });
    d.decoy = true; d.guns = {};
    d.model.root.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.5; o.castShadow = false; } });
    const until = G.now + 6, fooled = [];
    for (const e of enemies) if (e.alive && e.team !== m.team && Math.hypot(e.x - m.x, e.z - m.z) < 30) { e.foe = d; fooled.push(e); }
    things.push({
      update() { return d.alive && G.now < until; },
      dispose() {
        for (const e of fooled) if (e.foe === d) e.foe = null;
        if (d.alive) burst(d.x, 1, d.z, [0x60d0ff, 0x2aa8c8], 12, 4);
        d.alive = false; removeMech(d);
      },
    });
    sfx.deploy();
    return true;
  },
};

// ---------- 開關型裝置：開著時每幀做的事（2026-12-07 試玩） ----------
const guided = s => s.kind === 'missile' || s.kind === 'vmissile' || s.kind === 'split';
// 近迫機砲：像艦上的方陣近迫武器——雷達抓追自己的導引飛彈，轉管機砲每秒 75 發掃過去；每發的命中率照距離（越近越準），一發打中就炸掉
//   換目標要 slew 秒轉過去 → 齊射好幾發會漏；火箭、砲彈、子彈不打
export const CIWS = { r: 26, rate: 75, slew: 0.12, pK: 0.45, pMax: 0.3, y: 2.3, near: 8, tracer: 110, spread: 0.035 };
// 自動煙幕：被照射（加農砲、狙擊蓄力）或被飛彈鎖定過半 → 往最近的威脅射一發煙幕彈，落在你和它中間（離你最多 10 格）
//   太近（< 7 格）就不射：煙擋不住貼身的（tech.js SMOKE_SEE）
export const AUTO_SMOKE = { lockK: 0.5, minD: 7, out: 10 };
export const DEV_STATS = { rounds: 0, downed: 0, smokes: 0 };   // 統計（模擬用）
const TICK = {
  ciws(m, d, dt) {
    if (d.charges <= 0) { d.on = false; return; }
    const c = d.st ??= { acc: 0, tgt: null, slew: 0 };
    const dist = s => Math.hypot(s.x - m.x, s.z - m.z);
    if (!(c.tgt && shots.includes(c.tgt) && dist(c.tgt) < CIWS.r)) {
      let t = null, best = Infinity;
      for (const s of shots) {
        if (s.team === m.team || !guided(s)) continue;
        const dd = dist(s);
        if (dd < CIWS.r && dd < best && (s.target === m || dd < CIWS.near)) { best = dd; t = s; }
      }
      if (t !== c.tgt) { c.tgt = t; c.slew = CIWS.slew; }
    }
    const t = c.tgt;
    if (!t) { c.acc = 0; return; }
    if ((c.slew -= dt) > 0) return;
    c.acc += CIWS.rate * dt;
    const n = Math.min(Math.floor(c.acc), d.charges);
    c.acc -= Math.floor(c.acc);
    if (n <= 0) return;
    d.charges -= n; DEV_STATS.rounds += n;
    const D3 = Math.hypot(t.x - m.x, (t.y ?? 1) - CIWS.y, t.z - m.z) || 1, p = Math.min(CIWS.pMax, CIWS.pK / Math.max(1, D3));
    let hit = false;
    for (let i = 0; i < n && !hit; i++) hit = Math.random() < p;
    if (!HEADLESS) {   // 曳光：從肩上往飛彈噴，帶散布
      const ux = (t.x - m.x) / D3, uy = ((t.y ?? 1) - CIWS.y) / D3, uz = (t.z - m.z) / D3, sp = CIWS.spread;
      const vx = ux + R(-sp, sp), vy = uy + R(-sp, sp), vz = uz + R(-sp, sp), L = Math.hypot(vx, vy, vz);
      spawnGlow({ x: m.x, y: CIWS.y, z: m.z, vx: vx / L * CIWS.tracer, vy: vy / L * CIWS.tracer, vz: vz / L * CIWS.tracer, life: Math.min(0.35, D3 / CIWS.tracer * 1.15), s0: 0.11, s1: 0.06, ramp: RAMP.spark });
      if (Math.random() < 0.5) sparks(m.x, CIWS.y, m.z, 0xffd070, 1, ux, uz, 0.6);
      if (m.isPlayer) sfx.ciws();
    }
    if (hit) { DEV_STATS.downed++; downShot(t); c.tgt = null; c.slew = CIWS.slew; }
    if (d.charges <= 0) d.on = false;
  },
  autoSmoke(m, d) {
    if (d.charges <= 0) { d.on = false; return; }
    if (d.cd > 0) return;
    let src = null, best = Infinity;
    for (const o of mechs) {
      if (!o.alive || o.team === m.team) continue;
      const lk = o.isPlayer ? sensors.progress.get(m) ?? 0 : o.lockS ? o.lockS.progress.get(m) ?? 0 : o.lockOn?.tgt === m ? o.lockOn.k : 0;   // 玩家 / 遠端的鎖定進度在 sensors，AI 的在 lockOn
      if (!(o.lasing?.tgt === m || lk > AUTO_SMOKE.lockK)) continue;
      const dd = Math.hypot(o.x - m.x, o.z - m.z);
      if (dd < best) { best = dd; src = o; }
    }
    if (!src || best < AUTO_SMOKE.minD) return;
    const k = Math.min(AUTO_SMOKE.out, best * 0.5) / best;
    lob(m, { x: m.x + (src.x - m.x) * k, z: m.z + (src.z - m.z) * k }, 0x9aa0a8, cloud);
    d.charges--; d.cd = DEVICES[d.id].cd; DEV_STATS.smokes++;
    if (d.charges <= 0) d.on = false;
  },
};

export function updateDevices(dt) {
  for (let i = things.length - 1; i >= 0; i--) if (!things[i].update(dt)) { things[i].dispose(); things.splice(i, 1); }
}
export function clearDevices() {
  for (const t of things) t.dispose();
  things.length = 0; smokes.length = 0;
}
