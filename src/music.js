// ---------- 選單音樂 + 結束短樂句（2026-12-07）----------
// 選單音樂：很輕的循環（慢的和弦墊底 + 稀疏的琶音 + 低音），合成的、沒有音檔；設定 → 聲音 可以關
//   用「往前排 0.4 秒」的排程（每幀 tickMusic 補排），不靠 setInterval
// 短樂句 sting：勝利 / 敗北 / 一輪打完，走音樂音量（選單音樂關掉照樣會響）
// 只有瀏覽器會載入（soundscape.js ← main.js）；沒有 AudioContext 時什麼都不做
import { actx, buses } from './audio.js';

const BPM = 76, EIGHTH = 60 / BPM / 2;
const midi = n => 440 * Math.pow(2, (n - 69) / 12);
// D 多利安：Dm9 → B♭maj7 → Fmaj7/A → C(add9)，每個和弦兩小節（16 個八分音符）
const CHORDS = [
  { root: 38, pad: [50, 53, 57, 60, 64], arp: [62, 65, 69, 72, 76, 74] },
  { root: 34, pad: [46, 50, 53, 57, 62], arp: [58, 62, 65, 69, 74, 72] },
  { root: 33, pad: [45, 48, 53, 57, 64], arp: [60, 65, 69, 72, 77, 76] },
  { root: 36, pad: [48, 52, 55, 62, 67], arp: [60, 64, 67, 74, 79, 76] },
];
const ARP = [0, 2, 4, 3, 5, 3, 1, 2];   // 八分音符的琶音型（選 arp 的第幾個）
let fadeG = null, dly = null, on = false, step = 0, nextT = 0;

function setup() {
  const ctx = actx(), B = buses();
  fadeG = ctx.createGain(); fadeG.gain.value = 0; fadeG.connect(B.mus);
  // 琶音的回音（附點八分）
  dly = ctx.createDelay(1); dly.delayTime.value = EIGHTH * 1.5;
  const fb = ctx.createGain(); fb.gain.value = 0.32;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
  const wet = ctx.createGain(); wet.gain.value = 0.35;
  dly.connect(lp).connect(fb).connect(dly); lp.connect(wet).connect(fadeG);
}
function note(out, type, f, t, dur, vol, att, cut = 0, send = null) {
  const ctx = actx(), o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let src = o;
  if (cut) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cut; o.connect(lp); src = lp; }
  src.connect(g); g.connect(out); if (send) g.connect(send);
  o.start(t); o.stop(t + dur + 0.05);
  return o;
}
function schedule(t) {
  const bar = Math.floor(step / 16) % CHORDS.length, C = CHORDS[bar], i = step % 16;
  if (i === 0) {
    const len = EIGHTH * 16 + 1.2;
    for (const n of C.pad) { note(fadeG, 'triangle', midi(n), t, len, 0.016, 1.6, 900); const d = note(fadeG, 'sawtooth', midi(n), t, len, 0.006, 2.2, 700); d.detune.value = 7; }
    note(fadeG, 'sine', midi(C.root), t, EIGHTH * 7, 0.06, 0.05);
  }
  if (i === 8) note(fadeG, 'sine', midi(C.root + 7), t, EIGHTH * 6, 0.04, 0.05);
  // 琶音：第一輪和弦只有一半的音（慢慢進來），偶爾空拍
  const sparse = step < 32 ? 0.55 : 0.25;
  if (Math.random() > sparse) note(fadeG, 'triangle', midi(C.arp[ARP[i % 8]]), t, 0.5, 0.022, 0.008, 0, dly);
}
// 每幀：want = 選單 / 整備畫面而且設定沒關選單音樂
export function tickMusic(want) {
  const ctx = actx();
  if (!ctx) return;
  if (!fadeG) setup();
  const t = ctx.currentTime;
  if (want && !on) { on = true; step = 0; nextT = t + 0.1; fadeG.gain.cancelScheduledValues(t); fadeG.gain.setTargetAtTime(1, t, 0.8); }
  else if (!want && on) { on = false; fadeG.gain.cancelScheduledValues(t); fadeG.gain.setTargetAtTime(0, t, 0.35); }
  if (!on) return;
  if (nextT < t) nextT = t + 0.05;   // 分頁在背景太久：不要一次補排一堆
  while (nextT < t + 0.4) { schedule(nextT); nextT += EIGHTH; step++; }
}

// ---------- 短樂句 ----------
// 銅管感：鋸齒波 + 濾波器從悶到亮
function brass(out, f, t, dur, vol) {
  const ctx = actx(), o = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  o.type = o2.type = 'sawtooth'; o.frequency.value = f; o2.frequency.value = f; o2.detune.value = 8;
  lp.type = 'lowpass'; lp.Q.value = 1;
  lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(2400, t + 0.08); lp.frequency.exponentialRampToValueAtTime(900, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03); g.gain.setValueAtTime(vol, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(lp); o2.connect(lp); lp.connect(g).connect(out);
  o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
}
const STINGS = {
  // 勝利：往上的琶音 + 亮的大和弦
  win(out, t) {
    [62, 66, 69, 74].forEach((n, i) => note(out, 'square', midi(n), t + i * 0.09, 0.25, 0.03, 0.005, 2600));
    for (const n of [50, 62, 66, 69, 74]) brass(out, midi(n), t + 0.38, 1.4, 0.035);
    note(out, 'sine', midi(38), t + 0.38, 1.5, 0.12, 0.02);
  },
  // 敗北：慢慢往下的小調 + 低音嗡
  lose(out, t) {
    [69, 65, 62, 57].forEach((n, i) => note(out, 'triangle', midi(n), t + i * 0.28, 0.6, 0.04, 0.02, 1600));
    for (const n of [50, 53, 57]) brass(out, midi(n), t + 1.1, 2.2, 0.025);
    const d = note(out, 'sawtooth', midi(26), t + 1.1, 2.6, 0.05, 0.3, 200); d.detune.value = -10;
  },
  // 一輪打完：比較長的號角
  run(out, t) {
    [[62, 0, 0.3], [69, 0.3, 0.3], [74, 0.6, 0.6], [70, 1.25, 0.32], [72, 1.57, 0.32]].forEach(([n, d, l]) => brass(out, midi(n), t + d, l, 0.04));
    for (const n of [50, 62, 66, 69, 74, 78]) brass(out, midi(n), t + 1.9, 2.4, 0.03);
    note(out, 'sine', midi(38), t + 1.9, 2.6, 0.14, 0.02);
    [86, 90, 93, 98].forEach((n, i) => note(out, 'triangle', midi(n), t + 1.95 + i * 0.07, 0.6, 0.012, 0.005));
  },
};
export function playSting(kind) {
  const ctx = actx();
  if (!ctx || !STINGS[kind]) return;
  try { STINGS[kind](buses().mus, ctx.currentTime + 0.05); } catch { /* 出錯就不響 */ }
}
