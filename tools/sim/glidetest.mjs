// ---------- 按住滑行的測試和量測：src/mech.js tryBoost / glideStep、control.js applyFrame ----------
// 用法：node --import ./tools/sim/register.mjs tools/sim/glidetest.mjs [--headless]；全部通過 = 結束碼 0
//   前半是量測（每種腳的滑行），後半是規則測試；都走真的操作幀（applyFrame）。不加 --headless 會連動畫一起跑
const { G, HEADLESS } = await import('../../src/core.js');
const { loadMap } = await import('../../src/arena.js');
const { resetBuildings, setLayout } = await import('../../src/buildings.js');
const { GLIDE, driveMech, glideLen, glideSpeed, makeMech, mechs, poseMech, removeMech, stagger } = await import('../../src/mech.js');
const { makeGuns } = await import('../../src/weapons.js');
const { applyFrame } = await import('../../src/control.js');

const W = 200, DT = 1 / 60, DEG = 180 / Math.PI, C = { accent: 0, glow: 0 };
// x = 40～41 有一道牆（第 140 欄）
loadMap({ id: 'glide', W, H: W, grid: Array.from({ length: W }, (_, r) => Array.from({ length: W }, (_, c) => r === 0 || c === 0 || r === W - 1 || c === W - 1 || c === 140 ? '#' : '.')) });
setLayout([]); resetBuildings();
G.noCrashDmg = false;
let fail = 0;
const check = (name, ok, extra = '') => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `　${extra}` : ''}`); };
const BASE = { head: 'std', core: 'std', limbL: 'std', limbR: 'std', legs: 'biped', armL: 'mg', armR: 'autocannon', backL: 'missile', backR: null, armor: { head: 'composite', torso: 'composite', arms: 'composite', legs: 'composite' }, chips: [], device: null };
function mk(lo = {}, o = {}) {
  for (const m of mechs.slice()) removeMech(m);
  G.now = 0;
  const m = makeMech({ team: 'player', colors: C, loadout: { ...BASE, ...lo }, x: 0, z: -80, yaw: 0, ...o });
  m.isPlayer = true; m.guns = makeGuns(m.loadout);
  return m;
}
// 走 secs 秒：in = { mx, mz, press（第一幀按下）, hold }；each 每幀叫一次
function go(m, secs, { mx = 0, mz = 0, press = false, hold = false } = {}, each = null) {
  for (let i = 0; i < Math.round(secs * 60); i++) {
    G.now += DT;
    applyFrame(m, { mx, mz, aimYaw: m.torsoYaw, aim: null, fire: {}, ready: {}, boost: press && i === 0 ? { x: mx, z: mz } : null, hold }, DT);
    if (!HEADLESS) poseMech(m, DT);
    each?.((i + 1) * DT);
  }
}
const sp = m => Math.hypot(m.vx, m.vz), f2 = v => v == null ? '-' : v.toFixed(2);

console.log('每種腳（開場機的其他零件；從站著開始按住）');
for (const [name, lo] of [['雙足', {}], ['逆關節', { legs: 'reverse' }], ['高速雙足', { legs: 'strider' }], ['履帶', { legs: 'tread' }], ['懸浮', { legs: 'hover' }],
  ['輕裝逆關節', { core: 'light', limbL: 'light', limbR: 'light', legs: 'reverse', armL: null, armR: 'mg', backL: null }],
  ['重裝雙足', { core: 'heavy', limbL: 'heavy', limbR: 'heavy', armL: 'shield', armR: 'autocannon', backL: 'cannon' }]]) {
  let m = mk(lo), t90 = null, tEnd = null;
  const top = glideSpeed(m);
  go(m, 5, { mz: 1, press: true, hold: true }, t => { if (t90 == null && m.vz > 0.9 * top) t90 = t; if (tEnd == null && !m.glide) { tEnd = t; m.endZ = m.z; } });
  const far = m.endZ + 80;
  m = mk(lo); go(m, 1, { mz: 1, press: true, hold: true });
  const z0 = m.z; let tStop = null; go(m, 4, {}, t => { if (tStop == null && sp(m) < 0.5) { tStop = t; m.sz = m.z; } });
  const coast = m.sz - z0;
  m = mk(lo); go(m, 1, { mz: 1, press: true, hold: true });
  const z1 = m.z; let tRev = null; go(m, 3, { mz: -1 }, t => { if (tRev == null && m.vz < 0.5) { tRev = t; m.rz = m.z; } });
  const against = m.rz - z1;
  m = mk(lo); go(m, 1, { mz: 1, press: true, hold: true });
  let t45 = null, t80 = null; go(m, 1.5, { mx: 1, hold: true }, t => { const a = Math.atan2(m.vx, m.vz) * DEG; if (t45 == null && a > 45) t45 = t; if (t80 == null && a > 80) t80 = t; });
  m = mk(lo); go(m, 1 / 60, { mz: 1, press: true, hold: false }); go(m, 2, {});
  const tap = m.z + 80;
  console.log(`  ${name}：走路 ${m.spec.vmax.toFixed(1)} → 滑行 ${top.toFixed(1)}（${(top / m.spec.vmax).toFixed(1)} 倍）、到九成 ${f2(t90)} 秒　能量撐 ${f2(tEnd)} 秒、${far.toFixed(0)} 格　` +
    `放開滑 ${coast.toFixed(1)} 格 / ${f2(tStop)} 秒、反向煞 ${against.toFixed(1)} 格 / ${f2(tRev)} 秒　轉 90°：轉過 45° / 80° 要 ${f2(t45)} / ${f2(t80)} 秒　輕點一下 ${tap.toFixed(1)} 格`);
}

const { BOOSTERS, GENERATORS } = await import('../../src/parts.js');
console.log('\n發電機 × 噴射器（開場機的其他零件；滿能量按住到用完：秒數 / 格數、極速、之後回滿要幾秒）');
for (const gen in GENERATORS) console.log(`  ${GENERATORS[gen].name}　` + Object.keys(BOOSTERS).map(jet => {
  const m = mk({ gen, jet }); let t = null; go(m, 9, { mz: 1, press: true, hold: true }, s => { if (t == null && !m.glide) { t = s; m.endZ = m.z; } });
  return `${BOOSTERS[jet].name.slice(0, -3)} ${f2(t)}/${((m.endZ ?? m.z) + 80).toFixed(0)}（${glideSpeed(m).toFixed(1)}）`;
}).join('　') + `　回滿 ${(GENERATORS[gen].cap / GENERATORS[gen].regen).toFixed(1)} 秒`);

console.log('\n規則');
{ // 發電機、噴射器
  const a = mk(), b = mk({ gen: 'large', jet: 'race' });
  check('沒指定 = 標準款，跟以前一樣', a.spec.total === 26 && a.energy === 100 && a.spec.drain === 32 && Math.abs(glideSpeed(a) - 12.96) < 0.1, `總重 ${a.spec.total}、滑行 ${glideSpeed(a).toFixed(2)}`);
  check('轉向和放開後的減速只看腳（和總重），不看噴射器', mk({ jet: 'race' }).spec.glide.turn === a.spec.glide.turn && mk({ jet: 'race' }).spec.glide.slide === a.spec.glide.slide);
  { const cr = GLIDE.cruise; GLIDE.cruise = 0; go(b, 1, { mz: 1, press: true, hold: true }); GLIDE.cruise = cr; } check('每秒耗能照噴射器（不算巡航省能）噴射器、儲備照發電機', Math.abs(140 - b.energy - GLIDE.start - 56) < 1.5, `140 → ${b.energy.toFixed(1)}`);
  go(b, 12); check('　回滿停在自己的儲備', b.energy === 140);
  const c = mk({ cond: { gen: 0 } }), d = mk({ cond: { jet: 0 } });
  go(c, 1, { mz: 1, press: true, hold: true }); go(d, 1, { mz: 1, press: true, hold: true });
  check('發電機或噴射器壞了：不能推進，走路照常', !c.glide && c.energy === 0 && !d.glide && d.energy === 100 && c.vz > 5 && d.vz > 5 && Number.isFinite(c.z));
}
{ // 按住、放開、能量
  const cr = GLIDE.cruise; GLIDE.cruise = 0;
  let m = mk(); go(m, 1, { mz: 1, press: true, hold: true });
  const used = 100 - m.energy;
  check('按住（不算巡航省能）：一直推、一直耗能', !!m.glide && Math.abs(used - GLIDE.start - m.spec.drain) < 1, `1 秒用掉 ${used.toFixed(1)}`);
  GLIDE.cruise = cr;
  { // 巡航省能：到極速之後每秒耗能變少；轉彎把速度吃掉 → 又變回全額
    const a = mk(); go(a, 0.6, { mz: 1, press: true, hold: true });
    const e0 = a.energy; go(a, 0.5, { mz: 1, hold: true }); const top = (e0 - a.energy) / 0.5;
    check('巡航省能：滑到極速後每秒耗能 ×(1 − cruise)', !!a.glide && Math.abs(top - a.spec.drain * (1 - GLIDE.cruise)) < 0.5, `每秒 ${top.toFixed(1)}（全額 ${a.spec.drain}）`);
    const e1 = a.energy; go(a, 0.25, { mx: 1, hold: true }); const turn = (e1 - a.energy) / 0.25;
    check('　急轉彎：沿新方向的速度不夠 → 耗能變回接近全額', !!a.glide && turn > top + 0.5 * a.spec.drain * GLIDE.cruise, `每秒 ${turn.toFixed(1)}`);
  }
  go(m, DT, { mz: 1 });
  check('放開：馬上停止推進、開始滑', !m.glide && m.sliding && sp(m) > m.spec.vmax * 1.5);
  const e0 = m.energy; go(m, 0.5, {}); check('　剛放開能量還沒開始回', m.energy <= e0); go(m, 1, {}); check('　過一下才回', m.energy > e0 + 5);
  m = mk(); go(m, DT, { mz: 1, press: true }); let t = 0; while (m.glide && t++ < 60) go(m, DT, {});
  check('輕點一下：最短推一小段就停', !m.glide && t * DT < GLIDE.min + 0.05 && 100 - m.energy < 14, `${(t * DT).toFixed(2)} 秒、能量 ${(100 - m.energy).toFixed(1)}`);
}
{ // 能量用完：要重新按
  const m = mk(); let starts = 0, was = false;
  go(m, 12, { mz: 1, press: true, hold: true }, () => { if (m.glide && !was) starts++; was = !!m.glide; });
  check('能量用完還一直按著：只推一次，不會一頓一頓；能量會回滿', starts === 1 && m.energy > 90, `推了 ${starts} 次、能量 ${m.energy.toFixed(0)}`);
  go(m, DT, { mz: 1, press: true, hold: true }); check('　重新按就能再推', !!m.glide);
  const n = mk(); n.energy = 5; go(n, 3, { mz: 1, press: true, hold: true });
  check('能量不夠時按下去：之後回滿也不會自己噴', !n.glide && n.energy > 14 && !n.boostReq);
}
{ // 冷卻中按：還按著就接上；已經放開就不噴
  const m = mk(); go(m, 0.5, { mz: 1, press: true, hold: true }); go(m, DT, {});
  go(m, DT, { mz: 1, press: true, hold: true }); const now = !!m.glide; go(m, 0.3, { mz: 1, hold: true });
  check('冷卻中按住：一能推就推', !now && !!m.glide);
  const n = mk(); go(n, 0.5, { mz: 1, press: true, hold: true }); go(n, DT, {});
  go(n, DT, { mz: 1, press: true, hold: true }); go(n, 0.5, { mz: 1 });
  check('冷卻中點一下就放開：不會過一陣子才噴', !n.glide && !n.boostReq);
}
{ // 失衡、騎槍
  let m = mk(); go(m, 0.5, { mz: 1, press: true, hold: true }); stagger(m, 999, 0, 1);
  check('失衡：推進停掉、也不滑', !m.glide && !m.sliding);
  go(m, 1.5, { mz: 1, hold: true }); check('　恢復後還按著也要重新按', !m.glide);
  m = mk({ chips: ['lowCG'] }); check('低重心：滑行極速 −25%', Math.abs(glideSpeed(m) / m.spec.glide.speed - 0.75) < 1e-9);
  m = mk(); const v = glideSpeed(m); m.parts.legs.hp = 0; m.parts.legs.broken = true;
  check('腳壞了：還能滑，但變慢', glideSpeed(m) < v && (go(m, 1, { mz: 1, press: true, hold: true }), sp(m) > m.spec.vmax), `${v.toFixed(1)} → ${glideSpeed(m).toFixed(1)}`);
}
{ // 轉向和慣性
  const m = mk(); go(m, 1, { mz: 1, press: true, hold: true }); go(m, 0.1, { mx: 1, hold: true });
  check('滑行中轉 90°：0.1 秒後大部分還在往原本的方向滑', m.vz > 0.6 * glideSpeed(m) && m.vx > 1, `舊方向 ${m.vz.toFixed(1)}、新方向 ${m.vx.toFixed(1)}`);
  go(m, 1, { mx: 1, hold: true }); check('　之後完全轉過去、速度一樣', Math.abs(m.vz) < 0.1 && m.vx > 0.95 * glideSpeed(m));
  go(m, 0.3, { hold: true }); check('　沒按方向：維持原本的方向', m.vx > 0.95 * glideSpeed(m));
  let top = 0; const n = mk(); go(n, 2, { mz: 1, press: true, hold: true }, () => { top = Math.max(top, sp(n)); });
  check('速度不會超過滑行極速', top <= glideSpeed(n) + 1e-6, `${top.toFixed(2)} / ${glideSpeed(n).toFixed(2)}`);
  const q = mk(); let mx2 = 0; for (let i = 0; i < 8; i++) { go(q, 0.1, { mz: 1, press: true, hold: true }, () => { mx2 = Math.max(mx2, sp(q)); }); go(q, 0.22, { mz: 1 }); }
  check('連點也不會超過滑行極速', mx2 <= glideSpeed(q) + 1e-6, mx2.toFixed(2));
}
{ // 履帶：只能沿車身
  const m = mk({ legs: 'tread' }); let worst = 0;
  go(m, 0.5, { mz: 1, press: true, hold: true }); go(m, 1, { mx: 1, mz: 0.3, hold: true }, () => { const a = Math.sin(m.legYaw), c = Math.cos(m.legYaw); worst = Math.max(worst, -(m.vx * a + m.vz * c)); });
  check('履帶：滑行時車身慢慢轉、不會忽然倒退', worst <= 0.01 && m.legYaw > 0.5, `車身轉了 ${(m.legYaw * DEG).toFixed(0)}°`);
}
{ // 牆
  let m = mk(); m.x = 34; m.z = 0; const hp0 = m.parts.legs.hp + m.parts.torso.hp;
  go(m, 1, { mx: 0.35, mz: 0.94, press: true, hold: true }); go(m, 0.6, { mx: 0.35, mz: 0.94, hold: true });
  check('斜斜擦到牆：沿著牆繼續滑、不受傷', !!m.glide && m.vz > 0.8 * glideSpeed(m) && m.parts.legs.hp + m.parts.torso.hp === hp0 && m.stuckT <= 0, `x = ${m.x.toFixed(2)}、沿牆 ${m.vz.toFixed(1)}`);
  m = mk(); m.x = 40 - m.r - 0.05; m.z = 0; let wallTop = 0;
  go(m, 2, { mx: 0.7, mz: 0.71, press: true, hold: true }, () => { wallTop = Math.max(wallTop, sp(m)); });
  check('斜推著牆不會超過滑行極速', wallTop <= glideSpeed(m) + 1e-6 && m.z > 5, `${wallTop.toFixed(2)} / ${glideSpeed(m).toFixed(2)}`);
  m = mk(); m.x = 32; m.z = 0; const h1 = m.parts.legs.hp + m.parts.torso.hp; let stuck = 0;
  go(m, 1.5, { mx: 1, press: true, hold: true }, () => { stuck = Math.max(stuck, m.stuckT); });
  check('正面撞牆：停下來、卡住、受傷', !m.glide && stuck > 0.1 && m.parts.legs.hp + m.parts.torso.hp < h1, `受傷 ${(h1 - m.parts.legs.hp - m.parts.torso.hp).toFixed(0)}、卡 ${stuck.toFixed(2)} 秒`);
}
{ // 電腦：按一下推一段，距離跟 AI 檢查路線用的一樣
  for (const legs of ['biped', 'reverse', 'tread', 'hover']) for (const t of [null, 0.9]) {
    const m = mk({ legs }); m.isPlayer = false;
    const want = glideLen(m, 0, 1, t), z0 = m.z;
    applyFrame(m, { mx: 0, mz: 1, aimYaw: 0, fire: {}, ready: {}, boost: { x: 0, z: 1, t } }, DT);
    let i = 0, side = 0; for (; i < 400 && (m.glide || m.sliding); i++) { applyFrame(m, { mx: 1, mz: 0, aimYaw: 0, fire: {}, ready: {} }, DT); if (m.glide) side = Math.max(side, Math.abs(m.vx)); }
    const m2 = mk({ legs }); m2.isPlayer = false;
    applyFrame(m2, { mx: 0, mz: 1, aimYaw: 0, fire: {}, ready: {}, boost: { x: 0, z: 1, t } }, DT);
    for (let k = 0; k < 400 && (m2.glide || m2.sliding); k++) applyFrame(m2, { mx: 0, mz: 1, aimYaw: 0, fire: {}, ready: {} }, DT);
    const d = m2.z - z0;
    check(`電腦（${legs}、${t ?? GLIDE.auto} 秒）：方向鎖定，預估的距離夠準`, side < 0.05 && Math.abs(d - want) < 0.8, `走 ${d.toFixed(1)}、預估 ${want.toFixed(1)}`);
  }
  const m = mk({ legs: 'biped' }); driveMech(m, DT, 0, 0, 0); check('沒推進時沒有滑行狀態', !m.glide && !m.sliding);
}
console.log(fail ? `\n${fail} 項失敗` : '\n全部通過');
process.exit(fail ? 1 : 0);
