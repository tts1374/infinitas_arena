import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { settingsStore, type ClientSettings } from "../stores/settings-store";
import { SettingsPage, SettingsProblemNotice, SongPackErrorDialog } from "./SettingsPage";

function renderSettings(source: ClientSettings["source"], roomJoined = false) {
  const initial = settingsStore.getState();
  const fixture = { ...initial.saved, source, displayName: "DJTEST", dakenCounterV3Port: 9001 } satisfies ClientSettings;
  settingsStore.setState(() => ({ ...initial, saved: fixture, draft: fixture }));
  try {
    return renderToStaticMarkup(<SettingsPage roomJoined={roomJoined} onNavigateToLobby={() => {}} />);
  } finally {
    settingsStore.setState(() => initial);
  }
}

const sourceCases = [
  { source: "inf-notebook", label: "リザルト手帳のフォルダ", files: ["records/summary.json", "export/recent.json"] },
  { source: "reflux", label: "Reflux のフォルダ", files: ["latest.json", "tracker.tsv"] },
  { source: "inf_daken_counter", label: "打鍵カウンタのフォルダ", files: ["today_update.xml"] },
] satisfies Array<{ source: ClientSettings["source"]; label: string; files: string[] }>;

for (const { source, label, files } of sourceCases) {
  test(`${source} の監視対象ファイルは初期状態で閉じた詳細に表示する`, () => {
    const markup = renderSettings(source);
    const [, main, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>監視対象ファイル<\/summary>(.*?)<\/details>/s) ?? [];
    assert.ok(main && details);
    assert.ok(main.includes(label));
    assert.match(main, />プレイヤー情報<\/h2>/);
    assert.match(main, /半角6文字以内/);
    for (const file of files) {
      assert.ok(!main.includes(file));
      assert.ok(details.includes(`<code>${file}</code>`));
    }
    assert.doesNotMatch(main, />打鍵カウンタ<\/span>|today_update\.xml/);
    if (source !== "inf_daken_counter") {
      assert.doesNotMatch(details, /today_update\.xml/);
    }
  });
}

test("打鍵カウンタv3 の設定ポートと既定値は初期状態で閉じた接続先詳細に表示する", () => {
  const markup = renderSettings("daken_counter_v3");
  const [, main, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>接続先の詳細<\/summary>(.*?)<\/details>/s) ?? [];
  assert.ok(main && details);
  assert.match(main, /打鍵カウンタv3 のポート番号/);
  assert.doesNotMatch(main, /LOBBY|PLAYING|today_updates|ws:\/\/localhost/);
  assert.match(details, /ws:\/\/127\.0\.0\.1:9001\/api\/v1/);
  assert.match(details, /既定のポート番号 <code>8769<\/code>/);
  assert.doesNotMatch(markup, /today_update\.xml/);
});

test("ルーム参加中は通常の連携ツール設定をロックし、詳細は参照できる", () => {
  for (const source of ["inf-notebook", "daken_counter_v3"] as const) {
    const markup = renderSettings(source, true);
    const disabledButtons = markup.match(/<button [^>]*\sdisabled=""[^>]*>.*?<\/button>/g) ?? [];
    for (const label of ["リザルト手帳", "Reflux", "打鍵カウンタv3"]) {
      assert.ok(disabledButtons.some((button) => button.includes(`>${label}</span>`)), label);
    }
    assert.match(markup, /ルーム参加中は変更できません/);
    assert.match(markup, /<input id="settings-source-input"[^>]*\sdisabled=""/);
    assert.match(markup, /<details class="[^"]*"><summary[^>]*>(監視対象ファイル|接続先の詳細)<\/summary>/);
    if (source === "inf-notebook") {
      assert.ok(disabledButtons.some((button) => button.includes("フォルダを選ぶ")));
    }
  }
});

test("楽曲パック取得失敗では対処を通常表示し、例外は初期状態で閉じた詳細に入れる", () => {
  const error = new Error("Fixture request failed <503>");
  const markup = renderToStaticMarkup(<SongPackErrorDialog error={error} onClose={() => {}} />);
  const [, main, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>トラブルの詳細<\/summary>(.*?)<\/details>/s) ?? [];
  assert.ok(main && details);
  assert.match(main, /楽曲パック一覧の取得に失敗しました/);
  assert.match(main, /インターネット接続を確認し、ロビーに戻ってから設定画面を開き直してください/);
  assert.doesNotMatch(main, /Fixture request failed|APIの状態/);
  assert.match(details, /Fixture request failed &lt;503&gt;/);
});

test("例外詳細が空のときは楽曲パック取得失敗の対処だけを表示する", () => {
  const markup = renderToStaticMarkup(<SongPackErrorDialog error={new Error("")} onClose={() => {}} />);
  assert.match(markup, /インターネット接続を確認/);
  assert.doesNotMatch(markup, /トラブルの詳細|<details/);
});

test("不足している必須ファイルは通常表示する", () => {
  const fixture = {
    text: "必須ファイルが見つかりません。",
    missingPaths: ["records/summary.json", "export/recent.json"],
  } satisfies ComponentProps<typeof SettingsProblemNotice>["problem"];
  const markup = renderToStaticMarkup(<SettingsProblemNotice problem={fixture} />);
  assert.match(markup, /role="alert"/);
  assert.match(markup, /<li><code>records\/summary\.json<\/code><\/li>/);
  assert.match(markup, /<li><code>export\/recent\.json<\/code><\/li>/);
  assert.doesNotMatch(markup, /<details/);
});
