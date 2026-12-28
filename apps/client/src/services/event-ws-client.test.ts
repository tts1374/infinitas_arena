import assert from "node:assert/strict";
import test, { mock } from "node:test";
import type { EventLiveScoreEntry, EventLiveScoreSnapshotPayload, EventRoomSnapshot, EventRoundResult } from "@infinitas/shared";
import { getEventVisualScenario } from "../dev/event-visual-scenarios";
import { eventRoomStore } from "../stores/event-room-store";
import { eventHistoryService } from "./event-history";
import { EventSocketClient, isSupportedEventSnapshot } from "./event-ws-client";
import { visibleLiveScore } from "./live-score-timeline";

const snapshot = {
  schema_version: 2, room_kind: "HOST_EVENT", room_id: "room", generation: 1, event_id: null,
  settings: { event_name: "", event_type: "CASUAL", host_plays: false, play_style: "SP", win_metric: "SCORE", visibility: "PRIVATE", join_code: "secret" },
  phase: "LOBBY", round_phase: null, revision: 1, selection_revision: 0,
  host: { player_id: "host", display_name: "HOST", connected: true, plays: false },
  participants: [], fixed_roster_player_ids: [], scoring_size_n: null, selected_chart: null,
  current_round_id: null, current_eligible_player_ids: [], current_playing_player_ids: [],
  host_disconnect_deadline: null, latest_result: null, started_at: null, ended_at: null, end_reason: null,
} satisfies EventRoomSnapshot;

test("live snapshot guard rejects every missing required field and malformed chart or public result", () => {
  assert.equal(isSupportedEventSnapshot(snapshot), true);
  for (const field of Object.keys(snapshot)) {
    const malformed: Record<string, unknown> = { ...snapshot };
    delete malformed[field];
    assert.equal(isSupportedEventSnapshot(malformed), false, field);
  }
  assert.equal(isSupportedEventSnapshot({ ...snapshot, schema_version: 1 }), false);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, schema_version: 99 }), false);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, current_eligible_player_ids: [1] }), false);
  const chart = { chart_key: "song", expected_key: { play_style: "SP", difficulty: "ANOTHER", title_search_key: "Song" }, display: { title: "Song", level: 12 } } satisfies NonNullable<EventRoomSnapshot["selected_chart"]>;
  assert.equal(isSupportedEventSnapshot({ ...snapshot, selected_chart: chart }), true);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, selected_chart: { ...chart, expected_key: { ...chart.expected_key, play_style: "unknown" } } }), false);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, selected_chart: { ...chart, display: { title: "Song" } } }), false);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, latest_result: { results: [] } }), false);
  const result = {
    round_id: "round", chart, playing_player_ids: ["player"], started_at: "2026-10-05T12:00:00.000Z", confirmed_at: "2026-10-05T12:01:00.000Z",
    invalidated_at: null, public_revision: 1,
    results: [{ player_id: "player", display_name: "PLAYER", status: "SUBMITTED", metric_value: 2000, absence_reason: null, rank: 1, tournament_points: 1, confirmed_at: "2026-10-05T12:01:00.000Z" }],
  } satisfies EventRoundResult;
  assert.equal(isSupportedEventSnapshot({ ...snapshot, latest_result: result }), true);
  for (const field of Object.keys(result)) {
    const malformed: Record<string, unknown> = { ...result };
    delete malformed[field];
    assert.equal(isSupportedEventSnapshot({ ...snapshot, latest_result: malformed }), false, `round.${field}`);
  }
  for (const field of Object.keys(result.results[0]!)) {
    if (field === "tournament_points") continue;
    const malformed: Record<string, unknown> = { ...result.results[0] };
    delete malformed[field];
    assert.equal(isSupportedEventSnapshot({ ...snapshot, latest_result: { ...result, results: [malformed] } }), false, `result.${field}`);
  }
  assert.equal(isSupportedEventSnapshot({ ...snapshot, phase: ["LOBBY"] }), false);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, started_at: "invalid" }), false);
  assert.equal(isSupportedEventSnapshot({ ...snapshot, latest_result: { ...result, confirmed_at: "invalid" } }), false);
});

