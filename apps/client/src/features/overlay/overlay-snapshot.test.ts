import assert from "node:assert/strict";
import test from "node:test";
import { CHART_DIFFICULTIES, type CurrentRoundConfirmedPlayer, type ResultReadyBplRound, type RoomStateSnapshot } from "@infinitas/shared";
import { getEventVisualScenario } from "../../dev/event-visual-scenarios";
import { getVisualScenario } from "../../dev/visual-scenarios";
import { appendLiveScore } from "../../services/live-score-timeline";
import { selectOverlaySnapshot, type OverlayPhase, type OverlayRoom } from "./overlay-snapshot";

const updatedAt = 1_800_000_000_000;
const normalFixture = getVisualScenario("arena-playing")!.room;
const eventFixture = getEventVisualScenario("event-lobby-host-tournament")!.state;
const match = normalFixture.snapshot;
const event = eventFixture.snapshot!;
const self = match.players[0]!;
const rival = match.players[1]!;
const round = match.current_round!;

function normal(snapshot: RoomStateSnapshot): Extract<OverlayRoom, { kind: "normal" }> {
  return {
    kind: "normal",
    state: {
      snapshot, connectionStatus: "CONNECTED", connectionPlayerId: self.player_id,
      resultReady: null, roundConfirmations: {}, endedRoundIndices: [], liveScoreTimelines: new Map(),
    },
  };
}

function select(room: OverlayRoom, liveNow = 100) {
  return selectOverlaySnapshot(room, updatedAt, liveNow);
}

test("normalizes modes, rules and all phases and clears a disconnected room", () => {
  assert.deepEqual([select(null).active, select(null).phase], [false, "IDLE"]);
  for (const mode of ["ARENA", "BPL", "BPL4"] as const) {
    for (const metric of ["SCORE", "MISSCOUNT"] as const) {
      const settings = { ...match.settings, mode, win_metric: metric };
      const { roomMode, rule } = select(normal({ ...match, settings }));
      assert.equal(roomMode, mode);
      assert.equal(rule, metric === "SCORE" ? "EX_SCORE" : "MISS_COUNT");
    }
  }
  const phases = {
    LOBBY: "LOBBY", PICKING: "SELECTING", PLAYING: "PLAYING", RESULT: "RESULT", CLOSED: "FINAL",
  } as const satisfies Record<RoomStateSnapshot["room_state"], OverlayPhase>;
  for (const phase of Object.keys(phases) as Array<keyof typeof phases>) {
    const room = normal({ ...match, room_state: phase, result_ready: false });
    assert.equal(select(room).phase, phases[phase]);
  }
  assert.equal(select(normal({ ...match, room_state: "RESULT", result_ready: true })).phase, "FINAL");
  const disconnected = normal(match);
  disconnected.state.connectionStatus = "DISCONNECTED";
  assert.deepEqual(select(disconnected), select(null));
  disconnected.state.connectionStatus = "CLOSED";
  assert.deepEqual(select(disconnected), select(null));
  disconnected.state.snapshot = { ...match, room_state: "CLOSED" };
  assert.equal(select(disconnected).phase, "FINAL");

  assert.equal(select({ kind: "event", state: eventFixture }).roomMode, "HOST_EVENT");
  assert.equal(select({ kind: "event", state: { ...eventFixture, snapshot: { ...event, phase: "RESULT" } } }).phase, "FINAL");
});

test("allows only the stream contract fields and never serializes invitation or internal fields", () => {
  const privateFields = { roomId: "SECRET_ROOM", joinCode: "SECRET_CODE", password: "SECRET_PASSWORD", inviteUrl: "https://secret.invalid/room", technicalDetail: "SECRET_DETAIL" };
  const room = normal({
    ...match, ...privateFields, room_id: privateFields.roomId,
    players: match.players.map(player => ({ ...player, ...privateFields })),
    settings: { ...match.settings, join_code: privateFields.joinCode, room_comment: privateFields.inviteUrl },
  });
  const eventState = {
    ...eventFixture, ...privateFields, errorMessage: privateFields.technicalDetail,
    snapshot: { ...event, ...privateFields, settings: { ...event.settings, join_code: privateFields.joinCode } },
  };
  for (const snapshot of [select(room), select({ kind: "event", state: eventState })]) {
    const encoded = JSON.stringify(snapshot);
    for (const secret of [...Object.keys(privateFields), ...Object.values(privateFields), "join_code", "room_id"]) {
      assert.ok(!encoded.includes(secret), secret);
    }
    assert.deepEqual(Object.keys(snapshot).sort(), ["active", "live", "phase", "players", "roomMode", "round", "rule", "track", "updatedAt", "version"]);
    assert.ok(snapshot.players.length > 0);
  }
});

test("shortens SP and DP chart difficulties", () => {
  for (const play_style of ["SP", "DP"] as const) {
    for (const [index, difficulty] of CHART_DIFFICULTIES.entries()) {
      const frozen_rounds = match.frozen_rounds.map(item => ({
        ...item, display: { title: "Music", level: 12 },
        expected_key: { ...item.expected_key, play_style, difficulty },
      }));
      const track = select(normal({ ...match, frozen_rounds })).track;
      assert.equal(track?.difficulty, `${play_style}${"BNHAL"[index]}`);
      assert.equal(track?.level, 12);
    }
  }
});

function confirmation(id: string, value: number): CurrentRoundConfirmedPlayer {
  return {
    player_id: id, metric_value: value, status: "PLAYED", reason: null,
    submitted_at: "2026-12-01T00:00:00.000Z", submitted_by: "SELF", source_meta: null,
  };
}

