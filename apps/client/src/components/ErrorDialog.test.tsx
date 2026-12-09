import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { RoomDialogState } from "../stores/room-store";
import { ErrorDialog } from "./ErrorDialog";

const connectionError = {
  title: "ルームに接続できませんでした",
  description: "接続を確認してください。",
  blocking: false,
} satisfies RoomDialogState;

const recoveryActions = {
  onClose: () => undefined,
  onRetryReconnect: () => undefined,
  onReturnToLobby: () => undefined,
  onRecreateRoom: () => undefined,
};

function renderDialog(dialog: RoomDialogState): string {
  return renderToStaticMarkup(<ErrorDialog dialog={dialog} {...recoveryActions} />);
}

test("満員と接続エラーの種別を日本語で表示し、コードと技術情報は閉じた詳細に収める", () => {
  const markup = renderDialog({
    ...connectionError,
    code: "ROOM_FULL",
    technicalDetail: "fixture: room capacity reached",
  });
  const [notice, details] = markup.split("<details>");
  assert.ok(notice && details);
  assert.match(notice, /ルームエラー/);
  assert.match(notice, /ルーム満員/);
  assert.match(notice, /接続を確認してください。/);
  assert.doesNotMatch(notice, /エラーコード|ROOM_FULL|fixture:/);
  assert.match(details, /トラブルの詳細<\/summary>.*エラーコード: ROOM_FULL.*fixture: room capacity reached.*<\/details>/);
  assert.match(renderDialog(connectionError), />接続エラー<\/p>/);
});

test("コード、技術情報のどちらかがあるときだけ詳細を表示する", () => {
  assert.match(renderDialog({ ...connectionError, code: "CONNECT_FAILED" }), /<details>.*CONNECT_FAILED.*<\/details>/);
  assert.match(renderDialog({ ...connectionError, technicalDetail: "fixture: disconnected" }), /<details>.*fixture: disconnected.*<\/details>/);
  assert.doesNotMatch(renderDialog(connectionError), /<details\b/);
});

test("有効期限切れと再接続タイムアウトのボタンからロビー一覧へ戻れる", () => {
  const cases = [["ROOM_EXPIRED", "同じルームIDで再作成"], ["RECONNECT_TIMEOUT", "再試行"]] as const;
  for (const [code, action] of cases) {
    const markup = renderDialog({ ...connectionError, code, blocking: true });
    assert.match(markup, /重要なお知らせ/);
    assert.match(markup, /<button[^>]*>ロビー一覧へ戻る<\/button>/);
    assert.ok(markup.includes(`>${action}</button>`));
  }
});

test("ルームの復元に失敗した場合はこの端末の対戦記録を通常面に表示する", () => {
  const markup = renderDialog({ ...connectionError, code: "ROOM_STATE_LOST", blocking: true });
  assert.match(markup, /この端末に保存された対戦記録.*保存件数.*ルームの復元失敗.*<details>/);
});