class FakeWebSocket extends EventTarget {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = FakeWebSocket.OPEN;
  sent: string[] = [];
  constructor(url: string) {
    super();
    this.url = url;
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event("open")));
  }
  send(value: string): void { this.sent.push(value); }
  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    const event = new Event("close") as Event & { code: number; reason: string };
    Object.defineProperties(event, {
      code: { value: code },
      reason: { value: reason },
    });
    this.dispatchEvent(event);
  }
}

test("event store sends ephemeral live frames and accepts only current, well-formed aggregates outside result history", async t => {
  const originalWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  const ingest = t.mock.method(eventHistoryService, "ingestSnapshot", async () => undefined);
  const { state } = getEventVisualScenario("event-live-tournament-ex")!;
  const active = state.snapshot!;
  const playerId = state.playerId!;
  eventRoomStore.disconnect();
  t.after(() => {
    eventRoomStore.disconnect();
    globalThis.WebSocket = originalWebSocket;
  });
  assert.equal(eventRoomStore.connect({
    apiBaseUrl: "https://example.com", roomId: active.room_id, playerId, displayName: "NAOKI", joinCode: active.settings.join_code,
  }), true);
  await Promise.resolve();
  const socket = FakeWebSocket.instances.at(-1)!;
  const receive = (type: string, payload: unknown, room = active.room_id) =>
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type, room_id: room, payload }) }));
  const join = () => receive("EVENT_JOIN_ACCEPTED", { session_role: "PLAYER", event_room_snapshot: active });
  join();
  const observations = { elapsed_ms: 750, ex_score: 333, bp: 3 };
  assert.equal(eventRoomStore.publishLocalLiveScore(observations), true);
  assert.equal(eventRoomStore.publishLocalLiveScore({ ...observations, elapsed_ms: 900 }), false, "normal samples are throttled");
  assert.equal(eventRoomStore.publishLocalLiveScore(null), true, "capture stop bypasses throttling");
  assert.equal(eventRoomStore.publishLocalLiveScore({ ...observations, active: false, valid: true }), true, "normal finish bypasses throttling");
  const sent = socket.sent.map(value => JSON.parse(value)).filter(({ type }) => type === "EVENT_LIVE_SCORE_UPDATE");
  assert.equal(sent.length, 3);
  assert.equal(sent[0].payload.round_id, active.current_round_id);
  assert.equal(sent[0].payload.generation, active.generation);
  assert.equal(sent[1].payload.valid, false);
  assert.equal(sent[2].payload.valid, true);
  join();
  assert.equal(socket.sent.filter(value => value.includes('"type":"EVENT_LIVE_SCORE_UPDATE"')).length, 3, "live updates are never replayed");

  const entry = { ...observations, player_id: playerId, updated_at_ms: 12_000 } satisfies EventLiveScoreEntry;
  const aggregate = { round_id: active.current_round_id, generation: active.generation, server_time_ms: 13_000, entries: [entry] };
  ingest.mock.resetCalls();
  const results = eventRoomStore.getState().resultRounds;
  receive("EVENT_LIVE_SCORE_SNAPSHOT", aggregate, "other-room");
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, round_id: "old" });
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, generation: aggregate.generation + 1 });
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, entries: [{ ...entry, active: "true" }] });
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, entries: [entry, entry] });
  assert.equal(eventRoomStore.getState().liveScores.size, 0);
  receive("EVENT_LIVE_SCORE_SNAPSHOT", aggregate);
  assert.equal(eventRoomStore.getState().liveScores.get(playerId)?.entry.ex_score, 333);
  assert.equal(ingest.mock.callCount(), 0);
  assert.equal(eventRoomStore.getState().resultRounds, results);
  assert.deepEqual(eventRoomStore.getState().snapshot?.latest_result, active.latest_result);

  const latest = { ...entry, elapsed_ms: 2_750, ex_score: 555, updated_at_ms: 14_000 };
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, server_time_ms: 14_000, entries: [latest] });
  const submitted = {
    ...active, revision: active.revision + 1,
    participants: active.participants.map(player => player.player_id === playerId ? { ...player, round_status: "SUBMITTED" } : player),
  } satisfies EventRoomSnapshot;
  receive("EVENT_STATE", { event_room_snapshot: submitted });
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, server_time_ms: 15_000, entries: [] });
  assert.deepEqual(eventRoomStore.getState().liveScores.get(playerId)?.timeline.samples.map(sample => sample.ex_score), [333, 555]);

  const confirmed = { ...latest, ex_score: 999, active: false, valid: true, confirmed: true, updated_at_ms: 16_000 };
  receive("EVENT_LIVE_SCORE_SNAPSHOT", { ...aggregate, server_time_ms: 16_000, entries: [confirmed] });
  const reading = eventRoomStore.getState().liveScores.get(playerId);
  assert.equal(reading?.entry.ex_score, 999);
  assert.deepEqual(reading?.timeline.samples.map(sample => sample.ex_score), [333, 555]);

  const next = { ...submitted, revision: submitted.revision + 1, phase: "PICKING", round_phase: null, current_round_id: null } satisfies EventRoomSnapshot;
  receive("EVENT_STATE", { event_room_snapshot: next });
  receive("EVENT_LIVE_SCORE_SNAPSHOT", aggregate);
  assert.equal(eventRoomStore.getState().liveScores.size, 0);
  assert.equal(eventRoomStore.publishLocalLiveScore(observations), false);
  eventRoomStore.disconnect();
  assert.equal(eventRoomStore.getState().liveScores.size, 0);
});

