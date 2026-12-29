import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { settingsStore, type ClientSettings } from "../stores/settings-store";
import { AutoMatchFailureNotice, AutoMatchPage } from "./AutoMatchPage";

function renderConfig(displayName: string): string {
  const initial = settingsStore.getState();
  const fixture = {
    ...initial.saved,
    displayName,
    source: "daken_counter_v3",
    dakenCounterV3Port: 8767,
  } satisfies ClientSettings;
  settingsStore.setState(() => ({ ...initial, saved: fixture }));
  try {
    return renderToStaticMarkup(<AutoMatchPage onNavigate={() => {}} />);
  } finally {
    settingsStore.setState(() => initial);
  }
}

test("設定が足りないときは開始ボタンを無効にし、必要な設定を案内する", () => {
  const markup = renderConfig("");
  assert.match(markup, /設定で DJ NAME と打鍵カウンタv3 のポート番号を確認してください/);
  assert.match(markup, /基本設定を開く/);
  assert.match(markup, /<button [^>]*disabled=""[^>]*>マッチングを開始<\/button>/);
  assert.doesNotMatch(markup, /DATA SOURCE/);
});

test("設定済みなら開始ボタンを有効にし、レート差が広がることを示す", () => {
  const markup = renderConfig("DJTEST");
  assert.doesNotMatch(markup, /基本設定を開く|<button [^>]*disabled=""|Enqueue now|Target Range|Auto Expand/);
  assert.match(markup, />マッチングを開始<\/button>/);
  assert.match(markup, /レート差の範囲/);
  assert.match(markup, /±\d+ から自動で拡大/);
});

type QueueFailure = ComponentProps<typeof AutoMatchFailureNotice>["failure"];
const failures = [
  ["enqueue", /マッチングを開始できませんでした。.*もう一度お試しください。/],
  ["poll", /マッチングの状況を確認できませんでした。.*もう一度マッチングを開始してください。/],
  ["cancel", /マッチングをキャンセルできませんでした。.*もう一度「キャンセル」を押してください。/],
] satisfies [QueueFailure["action"], RegExp][];

for (const [action, guidance] of failures) {
  test(`${action} の失敗では対処を通常表示し、技術情報を閉じた詳細に表示する`, () => {
    const failure = { action, detail: "Fixture Worker response <503>" } satisfies QueueFailure;
    const markup = renderToStaticMarkup(<AutoMatchFailureNotice failure={failure} />);
    const [, notice, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>トラブルの詳細<\/summary>(.*?)<\/details>/s) ?? [];
    assert.ok(notice && details);
    assert.match(notice, guidance);
    assert.match(notice, /インターネット接続を確認/);
    assert.doesNotMatch(notice, /Fixture Worker response/);
    assert.match(details, /Fixture Worker response &lt;503&gt;/);
  });
}

test("詳細が空なら対処だけを表示する", () => {
  const failure = { action: "enqueue", detail: " " } satisfies QueueFailure;
  const markup = renderToStaticMarkup(<AutoMatchFailureNotice failure={failure} />);
  assert.match(markup, /マッチングを開始できませんでした。/);
  assert.doesNotMatch(markup, /<details/);
});
