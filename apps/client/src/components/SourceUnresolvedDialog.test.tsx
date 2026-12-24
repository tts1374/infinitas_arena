import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SourceUnresolvedDialog as Dialog } from "../stores/source-store";
import { SourceUnresolvedDialog } from "./SourceUnresolvedDialog";

const expectedTarget = {
  title: "現在の曲",
  titleSearchKey: "expected-song",
  playStyle: "SP",
  difficulty: "ANOTHER",
  metricLabel: "EX SCORE",
  metricValue: 2100,
} satisfies Extract<Dialog, { kind: "unresolved_alias" }>["expectedTarget"];

const parsedResult = {
  ...expectedTarget,
  title: "受信した曲",
  titleSearchKey: "received-song",
  metricValue: 1800,
};
const mismatchReason = "不一致: chart_id / 曲名 / プレイスタイル / 難易度";

function render(dialog: Dialog) {
  const markup = renderToStaticMarkup(<SourceUnresolvedDialog dialog={dialog} onAction={() => undefined} />);
  assert.match(markup, /role="dialog" aria-modal="true" aria-labelledby="source-unresolved-title"/);
  const [, main, details] =
    markup.match(/^(.*)<details class="[^"]*">(<summary class="cursor-pointer">トラブルの詳細<\/summary>.*?)<\/details>/) ?? [];
  assert.ok(main && details, "技術情報は初期状態で閉じた詳細に表示する");
  assert.doesNotMatch(main, /source[=:]|originLabel|chart_id|title_search_key|曲名alias|recent|NB-|inf-notebook|EXSCORE|MISSCOUNT|[ABC]\. /);
  return { main, details };
}

test("譜面不一致の比較と安全な初期フォーカスを保ち、理由の内部表記を詳細に表示する", () => {
  const dialog = {
    id: "mismatch",
    kind: "unresolved_alias",
    source: "daken_counter_v3",
    originLabel: "daken_counter_v3 / raw label",
    expectedTarget,
    parsedResult,
    mismatchReason,
    forcePayload: {
      roundIndex: 0,
      expectedKey: {
        chart_id: 10,
        title_search_key: expectedTarget.titleSearchKey,
        play_style: expectedTarget.playStyle,
        difficulty: "ANOTHER",
      },
      expectedTarget: { ...expectedTarget, metricLabel: "EXSCORE" },
      parsedResult: { ...parsedResult, metricLabel: "EXSCORE" },
      mismatchReason,
      source: "daken_counter_v3",
      sourceMeta: {
        timestamp: "20261205-122500",
        difficulty: parsedResult.difficulty,
        title: parsedResult.title,
        titleSearchKey: parsedResult.titleSearchKey,
        chartId: 20,
        score: parsedResult.metricValue,
        misscount: 10,
        filePath: "",
      },
    },
  } satisfies Dialog;

  const { main, details } = render(dialog);
  assert.match(main, /連携ツール: 打鍵カウンタv3/);
  assert.match(main, /このラウンドの譜面.*現在の曲.*連携ツールから受け取ったリザルト.*受信した曲/);
  assert.match(main, /別の譜面をプレーした場合や判断がつかない場合は、「今回は登録しない」を選んでください。/);
  assert.equal(main.match(/>EX SCORE</g)?.length, 2);
  assert.match(main, />登録する<\/button>/);
  assert.match(main, /<button[^>]*autofocus=""[^>]*>今回は登録しない<\/button>/);
  assert.doesNotMatch(main, /daken_counter_v3|raw label/);
  assert.match(details, /source: daken_counter_v3/);
  assert.match(details, /originLabel: daken_counter_v3 \/ raw label/);
  assert.ok(details.includes(mismatchReason));
});

test("スコア特定不可では最近のプレー記録と再登録を案内する", () => {
  const dialog = {
    id: "partial",
    kind: "resolved_partial",
    source: "inf_daken_counter",
    originLabel: "inf_daken_counter",
    chart: { ...expectedTarget, playStyle: "DP", metricLabel: "BP", metricValue: null },
  } satisfies Dialog;
  const { main, details } = render(dialog);
  assert.match(main, /連携ツール: 旧打鍵カウンタ/);
  assert.match(main, /最近のプレー記録を取得できませんでした。.*今回の登録は行いません。.*再度リザルトを登録してください。/);
  assert.match(main, />DP<.*>BP<.*>不明</);
  assert.doesNotMatch(main, /inf_daken_counter|expected-song/);
  assert.match(details, /source: inf_daken_counter/);
  assert.match(details, /title_search_key: expected-song/);
});

test("譜面特定不可では曲名表記や設定の確認を案内し、詳細にエラーコードを表示する", () => {
  const dialog = {
    id: "catalog",
    kind: "unresolved_alias_catalog",
    source: "inf-notebook",
    originLabel: "inf-notebook / raw label",
    chart: { ...expectedTarget, titleSearchKey: null, metricValue: null },
    errorCode: "NB-UNRESOLVED-ALIAS",
  } satisfies Dialog;
  const { main, details } = render(dialog);
  assert.match(main, /連携ツール: リザルト手帳/);
  assert.match(main, /登録対象の譜面を特定できませんでした。.*今回の登録は行いません。.*曲名表記や設定を確認してください。/);
  assert.doesNotMatch(main, /raw label/);
  assert.match(details, /エラーコード: NB-UNRESOLVED-ALIAS/);
  assert.match(details, /originLabel: inf-notebook \/ raw label/);
});

test("同時刻に複数候補がある場合は候補数と確認案内を保つ", () => {
  const dialog = {
    id: "ambiguous",
    kind: "ambiguous_recent",
    source: "reflux",
    originLabel: "Reflux",
    chart: expectedTarget,
    candidateCount: 3,
    errorCode: "NB-AMBIGUOUS-RECENT",
  } satisfies Dialog;
  const { main, details } = render(dialog);
  assert.match(main, /連携ツール: Reflux/);
  assert.match(main, /同じ時刻のプレー記録の候補が複数見つかったため、今回の登録は行いません。.*連携ツールで今回のプレー記録を確認し、リザルトを登録し直してください。/);
  assert.match(main, /候補数: <strong>3<\/strong>/);
  assert.match(details, /エラーコード: NB-AMBIGUOUS-RECENT/);
  assert.match(details, /source: reflux/);
});