test("event store corrects finished-pending scores on the sending and receiving sides", async (t) => {
  const originalWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  t.mock.method(eventHistoryService, "ingestSnapshot", async () => undefined);
  t.after(() => {
    eventRoomStore.disconnect();
    globalThis.WebSocket = originalWebSocket;
  });
  const { state } = getEventVisualScenario("event-live-tournament-ex")!;
  const active = state.snapshot!;
  const playerId = state.playerId!;
  assert.equal(eventRoomStore.connect({
    apiBaseUrl: "https://example.com", roomId: active.room_id, playerId, displayName: "NAOKI", joinCode: active.settings.join_code,
  }), true);
  await Promise.resolve();
  const socket = FakeWebSocket.instances.at(-1)!;
  function receive(type: string, payload: unknown) {
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type, room_id: active.room_id, payload }) }));
  }
  receive("EVENT_JOIN_ACCEPTED", { session_role: "PLAYER", event_room_snapshot: active });
  assert.ok(active.current_round_id);
  const round = { round_id: active.current_round_id, generation: active.generation };
  const held = { elapsed_ms: 750, ex_score: 740, bp: 5, active: false, valid: true };
  const terminal = { ...held, elapsed_ms: 850, ex_score: 918, bp: 7 };

  await t.test("sends the late terminal frame and retains it locally", () => {
    assert.equal(eventRoomStore.publishLocalLiveScore(held), true);
    assert.equal(eventRoomStore.publishLocalLiveScore(terminal), true);
    assert.equal(eventRoomStore.publishLocalLiveScore(held), false, "an older ending cannot replace the correction");
    assert.equal(eventRoomStore.publishLocalLiveScore(null), false, "capture loss cannot replace a terminal value");
    const sent = socket.sent.map(value => JSON.parse(value)).filter(({ type }) => type === "EVENT_LIVE_SCORE_UPDATE");
    assert.deepEqual(sent.map(({ payload }) => payload), [{ ...round, ...held }, { ...round, ...terminal }]);
  });

  await t.test("applies the corrected aggregate and keeps it visible after expiry", () => {
    function receiveScore(sample: typeof held, updatedAtMs: number, serverTimeMs: number) {
      const payload = {
        ...round, server_time_ms: serverTimeMs,
        entries: [{ ...sample, player_id: playerId, updated_at_ms: updatedAtMs }],
      } satisfies EventLiveScoreSnapshotPayload;
      receive("EVENT_LIVE_SCORE_SNAPSHOT", payload);
    }
    const reading = () => eventRoomStore.getState().liveScores.get(playerId);
    receiveScore(held, 12_000, 12_000);
    assert.equal(reading()?.timeline.samples.at(-1)?.ex_score, 740);
    receiveScore(terminal, 12_000, 14_000);
    assert.equal(reading()?.timeline.samples.at(-1)?.ex_score, 918, "terminal corrections may share the held value's server timestamp");
    const corrected = reading();
    receiveScore({ ...terminal, active: false, valid: false }, 14_200, 16_000);
    assert.equal(reading(), corrected, "a stop cannot replace the terminal value");
    assert.equal(reading()?.timeline.status, "finished-pending");
    const visible = visibleLiveScore(reading()?.timeline, performance.now() + 10_000);
    assert.deepEqual([visible?.ex_score, visible?.bp], [918, 7]);
  });
});

