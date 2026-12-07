// ---------- 環境音（2026-12-07）----------
// 每種地圖骨架（citygen.js LAYOUTS）一組：幾條循環的「底」（濾過的噪音 / 低頻嗡聲，用很慢的 LFO 讓它起伏）
// + 隨機間隔的「事件」（遠方車聲、喇叭、海鷗、霧笛、鐘聲、鳥叫、群眾歡呼……）
// 全部合成，沒有音檔；換地圖交叉淡化；主選單 / 整備時淡掉、暫停時壓低（soundscape.js 每幀給 duck）
// 只有瀏覽器會載入（soundscape.js ← main.js）；沒有 AudioContext 時什麼都不做
import { actx, buses, loopBuf } from './audio.js';

const AMB_GAIN = 0.8;   // 整體環境音量（再乘設定的環境音）
let cur = null;          // { key, g, nodes, events: [{ fn, t, lo, hi }] }
let wantKey = null, duck = -1, duckG = null;
const R = (a, b) => a + Math.random() * (b - a);

// ---------- 積木 ----------
// 循環噪音 → 濾波 → 音量；lfo = [每秒幾次, 起伏幾成] 調音量；flfo = [每秒幾次, 幾 Hz] 調濾波頻率
function bed(out, o) {
  const ctx = actx(), t = ctx.currentTime, nodes = [];
  const s = ctx.createBufferSource(); s.buffer = loopBuf(o.buf ?? 'pink'); s.loop = true; s.playbackRate.value = o.rate ?? 1;
  const f = ctx.createBiquadFilter(); f.type = o.type ?? 'lowpass'; f.frequency.value = o.f ?? 800; f.Q.value = o.q ?? 0.7;
  let tail = f;
  if (o.hp) { const h = ctx.createBiquadFilter(); h.type = 'highpass'; h.frequency.value = o.hp; f.connect(h); tail = h; }
  const g = ctx.createGain(); g.gain.value = o.vol;
  if (o.pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = o.pan; tail.connect(p); tail = p; }
  s.connect(f); tail.connect(g); g.connect(out);
  s.start(t, Math.random() * 3.5); nodes.push(s);
  if (o.lfo) nodes.push(lfo(o.lfo[0], o.vol * o.lfo[1], g.gain));
  if (o.flfo) nodes.push(lfo(o.flfo[0], o.flfo[1], f.frequency));
  return nodes;
}
function lfo(rate, depth, param) {
  const ctx = actx(), o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = rate * R(0.8, 1.25); g.gain.value = depth;
  o.connect(g).connect(param); o.start(ctx.currentTime + R(0, 2));
  return o;
}
// 一直響的音（電線嗡聲、霓虹燈）
function drone(out, type, freq, vol, filt = null, mod = null) {
  const ctx = actx(), o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq; g.gain.value = vol;
  let tail = o;
  if (filt) { const f = ctx.createBiquadFilter(); f.type = filt[0]; f.frequency.value = filt[1]; f.Q.value = filt[2] ?? 1; o.connect(f); tail = f; }
  tail.connect(g).connect(out); o.start();
  const nodes = [o];
  if (mod) nodes.push(lfo(mod[0], vol * mod[1], g.gain));
  return Object.assign(nodes, { g });
}
// 一次性的音：t0 秒後開始，從 f0 滑到 f1
function blip(out, type, f0, f1, t0, dur, vol, att = 0.01, filt = null, pan = 0) {
  const ctx = actx(), t = ctx.currentTime + t0, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let tail = o;
  if (filt) { const f = ctx.createBiquadFilter(); f.type = filt[0]; f.frequency.value = filt[1]; f.Q.value = filt[2] ?? 1; o.connect(f); tail = f; }
  if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; tail.connect(p); tail = p; }
  tail.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
}
// 一次性的噪音：包絡 [起來秒數, 持續, 退掉]，濾波頻率可以從 f0 滑到 f1、聲像從 p0 滑到 p1
function whoosh(out, { buf = 'pink', type = 'bandpass', f0 = 400, f1 = f0, q = 1, t0 = 0, a = 0.5, s = 0.5, r = 1, vol = 0.1, p0 = 0, p1 = p0 }) {
  const ctx = actx(), t = ctx.currentTime + t0, dur = a + s + r;
  const src = ctx.createBufferSource(); src.buffer = loopBuf(buf);
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.linearRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.setValueAtTime(vol, t + a + s); g.gain.linearRampToValueAtTime(0.0001, t + dur);
  let tail = f;
  if (ctx.createStereoPanner && (p0 || p1)) { const p = ctx.createStereoPanner(); p.pan.setValueAtTime(p0, t); p.pan.linearRampToValueAtTime(p1, t + dur); f.connect(p); tail = p; }
  src.connect(f); tail.connect(g).connect(out);
  src.start(t, Math.random() * 2); src.stop(t + dur + 0.05);
}

