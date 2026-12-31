import assert from "node:assert/strict";
import test from "node:test";
import { MatchmakingDurableObject } from "./matchmaking-object.ts";

class TestStorage {
  #records = new Map();

  async get(key) {
    return this.#records.get(key);
  }

  async put(key, value) {
    this.#records.set(key, value);
  }
}

class TestDurableObjectState {
  storage = new TestStorage();

  async blockConcurrencyWhile(callback) {
    return callback();
  }
}

function createEnv({ createRoomResponse = new Response(JSON.stringify({ room_id: "room-1" }), { status: 201 }) } = {}) {
  let createRoomCalls = 0;
  const env = {
    ROOM_DO: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch: async () => new Response("{}", { status: 200 }),
        };
      },
    },
    LOBBY_DIRECTORY_DO: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch: async () => new Response("{}", { status: 200 }),
        };
      },
    },
    FEEDBACK_KV: {
      get: async () => null,
      put: async () => {},
    },
    APP_DOWNLOAD_URL: "",
    REPO_OWNER_GITHUB: "tts1374",
    REPO_NAME_GITHUB: "infinitas_arena",
    APP_ENV: "test",
    MIN_SUPPORTED_CLIENT_VERSION: "1.2.0",
    ISSUE_TOKEN: "",
    DISCORD_WEBHOOK_URL: "",
  };

  env.ROOM_DO.get = () => ({
    fetch: async () => {
      createRoomCalls += 1;
      return createRoomResponse;
    },
  });

  return { env, getCreateRoomCalls: () => createRoomCalls };
}

async function createMatchmakingObject(initialTickets = null) {
  const state = new TestDurableObjectState();
  if (initialTickets !== null) {
    await state.storage.put("matchmaking-tickets", initialTickets);
  }
  const { env, getCreateRoomCalls } = createEnv();
  const matchmakingObject = new MatchmakingDurableObject(state, env);
  await matchmakingObject.readyPromise;
  return { matchmakingObject, state, getCreateRoomCalls };
}

