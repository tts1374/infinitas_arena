import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { settingsStore, type ClientSettings } from "../stores/settings-store";
import { sourceStore } from "../stores/source-store";
import { SettingsPage, SongPackErrorDialog } from "./SettingsPage";

function renderSettings(roomJoined = false) {
  const initial = settingsStore.getState();
  const fixture = { ...initial.saved, displayName: "DJTEST", dakenCounterV3Port: 9001 } satisfies ClientSettings;
  settingsStore.setState(() => ({ ...initial, saved: fixture, draft: fixture }));
  try {
    return renderToStaticMarkup(<SettingsPage roomJoined={roomJoined} onNavigateToLobby={() => {}} />);
  } finally {
    settingsStore.setState(() => initial);
  }
}

test("打鍵カウンタv3 の設定ポートと既定値は初期状態で閉じた接続先詳細に表示する", () => {
  const markup = renderSettings();
  const [, main, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>接続先の詳細<\/summary>(.*?)<\/details>/s) ?? [];
  assert.ok(main && details);
  assert.match(main, /打鍵カウンタv3/);
  assert.match(main, /ローカルAPIを有効にする/);
  assert.doesNotMatch(main, /リザルト手帳|Reflux|フォルダを選ぶ|ws:\/\//);
  assert.match(details, /ws:\/\/127\.0\.0\.1:9001\/api\/v1/);
  assert.match(details, /既定のポート番号 <code>8769<\/code>/);
});

test("入室中も接続の対処を表示し、ポート番号は編集できない", () => {
  const initial = sourceStore.getState();
  sourceStore.setState({ ...initial, connectionStatus: "ERROR" });
  try {
    const markup = renderSettings(true);
    assert.match(markup, /ルーム参加中は変更できません/);
    assert.match(markup, /<input id="settings-source-input"[^>]*\sdisabled=""/);
    assert.match(markup, /未接続/);
    assert.match(markup, /ローカルAPIの有効化、ポート番号を確認/);
  } finally {
    sourceStore.setState(initial);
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
