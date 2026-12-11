// ---------- 設定（畫面） ----------
// 主選單、暫停選單的「設定」打開；分頁「畫面」：品質預設（高 / 中 / 低）+ 每一項各自調，最後是效能面板開關
// 存在 localStorage（bricksalvage.gfx）；模型桌效果沿用 post.js 自己存的（O 鍵也能切）
// 沒列進來的（方塊明暗、碎片、焦痕、迷霧的視線多邊形）幾乎不花效能，就不給關
import { renderer, resize, scene, sun } from './core.js';
import { dioramaOn, setBloom, setDiorama, setMsaa, setTone } from './post.js';
import { setHazeLevel } from './haze.js';
import { setLightsOn } from './lights.js';
import { setHeightFogOn, setSurface } from './fog.js';
import { MAPGEN } from './citygen.js';
import { setPerfPanel } from './perf.js';
import { setGradeOn, setGrain } from './grade.js';
import { padCfg, setPadLayout } from './input.js';
import { LIVE_VIEWS, VIEW_NAMES, setViewMode, setViewSens, setViewSmooth, turning, view, viewLocked } from './camview.js';
import { BAL } from './parts.js';
import { autoCfg, setAuto } from './autolock.js';
import { VOL, setVol } from './audio.js';
import { setCrowd } from './civilians.js';

const KEY = 'bricksalvage.gfx';
// 每一項：選項（值、顯示文字）、說明（花在哪）
const ITEMS = [
  { k: 'scale', name: '解析度', opts: [[1, '100%'], [0.85, '85%'], [0.7, '70%'], [0.5, '50%']], note: '畫面實際算幾成的像素再放大；顯卡吃不消時最有效' },
  { k: 'msaa', name: '反鋸齒', opts: [[4, '4×'], [2, '2×'], [0, '關']], note: '方塊邊緣的鋸齒；倍數越高顯卡越累' },
  { k: 'shadow', name: '陰影', opts: [[2048, '高'], [1024, '中'], [0, '關']], note: '太陽的影子；每幀要從太陽方向多畫一次場景' },
  { k: 'tone', name: '色調映射', opts: [[true, '開'], [false, '關']], note: '火、爆炸、光束亮到溢出也不死白（ACES + AgX）；幾乎不花效能' },
  { k: 'surf', name: '材質細節', opts: [[true, '開'], [false, '關']], note: '地面、岩壁的大片色差、積灰、流痕和方塊邊緣的倒角亮邊；每個像素多算幾次雜訊' },
  { k: 'bloom', name: '泛光', opts: [[true, '開'], [false, '關']], note: '火、爆炸、發光方塊的光暈' },
  { k: 'lights', name: '動態光源', opts: [[true, '開'], [false, '關']], note: '爆炸、砲口、火焰照亮周圍；切換時會頓一下（重新編譯）' },
  { k: 'haze', name: '地面風沙', opts: [[2, '兩層'], [1, '一層'], [0, '關']], note: '貼地飄的薄霧；整個畫面每個像素都要算雜訊' },
  { k: 'hfog', name: '高度霧', opts: [[true, '開'], [false, '關']], note: '坑和下層的霧；幾乎不花效能' },
  { k: 'dio', name: '模型桌效果', opts: [[true, '開'], [false, '關']], note: '四角模糊、暗角、調色（O 鍵也能切）' },
  { k: 'grade', name: '地圖調色', opts: [[true, '開'], [false, '關']], note: '每種地圖一套色調（黃昏偏暖、夜裡偏紫、沙塵暴偏黃）+ 淡淡的暗角；幾乎不花效能' },
  { k: 'grain', name: '膠片顆粒', opts: [[true, '開'], [false, '關']], note: '畫面上一層很細的雜訊顆粒；幾乎不花效能' },
  { k: 'crowd', name: '路人數量', opts: [['flood', '逃難潮'], ['many', '多'], ['few', '少']], note: '城市裡逃難的人車：逃難潮同時最多約 1600 人、一直從建築裡湧出來；人越多越吃 CPU；下一場生效' },
];
const PRESETS = {
  high: { name: '高', v: { scale: 1, msaa: 4, shadow: 2048, tone: true, surf: true, bloom: true, lights: true, haze: 2, hfog: true, dio: true, grade: true, grain: true, crowd: 'flood' } },
  mid: { name: '中', v: { scale: 1, msaa: 2, shadow: 1024, tone: true, surf: true, bloom: true, lights: true, haze: 1, hfog: true, dio: true, grade: true, grain: false, crowd: 'many' } },
  low: { name: '低', v: { scale: 0.7, msaa: 0, shadow: 1024, tone: true, surf: false, bloom: false, lights: false, haze: 0, hfog: true, dio: false, grade: true, grain: false, crowd: 'few' } },
};
const S = { ...PRESETS.high.v, perf: false };
try {
  const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
  // 舊存檔沒有 grade / grain：照它原本對得上的預設補（中 / 低沒有顆粒），對不上就關掉顆粒
  if (!('grain' in saved) || !('grade' in saved)) {
    const base = Object.values(PRESETS).find(P => Object.keys(P.v).every(k => k === 'grade' || k === 'grain' || k === 'dio' || !(k in saved) || saved[k] === P.v[k]));
    if (!('grade' in saved)) saved.grade = base ? base.v.grade : true;
    if (!('grain' in saved)) saved.grain = base ? base.v.grain : false;
  }
  // 2026-12-11 加的「路人數量」：舊存檔照它對得上的預設（高 = 逃難潮、中 = 多、低 = 少），對不上就「多」
  if (!('crowd' in saved)) {
    const base = Object.values(PRESETS).find(P => Object.keys(P.v).every(k => k === 'crowd' || k === 'dio' || !(k in saved) || saved[k] === P.v[k]));
    saved.crowd = base ? base.v.crowd : 'many';
  }
  Object.assign(S, saved);
} catch { /* 讀不到就用預設 */ }
S.dio = dioramaOn();
const save = () => { try { const { dio, ...rest } = S; localStorage.setItem(KEY, JSON.stringify(rest)); } catch { /* 存不了就算了 */ } };

