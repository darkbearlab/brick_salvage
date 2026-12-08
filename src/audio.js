// 極簡 WebAudio 合成音效，不需要任何音檔
// 2026-12-07 音效整理：
//   匯流排：音效 / 環境音 / 音樂 各一條 → 主音量 → 壓縮器（防爆音）→ 喇叭；音量存在 localStorage（bricksalvage.audio）
//   遠近：sfx.xxx(p) 多給一個有 x、z 的東西（機體、子彈、{x,z}）→ 照跟玩家的距離變小聲、變悶，左右聲道照鏡頭方向
//   殘響：每種地圖一種空間（市區短殘響 + 樓間回音、峽谷長回音、沙漠 / 城郊幾乎乾的）；遠的聲音殘響比例比較大
//   腳步：照腳下的地面（柏油、沙、碎石、草 / 林地、水邊）換聲音
// 無頭模擬：沒有 AudioContext → ctx 一直是 null，每個函式第一行就回去
let ctx = null, master = null, comp = null, noiseBuf = null;
let sfxBus = null, ambBus = null, musBus = null;
let revIn = null, conv = null, wetG = null, echoD = null, echoFb = null, echoG = null;
let OUT = null;   // tone / noise 現在接到哪（預設音效匯流排；有位置的聲音換成那一聲自己的遠近鏈）

// ---------- 音量（設定 → 聲音）----------
const VKEY = 'bricksalvage.audio';
export const VOL = { master: 1, sfx: 1, amb: 1, mus: 0.75, menuMusic: true, real: true };   // real：寫實音效（錄音取樣，sfx/game；沒有檔案就自動用合成音）
try { const v = JSON.parse(globalThis.localStorage?.getItem(VKEY) ?? 'null'); if (v) for (const k in VOL) if (typeof v[k] === typeof VOL[k]) VOL[k] = typeof v[k] === 'number' ? (Number.isFinite(v[k]) ? Math.max(0, Math.min(1, v[k])) : VOL[k]) : v[k]; } catch { /* 用預設 */ }
const MASTER_BASE = 0.25;   // 壓縮器會自動補 ~3 dB，所以比原本的 0.35 低，聽起來跟改版前一樣大聲
function applyVol() {
  if (!ctx) return;
  const t = ctx.currentTime;
  master.gain.setTargetAtTime(MASTER_BASE * VOL.master, t, 0.05);
  sfxBus.gain.setTargetAtTime(VOL.sfx, t, 0.05);
  ambBus.gain.setTargetAtTime(VOL.amb, t, 0.05);
  musBus.gain.setTargetAtTime(VOL.mus, t, 0.05);
}
export function setVol(k, v) { VOL[k] = v; applyVol(); try { globalThis.localStorage?.setItem(VKEY, JSON.stringify(VOL)); } catch { /* 存不了就算了 */ } }

// 給 ambience.js / music.js 用
export const actx = () => ctx;
export const buses = () => ({ sfx: sfxBus, amb: ambBus, mus: musBus });
const bufs = {};
// 循環用的噪音：white 白、pink 粉紅、brown 棕（低沉）；4 秒、峰值正規化
export function loopBuf(kind = 'white') {
  if (!ctx) return null;
  if (bufs[kind]) return bufs[kind];
  const n = ctx.sampleRate * 4, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, last = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    let v = w;
    if (kind === 'pink') { b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; v = b0 + b1 + b2 + w * 0.1848; }
    else if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; v = last; }
    d[i] = v; peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < n; i++) d[i] /= peak;
  // 頭尾交叉淡化 50 ms，循環接縫不喀
  const x = Math.floor(ctx.sampleRate * 0.05);
  for (let i = 0; i < x; i++) { const k = i / x; d[n - x + i] = d[n - x + i] * (1 - k) + d[i] * k; }
  return (bufs[kind] = b);
}