test("legacy, unknown, and incomplete snapshots stop before CONNECTED, render callbacks, or pending replay", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  try {
    for (const invalid of [{ ...snapshot, schema_version: 1 }, { ...snapshot, schema_version: 99 }, { ...snapshot, current_eligible_player_ids: undefined }]) {
      const states: string[] = [];
      const messages: unknown[] = [];
      const errors: string[] = [];
      const client = new EventSocketClient({ apiBaseUrl: "https://example.com", roomId: "room", playerId: "player", join: { join_code: "secret", display_name: "Player" }, onMessage: (message) => messages.push(message), onStateChange: (state) => states.push(state), onError: (error) => errors.push(error.message) });
      client.connect();
      await Promise.resolve();
      const socket = FakeWebSocket.instances.at(-1)!;
      client.sendAction({ action: "START_EVENT", request_id: "pending", generation: 1 });
      socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_JOIN_ACCEPTED", payload: { session_role: "PLAYER", event_room_snapshot: invalid } }) }));
      assert.equal(states.includes("CONNECTED"), false);
      assert.deepEqual(messages, []);
      assert.equal(socket.sent.length, 2);
      assert.equal(socket.readyState, 3);
      assert.match(errors[0] ?? "", /アプリを最新版に更新してから、開催へ接続し直してください/);
      client.disconnect();
    }
  } finally { globalThis.WebSocket = previous; }
});

test("event socket uses the shared room endpoint and sends EVENT_JOIN before actions", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  try {
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com/",
      roomId: "room/a",
      playerId: "player",
      join: { join_code: "secret", display_name: "Player" },
      onMessage: () => undefined,
    });
    client.connect();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const socket = (client as unknown as { socket: FakeWebSocket }).socket;
    assert.equal(socket.url, "wss://example.com/api/rooms/room%2Fa/ws");
    const join = JSON.parse(socket.sent[0]!) as { type: string; payload: { host_event_protocol: number; join_code: string } };
    assert.equal(join.type, "EVENT_JOIN");
    assert.equal(join.payload.host_event_protocol, 2);
    assert.equal(join.payload.join_code, "secret");
    client.sendAction({ action: "STATE_GET", request_id: "state-sync", generation: 1 });
    client.sendAction({ action: "RESULTS_GET", request_id: "results-sync", generation: 1, cursor: "page-2" });
    client.sendAction({ action: "START_EVENT", request_id: "retry-me", generation: 1 });
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_JOIN_ACCEPTED", payload: { session_role: "PLAYER", event_room_snapshot: snapshot } }) }));
    const replay = JSON.parse(socket.sent[4]!) as { type: string; client_msg_id: string; payload: { action: string } };
    assert.equal(replay.type, "EVENT_ACTION");
    assert.equal(replay.client_msg_id, "retry-me");
    assert.equal(replay.payload.action, "START_EVENT");
    assert.equal(socket.sent.filter((value) => value.includes('"action":"STATE_GET"')).length, 1);
    assert.equal(socket.sent.filter((value) => value.includes('"action":"RESULTS_GET"')).length, 1);
    client.acknowledge("retry-me");
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_JOIN_ACCEPTED", payload: { session_role: "PLAYER", event_room_snapshot: snapshot } }) }));
    assert.equal(socket.sent.length, 5);
    client.disconnect();
  } finally {
    globalThis.WebSocket = previous;
  }
});