// 戰鬥規則（存在 bricksalvage.rules）：直接改 parts.js 的 BAL，馬上生效；線上模式的規則是伺服器的，不受影響
const RULES_KEY = 'bricksalvage.rules';
try { const r = JSON.parse(localStorage.getItem(RULES_KEY)) ?? {}; for (const k of ['geoHit', 'halfKill', 'longRange', 'threatMarks', 'gore']) if (typeof r[k] === 'boolean') BAL[k] = r[k]; if (r.mapVerSet && Number.isInteger(r.mapVer) && r.mapVer >= 1 && r.mapVer <= MAPGEN.max) MAPGEN.ver = r.mapVer; } catch { /* 用預設 */ }   // 2026-12-07：地圖版本只認自己選過的（以前改任何規則都會順便存下當時的預設 3 → 看不到新版）
let mapVerSet = false; try { mapVerSet = !!JSON.parse(localStorage.getItem(RULES_KEY))?.mapVerSet; } catch { /* 沒有 */ }
function setRule(k, v) { if (k === 'mapVer') { MAPGEN.ver = v; mapVerSet = true; } else BAL[k] = v; try { localStorage.setItem(RULES_KEY, JSON.stringify({ geoHit: BAL.geoHit, halfKill: BAL.halfKill, longRange: BAL.longRange, threatMarks: BAL.threatMarks, gore: BAL.gore, mapVer: MAPGEN.ver, mapVerSet })); } catch { /* 存不了就算了 */ } }

let shadowNow = -1;
function apply(k) {
  const all = !k;
  if (all || k === 'scale') { renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * S.scale); resize(); }
  if (all || k === 'msaa') setMsaa(S.msaa);
  if ((all || k === 'shadow') && shadowNow !== S.shadow) {
    const was = shadowNow > 0, now = S.shadow > 0;
    shadowNow = S.shadow;
    renderer.shadowMap.enabled = now; sun.castShadow = now;
    if (now) { sun.shadow.mapSize.set(S.shadow, S.shadow); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    if (was !== now) scene.traverse(o => { for (const m of [o.material].flat()) if (m) m.needsUpdate = true; });   // 開關陰影：材質要重新編譯
  }
  if (all || k === 'tone') setTone(S.tone !== false);
  if (all || k === 'bloom') setBloom(S.bloom);
  if (all || k === 'lights') setLightsOn(S.lights);
  if (all || k === 'haze') setHazeLevel(S.haze);
  if (all || k === 'hfog') setHeightFogOn(S.hfog);
  if (all || k === 'surf') setSurface(S.surf !== false);
  if (all || k === 'grade') setGradeOn(S.grade !== false);
  if (all || k === 'grain') setGrain(!!S.grain);
  if (all || k === 'crowd') setCrowd(S.crowd);
  if (k === 'dio') setDiorama(S.dio);
  if (all || k === 'perf') setPerfPanel(S.perf);
}
apply();

