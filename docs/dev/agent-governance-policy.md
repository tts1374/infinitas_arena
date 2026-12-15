# Custom Agent と project Skill の運用方針

[Issue #252](https://github.com/tts1374/infinitas_arena/issues/252) の結論として、Custom Agent 0・project Skill 0 の運用を継続する。

## 現状と維持する理由

[Issue #205 の採用記録](issue-205-trial.md) に沿い、親 Codex が調査・実装・検証を進め、必要に応じて標準 subagent を使う。
常時参照するルート文書は [AGENTS.md](../../AGENTS.md) 45 行、[WORKFLOW.md](../../WORKFLOW.md) 8 行、[QUALITY.md](../../QUALITY.md) 19 行の計 72 行。

`npm run check:agents` は [検査スクリプト](../../scripts/check-agent-definitions.mjs) を実行する。
リポジトリ内の検査対象は `.codex/agents`、`.codex/skills`、`.agents/skills` で、いずれも未作成または空であることを求める。
[.codex/config.toml](../../.codex/config.toml) は `model` と `model_reasoning_effort` の 2 項目に制限する。
現行の構成はこの検査を通過し、72 行の入口と 0 定義の運用が機能している。

リリースの実行は [scripts/release/](../../scripts/release/) と [package.json](../../package.json) の `npm run release:phase-d` などでカバーする。
事前確認は [リリースチェックリスト](../release_preflight_checklist.md)、作業レイヤごとの注意事項は local AGENTS.md で確認できる。
既存の定型作業はこれらで扱えており、現時点で project Skill を追加する実需は確認されていない。
実需がない段階では、例外の導入効果より、[旧方式の隔離履歴](../archive/issue-205-legacy/) にある 8 Agent・15 Skill（定義関連 53 ファイル）規模への再肥大化のリスクが大きい。

## 0 定義を再評価する契機

次のいずれかが実運用で顕在化したとき、具体例を添えて別 Issue で再評価する。

1. リリース、DO・保存データの互換移行、破壊的変更などの高リスク定型作業で、スクリプトや手順書だけでは防げない手順漏れや手戻りが繰り返される。
2. 複数の作業環境や自動化フローで、同じ専門手順を必要なときに呼び出し、再現する実需が生じる。
3. ルート 3 文書（計 72 行水準）や local AGENTS.md への手順追記が増え、常時読む文書の軽量性を圧迫し始める。

別 Issue では、発生した作業と支障、既存のスクリプトや手順書での対応結果を確認する。
文書の増加が契機になった場合は、増えた手順の配置と参照頻度を記録する。
0 定義の継続と例外の採否は、その再評価で判断する。

## 将来 project Skill を例外で許容する基準

例外を導入する場合は、以下のすべてを満たす。段階的開示（Progressive Disclosure）では、対象作業のときだけ詳細手順を読む。

1. **常時読込の行数**
   ルート 3 文書の計 72 行水準を維持し、常時読む手順を増やさない。
   詳細手順は該当作業で呼び出す Skill に置く。
2. **対象作業**
   高リスクかつ反復する定型作業に限る。固定役割、ABCD フェーズ、定型計画書など旧方式の再導入は禁止する。
3. **Custom Agent 0 の原則**
   `.codex/agents` の 0 定義と `.codex/config.toml` の `model`・`model_reasoning_effort` のみの制約は原則として維持する。
   独立レビューや並列作業が必要な場合は標準 subagent を使う。
4. **上限と承認**
   Skill の数は必要最小限とし、導入時の Issue で初期上限を明示する（例として 1〜2 件）。
   Skill の追加・更新には、PR で人間の明示承認を必須とする。
5. **検査と試験**
   例外の導入と同じ変更で `check:agents` を更新し、明示的な許可リスト（allowlist）、定義数の上限、必須構成を検査する。
   必須構成には、許可した配置先と Skill のエントリーファイルおよび必須メタデータを含める。
   正常系で許可 Skill が通過し、負試験で未許可 Skill・Custom Agent・上限超過の定義をそれぞれ拒否することを確認する。
