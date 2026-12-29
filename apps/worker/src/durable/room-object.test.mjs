import test from "node:test";
import assert from "node:assert/strict";
import { RoomDurableObject } from "./room-object.ts";
import { handleGetRoomCharts } from "../routes/rooms.ts";

class TestStorage {
  #records = new Map();
  #alarm = null;

  async get(key) {
    return this.#records.get(key);
  }

  async put(key, value) {
    this.#records.set(key, value);
  }

  async delete(key) {
    return this.#records.delete(key);
  }

  async deleteAlarm() {
    this.#alarm = null;
  }

  async setAlarm(value) {
    this.#alarm = value instanceof Date ? value.getTime() : value;
  }
}

class TestDurableObjectState {
  storage = new TestStorage();
  #sockets = [];

  async blockConcurrencyWhile(callback) {
    return callback();
  }

  acceptWebSocket(socket) {
    this.#sockets.push(socket);
  }

  getWebSockets() {
    return [...this.#sockets];
  }
}

class TestSocket {
  readyState = 1;
  sent = [];
  closeCalls = [];
  #attachment = null;

  send(payload) {
    this.sent.push(JSON.parse(payload));
  }

  close(code, reason) {
    this.closeCalls.push({ code, reason });
    this.readyState = 3;
  }

  serializeAttachment(attachment) {
    this.#attachment = structuredClone(attachment);
  }

  deserializeAttachment() {
    return this.#attachment;
  }
}

function buildSettings() {
  return {
    visibility: "PUBLIC",
    join_code: "ABCDEFGH",
    mode: "ARENA",
    win_metric: "SCORE",
    play_style: "SP",
    level_filter: "ANY",
    room_comment: "room object test",
    max_players: 4,
  };
}

function createEnv() {
  const okResponse = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  return {
    ROOM_DO: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch: async () => okResponse(),
        };
      },
    },
    LOBBY_DIRECTORY_DO: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch: async () => okResponse(),
        };
      },
    },
  };
}

async function createRoomObject() {
  const state = new TestDurableObjectState();
  const roomObject = new RoomDurableObject(state, createEnv());
  await roomObject.readyPromise;

  roomObject.roomState.initialize({
    room_id: "room-1",
    created_at: "2026-03-08T00:00:00.000Z",
    settings: buildSettings(),
  });

  return roomObject;
}

test("event initialization uses the same Room DO with a separate record and blocks normal initialization", async (t) => {
  const state = new TestDurableObjectState();
  const roomObject = new RoomDurableObject(state, { ...createEnv(), MIN_SUPPORTED_CLIENT_VERSION: "2.0.0", HOST_EVENT_ACCEPT_NEW: "true" });
  const eventPayload = { room_id: "event-1", created_at: new Date().toISOString(), host_player_id: "host", host_display_name: "Host",
    settings: { event_name: "event", event_type: "CASUAL", host_plays: false, play_style: "SP", win_metric: "SCORE", visibility: "PRIVATE", join_code: "ABCDEFGH" } };
  const eventResponse = await roomObject.fetch(new Request("https://room.internal/internal/event-init", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(eventPayload) }));
  assert.equal(eventResponse.status, 200);
  assert.equal((await state.storage.get("event-room-record")).room_kind, "HOST_EVENT");
  assert.equal(await state.storage.get("room-record"), undefined);
  const normalResponse = await roomObject.fetch(new Request("https://room.internal/internal/init", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room_id: "event-1", created_at: new Date().toISOString(), settings: buildSettings() }) }));
  assert.equal(normalResponse.status, 409);

  const socket = new TestSocket();
  const put = t.mock.method(state.storage, "put");
  const log = t.mock.method(roomObject, "logRoomEvent", () => {});
  await roomObject.webSocketMessage(socket, JSON.stringify(liveScoreMessage({ room_id: "event-1", player_id: "host" })));
  assert.deepEqual(socket.sent, []);
  assert.equal(put.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 0);
});

async function createEventLiveScoreRoom(playerCount) {
  const state = new TestDurableObjectState();
  const object = new RoomDurableObject(state, { ...createEnv(), MIN_SUPPORTED_CLIENT_VERSION: "2.0.0", HOST_EVENT_ACCEPT_NEW: "true" });
  await object.readyPromise;
  const controller = object.eventController;
  await controller.initialize({ room_id: "event-live", created_at: new Date().toISOString(), host_player_id: "host", host_display_name: "Host",
    settings: { ...buildSettings(), visibility: "PRIVATE", event_name: "Live", event_type: "CASUAL", host_plays: false } });
  const send = (socket, playerId, type, payload, envelope = {}) => object.webSocketMessage(socket, JSON.stringify({
    type, client_msg_id: payload?.request_id ?? "live-update", room_id: "event-live", player_id: playerId, payload, ...envelope,
  }));
  async function join(id, socket = new TestSocket()) {
    await send(socket, id, "EVENT_JOIN", {
      host_event_protocol: 2, client_version: "2.0.0", display_name: id, join_code: "ABCDEFGH",
      ...(id === "host" ? {} : {
        source: "daken_counter_v3", song_unlocks: { bit_unlocked: true, djp_unlocked: true, allow_leggendaria: true, owned_pack_ids: [] },
      }),
    });
    assert.equal(socket.sent.some(entry => entry.type === "EVENT_JOIN_ACCEPTED"), true);
    return socket;
  }
  const host = await join("host");
  const players = [];
  for (let i = 0; i < playerCount; i++) players.push(await join(`p${i}`));
  const getSnapshot = () => host.sent.findLast(entry => entry.type === "EVENT_STATE").payload.event_room_snapshot;
  const action = async (socket, id, kind, fields = {}) => {
    const { generation, event_id } = getSnapshot();
    const request_id = crypto.randomUUID();
    await send(socket, id, "EVENT_ACTION", { action: kind, request_id, generation, ...(event_id ? { event_id } : {}), ...fields });
    assert.equal(socket.sent.findLast(entry => entry.type === "EVENT_ACTION_ACK")?.payload.request_id, request_id);
  };
  const hostAction = (kind, fields) => action(host, "host", kind, fields);
  await hostAction("START_EVENT");
  const pickAndStart = async () => {
    const response = await controller.chartSearch(new URL("https://room/charts?level_filter=ANY&limit=1"));
    const { charts: [chart] } = await response.json();
    await hostAction("CONFIRM_PICK", { chart_key: chart.chart_key, selection_revision: getSnapshot().selection_revision });
    await hostAction("START_ROUND", { round_id: getSnapshot().current_round_id, selection_revision: getSnapshot().selection_revision });
    return getSnapshot();
  };
  const round = await pickAndStart();
  const sample = { round_id: round.current_round_id, generation: round.generation, elapsed_ms: 750, ex_score: 50, bp: 2 };
  const update = (index, fields = {}) => send(players[index], `p${index}`, "EVENT_LIVE_SCORE_UPDATE", { ...sample, ...fields });
  return { object, state, host, players, round, sample, send, join, action, hostAction, pickAndStart, update };
}

