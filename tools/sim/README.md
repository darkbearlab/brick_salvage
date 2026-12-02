# 無頭戰鬥模擬（tools/sim）

不開瀏覽器、不畫畫面，直接用遊戲本身的戰鬥程式（`src/*.js`）跑對戰，固定 60 幀 / 秒，一場 30 秒的戰鬥大約 0.2 秒跑完。給分析戰鬥、調平衡、讓 AI 代理寫電腦 AI 互打用。

## 準備（第一次）
```
cd tools/sim && npm install && cd ../..
```
（只裝 three@0.160.0，跟遊戲用的同版；`node_modules` 和 `out/` 不進 git）

## 跑對戰
```
node --import ./tools/sim/register.mjs tools/sim/duel.mjs --a 突擊型 --b 狙擊型 --n 20 --seed 1
```
- `--a` / `--b`：機體名字（`parts.js` 的 `ENEMY_PRESETS`、`ELITES`），或配裝 JSON 檔的路徑
- `--n` 幾場、`--seed` 種子（同一個種子結果完全一樣）、`--diff` 電腦難度（easy / normal / hard，預設 hard）、`--max` 每場最長幾秒（預設 120，時間到比剩餘耐久比例）
- `--out` 輸出資料夾（預設 `tools/sim/out/<時間>`）、`--quiet` 不印每場
- `--headless`：無頭模式（`src/headless.js`，跟伺服器同一條路：不建方塊模型、建築網格、粒子…，快大約 5 倍）。規則一樣，但少了只為畫面吃的亂數，所以同一個種子的結果跟一般模式不會一模一樣（統計上相近）；每個腳本都能加
- 場地：對戰模式的 64×48 對稱場地，A 在左、B 在右
- 數值：預設是舊數值（遊戲本體）。觀戰模式現在用的新數值（重火力，`src/heavy.js`）要加 `--patch tools/sim/patches/heavy.mjs`（同時換成新觀戰場地 96×72 街區；`--arena old / big` 可以單獨指定場地）

## 靶場（命中判定、武器的部位特性）
```
node --import ./tools/sim/register.mjs tools/sim/hitrange.mjs --headless --w sniper,vmissile,fuel --dist 4,14
```
每把武器打靜止的機體：新判定（照模型，`BAL.geoHit`）和舊判定各打中幾成、打在哪個部位。`--target 配裝名字` 換靶、`--heavy` 用新數值。武器的部位特性在 `parts.js` 的 `HIT_PROF`

## 移動靶（自動鎖定的預判）
```
node --import ./tools/sim/register.mjs tools/sim/leadrange.mjs --headless --dist 6,15,25
```
玩家的右手（`src/armaim.js`，軀幹不動）追鎖定的目標，打橫向移動、隨機換方向的靶，比較預判 0 / 30 / 60 / 100% 的命中率；`--arm light / std / heavy` 換手臂、`--side 度數` 把靶放到軀幹右邊（負 = 左邊）；預設用遠征的新數值，`--old` = 舊數值

## 手臂瞄準
```
node --import ./tools/sim/register.mjs tools/sim/armtest.mjs [--headless]
```
測 `src/armaim.js`（玩家右手自己追目標）：瞄準線、活動範圍、轉速、子彈方向、判定、貼牆。不加 `--headless` 會連動畫一起測。每種手臂的轉速和極限照 `parts.js` `ARMS` 的 `aim` 檢查；追目標和放棄的幾個角度是照標準手臂現在的範圍（右 75°、左 30°）寫的，改了可能要一起改

## 移動手感
```
node --import ./tools/sim/register.mjs tools/sim/moverange.mjs --headless
```
量幾種配裝的起步、急停、反向、轉 90° 和推進，跟 11/06 的兩個早期版本比。改 `LEGS` 的 `acc` / `brake` 或 `mech.js` 的 `START` 時跑一次

## 按住滑行
```
node --import ./tools/sim/register.mjs tools/sim/glidetest.mjs [--headless]
```
先量每種腳的滑行（極速、能量撐多久、放開滑多遠、反向煞車、轉向、輕點一下），再測規則（放開、沒能量、冷卻中按、失衡、履帶、擦牆和撞牆、AI 預估的距離）。改 `LEGS` 的 `glide` 或 `mech.js` 的 `GLIDE` 時跑一次

## 王牌機擊毀的鉤子
```
node --import ./tools/sim/register.mjs tools/sim/hooktest.mjs --headless
```
測 `src/mech.js` 的 `onAceDestroyed`：王牌機（敵我都算）被擊毀時回傳還沒壞的部位。格式和用法寫在 `onAceDestroyed` 上面的說明；改到擊毀流程時跑一次

## 手臂 / 武器 / 軀幹分開的測試
```
node --import ./tools/sim/register.mjs tools/sim/parttest.mjs [--headless]
```
不加 `--headless` 會連模型和動畫一起測（動畫的錯誤只有這樣測得到）。改到部位、武器、盾牌、動畫時兩種都跑一次

