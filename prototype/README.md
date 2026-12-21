# おうち ビーだま だいぼうけん（試作プロトタイプ）

仕様書（`D:\idea\specs\ouchi-marble\spec.md`）および試遊前ゲームデザイン（`D:\idea\builds\ouchi-marble\docs\playtest.md`）に基づき、本制作前の仮素材（外部アセット・外部通信なし）で遊びの核を検証するためのプロトタイプです。

## 含まれる機能
- **本物の3D剛体物理演算（Rapier 3D WASM）**: `@dimforge/rapier3d-compat` による重力・摩擦・角運動量・CCD高速すり抜け防止・連続U字樋Trimeshコライダー・物理バンパー・可動ギミック（バターナイフ橋／アヒルボート／シャワー水車）・12面円筒空き缶ゴール（カランコロン物理バウンド）
- **ビーだま `1こ` / `3こ` 切替**: タイトル画面から主役の青玉1個／青・赤・黄の3個同時物理スタートをワンタップ切替（既定 `1こ`）
- **3コース完全収録**: `べんきょうづくえ`（`desk`）、`あさごはん テーブル`（`breakfast`）、`おふろば`（`bath`）
- **4視点リアルタイム切替**: `めせん`（`first`）、`うしろ`（`third`）、`よこ`（`side`）、`ぜんたい`（`overview`）＋`なめらか`（0.25s）／`パッと`（0.00s）切替
- **1ボタンタイミング操作**: 大型 `ぽん！` ボタン、3Dキャンバス任意位置タップ、`Space` / `Enter` キー
- **やさしい即リトライ**: 未タップ通過で重力により受け皿クッション／水面へ本物の物理落下＆バウンド→ 0.50s 後に直前チェックポイント上空から自動物理復帰（残機・ゲームオーバーなし）
- **めせんリプレイ**: 失敗区間を自動カットした成功通し物理フレーム（位置・クォータニオン・衝突音・3こ対応）を `めせん` 視点で自動再生（再生中も4視点切替可）
- **Web Audio 物理連動合成音＋ミュート**: 接地＆実物理速度連動の材質別転がり音・衝突速度に応じた「コツン！」「カチッ！」「カラン！コロン！」リアルタイム衝突音・しかけ音・スター音・空き缶ゴールファンファーレ（外部音声ゼロ）
- **localStorage 永続化**: `ouchi-marble-save-v1`（例外環境ではメモリフォールバック）
- **バランス比較プリセット**: `proposal-balanced`（バランス調整済・既定）と `spec-baseline`（仕様書ベースライン）を URL クエリまたはデバッグAPIで即時切替可能
- **スマホ実機最適化**: 縦持ち片手親指ゾーン・横持ち両手親指ドック・小型 iPhone SE 対応・`100dvh`/セーフエリア・縦画面向け3Dカメラ補正・タッチリップル・iOS Web Audio 解除・回転追従

---

## PCサーバー不要での遊び方・配信

### 1. 静的Webホスティング（GitHub Pages 等・スマホからURLを開くだけ）
- 外部通信ゼロ・相対パス出力（`base: './'`）の純粋な静的サイトとして動作します。
- リポジトリルートに `.github/workflows/pages.yml` を配置済みのため、GitHub Pages へデプロイすれば PC を起動せずスマホのブラウザからURLを開くだけでそのまま遊べます。

### 2. 単一HTMLポータブル版（サーバー不要・オフライン動作）
```powershell
cd D:\idea\builds\ouchi-marble\prototype
npm.cmd run build:portable
```
`dist-portable/ouchi-marble.html` に JS/CSS を完全インライン化した1枚ファイルが出力されます（ローカルサーバー不要でそのまま開けます）。

---

## 開発時の起動方法

```powershell
cd D:\idea\builds\ouchi-marble\prototype
npm.cmd install
npm.cmd run dev
```

### ビルドとテスト

```powershell
npx.cmd tsc --noEmit
npm.cmd test
npm.cmd run build
```

### バランス比較プリセットでの起動
- バランス調整済（既定）: `?preset=proposal-balanced`（クエリ不要）
- 仕様ベースライン比較: `?preset=spec-baseline`

