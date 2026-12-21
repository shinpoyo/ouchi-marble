# おうちビーだま大ぼうけん（`ouchi-marble`）試作プロトタイプ 自動プレイ＆実ブラウザ検証レポート

- **検証日**: 2026-12-20
- **対象プロトタイプ**: `D:\idea\builds\ouchi-marble\prototype`
- **参照仕様**: `D:\idea\specs\ouchi-marble\spec.md`（v1）
- **参照設計・仮説**: `D:\idea\builds\ouchi-marble\docs\playtest.md`（H1〜H8）
- **検証方式**:
  1. **実ブラウザ実入力プレイ検証**（Playwright + Chromium WebGL / `vite preview` ローカル配信、4ビューポート、実マウス・実タッチ・実キーボード入力）
  2. **ヘッドレス複数腕前モデル反復シミュレーション検証**（Vitest / 固定シード `20261220`、6モデル × 3コース × 2プリセット＋案4-B比較）
- **コード改変範囲**: ゲーム本体・仕様書・`docs/playtest.md`・バランス数値は一切未変更。検証スクリプト（`scripts/`）と検証成果物（`playtest-artifacts/`）のみ追加。

---

## 0. 要点サマリー（総合判定）

| 観点 | 結果 | 要約 |
|---|---|---|
| ビルド・既存テスト | **PASS** | `npm.cmd test`（34/34 PASS）、`npm.cmd run build`（`tsc --noEmit && vite build` エラー0件） |
| 実ブラウザ操作・完走 | **PASS** | 全3コース開始・しかけ成功・意図的未タップ失敗＆0.50s即復帰・早押し非罰則・4視点切替・めせんリプレイ・即再試行・`localStorage` 復元・スマホ縦3コース実タッチ完走すべて動作。実入力認識率 **54/54（取りこぼし 0件）** |
| コンソール・通信・表記 | **要注意（1件）** | `pageerror`: **0件**、外部通信: **0件**、漢字混入: **0件**。ただし `index.html` の favicon 未設定により毎読込で `/favicon.ico` の **404 `console.error`** が発生（AC1抵触） |
| 4端末レイアウト＆3D視認性 | **要注意（3件）** | 全4端末×全画面で最小タップ領域（`>=56px` / `ぽん！>=76px・92px`）・ボタン重なりゼロ・間隔12px以上・スマホ横中央視界61.6%以上（基準50%以上）を達成。一方で **①タブレット横4:3の `ぜんたい` 視点右端でゴール空き缶が見切れ**、**②リプレイ下部 `もういちど みる` ボタンが幅1102pxに異常伸長**、**③`いま ぽ`/`ん！` 等の語中改行** を検出 |
| カメラ酔い軽減・視界 | **要注意（2件）** | `めせん` 時のビー玉非表示・ロール角 `0.00°`（水車上昇45サンプル最大 `0.00°`）は完璧。ただし **`パッと` 切替モードが `0.00s` 即時切替にならず約0.7s滑空する不具合**、`うしろ` 視点の鉛筆トンネルでの一時遮蔽を検出 |
| バランス仮説（H2〜H4, H8） | **実証済** | `spec-baseline` の連打クリア抜け道（100%完走）とタイム逆転（-1.5s）をヘッドレス＋実ブラウザ双方で再現。`proposal-balanced` で連打0%遮断・単発早押し100%救済・タイム逆転解消・お風呂短助走失敗-69%を確認。一方、**`proposal-balanced` の `ナイス！` 直後2度押しで `もうちょっと！` 誤発動** と **案4-Bのコース間スター非対称（0/3・1/3・2/3）** を新規発見 |

---

## 1. 再現手順（コマンド一覧）

作業ディレクトリはすべて `D:\idea\builds\ouchi-marble\prototype`（Windows PowerShell 5.1 では `npm.cmd` / `npx.cmd` を使用）。

### 1.1 ビルド＆既存ユニットテスト
```powershell
cd D:\idea\builds\ouchi-marble\prototype
npm.cmd test
npm.cmd run build
```

### 1.2 ヘッドレス複数腕前モデル反復シミュレーション（固定シード `20261220`）
```powershell
cd D:\idea\builds\ouchi-marble\prototype
npx.cmd vitest run --config scripts/vitest.playtest.config.ts
```
- 出力データ: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\sim-results.json`
- 同一シード（`BASE_SEED = 20261220`、Mulberry32 PRNG）により完全再現可能。

### 1.3 実ブラウザ入力プレイ検証（Playwright + Chromium WebGL）
```powershell
cd D:\idea\builds\ouchi-marble\prototype
node scripts/playtest-browser.mjs
node scripts/playtest-browser-probes.mjs
```
- 両スクリプトとも内部で `npm.cmd run preview -- --host 127.0.0.1 --port 4179`（または `4180`）を起動し、検証終了時（異常終了含む）に `finally` で `taskkill /PID <pid> /T /F` を実行してサーバーを必ず停止する。
- WebGL描画フラグ: `--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist --enable-unsafe-swiftshader`
- 出力データ:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-results.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-probes.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\`（計33枚）

---

## 2. 【実ブラウザ実プレイの結果】Playwright + Chromium WebGL

> **注記**: 以下はすべて実際の Chromium 上で `vite preview` 配信ページを開き、`requestAnimationFrame` の実時間ループに対して実際のマウスクリック・タッチ（`touchscreen.tap`）・キーボード（`Space` / `Enter` / `1`〜`4` / `M` / `R`）を入力した検証結果である（デバッグAPIは主に状態観測に使用）。

### 2.1 起動・エラー・通信・表記・入力取りこぼし・永続化

| 検証項目 | 実測結果 | 詳細 |
|---|---|---|
| WebGL描画 | **OK** | `game-canvas` CSS `1280x720` / backing `1280x720`、全33枚のスクリーンショットで3Dジオラマ・影・発光リング・パーティクルの正常描画を視覚確認 |
| `pageerror`（未捕捉JS例外） | **0件** | 全5スイート＋プローブ実行通じて例外ゼロ |
| `console.error` | **検出あり（404のみ）** | ページ遷移・リロードごとに `Failed to load resource: the server responded with a status of 404 (Not Found)`（URL: `http://127.0.0.1:4181/favicon.ico`）が発生。JS/WebGL/Audio起因のエラーは **0件** |
| 外部ネットワークリクエスト | **0件** | すべて `127.0.0.1` ローカルのみ。外部CDN・フォント・音声・画像通信ゼロ |
| 漢字混入チェック | **0件** | 全4端末×全4画面の `document.body.innerText` および `[aria-label]` 属性を正規表現 `[\u4E00-\u9FFF\u3400-\u4DBF]` で全走査し0件 |
| 実入力認識率（取りこぼし検出） | **54 / 54（100%）** | マウス・タッチ・キーボード計54回の実操作イベントすべて期待どおり状態遷移（取りこぼし **0件**） |
| `localStorage` 保存＆リロード復元 | **OK** | `desk` ゴール後にミュートON・出発視点 `よこ` を設定し `ouchi-marble-save-v1` 保存確認 → `page.reload()` 後も `はなまる` バッジ・`bestStars: 3`・`bestTimeSec: 17.7`・`muted: true`・`defaultCamera: "side"` が復元 |
| `localStorage` 例外環境フォールバック | **OK** | 実ブラウザ上で `Storage.prototype.getItem/setItem` が `SecurityError` を投げる状態でも `pageerror: 0件`、メモリ上でミュート切替・コース開始が正常動作 |

### 2.2 全3コース実操作 E2E ウォークスルー（PC横 `1280×720`）

| 項目 | 実施した実入力 | 観測された実挙動 | 判定 |
|---|---|---|---|
| タイトル操作 | `M` キー往復、`title-cam-first` → `title-cam-third` クリック | ミュート ON/OFF、初期視点切替とも即反映 | OK |
| タイトル キーボード決定 | `course-card-desk` フォーカス後に `Enter` | **反応なし**（`bindInstantTap` が `pointerdown` のみ登録のため） | 要改善 |
| `desk` 開始＆鉛筆トンネル `めせん` | `course-card-desk` クリック → `1` キー | `cameraMode='first'`, `marbleVisible=false`, `cameraRollDeg=0`, `FOV=68°`。5本の緑鉛筆アーチを頭上に抜ける視界に壁・床めり込みなし | OK |
| 早すぎタップ（AC6） | `Seg 1` 判定区間前に `Space` | `judgment='early'`, バナー `もうちょっと！`, `phase='running'` 維持（非罰則） | OK |
| 未タップ失敗＆即復帰（AC5） | `desk_g1` を無操作通過 | 軟着陸 → バナー `おしい！ もういちど`（水色枠・赤×なし）→ 実時間 **`554ms`**（仕様 `0.50s`＋描画フレーム誤差）後に `Seg 1, t=0.10` へ自動復帰 | OK |
| 3種主入力での成功（AC4） | `desk_g1`: `Space`、`desk_g2`: 3Dキャンバス中央クリック、`desk_g3`: 下部 `ぽん！` ボタンクリック | 3箇所すべて `ぴったんこ！` 発動、スター `3/3`、クリーンタイム `17.65s`（総経過 `22.63s`、やりなおし1回）、スコア `850` でゴール画面到達 | OK |
| 4視点＆`なめらか`/`パッと` | `btn-cam-smooth` クリック、`1`〜`4` キー、`cam-btn-*` クリック | 4視点とも切替可能。ただし **`パッと`（`smoothCamera=false`）でも即時スナップせず約0.7s滑空**（後述 2.4 参照） | 要修正 |
| めせんリプレイ（AC8） | `btn-fp-replay` クリック → 再生中に `3` キー・`ぜんたい` クリック → `もういちど みる` → `おわり` | 自動で `めせん` 起動（`marbleVisible=false`、`btn-pon` 非表示、528フレーム記録・失敗区間カット済）、4視点切替・先頭再生・ゴール復帰すべて動作。ただし下部ボタン幅にCSS崩れあり | 一部要修正 |
| 即再試行＆`R` キー | ゴール画面 `もういちど` クリック、走行中に `R` キー、`もどる` クリック | 即座に `failCount=0` で先頭再試行、`もどる` でタイトル復帰（`はなまる` バッジ表示） | OK |
| `breakfast` 完走＋次へ遷移 | `bf_g1`: `Enter`、`bf_g2`: キャンバスクリック（`よこ` 視点）、`bf_g3`: `btn-pon` → `つぎの へやへ` | ノーミス・`ぴったんこ 3/3`・スター `3/3`・クリーンタイム `13.03s`・スコア `1000` で完走、`btn-next` で `bath` へ直遷移 | OK |
| `bath` 失敗文言＆水車 `めせん` | `bath_g2` わざと未タップ → 復帰後成功 → `bath_g3` 成功後 `1` キーで `めせん` | 未タップ時にお風呂専用バナー **`ぽちゃん！ もどろうね`** を確認。水車 `Seg 5 (arcXY)` 上昇中の45サンプルで **最大ロール角 `0.00°`・ビー玉非表示維持・天頂フリップなし** を確認（クリーンタイム `13.37s`・スター `3/3`） | OK |

### 2.3 実ブラウザでの遊び方比較テスト（`desk`・PC横 `1280×720`・実 `Space`/マウス入力）

| テストケース | プリセット | 実操作内容 | 完走 | クリーン時間 | 総経過時間 | 失敗回数 | ぴったんこ / ナイス | スター | 得点 | 特記事項 |
|---|---|---|---|---:|---:|---:|---|---:|---:|---|
| 0.2s `Space` 連打（クリーン計測） | `spec-baseline` | 180ms周期で `Space` 連打 | **完走** | 16.22s | 17.72s | 0 | 0 / 3 | 3/3 | 790 | 早押し106回でもノーミスクリア（H2再現） |
| 0.2s `Space` 連打（クリーン計測） | `proposal-balanced` | 180ms周期で `Space` 連打 | **不可** | — | (10.67s打切) | 2 | 0 / 0 | 0/3 | 0 | `desk_g1` で連続 `recharge_locked_miss`（リチャージ遮断63回、H2改善実証） |
| 安全早押し（前半 `ナイス！` 狙い） | `spec-baseline` | `windowProgress >= 0.12` で `Space` | 完走 | **16.38s** | 17.88s | 0 | 0 / 3 | 3/3 | 790 | ぴったんこ狙いより **1.48s 速い**（H3タイム逆転再現） |
| ぴったんこ狙い（後半狙い） | `spec-baseline` | `windowProgress >= 0.65` で `Space` | 完走 | **17.87s** | 19.37s | 0 | 3 / 0 | 3/3 | 1000 | — |
| 安全早押し（前半 `ナイス！` 狙い） | `proposal-balanced` | `windowProgress >= 0.12` で `Space`（初回のみ80ms後2度押し検証） | 完走 | **18.50s** | 20.00s | 0 | 0 / 3 | 3/3 | 790 | **★新規発見**: `ナイス！` 80ms後の2度押しが `early`（`もうちょっと！` ＋0.30sリチャージ）を誤発動 |
| ぴったんこ狙い（後半狙い） | `proposal-balanced` | `windowProgress >= 0.65` で `Space` | 完走 | **17.45s** | 18.95s | 0 | 3 / 0 | 3/3 | 1000 | 安全早押しより **1.05s 速い**（H3タイム逆転解消実証） |
| 視点切替あり（4視点全巡回） | `spec-baseline` | `Seg 1:めせん`→`Seg 3:よこ`→`Seg 5:ぜんたい`→`Seg 6:うしろ` ＋ 3種主入力 | 完走 | 17.62s | 19.12s | 0 | 3 / 0 | 3/3 | 1000 | `cameraSwitchCount=4`、切替直後の入力取りこぼし 0件 |

### 2.4 実ブラウザ専用プローブ結果（`browser-probes.json`）

