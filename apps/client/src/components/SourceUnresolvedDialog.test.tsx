import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SourceUnresolvedDialog as Dialog } from "../stores/source-store";
import { SourceUnresolvedDialog } from "./SourceUnresolvedDialog";

test("打鍵カウンタv3 の照合失敗で譜面と対処を表示し、内部情報は閉じた詳細に入れる", () => {
  for (const metricLabel of ["EX SCORE", "BP"] as const) {
    const dialog = {
      chart: { title: "Fixture", titleSearchKey: "fixture", playStyle: "SP", difficulty: "ANOTHER", metricLabel, metricValue: 12 },
    } satisfies Dialog;
    const markup = renderToStaticMarkup(<SourceUnresolvedDialog dialog={dialog} onClose={() => undefined} />);
    const [, main, details] = markup.match(/^(.*?)<details[^>]*>(.*?)<\/details>/s) ?? [];
    assert.ok(main && details);
    assert.match(main, /打鍵カウンタv3/);
    assert.match(main, /譜面を特定できませんでした/);
    assert.match(main, /SKIP/);
    assert.ok(main.includes(metricLabel));
    assert.doesNotMatch(main, /title_search_key|DAKEN-CHART-UNRESOLVED|登録する/);
    assert.match(details, /title_search_key: fixture/);
    assert.match(details, /DAKEN-CHART-UNRESOLVED/);
    const eventMarkup = renderToStaticMarkup(<SourceUnresolvedDialog dialog={dialog} onClose={() => undefined} eventRoom />);
    assert.match(eventMarkup, /この曲をスキップする/);
    assert.doesNotMatch(eventMarkup, /「SKIP」/);
  }
});

test("別の曲の結果では双方の譜面を表示して再プレーとスキップを案内する", () => {
  const dialog = {
    expectedChart: { title: "24h Endurance Race", playStyle: "SP", difficulty: "HYPER" },
    chart: {
      title: "Time To Empress", titleSearchKey: "time to empress", playStyle: "SP", difficulty: "ANOTHER",
      metricLabel: "EX SCORE", metricValue: 1800,
    },
  } satisfies Dialog;
  const markup = renderToStaticMarkup(<SourceUnresolvedDialog dialog={dialog} onClose={() => undefined} />);
  assert.match(markup, /現在の課題曲とは異なる曲の結果を受信しました/);
  assert.match(markup, />課題曲<.*24h Endurance Race.*HYPER/);
  assert.match(markup, />受信曲<.*Time To Empress.*ANOTHER/);
  assert.match(markup, /課題曲をプレーし直してください/);
  assert.match(markup, /「SKIP」/);
  assert.doesNotMatch(markup, /譜面を特定できませんでした|title_search_key/);
});
