import assert from "node:assert/strict";
import test from "node:test";
import { getVisualScenario } from "../dev/visual-scenarios";
import { activateParticipationMode, clearParticipationMode } from "../services/participation-mode";
import { roomStore, selectLiveScoreComparison, type RoomConnectionSettings } from "./room-store";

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

test("live scores flow through the usual socket and clear on confirmation, round change and leave", (t) => {
  const previous = roomStore.getState();
  const originalSocket = globalThis.WebSocket;
  const scenario = getVisualScenario("arena-playing")!;
  const current = scenario.room.snapshot;
  const { host_player_id: playerId } = current;
  const opponentId = current.players.find((player) => player.player_id !== playerId)!.player_id;
  const snapshot = {
    ...current, generation: 1,
    players: current.players.map((player) => ({ ...player, connected: true })),
    current_round: { ...current.current_round!, round_index: 0, confirmed: [] },
  };
  class FakeWebSocket extends EventTarget {
    static OPEN = 1;
    static latest: FakeWebSocket;
    readyState = 1;
    sent: Array<{ type: string; payload: unknown }> = [];
    constructor() {
      super();
      FakeWebSocket.latest = this;
    }
    send(raw: string) { this.sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; }
  }
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeWebSocket });
  t.after(() => {
    clearParticipationMode("HOST_EVENT");
    roomStore.leaveRoom();
    roomStore.setState(previous);
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: originalSocket });
  });
  let nowMs = 100;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => nowMs);
  assert.equal(roomStore.connect({ roomId: snapshot.room_id }, {
    ...scenario.settings, playerId, displayName: "TEST", source: "daken_counter_v3", apiBaseUrl: "http://localhost:1420",
  }), true);
  const socket = FakeWebSocket.latest;
  const receive = (type: string, payload: unknown) => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({
    type, payload, room_id: snapshot.room_id, server_time: new Date().toISOString(), server_msg_id: "test",
  }) }));
  socket.dispatchEvent(new Event("open"));
  receive("ROOM_JOIN_ACCEPTED", { room_state_snapshot: snapshot });
  assert.equal((socket.sent[0]?.payload as { client_version: string }).client_version, "2.0.0");

  const mine = { elapsed_ms: 0, ex_score: 2, bp: 0 };
  assert.equal(roomStore.publishLocalLiveScore(mine), false, "a server that predates live scores still supports normal play");
  receive("ROOM_JOIN_ACCEPTED", { room_state_snapshot: snapshot, live_score_supported: true });
  assert.equal(roomStore.publishLocalLiveScore(mine), true);
  assert.equal(socket.sent.at(-1)?.type, "LIVE_SCORE_UPDATE");
  assert.deepEqual(socket.sent.at(-1)?.payload, { ...mine, active: true, round_index: 0, generation: 1 });
  const opponent = { player_id: opponentId, elapsed_ms: 0, ex_score: 1, bp: 0, round_index: 0, generation: 1 };
  receive("LIVE_SCORE_UPDATED", { ...opponent, generation: 2 });
  assert.equal(roomStore.getState().liveScoreTimelines.size, 1);
  receive("LIVE_SCORE_UPDATED", opponent);
  assert.equal(selectLiveScoreComparison(roomStore.getState(), opponentId).status, "live");
  const statuses: string[] = [];
  const unsubscribe = roomStore.subscribe(() => statuses.push(selectLiveScoreComparison(roomStore.getState(), opponentId).status));
  nowMs += 5_000;
  t.mock.timers.tick(5_000);
  unsubscribe();
  assert.deepEqual(statuses, ["waiting-for-result"]);
  assert.equal(roomStore.publishLocalLiveScore(null), true);
  assert.equal(roomStore.publishLocalLiveScore(null), false);
  assert.deepEqual(socket.sent.at(-1)?.payload, { ...mine, active: false, valid: false, round_index: 0, generation: 1 });
  assert.equal(selectLiveScoreComparison(roomStore.getState(), opponentId).status, "waiting-for-result");
  assert.equal(roomStore.publishLocalLiveScore({ ...mine, elapsed_ms: 6_000, ex_score: 80, active: false, valid: true }), true);
  assert.equal(roomStore.getState().liveScoreTimelines.get(playerId)?.status, "finished-pending");
  assert.equal(roomStore.getState().liveScoreTimelines.get(playerId)?.samples.at(-1)?.ex_score, 80);

  receive("PLAYER_ROUND_CONFIRMED", { round_index: 0, player_id: opponentId, status: "PLAYED" });
  receive("LIVE_SCORE_UPDATED", opponent);
  assert.equal(roomStore.getState().liveScoreTimelines.has(opponentId), false);
  receive("ROOM_UPDATED", { room_state_snapshot: { ...snapshot, current_round: { ...snapshot.current_round, round_index: 1 } } });
  assert.equal(roomStore.getState().liveScoreTimelines.size, 0);
  receive("LIVE_SCORE_UPDATED", opponent);
  assert.equal(roomStore.getState().liveScoreTimelines.size, 0);
  assert.equal(roomStore.publishLocalLiveScore(mine), true);
  roomStore.leaveRoom();
  assert.equal(roomStore.getState().liveScoreTimelines.size, 0);

  assert.equal(activateParticipationMode("HOST_EVENT"), true);
  assert.equal(roomStore.publishLocalLiveScore(mine), false);
  assert.equal(roomStore.getState().liveScoreTimelines.size, 0);
});
