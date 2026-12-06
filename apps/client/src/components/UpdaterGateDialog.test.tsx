import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AppUpdaterState, UpdaterFailureStage } from "../stores/updater-store";
import { UpdaterGateDialog } from "./UpdaterGateDialog";

const available = {
  phase: "update-available",
  currentVersion: "1.3.0",
  nextVersion: "1.4.0",
  progress: { event: null, downloadedBytes: 0, totalBytes: null, percent: null },
  failure: null,
} satisfies AppUpdaterState;

function renderUpdater(snapshot: AppUpdaterState): string {
  const markup = renderToStaticMarkup(<UpdaterGateDialog snapshot={snapshot} onStartUpdate={() => {}} />);
  assert.doesNotMatch(markup, /Startup Update Gate|Download Event|>Started<|>Progress<|>Finished<|>Streaming<|>Installing</);
  return markup;
}

test("更新があるときはバージョンと警告を示し、更新を開始できる", () => {
  const markup = renderUpdater(available);
  assert.match(markup, /更新が必要です/);
  assert.match(markup, /現在のバージョン.*1\.3\.0.*更新後のバージョン.*1\.4\.0/);
  assert.match(markup, /更新中はアプリを操作できません。/);
  assert.match(markup, /更新後に再起動します。/);
  assert.match(markup, /<button [^>]*>更新する<\/button>/);
});

const progressCases = [
  ["downloading", { event: "Started", downloadedBytes: 0, totalBytes: null, percent: null }, /ダウンロードしています/, "0 B"],
  ["downloading", { event: "Progress", downloadedBytes: 1024, totalBytes: 4096, percent: 25 }, /ダウンロードしています/, "25%"],
  ["installing", { event: "Finished", downloadedBytes: 4096, totalBytes: 4096, percent: 100 }, /更新を適用しています/, "100%"],
] satisfies [AppUpdaterState["phase"], AppUpdaterState["progress"], RegExp, string][];

for (const [phase, progress, status, counter] of progressCases) {
  test(`${progress.event} では進捗と注意事項を示す`, () => {
    const markup = renderUpdater({ ...available, phase, progress });
    assert.match(markup, status);
    assert.match(markup, /ダウンロードの進捗/);
    assert.ok(markup.includes(counter));
    assert.match(markup, /更新中はアプリを操作できません。/);
    assert.match(markup, /更新後に再起動します。/);
    assert.doesNotMatch(markup, /<button/);
  });
}

const failures = [
  ["check", "更新の確認に失敗しました"],
  ["download", "更新のダウンロードに失敗しました"],
  ["install", "更新の適用に失敗しました"],
] satisfies [UpdaterFailureStage, string][];

for (const [stage, message] of failures) {
  test(`${stage} に失敗した場合は現在のバージョンでの起動を知らせ、技術情報を詳細に表示する`, () => {
    const snapshot = {
      ...available,
      phase: "failed",
      failure: { stage, message, detail: "Fixture updater failure <error>" },
    } satisfies AppUpdaterState;
    const markup = renderUpdater(snapshot);
    const [, notice, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>トラブルの詳細<\/summary>(.*?)<\/details>/s) ?? [];
    assert.ok(notice && details);
    assert.ok(notice.includes(message));
    assert.match(notice, /現在のバージョンで起動します。/);
    assert.doesNotMatch(notice, /Fixture updater failure/);
    assert.match(details, /Fixture updater failure &lt;error&gt;/);
  });
}

test("失敗の詳細が空なら起動の案内だけを表示する", () => {
  const snapshot = {
    ...available,
    phase: "failed",
    failure: { stage: "install", message: "更新の適用に失敗しました", detail: "" },
  } satisfies AppUpdaterState;
  const markup = renderUpdater(snapshot);
  assert.match(markup, /現在のバージョンで起動します。/);
  assert.doesNotMatch(markup, /<details/);
});