const aggregates = (socket) => socket.sent.filter(entry => entry.type === "EVENT_LIVE_SCORE_SNAPSHOT");

test("HOST_EVENT aggregates 20 players at a strict 2000ms cadence with zero storage, alarm, seen IDs or ws.recv", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const { object, state, host, players, sample, send, update } = await createEventLiveScoreRoom(20);
  const put = t.mock.method(state.storage, "put");
  const persist = t.mock.method(object, "persistRoomRecord");
  const setAlarm = t.mock.method(state.storage, "setAlarm");
  const deleteAlarm = t.mock.method(state.storage, "deleteAlarm");
  const remember = t.mock.method(object.eventController.stateMachine, "rememberIdempotency");
  const log = t.mock.method(object, "logRoomEvent");
  const record = structuredClone(await state.storage.get("event-room-record"));

  for (const invalid of [
    { round_id: "other" }, { generation: sample.generation + 1 }, { elapsed_ms: -1 }, { ex_score: 0.5 },
    { bp: "2" }, { notes_judged: -1 }, { notes: 0 }, { active: "true" }, { valid: null },
  ]) await update(0, invalid);
  await send(host, "host", "EVENT_LIVE_SCORE_UPDATE", sample);
  await send(players[0], "p1", "EVENT_LIVE_SCORE_UPDATE", sample);
  await send(players[0], "p0", "EVENT_LIVE_SCORE_UPDATE", sample, { room_id: "other" });
  await send(players[0], "p0", "EVENT_LIVE_SCORE_UPDATE", null);
  await send(new TestSocket(), "p0", "EVENT_LIVE_SCORE_UPDATE", sample);
  assert.equal(aggregates(host).length, 0);

  await update(0, { notes_judged: 25, notes: 2000, active: true, valid: true, confirmed: true, source_meta: { ignored: true } });
  const initial = aggregates(host)[0].payload;
  assert.equal(initial.entries[0].confirmed, undefined);
  assert.equal(initial.entries[0].source_meta, undefined);
  t.mock.timers.tick(1_000);
  for (let i = 0; i < players.length; i++) await update(i, { ex_score: 100 + i });
  await update(0, { ex_score: 200 });
  t.mock.timers.tick(999);
  assert.equal(aggregates(host).length, 1);
  t.mock.timers.tick(1);
  assert.equal(aggregates(host).length, 2);
  const latest = aggregates(host)[1].payload;
  assert.equal(latest.server_time_ms - initial.server_time_ms, 2_000);
  assert.equal(latest.entries.length, 20);
  assert.equal(latest.entries[0].ex_score, 200);
  assert.equal(latest.entries[0].updated_at_ms, initial.server_time_ms + 1_000);

  const held = { elapsed_ms: 4_000, ex_score: 740, bp: 5, active: false, valid: true };
  const terminal = { ...held, elapsed_ms: 4_750, ex_score: 918, bp: 7 };
  await update(0, held);
  t.mock.timers.tick(2_000);
  const heldSnapshot = aggregates(host).at(-1).payload;
  assert.deepEqual(heldSnapshot.entries[0], { ...held, player_id: "p0", updated_at_ms: latest.server_time_ms });
  await update(0, terminal);
  t.mock.timers.tick(1_999);
  assert.equal(aggregates(host).length, 3, "the correction waits for the next aggregate");
  t.mock.timers.tick(1);
  const corrected = aggregates(host)[3].payload;
  assert.equal(corrected.server_time_ms - heldSnapshot.server_time_ms, 2_000);
  assert.deepEqual(corrected.entries[0], { ...terminal, player_id: "p0", updated_at_ms: heldSnapshot.server_time_ms });
  for (const player of players) assert.deepEqual(aggregates(player), aggregates(host));
  t.mock.timers.tick(10_000);
  assert.equal(aggregates(host).length, 4, "no periodic wake-ups while idle");

  for (const operation of [put, persist, setAlarm, deleteAlarm, remember, log]) assert.equal(operation.mock.callCount(), 0);
  assert.equal(object.seenClientMessageIds.size, 0);
  assert.deepEqual(await state.storage.get("event-room-record"), record);
});

test("HOST_EVENT locks confirmed values, removes disconnected players, restores current scores and clears stale round timers", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const { object, host, players, round, sample, send, update, join, action, hostAction, pickAndStart } = await createEventLiveScoreRoom(4);
  await update(0);
  await update(1);
  await update(2);
  await update(3);
  await action(players[0], "p0", "SUBMIT", {
    round_id: sample.round_id, observed_key: round.selected_chart.expected_key, metric_value: 900, source_meta: { score: 950, misscount: 23 },
  });
  await update(0, { ex_score: 999 });
  await object.webSocketClose(players[1], 1006, "", false);
  await action(players[2], "p2", "LEAVE");
  await update(2, { ex_score: 998 });
  await hostAction("KICK", { target_player_id: "p3" });
  await update(3, { ex_score: 997 });
  const reconnected = await join("p1");
  assert.deepEqual(aggregates(reconnected)[0].payload.entries.map(({ player_id, ex_score, bp, confirmed }) => (
    { player_id, ex_score, bp, confirmed }
  )), [{ player_id: "p0", ex_score: 900, bp: 23, confirmed: true }]);
  await update(1);
  t.mock.timers.tick(2_000);
  assert.deepEqual(aggregates(host).at(-1).payload.entries.map(entry => entry.player_id), ["p0"]);
  await send(reconnected, "p1", "EVENT_LIVE_SCORE_UPDATE", sample);
  assert.notEqual(object.eventController.liveScoreTimer, null);
  await hostAction("INVALIDATE_ROUND", { target_round_id: sample.round_id });
  assert.equal(object.eventController.liveScoreTimer, null);
  assert.equal(object.eventController.liveScores.size, 0);
  const next = await pickAndStart();
  const before = aggregates(host).length;
  await send(reconnected, "p1", "EVENT_LIVE_SCORE_UPDATE", sample);
  t.mock.timers.tick(2_000);
  assert.equal(aggregates(host).length, before);
  await send(reconnected, "p1", "EVENT_LIVE_SCORE_UPDATE", { ...sample, round_id: next.current_round_id });
  assert.equal(aggregates(host).at(-1).payload.round_id, next.current_round_id);
  for (const departed of [players[2], players[3]]) assert.equal(aggregates(departed).length, 1);
  await send(reconnected, "p1", "EVENT_LIVE_SCORE_UPDATE", { ...sample, round_id: next.current_round_id });
  await hostAction("CLOSE_ROUND", { round_id: next.current_round_id });
  assert.equal(object.eventController.liveScoreTimer, null);
  assert.equal(object.eventController.liveScores.size, 0);
  t.mock.timers.tick(2_000);
  assert.equal(aggregates(host).length, before + 1);
});