1. **`パッと` 切替モード（`smoothCamera = false`）のカメラ座標推移計測**:
   - `よこ` 視点（`[-8.662, 7.954, 7.796]`）から `パッと` ON の状態で `4` キー（`ぜんたい` 目標 `[0, 10.8, 21.5]`）を押下:
     - **50ms後**: `[-8.662, 7.954, 7.796]`（目標まで距離 **`16.46u`**）
     - **200ms後**: `[-6.746, 8.584, 10.827]`（目標まで距離 **`12.82u`**）
     - **700ms後**: `[-0.840, 10.524, 20.171]`（目標まで距離 **`1.60u`**）
   - **原因**: `src/game/cameraRig.ts` の `setMode()` が `transitionDuration = 0` にするのみで `currentPos` / `currentLook` / `currentFov` を即座にターゲットへスナップしないため、`updatePlay()` の追従指数平滑（`posLambda = 5.0 /s`）がそのまま効いてしまい、仕様4.2の「`0.00秒` で即時切替」を満たせていない。
2. **スマホ縦（`390×844`）でのコース名テキスト見切れチェック**:
   - `べんきょうづくえ` (`90/90px`)、`あさごはん テーブル` (`110/110px`)、`おふろば` (`66/66px`) いずれも `truncated: false` で完全表示。

### 2.5 4ビューポート別 レイアウト＆ビジュアル検証結果

| ビューポート | 確認画面 | 最小サイズ (`>=56px` / `ぽん！`) | 重なり / 12px未満間隔 | 画面外見切れ / スクロール | 中央3D視界高割合（プレイ） | 実画面目視・特記事項 |
|---|---|---|---|---|---:|---|
| **PC横** (`1280×720`) | Title / Play / Goal / Replay | 全OK (`ぽん！ 92×92`) | 0 / 0 | 0 / なし | **75.6%** | タイトル3カード1画面収納・鉛筆トンネル迫力◎。ただし **Replay `もういちど みる` が幅1102pxに伸長**、`いま ぽ`/`ん！` 語中改行、`うしろ` 視点鉛筆トンネルで柱遮蔽 |
| **タブレット横** (`1024×768`) | Title / Play / Goal / Replay / 全3コース `ぜんたい` | 全OK (`ぽん！ 92×92`) | 0 / 0 | 0 / なし | **77.1%** | ボタン配置・押しやすさ◎。ただし **4:3 `ぜんたい` 視点で `breakfast`・`bath` の右端ゴール空き缶＆旗（および `desk` 右端マグ外周）が画面右端で見切れ（AC12抵触）**、Replayボタン伸長 |
| **スマホ横** (`844×390`, touch) | Title / Play (3部屋 `よこ`) / Goal / Replay | 全OK (`ぽん！ 76×76` 鼓動時78〜80px) | 0 / 0 | 0 / なし | **61.6%〜61.8%**（基準 `>=50%` 達成） | 上部HUD 62px高にコンパクト収納、3部屋とも `よこ` 視点で発光リング明瞭視認。Replayボタン伸長・`いま ぽ`/`ん！` 改行は同様 |
| **スマホ縦** (`390×844`, touch) | Title / 全3コース実タッチ完走 / Goal / Replay | 全OK (`ぽん！ 92×92`) | 0 / 0 | 0 / なし | **65.4%** | タイトル下部に **`よこむき だと もっと みやすいよ`** が表示（横3端末では非表示確認）、操作ブロックなし。縦FOV最大 `82°` 自動拡大で全3コース（`desk`: 18.1s / `breakfast`: 13.4s / `bath`: 14.1s）すべて実タッチでスター3/3・リプレイまで完走。タイトルロゴが `だいぼ`/`うけん` で語中改行 |

> ※DOM自動監査で `btn-pon` に `scrollWidth > clientWidth` が記録されたが、これは外側波紋装飾 `.pon-ripple { inset: -6px }`（`overflow: visible`）による意図的なはみ出しであり、テキスト見切れではないことを全スクリーンショット目視で確認済み。

---

## 3. 【ヘッドレスシミュレーションの結果】複数腕前モデル反復（固定シード）

> **注記**: 以下は `MarbleSimulation`（物理・描画を分離した純粋ロジック）を Vitest 上で固定シード `BASE_SEED = 20261220` により反復実行した結果であり、上記セクション2の実ブラウザ実プレイとは明確に分離している。

### 3.1 コース静的タイミング特性（全9ギミック検算値）

| コース | 走行開始→第1しかけ（イントロ込） | ギミックID（名称） | `spec-baseline` 猶予 | `proposal-balanced` 猶予 | CP復帰後助走時間 | 提案3「ひと呼吸」発動 (`<0.75s`) |
|---|---:|---|---:|---:|---:|:---:|
| `desk` | 5.30s (6.10s) | `desk_g1`（ばねじょうぎ） | 0.966s | 0.924s | 1.488s | — |
| `desk` | — | `desk_g2`（けしごむ フリッパー） | 0.926s | 0.886s | 1.480s | — |
| `desk` | — | `desk_g3`（さんかくじょうぎ ばね） | 0.935s | 0.894s | **0.723s** | **発動 (+0.40s)** |
| `breakfast` | 1.47s (2.27s) | `bf_g1`（バターナイフ はねばし） | 0.938s | 0.946s | 1.127s | — |
| `breakfast` | — | `bf_g2`（しょくパン トランポリン） | 0.902s | 0.910s | 0.768s | —（閾値0.75sを0.018s超過） |
| `breakfast` | — | `bf_g3`（スプーン カタパルト） | 0.948s | 0.956s | **0.653s** | **発動 (+0.40s)** |
| `bath` | 1.74s (2.54s) | `bath_g1`（あわあわ せっけんだい） | 0.912s | 0.964s | 1.119s | — |
| `bath` | — | `bath_g2`（アヒル ボート わたし） | 0.946s | 1.001s | **0.402s** | **発動 (+0.40s)** |
| `bath` | — | `bath_g3`（シャワー すいしゃ） | 0.961s | 1.017s | **0.235s** | **発動 (+0.40s)** |

### 3.2 操作モデル定義（シード固定・再現可能）

1. **①無操作 (`idle`, N=10, 上限25s)**: 一切入力しない。
2. **②0.2s連打 (`spam_02s`, N=100, 上限30s)**: 開始位相を `[0, 0.20)` 秒で一様乱数化し、0.20秒間隔で `pressPon()` を連打。
3. **②-b 単発早押し→復帰押し直し (`single_early_recover`, N=100, 上限35s)**: 各ギミック開始 `0.06〜0.30s` 前に1回だけ早押しし、リチャージ解除後 `windowProgress 0.52〜0.74` で押し直す。
4. **③初心者 (`beginner_child`, N=100, 上限45s)**: 6〜7歳児想定。18%で直前単発早押し、窓突入後の反応時間 `N(0.52s, 0.26s)`（下限0.14s）＋12%で迷い遅延 `+0.42s` ＋チェックポイント復帰から判定開始までの準備時間（`cp_breath` 含む）が `0.60s` 未満の場合に `(0.60 - prep) * 0.9` 秒の体勢立て直し遅延を加算。
5. **④堅実安全 (`steady_safe`, N=100, 上限35s)**: 前半 `ナイス！` 狙い。`windowProgress ~ N(0.24, 0.08)`（`[0.05, 0.44]` 範囲）＋3%で軽微な直前早押し。
6. **⑤熟練大胆 (`skilled_bold`, N=100, 上限35s)**: 後半 `ぴったんこ！` 狙い。`windowProgress ~ N(0.78, 0.14)`（下限 `0.46`、`> 1.0` で押し遅れ失敗→復帰）。

### 3.3 `spec-baseline` 集計表（3コース × 6モデル）

| コース | 腕前・戦略モデル | 試行数 | クリア率 | 平均総時間 | 平均クリーン時間 | 平均失敗数 | 主な失敗地点 | ぴったんこ率 | 平均スター | 平均得点 |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| `desk` | ①無操作 | 10 | 0.0% | — | — | 6.00 | `desk_g1` (60回) | 0.0% | 0.00 | 0.0 |
| `desk` | ②0.2s連打 | 100 | **100.0%** | 17.81s | **16.31s** | 0.00 | なし | 0.0% | 3.00 | 790.0 |
| `desk` | ②-b 単発早押し復帰 | 100 | 100.0% | 19.26s | 17.76s | 0.00 | なし | 100.0% | 3.00 | 1000.0 |
| `desk` | ③初心者 | 100 | 100.0% | 20.30s | 17.61s | 0.38 | `desk_g3` (15回) | 71.0% | 3.00 | 900.1 |
| `desk` | ④堅実安全（前半） | 100 | 100.0% | 18.17s | **16.67s** | 0.00 | なし | 0.3% | 3.00 | 790.7 |
| `desk` | ⑤熟練大胆（後半） | 100 | 100.0% | 20.16s | **18.17s** | 0.15 | `desk_g2` (6回) | 100.0% | 3.00 | 980.5 |
| `breakfast` | ①無操作 | 10 | 0.0% | — | — | 7.00 | `bf_g1` (70回) | 0.0% | 0.00 | 0.0 |
| `breakfast` | ②0.2s連打 | 100 | **100.0%** | 12.98s | **11.48s** | 0.00 | なし | 0.0% | 3.00 | 790.0 |
| `breakfast` | ②-b 単発早押し復帰 | 100 | 100.0% | 14.38s | 12.88s | 0.00 | なし | 100.0% | 3.00 | 1000.0 |
| `breakfast` | ③初心者 | 100 | 100.0% | 15.24s | 12.56s | 0.42 | `bf_g2` (20回) | 62.0% | 3.00 | 872.2 |
| `breakfast` | ④堅実安全（前半） | 100 | 100.0% | 13.26s | **11.76s** | 0.00 | なし | 0.3% | 3.00 | 790.7 |
| `breakfast` | ⑤熟練大胆（後半） | 100 | 100.0% | 15.59s | **13.28s** | 0.29 | `bf_g2` (12回) | 100.0% | 3.00 | 959.5 |
| `bath` | ①無操作 | 10 | 0.0% | — | — | 7.00 | `bath_g1` (70回) | 0.0% | 0.00 | 0.0 |
| `bath` | ②0.2s連打 | 100 | **100.0%** | 13.83s | **12.33s** | 0.00 | なし | 0.0% | 3.00 | 790.0 |
| `bath` | ②-b 単発早押し復帰 | 100 | 100.0% | 15.16s | 13.66s | 0.00 | なし | 100.0% | 3.00 | 1000.0 |
| `bath` | ③初心者 | 100 | 100.0% | 16.43s | 13.53s | **0.57** | **`bath_g3` (26回)** | 71.7% | 3.00 | 892.5 |
| `bath` | ④堅実安全（前半） | 100 | 100.0% | 14.06s | **12.56s** | 0.00 | なし | 0.0% | 3.00 | 790.0 |
| `bath` | ⑤熟練大胆（後半） | 100 | 100.0% | 16.18s | **14.07s** | 0.25 | `bath_g3` (11回) | 100.0% | 3.00 | 970.0 |

### 3.4 `proposal-balanced` 集計表（3コース × 6モデル）

| コース | 腕前・戦略モデル | 試行数 | クリア率 | 平均総時間 | 平均クリーン時間 | 平均失敗数 | 主な失敗地点 | ぴったんこ率 | 平均スター | 平均得点 |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| `desk` | ①無操作 | 10 | 0.0% | — | — | 6.00 | `desk_g1` (60回) | 0.0% | 0.00 | 0.0 |
| `desk` | ②0.2s連打 | 100 | **0.0%** | — | — | 7.00 | `desk_g1` (700回・全リチャージ遮断) | 0.0% | 0.00 | 0.0 |
| `desk` | ②-b 単発早押し復帰 | 100 | **100.0%** | 18.82s | 17.32s | 0.00 | なし | 100.0% | 3.00 | 1000.0 |
| `desk` | ③初心者 | 100 | 100.0% | 21.04s | 17.80s | 0.53 | `desk_g3` (21回) | 74.0% | 3.00 | 882.4 |
| `desk` | ④堅実安全（前半） | 100 | 100.0% | 20.00s | **18.50s** | 0.00 | なし | 0.0% | 3.00 | 790.0 |
| `desk` | ⑤熟練大胆（後半） | 100 | 100.0% | 19.88s | **17.68s** | 0.21 | `desk_g2` (10回) | 100.0% | 3.00 | 971.5 |
| `breakfast` | ①無操作 | 10 | 0.0% | — | — | 7.00 | `bf_g1` (70回) | 0.0% | 0.00 | 0.0 |
| `breakfast` | ②0.2s連打 | 100 | **0.0%** | — | — | 9.00 | `bf_g1` (900回・全リチャージ遮断) | 0.0% | 0.00 | 0.0 |
| `breakfast` | ②-b 単発早押し復帰 | 100 | **100.0%** | 14.09s | 12.59s | 0.00 | なし | 100.0% | 3.00 | 1000.0 |
| `breakfast` | ③初心者 | 100 | 100.0% | 15.86s | 13.07s | 0.44 | `bf_g1`/`bf_g3` (各15回) | 65.7% | 3.00 | 875.4 |
| `breakfast` | ④堅実安全（前半） | 100 | 100.0% | 15.17s | **13.67s** | 0.00 | なし | 0.7% | 3.00 | 791.4 |
| `breakfast` | ⑤熟練大胆（後半） | 100 | 100.0% | 14.91s | **12.97s** | 0.15 | `bf_g3` (6回) | 100.0% | 3.00 | 983.5 |
| `bath` | ①無操作 | 10 | 0.0% | — | — | 7.00 | `bath_g1` (70回) | 0.0% | 0.00 | 0.0 |
| `bath` | ②0.2s連打 | 100 | **0.0%** | — | — | 9.00 | `bath_g1` (900回・全リチャージ遮断) | 0.0% | 0.00 | 0.0 |
| `bath` | ②-b 単発早押し復帰 | 100 | **100.0%** | 14.89s | 13.39s | 0.00 | なし | 100.0% | 3.00 | 1000.0 |
| `bath` | ③初心者 | 100 | 100.0% | 16.27s | 13.93s | **0.29** | `bath_g1` (11回)※`g3`は8回へ激減 | 63.3% | 3.00 | 887.0 |
| `bath` | ④堅実安全（前半） | 100 | 100.0% | 16.13s | **14.63s** | 0.00 | なし | 0.0% | 3.00 | 790.0 |
| `bath` | ⑤熟練大胆（後半） | 100 | 100.0% | 15.99s | **13.75s** | 0.26 | `bath_g3` (12回) | 100.0% | 3.00 | 965.5 |

