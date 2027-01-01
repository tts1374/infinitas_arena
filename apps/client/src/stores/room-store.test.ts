import assert from "node:assert/strict";
import test from "node:test";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { LiveScoreUpdatePayload, ServerMessagePayloadMap } from "@infinitas/shared";
import clientPackageJson from "../../package.json";
import { getVisualScenario } from "../dev/visual-scenarios";
import { buildLiveScoreStage } from "../features/room/live-score-stage";
import type { DakenApiPlayUpdate, DakenApiScreenUpdate, DakenApiStatus } from "../services/daken-api";
import { activateParticipationMode, clearParticipationMode } from "../services/participation-mode";
import { roomStore, selectLiveScoreComparison, type RoomConnectionSettings } from "./room-store";
import { sourceStore } from "./source-store";
import { translate } from "../i18n";
import { noticeValues } from "../i18n/notices";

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
    const description = translate(errorDialog.descriptionKey, noticeValues(translate));
    assert.doesNotMatch(description, /TECH|fixture:/);
    assert.equal(description.includes("対戦画面の「SKIP」ボタンでこのラウンドをスキップしてください"), playing);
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
    titleKey: "notice.recreateTitle",
    descriptionKey: "roomNotice.RECREATE_FAILED",
    blocking: false,
    technicalDetail: `HTTP 409\n${message}`,
  });
});