test("ARENA shares confirmed cumulative points and a separate LIVE track rank, score and ratio", () => {
  const room = normal({ ...match, room_state: "PLAYING", current_round: { ...round, round_index: 1, confirmed: [] } });
  room.state.endedRoundIndices = [0];
  room.state.roundConfirmations = {
    0: [
      { ...confirmation(self.player_id, 1000), round_index: 0 },
      { ...confirmation(rival.player_id, 500), round_index: 0 },
    ],
  };
  const live = (ex_score: number) => appendLiveScore(undefined, { ex_score, elapsed_ms: 2000, bp: 0, notes: 1000 }, 100);
  const mine = live(400);
  const theirs = live(800);
  assert.ok(mine && theirs);
  room.state.liveScoreTimelines = new Map([[self.player_id, mine], [rival.player_id, theirs]]);
  const snapshot = select(room);
  const first = snapshot.players.find(player => player.isSelf)!;
  const second = snapshot.players.find(player => player.id === rival.player_id)!;
  assert.deepEqual([first.totalRank, first.totalPoints, first.trackRank, first.trackMetricValue, first.trackProgressRatio], [1, 2, 2, 400, 0.2]);
  assert.deepEqual([second.totalRank, second.totalPoints, second.trackRank, second.trackMetricValue, second.trackProgressRatio], [2, 1, 1, 800, 0.4]);
  assert.equal(second.trackMetricDiff, 400);
  assert.ok(select(room, 5_101).players.every(player => player.trackMetricValue === null && player.trackProgressRatio === 0));
  room.state.snapshot = { ...room.state.snapshot!, room_state: "PICKING" };
  assert.ok(select(room).players.every(player => player.trackRank === null && player.trackProgressRatio === 0));
});

test("BPL and BPL4 use stage points for completed ties and keep final track values hidden", () => {
  const fixture = getVisualScenario("bpl-final")!.room;
  const result = fixture.resultReady!;
  const players = result.per_player.players.map(({ player_id, display_name }) =>
    ({ player_id, display_name, round_wins: 0, rounds: [] }));
  const tied = result.per_round.rounds[0]!;
  const rounds = [{
    ...tied,
    winner_player_ids: [],
    results: tied.results.map(entry => ({ ...entry, metric_value: 1000, round_win: false })),
  }] satisfies ResultReadyBplRound[];
  for (const mode of ["BPL", "BPL4"] as const) {
    const room = normal({ ...fixture.snapshot, settings: { ...fixture.snapshot.settings, mode } });
    room.state.resultReady = { ...result, per_round: { rounds }, per_player: { players } };
    const snapshot = select(room);
    assert.equal(snapshot.phase, "FINAL");
    assert.deepEqual(snapshot.players.map(({ totalPoints, totalRank }) => [totalPoints, totalRank]), [[1, 1], [1, 1]]);
    assert.ok(snapshot.players.every(({ trackRank, trackProgressRatio }) => trackRank === null && trackProgressRatio === 0));
  }
});

test("HOST_EVENT withholds round numbers until the full result history arrives", () => {
  const { state } = getEventVisualScenario("event-casual-final-mobile")!;
  const final = state.snapshot!;
  assert.ok(final.latest_result);
  const syncing = {
    ...state, resultRounds: [], resultsNextCursor: null, resultsSyncComplete: false,
  } satisfies typeof state;
  const roundResult = {
    ...syncing, snapshot: { ...final, phase: "PLAYING", round_phase: "RESULT" },
  } satisfies typeof state;
  const firstPage = { ...syncing, resultRounds: state.resultRounds.slice(0, 1), resultsNextCursor: "3:1" };

  for (const pending of [roundResult, syncing, firstPage]) {
    assert.deepEqual(select({ kind: "event", state: pending }).round, { current: null, total: null });
  }

  assert.deepEqual(select({ kind: "event", state }).round, { current: 2, total: 2, label: "TRACK 2 / 2" });
  assert.deepEqual(
    select({ kind: "event", state: { ...state, snapshot: roundResult.snapshot } }).round,
    { current: 2, total: null, label: "TRACK 2" },
  );
});

test("HOST_EVENT protects scores before self starts and keeps MISS COUNT independent from overall points", () => {
  const state = getEventVisualScenario("event-live-casual-bp")!.state;
  const snapshot = state.snapshot!;
  const player = snapshot.participants.find(entry => entry.round_status === "PENDING")!;
  const waiting = { ...state, playerId: player.player_id, liveScores: new Map() };
  const waitingOverlay = select({ kind: "event", state: waiting });
  assert.equal(waitingOverlay.live.spoilerProtected, true);
  assert.ok(waitingOverlay.players.every(entry => entry.trackMetricValue === null));

  const liveState = {
    ...state,
    playerId: null,
    snapshot: {
      ...snapshot,
      overall_results: snapshot.participants.map((entry, index) => ({
        player_id: entry.player_id, display_name: entry.display_name, rank: 1, total_points: index + 100,
      })),
    },
  };
  const visible = select({ kind: "event", state: liveState }, [...state.liveScores.values()][0]!.timeline.samples.at(-1)!.updatedAtMs);
  const track = visible.players.filter(entry => entry.trackMetricValue !== null).sort((a, b) => a.trackRank! - b.trackRank!);
  assert.equal(visible.rule, "MISS_COUNT");
  assert.ok(track.length >= 2);
  assert.equal(track[0]!.trackRank, 1);
  assert.ok(track[0]!.trackMetricValue! <= track[1]!.trackMetricValue!);
  assert.ok(track[0]!.trackProgressRatio >= track[1]!.trackProgressRatio);
  assert.ok(visible.players.every(entry => entry.totalPoints >= 100));
});