主要パラメータは [`src/balanceConfig.ts`](src/balanceConfig.ts) に集約されています。

---

## 操作方法

| 操作 | タッチ／マウス | キーボード（PC補助） |
|---|---|---|
| しかけ発動（`ぽん！`） | 下部 `ぽん！` ボタン、または 3Dキャンバス任意位置タップ | `Space` / `Enter` |
| 視点切替 | 右上 4ボタン（`めせん` `うしろ` `よこ` `ぜんたい`） | `1` `2` `3` `4` |
| カメラ動き切替 | 右上 `なめらか` / `パッと` ボタン | — |
| やりなおし | ゴール画面 `もういちど` 等 | `R` |
| おと ON / OFF | 右上 音量ボタン | `M` |

---

## ユニットテスト・ヘッドレス戦略シミュレーション

```powershell
npm test
```

以下の自動検証を実行します:
- `src/core/courses.test.ts`: 全3コースのセグメント始終点連続性（`< 0.02`）、全9ギミック猶予時間（`0.85s 〜 1.05s`）、スター軌道距離、全UI文言の漢字ゼロチェック、`localStorage` 保存・復元・例外フォールバック
- `src/core/simulation.test.ts`: 複数戦略（無操作 `idle`、0.2s連打 `spam`、単発早押し復帰 `single_early_then_recover`、安全早押し `safe_nice`、引きつけ `late_perfect`、1回失敗復帰 `fail_once_then_clear`、案4-Bスター分岐比較）のヘッドレスシミュレーション

---

## 検証用デバッグフック・`data-testid`

ブラウザ上で `window.__OUCHI_MARBLE_DEBUG__` を公開しています。

### 主なメソッド
- `getState()`: 現在画面・コース・フェーズ・視点・カメラ座標/FOV/ロール角・物理状態（`physicsEngine: 'rapier3d'`, `marblePos`, `marbleQuat`, `marbleSpeed`, `marbleAngularSpeed`, `marbleGrounded`, `collisionCount`, `marbleCollisionCount`, `stuckRecoveryCount`, `marbleCount`）・ビー玉表示状態・判定中ギミック・最新判定・最新失敗（理由含む）・各種メトリクス・セーブデータを取得
- `startCourse(courseId, cameraMode?)`: `'desk' | 'breakfast' | 'bath'` を即開始
- `triggerPon()`: `ぽん！` 入力を実行
- `setCamera(mode, instant?)`: `'first' | 'third' | 'side' | 'overview'` に切替
- `setSmoothCamera(smooth)` / `setMuted(muted)` / `setMarbleCount(1 | 3)` / `goTitle()` / `startReplay()`
- `stepSimulation(seconds)`: 固定ステップで決定論的に時間進行＋描画更新
- `seekToGimmick(gimmickIndex, windowRatio?)`: 指定ギミックの判定付近へ即時シーク
- `setPreset('spec-baseline' | 'proposal-balanced')` / `setBalanceConfig(partial)`: ランタイムでバランス設定を切替

### 主な `data-testid`
- 画面ルート: `screen-title`, `screen-play`, `screen-goal`, `screen-replay`, `game-canvas`
- タイトル: `course-card-desk`, `course-card-breakfast`, `course-card-bath`, `title-cam-first`, `title-cam-third`, `title-cam-side`, `title-cam-overview`, `btn-marble-count`, `portrait-hint`, `btn-mute`
- プレイ: `btn-back`, `hud-course-name`, `hud-stars`, `hud-progress`, `cam-btn-first`, `cam-btn-third`, `cam-btn-side`, `cam-btn-overview`, `btn-cam-smooth`, `hud-banner`, `btn-pon`
- ゴール: `goal-hanamaru`, `goal-stars`, `goal-time`, `goal-perfect`, `goal-score`, `goal-fails`, `btn-fp-replay`, `btn-again`, `btn-next`, `btn-select`
- リプレイ: `replay-badge`, `replay-progress`, `btn-replay-again`, `btn-replay-done`
