# 本番リリース前チェックリスト

このチェックリストは、Ph1 の本番リリース判定をこのリポジトリ上でそのまま進めるための実務用シートです。
`AGENTS.md`、`WORKFLOW.md`、`QUALITY.md`、`docs/design/*` を前提にしています。

## 使い方

1. リリース対象ブランチを `main` から切る
2. このファイルを開いたまま、各項目を上から順に埋める
3. 未実施や失敗が 1 つでも残っている間は本番リリースしない
4. 必要なら結果を PR 本文やリリースノートへ転記する

---

## 0. リリース情報

- [ ] 対象日: `YYYY-MM-DD`
- [ ] 担当者:
- [ ] 対象ブランチ:
- [ ] `BASE_SHA` 記録済み
- [ ] 対象バージョン:
- [ ] 非公開の作業差分が混ざっていない

メモ:

```text
BASE_SHA:
Release version:
Notes:
```

---

## 1. 事前ブロッカー解消

このセクションは「今のリポジトリでは先に片付けるべき項目」です。

- [x] CI workflow が存在する
  - 期待内容: typecheck / build / test を自動実行
  - 現状メモ: `.github/workflows/ci.yml` と `.github/workflows/release-desktop.yml` が存在する
- [x] Lint コマンドが存在する
  - 期待内容: ルートまたは workspace から再現可能
  - 現状メモ: ルート `package.json` に `npm run lint` が定義されている
- [x] Worker テストの実行導線が存在する
  - 期待内容: README や script なしでも同じコマンドで再実行できる
  - 現状メモ: ルート `package.json` に `npm run test:worker` が定義されている
- [x] リリース手順書がある
  - 最低限必要: Worker デプロイ手順、client 配布手順、ロールバック手順
  - 現状メモ: `apps/worker/README.md` に LOBBY Worker deploy 手順、下記 §4.1 に desktop release 手順がある
- [x] バージョン表記が揃っている
  - 確認対象:
  - `package.json`
  - `apps/client/package.json`
  - `apps/client/src-tauri/tauri.conf.json`
  - `apps/client/src-tauri/Cargo.toml`
  - 現状メモ: root / client / worker / update-worker / shared / Tauri / Cargo の version を `1.0.1` に統一済み

---

## 2. リポジトリ健全性

- [ ] `git status --short` がクリーン
- [ ] 目的外 diff がない
- [ ] 生成物を意図せずコミットしていない
- [ ] UTF-8 without BOM / LF の逸脱がない
- [ ] `main` を base にしている

実行メモ:

```powershell
git status --short
git rev-parse --abbrev-ref HEAD
git merge-base HEAD main
```

---

## 3. 自動検証

`QUALITY.md` の「技術的検証」に対応します。

### 3.1 Typecheck

- [ ] ルート TypeScript typecheck 成功

```powershell
npm run typecheck
```

### 3.2 Client build

- [ ] client production build 成功

```powershell
npm run build:client
```

### 3.3 Rust / Tauri buildability

- [ ] Rust 側 `cargo check` 成功
- [ ] 必要なら Tauri test build 成功

```powershell
cd apps/client/src-tauri
cargo check
cd ..
cd ..
npm --workspace @infinitas/client run tauri:build:test
```

### 3.4 Worker buildability

- [ ] Worker typecheck 成功
- [ ] Worker dry-run deploy 成功

```powershell
npm --workspace @infinitas/worker run typecheck
cd apps/worker
npx wrangler deploy --dry-run
```

### 3.5 Tests

- [ ] client stats test 成功
- [ ] Worker/DO テスト成功
- [ ] 追加した自動テストがあれば全件成功

```powershell
npm run test:client-stats
```

Worker テスト実行コマンド:

```powershell
npm run test:worker
```

### 3.6 Lint

- [ ] lint 成功

```powershell
npm run lint
```

---

## 4. Worker / Cloudflare 確認

- [x] `apps/worker` の deploy 手順書または runbook がある
- [ ] GitHub Actions `Deploy infinitas-arena Worker` workflow が実行可能
- [ ] Worker deploy 用 GitHub Secrets を確認した
  - `CLOUDFLARE_API_TOKEN_WORKER`
  - `CLOUDFLARE_ACCOUNT_ID`
- [ ] Worker smoke check 用 GitHub Variable を確認した
  - `CLOUDFLARE_WORKERS_SUBDOMAIN`
- [ ] `wrangler.toml` の本番設定を確認した
- [ ] Durable Object migration tag が意図通り
- [ ] preview と production の混同がない
- [ ] 本番 deploy 実行者と権限を確認した
- [ ] ロールバック時に戻すバージョンを控えた

確認対象:

