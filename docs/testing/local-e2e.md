# Local E2E (Windows)

この手順はローカル専用です。CI では実行しません。

## 前提

- Windows 環境
- `npm install` 済み
- `main` ブランチ
- Worker/Client の開発起動が可能

## 代表シナリオ実行

### 打鍵カウンタv3 でフル進行

両クライアントにローカル API v1 のモックを起動し、譜面照合に失敗した場合の案内と、正しいリザルトの自動提出を検証します。

```powershell
pwsh -File scripts/run-local-e2e.ps1 -Scenario daken-v3-full
pwsh -File scripts/run-local-e2e.ps1 -Scenario daken-v3-full -MatchCount 2
```

- `-MatchCount 2` を指定すると、host が RESULT で `RETURN_TO_LOBBY` を自動送信して次戦へ進みます。
- summary には `observed_match_ids` が記録され、再戦で match 識別子が分離されていることを確認できます。

## 2クライアント起動のみ（手動確認用）

```powershell
pwsh -File scripts/start-local-two-clients.ps1 `
  -E2E `
  -ClientCount 2 `
  -Scenario manual `
  -RoomId <ROOM_ID> `
  -JoinCode <JOIN_CODE>
```

## 生成物

`scripts/run-local-e2e.ps1` 実行時:

- runtime root: `testdata/runtime/e2e/<scenario>-<timestamp>/`
- イベントログ(JSONL): `logs/<client>/<client>.events.jsonl`
- state dump: `runtime/<client>/<client>.state.json`
- スクリーンショット: `runtime/<client>/<client>.latest.png`
- 失敗時証跡: `artifacts/failure-*/`
- 投入 fixture 実体: `artifacts/fixtures/`

## 補足

- `INF_ARENA_E2E=1` は Tauri プロセス環境変数として起動スクリプトが自動設定します。
- 通常起動では E2E 用 command/API は無効です。
