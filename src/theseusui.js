// ---------- 拼裝連戰的畫面（規則在 theseus.js、串起來在 main.js）----------
// 一個面板三步：loot 收穫（換裝、放庫存，沒拿的會拆掉）→ prep 整備（修理、補彈藥、庫存）→ pick 選下一場的對手
//   左：身上的部位；中：這個部位可以做什麼；右：整台的數值、庫存、廢料、下一步
// 每次改動都叫 onChange（main.js 重建展示間裡的機體）
import { ARMORS, DMG_TYPES, ROLES, WEAPONS, computeSpec, gruntOf } from './parts.js';
import { TH_TERRAINS, thMapDef, theseusMap } from './blockgen.js';
import { CITY_LIKE, LAYOUT_NAMES, layoutOf } from './citygen.js';
import { FORCES, FORMS, waveUnits } from './thwaves.js';
import { OBJ_KINDS } from './objectives.js';
import { GLIDE } from './mech.js';
import { sfx } from './audio.js';
import { VIEW_NAMES } from './camview.js';
import * as T from './theseus.js';
import { deploy, lastAar, mmss, runAar, veilActive } from './frontend.js';

const $ = id => document.getElementById(id);
const U = { open: false, R: null, phase: 'pick', slot: 'wpnL', got: null, options: [], cb: {}, auto: false, note: '', timer: 0, fixed: false };
export const benchOpen = () => U.open;
export function openBench(R, phase, o = {}) {
  U.open = true; U.R = R; U.phase = phase; U.got = o.got ?? null; U.options = o.options ?? []; U.final = !!o.final; U.cb = o;
  U.auto = !!o.auto; U.fixed = false; U.note = U.auto ? (phase === 'pick' ? '先看兩條路線' : '先看看撿到什麼') : '';
  autoSchedule();
  if (phase === 'offer') U.slot = fitSlot(R.offer[0]);
  else if (phase === 'loot') U.slot = T.ALL_SLOTS.find(s => R.pool.some(it => T.fits(R, s, it) && upgrade(s, it))) ?? T.ALL_SLOTS.find(s => R.pool.some(it => T.fits(R, s, it))) ?? 'wpnL';
  else if (phase === 'prep') U.slot = T.BUILD_SLOTS.filter(s => R.slots[s]).sort((a, b) => R.slots[a].k - R.slots[b].k)[0];
  $('bench').classList.remove('hidden');
  render();
}
export function closeBench() { U.open = false; U.shown = ''; clearTimeout(U.timer); $('bench').classList.add('hidden'); }

const fitSlot = it => T.ALL_SLOTS.find(s => T.fits(U.R, s, it)) ?? 'wpnL';
const pc = v => `${Math.round(100 * v)}%`, n0 = v => Math.round(v);
const hex = c => '#' + (c >>> 0).toString(16).padStart(6, '0').slice(-6);
const upgrade = (slot, it) => { const c = U.R.slots[slot]; return !c || (T.isGear(it) ? false : it.k * T.itemMax(it) > c.k * T.itemMax(c) + 1); };
const origin = it => it.from ? (it.from.name === '備用零件' ? '備用零件' : `來自第 ${it.from.stage} 場的${it.from.name}`) : '原裝';
const hpBar = it => T.isGear(it) || T.isPower(it) ? '' : `<i class="hp${it.k <= 0 ? ' dead' : it.k < 0.35 ? ' low' : ''}"><u style="width:${pc(it.k)}"></u></i>`;
// 一個零件的說明
function lines(it) {
  const D = T.defOf(it), out = [];
  if (T.isGear(it)) return `${D.desc}<br>重 ${D.weight}`;
  if (T.isPower(it)) {
    out.push(it.kind === 'gen' ? `儲備 ${D.cap}・每秒回復 ${D.regen}・重 ${D.weight}` : `推力 ×${D.thrust}・滑行每秒耗能 ${D.drain}（極速 ${Math.round(D.drain * (1 - GLIDE.cruise))}）`);
    out.push(it.k <= 0 ? '<b class="bad">已損毀，修好才能用</b>' : '戰鬥中不會受損');
    return out.join('<br>');
  }
  out.push(it.k <= 0 ? '<b class="bad">已損毀</b>' : `耐久 ${n0(it.k * T.itemMax(it))} / ${n0(T.itemMax(it))}`);
  if (it.a != null) out.push(`彈藥 ${pc(it.a)}`);
  out.push(`<span class="tag" style="--c:${ARMORS[it.armor].css}">${ARMORS[it.armor].name}</span>`);
  if (T.isWeapon(it)) out.push(`<span class="tag" style="--c:${DMG_TYPES[D.type].css}">${DMG_TYPES[D.type].name}</span>`);
  if (T.isWeapon(it) && D.role) out.push(`<span class="tag" style="--c:${ROLES[D.role].css}" title="${ROLES[D.role].tip}">${ROLES[D.role].name}</span> ${ROLES[D.role].tip}`);   // 對什麼目標（parts.js ROLES）
  if (it.kind === 'arm') out.push(`武器負重 ${D.load}`, `瞄準轉速 ${D.aim.turn}・往外 ${D.aim.out}°・往內 ${D.aim.in}°`);
  if (it.kind === 'torso') out.push(`轉速 ${D.turn}・背部負重 ${D.backLoad}`);
  if (it.kind === 'legs') out.push(`極速 ${D.vmax}・加速 ${D.acc}・剎車 ${D.brake}・滑行 ${D.glide.speed}・負重 ${D.maxLoad}`);
  if (it.kind === 'head') out.push(`鎖定 ${D.lockCount} 台・${D.lockRange} 格`);
  if (D.weight != null) out.push(`重 ${D.weight}`);
  return out.join('・');
}
const name = it => `${it.skin ? `<em style="background:${hex(it.skin.accent)}"></em>` : ''}${T.defOf(it).name}`;
function card(it, buttons, tag = '') {
  return `<div class="bcard${it.k <= 0 ? ' dead' : ''}"><div class="bt"><b>${name(it)}</b><span>${tag}</span></div>${hpBar(it)}<small>${lines(it)}<br><q>${origin(it)}</q></small><div class="bb">${buttons.join('')}</div></div>`;
}
const btn = (act, arg, label, ok = true, cls = '') => `<button data-act="${act}" data-arg="${arg}" class="${cls}"${ok ? '' : ' disabled'}>${label}</button>`;
// 裝上去會差多少
function compare(slot, it) {
  const c = U.R.slots[slot];
  if (!c || T.isGear(it)) return c ? '' : '<span class="up">目前是空的</span>';
  if (T.isPower(it)) {
    const A = T.defOf(it), B = T.defOf(c), L = it.kind === 'gen' ? [['儲備', 'cap', 1], ['回復', 'regen', 1], ['重量', 'weight', -1]] : [['推力', 'thrust', 1], ['耗能', 'drain', -1]];
    return L.map(([n, k, good]) => [n, +(A[k] - B[k]).toFixed(2), good]).filter(q => q[1]).map(([n, v, good]) => `<span class="${v * good > 0 ? 'up' : 'down'}">${n} ${v > 0 ? '+' : '−'}${Math.abs(v)}</span>`).join(' ');
  }
  const d = n0(it.k * T.itemMax(it) - c.k * T.itemMax(c));
  return d ? `<span class="${d > 0 ? 'up' : 'down'}">耐久 ${d > 0 ? '+' : '−'}${Math.abs(d)}</span>` : '';
}