export function unlockAudio() {
  if (!ctx) {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC(); } catch { ctx = null; return; }
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.22;
    comp.connect(ctx.destination);
    master = ctx.createGain(); master.connect(comp);
    sfxBus = ctx.createGain(); sfxBus.connect(master);
    ambBus = ctx.createGain(); ambBus.connect(master);
    musBus = ctx.createGain(); musBus.connect(master);
    master.gain.value = MASTER_BASE * VOL.master; sfxBus.gain.value = VOL.sfx; ambBus.gain.value = VOL.amb; musBus.gain.value = VOL.mus;
    OUT = sfxBus;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // 殘響 + 回音（送出量照地圖，setSoundEnv）
    revIn = ctx.createGain();
    wetG = ctx.createGain(); wetG.connect(sfxBus);
    echoD = ctx.createDelay(1.5); echoFb = ctx.createGain(); echoG = ctx.createGain();
    const echoLp = ctx.createBiquadFilter(); echoLp.type = 'lowpass'; echoLp.frequency.value = 1800;
    revIn.connect(echoD); echoD.connect(echoLp); echoLp.connect(echoFb); echoFb.connect(echoD); echoLp.connect(echoG); echoG.connect(sfxBus);
    buildEnv();
    loadBank();
  }
  if (ctx.state === 'suspended') ctx.resume();
}

// ---------- 空間（每種地圖）----------
// ir = 殘響長度（秒）、dark = 殘響多悶、wet = 殘響量、echo = 回音（秒、回授、音量）
const ENVS = {
  arena: { ir: 0.8, dark: 0.5, wet: 0.14, echo: [0.2, 0.15, 0.05] },
  core: { ir: 1.3, dark: 0.45, wet: 0.32, echo: [0.17, 0.25, 0.13] },
  grid: { ir: 1.2, dark: 0.45, wet: 0.3, echo: [0.21, 0.22, 0.12] },
  oldtown: { ir: 1.5, dark: 0.4, wet: 0.4, echo: [0.13, 0.28, 0.14] },
  river: { ir: 1.3, dark: 0.5, wet: 0.26, echo: [0.42, 0.22, 0.14] },
  port: { ir: 1.4, dark: 0.5, wet: 0.26, echo: [0.38, 0.25, 0.15] },
  strip: { ir: 1.2, dark: 0.45, wet: 0.3, echo: [0.24, 0.2, 0.11] },
  outskirts: { ir: 0.6, dark: 0.6, wet: 0.1, echo: [0.3, 0.1, 0.03] },
  buried: { ir: 0.8, dark: 0.7, wet: 0.14, echo: [0.26, 0.12, 0.05] },
  canyon: { ir: 2.3, dark: 0.55, wet: 0.3, echo: [0.55, 0.4, 0.32] },
  forest: { ir: 1.0, dark: 0.75, wet: 0.26, echo: [0.15, 0.1, 0.04] },
  grove: { ir: 1.0, dark: 0.7, wet: 0.24, echo: [0.15, 0.1, 0.04] },
};
let envKey = 'arena', ground = null;
export function setSoundEnv(map) {
  envKey = map?.layout && ENVS[map.layout] ? map.layout : 'arena';
  ground = map?.ground && map.W && map.H ? { g: map.ground, W: map.W, H: map.H } : null;
  buildEnv();
}
function buildEnv() {
  if (!ctx) return;
  const E = ENVS[envKey], sr = ctx.sampleRate, n = Math.floor(sr * E.ir), b = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch); let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, w = Math.random() * 2 - 1;
      lp += (w - lp) * (1 - E.dark * (0.6 + 0.4 * t));   // 越後面越悶
      d[i] = lp * Math.pow(1 - t, 2.4) * (i < sr * 0.008 ? i / (sr * 0.008) : 1);
    }
  }
  const old = conv;
  conv = ctx.createConvolver(); conv.buffer = b;
  revIn.connect(conv); conv.connect(wetG);
  if (old) { try { revIn.disconnect(old); } catch { /* 已經斷了 */ } setTimeout(() => { try { old.disconnect(); } catch { /* 已經斷了 */ } }, 3000); }
  const t = ctx.currentTime;
  wetG.gain.setTargetAtTime(E.wet, t, 0.2);
  echoD.delayTime.setTargetAtTime(E.echo[0], t, 0.05);
  echoFb.gain.setTargetAtTime(E.echo[1], t, 0.05);
  echoG.gain.setTargetAtTime(E.echo[2], t, 0.2);
}

