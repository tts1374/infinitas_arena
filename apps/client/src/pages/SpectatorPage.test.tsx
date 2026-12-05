import assert from "node:assert/strict";
import test from "node:test";
import type { ServerMessagePayloadMap } from "@infinitas/shared";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SpectatorConnectionBanner,
  type SpectatorConnectionNotice,
  spectatorConnectionNotices,
  SpectatorRoundHeading,
} from "./SpectatorPage";

const connected = {
  state: "joined",
  message: "観戦を開始しました。",
} satisfies SpectatorConnectionNotice;

const disconnect = {
  code: 4003,
  reason: "Fixture connection interrupted.",
} satisfies Pick<CloseEvent, "code" | "reason">;

function renderWithDetails(connection: SpectatorConnectionNotice) {
  const markup = renderToStaticMarkup(<SpectatorConnectionBanner connection={connection} />);
  const [, notice, details] =
    markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>トラブルの詳細<\/summary>(.*?)<\/details>/s) ?? [];
  assert.ok(notice && details, "技術情報は初期状態で閉じた詳細に表示する");
  return { notice, details };
}

const rejections = [
  ["JOIN_CODE_INVALID", /合言葉が一致しません。入力し直して再接続/],
  ["ROOM_CLOSED", /ルームはすでに終了しています。ロビー一覧/],
  ["ROOM_NOT_FOUND", /ルームが見つかりません。ロビー一覧/],
  ["ROOM_STATE_LOST", /ルームの状態を復元できませんでした。ロビー一覧/],
  ["CLIENT_VERSION_UNSUPPORTED", /このアプリのバージョンでは接続できません。最新版へ更新/],
  ["CLIENT_VERSION_UNSUPPORTED: Fixture minimum version.", /このアプリのバージョンでは接続できません。最新版へ更新/],
  ["FIXTURE_UNEXPECTED_REASON", /観戦できませんでした。再接続するか、ロビー一覧/],
] satisfies [ServerMessagePayloadMap["ROOM_JOIN_REJECTED"]["reason"], RegExp][];

for (const [reason, guidance] of rejections) {
  test(`観戦拒否 ${reason} は案内を表示し、拒否理由を詳細に入れる`, () => {
    const payload = { reason } satisfies ServerMessagePayloadMap["ROOM_JOIN_REJECTED"];
    const rejection = spectatorConnectionNotices.joinRejected(payload);
    const { notice, details } = renderWithDetails(rejection);
    assert.match(notice, guidance);
    assert.ok(!notice.includes(reason));
    assert.ok(details.includes(`拒否理由: ${reason}`));
  });
}

test("サーバーエラー直後の切断でも先行する案内と詳細を維持する", () => {
  const payload = {
    code: "INVALID_STATE",
    message: "Fixture room snapshot unavailable.",
  } satisfies ServerMessagePayloadMap["ERROR"];
  const before = spectatorConnectionNotices.serverError(payload);
  const after = spectatorConnectionNotices.socketClosed(before, disconnect);

  assert.strictEqual(after, before);
  const { notice, details } = renderWithDetails(after);
  assert.match(notice, /ルーム状態を取得できませんでした。再接続してください。/);
  assert.ok(!notice.includes(payload.code) && !notice.includes(payload.message));
  assert.ok(details.includes(`エラーコード: ${payload.code}`) && details.includes(payload.message));
  assert.ok(!details.includes(disconnect.reason));
});

test("接続先 URL 生成時の例外は詳細に入れる", () => {
  const error = new Error("Worker API URL is required.");
  const { notice, details } = renderWithDetails(spectatorConnectionNotices.invalidUrl(error));
  assert.match(notice, /観戦の接続先を設定できませんでした。ロビー一覧へ戻ってください。/);
  assert.ok(!notice.includes(error.message));
  assert.ok(details.includes(error.message));
});

test("切断コードと切断理由は詳細に入れる", () => {
  const { notice, details } = renderWithDetails(spectatorConnectionNotices.socketClosed(connected, disconnect));
  assert.match(notice, /観戦接続が切断されました。再接続してください。/);
  assert.ok(!notice.includes(String(disconnect.code)) && !notice.includes(disconnect.reason));
  assert.ok(details.includes(`切断コード: ${disconnect.code}`) && details.includes(disconnect.reason));
});

test("正常なルーム終了後の切断では終了案内に詳細を追加しない", () => {
  const normalClose = { code: 1000, reason: "Fixture room ended." } satisfies Pick<CloseEvent, "code" | "reason">;
  const before = spectatorConnectionNotices.roomClosed();
  const after = spectatorConnectionNotices.socketClosed(before, normalClose);
  assert.strictEqual(after, before);

  const markup = renderToStaticMarkup(<SpectatorConnectionBanner connection={after} />);
  assert.match(markup, /ルームが終了しました。ロビー一覧に戻って別のルームを選んでください。/);
  assert.doesNotMatch(markup, /<details|トラブルの詳細|1000/);
  assert.ok(!markup.includes(normalClose.reason));
});

test("詳細がない接続エラーは切断時に詳細だけ補完する", () => {
  const before = spectatorConnectionNotices.socketError(connected);
  assert.equal(before.detail, undefined);
  const after = spectatorConnectionNotices.socketClosed(before, disconnect);
  assert.equal(after.state, "error");
  assert.equal(after.message, before.message);

  const { notice, details } = renderWithDetails(after);
  assert.match(notice, /ルームへ接続できませんでした。通信環境を確認して再接続してください。/);
  assert.ok(!notice.includes(String(disconnect.code)) && !notice.includes(disconnect.reason));
  assert.ok(details.includes(`切断コード: ${disconnect.code}`) && details.includes(disconnect.reason));
});

test("直前ラウンドの結果を表示中は見出しで現在のラウンドと区別する", () => {
  const previous = renderToStaticMarkup(<SpectatorRoundHeading isShowingPreviousRoundResult={true} />);
  assert.match(previous, />直前ラウンドの結果を表示中<\/p>/);
  assert.doesNotMatch(previous, /現在のラウンド|次ラウンドの提出開始まで/);

  const current = renderToStaticMarkup(<SpectatorRoundHeading isShowingPreviousRoundResult={false} />);
  assert.match(current, />現在のラウンド<\/p>/);
  assert.doesNotMatch(current, /直前ラウンド/);
});