function slotsHtml() {
  const R = U.R;
  return T.ALL_SLOTS.map(s => {
    const it = R.slots[s], n = R.pool.filter(x => T.fits(R, s, x)).length + R.stock.filter(x => T.fits(R, s, x)).length;
    return `<button data-act="slot" data-arg="${s}" class="${s === U.slot ? 'on' : ''}"><span>${T.SLOT_LABEL[s]}${n && U.phase !== 'pick' ? `<s>${n}</s>` : ''}</span><small>${it ? `${name(it)}${it.a != null ? `・彈藥 ${pc(it.a)}` : ''}` : '（空）'}</small>${it ? hpBar(it) : ''}</button>`;
  }).join('');
}
// 關卡獎勵的預覽（選路線時）：保底的廢料 + 怎麼拿到零件 + 每個（候選）零件
const REWARD_HINT = { sure: '過關就拿到', draw: '過關時從這 3 個抽 1 個，機率相同', pick: '過關後自己選 1 個' };
function rewardHtml(r) {
  return `<div class="brew"><b>過關獎勵・${T.REWARDS[r.mode].name}</b><span>廢料 ${n0(r.scrap)} ＋ 零件（${REWARD_HINT[r.mode]}）</span>${r.parts.map(p => `<div><u>${T.KIND_LABEL[p.kind]}</u><b>${name(p)}</b>${T.isGear(p) ? '' : `<em>${pc(p.k)}</em>`}<small>${lines(p)}</small></div>`).join('')}</div>`;
}
// 三選一：過關後選一個（旁邊列出現在裝著的來比）
function offerHtml() {
  return `<h4>三選一：選一個零件，其他兩個會消失</h4>` + U.R.offer.map(it => {
    const on = T.ALL_SLOTS.filter(s => T.kindOf(s) === it.kind).map(s => { const c = U.R.slots[s]; return `${T.SLOT_LABEL[s]}：${c ? `${name(c)}${T.isGear(c) ? '' : ` ${pc(c.k)}`}` : '（空）'}`; }).join('・');
    return card(it, [btn('take', it.uid, '拿這個', true, 'primary')], T.KIND_LABEL[it.kind]).replace('</small>', `<br>現在　${on}</small>`);
  }).join('') + btn('skip', '', '都不拿');
}
// 小兵戰的一組：部隊、地形、幾波、會出現的兵種和陣型（各波的方向不會先講）
const powerText = p => `${Math.round(100 * (Number(p) || 0))}%`;   // 0% = 新手、100% = 普通
// 市區（2026-12-07）：照種子抽到的骨架（citygen.js LAYOUTS）寫在名字和說明裡
const cityLayout = map => { const D = thMapDef(map); return D?.city ? layoutOf(D.seed) : null; };
const terrainName = map => { const L = cityLayout(map); return L ? (CITY_LIKE.has(L) ? `市區・${LAYOUT_NAMES[L]}` : LAYOUT_NAMES[L]) : TH_TERRAINS[thMapDef(map)?.terrain] ?? ''; };
const LAYOUT_DESC = { core: '中央大圓環、寬大道和整排大樓', river: '一條河橫過市區，只有三座橋；河邊視野開闊', port: '一邊是海：碼頭、貨櫃堆和倉庫，掩體矮、路寬', oldtown: '沒有大道、巷子窄、街區小；轉角遭遇多', grid: '整齊的棋盤路網，一條大道斜穿過去；路口多、視線長',
  canyon: '辮狀河谷：谷壁打不壞，谷底散著一座座方山，哪裡都繞得過去；兩側的 U 形支谷有隘口通往外面，乾河床和土路貫穿', outskirts: '城市的邊緣：越往一邊房子越矮，最後變成沙漠，只剩公路通出去',
  strip: '一條十六格寬的大道，兩旁是度假村高塔和噴水池；後面是汽車旅館和停車場', forest: '密林裡的道路和空地：密林走不過去也看不穿，路邊的疏林只擋眼睛；有小村、湖和伐木場',
  grove: '草地上一片一片的小樹林，哪裡都繞得過去：樹林中心走不過去也打不穿；外圍的林緣走得進去，躲在裡面敵人看不到你（開火或貼近就會被發現）',
  buried: '被沙漠吞掉的城市：建築半埋、斷頂、傾斜，三成塌成瓦礫，街上堆著沙丘' };
