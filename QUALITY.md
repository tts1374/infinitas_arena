# 製品検証

検証面の正本は現在の `.github/workflows/validate-reusable.yml` と各package script。
製品テスト・契約検査を削除/弱体化しない。変更testが標準対象外なら明示実行する。

- quick: lint、root typecheck、client stats、Worker tests、および基点CIが持つ追加検証。
- full: quickにclient build、cargo check、Worker bundle dry-runを加え、基点CIが持つclient unit・integration・cargo testも保つ。
- 常時: 差分/対象範囲、UTF-8 no BOM/LF、意図しない生成物/lockfile変更がないこと。
- FSM/WS: state遷移、host権限、現在ラウンド、expected_key、冪等性、deadline/TTL、再接続、ROOM_STATE_LOST、公開ロビーを検証する。
- ロビー: probe後の新summary、同tick・delete/recreate、reorder、growth/reclaim、保存復元互換を確認する。
- 連携ツール: 打鍵カウンタv3（`daken_counter_v3`、ローカル API v1）の確認中・接続済み・未接続、有効化手順、譜面照合、現在ラウンドへの提出、SOURCE_UNAVAILABLE と SKIP 導線を確認する。
- v2.0.0 入室: v1.5.0 や旧連携ツールが拒否され、打鍵カウンタv3 の v2.0.0 が入室できることを確認する。旧設定、保存済みのリザルト手帳（`inf-notebook`）・Reflux（`reflux`）の DO record と対戦アーカイブ・統計・開催履歴の読取互換を確認する。
- ライブスコア: 通常ルームの750ms即時中継・5秒失効と、開催専用の2秒集約・8秒失効を確認する。現行ラウンド・世代・対象者・接続の検証、Storage書込・alarm設定・FSM変更・`ws.recv`・重複記録がないこと、停止・正常終了・確定・退出・再接続時の表示と確定結果からの分離を確認する。
- 対戦経路に影響する場合: create→ready→pick→play→result、duplicate pick、TIMEOUT/FORCE_ADVANCE、SKIP_HOST_ASSIGN拒否、ROOM_STATE_LOST。
- UI: 指定wireframe/画像のpath、実画面との対応、text/layout/visibility/placement/overflow/responsiveと操作を確認する。
- 保存/互換: writerとreaderの往復、旧データの復元、破壊的変更の適用順とrollbackを確認する。
- 秘密/操作権限/本人データ/外部公開を保つ。GitHub書込みはURL/id/read-backで確認する。

重要契約変更は独立レビューを受ける。findingには処置・検証証拠・残リスクを対応付ける。
未解決Blocker/Must fixと必須検証の未完を残したままCOMPLETEとしない。
`check:agents` は、有効Custom Agent/project Skillが0であることを検査する。現状維持と再評価の基準は [運用方針](docs/dev/agent-governance-policy.md) を参照する。