test("HOST_EVENT drops skipped entries and cancels all pending live work on end or last connection loss", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  for (const ending of ["END_EVENT", "DISCONNECTED"]) {
    const { object, host, players, round, sample, update, action, hostAction } = await createEventLiveScoreRoom(3);
    await update(0);
    await update(1);
    await action(players[0], "p0", "SKIP", { round_id: sample.round_id });
    await update(0);
    assert.equal(object.eventController.liveScores.has("p0"), false);
    assert.notEqual(object.eventController.liveScoreTimer, null);
    if (ending === "END_EVENT") {
      await update(2);
      await action(players[2], "p2", "SUBMIT", {
        round_id: sample.round_id, observed_key: round.selected_chart.expected_key, metric_value: Number.MAX_SAFE_INTEGER + 1,
      });
      assert.equal(object.eventController.liveScores.has("p2"), false, "an accepted metric outside the live range cannot invalidate an aggregate");
      await hostAction("END_EVENT", { round_id: sample.round_id });
    } else {
      for (const socket of [...players, host]) {
        socket.readyState = 3;
        await object.webSocketClose(socket, 1006, "", false);
      }
    }
    assert.equal(object.eventController.liveScoreTimer, null);
    assert.equal(object.eventController.liveScores.size, 0);
    t.mock.timers.tick(2_000);
    assert.equal(aggregates(host).length, 1);
  }
});

test("Room DO retains every schema1 event phase and cannot initialize a normal room over it", async () => {
  for (const phase of ["LOBBY", "PICKING", "PLAYING", "RESULT", "CLOSED"]) {
    const state = new TestDurableObjectState();
    const record = { schema_version: 1, room_kind: "HOST_EVENT", room_id: "event-1", phase, private_original: { metric_value: 314159 } };
    await state.storage.put("event-room-record", structuredClone(record));
    const object = new RoomDurableObject(state, createEnv());
    await object.readyPromise;
    const socket = new TestSocket();
    await object.webSocketMessage(socket, JSON.stringify({ type: "EVENT_JOIN", client_msg_id: "join", room_id: "event-1", player_id: "host", payload: { host_event_protocol: 2, client_version: "1.4.0", display_name: "Host", join_code: "ABCDEFGH" } }));
    assert.equal(socket.sent.at(-1).payload.code, "ROOM_STATE_LOST");
    assert.equal(JSON.stringify(socket.sent).includes("314159"), false);
    const normal = await object.fetch(new Request("https://room.internal/internal/init", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room_id: "event-1", created_at: new Date().toISOString(), settings: buildSettings() }) }));
    assert.equal(normal.status, 409);
    await object.alarm();
    assert.deepEqual(await state.storage.get("event-room-record"), record);
    assert.equal(await state.storage.get("room-record"), undefined);
    assert.equal(object.roomState.isInitialized(), false);
  }
});

test("normal Room DO rejects EVENT_JOIN without crossing into event protocol", async () => {
  const object = await createRoomObject();
  const socket = new TestSocket();
  await object.webSocketMessage(socket, JSON.stringify({ type: "EVENT_JOIN", client_msg_id: "event-join", room_id: "room-1", player_id: "guest", payload: { host_event_protocol: 2, client_version: "1.4.0", display_name: "Guest", join_code: "ABCDEFGH", source: "inf-notebook" } }));
  assert.equal(socket.sent.some((entry) => entry.type === "EVENT_JOIN_ACCEPTED" || entry.type === "EVENT_STATE"), false);
  assert.equal(object.eventController.ownsRoom(), false);
});

function enableAutoMatchRoom(roomObject) {
  roomObject.roomState.settings.auto_match = true;
  roomObject.roomState.settings.max_players = 2;
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
}

function createJoinMessage(playerId, clientMessageId, payloadOverrides = {}) {
  return {
    type: "ROOM_JOIN",
    client_msg_id: clientMessageId,
    room_id: "room-1",
    player_id: playerId,
    payload: {
      display_name: playerId.toUpperCase(),
      source: "daken_counter_v3",
      client_version: "2.0.0",
      ...payloadOverrides,
    },
  };
}

async function joinPlayer(roomObject, socket, playerId, clientMessageId, payloadOverrides = {}) {
  const session = roomObject.registerSocketSession(socket);
  await roomObject.handleRoomJoin(session, createJoinMessage(playerId, clientMessageId, payloadOverrides));
  return session;
}

test("v2 accepts 2.0.0 and rejects 1.5.0 and deprecated sources at join", async () => {
  const object = await createRoomObject();
  object.roomState.readyCheckDeadline = new Date(Date.now() + 60_000);
  const socket = new TestSocket();
  for (const source of ["inf_daken_counter", "inf-notebook", "reflux", "unknown"]) {
    await object.webSocketMessage(socket, JSON.stringify(createJoinMessage("host", source, { source })));
    assert.equal(socket.sent.at(-1)?.payload.reason, "SOURCE_DEPRECATED");
  }
  await object.webSocketMessage(socket, JSON.stringify(createJoinMessage("host", "old", { client_version: "1.5.0" })));
  assert.match(socket.sent.at(-1)?.payload.reason, /^CLIENT_VERSION_UNSUPPORTED.*2\.0\.0/);
  assert.equal(object.roomState.toSnapshot().players.length, 0);
  await object.webSocketMessage(socket, JSON.stringify(createJoinMessage("host", "current", { client_version: "2.0.0" })));
  const accepted = socket.sent.find(({ type }) => type === "ROOM_JOIN_ACCEPTED");
  assert.equal(accepted?.payload.session_role, "HOST");
  assert.equal(accepted?.payload.live_score_supported, true);
});

