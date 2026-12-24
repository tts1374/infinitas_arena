import assert from "node:assert/strict";
import test from "node:test";
import { getVisualScenario } from "../dev/visual-scenarios";
import { roomStore, type RoomConnectionSettings } from "./room-store";

test("連携ツールから提出できないときは対戦中だけ SKIP を案内する", (t) => {
  const previous = roomStore.getState();
  t.after(() => roomStore.setState(previous));
  const scenario = getVisualScenario("arena-playing");
  assert.ok(scenario);

  const diagnostic = "fixture: source file not readable";
  for (const playing of [true, false]) {
    roomStore.setState({
      ...previous,
      snapshot: { ...scenario.room.snapshot, room_state: playing ? "PLAYING" : "LOBBY" },
    });
    roomStore.reportSourceUnavailable(diagnostic);
    const { errorDialog } = roomStore.getState();
    assert.equal(errorDialog?.code, "SOURCE_UNAVAILABLE");
    assert.equal(errorDialog.blocking, playing);
    assert.equal(errorDialog.technicalDetail, diagnostic);
    assert.doesNotMatch(errorDialog.description, /TECH|fixture:/);
    assert.equal(errorDialog.description.includes("対戦画面の「SKIP」ボタンでこのラウンドをスキップしてください"), playing);
  }
});

test("再作成 API が失敗したときは次の操作と API のエラー文を別々に渡す", async (t) => {
  const previous = roomStore.getState();
  t.after(() => roomStore.setState(previous));
  const scenario = getVisualScenario("room-closed");
  assert.ok(scenario);
  const { snapshot } = scenario.room;
  roomStore.setState({ ...previous, snapshot, connectionPlayerId: snapshot.host_player_id });

  const settings = { ...scenario.settings, apiBaseUrl: "http://localhost:1420" } satisfies RoomConnectionSettings;
  const message = "Fixture: room recreation conflict.";
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { message } }, { status: 409 }),
  );
  assert.equal(await roomStore.recreateClosedRoom(settings), false);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(roomStore.getState().snapshot, snapshot);
  assert.deepEqual(roomStore.getState().errorDialog, {
    code: "RECREATE_FAILED",
    title: "再作成に失敗しました",
    description: "ロビー一覧に戻って、新しくルームを作成してください。",
    blocking: false,
    technicalDetail: message,
  });
});