const terrainDesc = map => { const L = cityLayout(map); return L ? `${LAYOUT_DESC[L]}；外圍是空氣牆` : TERRAIN_DESC[thMapDef(map).terrain]; };
const TERRAIN_DESC = { cover: '掩體多，擋視線也擋子彈', chasm: '坑洞多：只擋移動，子彈和視線過得去', mixed: '掩體和坑洞都有', city: '寬馬路和整排大樓；外圍是空氣牆' };
function wavesCard(c, i) {
  const F = FORCES[c.force], G = c.waves.flatMap(w => w.groups), names = [...new Set(G.flatMap(g => g.units))].map(k => `${k.endsWith('*') ? '精英・' : ''}${gruntOf(k).name}`);
  const O = c.obj && OBJ_KINDS[c.obj];   // 市區的目標戰：達成目標就過關，敵人照時間從入口一批一批進來
  return `<div class="bcard foe"><div class="bt"><b>${F.name}・${terrainName(c.map)}${O ? `・${O.name}` : ''}</b><span>強度 ${powerText(c.power)}・${O ? `每批 ${Math.round(waveUnits(c.waves) / G.length * 10) / 10} 台・定時增援` : `${c.waves.length} 波共 ${waveUnits(c.waves)} 台`}</span></div>
    <small>${O ? `目標　${O.desc}<br>` : ''}${F.desc}<br>${terrainDesc(c.map)}<br>兵種　${names.join('、')}${O ? '' : `<br>陣型　${[...new Set(c.waves.map(w => FORMS[w.form].name))].join('、')}`}</small>${rewardHtml(c.reward)}
    <div class="bb">${btn('go', i, '空投', T.canLaunch(U.R), 'primary')}</div></div>`;
}
// 作戰（2026-12-07）：一張地圖上 2～3 個目標，最後一個目標旁邊有王牌
const unitName = k => typeof k === 'string' ? `${k.endsWith('*') ? '精英・' : ''}${gruntOf(k).name}` : k?.name ?? '';
function opCard(c, i) {
  const F = FORCES[c.force], G = c.waves.flatMap(w => w.groups), names = [...new Set(G.flatMap(g => g.units))].map(unitName);
  const steps = c.phases.map((p, k) => `${k + 1}. ${OBJ_KINDS[p.obj].name}`).join('　');
  return `${i ? '' : '<p class="bnote">作戰：同一張地圖連續幾個目標，中間不能整備，地圖上的補給點可以補彈藥和主動裝置；額度＝預期會失去多少耐久（%），額度越高補給點越多、修復信標修越多；目標失敗兩次這一輪就結束</p>'}<div class="bcard foe"><div class="bt"><b>${F.name}・${terrainName(c.map)}</b><span>強度 ${powerText(c.power)}・${c.phases.length} 個目標${c.budget ? `・額度 ${Math.round(c.budget.total)}` : ''}</span></div>
    <small>目標　${steps}<br>王牌　${c.aces.map(p => p.name).join(' ＋ ')}（最後一個目標，打不打隨意；擊毀才拿得到零件）${c.aid ? `<br>支援　補給點 ${c.aid.supplies} 個・修復信標 ${c.aid.beacons.map(h => `${Math.round(h * 100)}%`).join(' ＋ ') || '沒有'}` : ''}<br>${F.desc}<br>${terrainDesc(c.map)}<br>兵種　${names.join('、')}</small>${rewardHtml(c.reward)}
    <div class="bb">${btn('go', i, '空投', T.canLaunch(U.R), 'primary')}</div></div>`;
}
function middleHtml() {
  const R = U.R, s = U.slot, it = R.slots[s];
  if (U.phase === 'pick') return U.options.map((c, i) => c.kind === 'op' ? opCard(c, i) : c.kind === 'waves' ? wavesCard(c, i) : `<p class="bnote">${i ? '' : '王牌戰：除了過關獎勵，還可以拿走王牌所有沒壞的零件'}</p><div class="bcard foe"><div class="bt"><b>${c.aces.map(p => p.name).join(' ＋ ')}</b><span>${{ easy: '新手', normal: '普通', hard: '強敵' }[c.diff]}・雜魚 ${c.grunts.length} 台</span></div>${
    c.aces.map(p => `<small>${['armL', 'armR', 'backL', 'backR'].filter(k => p[k]).map(k => `<span class="tag" style="--c:${DMG_TYPES[WEAPONS[p[k]].type].css}">${WEAPONS[p[k]].name}</span>`).join(' ')}<br>裝甲　頭 ${ARMORS[p.armor.head].name}・軀幹 ${ARMORS[p.armor.torso].name}・手臂 ${ARMORS[p.armor.arms].name}・腳 ${ARMORS[p.armor.legs].name}<br><q>${p.note ?? ''}</q></small>`).join('')
  }${rewardHtml(c.reward)}<div class="bb">${btn('go', i, '空投', T.canLaunch(R), 'primary')}</div></div>`).join('');
  if (U.phase === 'offer') return offerHtml();
  let h = it ? card(it, [
    ...(U.phase === 'prep' ? prepButtons(s) : []),
    ...(T.isWeapon(it) || T.isGear(it) ? [btn('off', s, '拆下', R.open || T.stockable(it) && R.stock.length < R.cap)] : []),
  ], '裝在身上') : '<p class="bnote">這裡是空的</p>';
  const pool = R.pool.filter(x => T.fits(R, s, x)).sort((a, b) => b.k * T.itemMax(b) - a.k * T.itemMax(a)), stock = R.stock.filter(x => T.fits(R, s, x));
  if (pool.length) h += `<h4>可以換上（沒拿的會拆成廢料）</h4>` + pool.map(x => card(x, [btn('equip', `${s}:${x.uid}`, '裝上', true, 'primary'), ...(T.stockable(x) ? [btn('stock', x.uid, '放庫存', R.stock.length < R.cap)] : [])], `${compare(s, x)}　拆掉 +${n0(T.scrapOf(x))}`)).join('');
  if (stock.length) h += '<h4>庫存</h4>' + stock.map(x => card(x, [btn('equip', `${s}:${x.uid}`, '換上', true, 'primary')], compare(s, x))).join('');
  if (!pool.length && !stock.length && U.phase !== 'pick') h += `<p class="bnote">${U.phase === 'loot' ? '這次沒有拿到可以裝在這裡的' : '庫存裡沒有可以裝在這裡的'}</p>`;
  return h;
}
function prepButtons(s) {
  const R = U.R, q = T.repairQuote(R, s), a = T.refillQuote(R, s), out = [];
  if (q?.revive) out.push(btn('repair', s, `復原到 ${pc(q.to)}（${n0(q.cost)} 廢料，兩倍價格）`, q.ok, 'primary'));
  else if (q) out.push(btn('repair', s, `修到 ${pc(q.ok ? q.to : 1)}（${n0(q.ok ? q.cost : q.full)} 廢料）`, q.ok, 'primary'));
  if (a) out.push(btn('refill', s, `彈藥補到 ${pc(a.ok ? a.to : 1)}（${Math.ceil(a.ok ? a.cost : a.full)} 廢料）`, a.ok));
  return out;
}
function bar(label, v, max, warn) {
  return `<div class="stat"><span>${label}</span><b class="${warn ? 'warn' : ''}">${v}/${max}</b><i><u style="width:${100 * Math.min(1, v / max)}%" class="${warn ? 'warn' : ''}"></u></i></div>`;
}
function infoHtml() {
  const R = U.R, S = computeSpec(T.loadoutOf(R)), sum = T.PART_SLOTS.reduce((a, s) => { const it = R.slots[s]; return it ? [a[0] + it.k * T.itemMax(it), a[1] + T.itemMax(it)] : a; }, [0, 0]);
  const left = T.originalsLeft(R), need = T.needBackup(R), cost = T.capCost(R), pool = T.poolScrap(R);
  let h = `<div class="bscrap">廢料 <b>${n0(R.scrap)}</b>${U.phase === 'loot' && R.pool.length ? `<span>＋沒拿的 ${n0(pool)}</span>` : ''}</div>`;
  if (U.got?.reward) h += `<div class="line">關卡獎勵（${T.REWARDS[U.got.mode].name}）：廢料 +${n0(U.got.reward)}${U.got.drawn ? `・抽到 ${name(U.got.drawn)}` : ''}</div>`;
  if (U.got && !U.got.noDrops) h += `<div class="line">這場：壞掉的部位 +${n0(U.got.junk)}、雜魚 +${n0(U.got.grunts)}</div>`;
  h += `<div class="stat"><span>總耐久</span><b>${n0(sum[0])} / ${n0(sum[1])}</b><i><u style="width:${pc(sum[0] / sum[1])}"></u></i></div><div class="line dim">出擊後被打掉一半（剩 ${n0(sum[0] / 2)}）或軀幹被打爆就會擊毀</div>`;
  h += bar('總重量 / 腳部負重', S.total, S.legs.maxLoad, S.loadK > 1) + bar('手臂負重', S.armW, S.armLoad, S.armOver) + bar('背部負重', S.backW, S.core.backLoad, S.backOver);
  if (S.loadK > 1 || S.armOver || S.backOver) h += `<div class="note warn">${[S.loadK > 1 && '超重：移動變慢', S.armOver && '手臂超重：轉得慢、子彈較散', S.backOver && '背部超重：能量回復變慢'].filter(Boolean).join('<br>')}</div>`;
  h += `<div class="line">極速 <b>${S.vmax.toFixed(1)}</b>　上半身轉速 <b>${S.turn.toFixed(1)}</b></div><div class="line">能量 <b>${S.energyMax}</b>・每秒回復 <b>${S.energyRegen}</b></div><div class="line">${S.boost ? `滑行 <b>${S.glide.speed.toFixed(1)}</b>・每秒耗能 <b>${S.drain}</b>（極速 ${Math.round(S.drain * (1 - GLIDE.cruise))}）` : '<b class="warn">噴射器壞了：不能推進</b>'}</div>`;
  if (R.view) h += `<div class="line">視角 <b>${VIEW_NAMES[R.view]}</b>（這一輪鎖定）</div>`;
  h += `<div class="line">原裝零件 <b>${left}</b> / ${R.originals}</div>${left ? '' : '<div class="ship">最後一個原裝零件也換掉了。這台機體，還是原來那台嗎？</div>'}`;
  h += `<h4>庫存 ${R.stock.length} / ${R.cap}</h4>${R.stock.map(x => `<div class="bstock"><span>${name(x)}${T.isGear(x) ? '' : ` ${pc(x.k)}`}${x.a != null ? `・彈 ${pc(x.a)}` : ''}</span>${btn('junk', x.uid, `拆 +${n0(T.scrapOf(x))}`)}</div>`).join('') || '<div class="line dim">只放武器、晶片和主動裝置；放著不會自己修好</div>'}`;
  if (cost != null && U.phase !== 'pick') h += btn('cap', '', `多一格庫存（${cost} 廢料）`, R.scrap >= cost);
  h += '<div class="bgo">';
  if (U.phase === 'loot') h += U.final ? btn('finish', '', '換好了，看結果', true, 'primary') : btn('close', '', '拆掉沒拿的 → 整備', true, 'primary');
  if (U.phase === 'prep') {
    h += btn('auto', '', '自動整備', T.BUILD_SLOTS.some(s => T.repairQuote(R, s)?.ok || T.refillQuote(R, s)?.ok));
    if (need.length) h += btn('backup', '', `領備用零件（${need.map(n => n === 'legs' ? '腳' : '武器').join('、')}）`, true, 'primary');
    h += btn('next', '', '選下一場路線', T.canLaunch(R), need.length ? '' : 'primary');
    if (!T.canLaunch(R)) h += '<div class="note warn">至少要有一把能用的武器才能出擊</div>';
    else if (R.slots.gen.k <= 0 || R.slots.jet.k <= 0) h += `<div class="note warn">${[R.slots.gen.k <= 0 && '發電機壞了：沒有能量，不能推進、不能用能量武器', R.slots.jet.k <= 0 && '噴射器壞了：不能推進'].filter(Boolean).join('<br>')}</div>`;
    else if (R.slots.legs.k <= 0) h += '<div class="note warn">腳壞了：可以出擊，但會走得很慢</div>';
  }
  if (U.phase === 'pick' && R.stage > 1) h += btn('back', '', '返回整備');
  return h + '</div>';
}
function render() {
  const R = U.R, root = $('bench'), keep = ['bSlots', 'bItems', 'bInfo'].map(id => $(id).scrollTop);
  const steps = [...(U.phase === 'offer' ? [['offer', '選獎勵']] : []), ['loot', '收穫'], ...(U.final ? [] : [['prep', '整備'], ['pick', '選路線']])];
  root.querySelector('.ghead').innerHTML = `<b>第 ${R.stage} 場 / ${T.RULES.stages}</b><span class="bsteps">${steps.map(([k, l]) => `<u class="${k === U.phase ? 'on' : ''}">${l}</u>`).join(' → ')}</span>${U.auto ? `<em class="bauto">自動駕駛：${U.note}</em>` : ''}${btn('autopilot', '', U.auto ? '停止自動駕駛' : '自動駕駛', true, U.auto ? 'on' : '')}`;
  $('bSlots').innerHTML = slotsHtml(); $('bItems').innerHTML = aarBlock() + middleHtml(); $('bInfo').innerHTML = infoHtml();
  // 換步驟（收穫 → 整備 → 選路線）：中間那欄淡入一次；同一步裡按按鈕不重播
  const key = `${R.stage}|${U.phase}`;
  //   重畫是整個換掉 innerHTML（新的元素會照 .bswap 再播一次）→ 播完就拿掉
  if (key !== U.shown) { U.shown = key; const m = $('bItems'); m.classList.add('bswap'); clearTimeout(U.swapT); U.swapT = setTimeout(() => m.classList.remove('bswap'), 450); }
  ['bSlots', 'bItems', 'bInfo'].forEach((id, i) => { $(id).scrollTop = keep[i]; });
}
const find = uid => [...U.R.pool, ...U.R.stock].find(it => it.uid === +uid);
const ACT = {
  slot: a => { U.slot = a; $('bItems').scrollTop = 0; return 'view'; },
  equip: a => { const [s, uid] = a.split(':'); return T.equip(U.R, s, find(uid)); },
  off: a => T.unequip(U.R, a),
  stock: a => T.toStock(U.R, find(a)) && 'view',
  junk: a => T.scrapStock(U.R, find(a)) > 0 && 'view',
  cap: () => T.upgradeCap(U.R) && 'view',
  repair: a => T.repair(U.R, a),
  refill: a => T.refill(U.R, a),
  auto: () => { T.autoFix(U.R); return true; },
  backup: () => { T.giveBackup(U.R); return true; },
  take: a => { const it = T.takeOffer(U.R, a); if (!it) return false; U.phase = 'loot'; U.slot = fitSlot(it); return 'view'; },
  skip: () => { T.takeOffer(U.R, null); U.phase = 'loot'; const it = U.R.pool[0]; U.slot = it ? fitSlot(it) : 'wpnL'; return 'view'; },
  finish: () => { U.cb.onFinish?.(); return null; },
  close: () => { T.closePool(U.R); U.phase = 'prep'; U.slot = T.BUILD_SLOTS.filter(s => U.R.slots[s]).sort((a, b) => U.R.slots[a].k - U.R.slots[b].k)[0]; return 'view'; },
  next: () => { U.cb.onNext?.(); return null; },
  back: () => { U.cb.onBack?.(); return null; },
  // 出擊：遮幕蓋上、簡報卡出來，蓋好地圖才真的開打（frontend.js deploy）
  go: a => { const c = U.options[+a]; if (c) deploy(briefHtml(U.R, c), () => { if (U.open) U.cb.onGo?.(c); }); return null; },
  autopilot: () => { U.auto = !U.auto; U.cb.onAuto?.(U.auto); U.note = U.auto ? '接手' : ''; autoSchedule(); return 'view'; },
};
$('bench').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled || !U.open || veilActive()) return;   // 轉場中（出擊的遮幕）不收
  sfx.click();
  const r = ACT[b.dataset.act]?.(b.dataset.arg);
  if (r === null || !U.open) return;   // 換畫面了
  if (r && r !== 'view') { U.cb.onChange?.(); if (b.dataset.act === 'equip' || b.dataset.act === 'repair') sfx.reload(); }
  render();
});