// ---------- 聽的位置（每幀 soundscape.js audioTick）----------
let LX = 0, LZ = 0, RX = 1, RZ = 0;
export function setListener(x, z, rx, rz) { LX = x; LZ = z; if (rx != null) { const l = Math.hypot(rx, rz) || 1; RX = rx / l; RZ = rz / l; } }
const REF = 13;   // 13 格外開始明顯變小聲
let lastP = null, lastT = -1, lastCh = null;
// 有位置的聲音：自己一條 gain → 低通 → 左右 → 音效匯流排，另外送一點到殘響；太遠（聽不到）回 'skip'
function spatial(p, k) {
  const t = ctx.currentTime;
  if (p === lastP && t === lastT && lastCh) return lastCh;   // 同一幀同一台的好幾聲共用一條
  const dx = p.x - LX, dz = p.z - LZ, d = Math.hypot(dx, dz);
  const g = 1 / (1 + Math.pow(Math.max(0, d - 2) / REF, 1.5));
  if (g * k < 0.02) return 'skip';
  const gain = ctx.createGain(), lp = ctx.createBiquadFilter(), send = ctx.createGain();
  gain.gain.value = g;
  lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = Math.max(700, 18000 * Math.exp(-d / 22));
  send.gain.value = Math.min(0.9, 0.3 + d / 45);
  let tail = lp;
  if (ctx.createStereoPanner && d > 1.5) { const pan = ctx.createStereoPanner(); pan.pan.value = Math.max(-0.75, Math.min(0.75, (dx * RX + dz * RZ) / d * 0.75)); lp.connect(pan); tail = pan; }
  gain.connect(lp); tail.connect(sfxBus); gain.connect(send); send.connect(revIn);
  setTimeout(() => { try { gain.disconnect(); } catch { /* 已經斷了 */ } }, 4000);   // 一聲最長 1.5 秒 + 殘響
  lastP = p; lastT = t; lastCh = gain;
  return gain;
}
// 包一聲有位置的音效：p 沒給（舊的呼叫）= 跟以前一樣直接出聲（乾的，不送殘響）
function at(p, fn, k = 1) {
  if (!ctx) return;
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) { fn(); return; }
  const ch = spatial(p, k);
  if (ch === 'skip') return;
  const prev = OUT; OUT = ch;
  try { fn(); } finally { OUT = prev; }
}

function tone(type, f0, f1, dur, vol, delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(OUT);
  o.start(t); o.stop(t + dur);
}

function noise(dur, vol, freq, q = 1, delay = 0, type = 'bandpass') {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf;
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(OUT);
  s.start(t, Math.random() * 0.2); s.stop(t + dur);
}
// 大爆炸的低頻：正弦從 f0 掉到 f1，慢慢起來一點（不喀）
function sub(f0, f1, dur, vol) {
  if (!ctx) return;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(1e-4, vol || 0), t + 0.012); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(OUT); o.start(t); o.stop(t + dur);
}
// 爆炸的隆隆尾巴：低通的噪音慢慢退
function rumble(dur, vol, freq = 140) {
  if (!ctx) return;
  const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = loopBuf('brown'); f.type = 'lowpass'; f.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(1e-4, vol || 0), t + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(OUT); s.start(t, Math.random() * 3); s.stop(t + dur);
}

// ---------- 寫實音效（2026-12-08）：Sonniss GDC 錄音切出來的取樣 ----------
// tools/audio/cut.py 切好、--bank 放到 sfx/game/（只在本機，不進 git）；bank.json = 每個事件幾個變化版本 + 整體增益 dB
// 載不到（沒檔、離線包沒附）→ BANK 空的，每一聲照舊用合成；設定「寫實音效」關掉也用合成
const BANK = {}, LASTV = {};
const SAMPLE_K = 0.55;   // 取樣（起音 RMS -14 dBFS）跟合成音的音量對齊
async function loadBank() {
  try {
    const r = await fetch('sfx/game/bank.json', { cache: 'no-cache' });
    if (!r.ok) return;
    const B = await r.json();
    await Promise.all(Object.entries(B).map(async ([ev, E]) => {
      const bufs = (await Promise.all(E.files.map(async f => { try { const a = await (await fetch('sfx/game/' + f)).arrayBuffer(); return await ctx.decodeAudioData(a); } catch { return null; } }))).filter(Boolean);
      if (bufs.length) BANK[ev] = { bufs, g: Math.pow(10, (E.gain ?? 0) / 20) };
    }));
  } catch { /* 沒有取樣：全部用合成 */ }
}
// 放一聲取樣（接到 OUT：有位置的話已經是那一聲的遠近鏈）；回 true = 放了，false = 呼叫的人改用合成
// 變化版本隨機但不連續同一個；音高 ±4% 隨機（rate 再乘上去，大爆炸放慢一點）
function play(ev, vol = 1, rate = 1) {
  const E = VOL.real && BANK[ev];
  if (!E) return false;
  let i = Math.floor(Math.random() * E.bufs.length);
  if (E.bufs.length > 1 && i === LASTV[ev]) i = (i + 1) % E.bufs.length;
  LASTV[ev] = i;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = E.bufs[i]; s.playbackRate.value = rate * (0.96 + Math.random() * 0.08);
  g.gain.value = SAMPLE_K * E.g * vol;
  s.connect(g).connect(OUT); s.start();
  return true;
}
export const hasRealSfx = () => Object.keys(BANK).length > 0;

