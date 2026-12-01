// ---------- 拼裝連戰的紀錄存檔 ----------
// 只存 theseus.js recordOf 給的：視角、過了幾關、每一場選的對手、最初和最後的構成（沒有分數、時間）
// 一輪真的結束才存一筆（打完整輪或被擊毀）；中途回主選單、重新開始不存。最新的在最前面，最多 MAX 筆
const KEY = 'bricksalvage.theseus.records', MAX = 50;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const okBuild = b => isObj(b) && Object.values(b).every(p => isObj(p) && typeof p.id === 'string');
const ok = r => isObj(r) && r.v === 1 && Number.isFinite(r.cleared) && okBuild(r.first) && okBuild(r.last) &&
  Array.isArray(r.route) && r.route.every(q => isObj(q) && Number.isFinite(q.stage) && Array.isArray(q.aces) && q.aces.every(n => typeof n === 'string'));
export function loadRecords() {
  try { const L = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(L) ? L.filter(ok).slice(0, MAX) : []; } catch { return []; }
}
// 存得進去 → true。replace：蓋掉最新的那一筆（打完最後一關先存，換好獎勵再更新同一筆）
export function saveRecord(rec, replace = false) {
  try { localStorage.setItem(KEY, JSON.stringify([rec, ...loadRecords().slice(replace ? 1 : 0)].slice(0, MAX))); return true; } catch { return false; }
}