// ---------- 出擊簡報（2026-12-07，frontend.js deploy 蓋地圖時顯示）：只有區域、目標、敵情、獎勵，不寫故事 ----------
const pad2 = v => String(v).padStart(2, '0');
export function briefHtml(R, c) {
  const waves = c.kind === 'waves', O = waves && c.obj ? OBJ_KINDS[c.obj] : null, r = c.reward;
  const tag = c.kind === 'op' ? 'OPERATION' : O ? O.en : waves ? 'ELIMINATE' : 'ACE';
  let goal, foe;
  if (c.kind === 'op') {
    const F = FORCES[c.force], names = [...new Set(c.waves.flatMap(w => w.groups).flatMap(g => g.units))].map(unitName);
    goal = c.phases.map((p, k) => `${k + 1}. ${OBJ_KINDS[p.obj].name}`).join('<br>') + `<br><small>王牌 ${c.aces.map(p => p.name).join(' ＋ ')}（最後一個目標）</small>`;
    foe = `${F.name}・強度 ${powerText(c.power)}・定時增援<br><small>${names.slice(0, 5).join('、')}${names.length > 5 ? ' 等' : ''}</small>`;
  } else if (waves) {
    const F = FORCES[c.force], G = c.waves.flatMap(w => w.groups), names = [...new Set(G.flatMap(g => g.units))].map(k => `${k.endsWith('*') ? '精英・' : ''}${gruntOf(k).name}`);
    goal = O ? O.name : `殲滅全部敵機・${c.waves.length} 波`;
    foe = `${F.name}・強度 ${powerText(c.power)}・${O ? '定時增援' : `共 ${waveUnits(c.waves)} 台`}<br><small>${names.slice(0, 5).join('、')}${names.length > 5 ? ' 等' : ''}</small>`;
  } else {
    goal = `擊毀王牌 ${c.aces.length} 台`;
    foe = `${c.aces.map(p => p.name).join(' ＋ ')}・${DIFF_NAMES[c.diff] ?? ''}${c.grunts.length ? `・雜魚 ${c.grunts.length} 台` : ''}`;
  }
  const rew = r ? `${T.REWARDS[r.mode].name}・廢料 ${n0(r.scrap)}<br><small>${r.parts.map(p => T.defOf(p).name).join('／')}${r.mode === 'sure' ? '' : r.mode === 'draw' ? '（抽 1）' : '（選 1）'}</small>` : '—';
  return `<div class="bfh"><span>STAGE ${pad2(R.stage)} / ${pad2(T.RULES.stages)}</span><em>${tag}</em></div><b class="bft">作戰簡報</b><i class="bfl"></i>
    ${mapThumb(c.map)}<dl><dt>區域</dt><dd>${terrainName(c.map)}</dd><dt>目標</dt><dd>${goal}</dd><dt>敵情</dt><dd>${foe}</dd><dt>獎勵</dt><dd>${rew}</dd></dl>`;
}

