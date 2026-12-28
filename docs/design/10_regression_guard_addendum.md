# 回帰防止追補仕様（Ph1）

## 0. 目的
本追補は、`docs/design/01-08` のうち回帰を起こしやすい契約境界を最小差分で補強する。

対象:
- Source 契約
- `ROOM_STATE_LOST` 失敗モード
- `RESULT_READY` payload 形状
- ローカル保存の互換/移行ルール

## 1. Source 契約（固定）

### 1.1 SourceType 列挙
`SourceType` の受理列挙値は次で固定する。
- `inf_daken_counter`
- `inf-notebook`
- `daken_counter_v3`
- `reflux`

### 1.2 運用プロファイル
- v2.0.0 から通常ルームと開催の入室は `daken_counter_v3` に限定する。保存・復元では旧 source 値を維持し、切替前の対戦で進行中の確定結果提出は従来どおり処理する。
- ルーム参加中の source 変更は禁止。
- `inf_daken_counter` は legacy/deprecated とし、運用有効化しない構成では `ROOM_JOIN` を拒否できる。
- legacy source の有効/無効を切り替える場合は、`02/03/06/07` と `QUALITY.md` を同一PRで更新する。

## 2. `ROOM_STATE_LOST` 契約（固定）

- `CloseReason` に `ROOM_STATE_LOST` を含める。
- DO が復元不能または必須状態欠落を検知した場合は、`ROOM_STATE_LOST` を返却/通知する。
- `ROOM_STATE_LOST` ではクライアントはブロッキングダイアログを表示する。
- `ROOM_STATE_LOST` では部分結果の表示はローカル snapshot を正とする。

## 3. `RESULT_READY` payload 最小スキーマ（固定）

`RESULT_READY.payload` は以下を最低限満たす。

- `summary`
  - `match_id`
  - `mode`
  - `win_metric`
  - `total_rounds`
  - `completed_rounds`
  - `winner_player_ids`
  - `is_draw`
  - `is_rated`
  - `rated_block_reason`
  - `rating_before`
  - `rating_after`
  - `rating_delta`
- `per_round.rounds[]`
  - `round_index`
  - `expected_key`
  - `display`
  - `round_started_at`
  - `played`
  - `winner_player_ids`
  - `results[]` (`player_id/status/metric_value/reason/submitted_at/submitted_by/source_meta`)
- `per_player.players[]`
  - `player_id`
  - `display_name`
  - `rounds[]`
  - モード別集計（ARENA: `total_points` 等、BPL: `round_wins` 等）

## 4. 互換/移行ポリシー（固定）

- ローカル保存は `schema_version` を必須とする。
- `schema_version` の互換ルール:
  - 加法的変更（optional追加）は同一バージョン内で許容。
  - 破壊的変更はバージョンを上げる。
- 読み込み側は「現行 + 直前」のみサポートし、それ以前は空アーカイブへフォールバックする。
- 移行不能データは破棄せず、少なくとも読み込み失敗を検知できるログを残す。

## 5. 整合更新ルール（固定）

以下の変更は同一PRで更新する。
- `SourceType` またはクライアントの対応ソース変更: `02/03/06/07` + `QUALITY.md`。画面が変わる場合は `05` も同期する。
- `CloseReason` 変更: `01/02/07` + client 表示仕様
- `RESULT_READY` 変更: `02/03` + shared 型 + worker/client 利用箇所

## 6. 通常ルームの参加上限とライブスコア（Issue #277・#280）

- 通常ルームはホストを含めプレイヤー最大4人。各ルームの `max_players` は `2 | 3 | 4` とする。
- `ROOM_JOIN.payload.session_kind` の既定は `PLAYER`。旧観戦要求は `INVALID_JOIN_PAYLOAD` で拒否し、旧観戦接続属性は復元時に未入室として扱う。
- v2.0.0 クライアントを先に配布し、旧クライアントの進行中対戦の終了後に Worker の最小対応版を `2.0.0` に切り替える。通常・開催の保存スキーマは維持する。
- `LIVE_SCORE_UPDATE` は通常ルームの現在の参加ソケット・ラウンド・世代だけを対象に即時中継する。 `ws.recv`、重複排除、期限処理、状態の更新、Storage 書込を経ない。
- Client は双方の最新経過時間の小さい方でスコアを線形補間して点差を計算する。開始差は各観測の受信時刻と経過時間から推定するため、通信と観測の遅れを含む。取得停止・プレー中の5秒無更新ではライブ値を消し、正常終了の有効値は確定受理、同じラウンドでの再プレーの最初の有効な更新、またはラウンド終了まで暫定表示する。
- 最終結果・勝敗・統計・履歴は DO が受理した確定結果を使用する。

## 7. Host開催の分離契約（Issue #188）