### 3.5 参考比較: 案4-B（`proposal-balanced` + `starRequiresPerfect: true`, `niceLowJumpLiftScale: 0.35`）

| コース | モデル | 試行数 | クリア率 | ぴったんこ率 | 平均スター（/3） | 平均得点 | 構造所見 |
|---|---|---:|---:|---:|---:|---:|---|
| `desk` | ④堅実安全（前半） | 100 | 100.0% | 0.0% | **0.00** | 490.0 | 3スターすべて `jump` セグメント上のため0個 |
| `desk` | ③初心者 | 100 | 100.0% | 67.3% | **2.02** | 776.4 | — |
| `desk` | ⑤熟練大胆（後半） | 100 | 100.0% | 100.0% | **3.00** | 965.5 | — |
| `breakfast` | ④堅実安全（前半） | 100 | 100.0% | 0.3% | **1.01** | 591.7 | `bf_star1` が `line`（ナイフ橋）上のため `ナイス！` でも自動取得 |
| `breakfast` | ③初心者 | 100 | 100.0% | 68.0% | **2.37** | 827.8 | — |
| `breakfast` | ⑤熟練大胆（後半） | 100 | 100.0% | 100.0% | **3.00** | 977.5 | — |
| `bath` | ④堅実安全（前半） | 100 | 100.0% | 0.0% | **2.00** | 690.0 | `bath_star2`（`ferry`）・`bath_star3`（`arcXY`）が非ジャンプのため2個自動取得 |
| `bath` | ③初心者 | 100 | 100.0% | 61.0% | **2.66** | 855.6 | — |
| `bath` | ⑤熟練大胆（後半） | 100 | 100.0% | 100.0% | **3.00** | 976.0 | — |

---

## 4. 検証仮説（H1〜H8）の評価まとめ

| 仮説ID | 判定 | 実プレイ＆シミュレーション根拠 |
|---|---|---|
| **H1**（10秒理解） | **概ね成立（初手速度差に留意）** | `desk` は開始6.10sで第1しかけ到達・金色収縮リング＋`いま ぽん！` 鼓動＋予告音で視認性十分。一方 `breakfast`（2.27s）・`bath`（2.54s）は極めて早く初見は落ちやすいが、0.50s即復帰がチュートリアルとして機能する。 |
| **H2**（連打抜け道） | **完全実証・提案1有効** | `spec-baseline` では位相を問わず0.2s連打が3コース100%クリア（実ブラウザでも16.22s完走）。`proposal-balanced` では0.2s連打が全3コース **0%（全例 `recharge_locked_miss`）** となり、単発早押し復帰は **100%（失敗0）** を維持。 |
| **H3**（評価とタイム） | **完全実証・提案2有効（副作用1件あり）** | `spec-baseline` では前半 `ナイス！` が後半 `ぴったんこ！` より約1.5s速い逆転が発生。`proposal-balanced` で全3コース `ぴったんこ！` 側が **0.70〜0.88s 高速化**（実ブラウザでも -1.05s）。ただし **`ナイス！` 直後の2度押しが `もうちょっと！` を誤発動する副作用** を要対策。 |
| **H4**（即復帰テンポ） | **提案3の効果実証** | 実ブラウザで `0.554s` 即復帰・失敗カットのテンポは極めて快適。シミュレーションでは `bath_g3`（助走0.235s）に集中していた初心者失敗が `proposal-balanced`（ひと呼吸0.40s＋風呂減速）で **26回→8回（-69%）** と激減。一方 `desk` の `1.05x` 速化（提案5）は初心者の `desk` 失敗を `0.38→0.53` へ微増させた。 |
| **H5**（4視点と酔い） | **一部不具合あり** | `めせん` の鉛筆トンネル迫力・ビー玉非表示・ロール角 `0.00°`（水車含む）は合格。しかし **①`パッと` 切替が `0.00s` 即時にならない**、**②`うしろ` 視点の鉛筆トンネル柱遮蔽**、**③タブレット4:3 `ぜんたい` 視点の右端見切れ** が残存。 |
| **H6**（ボタン凝視） | **実画面で確認・余地あり** | 3D空間の二重リング（外輪収縮＋内輪一致で金色閃光）は `よこ` 視点で極めて明快。一方 `いま ぽん！` ボタンにも `is-perfect-zone` 発光強化が入っており、HUDボタン凝視でもある程度 `ぴったんこ` を狙える構造になっている（提案5の役割分担を強めるなら `is-perfect-zone` 外光を控えめにする選択肢あり）。 |
| **H7**（リプレイ循環） | **成立（UI1件要修正）** | 失敗ありランでも失敗区間が綺麗にカットされ、自動で `めせん` 開始・4視点切替・先頭再再生・ゴール復帰まで破綻なし。ただし下部 `もういちど みる` ボタンの幅異常伸長を修正すれば完成度が上がる。 |
| **H8**（スターの役割） | **案4-A推奨／案4-Bは要再設計** | 現行では常に `★3/3`。比較した案4-B（`starRequiresPerfect`）は `jump` セグメントのみ低軌道化するため、`ナイス！` 全突破で `desk: 0/3`・`breakfast: 1/3`・`bath: 2/3` とコース間で不揃いになる。このまま案4-Bを入れるより、案4-A（スターは達成ごほうび・タイトルカードに `ぴったんこ 3/3` 印を追加）を採るか、非ジャンプスターの獲得条件も統一設計すべき。 |

---

## 5. 見つかった問題・残る懸念点（優先度順）

### P1（仕様AC抵触・明確な不具合）
1. **`/favicon.ico` 404 による `console.error` 発生（AC1抵触）**
   - **再現**: `vite preview` で `/` を開くだけで Chromium が `/favicon.ico` を要求し 404 を記録。
   - **対策案**: `index.html` にインラインSVGの `<link rel="icon" href="data:image/svg+xml,...">` を1行追加（外部通信ゼロ維持）。
2. **`パッと` 切替モードが `0.00秒` 即時切替にならない（AC3 / 仕様4.2抵触）**
   - **再現**: プレイ中に `なめらか`→`パッと` へ切替え、`よこ`→`ぜんたい` へ変更すると、50ms後でも目標距離 `16.46u`、700ms後でも `1.60u` 残存して滑空する（`pc-1280x720-05b-desk-overview.png` にも切替途中が写り込み）。
   - **原因**: `src/game/cameraRig.ts` の `setMode()` で `instant || !this.smoothSwitch` 時に `this.initialized = false`（または次フレーム即スナップフラグ）を立てておらず、`updatePlay()` の指数平滑 `posLambda` が残る。
3. **タブレット横（4:3, `1024×768`）の `ぜんたい` 視点で右端が見切れる（AC12 / 仕様2抵触）**
   - **再現**: `1024×768` で `breakfast` / `bath` の `ぜんたい` 視点を開くと、右端のゴール空き缶・浮き輪・`ゴール！` 旗が画面外へ切れる（`tablet-1024x768-03-breakfast-overview.png`, `tablet-1024x768-04-bath-overview.png`）。`desk` でも右端赤マグ外周が切れる。
   - **対策案**: `cameraRig.ts` の `computeOverviewScale()` で `aspect < 1.5` 時の引き係数上限を上げる（例: `1.62 / aspect` → `1.82 / aspect`, 上限 `1.55` 程度）か、注視点 X をわずかに調整。
4. **リプレイ画面の `もういちど みる` ボタン幅が異常に広がる（CSS詳細度バグ）**
   - **再現**: PC横・タブレット横・スマホ横でリプレイ画面を開くと、`もういちど みる` が画面幅の大半（PC横で `1102px`）を占有し `おわり` が右端へ押し出される（`pc-1280x720-07-desk-replay-first.png`, `mobile-land-844x390-06-replay.png`）。
   - **原因**: `style.css` で `.goal-btn.is-primary { width: 100% }` の詳細度が `.replay-action-btn { width: auto }` より高い。`.goal-btn.replay-action-btn` または `.replay-bottom .goal-btn { width: auto; }` とすれば解決。

### P2（操作感・カメラ視界・バランス課題）
5. **`proposal-balanced` で `ナイス！` 直後の2度押しが `もうちょっと！` ＋リチャージを誤発動する**
   - **再現**: `/?preset=proposal-balanced` の `desk_g1` で前半 `ナイス！` 成功から約80ms後に `Space` をもう一度押すと、`phase === 'running'` のまま `activeGimmick === null` 扱いになり `early`（`もうちょっと！`）＋ `0.35s` リチャージが発動し、`ナイス！` バナーが上書きされる。
   - **対策案**: 当該セグメントのギミックがすでに成功済み（`gimmickSucceededIds.has(g.id)`）の間は追加タップを無害無視する。
6. **`うしろ` 視点の鉛筆トンネル通過時における柱・梁の一時遮蔽**
   - **再現**: `desk` の `Seg 1` を既定の `うしろ` 視点で走ると、緑えんぴつアーチの梁・手前柱がカメラ前を横切りビー玉が隠れる（`pc-1280x720-14-proposal-spam-recharging.png`）。
   - **対策案**: トンネル区間のみ `うしろ` カメラ高さをやや下げるか、手前側（`+Z`）の鉛筆柱を少し透過／外側へオフセットする。
7. **`めせん` 視点の軟着陸中アングル＆水車ハブ視界**
   - `めせん` のまま未タップ軟着陸すると、`retry_wait` 中に壁・天井方向を見上げる構図になる（`pc-1280x720-04-desk-miss-retry.png`）。軟着陸中のみ着地先クッションや次復帰方向を緩やかに向けると自然。
   - `bath` 水車（`Seg 5`）の `めせん` 上昇中は反転ゼロ・ロール `0.00°` だが、中盤約0.4sは黄色ハブが中央を覆う（`pc-1280x720-12-bath-waterwheel-first.png`）。カメラ `Z` を `+0.25` ほど手前へ逃がすかハブを細くすると見晴らしが向上する。
8. **`breakfast`・`bath` の所要時間が仕様想定（16〜22秒）より短い**
   - クリーンラン実測: `desk` `16.2〜18.5s` に対し、`breakfast` `11.5〜13.7s`、`bath` `12.3〜14.6s`。必要に応じ全体速度係数を約0.8倍に落とすか、想定時間表記を見直す。
9. **案4-B採用時のコース間スター不均衡**
   - `starRequiresPerfect: true` 下で `ナイス！` 全突破すると `desk: 0/3`・`breakfast: 1/3`・`bath: 2/3` となるため、案4-Bを採用するなら非ジャンプセグメントのスター獲得ロジックも併せて設計が必要。
10. **`proposal-balanced` 提案5による `desk` 初心者失敗微増（0.38→0.53）と `bf_g2` 助走閾値**
    - `desk` の `courseApproachScale: 1.05` は入門1部屋目としては少し速め（`1.00` 据え置きでも十分リズム差が出る）。また `bf_g2` の助走 `0.768s` は閾値 `0.75s` を `0.018s` だけ超えてひと呼吸が発動しないため、閾値 `0.80s` への微調整も一案。

### P3（表記・アクセシビリティの磨き込み）
11. **ひらがな語中改行**: `いま ぽん！` が全端末で `いま ぽ` / `ん！` と改行される（`いま<br>ぽん！` 明示またはフォントサイズ微調整で解消）。スマホ縦タイトル `おうち ビーだま だいぼうけん` も `だいぼ` / `うけん` で折り返される（`word-break: keep-all` / 空白調整で解消）。
12. **ボタンのキーボード操作非対応**: `hud.ts` の `bindInstantTap` が `pointerdown` のみ登録しているため、タイトル・ゴール画面で `Tab` → `Enter`/`Space` が効かない。キーボード起因の `click`（`e.detail === 0`）も受け付けるとアクセシビリティが向上する。

---

## 6. 保存済みスクリーンショット一覧（全33枚）

保存先ディレクトリ: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\`

### PC横（`1280×720`）— 15枚
1. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-01-title.png` — タイトル＆へやえらび画面
2. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-02-desk-first-pencil-tunnel.png` — べんきょうづくえ `めせん` 視点（鉛筆トンネル通過）
3. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-03-desk-early-tap.png` — 早すぎタップ（`もうちょっと！`・非罰則継続）
4. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-04-desk-miss-retry.png` — 未タップ軟着陸＆やさしいリトライ（`おしい！ もういちど`）
5. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-05-desk-g1-window-side.png` — べんきょうづくえ `よこ` 視点（ばねじょうぎ発光リング＆`いま ぽん！`）
6. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-05b-desk-overview.png` — `パッと` 切替直後のカメラ途中フレーム（`ぴったんこ！`＋パッと遅延の証拠）
7. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-06-desk-goal.png` — べんきょうづくえ ゴール（はなまる）画面
8. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-07-desk-replay-first.png` — めせんリプレイ再生中（下部ボタン幅伸長を確認）
9. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-08-breakfast-g2-toaster-side.png` — あさごはん `よこ` 視点（トースター発光リング）
10. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-09-breakfast-overview.png` — あさごはん `ぜんたい` 視点（16:9 全体収納確認）
11. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-10-bath-miss-splash.png` — おふろば 未タップ水面着地（`ぽちゃん！ もどろうね`）
12. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-11-bath-duck-third.png` — おふろば `うしろ` 視点（アヒルボート水面横断）
13. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-12-bath-waterwheel-first.png` — おふろば `めせん` 視点（シャワー水車上昇・反転なし確認）
14. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-13-bath-goal.png` — おふろば ゴール（はなまる）画面
15. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\pc-1280x720-14-proposal-spam-recharging.png` — `proposal-balanced` 連打リチャージ中（`まってね`・`うしろ` 鉛筆柱遮蔽確認）