// 簡報的地圖縮圖：建築（灰）、出發點（白）；只畫外形，不畫敵人
function mapThumb(id) {
  const M = theseusMap(id);
  if (!M?.buildings || typeof document === 'undefined') return '';
  const cv = document.createElement('canvas'), S = 3, W = M.W ?? 0, H = M.H ?? 0;
  if (!W || !H) return '';
  cv.width = Math.round(W * S / 2); cv.height = Math.round(H * S / 2);
  const g = cv.getContext('2d'), k = cv.width / W;
  g.fillStyle = '#0d1016'; g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#5a6270';
  for (const b of M.buildings) g.fillRect(b[0] * k, b[1] * k, b[2] * k, b[3] * k);
  const st = M.start;
  if (st) { const x = (st.x + W / 2) * k, y = (st.z + H / 2) * k; g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
  return `<img class="bfmap" src="${cv.toDataURL()}" alt="">`;
}

// ---------- 戰後報告（2026-12-07）：數字是 frontend.js 開場 / 結束各看一次算出來的，只顯示 ----------
const partList = L => L.map(k => T.SLOT_LABEL[k] ?? k).join('、');
function aarHtml(a, title) {
  const kills = a.aces + a.grunts, pct = a.max ? Math.round(100 * a.dmg / a.max) : 0;
  const got = a.gained.map(q => T.defOf(q)?.name ?? q.id);
  return `<div class="baar"><div class="bt"><b>${title}</b><span class="${a.failed ? 'warn' : a.win ? 'up' : 'bad'}">${a.failed ? 'OBJECTIVE FAILED' : a.win ? 'MISSION COMPLETE' : 'UNIT LOST'}</span></div>
    <div class="aarg"><div><u>用時</u><b>${mmss(a.time)}</b></div><div><u>擊毀</u><b>${kills}</b><small>${a.kind === 'ace' || a.aces ? `王牌 ${a.aces}・` : ''}小兵 ${a.grunts}</small></div><div><u>承受傷害</u><b>${n0(a.dmg)}</b><small>總耐久的 ${pct}%</small></div><div><u>彈藥</u><b>${n0(a.shots)}</b><small>發</small></div></div>
    <small>損毀部位　${a.broken.length ? `<b class="bad">${partList(a.broken)}</b>` : '沒有'}</small>
    ${a.win ? `<small>取得零件　${got.length ? got.join('、') : '沒有'}${a.offer ? '　＋三選一' : ''}${a.scrap ? `・廢料 +${n0(a.scrap)}` : ''}</small>` : ''}
    ${a.ammo.length ? `<small>彈藥消耗　${a.ammo.map(q => `${q.name} −${n0(q.used)}（剩 ${pc(q.left)}）`).join('・')}</small>` : ''}</div>`;
}
// 收穫 / 三選一的時候，中間那欄最上面放剛打完那一場的報告
function aarBlock() {
  if (!U.got || (U.phase !== 'loot' && U.phase !== 'offer')) return '';
  const a = lastAar(U.R);
  return a && a.stage === U.R.stage ? aarHtml(a, `戰後報告・第 ${a.stage} 場`) : '';
}
function runHtml(R) {
  const S = runAar(R), a = lastAar(R);
  if (!S?.fights) return '';
  return `${a ? aarHtml(a, `${a.win ? '最後一場' : '敗北的一場'}・第 ${a.stage} 場`) : ''}<div class="baar run"><div class="bt"><b>本輪合計</b><span>出擊 ${S.fights} 場</span></div>
    <div class="aarg"><div><u>總用時</u><b>${mmss(S.time)}</b></div><div><u>擊毀</u><b>${S.aces + S.grunts}</b><small>王牌 ${S.aces}・小兵 ${S.grunts}</small></div><div><u>承受傷害</u><b>${n0(S.dmg)}</b><small>部位損毀 ${S.broken} 次</small></div><div><u>彈藥</u><b>${n0(S.shots)}</b><small>取得零件 ${S.parts}</small></div></div></div>`;
}

// 一輪結束的整理：每個零件從哪裡來
export function summaryHtml(R) {
  const left = T.originalsLeft(R);
  return `${runHtml(R)}<p>擊毀王牌 <b>${R.kills}</b> 台・換了 <b>${R.swaps}</b> 次零件・原裝零件剩 <b>${left}</b> / ${R.originals}</p>${left ? '' : '<p class="ship">這台機體上，已經沒有任何原裝的零件了。它還是原來那台嗎？</p>'}${recordHtml(T.recordOf(R))}`;
}
// 一筆紀錄（結果畫面和過去紀錄共用）：視角、過了幾關、每一場選的對手、每個部位最初 → 最後。內容可能來自存檔，文字一律跳脫
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const DIFF_NAMES = { easy: '新手', normal: '普通', hard: '強敵' };
export const recordTitle = r => `過了 ${esc(r.cleared)} / ${esc(r.stages ?? 5)} 關・${VIEW_NAMES[r.view] ?? '視角不明'}`;
export function recordHtml(r, title = true) {
  const route = r.route.map(q => `<li class="${q.stage <= r.cleared ? 'up' : 'down'}">第 ${esc(q.stage)} 場　${q.kind === 'op' ? `${esc(FORCES[q.force]?.name ?? '作戰')}・${esc(terrainName(q.map))}・${(q.phases ?? []).map(k => esc(OBJ_KINDS[k]?.name ?? k)).join(' → ')}・王牌 ${q.aces.map(esc).join(' ＋ ')}` : q.kind === 'waves' ? `${esc(FORCES[q.force]?.name ?? '小兵')}・${esc(terrainName(q.map))}・${q.obj && OBJ_KINDS[q.obj] ? esc(OBJ_KINDS[q.obj].name) : `${esc(q.waves)} 波`}` : q.aces.map(esc).join(' ＋ ')}（${q.kind !== 'ace' ? `強度 ${powerText(q.power)}` : DIFF_NAMES[q.diff] ?? ''}・雜魚 ${esc(q.grunts ?? 0)} 台）${q.stage <= r.cleared ? '過關' : '敗北'}</li>`).join('');
  const part = (s, p) => p ? esc(T.partName(s, p.id)) : '—';
  const rows = T.ALL_SLOTS.filter(s => r.first[s] || r.last[s]).map(s => `<tr><td>${T.SLOT_LABEL[s]}</td><td>${part(s, r.first[s])}</td><td>${part(s, r.last[s])}</td><td>${r.last[s] ? esc(origin(r.last[s])) : ''}</td></tr>`).join('');
  return `${title ? `<p><b>${recordTitle(r)}</b></p>` : ''}<ol class="broute">${route}</ol><table class="btable"><tr><th>部位</th><th>最初</th><th>最後</th><th>來源</th></tr>${rows}</table>`;
}
export const recordsHtml = L => L.length ? L.map((r, i) => `<details class="brec"><summary>${i + 1}. ${recordTitle(r)}</summary>${recordHtml(r, false)}</details>`).join('') : '<p>還沒有紀錄。打贏最後一關或被擊毀時會存一筆。</p>';

// ---------- 自動駕駛：兩場之間也照電腦的選法一步一步做（每一步停一下、寫出來）----------
// 選法跟模擬（tools/sim/theseus.mjs）一樣：theseus.js bestOffer / nextDress / nextStock / autoFix；路線選第一組
const AUTO_WAIT = 1500;
const WHY = { empty: '原本是空的', ammo: '原本那把沒子彈了', gear: '原本是空的', hp: '剩下的耐久多很多' };
function autoSchedule() {
  clearTimeout(U.timer);
  if (U.open && U.auto) U.timer = setTimeout(autoStep, AUTO_WAIT);
}
function autoDo(act, arg, note) {
  U.note = note;
  const r = ACT[act](arg);
  if (r === null || !U.open) return;
  if (r && r !== 'view') U.cb.onChange?.();
  render();
  autoSchedule();
}
function autoStep() {
  if (!U.open || !U.auto) return;
  const R = U.R, name = it => T.defOf(it).name;
  if (U.phase === 'offer') { const it = T.bestOffer(R); return it ? autoDo('take', it.uid, `三選一：拿${name(it)}（比身上同類最差的那個好最多）`) : autoDo('skip', '', '三選一：都不拿'); }
  if (U.phase === 'loot') {
    const mv = T.nextDress(R);
    if (mv) { U.slot = mv.slot; const cur = R.slots[mv.slot]; return autoDo('equip', `${mv.slot}:${mv.it.uid}`, `${T.SLOT_LABEL[mv.slot]}換上${name(mv.it)}（${WHY[mv.why]}${cur && !T.isGear(cur) ? `：${Math.round(T.worthOf(cur))} → ${Math.round(T.worthOf(mv.it))}` : ''}）`); }
    const st = T.nextStock(R);
    if (st) return autoDo('stock', st.uid, `${name(st)}放進庫存，之後可能用得到`);
    if (U.final) return autoDo('finish', '', '換好了，看結果');
    return autoDo('close', '', `其他的拆成廢料（＋${Math.round(T.poolScrap(R))}）`);
  }
  if (U.phase === 'prep') {
    if (T.needBackup(R).length) return autoDo('backup', '', '沒有能用的腳或武器，又付不起修理：領備用零件');
    if (!U.fixed) { U.fixed = true; const before = R.scrap; T.autoFix(R); U.note = `自動整備：修理、補彈藥，用掉 ${Math.round(before - R.scrap)} 廢料`; U.cb.onChange?.(); render(); return autoSchedule(); }
    return autoDo('next', '', '選下一場');
  }
  if (U.phase === 'pick') { const c = U.options[0]; return c ? autoDo('go', 0, '選第一條路線（電腦不會挑路線，跟模擬一樣一律選第一條）') : null; }
}
