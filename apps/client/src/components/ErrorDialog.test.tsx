import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { localResultArchiveService } from "../services/result-archive";
import type { RoomDialogState } from "../stores/room-store";
import { ErrorDialog } from "./ErrorDialog";

const connectionError = {
  titleKey: "notice.connectTitle",
  descriptionKey: "roomNotice.TRANSPORT_ERROR",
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
  assert.match(notice, /ネットワークを確認/);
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

test("保存がない場合も件数と最終保存を表示する", () => {
  const markup = renderDialog({ ...connectionError, code: "ROOM_STATE_LOST", blocking: true });
  assert.match(markup, /保存済みの対戦記録はありません。.*保存件数 .*0.*最終保存.*ルームの復元失敗.*<details>/);
});

test("復元失敗時の保存形式、ファイルパス、ブラウザーの保存キーは閉じた詳細に表示する", (t) => {
  const previous = localResultArchiveService.getState();
  t.after(() => localResultArchiveService.setState(previous));
  const filePath = "C:\\fixture\\results\\room.json";
  const storageKey = "fixture:archive:room";
  const cases = [
    { storage: "TAURI_FILE", filePath, storageKey: null, format: "JSONファイル", location: filePath },
    { storage: "LOCAL_STORAGE", filePath: null, storageKey, format: "ブラウザーのローカルストレージ", location: storageKey },
  ] as const;

  for (const { format, location, ...archive } of cases) {
    localResultArchiveService.setState({
      ...previous,
      ...archive,
      status: "READY",
      saveCount: 3,
      lastSavedAt: "2026-12-24T12:00:00.000Z",
    });
    const markup = renderDialog({ ...connectionError, code: "ROOM_STATE_LOST", blocking: true });
    const [main, details] = markup.split("<details>");
    assert.ok(main && details);
    assert.match(main, /この端末に対戦記録が保存されています。.*保存件数 .*3.*最終保存/);
    assert.doesNotMatch(main, /JSONファイル|ローカルストレージ|保存先/);
    assert.ok(!main.includes(location));
    assert.ok(details.includes(`保存形式: ${format}`));
    assert.ok(details.includes(`保存先: ${location}`));
  }
});

test("再作成に失敗した場合はロビーへ戻るボタンと閉じたエラー詳細を表示する", () => {
  const markup = renderDialog({ ...connectionError, code: "RECREATE_FAILED", technicalDetail: "fixture: HTTP 409" });
  const [main, details] = markup.split("<details>");
  assert.ok(main && details);
  assert.match(main, /<button[^>]*>ロビー一覧へ戻る<\/button>/);
  assert.doesNotMatch(main, /fixture:|RECREATE_FAILED/);
  assert.match(details, /RECREATE_FAILED.*fixture: HTTP 409/);
});