### タブレット横（`1024×768`, 4:3）— 7枚
16. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-01-title.png` — タイトル画面
17. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-02-desk-overview.png` — `desk` `ぜんたい` 視点（右端赤マグわずかに見切れ）
18. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-03-breakfast-overview.png` — `breakfast` `ぜんたい` 視点（右端ゴール空き缶＆旗見切れ）
19. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-04-bath-overview.png` — `bath` `ぜんたい` 視点（右端浮き輪・空き缶＆旗見切れ）
20. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-05-desk-play-third.png` — `desk` プレイ中HUD
21. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-06-goal.png` — ゴール画面
22. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\tablet-1024x768-07-replay.png` — リプレイ画面

### スマホ横（`844×390`, touch）— 6枚
23. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-land-844x390-01-title.png` — タイトル画面
24. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-land-844x390-02-desk-g1-side.png` — `desk` `よこ` 視点（ばねじょうぎ発光リング＆中央視界61.8%）
25. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-land-844x390-03-breakfast-g2-side.png` — `breakfast` `よこ` 視点（トースター発光リング＆中央視界61.6%）
26. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-land-844x390-04-bath-g3-side.png` — `bath` `よこ` 視点（シャワー水車発光リング）
27. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-land-844x390-05-goal.png` — ゴール画面
28. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-land-844x390-06-replay.png` — リプレイ画面

### スマホ縦（`390×844`, touch）— 5枚
29. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-port-390x844-01-title.png` — タイトル画面（`よこむき だと もっと みやすいよ` 表示・1列カード）
30. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-port-390x844-02-desk-play-third.png` — `desk` プレイ中（`うしろ` 視点・縦FOV拡大）
31. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-port-390x844-03-desk-play-first.png` — `desk` `めせん` 視点（鉛筆トンネル・縦FOV `82°`）
32. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-port-390x844-04-desk-goal.png` — ゴール画面
33. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots\mobile-port-390x844-05-desk-replay.png` — めせんリプレイ再生中

---

## 7. 生成した検証スクリプト・データ一覧

- 検証レポート（本ファイル）: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\playtest-report.md`
- ヘッドレス複数腕前シミュレーション（Vitest）: `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-skill-sim.test.ts`（設定: `scripts\vitest.playtest.config.ts`）
- ヘッドレス集計JSON: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\sim-results.json`
- 実ブラウザ検証スクリプト（Playwright）: `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-browser.mjs`
- 実ブラウザ追加プローブスクリプト: `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-browser-probes.mjs`
- 実ブラウザ検証ログJSON: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-results.json` / `browser-probes.json`


---

## 8. 回帰再検証（Rev2：バランス調整＆P1〜P3・手触り改善反映後）

- **再検証日**: 2026-12-20（Rev1 の直後、バランス調整および P1〜P3・手触り改善反映後の同一条件回帰検証）
- **対象プロトタイプ**: `D:\idea\builds\ouchi-marble\prototype`（既定プリセット: `proposal-balanced`、`?preset=spec-baseline` 比較対応）
- **コード改変範囲**: ゲーム本体（`src/`, `index.html`）・企画ステータス・仕様書・`docs/playtest.md` は一切未変更。検証スクリプト（`scripts/playtest-browser.mjs`, `scripts/playtest-browser-probes.mjs`）に新既定プリセット・新機能（0.45s連打・単発早押し救済・3Dリング同期＆外光・リプレイ通し演出・`ベスト こうしん！`・`ぴったんこ {n}/3`・語中改行監査・`Tab`+`Enter`）の検証を追加し、成果物を `screenshots-rev2/` および `*-rev2.json` へ出力。

### 8.1 再現手順（Rev2 コマンド一覧）

```powershell
Set-Location D:\idea\builds\ouchi-marble\prototype
# 1. 型チェック・既存テスト・ビルド・バランス検証（固定シード 20261220）
npx.cmd tsc --noEmit
npm.cmd test
npm.cmd run build
npx.cmd vitest run --config scripts/vitest.playtest.config.ts scripts/balance-verify.test.ts

# 2. 実ブラウザ回帰検証（Playwright + Chromium WebGL / preview サーバーは終了時自動停止）
node scripts/playtest-browser-probes.mjs
node scripts/playtest-browser.mjs
```

### 8.2 ビルド・ユニットテスト・固定シードシミュレーション再実行結果

| 検証コマンド | Rev1 | Rev2 | 詳細 |
|---|---|---|---|
| `npx.cmd tsc --noEmit` | PASS | **PASS** | 型エラー 0件 |
| `npm.cmd test` | 34/34 PASS | **38/38 PASS** | `courses.test.ts` (19/19) + `simulation.test.ts` (19/19) |
| `npm.cmd run build` | PASS | **PASS** | `dist/index.html` 1.05kB / CSS 13.51kB / JS 621.38kB |
| `vitest ... scripts/balance-verify.test.ts`（シード `20261220`） | —（初版比較は旧 `proposal-balanced`） | **PASS（完全再現）** | 96行すべて `balance-report.md` と小数点以下まで完全一致。新既定値で 0.20s/0.40s/0.45s/0.50s 連打全3コース **0%遮断**、単発早押し復帰 **100%（失敗0・ぴったんこ3/3）**、初心者失敗 `desk 0.36→0.36` / `breakfast 0.45→0.39` / `bath 0.50→0.25 (-50%)`、`late_perfect` タイム優位（`-0.63s〜-0.99s`）を再確認 |

### 8.3 P1〜P3・Fun改善 変更前後差分サマリー（実ブラウザ実プレイ確認）

| 区分 | 検証項目 | 変更前（Rev1） | 変更後（Rev2） | 判定 |
|---|---|---|---|---|
| **P1-1** | `console.error` / `pageerror` / HTTP 404 | `/favicon.ico` 404 `console.error` 発生 | **`console.error: 0件` / `pageerror: 0件` / HTTP 404: 0件**（全5スイート＋全9プローブ） | **解消（PASS）** |
| **P1-2** | `パッと` 切替モード（`smoothCamera=false`）50ms後残距離 | **`16.46u`**（700ms後も `1.60u` 滑空） | **`0.00u`**（`[0, 10.8, 21.5]` へ即時スナップ一致・E2E＆プローブ双方で確認） | **解消（PASS）** |
| **P1-3** | タブレット横（4:3 `1024×768`）`ぜんたい` 3コース収納 | `breakfast`/`bath` 右端ゴール缶＆旗・浮き輪見切れ、`desk` 右端マグ外周切れ | **全3コースでスタート〜ゴール空き缶・旗・浮き輪まで画面内完全収納**（`tablet-1024x768-02〜04` 目視確認） | **解消（PASS）** |
| **P1-4** | リプレイ下部ボタン幅（`もういちど みる` / `おわり`） | PC横で `もういちど みる` が **`1102px`** に異常伸長 | PC横・タブレット横・スマホ横: **`170.1px` / `152.0px`**（高 `56px`・間隔 `14px`）、スマホ縦: **`151.0px` / `120.0px`**（高 `56px`・間隔 `14px`） | **解消（PASS）** |
| **Fun-1** | 新既定値（`/`）の連打遮断（0.2s / 0.45s） | 既定 `spec-baseline` は連打100%完走 | 既定 `proposal-balanced` で **0.2s連打・0.45s連打ともに完走不可（`cleared: false`, `recharge_locked_miss`, 2失敗打切）**（同条件 `?preset=spec-baseline` は双方100%完走） | **確認（PASS）** |
| **Fun-2** | 新既定値での単発早押し救済（実ブラウザ） | 未測定（シミュのみ） | `desk` 3ギミック全て直前単発早押し（`early`, `recharge 0.25s`残）→解除後 `ぴったんこ！` で **失敗0・ぴったんこ 3/3・スコア1000・15.32s完走** | **確認（PASS）** |
| **Fun-3** | `ナイス！` 直後2度押しでの `early` 誤発動 | 80ms後2度押しで `early` 誤発動＋リチャージ＆バナー上書き | 既定 `niceExit=0.26s`（`gimmick_exit`中）および `niceExit=null`（`running`維持中）の双方で **`earlyTapIncremented: false`・`rechargeRemaining: 0`・バナー `ナイス！` 維持** | **解消（PASS）** |
| **Fun-4** | `ぴったんこ！` のタイム優位（実ブラウザ `desk`） | `spec-baseline` は安全早押しが `-1.48s` 速い逆転 | 新既定値: `ぴったんこ 3/3` **`15.43s`（1000点）** vs 安全早押し **`16.78s`（790点）** で **`-1.35s` 優位**（逆転完全解消） | **確認（PASS）** |
| **Fun-5** | `めせんリプレイ` 通し演出再生 | 枠組み動作のみ確認 | `breakfast` 完走後リプレイを最後まで通し再生（実時間 16.98s）：全8セグメント通過、**スター獲得 `0→1→2→3` 同期**、しかけ＆ゴール缶到達演出（`09b`/`09c` 目視）、終了後 **自動でゴール画面へ復帰**、終始ビー玉非表示 | **確認（PASS）** |
| **Fun-6** | 3D収縮リングと `gimmickPerfectZones` 同期＆`ぽん！` 2段階外光なし | `ぽん！` に `is-perfect-zone` 外光あり、全ギミック一律 `[0.45, 1.00]` | 全9チェック点で **`perfectStartRatio/perfectEndRatio` が設定と完全一致**（上限超過で `isPerfectZone: false` へ戻ることも確認）、**`is-perfect-zone` クラス出現 0回**（`box-shadow` も通常 `is-now` と同一）、3D金色閃光リングをスクショ目視確認 | **確認（PASS）** |
| **Fun-7** | タイトル `ぴったんこ {n}/3` ＆ ゴール `ベスト こうしん！` | 未実装 | 1周目クリア後タイトルに **`ぴったんこ 3/3`**（王冠アイコン付）、2周目スコア更新時ゴール画面に **`ベスト こうしん！`**＋改善ピル強調表示を確認（**漢字ゼロ**・リロード復元OK） | **確認（PASS）** |
| **P2-6/7** | 構図改善（`desk` 鉛筆トンネル `うしろ` / `bath` 水車 `めせん` / `めせん` 軟着陸） | 鉛筆柱遮蔽・水車ハブ中央遮蔽・軟着陸中天井見上げ | ①`desk` `うしろ` トンネル中央くっきり（`02b`/`14`）、②`bath` 水車 `めせん` ハブ左退避＆ロール **`0.00°`**（`12`）、③`めせん` 軟着陸中はピンクけしごむクッション方向を穏やかに視認（`04a`/`04`） | **解消（PASS）** |
| **P3-11** | ひらがな語中改行 | 全端末 `いま ぽ`/`ん！`、スマホ縦 `だいぼ`/`うけん` | 全4端末×全20監査画面で **語中改行 0件**（`いま` / `ぽん！` 2行整列、スマホ縦 `おうち ビーだま` / `だいぼうけん` をDOM監査＋目視確認） | **解消（PASS）** |
| **P3-12** | キーボード `Tab` + `Enter` 操作 | `pointerdown` のみで `Enter` 無反応 | タイトル画面（`Tab`×5→`course-card-desk`→`Enter` で開始）およびゴール画面（`btn-select` / `btn-again` の双方で `Tab`+`Enter` 遷移）を確認 | **解消（PASS）** |

### 8.4 【実ブラウザ実プレイの結果（Rev2）】遊び方比較・プローブ詳細

> **注記**: 以下は Chromium WebGL 実ブラウザ上の実入力（`Space` / `Enter` / 実クリック / 実タッチ）結果であり、セクション 8.2 のヘッドレスシミュレーションとは明確に分離している。

#### 8.4.1 実ブラウザ遊び方比較（`desk`・PC横 `1280×720`）

| テストケース | プリセット | 実操作内容 | 完走 | クリーン時間 | 総経過時間 | 失敗回数 | ぴったんこ / ナイス | スター | 得点 | 特記事項 |
|---|---|---|---:|---:|---:|---:|---|---:|---:|---|
| 0.2s `Space` 連打（プローブ・クリーン計測） | `spec-baseline` | 180ms周期連打 | **完走** | 16.03s | 17.53s | 0 | 0 / 3 | 3/3 | 790 | 早押し106回でもノーミス完走 |
| 0.2s `Space` 連打（プローブ・クリーン計測） | **新既定値** | 180ms周期連打 | **不可** | — | (10.63s打切) | 2 | 0 / 0 | 0/3 | 0 | リチャージ遮断59回、`desk_g1` 連続 `recharge_locked_miss` |
| 0.45s `Space` 連打（プローブ・クリーン計測） | `spec-baseline` | 450ms周期連打 | **完走** | 16.60s | 18.10s | 0 | 0 / 3 | 3/3 | 790 | 早押し50回でもノーミス完走 |
| 0.45s `Space` 連打（プローブ・クリーン計測） | **新既定値** | 450ms周期連打 | **不可** | — | (10.90s打切) | 2 | 0 / 0 | 0/3 | 0 | リチャージ遮断29回、`desk_g1` 連続 `recharge_locked_miss` |
| 単発早押し救済（プローブ・3箇所全て） | **新既定値** | 各しかけ直前に1回早押し→解除後 `isPerfectZone` で押下 | **完走** | **15.32s** | 16.82s | **0** | **3 / 0** | 3/3 | **1000** | 早押し3回・リチャージ遮断0回・全3箇所 `ぴったんこ！` 救済 |
| 安全早押し（前半 `ナイス！` 狙い） | `spec-baseline` | `windowProgress >= 0.12` | 完走 | **16.37s** | 17.87s | 0 | 0 / 3 | 3/3 | 790 | ぴったんこ狙いより `1.05s` 速い逆転 |
| ぴったんこ狙い（`isPerfectZone`） | `spec-baseline` | `isPerfectZone` 押下 | 完走 | **17.42s** | 18.92s | 0 | 3 / 0 | 3/3 | 1000 | — |
| 安全早押し＋80ms後2度押し検証 | **新既定値** | `windowProgress >= 0.12`＋`g1`直後80msで2度押し | 完走 | **16.78s** | 18.28s | 0 | 0 / 3 | 3/3 | 790 | **2度押し `early` 誤発動ゼロ**（`earlyTapCount: 0`・バナー `ナイス！` 維持） |
| ぴったんこ狙い（`isPerfectZone`） | **新既定値** | `isPerfectZone` 押下 | 完走 | **15.43s** | 16.93s | 0 | **3 / 0** | 3/3 | **1000** | 安全早押しより **`-1.35s` 高速**かつ `+210点` 優位 |
| 4視点切替あり（3種主入力混合） | **新既定値** | `めせん→よこ→ぜんたい→うしろ`＋`Space`/Canvas/`ぽん！` | 完走 | **15.47s** | 16.97s | 0 | **3 / 0** | 3/3 | **1000** | `cameraSwitchCount=4`、入力取りこぼし **0件** |

#### 8.4.2 共通健全性＆4端末レイアウト再監査結果（Rev2）

- **実入力認識率**: **60 / 60（100%、取りこぼし 0件）**
- **エラー・通信・表記**: `console.error`: **0件**、`pageerror`: **0件**、HTTP `>= 400`: **0件**、`requestfailed`: **0件**、外部通信: **0件**、漢字混入: **0件**、語中改行: **0件**、`localStorage` 例外環境フォールバック: **OK**、リロード永続化（`bestStars: 3`, `bestPerfect: 3`, `bestTimeSec: 15.3`, `bestScore: 1000`, `muted`, `defaultCamera`）: **OK**。

| ビューポート | 監査画面数 | 最小サイズ違反 / 重なり / 12px未満間隔 | 見切れ / スクロール / 語中改行 | 中央3D視界高割合（プレイ） | リプレイ下部ボタン幅（`もういちど みる` / `おわり`） | 特記事項 |
|---|---:|---|---|---:|---|---|
| **PC横** (`1280×720`) | 7画面 | 0 / 0 / 0 | 0 / なし / **0** | **75.6%** | **`170.1px` / `152.0px`**（高56・間隔14） | `Tab`+`Enter`、3コース完走、`ベスト こうしん！`、`ぴったんこ 3/3` 王冠、`めせんリプレイ` 通し再生すべてOK |
| **タブレット横** (`1024×768`, 4:3) | 4画面＋3コース俯瞰 | 0 / 0 / 0 | 0 / なし / **0** | **77.1%** | **`170.1px` / `152.0px`**（高56・間隔14） | **3コースすべて `ぜんたい` 視点でスタート〜ゴール缶・旗・浮き輪が完全収納**（`scale=1.305` + `centerX` 補正） |
| **スマホ横** (`844×390`, touch) | 5画面 | 0 / 0 / 0 | 0 / なし / **0** | **61.2%〜61.4%**（基準 `>=50%`） | **`170.1px` / `152.0px`**（高56・間隔14） | 3部屋とも `よこ` 視点で3D金色閃光リング＆2行 `いま` / `ぽん！` 明瞭視認 |
| **スマホ縦** (`390×844`, touch) | 7画面 | 0 / 0 / 0 | 0 / なし / **0** | **65.4%** | **`151.0px` / `120.0px`**（高56・間隔14） | `よこむき だと もっと みやすいよ` 表示、タイトル `おうち ビーだま` / `だいぼうけん` 語中改行ゼロ、全3コース実タッチ完走（`desk`: 15.95s 3/3, `breakfast`: 12.18s 2/3, `bath`: 12.82s 2/3、縦FOV `82°`） |

### 8.5 残る問題・軽微な観察事項（Rev2 時点）

- **P1（仕様AC抵触・致命的不具合）**: **0件（全4件解消）**
- **P2 / P3（前回検出課題）**: 操作・カメラ・表記・アクセシビリティの要修正項目は **すべて解消済み**。
- **既知の設計トレードオフ／軽微な観察メモ（リリース阻害なし）**:
  1. **緩速連打（`0.60s` 以上）の境界＆`breakfast`/`bath` 所要時間**: `balance-report.md` 記載のとおり、子ども向け単発救済とのトレードオフで `0.60s` 以上の緩速連打境界が残る点、および `breakfast`（11.1〜12.2s）・`bath`（11.7〜13.1s）が仕様想定（16〜22s）よりテンポ速めである点は既知の仕様範囲。
  2. **視点切替ボタンの約0.06s色遷移メモ（軽微・視覚のみ）**: `.hud-btn.cam-btn` の `transition` に `background 0.12s ease` がある一方 `color: #ffffff` が即時適用されるため、`パッと` 切替直後50ms時点（`pc-1280x720-05b-desk-overview.png`）のみ新アクティブボタン文字が一瞬淡く見える（0.12s後には青背景で正常表示）。必要なら `transition` に `color` を揃えるか即時切替にすれば解消可能。
  3. **なめらか切替中のビー玉非表示タイミング（仕様どおりの挙動）**: `smoothCamera=true`（0.25sイージング）で他視点から `めせん` へ切替えた直後の約0.15s間はカメラ〜ビー玉距離が `firstPersonHideRadius (0.60u)` を超えているため一時的にビー玉が見えるが、到達後は常に非表示（リプレイ開始時や `パッと` 切替時は0フレーム目から完全非表示）。