// ---------- 事件 ----------
const side = () => (Math.random() < 0.5 ? -1 : 1);
const EV = {
  // 遠方開過去的車：低沉的胎噪 + 引擎，從一邊到另一邊
  car(out, k = 1) { const s = side(), d = R(3, 6); whoosh(out, { buf: 'brown', type: 'lowpass', f0: 180, f1: 380, q: 0.7, a: d * 0.5, s: 0.2, r: d * 0.5, vol: 0.12 * k, p0: -0.7 * s, p1: 0.7 * s }); blip(out, 'sawtooth', R(55, 75), R(70, 95), 0, d, 0.02 * k, d * 0.45, ['lowpass', 260]); },
  truck(out) { EV.car(out, 1.5); },
  horn(out) { const f = R(350, 460), p = R(-0.6, 0.6); blip(out, 'square', f, f, 0, 0.32, 0.012, 0.02, ['lowpass', 1300], p); blip(out, 'square', f * 1.26, f * 1.26, 0, 0.32, 0.009, 0.02, ['lowpass', 1300], p); if (Math.random() < 0.5) { blip(out, 'square', f, f, 0.45, 0.22, 0.012, 0.02, ['lowpass', 1300], p); blip(out, 'square', f * 1.26, f * 1.26, 0.45, 0.22, 0.009, 0.02, ['lowpass', 1300], p); } },
  // 很遠的警笛：慢慢起伏的高低音
  siren(out) { const ctx = actx(), t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(), m = ctx.createOscillator(), mg = ctx.createGain(); o.type = 'triangle'; o.frequency.value = 820; m.frequency.value = 0.45; mg.gain.value = 180; m.connect(mg).connect(o.frequency); f.type = 'lowpass'; f.frequency.value = 1400; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.008, t + 3); g.gain.linearRampToValueAtTime(0.0001, t + 9); o.connect(f).connect(g).connect(out); o.start(t); m.start(t); o.stop(t + 9.1); m.stop(t + 9.1); },
  // 海鷗：幾聲往下滑的尖叫
  gull(out) { const p = R(-0.8, 0.8), n = 2 + Math.floor(R(0, 3)); for (let i = 0; i < n; i++) { const t0 = i * R(0.28, 0.42), f = R(1500, 1900); blip(out, 'triangle', f, f * 1.35, t0, 0.07, 0.012, 0.01, ['bandpass', 1800, 2], p); blip(out, 'triangle', f * 1.35, f * 0.72, t0 + 0.07, 0.22, 0.014, 0.01, ['bandpass', 1700, 2], p); } },
  // 霧笛：兩個低音一起，長長的
  foghorn(out) { const p = R(-0.5, 0.5); blip(out, 'sawtooth', 98, 96, 0, 3.4, 0.045, 0.6, ['lowpass', 380], p); blip(out, 'sawtooth', 146.8, 144, 0, 3.4, 0.03, 0.6, ['lowpass', 380], p); },
  // 浪打在岸邊（港）
  wave(out) { whoosh(out, { buf: 'pink', type: 'lowpass', f0: 500, f1: 1400, q: 0.5, a: R(1.2, 2), s: 0.3, r: R(1.5, 2.5), vol: 0.1, p0: R(-0.6, 0.6) }); },
  // 鐘聲：不和諧的泛音（像真的鐘）敲幾下
  bell(out) { const base = R(180, 240), n = 3 + Math.floor(R(0, 4)), p = R(-0.5, 0.5); for (let i = 0; i < n; i++) for (const [m, v, d] of [[1, 1, 4], [2, 0.6, 3], [2.4, 0.4, 2.2], [3, 0.35, 1.8], [4.2, 0.2, 1.2], [5.4, 0.12, 0.9]]) blip(out, 'sine', base * m, base * m * 0.998, i * 1.7, d, 0.012 * v, 0.004, null, p); },
  // 風陣：一陣比較大的風
  gust(out, k = 1) { whoosh(out, { buf: 'pink', type: 'bandpass', f0: R(300, 500), f1: R(700, 1100), q: 0.8, a: R(1.5, 3), s: R(0.5, 2), r: R(2, 4), vol: 0.09 * k, p0: R(-0.8, 0.8), p1: R(-0.8, 0.8) }); },
  // 峽谷：老鷹叫
  hawk(out) { const p = R(-0.8, 0.8); blip(out, 'sine', 2600, 2900, 0, 0.12, 0.008, 0.02, null, p); blip(out, 'sine', 2900, 1700, 0.12, 0.9, 0.01, 0.02, null, p); },
  // 碎石滾落：一串小喀喀
  pebbles(out) { const p = R(-0.7, 0.7); for (let i = 0, t0 = 0; i < 6 + R(0, 8); i++, t0 += R(0.04, 0.18)) whoosh(out, { buf: 'white', type: 'bandpass', f0: R(1500, 4000), q: 3, t0, a: 0.003, s: 0.01, r: 0.04, vol: 0.05 * (1 - i / 16), p0: p }); },
  // 招牌 / 鐵皮吱嘎（城郊、沙埋）
  creak(out) { const f = R(160, 260), p = R(-0.7, 0.7); blip(out, 'sawtooth', f, f * R(0.7, 0.9), 0, R(0.8, 1.6), 0.01, 0.3, ['bandpass', 900, 6], p); },
  groan(out) { blip(out, 'sawtooth', R(60, 80), R(40, 55), 0, R(2.5, 4), 0.025, 1, ['bandpass', 240, 5], R(-0.6, 0.6)); },
  // 賭城大道：遠方群眾一陣歡呼、角子機的叮叮聲
  cheer(out) { const p = R(-0.6, 0.6); whoosh(out, { buf: 'pink', type: 'bandpass', f0: 800, f1: 1100, q: 1.2, a: 0.6, s: R(0.8, 1.6), r: 2.2, vol: 0.05, p0: p }); whoosh(out, { buf: 'pink', type: 'bandpass', f0: 2100, f1: 2500, q: 2, a: 0.5, s: 1, r: 1.6, vol: 0.025, p0: p }); },
  slots(out) { const p = R(-0.8, 0.8), sc = [1047, 1175, 1319, 1568, 1760, 2093]; for (let i = 0; i < 6 + R(0, 6); i++) { const f = sc[Math.floor(R(0, sc.length))]; blip(out, 'triangle', f, f, i * 0.08, 0.12, 0.006, 0.005, null, p); } },
  zap(out) { blip(out, 'sawtooth', 120, 120, 0, 0.06, 0.02, 0.003, ['bandpass', 2400, 2]); blip(out, 'sawtooth', 120, 120, 0.1, 0.04, 0.015, 0.003, ['bandpass', 2400, 2]); },
  // 林道：鳥叫（幾聲上下跳的短音）、啄木鳥
  bird(out) { const p = R(-0.9, 0.9), base = R(2400, 3800), n = 3 + Math.floor(R(0, 5)), gap = R(0.08, 0.16); for (let i = 0; i < n; i++) { const f = base * R(0.85, 1.2); blip(out, 'sine', f, f * R(0.8, 1.3), i * gap, gap * 0.8, 0.01, 0.008, null, p); } },
  warble(out) { const p = R(-0.9, 0.9), base = R(1800, 2600); for (let i = 0; i < 2; i++) { blip(out, 'sine', base, base * 1.5, i * 0.5, 0.18, 0.012, 0.02, null, p); blip(out, 'sine', base * 1.5, base * 1.1, i * 0.5 + 0.18, 0.2, 0.01, 0.01, null, p); } },
  peck(out) { const p = R(-0.9, 0.9); for (let i = 0; i < 10 + R(0, 8); i++) whoosh(out, { buf: 'white', type: 'bandpass', f0: 1400, q: 5, t0: i * 0.055, a: 0.002, s: 0.005, r: 0.03, vol: 0.05, p0: p }); },
  // 水：撲通一聲（河）
  plop(out) { const p = R(-0.8, 0.8); blip(out, 'sine', R(500, 800), 220, 0, 0.12, 0.012, 0.005, null, p); },
};