test("restored legacy-source players can still submit scores for their active round", async () => {
  let object = await createRoomObject();
  object.roomState.readyCheckDeadline = new Date(Date.now() + 60_000);
  const players = [
    { id: "host", source: "inf-notebook", socket: new TestSocket() },
    { id: "guest", source: "reflux", socket: new TestSocket() },
  ];
  for (const { id, source, socket } of players) {
    const now = new Date();
    assert.equal(object.roomState.joinPlayer({ player_id: id, display_name: id, source, now }).ok, true);
    object.assignSessionToPlayer(object.registerSocketSession(socket), id, now.toISOString(), now.toISOString());
    object.state.acceptWebSocket(socket);
    assert.equal(object.roomState.setPlayerReady(id, true).ok, true);
  }
  await joinPlayer(object, new TestSocket(), "waiting", "join", { source: "daken_counter_v3" });
  assert.equal(object.roomState.setPlayerReady("waiting", true).ok, true);
  const now = new Date();
  assert.equal(object.roomState.startMatch("host", now).ok, true);
  const pickingDeadline = object.roomState.toSnapshot().timers.picking_deadline;
  assert.ok(pickingDeadline);
  assert.ok(object.roomState.expirePickingIfNeeded(new Date(pickingDeadline)));
  await object.persistRoomRecord();
  object = new RoomDurableObject(object.state, createEnv());
  await object.readyPromise;
  const snapshot = object.roomState.toSnapshot();
  const round = snapshot.current_round;
  assert.ok(round);
  for (const [index, { id, source, socket }] of players.entries()) {
    await object.webSocketMessage(socket, JSON.stringify({
      type: "RESULT_SUBMIT",
      client_msg_id: `submit-${id}`,
      room_id: snapshot.room_id,
      player_id: id,
      payload: {
        request_id: `submit-${id}`,
        round_index: round.round_index,
        generation: snapshot.generation,
        observed_key: {
          play_style: round.expected_key.play_style,
          difficulty: round.expected_key.difficulty,
          title_search_key: round.expected_key.title_search_key,
        },
        metric_value: 2000 + index,
        source_meta: { source },
      },
    }));
    assert.equal(socket.sent.some(({ type }) => type === "ERROR"), false);
  }
  const confirmed = object.roomState.toSnapshot().current_round?.confirmed;
  assert.deepEqual(confirmed?.map((result) => result.source_meta?.source), ["inf-notebook", "reflux"]);
});

async function restoreLegacySpectator(roomObject, socket) {
  const { state } = roomObject;
  const attachedAt = "2026-03-08T00:00:00.000Z";
  socket.serializeAttachment({
    playerId: "viewer",
    joinedAt: attachedAt,
    role: "SPECTATOR",
    connectionId: "legacy-connection",
    attachedAt,
  });
  state.acceptWebSocket(socket);
  const restoredRoomObject = new RoomDurableObject(state, createEnv());
  await restoredRoomObject.readyPromise;
  return restoredRoomObject;
}

async function createLiveScoreRoom() {
  const object = await createRoomObject();
  const sockets = [new TestSocket(), new TestSocket(), new TestSocket(), new TestSocket()];
  for (const [index, socket] of sockets.entries()) {
    const playerId = `player-${index}`;
    await joinPlayer(object, socket, playerId, "join");
    assert.equal(object.roomState.setPlayerReady(playerId, true).ok, true);
  }
  for (const socket of sockets) socket.sent = [];
  return { object, sockets };
}

function beginLiveScoreRound(object) {
  assert.equal(object.roomState.startMatch("player-0", new Date()).ok, true);
  const deadline = object.roomState.toSnapshot().timers.picking_deadline;
  assert.ok(object.roomState.expirePickingIfNeeded(new Date(deadline)));
}

function liveScoreMessage(overrides = {}, payload = {}) {
  return {
    type: "LIVE_SCORE_UPDATE", client_msg_id: "live-1", room_id: "room-1", player_id: "player-0",
    payload: { round_index: 0, generation: 1, elapsed_ms: 750, ex_score: 45, bp: 2, notes_judged: 28, ...payload },
    ...overrides,
  };
}

test("LIVE_SCORE_UPDATE serializes once and relays to each other current player without touching room state", async (t) => {
  const { object, sockets } = await createLiveScoreRoom();
  beginLiveScoreRound(object);
  const before = object.roomState.toPersistenceRecord();
  const beforeMessageIds = structuredClone(object.seenClientMessageIds);
  const unjoined = new TestSocket();
  object.registerSocketSession(unjoined);
  const updates = [liveScoreMessage({}, { ignored: "extra field" }),
    liveScoreMessage({}, { active: false, valid: true, ex_score: 3_102, notes: 1_800 }),
    liveScoreMessage({}, { active: false, valid: false }),
    liveScoreMessage({}, { active: true, valid: true, new_play: true, elapsed_ms: 0, ex_score: 2 }),
    liveScoreMessage({}, { active: false, valid: true, new_play: true })];
  const frames = updates.map((message) => JSON.stringify(message));
  const put = t.mock.method(object.state.storage, "put");
  const setAlarm = t.mock.method(object.state.storage, "setAlarm");
  const log = t.mock.method(object, "logRoomEvent", () => {});
  const transitions = t.mock.method(object, "processDueTransitions");
  const duplicate = t.mock.method(object, "isDuplicateMessage");
  const stringify = t.mock.method(JSON, "stringify");
  for (const frame of frames) {
    const beforeCount = stringify.mock.callCount();
    await object.webSocketMessage(sockets[0], frame);
    assert.equal(stringify.mock.callCount() - beforeCount, 1);
  }
  stringify.mock.restore();
  assert.equal(put.mock.callCount(), 0);
  assert.equal(setAlarm.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 0);
  assert.equal(transitions.mock.callCount(), 0);
  assert.equal(duplicate.mock.callCount(), 0);
  assert.deepEqual(object.roomState.toPersistenceRecord(), before);
  assert.deepEqual(object.seenClientMessageIds, beforeMessageIds);
  assert.deepEqual(sockets[0].sent, []);
  assert.deepEqual(unjoined.sent, []);
  for (const socket of sockets.slice(1)) {
    assert.deepEqual(socket.sent, sockets[1].sent);
    assert.deepEqual(socket.sent.map(({ type }) => type), Array(updates.length).fill("LIVE_SCORE_UPDATED"));
    for (const [index, { payload: { ignored: _ignored, ...expected } }] of updates.entries()) {
      assert.deepEqual(socket.sent[index].payload, { ...expected, player_id: "player-0" });
    }
  }
});

test("LIVE_SCORE_UPDATE silently ignores invalid or stale frames, including on a replaced socket", async (t) => {
  const { object, sockets } = await createLiveScoreRoom();
  const send = (message, socket = sockets[0]) => object.webSocketMessage(socket, JSON.stringify(message));
  const put = t.mock.method(object.state.storage, "put");
  const log = t.mock.method(object, "logRoomEvent", () => {});
  await send(liveScoreMessage()); // LOBBY
  beginLiveScoreRound(object);
  const unjoined = new TestSocket();
  const stale = new TestSocket();
  object.assignSessionToPlayer(object.registerSocketSession(stale), "player-0", new Date().toISOString(), new Date().toISOString());
  object.activeSocketByPlayerId.set("player-0", sockets[0]);
  await send(liveScoreMessage(), unjoined);
  await send(liveScoreMessage(), stale);
  for (const message of [
    liveScoreMessage({ room_id: "other-room" }),
    liveScoreMessage({ player_id: "player-1" }),
    liveScoreMessage({ payload: null }),
    liveScoreMessage({}, { round_index: 1 }),
    liveScoreMessage({}, { generation: 2 }),
    liveScoreMessage({}, { elapsed_ms: -1 }),
    liveScoreMessage({}, { ex_score: 1.5 }),
    liveScoreMessage({}, { bp: "2" }),
    liveScoreMessage({}, { notes_judged: null }),
    liveScoreMessage({}, { notes: 0 }),
    liveScoreMessage({}, { active: "false" }),
    liveScoreMessage({}, { valid: "true" }),
    liveScoreMessage({}, { active: true, valid: true, new_play: "true" }),
    liveScoreMessage({}, { active: false, valid: false, new_play: true }),
    liveScoreMessage({}, { valid: true, new_play: true }),
  ]) await send(message);
  await object.webSocketMessage(sockets[0], JSON.stringify(liveScoreMessage({}, { bp: 123456 })).replace("123456", "1e400"));
  assert.equal(put.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 0);
  assert.equal(object.seenClientMessageIds.size, 0);
  for (const socket of [...sockets, unjoined, stale]) assert.deepEqual(socket.sent, []);
});