test("EVENT_ERROR preserves the server SOURCE_REQUIRED reason for participant feedback", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  try {
    const received: unknown[] = [];
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com/",
      roomId: "room",
      playerId: "participant",
      join: { join_code: "secret", display_name: "Player" },
      onMessage: (message) => received.push(message),
    });
    client.connect();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const socket = (client as unknown as { socket: FakeWebSocket }).socket;
    const error = { type: "EVENT_ERROR", payload: { code: "SOURCE_REQUIRED", message: "A data source is required to play." } };
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(error) }));
    assert.deepEqual(received, [error]);
    client.disconnect();
  } finally {
    globalThis.WebSocket = previous;
  }
});

test("event socket heartbeat sends PING and PONG or other traffic keeps the connection alive", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  FakeWebSocket.instances = [];
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1_000 });
  try {
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com",
      roomId: "room",
      playerId: "host",
      join: { join_code: "secret", display_name: "Host" },
      onMessage: () => undefined,
    });
    client.connect();
    await Promise.resolve();
    const socket = FakeWebSocket.instances[0]!;

    mock.timers.tick(20_000);
    assert.equal(JSON.parse(socket.sent.at(-1)!).type, "PING");
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "PONG", payload: {} }) }));
    mock.timers.tick(20_000);
    assert.equal(socket.readyState, FakeWebSocket.OPEN);
    assert.equal(socket.sent.filter((value) => JSON.parse(value).type === "PING").length, 2);

    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_RESULTS", payload: {} }) }));
    mock.timers.tick(20_000);
    assert.equal(socket.readyState, FakeWebSocket.OPEN);
    client.disconnect();
  } finally {
    mock.timers.reset();
    globalThis.WebSocket = previous;
  }
});

test("event socket heartbeat timeout closes and reconnects without duplicate timers", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  FakeWebSocket.instances = [];
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1_000 });
  try {
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com",
      roomId: "room",
      playerId: "host",
      join: { join_code: "secret", display_name: "Host" },
      onMessage: () => undefined,
    });
    client.connect();
    client.connect();
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0]!;

    mock.timers.tick(40_000);
    assert.equal(firstSocket.readyState, 3);
    assert.equal(FakeWebSocket.instances.length, 1);
    mock.timers.tick(1_000);
    await Promise.resolve();
    assert.equal(FakeWebSocket.instances.length, 2);

    const secondSocket = FakeWebSocket.instances[1]!;
    mock.timers.tick(20_000);
    assert.equal(secondSocket.sent.filter((value) => JSON.parse(value).type === "PING").length, 1);
    client.disconnect();
  } finally {
    mock.timers.reset();
    globalThis.WebSocket = previous;
  }
});

