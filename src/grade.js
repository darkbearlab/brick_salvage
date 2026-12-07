// ---------- 調色（2026-12-07，畫面打磨）：每種地圖骨架一套色調，post.js 的合成著色器照這裡的值調 ----------
// 沒有任何瀏覽器 / 畫面依賴（模擬也能載入）：sky.js 換天空的時候 setGrade(SKIES[key].grade)，post.js 每幀讀 GRADE
//   lift：暗部往哪個顏色抬（0 = 不動；0.02 已經看得出來）；gamma：中間調（> 1 = 變亮）；gain：亮部乘多少（白平衡）
//   sat：飽和度倍率；vig：暗角強度（0..1，模型桌效果開的時候用它自己的暗角）
export const GRADE_NEUTRAL = { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], sat: 1, vig: 0.22 };
export const GRADE = { ...GRADE_NEUTRAL, on: true, grain: 0 };
export function setGrade(g) {
  const s = g ?? GRADE_NEUTRAL;
  GRADE.lift = s.lift ?? GRADE_NEUTRAL.lift; GRADE.gamma = s.gamma ?? GRADE_NEUTRAL.gamma; GRADE.gain = s.gain ?? GRADE_NEUTRAL.gain;
  GRADE.sat = s.sat ?? 1; GRADE.vig = s.vig ?? GRADE_NEUTRAL.vig;
}
// 設定（settings.js）：調色開關、膠片顆粒強度（0 = 關）
export function setGradeOn(v) { GRADE.on = !!v; }
export function setGrain(v) { GRADE.grain = v ? 1 : 0; }