## 拼裝連戰
```
node --import ./tools/sim/register.mjs tools/sim/theseus.mjs --headless --test        # 規則測試
node --import ./tools/sim/register.mjs tools/sim/theseus.mjs --headless --runs 120    # 電腦自動打整輪
```
用真的規則（`src/theseus.js`）和真的戰鬥，看每一場的勝率、整備前後的耐久、廢料、換了幾個零件、原裝剩幾個；`--keep` / `--junk` / `--revive` / `--grunt`（只影響王牌戰的雜魚）可以試不同的廢料數值；`--power 0,0.05,…` 可以試每一場小兵戰的強度，`--brief` 只印一行（各場勝率和耐久）。電腦不會為了零件改變打法，也沒有自動鎖定，只能當參考

## 新舊規格對比
```
node --import ./tools/sim/register.mjs tools/sim/specab.mjs --headless --ace pilot --foe old --n 10 --seed 101
# 滑行耗能的實驗：--cruise 0.5 到極速時少一半、--drainK 0.75 全部 ×0.75（--log 會多記滑行秒數、平均速度、平均能量）
```
規則跟觀戰的「王牌 vs 雜魚包」一樣。`--ace`：`old` 舊規格、`new` 現在的、`pilot` 現在的規格加新駕駛、`accel` / `glide` 只換起步剎車 / 只換推進；`--foe` 是敵人的移動規格；`--lo` 是王牌配裝；其他選項看檔案開頭
- 改到 `src/legacy.js` 或移動、推進、AI 的程式，要重新確認舊規格有沒有還原：把這個檔案放進 `fca11e3` 的 `tools/sim`，兩邊都跑 `--ace old --foe old --check --n 2`，再加 `--lo 王牌` 跑一次，輸出要完全一樣（60 + 180 場）
- 部位規則和戰鬥紀錄：`--parts split|merged|wpn2|wpn4|keepguns`、`--half`、`--log`；`merged` 跟拆分前（`9c723f1`）逐場一樣（兩邊都加 `--reseed`）。結果在 [docs/PART_BREAK_CHECK.md](../../docs/PART_BREAK_CHECK.md)
- 調駕駛和驗證要用不同的種子：試過很多組設定之後，最高的通常有運氣成分

## 關卡資料
```
node --import ./tools/sim/register.mjs tools/sim/stagelab.mjs --headless --exp base
node --import ./tools/sim/register.mjs tools/sim/stagelab.mjs --headless --exp custom --file tools/sim/stage_candidates.json --n 100 --seed 101
```
分開量波數、台數、強度、陣型、地形、小隊、王牌和零件的影響（`--exp` 有哪些看檔案開頭）；`custom` 是自己寫的候選關卡。每場都是滿耐久的開場機（`part` 會換一個零件），損傷不會累積，所以不能代替 `theseus.mjs` 的完整流程。結果整理在 [docs/STAGE_PROPOSAL.md](../../docs/STAGE_PROPOSAL.md)

## 換電腦的大腦
`--brainA` / `--brainB`：`src/brains/` 裡的名字或 .js 路徑（沒給 = 遊戲內建 AI）。怎麼寫大腦見 [BRAINS.md](BRAINS.md)。

## 看結果
```
node tools/sim/report.mjs <輸出資料夾>        # 總結 + 每場一行
node tools/sim/report.mjs <輸出資料夾> 3      # 第 3 場的完整時間線
```
- `summary.json`：每場的整理（`analyze.mjs` 的 `summarize`）+ 總結（`aggregate`）
- `battle-N.jsonl`：一行一個事件；事件種類見 `src/combatlog.js` 開頭的說明
  - 每 0.25 秒一筆 `state`：雙方位置、速度、上半身角度、能量、各部位耐久、各掛點彈藥、距離

## 怎麼運作
- `register.mjs`：先裝 `shim.mjs`（最小的假 document / window / canvas / localStorage），再掛 `hooks.mjs`（`three` 指到這裡的 node_modules；`core.js` 的 WebGLRenderer 換成假的）；有 `--headless` 就先設 `globalThis.__HEADLESS__`
- 無頭模式（`src/core.js` 的 `HEADLESS`）：遊戲規則只有一份，畫面的部分在無頭時直接跳過 —— 機體 = `model.js` 的 `buildMechBody`（只有骨架群組、槍口 / 掛點 / 核心從零件資料算，跟模型一樣）、建築方塊第一次被打到才建（`buildings.js` 的 `ensureVox`）、特效 / 子彈 / 光環換成共用的 `VOID`；不需要假的瀏覽器環境
- 戰鬥紀錄（`src/combatlog.js`）平常關著；`duel.mjs` 開著跑，所有扣血都經過 `damagePart`，攻擊者用 `att(攻擊者, 武器, fn)` 標記
- 每場用自己的種子取代 `Math.random`，所以可重現