// ---------- 每種地圖的配方 ----------
// beds：(out) => nodes；events：[事件, 最短間隔, 最長間隔]
const RECIPES = {
  arena: { beds: [o => bed(o, { buf: 'brown', f: 420, vol: 0.12, lfo: [0.07, 0.5] })], events: [[o => EV.gust(o, 0.6), 12, 30]] },
  core: {
    beds: [o => bed(o, { buf: 'brown', f: 260, vol: 0.18, lfo: [0.05, 0.3] }), o => bed(o, { buf: 'pink', type: 'bandpass', f: 900, q: 0.6, vol: 0.025, lfo: [0.11, 0.6] }), o => drone(o, 'sine', 60, 0.006), o => drone(o, 'sine', 120, 0.003)],
    events: [[EV.car, 3, 8], [EV.horn, 18, 45], [EV.siren, 50, 110], [o => EV.gust(o, 0.5), 15, 35]],
  },
  grid: {
    beds: [o => bed(o, { buf: 'brown', f: 300, vol: 0.16, lfo: [0.05, 0.3] }), o => bed(o, { buf: 'pink', type: 'bandpass', f: 1100, q: 0.6, vol: 0.02, lfo: [0.09, 0.6] }), o => drone(o, 'sine', 60, 0.005)],
    events: [[EV.car, 2.5, 7], [EV.truck, 12, 30], [EV.horn, 25, 60], [o => EV.gust(o, 0.6), 14, 30]],
  },
  oldtown: {
    beds: [o => bed(o, { buf: 'pink', type: 'bandpass', f: 520, q: 0.9, vol: 0.06, lfo: [0.06, 0.7], flfo: [0.04, 180] }), o => bed(o, { buf: 'brown', f: 200, vol: 0.09, lfo: [0.04, 0.4] })],
    events: [[EV.bell, 35, 80], [EV.gust, 8, 20], [EV.car, 15, 35], [EV.creak, 20, 45]],
  },
  river: {
    beds: [o => bed(o, { buf: 'pink', type: 'bandpass', f: 1300, q: 0.5, hp: 400, vol: 0.06, lfo: [0.17, 0.35], flfo: [0.1, 300] }), o => bed(o, { buf: 'white', type: 'bandpass', f: 3200, q: 0.8, vol: 0.012, lfo: [0.3, 0.6] }), o => bed(o, { buf: 'brown', f: 240, vol: 0.1, lfo: [0.05, 0.3] })],
    events: [[EV.plop, 3, 9], [EV.car, 6, 15], [EV.gull, 25, 60], [EV.horn, 30, 70]],
  },
  port: {
    beds: [o => bed(o, { buf: 'pink', type: 'lowpass', f: 700, vol: 0.12, lfo: [0.11, 0.7] }), o => bed(o, { buf: 'brown', f: 180, vol: 0.12, lfo: [0.04, 0.3] }), o => bed(o, { buf: 'pink', type: 'bandpass', f: 500, q: 0.8, vol: 0.03, lfo: [0.08, 0.7], flfo: [0.05, 150] })],
    events: [[EV.wave, 4, 9], [EV.gull, 8, 22], [EV.foghorn, 40, 90], [o => EV.groan(o), 20, 45], [EV.truck, 15, 35]],
  },
  strip: {
    beds: [o => bed(o, { buf: 'pink', type: 'bandpass', f: 950, q: 0.9, vol: 0.035, lfo: [0.08, 0.5] }), o => bed(o, { buf: 'brown', f: 240, vol: 0.12, lfo: [0.05, 0.3] }), o => drone(o, 'sawtooth', 120, 0.004, ['bandpass', 2400, 2], [3.3, 0.3]), o => drone(o, 'sine', 55, 0.012, null, [2, 1])],
    events: [[EV.cheer, 10, 25], [EV.slots, 6, 16], [EV.zap, 8, 22], [EV.car, 4, 10], [EV.horn, 20, 50]],
  },
  outskirts: {
    beds: [o => bed(o, { buf: 'pink', type: 'bandpass', f: 700, q: 0.6, hp: 250, vol: 0.06, lfo: [0.07, 0.6], flfo: [0.05, 250] }), o => bed(o, { buf: 'white', type: 'highpass', f: 4500, vol: 0.008, lfo: [0.1, 0.8] })],
    events: [[EV.gust, 6, 16], [EV.truck, 18, 40], [EV.creak, 15, 35], [EV.hawk, 40, 90]],
  },
  canyon: {
    beds: [o => bed(o, { buf: 'pink', type: 'bandpass', f: 420, q: 4, vol: 0.06, lfo: [0.05, 0.8], flfo: [0.03, 160] }), o => bed(o, { buf: 'pink', type: 'bandpass', f: 760, q: 6, vol: 0.03, lfo: [0.07, 0.9], flfo: [0.04, 200] }), o => bed(o, { buf: 'brown', f: 220, vol: 0.12, lfo: [0.04, 0.5] })],
    events: [[o => EV.gust(o, 1.3), 7, 18], [EV.hawk, 25, 60], [EV.pebbles, 12, 30]],
  },
  forest: {
    beds: [o => bed(o, { buf: 'pink', type: 'highpass', f: 1800, vol: 0.03, lfo: [0.09, 0.8] }), o => bed(o, { buf: 'brown', f: 260, vol: 0.06, lfo: [0.05, 0.5] }), o => drone(o, 'sine', 4300, 0.0025, null, [0.25, 1])],
    events: [[EV.bird, 2.5, 7], [EV.warble, 6, 16], [EV.peck, 20, 50], [o => EV.gust(o, 0.7), 10, 25]],
  },
  buried: {
    beds: [o => bed(o, { buf: 'white', type: 'bandpass', f: 1800, q: 0.6, vol: 0.035, lfo: [0.13, 0.7], flfo: [0.07, 500] }), o => bed(o, { buf: 'pink', type: 'bandpass', f: 380, q: 1.2, vol: 0.08, lfo: [0.06, 0.6], flfo: [0.04, 120] }), o => bed(o, { buf: 'brown', f: 160, vol: 0.12, lfo: [0.05, 0.4] })],
    events: [[o => EV.gust(o, 1.5), 5, 12], [EV.groan, 18, 40], [EV.creak, 12, 30], [EV.pebbles, 10, 25]],
  },
};
RECIPES.grove = RECIPES.forest;   // 林地（2026-12-07）跟林道同一套環境音