### 8.6 最新スクリーンショット＆検証データ一覧（Rev2・計40枚）

- **保存先ディレクトリ**: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\`
- **検証ログJSON**:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-results-rev2.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-probes-rev2.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\balance-sim-results.json`

#### PC横（`1280×720`）— 22枚
1. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-01-title.png` — タイトル＆へやえらび画面
2. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-01b-title-cleared-perfect.png` — タイトル画面（`はなまる`＋`ぴったんこ 3/3` 王冠表示）
3. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-02b-desk-third-pencil-tunnel.png` — `desk` `うしろ` 視点（鉛筆トンネル構図改善・遮蔽ゼロ確認）
4. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-02-desk-first-pencil-tunnel.png` — `desk` `めせん` 視点（鉛筆トンネル通過）
5. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-03-desk-early-tap.png` — 早すぎタップ（`もうちょっと！`・非罰則継続）
6. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-04a-desk-first-miss-arc.png` — `めせん` 軟着陸中（ピンクけしごむクッション方向視認）
7. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-04-desk-miss-retry.png` — `めせん` 軟着陸リトライ待機（`おしい！ もういちど`・構図改善確認）
8. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-05-desk-g1-window-side.png` — `desk` `よこ` 視点（3Dぴったんこ帯収縮リング＆`いま`/`ぽん！` 2行整列）
9. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-05b-desk-overview.png` — `パッと` 切替直後の `ぜんたい` 視点（`0.00u` 即時スナップ＆金色加速オーラ確認）
10. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-06-desk-goal.png` — `desk` ゴール画面（初回クリア）
11. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-06b-desk-goal-new-best.png` — `desk` ゴール画面（`ベスト こうしん！` バッジ＆改善ハイライト確認）
12. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-07-desk-replay-first.png` — `desk` めせんリプレイ再生中（下部ボタン幅適正化確認）
13. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-08-breakfast-g2-toaster-side.png` — `breakfast` `よこ` 視点（トースター3Dぴったんこ金色閃光リング＆単段階 `いま`/`ぽん！`）
14. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-09-breakfast-overview.png` — `breakfast` `ぜんたい` 視点
15. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-09b-breakfast-replay-gimmick.png` — `breakfast` めせんリプレイ中（しかけ・スター演出再生確認）
16. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-09c-breakfast-replay-goal.png` — `breakfast` めせんリプレイ ゴール到達演出確認
17. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-10-bath-miss-splash.png` — `bath` 未タップ水面着地（`ぽちゃん！ もどろうね`）
18. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-11-bath-duck-third.png` — `bath` `うしろ` 視点（アヒルボート水面横断）
19. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-12-bath-waterwheel-first.png` — `bath` `めせん` 視点（水車上昇・ハブ左退避＆ロール `0.00°` 確認）
20. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-13-bath-goal.png` — `bath` ゴール画面
21. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-14-default-spam-recharging.png` — 新既定値 連打リチャージ中（`ゆっくり 1かいだけ おしてね`・`まってね`・`うしろ` 鉛筆トンネル遮蔽ゼロ）
22. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\pc-1280x720-probe-ring-desk-g1-perfect.png` — プローブ検証：`desk_g1` `isPerfectZone` 3D金色閃光リング＆単段階 `いま`/`ぽん！`

#### タブレット横（`1024×768`, 4:3）— 7枚
23. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-01-title.png` — タイトル画面
24. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-02-desk-overview.png` — `desk` `ぜんたい` 視点（4:3 全体完全収納確認）
25. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-03-breakfast-overview.png` — `breakfast` `ぜんたい` 視点（4:3 ゴール空き缶＆旗完全収納確認）
26. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-04-bath-overview.png` — `bath` `ぜんたい` 視点（4:3 浮き輪・空き缶＆旗完全収納確認）
27. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-05-desk-play-third.png` — `desk` プレイ中HUD
28. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-06-goal.png` — ゴール画面
29. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\tablet-1024x768-07-replay.png` — リプレイ画面（下部ボタン幅適正化確認）

#### スマホ横（`844×390`, touch）— 6枚
30. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-land-844x390-01-title.png` — タイトル画面
31. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-land-844x390-02-desk-g1-side.png` — `desk` `よこ` 視点（3D金色閃光リング＆2行 `いま`/`ぽん！`）
32. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-land-844x390-03-breakfast-g2-side.png` — `breakfast` `よこ` 視点（トースター発光リング）
33. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-land-844x390-04-bath-g3-side.png` — `bath` `よこ` 視点（シャワー水車3D金色閃光リング＆2行 `いま`/`ぽん！`）
34. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-land-844x390-05-goal.png` — ゴール画面
35. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-land-844x390-06-replay.png` — リプレイ画面（下部ボタン幅適正化確認）

#### スマホ縦（`390×844`, touch）— 5枚
36. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-port-390x844-01-title.png` — タイトル画面（語中改行ゼロ・`よこむき だと もっと みやすいよ` 表示）
37. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-port-390x844-02-desk-play-third.png` — `desk` プレイ中（`うしろ` 視点・縦FOV拡大）
38. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-port-390x844-03-desk-play-first.png` — `desk` `めせん` 視点（鉛筆トンネル・縦FOV `82°`）
39. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-port-390x844-04-desk-goal.png` — ゴール画面
40. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev2\mobile-port-390x844-05-desk-replay.png` — めせんリプレイ再生中（下部ボタン幅適正化確認）


---

## 9. 再検証（Rev3：スマホ最適化）

- **再検証日**: 2026-12-20（スマホ最適化 Rev3 反映後の独立した実ブラウザ回帰検証）
- **対象プロトタイプ**: `D:\idea\builds\ouchi-marble\prototype`（既定プリセット: `proposal-balanced`）
- **コード改変範囲**: ゲーム本体コード（`src/`, `index.html`）・企画ステータス・仕様書・`docs/playtest.md` は一切未変更。独立回帰検証スクリプト（`scripts/playtest-probes-rev3.mjs`, `scripts/playtest-browser-rev3.mjs`）と検証成果物（`playtest-artifacts/screenshots-rev3/`, `browser-*-rev3.json`）のみ追加。

### 9.1 再現手順（Rev3 コマンド一覧）

作業ディレクトリはすべて `D:\idea\builds\ouchi-marble\prototype`（Windows PowerShell 5.1）。

```powershell
Set-Location D:\idea\builds\ouchi-marble\prototype

# 1. 型チェック・既存ユニットテスト・本番ビルド・固定シードバランス検証（シード 20261220）
npx.cmd tsc --noEmit
npm.cmd test
npm.cmd run build
npx.cmd vitest run --config scripts/vitest.playtest.config.ts scripts/balance-verify.test.ts

# 2. 実ブラウザ回帰検証（Playwright + Chromium WebGL / 使用した preview サーバーは終了時自動停止）
node scripts/playtest-probes-rev3.mjs
node scripts/playtest-browser-rev3.mjs
```

### 9.2 【ビルド・ユニットテスト・ヘッドレスシミュレーションの結果（Rev3）】

> **注記**: 以下は CLI ビルド・ユニットテストおよび純粋シミュレーションロジック（固定シード `20261220`）の再実行結果であり、次節以降の実ブラウザ実プレイ結果と明確に分離している。

| 検証コマンド | 結果 | 詳細 |
|---|---|---|
| `npx.cmd tsc --noEmit` | **PASS** | 型エラー 0件（終了コード 0） |
| `npm.cmd test` | **PASS（38/38）** | `src/core/courses.test.ts` (19/19) + `src/core/simulation.test.ts` (19/19) |
| `npm.cmd run build` | **PASS** | `dist/index.html` 2.07kB / `index-Crni0agb.css` 20.83kB / `index-zBF9f_W8.js` 127.47kB / `three-core` 185.66kB / `three-vendor` 322.06kB |
| `npx.cmd vitest run --config scripts/vitest.playtest.config.ts scripts/balance-verify.test.ts` | **PASS（完全再現）** | 固定シード `20261220` で 1/1 PASS（38.87s）、非退行確認 |

### 9.3 【実ブラウザ実プレイの結果（Rev3）】全6解像度レイアウト＆3D視認性検証

> **注記**: 以下はすべて Chromium WebGL 実ブラウザ上で `vite preview` 配信ページを開き、実マウス・実タッチ（`hasTouch: true, isMobile: true`）・実キーボード操作によって確認した実測結果である。

- **共通健全性（全6解像度・43画面レイアウト監査＋12種プローブ通算）**:
  - `console.error`: **0件** / `pageerror`: **0件** / HTTP `>=400` (404含む): **0件** / `requestfailed`: **0件** / 外部通信: **0件**
  - 漢字混入（`body.innerText`＋全 `[aria-label]`）: **0件**
  - 語中改行（全可視テキストノードの単語トークン単位 `Range.getClientRects()` 監査）: **0件**
  - 最小ボタンサイズ違反（通常 `>=56×56px` / `ぽん！` スマホ横 `>=76px`・他 `>=88px`）: **0件**
  - ボタン重なり: **0件** / 見切れ（ボタン・UIボックス・テキスト省略・スクロール発生）: **0件**
  - 実入力認識率: **60 / 61**（1件の異常は **9.6 節 P2 記載の `375×667` リプレイ `おわり` タップ時の合成 `click` 貫通**）