- `apps/worker/wrangler.toml`
- `.github/workflows/deploy-worker.yml`
- `apps/worker/README.md`
- Cloudflare dashboard の DO / Worker

手動 deploy コマンド:

```powershell
npm --workspace @infinitas/worker run deploy
```

GitHub Actions 手動 deploy:

```text
Workflow: Deploy infinitas-arena Worker
Smoke check: /api/charts?play_style=SP&level_filter=ANY
```

### 4.1 Desktop updater release

- [ ] Tauri のバージョンが最新の公開版より新しい。初回移行では `latest.json` が未添付の GitHub Release `v2.0.1` のタグと比較する
- [ ] GitHub Secrets を確認した
  - 署名用の `TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。既存クライアントが信頼する公開鍵に対応する鍵を使う
  - R2 ブリッジ用の `CLOUDFLARE_API_TOKEN_RELEASE`、`CLOUDFLARE_ACCOUNT_ID`
- [ ] GitHub Variables を確認した
  - 対戦 API 用の `CLOUDFLARE_WORKERS_SUBDOMAIN`
  - R2 ブリッジ用の `PUBLIC_R2_BASE_URL`、`CLOUDFLARE_R2_BUCKET`（後者の既定値は `infinitas-arena-updates`）
- [ ] `Release Desktop` の `dry-run` で検証・署名付きビルド・成果物3点の生成を確認した。Actions 成果物のアップロード、GitHub Release 公開、R2 書き込み、公開版とのバージョン比較は省略する
- [ ] 本番実行後、ドラフトに `app.msi`、`app.msi.sig`、`latest.json` がそろってから公開され、GitHub 側の post-check が成功した
- [ ] Release 本文と `latest.json` の `platforms["windows-x86_64"].url` がともに `https://github.com/tts1374/infinitas_arena/releases/download/v<version>/app.msi` を指す
- [ ] [新クライアントの更新先](https://github.com/tts1374/infinitas_arena/releases/latest/download/latest.json) と旧クライアント向け R2 `channels/stable/latest.json` が同一で、R2 の post-check が成功した
- [ ] v2.0.0 / v2.0.1 から R2 経由で今回の版へ更新できる。今回の版では GitHub の更新先を使う

`Release Desktop` は GitHub の公開確認後にだけ R2 に `channels/stable/latest.json` を同期します。R2 の書き込みは Wrangler v4 の `--remote` で行います。新しい MSI と署名は GitHub Releases Assets で配布します。`contents: write` は `github_release` ジョブで組み込みの `github.token` に付与されます。

公開または R2 同期で失敗した場合は、同じ実行の **Re-run failed jobs** で再試行します。同じ実行のドラフトに添付済みの成果物は照合して再利用します。公開済みなら同じコミットと成果物の一致を確認して post-check から再開します。ドラフトの成果物が一致しない場合や別の実行のドラフトがある場合は停止するため、そのドラフトと対象コミットを確認してください。再試行中に新しい版が最新になっていれば、古いマニフェストの R2 書き込みは停止します。

`MIN_SUPPORTED_CLIENT_VERSION` を GitHub Releases 対応版まで引き上げてから、R2 ブリッジの撤去を行います。

### 4.2 Desktop・Web・Worker の配布順序

`npm run release:phase-d` は Desktop → Web → Worker の順に実行します。既定では各ワークフローの成功を待ちます。順に配布する場合はこの既定を使います。対戦の終了確認は運用担当が行います。

`release:phase-d -- --dry-run` は操作計画を表示します。リリースノートは、`Release Desktop` で3点の成果物を公開した後に更新できます。本文のダウンロード URL は GitHub Releases のバージョン付き URL です。`--download-url` を渡す場合は同じ URL を指定します。旧引数の `--public-r2-base-url` と `--create-release-if-missing` は読み飛ばすため、既存の呼び出しから順次外せます。

最小対応版を引き上げる場合は [回帰防止追補 §6](design/10_regression_guard_addendum.md) に従って段階配布します。以下は対象版のマニフェストと Worker 設定を含む `main` から実行する例です。`$version` に対象版、`$previousTag` に直前のリリースタグを指定します。まず両方のコマンドに `--dry-run` を付けて計画を確認します。

1. Desktop と Web を先行公開します。

   ```powershell
   npm run release:phase-d -- --version $version --from-ref $previousTag --no-bump-min-supported --no-push --force-desktop-release --force-web-deploy --skip-worker-deploy --no-update-release-notes
   ```

2. 新しい Desktop 版の配布と Web の公開を確認し、旧クライアントで進行中の対戦がすべて終了するまで待ちます。Host 開催の切り替えを含む場合は、同追補 §7 の公開条件も確認します。
3. Worker だけをデプロイし、最小対応版を引き上げます。

   ```powershell
   npm run release:phase-d -- --version $version --from-ref $previousTag --no-bump-min-supported --no-push --skip-desktop-release --skip-web-deploy --force-worker-deploy --no-update-release-notes
   ```

`--no-bump-min-supported` は最小対応版のソースを書き換える操作を省略します。Worker の最低対応版は、デプロイ対象の `wrangler.toml` に従います。

---

## 5. 仕様準拠チェック

### 5.1 FSM / Protocol

- [ ] `LOBBY` 内 ready 管理から `PICKING -> PLAYING -> RESULT -> CLOSED` への遷移を確認
- [ ] `client_msg_id` による重複排除を確認
- [ ] `expected_key` enforcement を確認
- [ ] host 権限制御を確認
- [ ] `LobbyDirectoryDO` の公開・非満員・`LOBBY`・TTL フィルタを確認

参照:

- `docs/design/01_fsm.md`
- `docs/design/02_ws_protocol.md`
- `docs/design/03_data_model.md`
- `docs/design/07_constants.md`

### 5.2 Source I/O

- [ ] `inf-notebook` で `SCORE` / `MISSCOUNT` が取れる
- [ ] `inf_daken_counter` で `SCORE` / `MISSCOUNT` が取れる
- [ ] `observed_key == expected_key` のみ採用される
- [ ] source 障害時に `SOURCE_UNAVAILABLE` が出る

参照:

- `docs/design/06_source_io_spec.md`

---

## 6. 手動 E2E

`QUALITY.md` の E2E 要件に対応します。可能なら 2 人・2 台で記録を残します。

### 6.1 ARENA

- [ ] create
- [ ] join
- [ ] ready
- [ ] pick
- [ ] play 1 ラウンド以上
- [ ] result 表示

### 6.2 BPL (3 round)

- [ ] create
- [ ] join
- [ ] ready
- [ ] pick
- [ ] play 1 ラウンド以上
- [ ] result 表示

### 6.3 例外系

- [ ] `players < 2` で START 不可
- [ ] 重複 pick の差し替え
- [ ] `TIMEOUT` 発生
- [ ] `FORCE_ADVANCE` 動作
- [ ] `SKIP_HOST_ASSIGN` が v1 では拒否され、強制確定は `FORCE_ADVANCE` で扱うことを確認
- [ ] `ROOM_STATE_LOST` 表示と room close

記録テンプレート:

```text
Date:
Mode:
Players:
Source:
Result:
Issues:
```

---

## 7. Client 出荷準備

- [ ] 表示崩れがない
- [ ] 音声キューが状態遷移で停止する
- [ ] ルーム解散時に音声が残らない
- [ ] local result JSON 保存を確認
- [ ] 設定保存を確認
- [ ] 初回起動導線を確認
- [ ] 配布物の格納先を決めた
- [ ] 配布ファイル名と版番号を決めた

確認対象:

- `apps/client/src-tauri/tauri.conf.json`
- `apps/client/src-tauri/Cargo.toml`

---

## 8. リリースノート / 運用

- [ ] 変更点を 3-10 行で要約した
- [ ] 既知の制約を記載した
- [ ] サポート対象外を記載した
- [ ] 障害時の連絡先または対応手順を決めた
- [ ] ロールバック条件を決めた
- [ ] deploy 実施時刻を決めた

最低限書く内容:

```text
- 何ができるようになったか
- 何はまだ未対応か
- 既知の注意点
- 問題が出た場合の戻し先
```

---

## 9. 最終 Go / No-Go

- [ ] 事前ブロッカーがすべて解消済み
- [ ] 自動検証がすべて成功
- [ ] 手動 E2E がすべて完了
- [ ] 本番 deploy 手順を第三者が読んでも再現できる
- [ ] ロールバック手順を第三者が読んでも再現できる
- [ ] 既知課題を許容したうえで release する判断が明文化されている

判定:

```text
GO / NO-GO:
Decision by:
Reason:
```

---

## 補足

2026-03-09 時点でローカル確認できている項目:

- `npm run lint`: 成功
- `npm run typecheck`: 成功
- `npm run build:client`: 成功
- `cargo check` (`apps/client/src-tauri`): 成功
- `npm --workspace @infinitas/worker run typecheck`: 成功
- `npx wrangler deploy --dry-run` (`apps/worker`): 成功
- `npm run test:client-stats`: 成功
- `npm run test:worker`: 成功
- `npm --workspace @infinitas/update-worker run build`: 成功

2026-03-09 時点で未整備または要補強の項目:

- GitHub 上での `Deploy infinitas-arena Worker` 手動実行結果
- GitHub 上での `Release Desktop` 手動実行結果