test("webSocketClose marks player as temporarily disconnected", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();

  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");

  await roomObject.webSocketClose(guestSocket, 1006, "abnormal close", false);

  const guest = roomObject.roomState.toSnapshot().players.find((player) => player.player_id === "guest");
  assert.ok(guest);
  assert.equal(guest.connected, false);
  assert.notEqual(guest.left_at, null);
  assert.notEqual(guest.rejoin_until, null);
});

test("reconnect replaces old socket and stale close does not mark player disconnected again", async () => {
  const roomObject = await createRoomObject();
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
  const oldSocket = new TestSocket();

  await joinPlayer(roomObject, oldSocket, "host", "msg-1");
  roomObject.roomState.markPlayerDisconnected("host", new Date());

  const reconnectSocket = new TestSocket();
  await roomObject.webSocketMessage(reconnectSocket, JSON.stringify(createJoinMessage("host", "msg-2", {
    client_version: "2.0.0",
  })));
  assert.equal(reconnectSocket.sent[0]?.type, "ROOM_JOIN_ACCEPTED");

  assert.equal(oldSocket.closeCalls.length, 1);
  assert.equal(oldSocket.closeCalls[0]?.code, 4002);

  let host = roomObject.roomState.toSnapshot().players.find((player) => player.player_id === "host");
  assert.ok(host);
  assert.equal(host.connected, true);
  assert.equal(host.left_at, null);
  assert.equal(host.rejoin_until, null);

  await roomObject.webSocketClose(oldSocket, 1000, "replaced", true);

  host = roomObject.roomState.toSnapshot().players.find((player) => player.player_id === "host");
  assert.ok(host);
  assert.equal(host.connected, true);
});

test("PING receives PONG without writing storage or consuming message IDs", async (t) => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
  await roomObject.webSocketMessage(hostSocket, JSON.stringify(createJoinMessage("host", "join")));
  assert.equal(hostSocket.sent[0]?.type, "ROOM_JOIN_ACCEPTED");
  const put = t.mock.method(roomObject.state.storage, "put");
  hostSocket.sent = [];

  for (const client_msg_id of ["ping", "join"]) {
    await roomObject.webSocketMessage(
      hostSocket,
      JSON.stringify({
        type: "PING",
        client_msg_id,
        room_id: "room-1",
        player_id: "host",
        payload: {},
      }),
    );
  }

  assert.equal(put.mock.callCount(), 0);
  assert.deepEqual(roomObject.seenClientMessageIds, new Map([["host", new Set(["join"])]]));
  assert.equal(hostSocket.sent.length, 2);
  for (const { type, room_id, payload } of hostSocket.sent) {
    assert.equal(type, "PONG");
    assert.equal(room_id, "room-1");
    assert.deepEqual(payload, {});
  }
});

test("STATE_GET returns the player snapshot without writing storage or consuming message IDs", async (t) => {
  const roomObject = await createRoomObject();
  roomObject.roomState.settings.visibility = "PRIVATE";
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
  const hostSocket = new TestSocket();
  await roomObject.webSocketMessage(hostSocket, JSON.stringify(createJoinMessage("host", "join", {
    join_code: "ABCDEFGH",
    client_version: "2.0.0",
  })));
  assert.equal(hostSocket.sent[0]?.type, "ROOM_JOIN_ACCEPTED");
  const put = t.mock.method(roomObject.state.storage, "put");
  hostSocket.sent = [];

  await roomObject.webSocketMessage(hostSocket, JSON.stringify({
    type: "STATE_GET",
    client_msg_id: "snapshot",
    room_id: "room-1",
    player_id: "host",
    payload: {},
  }));

  assert.equal(put.mock.callCount(), 0);
  assert.deepEqual(roomObject.seenClientMessageIds, new Map([["host", new Set(["join"])]]));
  assert.equal(hostSocket.sent.length, 1);
  const [response] = hostSocket.sent;
  assert.equal(response.type, "STATE_SNAPSHOT");
  assert.equal(response.room_id, "room-1");
  assert.deepEqual(response.payload, {
    room_state_snapshot: roomObject.roomState.toSnapshot(),
  });
});

test("READY_SET persists the message ID and state and ignores duplicate messages", async (t) => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "join");
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
  const storage = roomObject.state.storage;
  const put = t.mock.method(storage, "put");
  const message = JSON.stringify({
    type: "READY_SET",
    client_msg_id: "ready",
    room_id: "room-1",
    player_id: "host",
    payload: { ready: true, generation: 1 },
  });

  await roomObject.webSocketMessage(hostSocket, message);

  assert.equal(put.mock.callCount(), 2);
  const [dedupeWrite, stateWrite] = put.mock.calls;
  assert.deepEqual(dedupeWrite.arguments[1].seen_client_message_ids, { host: ["ready"] });
  assert.equal(dedupeWrite.arguments[1].room_state.players[0].ready, false);
  assert.equal(stateWrite.arguments[1].room_state.players[0].ready, true);
  const record = await storage.get("room-record");
  assert.deepEqual(record.seen_client_message_ids, { host: ["ready"] });
  assert.equal(record.room_state.players[0].ready, true);

  hostSocket.sent = [];
  await roomObject.webSocketMessage(hostSocket, message);

  assert.equal(put.mock.callCount(), 2);
  assert.deepEqual(hostSocket.sent, []);
});

test("PING still processes and persists an expired ready check before replying", async (t) => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "join");
  roomObject.roomState.readyCheckDeadline = new Date(0);
  const storage = roomObject.state.storage;
  const put = t.mock.method(storage, "put");
  hostSocket.sent = [];

  await roomObject.webSocketMessage(hostSocket, JSON.stringify({
    type: "PING",
    client_msg_id: "ping",
    room_id: "room-1",
    player_id: "host",
    payload: {},
  }));

  assert.deepEqual(hostSocket.sent.map(({ type }) => type), ["ROOM_CLOSED"]);
  assert.equal(hostSocket.sent[0].payload.close_reason, "READY_CHECK_TTL_EXPIRED");
  assert.equal(put.mock.callCount(), 1);
  assert.equal((await storage.get("room-record")).room_state.room_state, "CLOSED");
});