| 解像度（端末想定） | 監査画面数 | 上部・下部レイアウト構造 | 中央3D視界高割合（プレイ / リプレイ） | `ぜんたい` 3コース収容 | ボタン最小サイズ / 重なり / 見切れ / 語中改行 / 間隔違反 | 実操作・視認性・ロール角実測 |
|---|---:|---|---:|---|---|---|
| **PC横** `1280×720` | 5画面 | 上部1行（4視点上部維持・高68px）＋下部中央 `ぽん！`(92×92) | **75.6%** (`is-now`: 75.0%) / **80.3%** | 非退行OK | 0 / 0 / 0 / 0 / **0** | `Tab+Enter` 開始、全3コース完走、早押し・未タップ即復帰（`おしい！ もういちど`）、`breakfast` めせんリプレイ通し演出再生（スター 0→1→2→3・自動ゴール復帰）、`bath` 水車ロール **`0.00°`** |
| **タブレット横** `1024×768` (4:3) | 4画面＋3コース俯瞰 | 上部1行（4視点上部維持・高68px）＋下部中央 `ぽん！`(92×92) | **77.1%** / **81.5%** | **3/3 完全収容**（NDC投影＆目視OK・ロール `0.00°`） | 0 / 0 / 0 / 0 / **0** | 4:3 `ぜんたい` 非退行確認（`desk`/`breakfast`/`bath` 全てスタート〜ゴール空き缶・旗・浮き輪完全収容）、リプレイ下部ボタン `170.1×56` / `152×56` |
| **スマホ横** `844×390` (touch) | 7画面 | **上部スリム1行**（高62px）＋**下部両手親指ドック**（左下4視点・右下 `ぽん！` 80×80） | **60.6%〜61.0%**（基準 `>=50%` 達成） / **70.8%** | `desk` 収容OK | 0 / 0 / 0 / 0 / **0** | タイトル・ゴール（`ベスト こうしん！` 込み）スクロール0、3部屋 `よこ` 発光リング明瞭、リプレイ下部左4視点＆右 `132.6×56` / `82×56` 1行収納 |
| **小型スマホ横** `667×375` (iPhone SE 横, touch) | 7画面 | **上部スリム1行**（高62px）＋**下部両手親指ドック**（左下4視点・右下 `ぽん！` 76×76） | **60.2%〜60.4%**（基準 `>=50%` 達成） / **69.6%** | `desk` 収容OK | 0 / 0 / 0 / 0 / **0** | 375px高でもタイトル・ゴール（`ベスト こうしん！` 込み）スクロール0、リプレイ下部6ボタン（左4視点＋右 `125×56` / `74×56`）余裕で1行収納 |
| **スマホ縦** `390×844` (touch) | 10画面＋3コース俯瞰 | **上部2段**（高106px）＋**下部片手親指ゾーン**（`ぽん！` 90×90＋4視点横1列） | **67.3%** (`is-now`: 66.9%) / **77.7%** | **3/3 完全収容**（FOV `53.99°`・NDC全内包＆目視OK） | 0 / 0 / 0 / 0 / **待機0（`is-now`鼓動時2件: 8.7〜8.8px）** | **全3コース実タッチ完走**（`desk` 15.67s / `breakfast` 11.10s / `bath` 12.03s、全スター3/3・ぴったんこ3/3）。`うしろ`・`よこ`・`めせん`（FOV `82°`・ビー玉非表示）・`bath` 水車（291サンプル）すべてロール **`0.00°`** |
| **小型スマホ縦** `375×667` (iPhone SE 縦, touch) | 10画面＋3コース俯瞰 | **上部2段**（高106px）＋**下部片手親指ゾーン**（`ぽん！` 88×88＋4視点横1列） | **58.9%** (`is-now`: 58.4%) / **71.8%** | **3/3 完全収容**（FOV `51.38°`・NDC全内包＆目視OK） | 0 / 0 / 0 / 0 / **待機0（`is-now`鼓動時2件: 8.5px）** | **全3コース実タッチ完走**（`desk` 15.65s / `breakfast` 11.08s / `bath` 11.95s、全スター3/3・ぴったんこ3/3）。4視点＋`bath` 水車（324サンプル）すべてロール **`0.00°`**。**★要修正**: リプレイ `おわり` 実タッチで `btn-select` へ合成 `click` 貫通（9.6 節参照） |

### 9.4 スマホ最適化固有プローブの実測結果（`browser-probes-rev3.json`）

| 検証項目 | 実測結果 | 詳細 |
|---|---|---|
| **画面任意位置タッチ時リップルDOM表示** | **PASS** | スマホ縦 `390×844`・スマホ横 `844×390` で3Dキャンバス任意位置を実タッチ。直後に `.tap-ripple-layer .canvas-tap-ripple` がDOMへ1個出現、座標がタッチ点と一致（`195px, 360px` / `422px, 190px`）、判定別クラス（`tone-early` / `tone-perfect` / `tone-nice`）付与、550ms後に自動削除（残存0・リーク0）。スクショ目視確認済み |
| **縦↔横リサイズ（回転シミュレーション）** | **PASS** | `deviceScaleFactor: 3`・タッチ環境でプレイ画面5遷移（`390×844 → 844×390 → 1280×720 → 375×667 → 667×375`）およびリプレイ画面4遷移（`390×844 → 844×390 → 1280×720 → 667×375`）＋ `orientationchange` 発火を検証。全ステップで `.hud-cam-group` がスマホ時は `.hud-bottom` / `.replay-bottom`・PC横時は `.hud-top` / `.replay-top-right` へ即時再配置、3Dキャンバス CSS/backing サイズ・FOV（縦 `53.99°/47.2°` ↔ 横 `40.2°`）・DPR上限（`1.749〜1.75`）が完全追従、ボタン見切れ・重なり・12px未満間隔すべて **0件** |
| **マルチタッチ重複防止** | **PASS** | ①3Dキャンバス2本指同時着地（`pointerId: 101, 102`）→ `earlyTapCount` 増分 **1回のみ**、②55ms未満の連続タップ（15ms間隔 `pointerId: 103`）→ **抑止（増分0）**、③420ms後タップ（`pointerId: 104`）→ **正常復帰（増分1）**、④`btn-mute` 2本指同時着地 → `false → true`（1回のみ反転、再タップで `false` へ復帰）、⑤`btn-pon` 2本指同時着地 → 増分 **1回のみ** |
| **DPR上限（`<=1.75`）** | **PASS** | `deviceScaleFactor: 3` 強制環境で全4モバイル解像度（`390×844`, `375×667`, `844×390`, `667×375`, `pointer: coarse`）のキャンバス実効DPRは **`1.749〜1.750`（`<= 1.75` 厳守）**。比較用 PC `1280×720`（非タッチ、`dsf=3`）は **`2.000`（`<= 2.0`）** |
| **モバイル全4解像度×3コース名見切れ** | **PASS** | `390×844` / `375×667` / `844×390` / `667×375` × 全3コース（計12組合せ）すべて `truncated: false`（最小幅の `375×667` `あさごはん テーブル` も `140/140px` で完全収容） |

### 9.5 既存プローブ＆E2Eの非退行確認（Rev3）

| 検証項目 | Rev3 実測値 | 判定 |
|---|---|---|
| `パッと` 切替モード残距離（`smoothCamera=false`） | 50ms / 200ms / 700ms いずれも **`0.00u`**（`[0, 10.8, 21.5]` 即時スナップ） | **PASS（非退行）** |
| 0.2s 連打遮断（`desk`） | 既定: **不可**（`failCount=2`, `recharge_locked_miss`, 遮断62回） / `spec-baseline`: **完走**（16.08s） | **PASS（非退行）** |
| 0.45s 連打遮断（`desk`） | 既定: **不可**（`failCount=2`, `recharge_locked_miss`, 遮断27回） / `spec-baseline`: **完走**（16.55s） | **PASS（非退行）** |
| 単発早押し救済（既定 `desk` 全3箇所） | 3箇所とも直前早押し（`early`, `recharge 0.25s`）→解除後 `ぴったんこ！` で **失敗0・ぴったんこ 3/3・スコア1000・15.32s完走** | **PASS（非退行）** |
| `ナイス！` 直後80ms 2度押し無害化 | 既定（`niceExit=0.26s`）＆ `niceExit=null` 双方で `earlyTapIncremented: false`・`rechargeRemaining: 0`・バナー `ナイス！` 維持 | **PASS（非退行）** |
| `ぴったんこ` タイム優位（既定 `desk`） | `ぴったんこ 3/3` **`15.48s`（1000点）** vs 安全早押し `ナイス 3/3` **`16.77s`（790点）** → **`-1.28s` 優位** | **PASS（非退行）** |
| 3Dリング同期＆`ぽん！` 2段階外光なし | 全チェック点で `perfectStartRatio/EndRatio` が設定と完全一致、`is-perfect-zone` クラス出現 **0回** | **PASS（非退行）** |
| `めせんリプレイ` 通し演出（`breakfast`） | `めせん` 開始・ビー玉終始非表示・スター `0→1→2→3` 同期・ゴール到達演出・終了後 **自動でゴール画面へ復帰** | **PASS（非退行）** |
| `localStorage` 例外環境フォールバック | `SecurityError` 環境下で `pageerror: 0件`、ミュート切替＆コース開始正常動作 | **PASS（非退行）** |

### 9.6 Rev3 で新規検出した問題・残る課題

1. **【P2・要修正】小型スマホ縦（`375×667`）リプレイ画面の `おわり` 実タッチでゴール画面を貫通しタイトルへ誤遷移するゴーストクリックバグ**
   - **再現手順**: `375×667`（`hasTouch: true, isMobile: true`）で `desk` を完走 → ゴール画面で `めせんリプレイ` をタップ → リプレイ画面下部の `おわり`（`btn-replay-done`, `x: 211.6〜311.6, y: 531〜587`）を1回実タッチ。
   - **観測結果**: `pointerdown` が `btn-replay-done` で処理されて即座に `screen='goal'` へDOM再構築された直後、同座標に出現したゴール画面最下部の `へやを えらぶ`（`btn-select`）へブラウザの合成 `click` イベントが発火し、ゴール画面を1フレームで突き抜けて `screen='title'` へ誤遷移した（`pointerdown(btn-replay-done)` → `pointerup(btn-select)` → `click(btn-select)` の発火列を確認。なお `390×844` / `844×390` / `667×375` の `btn-replay-done` では遷移先同座標が `game-canvas` のため実害なし。ただし `play → btn-back` でも遷移先 `app-title` に合成 `click` が到達していることを確認）。
   - **原因**: `src/ui/hud.ts` の `bindInstantTap()` が `lastPointerHandledAt` をボタン単位のローカルクロージャ変数に閉じているため、`pointerdown` で画面切替（`root.innerHTML = ''` → 新ボタン生成）が起きると、新規生成ボタン側の `click` リスナーは `lastPointerHandledAt === -Infinity` のままとなり合成 `click` を抑止できない。
   - **修正方針案**: `bindInstantTap()` の `click` リスナーをキーボード操作（`e.detail === 0`）のみに限定するか、モジュール共有の `lastGlobalPointerHandledAt` で直近 400ms の合成 `click` を抑止する。
2. **【P3・軽微】スマホ縦（`390×844` / `375×667`）の `いま ぽん！` 鼓動最大時における下部4視点ボタンとの一時的間隔縮小（`8.5〜8.8px`）**
   - **再現手順**: スマホ縦（`390×844` / `375×667`）でしかけ判定区間に入り、`btn-pon.is-now` が `pon-pulse`（`scale(1.09)`）で拡大した瞬間に下側4視点ボタン（`うしろ`/`よこ`）との垂直間隔を計測（`mobile-port-390x844-07-desk-side-ring.png`, `mobile-port-375x667-07-desk-side-ring.png`）。
   - **観測結果**: 通常待機時は `gap: 12px` を厳守しているが、鼓動最大時のみ本体下端が約 `+3.5〜4px` 下がるため垂直間隔が一時的に `8.5〜8.8px`（`12px` 未満）となり、`8px` 黄色外光ハローが4視点ボタン上端付近（約1〜2px）まで迫る。重なり・見切れ・誤操作は 0件。
   - **修正方針案**: スマホ縦の `.screen-play .hud-bottom` の `gap` を `12px → 16px`（または `pon-pulse` を `scale(1.06)`）に広げれば、鼓動最大時でも常時 `>=12px` 間隔を維持できる。

### 9.7 最新スクリーンショット＆検証データ一覧（Rev3・計52枚）

- **スクリーンショット保存先**: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\`
- **検証スクリプト**:
  - `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-probes-rev3.mjs`
  - `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-browser-rev3.mjs`
- **検証ログJSON**:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-probes-rev3.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-results-rev3.json`

#### PC横（`1280×720`）— 6枚
1. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\pc-1280x720-01-title.png` — タイトル画面
2. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\pc-1280x720-02-desk-third-tunnel.png` — `desk` `うしろ` 視点（鉛筆トンネル・上部HUD非退行確認）
3. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\pc-1280x720-03-desk-g1-side.png` — `desk` `よこ` 視点（発光リング＆2行 `いま`/`ぽん！`）
4. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\pc-1280x720-04-desk-goal.png` — ゴール画面
5. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\pc-1280x720-05-breakfast-replay-mid.png` — `breakfast` めせんリプレイ通し演出再生中
6. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\pc-1280x720-06-breakfast-replay-goal.png` — `breakfast` めせんリプレイ ゴール到達演出

#### タブレット横（`1024×768`, 4:3）— 7枚
7. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-01-title.png` — タイトル画面
8. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-02-desk-overview.png` — `desk` `ぜんたい` 視点（4:3 収容非退行確認）
9. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-03-breakfast-overview.png` — `breakfast` `ぜんたい` 視点（4:3 収容非退行確認）
10. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-04-bath-overview.png` — `bath` `ぜんたい` 視点（4:3 収容非退行確認）
11. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-05-desk-play-third.png` — `desk` プレイ中HUD
12. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-06-goal.png` — ゴール画面
13. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\tablet-1024x768-07-replay.png` — リプレイ画面

#### スマホ横（`844×390`, touch）— 7枚
14. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-01-title.png` — タイトル画面
15. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-02-desk-g1-side.png` — `desk` `よこ` 視点（上部スリム1行＋下部両手親指ドック・中央視界61.0%）
16. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-03-desk-overview.png` — `desk` `ぜんたい` 視点
17. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-04-breakfast-g2-side.png` — `breakfast` `よこ` 視点（トースター発光リング・中央視界60.6%）
18. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-05-bath-goal.png` — ゴール画面（初回）
19. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-06-bath-goal-new-best.png` — ゴール画面（`ベスト こうしん！` 込み）
20. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-844x390-07-replay.png` — めせんリプレイ画面（下部左4視点・右操作2ボタン）

