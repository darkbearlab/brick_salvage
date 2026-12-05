// 魚眼的數學（post.js 的著色器跟 HUD 投影共用）；沒有任何瀏覽器 / 畫面依賴 → 模擬（無頭）也能載入
// ---- 魚眼（2026-12-06，平視追尾的全景駕駛艙感）----
// 畫面座標 d → 取樣 s = d · (1 + k r²) / (1 + k)，r = 到中心的距離（角落 = 1）
// 中間被放大 (1 + k) 倍 → 鏡頭的視角照比例開大（lensFov），中間的東西大小不變
export const LENS = { k: 0.3 };
let lensOn = false;
export const lensActive = () => lensOn;
export function setLens(v) { lensOn = v; }
export function lensFov(fov, on) { return on && LENS.k > 0 ? 2 * Math.atan(Math.tan(fov * Math.PI / 360) * (1 + LENS.k)) * 180 / Math.PI : fov; }
// 投影後的點（NDC，Vector3 / {x, y}）→ 魚眼之後在螢幕上的位置（就地改）：解 r_d (1 + k r_d²) / (1 + k) = r_s
export function lensNdc(v, aspect = innerWidth / innerHeight) {
  if (!lensOn || !(LENS.k > 0)) return v;
  const k = LENS.k, D = Math.sqrt(aspect * aspect + 1), rs = Math.hypot(v.x * aspect, v.y) / D;
  if (rs < 1e-6) return v;
  let rd = rs;
  for (let i = 0; i < 6; i++) rd -= (rd * (1 + k * rd * rd) / (1 + k) - rs) / ((1 + 3 * k * rd * rd) / (1 + k));
  const s = rd / rs; v.x *= s; v.y *= s;
  return v;
}