function build(key) {
  const ctx = actx(), B = buses();
  if (!duckG) { duckG = ctx.createGain(); duckG.gain.value = 0; duckG.connect(B.amb); }
  const g = ctx.createGain(); g.gain.value = 0; g.connect(duckG);
  const rc = RECIPES[key] ?? RECIPES.arena, nodes = [];
  for (const b of rc.beds) nodes.push(...b(g));
  g.gain.setTargetAtTime(AMB_GAIN, ctx.currentTime, 0.8);
  return { key, g, nodes, events: rc.events.map(([fn, lo, hi]) => ({ fn, lo, hi, t: R(lo * 0.3, hi * 0.6) })) };
}
function fadeOut(a) {
  const ctx = actx(), t = ctx.currentTime;
  a.g.gain.cancelScheduledValues(t); a.g.gain.setTargetAtTime(0, t, 0.5);
  setTimeout(() => { for (const n of a.nodes) try { n.stop(); } catch { /* 已經停了 */ } try { a.g.disconnect(); } catch { /* 已經斷了 */ } }, 3000);
}

// 換地圖（soundscape.js setAmbience）：key = 骨架名、'arena' = 其他地圖、null = 不要環境音
export function ambienceFor(key) { wantKey = key; }
// 每幀：level = 0（選單）～ 1（在場上），暫停 0.35
export function tickAmbience(dt, level) {
  const ctx = actx();
  if (!ctx) return;
  if ((cur?.key ?? null) !== wantKey) { if (cur) fadeOut(cur); cur = wantKey ? build(wantKey) : null; }
  if (duckG && Math.abs(level - duck) > 0.01) { duck = level; duckG.gain.setTargetAtTime(level, ctx.currentTime, level > 0.5 ? 0.6 : 0.25); }
  if (!cur || level < 0.05) return;
  for (const e of cur.events) if ((e.t -= dt) <= 0) { e.t = R(e.lo, e.hi); try { e.fn(cur.g); } catch { /* 一聲出錯就算了 */ } }
}