#### 小型スマホ横（`667×375`, iPhone SE 横, touch）— 7枚
21. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-01-title.png` — タイトル画面（375px高スクロールなし）
22. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-02-desk-g1-side.png` — `desk` `よこ` 視点（上部スリム1行＋下部両手親指ドック・中央視界60.4%）
23. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-03-desk-overview.png` — `desk` `ぜんたい` 視点
24. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-04-breakfast-g2-side.png` — `breakfast` `よこ` 視点（中央視界60.2%）
25. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-05-bath-goal.png` — ゴール画面（初回）
26. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-06-bath-goal-new-best.png` — ゴール画面（`ベスト こうしん！` 込み・スクロールなし）
27. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-land-667x375-07-replay.png` — めせんリプレイ画面（下部6ボタン1行収容）

#### スマホ縦（`390×844`, touch）— 10枚
28. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-01-title.png` — タイトル画面（横向きヒント表示・語中改行ゼロ）
29. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-02-desk-overview.png` — `desk` `ぜんたい` 視点（スタート〜ゴール空き缶収容確認）
30. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-03-breakfast-overview.png` — `breakfast` `ぜんたい` 視点（スタート〜ゴール空き缶収容確認）
31. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-04-bath-overview.png` — `bath` `ぜんたい` 視点（スタート〜ゴール空き缶収容確認）
32. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-05-desk-third.png` — `desk` `うしろ` 視点（上部2段＋下部片手親指ゾーン）
33. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-06-desk-first.png` — `desk` `めせん` 視点（FOV `82°`・ロール `0.00°`）
34. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-07-desk-side-ring.png` — `desk` `よこ` 視点（発光リング＆`is-now` 鼓動時下部間隔確認）
35. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-08-desk-goal.png` — ゴール画面（初回）
36. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-09-desk-goal-new-best.png` — ゴール画面（`ベスト こうしん！` 込み）
37. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-390x844-10-desk-replay.png` — めせんリプレイ画面（上部1行＋下部片手親指ゾーン）

#### 小型スマホ縦（`375×667`, iPhone SE 縦, touch）— 10枚
38. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-01-title.png` — タイトル画面（667px高スクロールなし）
39. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-02-desk-overview.png` — `desk` `ぜんたい` 視点（スタート〜ゴール空き缶収容確認）
40. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-03-breakfast-overview.png` — `breakfast` `ぜんたい` 視点（スタート〜ゴール空き缶収容確認）
41. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-04-bath-overview.png` — `bath` `ぜんたい` 視点（スタート〜ゴール空き缶収容確認）
42. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-05-desk-third.png` — `desk` `うしろ` 視点（上部2段＋下部片手親指ゾーン）
43. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-06-desk-first.png` — `desk` `めせん` 視点（FOV `82°`・ロール `0.00°`）
44. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-07-desk-side-ring.png` — `desk` `よこ` 視点（発光リング＆`is-now` 鼓動時下部間隔確認）
45. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-08-desk-goal.png` — ゴール画面（初回）
46. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-09-desk-goal-new-best.png` — ゴール画面（`ベスト こうしん！` 込み・`btn-select` 座標比較用）
47. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\mobile-port-375x667-10-desk-replay.png` — めせんリプレイ画面（`btn-replay-done` 座標比較用）

#### スマホ最適化プローブ（リップル・回転リサイズ）— 5枚
48. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\probe-mobile-port-390x844-tap-ripple-early.png` — スマホ縦 任意位置タッチ時のリップルDOM表示（`tone-early`）
49. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\probe-mobile-land-844x390-tap-ripple-perfect.png` — スマホ横 任意位置タッチ時のリップルDOM表示（`tone-nice`）
50. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\probe-rotate-01-play-390x844.png` — 回転シミュレーション前（スマホ縦 `390×844`・DPR 1.75）
51. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\probe-rotate-02-play-844x390.png` — 回転シミュレーション後（スマホ横 `844×390`・DOM再配置＆キャンバス追従）
52. `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev3\probe-rotate-03-play-667x375.png` — 回転シミュレーション後（小型スマホ横 `667×375`・DOM再配置＆キャンバス追従）

### 9.8 Rev3.1 修正反映後の再実行確認（2026-12-21）

9.6節の2件（P2ゴーストクリック貫通・P3鼓動時ギャップ縮小）を修正（`src/ui/hud.ts` に共有 `lastGlobalPointerHandledAt`＋`e.detail !== 0` 抑止を追加、`src/style.css` のスマホ縦 `.screen-play .hud-bottom` の `gap` を `12px → 18px` に変更）後、`tsc`・`vitest`（38/38）・`vite build` および `scripts/playtest-browser-rev3.mjs` / `scripts/playtest-probes-rev3.mjs` を再実行して以下を確認した。

- **P2 ゴーストクリック貫通**: **完全解消**（`inputs=61/61`、`375×667` リプレイ `おわり` タッチ後に正常にゴール画面へ留まることを確認）。
- **P3 鼓動時ボタン間隔縮小**: **完全解消**（`smallGaps=0`、鼓動最大時でも常時 `>=12px` 間隔を維持、`mobile-port-375x667-07-desk-side-ring.png` 目視確認済み）。
- **その他**: `consoleErrors=0` / `pageErrors=0` / `httpErrors=0` / `external=0` / `kanji=0` / `wordBreaks=0` / `overlaps=0` / `clippedBtns=0` / `scrollOverflows=0` / `instantDist50ms=0` / `ripplePass=true` / `rotationPass=true` / `multiTouchPass=true` / `dprPass=true`。
  - （注記：`minSizeFails=1` が1件記録されたが、該当の `cam-btn-side` は `button:active { transform: scale(0.92) }` 戻りアニメ中の一瞬に `getBoundingClientRect()` が `54.8px` を取得したのみで、実レイアウト寸法は `68×56px`・問題なし。）


---

## 10. 再検証（Rev4：Rapier 3D 物理演算化）

- **再検証日**: 2026-12-21（Rapier 3D 剛体物理演算化・物理バンパー・`1こ`/`3こ` モード追加 Rev4 反映後の独立した実ブラウザ回帰検証）
- **対象プロトタイプ**: `D:\idea\builds\ouchi-marble\prototype`（物理エンジン: `rapier3d` / 既定プリセット: `proposal-balanced` / 既定ビー玉数: `1こ`）
- **コード改変範囲**: ゲーム本体コード（`src/`, `index.html`, `package.json` 等）・企画ステータス・仕様書・`docs/playtest.md` は一切未変更。独立回帰検証スクリプト（`scripts/playtest-probes-rev4.mjs`, `scripts/playtest-browser-rev4.mjs`）と検証成果物（`playtest-artifacts/screenshots-rev4/`, `browser-*-rev4.json`）のみ追加・更新。

### 10.1 再現手順（Rev4 コマンド一覧）

作業ディレクトリはすべて `D:\idea\builds\ouchi-marble\prototype`（Windows PowerShell 5.1）。

```powershell
Set-Location D:\idea\builds\ouchi-marble\prototype

# 1. 型チェック・既存ユニットテスト・本番ビルド・固定シードバランス検証（シード 20261220 / Rapier 3D）
npx.cmd tsc --noEmit
npm.cmd test
npm.cmd run build
npx.cmd vitest run --config scripts/vitest.playtest.config.ts scripts/balance-verify.test.ts