| 境界 | 通常ARENA/BPL/BPL4 | `HOST_EVENT` |
| --- | --- | --- |
| 人数 | 既存2〜4人 | participant最大20人。専任Hostは別枠 |
| protocol | `ROOM_* / RESULT_*` | `EVENT_*`。通常snapshot/resultを送らない |
| 進行 | 既存TTL、自動次round/再戦 | Host主導。通常TTL/自動進行なし |
| score公開 | 既存契約 | 曲確定後のみ一斉公開。進行中はHostにも非送信 |
| 保存 | 通常room record/archive/stats | 別keyのevent record、別event history schema |
| lobby | 既存条件で公開 | PRIVATE固定、LobbyDirectory/auto-match/share非掲載 |

- 開催中の暫定値は専用 `EVENT_LIVE_SCORE_UPDATE / EVENT_LIVE_SCORE_SNAPSHOT` に限定し、通常の750ms即時中継とは分離する。現行曲・世代・対象player・接続・未確定状態を検証する。曲別・総合結果・履歴と内部提出型はライブ表示から分離する。
- 開催ライブ更新では `ctx.storage.put`、`persistRoomRecord`、`ctx.storage.setAlarm`、`seenClientMessageIds`、冪等記録、`ws.recv` を呼ばない。DOは初回を即時、以後はインメモリの予約1件で配信間隔を2,000ms以上に保つ。再接続は同じ曲の現在値を取得できる。
- 切断/退出/Kick/SKIPでは該当者の値を破棄し、残りの更新があるときだけ集約を予約し直す。曲別結果・選曲・無効化・締切・開催終了・全切断ではライブ状態と予約を破棄する。確定受理済みplayerの遅着更新を無視する。Clientは8秒無更新で「取得停止」に切り替え、正常終了・確定値を時間失効から除外する。
- v2.0.0 未満の通常・開催の新規入室とソケット再接続は snapshot を送る前に拒否する。新clientは旧server/未知capabilitiesで開催だけを無効にする。
- 開催のReady撤去・START_ROUNDの意味変更はbreaking。protocol2/live snapshot2/DO record2/history2を同一変更で固定し、通常Readyを維持する。capabilities/HTTP create/WS join/client支持判定はprotocol2に厳格一致し、未知snapshotを新方式でrenderしない。開催SET_READY/readyを残して自動trueにする代替は採らない。
- `room_kind`欠落recordは通常として従来hydrateする。event recordを通常roomへhydrateせず、不正event recordは`ROOM_STATE_LOST`とする。ローカルpartial履歴は受信済み表示用であり、server確定結果や再開の代用にしない。
- 開催は既存`ROOM_DO` bindingを使い、新binding/migrationを追加しない。通常recordと開催recordのstorage keyを分ける。
- Hostの300秒期限は絶対時刻で保持し、再接続試行、alarm、再起動で延長しない。保存成功前にACK/公開しない。
- event historyは通常archive/statistics/personal bestへ流さず、未知schemaの原本を保持する。
- DO schema1はLOBBYを含む全phaseで自動hydrate/migrationしない。旧合同の対象集合、round/名簿/N、絶対期限、private submission、revision、冪等記録を再解釈せず、未対応/不正recordは既存ROOM_STATE_LOST境界でfail-closed・原本保持とする。空開催生成/silent reset/手動record削除を復元の代替にしない。隔離/cleanup仕様の拡張やlegacy DO read adapterはReplanを要する。
- 公開切替は旧runtimeで新規受付停止→既存開催終了/最終履歴回収→生存terminalの既存1800秒retention満了と既存cleanup→復元可能schema1 record/旧接続なし（activeとterminal双方）の証拠→新server/client切替→検証後新規受付の順とする。activeゼロ、PR未merge、default flag=falseだけでは不存在証拠にしない。TTL短縮/新しい5分強制終了へ置換しない。確認不能なら公開を停止する。この公開gateはCコード作成gateとは別である。
- history2はlive participant型と分離したDTOで新保存し、直前history1を専用validator/メモリ内読取adapterで支持する。v1のreadyを表示/計算/参加意思へ再解釈せず、保存済み対象・順位/pt・無効・complete/partialを保持する。v1 key/JSON原本は上書きせず、v2専用key/`.v2.json`へ保存、同IDの読めるv2を一覧で優先する。未知/破損原本は保持し、表示不能を明示する。Tauri履歴一覧はv1/v2 localStorage読取、Rust JSON保存のみ、ディレクトリ自動走査なし。受信/保存成功/完全同期を区別する。
- rollbackも新規受付停止→既存v2終了/結果保存回収→生存terminalの既存1800秒retention満了/cleanup→復元可能schema2 record/接続なしの証明を必要とする。activeゼロだけでは不十分、証明不能なら停止する。schema2が残る間はschema2を読めるruntimeで回収し、v1-only serverへ無条件に戻さない。history1/2原本を削除しない。旧clientがhistory2を読めなければ未知schema表示で保持する。
- Host開催contractを変更する場合は`01/02/03/05/06/07/10`、shared型、worker/client consumer、契約testを同一変更で同期する。