async function enqueue(matchmakingObject, payload) {
  return matchmakingObject.fetch(
    new Request("https://example.com/internal/queue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

async function getTicket(matchmakingObject, ticketId) {
  return matchmakingObject.fetch(new Request(`https://example.com/internal/queue/${ticketId}`));
}

async function getWaitingCount(matchmakingObject, query) {
  const searchParams = new URLSearchParams(query);
  return matchmakingObject.fetch(new Request(`https://example.com/internal/waiting-count?${searchParams}`));
}

async function cancelTicket(matchmakingObject, ticketId) {
  return matchmakingObject.fetch(
    new Request(`https://example.com/internal/queue/${ticketId}`, { method: "DELETE" }),
  );
}

const duelQueue = { mode: "BPL", play_style: "SP", win_metric: "SCORE" };

function storedTicket(ticketId, status, updatedAt) {
  return {
    ...duelQueue,
    ticket_id: ticketId,
    status,
    rating: 2400,
    player_id: ticketId,
    display_name: ticketId,
    queued_at: "2026-04-06T00:00:00.000Z",
    updated_at: updatedAt,
    room_id: status === "MATCHED" ? "room-1" : null,
    matched_player_count: status === "MATCHED" ? 2 : null,
  };
}

test("enqueue reuses the active searching ticket for the same player", async () => {
  const { matchmakingObject, state } = await createMatchmakingObject();

  const firstResponse = await enqueue(matchmakingObject, {
    mode: "ARENA",
    play_style: "SP",
    win_metric: "SCORE",
    rating: 2400,
    player_id: "player-1",
    display_name: "P1",
  });
  assert.equal(firstResponse.status, 201);
  const firstTicket = await firstResponse.json();

  const secondResponse = await enqueue(matchmakingObject, {
    mode: "BPL4",
    play_style: "DP",
    win_metric: "MISSCOUNT",
    rating: 1800,
    player_id: "player-1",
    display_name: "P1-NEW",
  });
  assert.equal(secondResponse.status, 200);
  const secondTicket = await secondResponse.json();

  assert.equal(secondTicket.ticket_id, firstTicket.ticket_id);
  assert.equal(secondTicket.mode, "BPL4");
  assert.equal(secondTicket.play_style, "DP");
  assert.equal(secondTicket.win_metric, "MISSCOUNT");

  const stored = await state.storage.get("matchmaking-tickets");
  assert.equal(Object.keys(stored).length, 1);
  assert.equal(stored[firstTicket.ticket_id].player_id, "player-1");
  assert.equal(stored[firstTicket.ticket_id].display_name, "P1-NEW");
});

test("matcher does not pair duplicate tickets from the same player", async () => {
  const nowIso = new Date().toISOString();
  const initialTickets = {
    ticket_a: {
      ticket_id: "ticket_a",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2400,
      player_id: "player-1",
      display_name: "P1",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
    ticket_b: {
      ticket_id: "ticket_b",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2410,
      player_id: "player-1",
      display_name: "P1-DUP",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
  };
  const { matchmakingObject, getCreateRoomCalls } = await createMatchmakingObject(initialTickets);

  const response = await getTicket(matchmakingObject, "ticket_a");
  assert.equal(response.status, 200);
  assert.equal(getCreateRoomCalls(), 0);

  const payload = await response.json();
  assert.equal(payload.status, "SEARCHING");
  assert.equal(payload.candidate_count, 0);
});

test("stale searching tickets are evicted before matching", async () => {
  const initialTickets = {
    stale_ticket: {
      ticket_id: "stale_ticket",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2200,
      player_id: "stale-player",
      display_name: "STALE",
      queued_at: "2026-04-06T00:00:00.000Z",
      updated_at: "2026-04-06T00:00:00.000Z",
      room_id: null,
      matched_player_count: null,
    },
  };

  const { matchmakingObject, state, getCreateRoomCalls } = await createMatchmakingObject(initialTickets);
  const enqueueResponse = await enqueue(matchmakingObject, {
    mode: "ARENA",
    play_style: "SP",
    win_metric: "SCORE",
    rating: 2210,
    player_id: "active-player",
    display_name: "ACTIVE",
  });
  assert.equal(enqueueResponse.status, 201);

  const payload = await enqueueResponse.json();
  assert.equal(payload.status, "SEARCHING");
  assert.equal(payload.candidate_count, 0);
  assert.equal(getCreateRoomCalls(), 0);

  const stored = await state.storage.get("matchmaking-tickets");
  const tickets = Object.values(stored);
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0]?.player_id, "active-player");
});

test("waiting-count returns searching ticket count for exact condition", async () => {
  const nowIso = new Date().toISOString();
  const initialTickets = {
    ticket_1: {
      ticket_id: "ticket_1",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2000,
      player_id: "player-1",
      display_name: "P1",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
    ticket_2: {
      ticket_id: "ticket_2",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2100,
      player_id: "player-2",
      display_name: "P2",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
    ticket_3: {
      ticket_id: "ticket_3",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "DP",
      win_metric: "SCORE",
      rating: 2200,
      player_id: "player-3",
      display_name: "P3",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
    ticket_4: {
      ticket_id: "ticket_4",
      status: "CANCELLED",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2300,
      player_id: "player-4",
      display_name: "P4",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
  };
  const { matchmakingObject } = await createMatchmakingObject(initialTickets);

  const response = await getWaitingCount(matchmakingObject, {
    mode: "ARENA",
    play_style: "SP",
    win_metric: "SCORE",
  });

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.waiting_count, 2);
});

test("waiting-count evicts stale searching tickets before counting", async () => {
  const nowIso = new Date().toISOString();
  const initialTickets = {
    active_ticket: {
      ticket_id: "active_ticket",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2100,
      player_id: "active-player",
      display_name: "ACTIVE",
      queued_at: nowIso,
      updated_at: nowIso,
      room_id: null,
      matched_player_count: null,
    },
    stale_ticket: {
      ticket_id: "stale_ticket",
      status: "SEARCHING",
      mode: "ARENA",
      play_style: "SP",
      win_metric: "SCORE",
      rating: 2200,
      player_id: "stale-player",
      display_name: "STALE",
      queued_at: "2026-04-06T00:00:00.000Z",
      updated_at: "2026-04-06T00:00:00.000Z",
      room_id: null,
      matched_player_count: null,
    },
  };
  const { matchmakingObject, state } = await createMatchmakingObject(initialTickets);

  const response = await getWaitingCount(matchmakingObject, {
    mode: "ARENA",
    play_style: "SP",
    win_metric: "SCORE",
  });

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.waiting_count, 1);

  const stored = await state.storage.get("matchmaking-tickets");
  assert.equal(stored.stale_ticket, undefined);
});

for (const status of ["MATCHED", "CANCELLED"]) {
  test(`${status} tickets expire only after 15 minutes from the terminal update`, async (t) => {
    const queuedAt = Date.parse("2026-04-06T00:00:00.000Z");
    t.mock.timers.enable({ apis: ["Date"], now: queuedAt });
    const { matchmakingObject, state } = await createMatchmakingObject();
    const firstResponse = await enqueue(matchmakingObject, {
      ...duelQueue,
      rating: 2400,
      player_id: "first-player",
      display_name: "First",
    });
    assert.equal(firstResponse.status, 201);
    const { ticket_id: ticketId } = await firstResponse.json();

    const finishedAt = queuedAt + 60_000;
    t.mock.timers.setTime(finishedAt);
    let roomId = null;
    if (status === "MATCHED") {
      const response = await enqueue(matchmakingObject, {
        ...duelQueue,
        rating: 2400,
        player_id: "second-player",
        display_name: "Second",
      });
      assert.equal(response.status, 201);
      const ticket = await response.json();
      assert.equal(ticket.status, "MATCHED");
      assert.ok(ticket.room_id);
      roomId = ticket.room_id;
    } else {
      const response = await cancelTicket(matchmakingObject, ticketId);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).status, "CANCELLED");
    }

    const put = t.mock.method(state.storage, "put");
    for (const elapsed of [899_999, 900_000]) {
      t.mock.timers.setTime(finishedAt + elapsed);
      const response = status === "MATCHED"
        ? await getTicket(matchmakingObject, ticketId)
        : await cancelTicket(matchmakingObject, ticketId);
      assert.equal(response.status, 200);
      const ticket = await response.json();
      assert.equal(ticket.status, status);
      assert.equal(ticket.updated_at, new Date(finishedAt).toISOString());
      assert.equal(ticket.room_id, roomId);
    }
    assert.equal(put.mock.callCount(), 0);

    t.mock.timers.setTime(finishedAt + 900_001);
    const expiredResponse = status === "MATCHED"
      ? await getTicket(matchmakingObject, ticketId)
      : await cancelTicket(matchmakingObject, ticketId);
    assert.equal(expiredResponse.status, 404);
    assert.deepEqual(await state.storage.get("matchmaking-tickets"), {});
    assert.equal((await getTicket(matchmakingObject, ticketId)).status, 404);
    assert.equal(put.mock.callCount(), 1);
  });
}

test("waiting-count persists cleanup of restored terminal tickets once", async (t) => {
  const now = Date.parse("2026-04-06T00:30:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const expired = new Date(now - 900_001).toISOString();
  const active = storedTicket("active", "SEARCHING", new Date(now - 120_000).toISOString());
  const recent = storedTicket("recent", "MATCHED", new Date(now - 900_000).toISOString());
  const { matchmakingObject, state } = await createMatchmakingObject({
    "old-matched": storedTicket("old-matched", "MATCHED", expired),
    "old-cancelled": storedTicket("old-cancelled", "CANCELLED", expired),
    "missing-time": storedTicket("missing-time", "CANCELLED", undefined),
    "invalid-time": storedTicket("invalid-time", "MATCHED", "invalid"),
    active,
    recent,
  });
  const put = t.mock.method(state.storage, "put");

  const response = await getWaitingCount(matchmakingObject, duelQueue);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { waiting_count: 1 });
  assert.deepEqual(await state.storage.get("matchmaking-tickets"), { active, recent });
  assert.equal(put.mock.callCount(), 1);

  const restored = new MatchmakingDurableObject(state, createEnv().env);
  assert.equal((await getTicket(restored, "old-matched")).status, 404);
  assert.equal((await getTicket(restored, "old-cancelled")).status, 404);
  assert.equal((await getTicket(restored, "recent")).status, 200);
  assert.equal(put.mock.callCount(), 1);
});

test("searching tickets keep the 120-second boundary and refresh when polled", async (t) => {
  const updatedAt = Date.parse("2026-04-06T00:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now: updatedAt + 120_000 });
  const searching = storedTicket("searching", "SEARCHING", new Date(updatedAt).toISOString());
  const { matchmakingObject, state } = await createMatchmakingObject({ searching });
  const put = t.mock.method(state.storage, "put");

  const response = await getTicket(matchmakingObject, "searching");
  assert.equal(response.status, 200);
  const ticket = await response.json();
  assert.equal(ticket.status, "SEARCHING");
  assert.equal(ticket.updated_at, new Date(updatedAt + 120_000).toISOString());
  assert.equal(put.mock.callCount(), 1);

  t.mock.timers.setTime(updatedAt + 120_001);
  assert.deepEqual(await (await getWaitingCount(matchmakingObject, duelQueue)).json(), { waiting_count: 1 });
  assert.equal(put.mock.callCount(), 1);

  t.mock.timers.setTime(updatedAt + 240_001);
  assert.equal((await getTicket(matchmakingObject, "searching")).status, 404);
  assert.deepEqual(await state.storage.get("matchmaking-tickets"), {});
  assert.equal(put.mock.callCount(), 2);
});