# 2. 実ブラウザ回帰検証（Playwright + Chromium WebGL / 使用した preview サーバーは終了時自動停止）
node scripts/playtest-probes-rev4.mjs
node scripts/playtest-browser-rev4.mjs
```

### 10.2 【ビルド・ユニットテスト・ヘッドレスシミュレーションの結果（Rev4）】

> **注記**: 以下は CLI ビルド・ユニットテストおよび Rapier 3D 剛体物理を用いたヘッドレス固定シードシミュレーション（`BASE_SEED = 20261220`）の再現結果であり、次節以降の実ブラウザ実プレイ結果と明確に分離している。

| 検証コマンド | 結果 | 詳細 |
|---|---|---|
| `npx.cmd tsc --noEmit` | **PASS** | 型エラー 0件（終了コード 0） |
| `npm.cmd test` | **PASS（44/44）** | `src/core/courses.test.ts` (22/22) + `src/core/simulation.test.ts` (22/22) |
| `npm.cmd run build` | **PASS** | `dist/index.html` 2.15kB / `index-BQnSfzGB.css` 21.29kB / `index-Byk9jcAn.js` 167.94kB / `three-core` 185.66kB / `three-vendor` 322.06kB / `rapier-vendor` 4,334.40kB |
| `vitest ... scripts/balance-verify.test.ts`（シード `20261220`） | **PASS（2/2）** | `physicsEngine: 'rapier3d'`、全96行・全684試行で **`totalStuckRecoveries: 0`**。3こモード物理テストも全3コース完走・スタック0・玉同士衝突あり・スター3/3で PASS |

#### ヘッドレス複数腕前モデル反復サマリー（`tuned-default` / Rapier 3D / 固定シード `20261220`）

| コース | モデル | 試行数 | クリア率 | 平均クリーン時間 | 平均失敗数 | ぴったんこ率 | スタック復帰 | 主な失敗地点 |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `desk` | 無操作 / 0.20s連打 / 0.45s連打 | 2 / 12 / 12 | **0.0%** | — | 4.0 / 5.0 / 5.0 | 0.0% | 0 | `desk_g1`（全件） |
| `desk` | 単発早押し復帰 | 12 | **100.0%** | 15.40s | 0.00 | 100.0% | 0 | なし |
| `desk` | 初心者 (`beginner_child`) | 15 | **100.0%** | 16.38s | 0.80 | 46.7% | 0 | `desk_g2` (5回) |
| `desk` | 堅実安全 (`safe_nice`) / 熟練 (`late_perfect`) | 15 / 15 | **100.0%** | 15.98s / **15.72s** | 0.00 / 0.07 | 0.0% / 91.1% | 0 | なし / `desk_g3` (1回) |
| `breakfast` | 無操作 / 0.20s連打 / 0.45s連打 | 2 / 12 / 12 | **0.0%** | — | 5.0 / 7.0 / 7.0 | 0.0% | 0 | `bf_g1`（全件） |
| `breakfast` | 単発早押し復帰 | 12 | **100.0%** | 10.76s | 0.00 | 100.0% | 0 | なし |
| `breakfast` | 初心者 (`beginner_child`) | 15 | **100.0%** | 11.29s | 0.67 | 42.2% | 0 | `bf_g2` (5回) |
| `breakfast` | 堅実安全 (`safe_nice`) / 熟練 (`late_perfect`) | 15 / 15 | **100.0%** | 11.19s / **10.99s** | 0.00 / 0.13 | 0.0% / 88.9% | 0 | なし / `bf_g3` (2回) |
| `bath` | 無操作 / 0.20s連打 / 0.45s連打 | 2 / 12 / 12 | **0.0%** | — | 5.0 / 6.0 / 6.0 | 0.0% | 0 | `bath_g1`（全件） |
| `bath` | 単発早押し復帰 | 12 | **100.0%** | 12.07s | 0.00 | 100.0% | 0 | なし |
| `bath` | 初心者 (`beginner_child`) | 15 | **100.0%** | 12.82s | 0.47 | 40.0% | 0 | `bath_g1` (3回) |
| `bath` | 堅実安全 (`safe_nice`) / 熟練 (`late_perfect`) | 15 / 15 | **100.0%** | 12.58s / **12.22s** | 0.00 / 0.20 | 0.0% / 91.1% | 0 | なし / `bath_g3` (3回) |

### 10.3 【実ブラウザ実プレイの結果（Rev4）】Rapier 3D 物理演算＆`1こ`/`3こ` モード検証

> **注記**: 以下はすべて Chromium WebGL 実ブラウザ上で `vite preview` 配信ページを開き、実マウス・実タッチ（`hasTouch: true, isMobile: true`）・実キーボード操作によって確認した実測結果である。

#### 10.3.1 `1こ`（既定）＆`3こ`（`btn-marble-count` 切替）全3コース物理完走結果（PC横 `1280×720`・スマホ横 `844×390`）

| モード・端末 | コース | `physicsEngine` | 完走 / スター | クリーン時間 | 最大並進速度 (`marbleSpeed`) | 最大角速度 (`marbleAngularSpeed`) | 剛体衝突数 (`collisionCount`) | 玉同士衝突 (`marbleCollisionCount`) | スタック復帰 (`stuckRecoveryCount`) | ゴール缶中心水平距離（缶内半径 1.05u） | 特記事項 |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **`1こ`（既定・PC横）** | `desk` | `rapier3d` | **完走 / 3/3** | 15.48s | **6.672** | **20.099** | **18** | 0 | **0** | **0.120u**（缶内着地） | 未タップ物理落下 (`miss_arc`, 速度1.792)→ピンクけしごむ着地 (`おしい！ もういちど`)→0.50s復帰（sim `0.533s` / 実壁時計940ms）確認 |
| **`1こ`（既定・PC横）** | `breakfast` | `rapier3d` | **完走 / 3/3** | 10.62s | **7.086** | **23.856** | **17** | 0 | **0** | **0.269u**（缶内着地） | めせんリプレイ通し完走（`めせん`起動・ビー玉非表示・スター `0→1→2→3` 同期・空き缶落下演出・自動ゴール復帰） |
| **`1こ`（既定・PC横）** | `bath` | `rapier3d` | **完走 / 3/3** | 11.93s | **7.546** | **16.302** | **82** | 0 | **0** | **0.361u**（缶内着地） | 未タップ物理落下→スポンジ着地 (`ぽちゃん！ もどろうね`, 793ms復帰)→水車 `めせん` ロール角 **`0.00°`** |
| **`3こ`（切替・PC横）** | `desk` | `rapier3d` | **完走 / 3/3** | 15.15s | **8.533** | **34.094** | **57** | **8** | **0** | **0.468u**（缶内着地） | 色違い3玉（青・赤・黄）＆赤青黄押しピンバンパー＋3こめせんリプレイ目視OK |
| **`3こ`（切替・PC横）** | `breakfast` | `rapier3d` | **完走 / 3/3** | 10.68s | **6.920** | **21.881** | **76** | **13** | **0** | **0.317u**（缶内着地） | 色違い3玉＆角砂糖バンパー衝突火花・跳ね返り目視OK |
| **`3こ`（切替・PC横）** | `bath` | `rapier3d` | **完走 / 3/3** | 13.27s | **7.767** | **16.854** | **270** | **36** | **0** | **0.429u**（缶内着地） | 色違い3玉＆あわ玉バンパー衝突目視OK、水車 `めせん` ロール角 **`0.00°`** |
| **`3こ`（切替・スマホ横 `844×390`）** | `desk` | `rapier3d` | **完走 / 3/3** | — | **7.112** | **16.951** | **70** | **18** | **0** | **0.764u**（缶内着地） | 実タッチ `btn-marble-count` 切替→完走＆押しピン3玉目視OK |

- **全ラン共通確認**: クォータニオン変化（`quatChanged: true`）・接地/空中遷移（`observedGrounded: true`, `observedAirborne: true`）・`stuckRecoveryCount === 0`・全ラン空き缶内着地。
- **ビジュアル目視確認（`screenshots-rev4/`）**:
  - タイトル画面で `1こ` → `3こ` をタップすると、ボタン表示が青枠 `1こ`（1玉アイコン）からオレンジ枠 `3こ`（3玉アイコン・`is-multi`）へ切り替わると同時に、背景ジオラマのスタート台上にも色違い3玉（青・黄・赤）が即座に並ぶことを確認（`pc-1280x720-01-title-1marble.png` vs `09-title-3marble.png`）。
  - 押しピン（赤・青・黄）・角砂糖（白立方体）・あわ玉（雪だるま泡）の各物理バンパーで3玉が接触・跳ね返り・火花パーティクルを出しながらコースを転がる様子、および3こモードのめせんリプレイで目の前を走る仲間ビー玉＆押しピン＆鉛筆トンネルの迫力ある視界を目視確認（`pc-1280x720-10〜16`, `mobile-land-844x390-08`）。

### 10.4 全6解像度レイアウト＆UI非退行結果（`btn-marble-count` 含む）

- **共通健全性（全6解像度・49画面レイアウト監査＋12種プローブ通算）**:
  - `console.error`: **0件** / `pageerror`: **0件** / HTTP `>=400` (404含む): **0件** / `requestfailed`: **0件** / 外部通信: **0件**
  - 漢字混入（`body.innerText`＋全 `[aria-label]`、`1こ`/`3こ`・`ビーだま 3こ` 含む）: **0件**
  - 語中改行（全可視テキストノード＋単一行制約、`btn-marble-count` 含む）: **0件**
  - ボタン重なり: **0件** / 最小間隔違反（`12px` 未満）: **0件** / ボタン・UIボックス見切れ: **0件** / スクロール発生: **0件**
  - 実入力認識率: **`91 / 91`（100%、取りこぼし 0件）**
  - `btn-marble-count` 実寸法: 全6解像度で静止状態 **`60×56px`**（`>=56×56px` 合格）。（※自動監査でモバイル4解像度の `title-3marble` タップ直後 220ms に `minSizeFails=4` が記録されたが、`offsetWidth: 60 / offsetHeight: 56` のまま `button:active { transform: scale(0.92) }` の戻りアニメ途中を計測したものであり、220ms〜720ms 静止後検証で `transform: none`・`60×56px` へ完全復帰することを確認済み。）

| 解像度（端末想定） | 監査画面数 | `btn-marble-count` (`1こ`/`3こ`) 静止寸法 | 中央3D視界高割合（プレイ / リプレイ） | `ぜんたい` 3コース収容 | `is-now` 鼓動最大時下部ギャップ | リプレイ `おわり` 非貫通 | `bath` 水車ロール角 / スタック復帰 |
|---|---:|---|---:|---|---|---|---|
| **PC横** `1280×720` | 6画面 | `60×56` (PASS) | **75.6%** / **80.3%** | 非退行OK | —（上部配置） | PASS | **`0.00°`** / **0**（1こ・3こ全6ラン） |
| **タブレット横** `1024×768` (4:3) | 5画面＋3俯瞰 | `60×56` (PASS) | **77.1%** / **81.5%** | **3/3 完全収容**（NDC＆目視OK） | —（上部配置） | PASS | **`0.00°`** / **0** |
| **スマホ横** `844×390` (touch) | 8画面 | `60×56` (PASS) | **60.7%〜60.9%** / **70.8%** | `desk` 収容OK | —（左右分離） | **PASS（非貫通）** | **`0.00°`** / **0**（1こ・3こ完走） |
| **小型スマホ横** `667×375` (touch) | 8画面 | `60×56` (PASS) | **60.2%〜60.4%** / **69.6%** | `desk` 収容OK | —（左右分離） | **PASS（非貫通）** | **`0.00°`** / **0** |
| **スマホ縦** `390×844` (touch) | 11画面＋3俯瞰 | `60×56` (PASS) | **66.6%** / **77.7%** | **3/3 完全収容**（FOV `53.99°`・NDC＆目視OK） | **最小 `14.0px`**（`>=12px` PASS・最大高98px） | **PASS（非貫通）** | **`0.00°`**（289サンプル） / **0**（全3コース実タッチ完走） |
| **小型スマホ縦** `375×667` (touch) | 11画面＋3俯瞰 | `60×56` (PASS) | **58.0%** / **71.8%** | **3/3 完全収容**（FOV `51.38°`・NDC＆目視OK） | **最小 `14.1px`**（`>=12px` PASS・最大高95.9px） | **PASS（非貫通・`screen='goal'`維持）** | **`0.00°`**（319サンプル） / **0**（全3コース実タッチ完走） |

### 10.5 主要プローブ非退行結果（`browser-probes-rev4.json`）

| 検証項目 | Rev4 実測結果（Rapier 3D 実ブラウザ） | 判定 |
|---|---|---|
| `physicsEngine` / 既定設定 | `physicsEngine === 'rapier3d'`、`preset === 'proposal-balanced'`、`marbleCount === 1` | **PASS** |
| `パッと` 切替モード（0.00s即時スナップ） | 50ms / 200ms / 700ms いずれも残距離 **`0.00u`**（`[0, 10.8, 21.5]` 即時一致） | **PASS** |
| `0.2s` / `0.45s` 連打遮断（`desk`） | 既定: 双方 **完走不可**（`failCount=2`, `recharge_locked_miss`, 遮断54回/26回, `stuck=0`） / `spec-baseline`: 双方完走（15.35s / 15.67s） | **PASS** |
| 単発早押し救済（既定 `desk` 全3箇所） | 3箇所すべて直前早押し（`early`, `recharge 0.25s`）→解除後 `ぴったんこ！` で **失敗0・ぴったんこ 3/3・スコア1000・14.98s完走・`stuck=0`** | **PASS** |
| `ナイス！` 直後80ms 2度押し無害化 | 既定（`niceExit=0.26s`）＆ `niceExit=null` 双方で `earlyTapIncremented: false`・`rechargeRemaining: 0`・バナー `ナイス！` 維持 | **PASS** |
| `ぴったんこ` タイム優位（既定 `desk`） | `ぴったんこ 3/3` **`15.03s`（1000点, 最高速8.367, 衝突18）** vs `ナイス 3/3` **`15.83s`（790点, 最高速7.429, 衝突15）** → **`-0.80s` 優位**（双方 `stuck=0`） | **PASS** |
| 3Dリング同期＆`ぽん！` 2段階外光なし | 全5チェック点で `perfectStartRatio/EndRatio` が設定と完全一致、`is-perfect-zone` クラス出現 **0回**、`desk_g1_perfect` と `desk_g1_after` の `box-shadow` 完全一致 | **PASS** |
| `marbleCount: 3` 永続化＆`localStorage` 例外耐性 | `3こ` 切替後のリロードで `marbleCount === 3`（表示 `3こ`）復元。`SecurityError` 環境下でも `pageErrors: 0` でミュート・`3こ` 切替・開始OK | **PASS** |
| キャンバス任意タッチリップル | スマホ縦 `390×844`・横 `844×390` で出現・座標一致・`tone-early`/`tone-perfect` 付与・550ms後自動削除（残存0） | **PASS** |
| 縦↔横回転リサイズ追従 | プレイ5遷移＋リプレイ4遷移すべてで DOM 再配置・3Dキャンバスサイズ・FOV・DPR `<=1.75`・レイアウト違反0 | **PASS** |
| マルチタッチ重複防止 | `btn-marble-count`（1→3→1）・キャンバス2本指＆55ms連打抑止・`btn-mute`・`btn-pon` すべて1回のみ発火 | **PASS** |
| モバイル DPR 上限（`<=1.75`） | `dsf=3` で全4モバイル解像度 **`1.749〜1.750`**（`<=1.75`）、PC `1280×720` **`2.000`**（`<=2.0`） | **PASS** |
| モバイルコース名見切れゼロ | 全4モバイル×3コース（12組合せ）すべて `truncated: false` | **PASS** |

### 10.6 残る問題・観察メモ（Rev4 時点）

- **P1 / P2（仕様AC抵触・操作破綻・物理スタック・コンソールエラー）**: **0件（全検証項目 PASS）**。
- **観察メモ（不具合ではなく既知の挙動）**:
  1. **ソフトウェア WebGL（SwiftShader）環境での壁時計時間**: ヘッドレス Chromium + SwiftShader + Rapier WASM 環境では実描画 FPS が低下するため、`retry_wait` のシミュレーション経過時間は仕様どおり **`0.533s`**（0.50s＋ポーリング誤差）である一方、壁時計では `793〜940ms` 程度かかる（実機 GPU 環境では 60fps 相当の約 0.50s で動作）。
  2. **ボタン `:active { transform: scale(0.92) }` の瞬間計測**: モバイルのタッチ直後（220ms未満）に `getBoundingClientRect()` を取得すると戻りアニメーション中の縮小値（`55.2×51.5px` 等）を拾うことがあるが、実レイアウト寸法（`offsetWidth × offsetHeight`）は常時 `60×56px` であり静止後は `60×56px` に復帰する。

### 10.7 最新スクリーンショット＆検証データ一覧（Rev4・計63枚）

- **スクリーンショット保存先**: `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\`（計63枚）
- **独立検証スクリプト**:
  - `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-probes-rev4.mjs`
  - `D:\idea\builds\ouchi-marble\prototype\scripts\playtest-browser-rev4.mjs`
- **検証ログJSON**:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-probes-rev4.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\browser-results-rev4.json`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\balance-sim-results.json`

#### 代表スクリーンショット（目視確認済み抜粋）
- **タイトル `1こ`/`3こ` 切替＆物理落下・復帰（PC横 `1280×720`）**:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-01-title-1marble.png` — タイトル画面（`1こ` 既定・背景1玉・押しピン）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-09-title-3marble.png` — タイトル画面（`3こ` 切替後・背景色違い3玉＆全3コースはなまる）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-03-desk-miss-physics-drop.png` — 未タップ物理落下開始（`miss_arc`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-04-desk-miss-catcher-retry.png` — 受け皿着地バウンド＆`おしい！ もういちど`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-08-breakfast-replay-goal.png` — `breakfast` めせんリプレイ空き缶ゴール到達演出
- **`3こ` モード色違い3玉＆物理バンパー3種（PC横 `1280×720` / スマホ横 `844×390`）**:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-10-desk-3marble-pushpins-third.png` — `desk` 3玉＋赤青押しピンバンパー（`うしろ`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-11-desk-3marble-pushpin-side.png` — `desk` 3玉＋黄押しピンバンパー＆ぴったんこ金色オーラ（`よこ`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-12-desk-3marble-replay.png` — `desk` 3こモードめせんリプレイ（仲間赤玉＋青押しピン＋鉛筆トンネル）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-13-breakfast-3marble-sugar-third.png` — `breakfast` 3玉＋角砂糖バンパー（`うしろ`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-14-breakfast-3marble-sugar-side.png` — `breakfast` 3玉＋角砂糖バンパー衝突火花（`よこ`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-15-bath-3marble-foam-third.png` — `bath` 3玉＋あわ玉バンパー衝突（`うしろ`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\pc-1280x720-16-bath-3marble-foam-side.png` — `bath` 3玉＋シャンプースライダーあわ玉バンパー（`よこ`）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\mobile-land-844x390-08-desk-3marble-bumpers.png` — スマホ横 `844×390` 3こモード 3玉＋押しピンバンパー
- **全6解像度レイアウト・4:3＆縦俯瞰・鼓動ギャップ・プローブ非退行**:
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\tablet-1024x768-01-title.png` / `03-breakfast-overview.png` / `04-bath-overview.png` — タブレット横4:3 タイトル（`1こ`含む）＆`ぜんたい` 収容
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\mobile-land-667x375-01-title.png` / `02-desk-g1-side.png` / `06-bath-goal-new-best.png` / `07-replay.png` — 小型スマホ横 `667×375` 全画面
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\mobile-port-390x844-01-title.png` / `03-breakfast-overview.png` / `07-desk-side-ring.png` — スマホ縦 `390×844` タイトル・`ぜんたい`・`is-now` 鼓動ギャップ `14.0px`
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\mobile-port-375x667-01-title.png` / `04-bath-overview.png` / `07-desk-side-ring.png` / `09-desk-goal-new-best.png` / `10-desk-replay.png` — 小型スマホ縦 `375×667` 全画面（`is-now` 鼓動ギャップ `14.1px`・リプレイ `おわり` 非貫通）
  - `D:\idea\builds\ouchi-marble\prototype\playtest-artifacts\screenshots-rev4\probe-mobile-port-390x844-tap-ripple-early.png` / `probe-mobile-land-844x390-tap-ripple-perfect.png` / `probe-rotate-02-play-844x390.png` — タッチリップル＆回転リサイズ追従プローブ