// ---------- 介面 ----------
const root = document.createElement('div');
root.id = 'settings'; root.className = 'hidden';
root.innerHTML = `<div class="sbox">
  <div class="shead"><b>設定</b><div class="stabs"><button class="on">畫面</button></div></div>
  <div class="sbody"></div>
  <div class="sfoot"><button class="btn primary" id="sDone">完成（Esc）</button></div>
</div>`;
document.body.appendChild(root);
const body = root.querySelector('.sbody');
let onClose = null;

const same = (a, b) => a === b;
function row(name, note, opts, cur, pick) {
  const r = document.createElement('div');
  r.className = 'srow';
  r.innerHTML = `<div class="sl"><b>${name}</b>${note ? `<small>${note}</small>` : ''}</div><div class="seg"></div>`;
  const seg = r.querySelector('.seg');
  for (const [v, label] of opts) {
    const b = document.createElement('button');
    b.textContent = label;
    if (same(v, cur)) b.className = 'on';
    b.onclick = () => { pick(v); render(); };
    seg.appendChild(b);
  }
  body.appendChild(r);
}
function render() {
  S.dio = dioramaOn();
  body.innerHTML = '';
  const preset = Object.keys(PRESETS).find(p => ITEMS.every(it => same(PRESETS[p].v[it.k], S[it.k])));
  row('品質預設', preset ? '' : '自訂', Object.entries(PRESETS).map(([p, P]) => [p, P.name]), preset, p => { Object.assign(S, PRESETS[p].v); apply(); setDiorama(S.dio); save(); });
  const sep = document.createElement('div'); sep.className = 'ssep'; body.appendChild(sep);
  for (const it of ITEMS) row(it.name, it.note, it.opts, S[it.k], v => { S[it.k] = v; apply(it.k); save(); });
  const sep2 = document.createElement('div'); sep2.className = 'ssep'; body.appendChild(sep2);
  row('效能面板', '左上角顯示 FPS、每幀 CPU / GPU 毫秒（60 FPS 的預算是 16.7 ms）', [[true, '顯示'], [false, '隱藏']], S.perf, v => { S.perf = v; apply('perf'); save(); });
  const sep3 = document.createElement('div'); sep3.className = 'ssep'; body.appendChild(sep3);
  if (viewLocked()) row('鏡頭', '這一輪的視角在開始時選好了，打完才能換', [[view.mode, `${VIEW_NAMES[view.mode]}（鎖定中）`]], view.mode, () => {});
  else row('鏡頭', view.mode === 'ac' ? '滑鼠轉向，鏡頭壓低到機體背後、幾乎平視前方；地上的鎖定扇形換成畫面上的 FCS 框' : view.mode === 'turn' ? '滑鼠鎖住：左右轉鏡頭和上半身、上下調瞄準遠近；WASD 照畫面方向走。點一下畫面開始、Esc 暫停並放開滑鼠' : '鏡頭固定朝北，游標指哪打哪', [['fixed', '固定'], ['turn', '滑鼠轉向'], ['ac', '平視追尾']].filter(([v]) => LIVE_VIEWS.includes(v)), view.mode, v => setViewMode(v));
  if (turning()) row('轉向靈敏度', '', [[0.6, '低'], [1, '中'], [1.5, '高'], [2.2, '很高']], view.sens, v => setViewSens(v));
  if (turning()) row('鏡頭緩衝', '鏡頭追上半身時起步和停下都放慢；越高越穩、越有重量感，但反應越慢', [[0, '低'], [1, '中'], [2, '高']], view.smooth, v => setViewSmooth(v));
  const sep4 = document.createElement('div'); sep4.className = 'ssep'; body.appendChild(sep4);
  row('自動鎖定（試玩）', '右手自己追鎖住的敵人（標記變橘色 = 轉不到），軀幹、左手和背部武器照你的視角：滑鼠轉向鎖最靠近畫面中間的、固定鏡頭鎖最靠近游標的。按住 C（手把：按下左搖桿）暫時解除、自己瞄。線上模式不用', [[true, '開'], [false, '關']], autoCfg.on, v => setAuto('on', v));
  if (autoCfg.on) row('自動鎖定的預判', '目標在移動時，右手照武器的彈速補幾成的提前量；越高越準', [[0, '不預判'], [0.3, '30%'], [0.6, '60%'], [1, '100%']], autoCfg.lead, v => setAuto('lead', v));
  row('命中判定', BAL.geoHit ? '照模型：打中哪裡就是哪裡，想打不同部位就換武器（狙擊 / 光束打軀幹、霰彈灑很開、垂直飛彈打頭和背部、火焰 / 燒夷彈打腳）' : '舊判定：整台一個圓，部位照攻擊方向的機率抽', [[true, '照模型'], [false, '舊判定']], BAL.geoHit, v => setRule('geoHit', v));
  row('總耐久過半擊毀', '所有部位的耐久加起來只剩一半就擊毀，不管軀幹還剩多少（敵我都算；雜魚只有一條血不影響）。戰鬥中打開時已經低於一半的，再被打中一下就會擊毀', [[true, '開'], [false, '關']], BAL.halfKill, v => setRule('halfKill', v));
  row('交戰距離（試玩）', BAL.longRange ? '只有拼裝連戰：照真實武器的算法拉長：子彈快 1.5 倍、射程約 2.3 倍（機槍 50 格、狙擊 100 格）、頭部鎖定 3 倍（一樣要看得到）。下一場開始生效' : '只有拼裝連戰：原本的距離（機槍 22 格、頭部鎖定 24～51 格）。下一場開始生效', [[true, '拉長'], [false, '原本']], BAL.longRange, v => setRule('longRange', v));
  row('地圖版本', '只有拼裝連戰的市區 / 野外地圖：1 = 第一版、2 = 第一輪評審後改的、3 = 第二輪評審後改的、4 = 峽谷改成辮狀河谷（其他地圖跟 3 一樣）（同一個種子、不同版本可以比較）。下一場開始生效', Array.from({ length: MAPGEN.max }, (_, i) => [i + 1, `v${i + 1}`]), MAPGEN.ver, v => setRule('mapVer', v));
  row('來襲標記', BAL.threatMarks ? '只有拼裝連戰：追你的飛彈、會打到你的火箭和加農砲彈跟著畫記號 + 幾秒會到；砲擊標落點和倒數；火箭 / 加農砲響一聲、砲擊有來襲警報' : '只有拼裝連戰：不畫（飛彈還是有方向箭頭和警示條）', [[true, '開'], [false, '關']], BAL.threatMarks, v => setRule('threatMarks', v));
  row('血腥效果', BAL.gore ? '市區的路人被打死、踩死、炸死時有血霧、肉塊、殘肢和地上的血跡（都是方塊）' : '路人只會倒下（沒有血和肉塊）', [[true, '開'], [false, '關']], BAL.gore, v => setRule('gore', v));
  const sep5 = document.createElement('div'); sep5.className = 'ssep'; body.appendChild(sep5);
  // 聲音（存在 bricksalvage.audio，audio.js）：主音量乘在全部上面；音效 = 武器、爆炸、腳步、警示；環境音 = 每種地圖的背景聲；音樂 = 選單音樂和勝利 / 敗北的短樂句
  const VOLS = [[0, '關'], [0.25, '25%'], [0.5, '50%'], [0.75, '75%'], [1, '100%']];
  row('主音量', '所有聲音', VOLS, VOL.master, v => setVol('master', v));
  row('音效', '武器、爆炸、腳步、推進、警示音', VOLS, VOL.sfx, v => setVol('sfx', v));
  row('環境音', '每種地圖自己的背景聲（車流、水聲、風、鳥叫…）', VOLS, VOL.amb, v => setVol('amb', v));
  row('音樂', '選單音樂、勝利 / 敗北的短樂句', VOLS, VOL.mus, v => setVol('mus', v));
  row('寫實音效', '武器、爆炸、命中改用真實錄音（Sonniss GDC，sfx/game 有檔案才有效；關掉 = 原本的合成音）', [[true, '開'], [false, '關']], VOL.real, v => setVol('real', v));
  row('選單音樂', '主選單和整備畫面的背景音樂（關掉照樣有勝利 / 敗北的短樂句）', [[true, '開'], [false, '關']], VOL.menuMusic, v => setVol('menuMusic', v));
  const sep6 = document.createElement('div'); sep6.className = 'ssep'; body.appendChild(sep6);
  row('手把按鍵配置', padCfg.layout === 'nintendo' ? 'A（確認 / 互動）在右、B（取消）在下；Y 在左 = 切左邊武器、X 在上 = 切右邊' : 'A（確認 / 互動）在下、B（取消）在右；X 在左 = 切左邊武器、Y 在上 = 切右邊', [['xbox', 'Xbox'], ['nintendo', '任天堂']], padCfg.layout, v => setPadLayout(v));
}
export const settingsOpen = () => !root.classList.contains('hidden');
export function openSettings(then = null) { onClose = then; render(); root.classList.remove('hidden'); }
export function closeSettings() { root.classList.add('hidden'); const f = onClose; onClose = null; f?.(); }
root.querySelector('#sDone').onclick = closeSettings;
addEventListener('keydown', e => { if (e.code === 'KeyO' && settingsOpen()) setTimeout(render); });   // O 鍵切模型桌：面板上的按鈕跟著變