test("auto-match room rejects manual START_MATCH", async () => {
  const roomObject = await createRoomObject();
  enableAutoMatchRoom(roomObject);
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "START_MATCH",
      client_msg_id: "msg-2",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "start-1",
        generation: 1,
      },
    }),
  );

  const lastMessage = hostSocket.sent.at(-1);
  assert.ok(lastMessage);
  assert.equal(lastMessage.type, "START_MATCH_REJECTED");
  assert.equal(lastMessage.payload.reason, "AUTO_MATCH_ROOM_LOCKED");
});

test("GET /api/rooms/:roomId/charts reports room-filtered totals throughout 50-chart pagination", async () => {
  const object = await createRoomObject();
  enableAutoMatchRoom(object);
  await joinPlayer(object, new TestSocket(), "host", "chart-host");
  await joinPlayer(object, new TestSocket(), "guest", "chart-guest");
  assert.equal(object.roomState.getRoomState(), "PICKING");
  const env = createEnv();
  env.ROOM_DO.get = () => object;
  async function request(params) {
    const response = await handleGetRoomCharts(
      new Request(`https://worker/api/rooms/room-1/charts?play_style=SP&level_filter=ANY&${params}`),
      env,
      "room-1",
    );
    assert.equal(response.status, 200);
    return response.json();
  }

  const all = await request("");
  const first = await request("difficulty=HYPER&limit=50");
  assert.equal(all.charts.length, 50);
  assert.equal(first.charts.length, 50);
  assert.ok(all.total_count > first.total_count && first.total_count > 50);
  assert.deepEqual(await request("difficulty=HYPER&limit=999"), first);
  assert.deepEqual(await request("difficulty=LEGGENDARIA"), { charts: [], next_cursor: null, total_count: 0 });

  const keys = new Set();
  let page = first;
  for (;;) {
    assert.ok(page.charts.length > 0 && page.charts.length <= 50);
    assert.equal(page.total_count, first.total_count);
    for (const chart of page.charts) {
      assert.equal(chart.difficulty, "HYPER");
      assert.equal(keys.has(chart.chart_key), false);
      keys.add(chart.chart_key);
    }
    assert.equal(page.next_cursor, keys.size < first.total_count ? String(keys.size) : null);
    if (page.next_cursor === null) break;
    page = await request(`difficulty=HYPER&limit=50&cursor=${page.next_cursor}`);
  }
  assert.equal(keys.size, first.total_count);
});

test("auto-match room auto-starts on the final join and closes after the result deadline", async () => {
  const roomObject = await createRoomObject();
  enableAutoMatchRoom(roomObject);
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();

  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");

  assert.equal(roomObject.roomState.getRoomState(), "PICKING");
  const notifications = [...hostSocket.sent, ...guestSocket.sent].filter((message) => message.type === "ROOM_NOTIFICATION");
  assert.ok(notifications.some((message) => message.payload.kind === "match_found"));

  roomObject.roomState["enterResult"](new Date("2026-03-08T00:03:00.000Z"));
  assert.equal(roomObject.roomState.getRoomState(), "RESULT");
  roomObject.roomState.resultDeadline = new Date(Date.now() - 1);

  await roomObject.alarm();

  assert.equal(roomObject.roomState.getRoomState(), "CLOSED");
  assert.equal(roomObject.roomState.toSnapshot().close_reason, "ALL_ROUNDS_COMPLETED");
  assert.ok(hostSocket.closeCalls.some((call) => call.reason === "Auto-match result expired."));
});

test("buildLobbySummary excludes auto-match rooms from public listing", async () => {
  const roomObject = await createRoomObject();
  enableAutoMatchRoom(roomObject);

  const summary = roomObject.buildLobbySummary(roomObject.roomState.toSnapshot(), Date.now());
  assert.equal(summary, null);
});

test("MATCH_TTL_EXPIRED closes sockets and clears sessions", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();

  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");

  roomObject.roomState.enterResult(new Date("2026-03-08T00:20:00.000Z"));
  roomObject.roomState.matchDeadline = new Date("2026-03-08T00:19:59.000Z");

  await roomObject.processDueTransitions(new Date("2026-03-08T00:20:01.000Z"));

  assert.equal(roomObject.roomState.getRoomState(), "CLOSED");
  assert.equal(roomObject.sessionsBySocket.size, 0);
  assert.equal(hostSocket.closeCalls.length, 1);
  assert.equal(guestSocket.closeCalls.length, 1);
  assert.equal(hostSocket.closeCalls[0]?.code, 4000);
  assert.equal(guestSocket.closeCalls[0]?.code, 4000);
});

test("SOURCE_STATUS_SET no-op skips additional persist and alarm sync", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  let persistCalls = 0;
  let syncAlarmCalls = 0;
  const originalPersist = roomObject.persistRoomRecord.bind(roomObject);
  const originalSyncAlarm = roomObject.syncAlarm.bind(roomObject);
  roomObject.persistRoomRecord = async () => {
    persistCalls += 1;
    await originalPersist();
  };
  roomObject.syncAlarm = async () => {
    syncAlarmCalls += 1;
    await originalSyncAlarm();
  };

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "SOURCE_STATUS_SET",
      client_msg_id: "msg-2",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "source-1",
        available: true,
      },
    }),
  );

  assert.equal(persistCalls, 1);
  assert.equal(syncAlarmCalls, 0);
});

test("SOURCE_STATUS_SET changed update persists and syncs alarm", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  let persistCalls = 0;
  let syncAlarmCalls = 0;
  const originalPersist = roomObject.persistRoomRecord.bind(roomObject);
  const originalSyncAlarm = roomObject.syncAlarm.bind(roomObject);
  roomObject.persistRoomRecord = async () => {
    persistCalls += 1;
    await originalPersist();
  };
  roomObject.syncAlarm = async () => {
    syncAlarmCalls += 1;
    await originalSyncAlarm();
  };

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "SOURCE_STATUS_SET",
      client_msg_id: "msg-2",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "source-2",
        available: false,
      },
    }),
  );

  assert.equal(persistCalls, 2);
  assert.equal(syncAlarmCalls, 1);
});