// 同一類的大聲音（爆炸、坍塌）在 80 ms 裡最多 4 聲：一棟樓塌掉一幀會叫上百聲，疊起來只會爆音、卡音效執行緒
const VOICE = {};
function voice(name, max = 4, win = 80) {
  const now = globalThis.performance?.now?.() ?? Date.now(), v = VOICE[name] ??= { t: -1e9, n: 0 };
  if (now - v.t > win) { v.t = now; v.n = 0; }
  return ++v.n <= max;
}

// ---------- 持續的聲音（滑行噴射、伺服馬達）：一直被呼叫就一直響，停了自己淡掉 ----------
const held = {};
function holdVoice(key, make, set, rel = 0.12) {
  if (!ctx) return;
  const t = ctx.currentTime;
  let v = held[key];
  if (!v) { v = held[key] = make(); v.g.gain.value = 0; }
  set(v, t);
  v.g.gain.cancelScheduledValues(t);
  v.g.gain.setTargetAtTime(v.vol, t, 0.03);
  v.g.gain.setTargetAtTime(0, t + rel, rel * 0.5);
  clearTimeout(v.kill);
  v.kill = setTimeout(() => { for (const n of v.src) try { n.stop(); } catch { /* 已經停了 */ } try { v.g.disconnect(); } catch { /* 已經斷了 */ } delete held[key]; }, 1500);
}

// 腳下的地面 → 腳步聲的種類
const HARD = 'hard', SAND = 'sand', GRAVEL = 'gravel', SOFT = 'soft', WATER = 'water';
const GKIND = [HARD, HARD, SOFT, HARD, HARD, GRAVEL, SOFT, SOFT, HARD, WATER, SAND, GRAVEL, GRAVEL, GRAVEL, SOFT, SOFT];   // 照 citygen.js GROUND 的編號
function surfaceUnder(p) {
  if (!ground || !p) return HARD;
  const c = Math.floor(p.x + ground.W / 2), r = Math.floor(p.z + ground.H / 2);
  const at = (cc, rr) => ground.g[rr]?.[cc];
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (at(c + a, r + b) === 9) return WATER;   // 旁邊一格是水：水邊
  return GKIND[at(c, r)] ?? HARD;
}

