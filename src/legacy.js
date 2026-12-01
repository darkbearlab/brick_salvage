// ---------- 舊規格（2026-12-01 分出專案時的移動）：一台一台套用，拿來跟現在的規格比 ----------
// useLegacy(m)：這台改回當時的起步 / 剎車 / 出力曲線和短衝（按一下噴 0.22 秒，耗能 30）；其他機體不變。生出來之後馬上呼叫
// 只改移動和推進：武器、耐久、裝甲本來就一樣；發電機 / 噴射器當時還沒有 → 用標準款（儲備 100、回復 28，跟當時一樣）
// 還原得對不對：tools/sim/specab.mjs --check（跟分出專案時的程式碼 fca11e3 逐場比，要完全一樣）
// 菁英（有自己的 acc / boost）：移動本來就沒改，只換回當時的出力曲線和短衝
export const OLD_LEGS = {
  biped: { acc: 11, boost: 1 }, reverse: { acc: 13, boost: 1.3 }, tread: { acc: 9, boost: 0.6 }, strider: { acc: 12, boost: 1.15 }, hover: { acc: 7, boost: 1.2 },
};
export const OLD_BOOST = { cost: 30, dv: 9, push: 18, time: 0.22, cd: 0.35, burn: 1.5 };
// what：move 只換起步 / 剎車、boost 只換短衝（拆開來看各自的影響）；預設兩個都換
export function useLegacy(m, { move = true, boost = true } = {}) {
  const O = OLD_LEGS[m.loadout.legs], S = m.spec, hover = S.legs.type === 'hover', E = m.loadout.elite;
  if (boost) { S.oldBoost = E?.boost ?? O.boost * (S.loadK > 1 ? 0.8 : 1) * S.ik; m.legacy = true; }   // m.legacy = 用短衝
  if (!move) return m;
  if (!E?.acc) S.acc = O.acc * S.moveK * S.ik;   // 跟當時的 computeSpec 同一個寫法（運算順序不同會有極小的誤差，打久了整場就不一樣）
  S.old = { brakeK: hover ? 1.3 : 2.2, brakeAdd: hover ? 0.3 : 2.2 - 1 };
  S.start = { start: hover ? 0.7 : 0.5, heavy: 0.25, full: 0.3, fullHeavy: 0.15 };
  return m;
}
