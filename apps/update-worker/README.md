# update-worker

この package は Tauri 2 updater の旧動的更新 API を実装しています。廃止・整理は Issue #257 の対象です。

## 現行のデスクトップ配布

[Release Desktop](../../.github/workflows/release-desktop.yml) は GitHub Release のドラフトに `app.msi`、`app.msi.sig`、`latest.json` を添付してから公開します。新しいクライアントは [GitHub Releases の latest.json](https://github.com/tts1374/infinitas_arena/releases/latest/download/latest.json) を参照します。

GitHub の公開確認後、v2.0.0 / v2.0.1 向けに同じ `latest.json` を R2 の `channels/stable/latest.json` へ同期します。両方のマニフェストが GitHub Releases のバージョン付き `app.msi` を指します。現行の配布フローには動的更新 API や KV の更新はありません。`MIN_SUPPORTED_CLIENT_VERSION` を GitHub Releases 対応版まで引き上げた後で R2 ブリッジを撤去します。

署名と対戦 API の設定には `TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`、`CLOUDFLARE_WORKERS_SUBDOMAIN` が必要です。R2 ブリッジには `CLOUDFLARE_API_TOKEN_RELEASE`、`CLOUDFLARE_ACCOUNT_ID`、`PUBLIC_R2_BASE_URL` を使います。`CLOUDFLARE_R2_BUCKET` を省略した場合の接続先は `infinitas-arena-updates` です。実行手順は [本番リリース前チェックリスト](../../docs/release_preflight_checklist.md#41-desktop-updater-release) を参照してください。

## 旧動的更新 API

- Worker は `infinitas-arena-update-api`
- `APP_KV` は KV namespace `infinitas-arena-config`。設定キーは `app:stable:latest` と `app:update:disabled`
- `APP_BUCKET` は R2 bucket `infinitas-arena-updates`
- `DOWNLOAD_BASE_URL` は旧方式の MSI 配布 URL のベース

`GET /api/app/update?version=1.0.0&target=windows-x86_64` は、更新無効時と最新版以降のクライアントには `204 No Content` を返します。最新版の設定が未設定または無効の場合は `500` を返します。更新可能な場合は `200 OK` と `version`、`url`、`signature` を返します。

この Worker の旧オブジェクトキーは `bpl-app/stable/<version>/windows-x86_64/` です。MSI の URL は `DOWNLOAD_BASE_URL` とオブジェクトキーから組み立て、署名は同じパスの `app.msi.sig` から読み出します。

ローカル挙動は `npm --workspace @infinitas/update-worker run dev`、バンドルは `npm --workspace @infinitas/update-worker run build` で確認できます。