test("internal join-status returns recruiting for PUBLIC LOBBY room", async () => {
  const roomObject = await createRoomObject();
  const response = await roomObject.fetch(new Request("https://room.internal/join-status", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.room_name, "room object test");
  assert.equal(payload.recruitment_status, "recruiting");
  assert.equal(payload.shareable, true);
});

test("internal join-status returns full when lobby is at capacity", async () => {
  const roomObject = await createRoomObject();
  roomObject.roomState.settings.max_players = 2;
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");

  const response = await roomObject.fetch(new Request("https://room.internal/join-status", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.recruitment_status, "full");
  assert.equal(payload.shareable, false);
});

test("internal join-status returns closed after match has started", async () => {
  const roomObject = await createRoomObject();
  const now = new Date("2026-03-08T00:00:00.000Z");
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();

  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");
  roomObject.roomState.setPlayerReady("host", true);
  roomObject.roomState.setPlayerReady("guest", true);
  const startResult = roomObject.roomState.startMatch("host", now);
  assert.equal(startResult.ok, true);

  const response = await roomObject.fetch(new Request("https://room.internal/join-status", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.recruitment_status, "closed");
  assert.equal(payload.shareable, false);
});

test("internal join-status returns recruiting after host recreates room via RETURN_TO_LOBBY", async () => {
  const roomObject = await createRoomObject();
  const now = new Date();
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();

  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");
  roomObject.roomState.setPlayerReady("host", true);
  roomObject.roomState.setPlayerReady("guest", true);
  const startResult = roomObject.roomState.startMatch("host", now);
  assert.equal(startResult.ok, true);
  await roomObject.persistRoomRecord();

  roomObject.roomState.enterResult(new Date(now.getTime() + 1_000));
  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "RETURN_TO_LOBBY",
      client_msg_id: "msg-3",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "return-1",
        generation: 1,
      },
    }),
  );
  assert.equal(roomObject.roomState.getRoomState(), "LOBBY");

  const response = await roomObject.fetch(new Request("https://room.internal/join-status", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.recruitment_status, "recruiting");
  assert.equal(payload.shareable, true);
});

test("internal lobby-eligibility returns eligible for PUBLIC lobby rooms", async () => {
  const roomObject = await createRoomObject();
  const response = await roomObject.fetch(new Request("https://room.internal/internal/lobby-eligibility", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.eligible, true);
});

test("internal lobby-eligibility returns false for auto-match rooms", async () => {
  const roomObject = await createRoomObject();
  enableAutoMatchRoom(roomObject);

  const response = await roomObject.fetch(new Request("https://room.internal/internal/lobby-eligibility", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.eligible, false);
});

test("internal lobby-eligibility returns false when lobby is full", async () => {
  const roomObject = await createRoomObject();
  roomObject.roomState.settings.max_players = 2;
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");

  const response = await roomObject.fetch(new Request("https://room.internal/internal/lobby-eligibility", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.eligible, false);
});

test("internal lobby-eligibility returns false after match starts", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");
  roomObject.roomState.setPlayerReady("host", true);
  roomObject.roomState.setPlayerReady("guest", true);
  const startResult = roomObject.roomState.startMatch("host", new Date("2026-03-08T00:00:00.000Z"));
  assert.equal(startResult.ok, true);

  const response = await roomObject.fetch(new Request("https://room.internal/internal/lobby-eligibility", { method: "GET" }));
  assert.equal(response.status, 200);

  const payload = await response.json();
  assert.equal(payload.eligible, false);
});

test("internal lobby-eligibility returns ROOM_STATE_LOST for uninitialized rooms", async () => {
  const state = new TestDurableObjectState();
  const roomObject = new RoomDurableObject(state, createEnv());
  await roomObject.readyPromise;

  const response = await roomObject.fetch(new Request("https://room.internal/internal/lobby-eligibility", { method: "GET" }));
  assert.equal(response.status, 404);

  const payload = await response.json();
  assert.equal(payload.error, "ROOM_STATE_LOST");
});

test("READY_SET with stale generation is rejected", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "READY_SET",
      client_msg_id: "msg-2",
      room_id: "room-1",
      player_id: "host",
      payload: {
        ready: true,
        generation: 2,
      },
    }),
  );

  const lastMessage = hostSocket.sent.at(-1);
  assert.ok(lastMessage);
  assert.equal(lastMessage.type, "ERROR");
  assert.equal(lastMessage.payload.code, "INVALID_STATE");
  assert.equal(lastMessage.payload.message, "部屋の状態が変わりました。一覧に戻ってください。");
  const host = roomObject.roomState.toSnapshot().players.find((player) => player.player_id === "host");
  assert.ok(host);
  assert.equal(host.ready, false);
});

test("internal recreate increments generation for last host on closed room", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");

  roomObject.roomState.close("READY_CHECK_TTL_EXPIRED", new Date(Date.now() - 5 * 60_000));
  await roomObject.persistRoomRecord();

  const response = await roomObject.fetch(
    new Request("https://room.internal/internal/recreate", {
      method: "POST",
      body: JSON.stringify({
        room_id: "room-1",
        host_player_id: "host",
      }),
    }),
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.generation, 2);
  assert.equal(roomObject.roomState.getGeneration(), 2);
  assert.equal(roomObject.roomState.getRoomState(), "LOBBY");
  assert.equal(roomObject.roomState.toSnapshot().players.length, 0);
});

test("internal recreate rejects when active generation exists", async () => {
  const roomObject = await createRoomObject();
  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");

  const response = await roomObject.fetch(
    new Request("https://room.internal/internal/recreate", {
      method: "POST",
      body: JSON.stringify({
        room_id: "room-1",
        host_player_id: "host",
      }),
    }),
  );
  assert.equal(response.status, 409);
  const payload = await response.json();
  assert.equal(payload.error, "ACTIVE_GENERATION_EXISTS");
});

for (const visibility of ["PUBLIC", "PRIVATE"]) {
  test(`${visibility} room rejects legacy spectators and admits at most four players`, async () => {
    const roomObject = await createRoomObject();
    roomObject.roomState.settings.visibility = visibility;
    roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");
    const joinCode = "ABCDEFGH";
    const spectatorSocket = new TestSocket();

    for (const [index, client_version, join_code] of [[1, "1.4.0", joinCode], [2, "1.5.0", "WRONG999"]]) {
      await roomObject.webSocketMessage(spectatorSocket, JSON.stringify({
        ...createJoinMessage("viewer", `spectator-${index}`),
        payload: { session_kind: "SPECTATOR", client_version, join_code },
      }));
    }

    assert.equal(roomObject.roomState.toSnapshot().players.length, 0);
    assert.equal(roomObject.getOrCreateSocketSession(spectatorSocket).playerId, null);
    assert.deepEqual(spectatorSocket.sent.map(({ type, payload }) => ({ type, payload })), [
      { type: "ROOM_JOIN_REJECTED", payload: { reason: "INVALID_JOIN_PAYLOAD" } },
      { type: "ROOM_JOIN_REJECTED", payload: { reason: "INVALID_JOIN_PAYLOAD" } },
    ]);

    for (const index of [1, 2, 3, 4]) {
      const playerId = `player-${index}`;
      const socket = new TestSocket();
      await roomObject.webSocketMessage(socket, JSON.stringify(createJoinMessage(playerId, "join", {
        join_code: joinCode,
      })));
      assert.equal(socket.sent[0]?.type, "ROOM_JOIN_ACCEPTED");
      assert.equal(socket.sent[0]?.payload.session_role, index === 1 ? "HOST" : "PLAYER");

      if (index === 1) {
        socket.sent = [];
        await roomObject.webSocketMessage(socket, JSON.stringify({
          ...createJoinMessage(playerId, "spectate"),
          payload: { ...createJoinMessage(playerId, "spectate").payload, session_kind: "SPECTATOR" },
        }));
        assert.equal(socket.sent[0]?.type, "ROOM_JOIN_REJECTED");
        assert.equal(socket.sent[0]?.payload.reason, "INVALID_JOIN_PAYLOAD");
        assert.equal(roomObject.getOrCreateSocketSession(socket).role, "HOST");
      }
    }

    const overflowSocket = new TestSocket();
    await roomObject.webSocketMessage(overflowSocket, JSON.stringify(createJoinMessage("player-5", "join", {
      join_code: joinCode,
    })));
    assert.equal(overflowSocket.sent[0]?.type, "ROOM_JOIN_REJECTED");
    assert.equal(overflowSocket.sent[0]?.payload.reason, "ROOM_FULL");
    assert.equal(roomObject.roomState.toSnapshot().players.length, 4);
    assert.equal(spectatorSocket.sent.length, 2);
  });
}