test("live scores refresh while elapsed time advances, stop at expiry and retain only current-round history", (t) => {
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
  assert.equal((socket.sent[0]?.payload as { client_version: string }).client_version, clientPackageJson.version);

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
  for (let elapsed_ms = 750; elapsed_ms <= 6_000; elapsed_ms += 750) {
    nowMs += 750;
    t.mock.timers.tick(750);
    assert.equal(roomStore.publishLocalLiveScore({ ...mine, elapsed_ms }), true);
    assert.deepEqual(socket.sent.at(-1)?.payload, { ...mine, elapsed_ms, active: true, round_index: 0, generation: 1 });
  }
  assert.equal(roomStore.getState().liveScoreTimelines.get(playerId)?.samples.length, 9);
  const statuses: string[] = [];
  const unsubscribe = roomStore.subscribe(() => statuses.push(selectLiveScoreComparison(roomStore.getState(), opponentId).status));
  nowMs += 4_999;
  t.mock.timers.tick(4_999);
  assert.deepEqual(statuses, []);
  nowMs++;
  t.mock.timers.tick(1);
  unsubscribe();
  assert.deepEqual(statuses, ["waiting-for-result"]);
  assert.equal(roomStore.publishLocalLiveScore(null), true);
  assert.equal(roomStore.publishLocalLiveScore(null), false);
  assert.deepEqual(socket.sent.at(-1)?.payload, { ...mine, elapsed_ms: 6_000, active: false, valid: false, round_index: 0, generation: 1 });
  assert.equal(selectLiveScoreComparison(roomStore.getState(), opponentId).status, "waiting-for-result");
  assert.equal(roomStore.publishLocalLiveScore({ ...mine, elapsed_ms: 6_000, ex_score: 80, active: false, valid: true }), true);
  assert.equal(roomStore.getState().liveScoreTimelines.get(playerId)?.status, "finished-pending");
  assert.equal(roomStore.getState().liveScoreTimelines.get(playerId)?.samples.at(-1)?.ex_score, 80);
  assert.equal(roomStore.publishLocalLiveScore({ ...mine, elapsed_ms: 6_750, ex_score: 120, active: false, valid: true }), true);
  assert.equal(roomStore.getState().liveScoreTimelines.get(playerId)?.samples.at(-1)?.ex_score, 120);
  assert.equal(roomStore.publishLocalLiveScore({ ...mine, elapsed_ms: 6_000, ex_score: 50, active: false, valid: true }), false);
  assert.equal(roomStore.publishLocalLiveScore({ ...mine, elapsed_ms: 7_500, ex_score: 200 }), false);

  const confirmation = {
    round_index: 0, player_id: opponentId, status: "PLAYED", metric_value: 500,
    reason: null, submitted_by: "SELF", submitted_at: new Date().toISOString(), source_meta: null,
  } satisfies ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"];
  const opponentHistory = roomStore.getState().liveScoreTimelines.get(opponentId);
  receive("PLAYER_ROUND_CONFIRMED", confirmation);
  receive("LIVE_SCORE_UPDATED", { ...opponent, elapsed_ms: 750, ex_score: 100 });
  receive("ROOM_UPDATED", { room_state_snapshot: { ...snapshot, current_round: { ...snapshot.current_round, confirmed: [confirmation] } } });
  assert.ok(opponentHistory);
  assert.equal(roomStore.getState().liveScoreTimelines.get(opponentId), opponentHistory);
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

for (const finish of ["result screen", "terminal frame", "shutter"] as const) {
  test(`a new play replaces the scores kept after the ${finish} for the sender and recipients`, async (t) => {
    const previous = roomStore.getState();
    const previousSource = sourceStore.getState();
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const originalSocket = globalThis.WebSocket;
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeWebSocket });
    Object.defineProperty(globalThis, "window", { value: { crypto: globalThis.crypto }, configurable: true });
    t.after(async () => {
      sourceStore.detach();
      await new Promise<void>(resolve => setImmediate(resolve));
      roomStore.leaveRoom();
      roomStore.setState(previous);
      sourceStore.setState(previousSource);
      Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: originalSocket });
      if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
      else Reflect.deleteProperty(globalThis, "window");
    });

    const scenario = getVisualScenario("arena-playing")!;
    const current = scenario.room.snapshot;
    const { host_player_id: playerId } = current;
    const opponentId = current.players.find(player => player.player_id !== playerId)!.player_id;
    const snapshot = {
      ...current, generation: 1,
      players: current.players.map(player => ({ ...player, connected: true })),
      current_round: { ...current.current_round!, round_index: 0, confirmed: [] },
    };
    const settings = { ...scenario.settings, playerId, displayName: "TEST", apiBaseUrl: "http://localhost:1420" };
    let nowMs = 100;
    t.mock.method(performance, "now", () => nowMs);
    let revision = "";
    const connection = 1;
    mockIPC((command, args) => {
      if (command === "configure_daken_api") revision = (args as { revision: string }).revision;
    }, { shouldMockEvents: true });
    assert.equal(roomStore.connect({ roomId: snapshot.room_id }, settings), true);
    const socket = FakeWebSocket.latest;
    function receive(type: string, payload: unknown) {
      socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({
        type, payload, room_id: snapshot.room_id, server_time: new Date().toISOString(), server_msg_id: "test",
      }) }));
    }
    socket.dispatchEvent(new Event("open"));
    receive("ROOM_JOIN_ACCEPTED", { room_state_snapshot: snapshot, live_score_supported: true });
    await sourceStore.start(settings);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(revision);
    await emit<DakenApiStatus>("daken-api-status", { revision, connection, connected: true });

    let relayed = 0;
    function relayLiveScores() {
      for (const { type, payload } of socket.sent.slice(relayed)) {
        if (type === "LIVE_SCORE_UPDATE") receive("LIVE_SCORE_UPDATED", { ...payload as object, player_id: opponentId });
      }
      relayed = socket.sent.length;
    }
    function screen(mode: string, id: string | null, capture_ready = true) {
      return emit<DakenApiScreenUpdate>("daken-api-screen", {
        revision, connection, snapshot: false,
        envelope: { session_id: "session", play_id: id, data: { mode, capture_ready } },
      });
    }
    function playScore(id: string | null, elapsedMs: number, exScore: number, active = true, valid = true) {
      return emit<DakenApiPlayUpdate>("daken-api-play", {
        revision, connection, firstNoteAtMs: 1_000,
        envelope: { session_id: "session", play_id: id, timestamp_ms: 1_000 + elapsedMs,
          data: { active, valid, observed_at_ms: 1_000 + elapsedMs, ex_score: exScore, bp: 0, judge: null } },
      });
    }
    const timelines = () => [playerId, opponentId].map(id => roomStore.getState().liveScoreTimelines.get(id));

    await screen("play", "first");
    await playScore("first", 0, 2);
    nowMs += 750;
    await playScore("first", 750, 80);
    if (finish === "terminal frame") await playScore("first", 800, 90, false);
    if (finish === "shutter") {
      nowMs += 100;
      await playScore("first", 850, 85);
      await playScore("first", 900, 200, true, false);
      await playScore(null, 900, 200, false, false);
      await screen("init", null);
      relayLiveScores();
      assert.deepEqual(timelines().map(timeline => timeline?.status), ["finished-pending", "finished-pending"]);
      nowMs += 6_000;
      const stage = buildLiveScoreStage(snapshot.players, [], roomStore.getState().liveScoreTimelines, playerId, "SCORE", null, nowMs);
      assert.deepEqual([playerId, opponentId].map(id => stage.columns.find(column => column.id === id)?.score), [85, 85]);
    } else {
      await screen("unknown", null, false);
    }
    await screen("result", null);
    relayLiveScores();
    const expectedFinish = { "terminal frame": 90, "result screen": 80, shutter: 85 }[finish];
    assert.deepEqual(timelines().map(timeline => [timeline?.status, timeline?.samples.at(-1)?.ex_score]),
      Array(2).fill(["finished-pending", expectedFinish]));
    if (finish !== "terminal frame") {
      await playScore(null, 900, 90, false);
      relayLiveScores();
      assert.deepEqual(timelines().map(timeline => timeline?.samples.at(-1)?.ex_score), [90, 90]);
    }
    const stop = {
      player_id: opponentId, round_index: 0, generation: 1, elapsed_ms: 800,
      ex_score: 90, bp: 0, active: false, valid: false,
    };
    receive("LIVE_SCORE_UPDATED", stop);
    receive("LIVE_SCORE_UPDATED", { ...stop, new_play: true });
    receive("LIVE_SCORE_UPDATED", { ...stop, active: true, valid: true, new_play: true, generation: 2 });
    assert.deepEqual(timelines().map(timeline => [timeline?.status, timeline?.samples.at(-1)?.ex_score]),
      Array(2).fill(["finished-pending", 90]));

    await screen("play", "replay");
    await playScore("replay", 0, 4);
    const replay = socket.sent.slice(relayed).find(message => message.type === "LIVE_SCORE_UPDATE");
    assert.equal((replay?.payload as LiveScoreUpdatePayload | undefined)?.new_play, true);
    relayLiveScores();
    assert.deepEqual(timelines().map(timeline => [timeline?.status, timeline?.samples.map(sample => sample.ex_score)]),
      Array(2).fill(["live", [4]]), "the previous play's samples cannot be joined to the replay");
    const stage = buildLiveScoreStage(snapshot.players, [], roomStore.getState().liveScoreTimelines, playerId, "SCORE", null, nowMs);
    assert.deepEqual([playerId, opponentId].map(id => stage.columns.find(column => column.id === id)?.score), [4, 4]);
    nowMs += 750;
    await playScore("replay", 750, 20);
    relayLiveScores();
    assert.deepEqual(timelines().map(timeline => timeline?.samples.map(sample => sample.ex_score)), [[4, 20], [4, 20]]);
    if (finish === "result screen") {
      await screen("play", "terminal-only");
      await playScore("terminal-only", 100, 6, false);
      relayLiveScores();
      assert.deepEqual(timelines().map(timeline => [timeline?.status, timeline?.samples.map(sample => sample.ex_score)]),
        Array(2).fill(["finished-pending", [6]]));
    }
    assert.equal(socket.sent.some(message => message.type === "RESULT_SUBMIT"), false);
  });
}
