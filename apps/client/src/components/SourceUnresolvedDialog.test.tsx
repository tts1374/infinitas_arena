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