test("E2E interrupt explicitly reconnects after the requested delay and ignores the detached close", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  FakeWebSocket.instances = [];
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1_000 });
  try {
    const states: string[] = [];
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com",
      roomId: "room",
      playerId: "host",
      join: { join_code: "secret", display_name: "Host" },
      onMessage: () => undefined,
      onStateChange: (state) => states.push(state),
    });
    client.connect();
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0]!;

    assert.equal(client.interruptTransportForE2E(4_000), true);
    assert.equal(firstSocket.readyState, 3);
    assert.equal(states.at(-1), "DISCONNECTED");
    mock.timers.tick(3_999);
    assert.equal(FakeWebSocket.instances.length, 1);
    mock.timers.tick(1);
    await Promise.resolve();
    assert.equal(FakeWebSocket.instances.length, 2);
    const secondSocket = FakeWebSocket.instances[1]!;
    assert.equal(JSON.parse(secondSocket.sent[0]!).type, "EVENT_JOIN");
    assert.equal(states.filter((state) => state === "DISCONNECTED").length, 1);
    client.disconnect();
  } finally {
    mock.timers.reset();
    globalThis.WebSocket = previous;
  }
});

test("disconnect cleans heartbeat and reconnect timers without acknowledging pending mutations", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  FakeWebSocket.instances = [];
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1_000 });
  try {
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com",
      roomId: "room",
      playerId: "host",
      join: { join_code: "secret", display_name: "Host" },
      onMessage: () => undefined,
    });
    client.connect();
    await Promise.resolve();
    const socket = FakeWebSocket.instances[0]!;
    client.sendAction({ action: "START_EVENT", request_id: "pending-mutation", generation: 1 });
    mock.timers.tick(20_000);
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "PONG", payload: {} }) }));
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_JOIN_ACCEPTED", payload: { session_role: "PLAYER", event_room_snapshot: snapshot } }) }));
    assert.equal(socket.sent.filter((value) => value.includes('"request_id":"pending-mutation"')).length, 2);

    socket.close(1006, "transport lost");
    client.disconnect();
    const sentBeforeCleanupTick = socket.sent.length;
    mock.timers.tick(100_000);
    assert.equal(socket.sent.length, sentBeforeCleanupTick);
    assert.equal(FakeWebSocket.instances.length, 1);
  } finally {
    mock.timers.reset();
    globalThis.WebSocket = previous;
  }
});

test("unacknowledged SUBMIT and LEAVE replay with the same request ids after reconnect", async () => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  FakeWebSocket.instances = [];
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1_000 });
  try {
    const client = new EventSocketClient({
      apiBaseUrl: "https://example.com", roomId: "room", playerId: "player",
      join: { join_code: "secret", display_name: "Player" },
      onMessage: (message) => {
        if (message.type === "EVENT_ACTION_ACK") {
          client.acknowledge((message.payload as { request_id: string }).request_id);
        }
      },
    });
    client.connect();
    await Promise.resolve();
    const first = FakeWebSocket.instances[0]!;
    client.sendAction({ action: "SUBMIT", request_id: "submit-request", generation: 1, event_id: "event", round_id: "round", observed_key: { play_style: "SP", difficulty: "ANOTHER", title_search_key: "Song" }, metric_value: 2000 });
    client.sendAction({ action: "LEAVE", request_id: "leave-request", generation: 1, event_id: "event" });
    first.close(1006, "ack lost");

    mock.timers.tick(1_000);
    await Promise.resolve();
    const second = FakeWebSocket.instances[1]!;
    second.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_JOIN_ACCEPTED", payload: { session_role: "PLAYER", event_room_snapshot: snapshot } }) }));
    const replayedIds = second.sent.map((value) => JSON.parse(value) as { client_msg_id: string }).map((message) => message.client_msg_id);
    assert.deepEqual(replayedIds.slice(-2), ["submit-request", "leave-request"]);

    second.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_ACTION_ACK", payload: { request_id: "submit-request" } }) }));
    const before = second.sent.length;
    second.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "EVENT_JOIN_ACCEPTED", payload: { session_role: "PLAYER", event_room_snapshot: snapshot } }) }));
    const stillPending = second.sent.slice(before).map((value) => JSON.parse(value).client_msg_id as string);
    assert.deepEqual(stillPending, ["leave-request"]);
    client.disconnect();
  } finally {
    mock.timers.reset();
    globalThis.WebSocket = previous;
  }
});