test("restored DO drops legacy spectator privileges and preserves player attachments", async (t) => {
  const roomObject = await createRoomObject();
  roomObject.roomState.settings.visibility = "PRIVATE";
  roomObject.roomState.settings.join_code = "ABCDEFGH";
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1", { join_code: "ABCDEFGH" });
  roomObject.state.acceptWebSocket(hostSocket);
  hostSocket.sent = [];

  const spectatorSocket = new TestSocket();
  const restoredRoomObject = await restoreLegacySpectator(roomObject, spectatorSocket);
  const put = t.mock.method(restoredRoomObject.state.storage, "put");
  for (const type of ["STATE_GET", "PING"]) {
    await restoredRoomObject.webSocketMessage(spectatorSocket, JSON.stringify({
      type,
      client_msg_id: "read-only",
      room_id: "room-1",
      player_id: "viewer",
      payload: {},
    }));
  }
  assert.deepEqual(spectatorSocket.sent.map(({ type, payload }) => [type, payload.code]), [
    ["ERROR", "INVALID_STATE"], ["ERROR", "INVALID_STATE"],
  ]);
  assert.equal(restoredRoomObject.getOrCreateSocketSession(spectatorSocket).playerId, null);
  assert.equal(restoredRoomObject.isCurrentSocketForPlayer("host", hostSocket), true);
  assert.equal(put.mock.callCount(), 0);
  assert.equal(restoredRoomObject.seenClientMessageIds.has("viewer"), false);
  spectatorSocket.sent = [];

  await restoredRoomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "READY_SET",
      client_msg_id: "msg-3",
      room_id: "room-1",
      player_id: "host",
      payload: {
        ready: true,
        generation: 1,
      },
    }),
  );

  const hostUpdated = hostSocket.sent.find((message) => message.type === "ROOM_UPDATED");
  const spectatorUpdated = spectatorSocket.sent.find((message) => message.type === "ROOM_UPDATED");

  assert.ok(hostUpdated);
  assert.equal(spectatorUpdated, undefined);
  assert.equal(hostUpdated.payload.room_state_snapshot.settings.join_code, "ABCDEFGH");
});

test("QUICK_CHAT_POST stores history, broadcasts posted message, and snapshots include recent messages", async () => {
  const roomObject = await createRoomObject();
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");
  hostSocket.sent = [];
  guestSocket.sent = [];

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "QUICK_CHAT_POST",
      client_msg_id: "msg-3",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "chat-1",
        phrase_ids: ["a-001", "symbol-037"],
      },
    }),
  );

  const posted = guestSocket.sent.find((message) => message.type === "QUICK_CHAT_POSTED");
  assert.ok(posted);
  assert.equal(posted.payload.message.player_id, "host");
  assert.deepEqual(posted.payload.message.phrase_ids, ["a-001", "symbol-037"]);
  assert.equal(posted.payload.message.message, "お願いします！");

  const updated = guestSocket.sent.find((message) => message.type === "ROOM_UPDATED");
  assert.ok(updated);
  assert.equal(updated.payload.room_state_snapshot.quick_chat_messages.length, 1);
  assert.equal(updated.payload.room_state_snapshot.quick_chat_messages[0].message, "お願いします！");
});

test("QUICK_CHAT_POST duplicate request returns snapshot without duplicate history", async () => {
  const roomObject = await createRoomObject();
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  const hostSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  hostSocket.sent = [];

  const payload = {
    type: "QUICK_CHAT_POST",
    room_id: "room-1",
    player_id: "host",
    payload: {
      request_id: "chat-1",
      phrase_ids: ["a-001"],
    },
  };

  await roomObject.webSocketMessage(hostSocket, JSON.stringify({ ...payload, client_msg_id: "msg-2" }));
  await roomObject.webSocketMessage(hostSocket, JSON.stringify({ ...payload, client_msg_id: "msg-3" }));

  assert.equal(roomObject.roomState.toSnapshot().quick_chat_messages.length, 1);
  const snapshots = hostSocket.sent.filter((message) => message.type === "STATE_SNAPSHOT");
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].payload.room_state_snapshot.quick_chat_messages.length, 1);
});

test("QUICK_CHAT_POST rejects invalid payload and PLAYING state", async () => {
  const roomObject = await createRoomObject();
  roomObject.roomState.readyCheckDeadline = new Date("2099-01-01T00:00:00.000Z");

  const hostSocket = new TestSocket();
  const guestSocket = new TestSocket();
  await joinPlayer(roomObject, hostSocket, "host", "msg-1");
  await joinPlayer(roomObject, guestSocket, "guest", "msg-2");
  hostSocket.sent = [];

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "QUICK_CHAT_POST",
      client_msg_id: "msg-3",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "chat-invalid",
        phrase_ids: ["unknown"],
      },
    }),
  );

  let error = hostSocket.sent.find((message) => message.type === "ERROR");
  assert.ok(error);
  assert.equal(error.payload.code, "INVALID_STATE");

  roomObject.roomState.roomState = "PLAYING";
  hostSocket.sent = [];

  await roomObject.webSocketMessage(
    hostSocket,
    JSON.stringify({
      type: "QUICK_CHAT_POST",
      client_msg_id: "msg-4",
      room_id: "room-1",
      player_id: "host",
      payload: {
        request_id: "chat-playing",
        phrase_ids: ["a-001"],
      },
    }),
  );

  error = hostSocket.sent.find((message) => message.type === "ERROR");
  assert.ok(error);
  assert.equal(error.payload.code, "INVALID_STATE");
});
