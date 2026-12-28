# 連携ツール I/O 仕様

## 0. 対応範囲

- v2.0.0 のクライアントは打鍵カウンタv3（ローカル API v1）を使用する。
- Worker は通常ルーム・開催への入室で打鍵カウンタv3 のみ受理する。
- ファイル監視を使った過去の対戦・統計・開催履歴は保存時の source として読み込める。

## 1. 共通方針

## 1.1 採用対象
ルームの勝敗判定に使用する値は以下のみ。

- `SCORE` モード:
  - EX SCORE 絶対値
- `MISSCOUNT` モード:
  - miss count / bp

以下は採用しない。

- update差分値のみのスコア
- DJ LEVEL
- CLEAR TYPE
- ランプ
- オプション差による補正

---

## 1.2 同定キー
譜面同定は以下で行う。

- `play_style`
- `difficulty`
- `title_search_key`
- `chart_id`（任意。存在時は優先判定）

### expected_key
```text
(play_style, difficulty, title_search_key, chart_id?)
```

### observed_key
監視ソースから取得した情報を正規化して生成する。

### 採用条件
- `observed_key == expected_key`
- `round_index == current_round_index`
- 当該プレイヤーの当該ラウンドが未確定
- `chart_id` は双方にある場合のみ一致必須
- `daken_counter_v3` は §2 に従いローカル API v1 の譜面情報から曲マスタで ID を逆引きする。ID が欠落する提出の受理条件は [WS プロトコル](02_ws_protocol.md) に従う

これを満たす場合のみ `PLAYED` として採用する。

---

## 2. 打鍵カウンタv3（ローカル API v1）

入力:
- Tauri の Rust 側から `ws://127.0.0.1:{port}/api/v1?topics=play,result,screen`（既定 `8769`）へ `Origin` 無しで接続する。切断時は指数バックオフで再接続する

受信:
- `screen` と `result.data.status == "confirmed"` はすぐ通知する。`play` は 750 ms 間隔で通知する。有効な累積判定（PG/GR/GD/BD/PR）が最初に増えた観測時刻とサンプルを保持し、後続値は最新値に集約する。停止・無効化は間引きを待たず通知する

ライブスコア:
- 通常ルームの現行ラウンドにひもづく `active && valid` のプレーから EX SCORE、BP、取得可能なら PG/GR/GD/BD/PR の合計を送信する。最初の判定の観測時刻を経過時間 0 とし、同じ値の反復送信は省く。
- `active=false && valid=true` の曲終了フレームの EX SCORE / BP は即時中継する。取得不可、`valid=false`、切断ではライブ表示を停止する。同一ラウンドでも古い接続の初回判定時刻を復元できないプレーは、新しいプレーとしてライブ中継しない。[開発者向けローカル API v1](https://github.com/dj-kata/inf_daken_counter_obsw/blob/main/docs/developer-api.md#play)
- 開催では現行曲の参加対象かつ未確定のプレーに限り、`play.data.music` を曲マスタで照合して `EVENT_LIVE_SCORE_UPDATE` を送る。初回判定の観測時刻からの経過時間を使い、通常フレームを間引く。正常終了の有効値と取得停止は即時送信する。確定リザルトは従来の提出処理で扱う。

採用:
- PLAYING 中に観測したプレーをセッション・プレー ID で確定リザルトと対応づける。接続直後の再送や、プレーとの対応が確認できない結果は提出しない。対戦中の接続不可と映像の取得不可は `SOURCE_UNAVAILABLE` で知らせる
- `session_id` と `data.confirmation_sequence` の組で重複を除外し、セッションが変われば連番の記録をリセットする
- `data.music` の曲名・スタイル・難易度を曲マスタの完全一致または登録済み別名で照合する。同名候補はレベルと、曲マスタにある場合は総ノーツ数で絞る。全候補を取得して一意の ID を得た場合のみ現在ラウンドの照合キーと比較する
- `option.battle == true`、EX SCORE または BP が未取得（`null`）、曲マスタ取得失敗、一意に決まらない譜面は提出しない。途中終了（`dead`）の確定成績は取得値と途中終了の情報を使う
- 曲マスタ照合中も受信時のラウンド・世代・接続を固定し、切り替わった結果を提出しない

---

## 3. 設定と接続状態

- 設定画面で打鍵カウンタv3 の有効化手順を示す。利用者は打鍵カウンタv3 の基本設定で「ローカルAPIを有効にする」をオンにし、同じポート番号を保存する。
- 設定画面と参加中のルームで保存済みポートに接続する。設定画面では確認中・接続済み・未接続を表示する。未接続の場合は打鍵カウンタv3 の起動、有効化、ポート番号の確認を案内する。
- ポート番号は 1〜65535 の整数。ルーム参加中は変更不可。
- 旧設定にある source は `daken_counter_v3` として読み込み、監視パスは参照しない。DJ NAME・識別子・解禁や音声の設定、保存済みポートと旧既定値の移行ルールは引き継ぐ。

## 4. 読み取り異常と照合不能

- 対戦中の接続不可や映像の取得不可は `SOURCE_UNAVAILABLE` を表示し、対戦画面の「SKIP」へ案内する。
- 照合不能時は自動提出せず、受信した譜面情報とスキップの案内を表示する。現在のラウンド、世代、初回有効提出の判定は DO が行う。

## 5. Host開催へのsource接続

- ローカル API v1 の結果解析、譜面照合、`observed_key == expected_key`、source別の新着/重複判定を再実装しない。通常room/開催roomの提出先contextだけを切り替えるadapterを置く。
- 開催ではserver-authoritativeな`PLAYING/ACTIVE`、自分が当該`round_id`の`current_playing_player_ids`対象、未提出である場合だけ新着結果を`EVENT_ACTION(SUBMIT)`へ送る。Readyや連続参加設定を提出条件にしない。event/round/expected_keyを必ず照合し、通常のnotebook timestamp dedupeを維持する。読取/送信中を提出済みとせず、serverの受理ACKで確定する。
- 新曲開始や再接続で、監視済み結果を新しいプレーとして再送しない。端末側判定だけを安全境界とせず、serverのround/資格/最初の有効提出/idempotency検証と組み合わせる。
- 開始条件はリザルトの取得成功と分離する。正常な参加者/兼任Hostは毎曲のアプリ操作なしに連続プレーでき、ページ移動中も監視/提出を維持する。同曲を再選曲しても古い観測を新roundへ再提出せず、新しい初回有効観測だけを採用する。
- source読取り不能でも既存`SOURCE_UNAVAILABLE`表示と本人`SKIP`導線を提供する。休憩/切断中の未提出はHost締切まで自動欠場にしない。一時復帰は結果未確定・未提出なら同曲へ提出可、締切後は不可。Host切断中は有効SUBMITだけを続け、SKIPと進行は停止、全提出でもHost復帰まで公開確定しない。
- 専任Hostにはsource設定・監視・架空提出を要求しない。通常ルームと同じリザルト取得・譜面照合・異常通知を使う。