export const sfx = {
  autocannon(p) { if (p && !p.isPlayer && !voice('eshot', 6, 60)) return; at(p, () => { if (play('autocannon')) return; tone('square', 700, 160, 0.06, 0.1); noise(0.05, 0.22, 2200, 0.8); noise(0.07, 0.12, 300, 0.7); }); },
  cannon(p) { at(p, () => { if (play('cannon')) return; tone('sawtooth', 160, 35, 0.35, 0.28); noise(0.3, 0.6, 450, 0.5); sub(70, 32, 0.45, 0.16); }, 2); },
  enemyShot(p) { at(p, () => { if (play('enemyShot')) return; tone('sawtooth', 420, 110, 0.1, 0.08); noise(0.06, 0.18, 1400); }); },
  hit(p) { if (!voice('hit', 3, 50)) return; at(p, () => { if (play('hit')) return; tone('square', 320, 90, 0.06, 0.12); noise(0.04, 0.2, 3200); }); },
  armorHit(p) { if (!voice('ahit', 3, 50)) return; at(p, () => { if (play('armorHit')) return; tone('triangle', 1700, 1300, 0.05, 0.08); noise(0.03, 0.12, 6000, 3); }); },
  partBreak(p) { at(p, () => { if (play('partBreak')) return; tone('sawtooth', 220, 40, 0.45, 0.3); noise(0.4, 0.6, 700, 0.6); tone('square', 2400, 1700, 0.08, 0.03); }); },
  // 機體爆炸：中頻爆裂 + 低頻衝擊 + 隆隆尾巴（k = 大小）
  explode(p, k = 1) { if (!Number.isFinite(k) || k <= 0) k = 1; if (!voice('boom')) return; at(p, () => { if (play('explode', Math.min(1.3, k), k > 1.1 ? 0.88 : 1)) return; tone('sawtooth', 120, 25, 0.9, 0.4); noise(0.9, 0.8, 260, 0.4); sub(62, 24, 1.1, 0.3 * Math.min(1.2, k)); rumble(1.6 * Math.min(1.3, k), 0.14, 160); }, 3); },
  blast(p, k = 1) { if (!Number.isFinite(k) || k <= 0) k = 1; if (!voice('boom')) return; at(p, () => { if (play('blast', Math.min(1.3, 0.75 + 0.25 * k), k > 1.2 ? 0.9 : 1)) return; tone('triangle', 140, 30, 0.4, 0.3); noise(0.4, 0.6, 500, 0.5); if (k > 1.1) { sub(58, 26, 0.8, 0.16 * Math.min(1.4, k)); rumble(Math.min(1.6, k), 0.1, 150); } }, 2 * k); },
  // 建築局部被打壞（一塊樓、岩塊碎掉）：有錄音就放碎裂聲，沒有就照舊借爆炸聲
  crumble(p, k = 1) { if (!(VOL.real && BANK.crumble)) return this.blast(p, k); if (!voice('boom')) return; at(p, () => play('crumble', Math.min(1.3, 0.7 + 0.25 * k)), 2 * k); },
  // 建築倒塌（2026-12-08）：有錄音就放倒塌聲，沒有就照舊借爆炸聲
  collapse(p, k = 1) { if (!(VOL.real && BANK.collapse)) return this.blast(p, k); if (!Number.isFinite(k) || k <= 0) k = 1; if (!voice('boom')) return; at(p, () => play('collapse', Math.min(1.3, 0.7 + 0.25 * k), k > 1.4 ? 0.9 : 1), 2 * k); },
  boost() { if (play('boost')) return; noise(0.28, 0.35, 700, 0.6); tone('sawtooth', 90, 180, 0.2, 0.06); noise(0.35, 0.16, 1800, 0.8, 0.03, 'highpass'); sub(90, 45, 0.18, 0.1); },
  // 按住推進：每 0.16 秒呼叫一次 → 接成一條連續的噴射聲（停了自己淡掉）
  glide() {
    // 有錄音（推進滑行的循環段）：一條循環的噴射聲；沒有就照舊合成
    if (VOL.real && BANK.glide) {
      holdVoice('glideR', () => {
        const E = BANK.glide, s = ctx.createBufferSource(), g = ctx.createGain();
        s.buffer = E.bufs[Math.floor(Math.random() * E.bufs.length)]; s.loop = true; s.playbackRate.value = 0.97 + Math.random() * 0.06;
        s.connect(g).connect(sfxBus); s.start(ctx.currentTime, Math.random() * s.buffer.duration);
        return { g, src: [s], vol: SAMPLE_K * E.g };
      }, () => {}, 0.2);
      return;
    }
    holdVoice('glide', () => {
      const s = ctx.createBufferSource(); s.buffer = loopBuf('pink'); s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 0.6;
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 62;
      const lo = ctx.createBiquadFilter(); lo.type = 'lowpass'; lo.frequency.value = 220;
      const og = ctx.createGain(); og.gain.value = 0.25;
      const g = ctx.createGain();
      s.connect(f).connect(g); o.connect(lo).connect(og).connect(g); g.connect(sfxBus);
      s.start(ctx.currentTime, Math.random() * 3); o.start();
      return { g, src: [s, o], f, o, vol: 0.13 };
    }, (v, t) => { v.f.frequency.setTargetAtTime(600 + Math.random() * 120, t, 0.1); v.o.frequency.setTargetAtTime(58 + Math.random() * 8, t, 0.1); }, 0.2);
  },
  // 近迫機砲（2026-12-07）：每秒 75 發的轉管機砲連成一條「布——」：低頻方波（射速）+ 帶通雜訊；開火時每幀呼叫，停了自己淡掉
  ciws() {
    holdVoice('ciws', () => {
      const s = ctx.createBufferSource(); s.buffer = loopBuf('pink'); s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.8;
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 75;
      const lo = ctx.createBiquadFilter(); lo.type = 'lowpass'; lo.frequency.value = 600;
      const og = ctx.createGain(); og.gain.value = 0.5;
      const g = ctx.createGain();
      s.connect(f).connect(g); o.connect(lo).connect(og).connect(g); g.connect(sfxBus);
      s.start(ctx.currentTime, Math.random() * 3); o.start();
      return { g, src: [s, o], f, o, vol: 0.12 };
    }, (v, t) => { v.o.frequency.setTargetAtTime(73 + Math.random() * 4, t, 0.05); }, 0.08);
  },
  crash(p) { at(p, () => { if (play('crash')) return; tone('triangle', 90, 30, 0.3, 0.3); noise(0.2, 0.5, 380, 0.6); }); },
  // 腳步（2026-12-05）：w = 重量 0～1，越重越低、越響、尾巴越長；加一聲金屬的喀
  // 2026-12-07：p = 那台機體 → 照腳下的地面（柏油 / 沙 / 碎石 / 草和林地 / 水邊）換聲音
  step(w = 0.5, p = null) {
    if (!ctx) return;
    const s = surfaceUnder(p);
    tone('sine', 62 - w * 22, 26, 0.16 + w * 0.12, (0.1 + w * 0.09) * (s === SAND || s === SOFT ? 0.8 : 1));
    if (s === HARD) { noise(0.09 + w * 0.06, 0.1 + w * 0.08, 340 - w * 120, 0.9); tone('square', 1500 - w * 500, 900, 0.025, 0.012); noise(0.03, 0.03, 4200, 2, 0.01); }
    else if (s === SAND) { noise(0.2 + w * 0.08, 0.09 + w * 0.05, 2600, 0.5, 0, 'highpass'); noise(0.12, 0.08, 500, 0.8); tone('square', 1300 - w * 400, 900, 0.02, 0.006); }
    else if (s === GRAVEL) { noise(0.1 + w * 0.05, 0.1 + w * 0.07, 320, 0.9); for (let i = 0; i < 4; i++) noise(0.025, 0.05, 2200 + Math.random() * 2500, 3, i * 0.022 + Math.random() * 0.015); }
    else if (s === SOFT) { noise(0.1 + w * 0.05, 0.08 + w * 0.06, 260, 0.9); noise(0.18, 0.06, 3200, 0.7); if (Math.random() < 0.35) noise(0.02, 0.05, 1800, 4, 0.03); }
    else { noise(0.1, 0.08 + w * 0.06, 320, 0.9); noise(0.32, 0.12, 1100, 0.6, 0.02); tone('sine', 700, 260, 0.12, 0.02, 0.05); tone('sine', 900, 380, 0.09, 0.015, 0.11); }
  },
  // 上半身轉動的伺服馬達：r = 轉速 0～1、w = 重量；一直被呼叫就是一條連續的嗚嗚聲，音高跟轉速走
  servo(r = 0.5, w = 0.5) {
    holdVoice('servo', () => {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const o2 = ctx.createOscillator(); o2.type = 'square';
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3; f.frequency.value = 900;
      const s = ctx.createBufferSource(); s.buffer = loopBuf('white'); s.loop = true;
      const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.Q.value = 4; nf.frequency.value = 1600;
      const ng = ctx.createGain(); ng.gain.value = 0.5;
      const g = ctx.createGain(), og2 = ctx.createGain(); og2.gain.value = 0.3;
      o.connect(f); o2.connect(og2).connect(f); f.connect(g); s.connect(nf).connect(ng).connect(g); g.connect(sfxBus);
      o.start(); o2.start(); s.start(ctx.currentTime, Math.random() * 3);
      return { g, src: [o, o2, s], o, o2, f, nf, vol: 0 };
    }, (v, t) => {
      const fr = 120 + r * 90 - w * 40;
      v.o.frequency.setTargetAtTime(fr, t, 0.05); v.o2.frequency.setTargetAtTime(fr * 2.01, t, 0.05);
      v.f.frequency.setTargetAtTime(700 + r * 900, t, 0.05); v.nf.frequency.setTargetAtTime(1400 + r * 600, t, 0.05);
      v.vol = 0.02 + r * 0.025;
    }, 0.1);
  },
  crunch(p) { at(p, () => { if (play('crunch', 0.8)) return; tone('square', 260, 70, 0.12, 0.05); noise(0.16, 0.22, 1800, 0.7); noise(0.12, 0.12, 500, 1); }); },   // 踩扁路邊的東西
  land() { if (play('land')) return; tone('triangle', 80, 25, 0.5, 0.35); noise(0.45, 0.6, 300, 0.5); sub(55, 28, 0.5, 0.2); },
  reload() { if (play('reload')) return; tone('square', 600, 300, 0.05, 0.08); noise(0.04, 0.15, 3000, 2); },
  reloadDone() { if (play('reloadDone')) return; tone('square', 300, 800, 0.07, 0.1); noise(0.05, 0.2, 2200, 2); },
  beam(p) { at(p, () => { tone('sine', 1800, 300, 0.18, 0.12); tone('square', 900, 200, 0.12, 0.05); }); },
  // 機槍（玩家）：一發一聲；沒有取樣就用以前的機砲合成音
  mg(p) { if (p && !p.isPlayer && !voice('eshot', 6, 60)) return; at(p, () => { if (play('mg')) return; tone('square', 700, 160, 0.06, 0.1); noise(0.05, 0.22, 2200, 0.8); noise(0.07, 0.12, 300, 0.7); }); },
  // 曲射彈發射（榴彈、迫擊砲、燒夷彈）：沒有取樣就用飛彈的
  lob(p) { at(p, () => { if (play('lob')) return; noise(0.35, 0.3, 1600, 0.7); tone('sawtooth', 200, 600, 0.25, 0.05); }); },
  sniper(p) { if (p && !p.isPlayer && !voice('eshot', 6, 60)) return; at(p, () => { if (play('sniper')) return; tone('sawtooth', 900, 60, 0.3, 0.22); noise(0.25, 0.6, 1800, 0.6); sub(90, 40, 0.25, 0.12); }, 2); },
  shotgun(p) { if (p && !p.isPlayer && !voice('eshot', 6, 60)) return; at(p, () => { if (play('shotgun')) return; tone('square', 300, 60, 0.15, 0.2); noise(0.18, 0.7, 1200, 0.5); }); },
  missile(p) { at(p, () => { if (play('missile')) return; noise(0.35, 0.3, 1600, 0.7); tone('sawtooth', 200, 600, 0.25, 0.05); }); },
  saber() { tone('sine', 300, 900, 0.18, 0.12); noise(0.16, 0.25, 3000, 2); },
  saberHit() { tone('square', 1200, 200, 0.12, 0.14); noise(0.1, 0.4, 2500, 1); },
  lock() { tone('square', 1500, 1500, 0.04, 0.05); },
  lockWarn() { tone('square', 1050, 1050, 0.05, 0.045); },          // 被鎖定中：嗶（越鎖越快）
  lockedWarn() { tone('square', 1350, 1350, 0.06, 0.055); },        // 已被鎖定：高一點的嗶
  missileWarn() { tone('sawtooth', 1600, 1100, 0.09, 0.06); },      // 飛彈追過來
  laserWarn() { tone('triangle', 2300, 1900, 0.035, 0.05); },       // 被雷射照到（狙擊蓄力中）：細的高音顫
  shellWarn() { tone('square', 1900, 2600, 0.05, 0.05); },          // 來襲標記：火箭 / 加農砲朝你飛來（一聲短促上揚）
  incomingWarn() { tone('sine', 740, 740, 0.22, 0.07); tone('sine', 520, 520, 0.3, 0.07, 0.24); },   // 來襲標記：砲擊落在你附近（低沉的兩聲警報，像 C-RAM）
  deploy() { if (play('deploy')) return; tone('square', 220, 520, 0.12, 0.08); noise(0.14, 0.22, 1600, 1.5); },
  stow() { if (play('stow')) return; tone('square', 480, 200, 0.1, 0.07); noise(0.1, 0.18, 1400, 1.5); },
  alarm() { tone('square', 880, 880, 0.16, 0.07); tone('square', 660, 660, 0.2, 0.07, 0.18); },
  warp() { tone('sine', 220, 1800, 1.4, 0.12); tone('triangle', 110, 900, 1.2, 0.06); noise(1.2, 0.18, 4000, 2); },
  flame(p) { at(p, () => { noise(0.16, 0.13, 700, 0.6); tone('sawtooth', 70, 50, 0.12, 0.03); }); },
  click() { tone('triangle', 700, 900, 0.05, 0.1); },
  // 介面（uisound.js）：滑過按鈕的輕點、面板打開的一聲
  hover() { tone('sine', 1900, 2100, 0.025, 0.018); },
  uiOpen() { tone('triangle', 420, 640, 0.09, 0.035); noise(0.1, 0.03, 2600, 1.2); },
};
