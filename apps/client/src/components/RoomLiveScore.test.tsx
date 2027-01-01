import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getVisualScenario } from "../dev/visual-scenarios";
import { buildLiveScoreStage } from "../features/room/live-score-stage";
import { appendLiveScore, type LiveScoreObservation } from "../services/live-score-timeline";
import { activateParticipationMode, clearParticipationMode } from "../services/participation-mode";
import { roomStore } from "../stores/room-store";
import { RoomLiveScore, RoomLiveScoreGraph } from "./RoomLiveScore";

const players = getVisualScenario("arena-playing")!.room.snapshot.players.map((player) => ({ ...player, connected: true }));
const [me, rival, lost, stale] = players;
const sample = (ex_score: number, bp: number, extra: Partial<LiveScoreObservation> = {}): LiveScoreObservation =>
  ({ elapsed_ms: 1000, ex_score, bp, ...extra });

const djLevelRulers = [
  [0, "MAX"], [1 / 9 * 100, "AAA"], [2 / 9 * 100, "AA"], [3 / 9 * 100, "A"], [100, ""],
];

function renderedRulers(html: string) {
  return Array.from(html.matchAll(/class="room-live-ruler" style="top:([\d.]+)%"><span>([^<]*)<\/span>/g),
    ([, top, label]) => [Number(top), label]);
}

test("RoomLiveScore displays the chart's DJ level rulers before play begins", (t) => {
  const original = roomStore.getState();
  t.after(() => roomStore.setState(original));
  const snapshot = getVisualScenario("arena-playing")!.room.snapshot;
  roomStore.setState({ ...original, connectionStatus: "CONNECTED",
    snapshot: { ...snapshot, current_round: { ...snapshot.current_round!, confirmed: [] } },
    roundConfirmations: {}, liveScoreTimelines: new Map(),
  });

  const html = renderToStaticMarkup(<RoomLiveScore players={players} selfId={me!.player_id} isBpl={false}
    chartNotes={1801} onSkip={() => {}} />);
  assert.deepEqual(renderedRulers(html), djLevelRulers);
  assert.equal((html.match(/>開始待ち</g) ?? []).length, players.length);
});

test("RoomLiveScore keeps chart-based DJ levels alongside pending and confirmed scores without live notes", (t) => {
  const original = roomStore.getState();
  t.after(() => roomStore.setState(original));
  const snapshot = getVisualScenario("arena-playing")!.room.snapshot;
  const round = snapshot.current_round!;
  const mine = appendLiveScore(undefined, sample(2450, 15, { active: false, valid: true }), 100);
  roomStore.setState({ ...original, connectionStatus: "CONNECTED",
    snapshot: { ...snapshot, current_round: { ...round,
      confirmed: round.confirmed.filter(({ player_id }) => player_id === rival!.player_id),
    } },
    roundConfirmations: {}, liveScoreTimelines: new Map([[me!.player_id, mine]]),
  });

  const renderScore = (chartNotes: number | null) => renderToStaticMarkup(
    <RoomLiveScore players={players} selfId={me!.player_id} isBpl={false} chartNotes={chartNotes} onSkip={() => {}} />,
  );
  const html = renderScore(1801);
  assert.deepEqual(renderedRulers(html), djLevelRulers);
  assert.match(html, /2,450/);
  assert.match(html, /3,102/);
  assert.match(html, />確定待ち</);
  assert.match(html, />✓ 確定</);
  assert.deepEqual(renderedRulers(renderScore(null)).map(([, label]) => label), ["EX SCORE", "2,379", "1,189", ""]);
});

test("EX SCORE without known notes keeps the numeric thirds of the dynamic ceiling", () => {
  const lanes = new Map([[me!.player_id, appendLiveScore(undefined, sample(3000, 20), 100)]]);
  const stage = buildLiveScoreStage(players, [], lanes, me!.player_id, "SCORE", null, 100);
  const html = renderToStaticMarkup(<RoomLiveScoreGraph stage={stage} isBpl={false} onSkip={() => {}} />);
  assert.deepEqual(renderedRulers(html), [
    [0, "EX SCORE"], [1 / 3 * 100, "2,300"], [2 / 3 * 100, "1,150"], [100, ""],
  ]);
});

test("BP keeps the ascending numeric thirds even with known notes", () => {
  const lanes = new Map([[me!.player_id, appendLiveScore(undefined, sample(1000, 35), 100)]]);
  const stage = buildLiveScoreStage(players.slice(0, 2), [], lanes, me!.player_id, "MISSCOUNT", 1801, 100);
  const html = renderToStaticMarkup(<RoomLiveScoreGraph stage={stage} isBpl onSkip={() => {}} />);
  assert.deepEqual(renderedRulers(html), [
    [0, "0 BP"], [1 / 3 * 100, "15 BP"], [2 / 3 * 100, "30 BP"], [100, "45 BP"],
  ]);
});

test("ARENA distinguishes a finished score from stopped and expired readings while keeping the confirmation", () => {
  const lanes = new Map([
    [me!.player_id, appendLiveScore(undefined, sample(2450, 15, { active: false, valid: true, notes: 2000 }), 100)],
    [rival!.player_id, appendLiveScore(undefined, sample(2500, 16), 110)],
    [lost!.player_id, appendLiveScore(undefined, sample(900, 22, { active: false, valid: false }), 5000)],
    [stale!.player_id, appendLiveScore(undefined, sample(80, 32), 200)],
  ]);
  const stage = buildLiveScoreStage(players, [{ player_id: rival!.player_id, status: "PLAYED", metric_value: 3102 }],
    lanes, me!.player_id, "SCORE", null, 5300);
  assert.equal(stage.ceiling, 4000);
  assert.deepEqual(stage.columns.map(({ state, score }) => [state, score]), [
    ["finished-pending", 2450], ["confirmed", 3102], ["waiting-for-result", null], ["waiting-for-result", null],
  ]);
  const html = renderToStaticMarkup(<RoomLiveScoreGraph stage={stage} isBpl={false} onSkip={() => {}} />);
  assert.match(html, /2,450/);
  assert.match(html, /3,102/);
  assert.match(html, /✓ 確定/);
  assert.equal((html.match(/>確定待ち</g) ?? []).length, 3);
  assert.equal((html.match(/>----</g) ?? []).length, 2);
  assert.equal((html.match(/>SKIP</g) ?? []).length, 1);
  assert.doesNotMatch(html, /GRAPH INFORMATION|最終確定スコア/);
});

test("2-player BPL ranks the lower BP first and shows a negative advantageous delta", () => {
  const lanes = new Map([
    [me!.player_id, appendLiveScore(undefined, sample(600, 12), 100)],
    [rival!.player_id, appendLiveScore(undefined, sample(700, 16), 100)],
  ]);
  const stage = buildLiveScoreStage(players.slice(0, 2), [], lanes, me!.player_id, "MISSCOUNT", null, 150);
  assert.equal(stage.ceiling, 30);
  assert.deepEqual(stage.columns.map(({ rank }) => rank), [1, 2]);
  assert.ok(stage.columns[0]!.height > stage.columns[1]!.height);
  const html = renderToStaticMarkup(<RoomLiveScoreGraph stage={stage} isBpl onSkip={() => {}} />);
  assert.match(html, /data-color="blue"/);
  assert.match(html, /data-color="red"/);
  assert.match(html, />VS</);
  assert.match(html, />0 BP</);
  assert.match(html, /data-direction="1">-4 BP</);
});

test("three ARENA lanes show an empty starting state before any score arrives", () => {
  const stage = buildLiveScoreStage(players.slice(0, 3), [], new Map(), me!.player_id, "SCORE", null, 100);
  assert.equal(stage.ceiling, 1);
  assert.deepEqual(stage.columns.map(({ state }) => state), Array(3).fill("waiting-for-start"));
  const html = renderToStaticMarkup(<RoomLiveScoreGraph stage={stage} isBpl={false} onSkip={() => {}} />);
  assert.equal((html.match(/>開始待ち</g) ?? []).length, 3);
  assert.doesNotMatch(html, /1ST|2ND|3RD/);
});

test("ARENA hides an early opponent's live, finished and confirmed score before the first self note", () => {
  const lanes = new Map([
    [rival!.player_id, appendLiveScore(undefined, sample(900, 10, { notes: 1000 }), 100)],
    [lost!.player_id, appendLiveScore(undefined, sample(1400, 6, { active: false, valid: true }), 100)],
  ]);
  const stage = buildLiveScoreStage(players, [{ player_id: stale!.player_id, status: "PLAYED", metric_value: 1700 }],
    lanes, me!.player_id, "SCORE", null, 150);
  assert.equal(stage.ceiling, 1);
  assert.deepEqual(stage.columns.map(({ state, score, height, rank, comparison }) => [state, score, height, rank, comparison]), [
    ["waiting-for-start", null, 0, undefined, null],
    ["live", null, 0, undefined, null],
    ["finished-pending", null, 0, undefined, null],
    ["confirmed", null, 0, undefined, null],
  ]);
  const html = renderToStaticMarkup(<RoomLiveScoreGraph stage={stage} isBpl={false} onSkip={() => {}} />);
  assert.match(html, />プレー中</);
  assert.equal((html.match(/room-live-bar" aria-hidden="true" hidden/g) ?? []).length, 3);
});

test("ARENA aligns each rival independently, including finished and confirmed history", () => {
  function rivalTimeline(terminal: boolean) {
    return appendLiveScore(appendLiveScore(undefined, sample(2, 0, { elapsed_ms: 0 }), 100),
      sample(301, 90, { elapsed_ms: 3000, ...(terminal ? { active: false, valid: true } : {}) }), 3100);
  }
  const mine = appendLiveScore(undefined, sample(130, 4, { elapsed_ms: 1500 }), 8400);
  const lanes = new Map([
    [me!.player_id, mine], [rival!.player_id, rivalTimeline(false)],
    [lost!.player_id, rivalTimeline(true)],
  ]);
  const stage = buildLiveScoreStage(players, [{ player_id: rival!.player_id, status: "PLAYED", metric_value: 400 }],
    lanes, me!.player_id, "SCORE", 1500, 8400);
  assert.deepEqual(stage.columns.map(({ score, rank }) => [score, rank]), [[130, 3], [152, 1], [152, 1], [null, undefined]]);
  for (const column of stage.columns.slice(1, 3)) {
    assert.equal(column.comparison?.delta, -22);
    assert.equal(column.height, 152 / 3000);
  }
  lanes.set(me!.player_id, appendLiveScore(mine, sample(260, 4, { elapsed_ms: 3000, active: false, valid: true }), 8500));
  const finished = buildLiveScoreStage(players, [{ player_id: rival!.player_id, status: "PLAYED", metric_value: 400 }],
    lanes, me!.player_id, "SCORE", 1500, 8500);
  assert.deepEqual(finished.columns.map(({ score, comparison }) => [score, comparison]), [
    [260, null], [400, null], [301, null], [null, null],
  ]);
});

test("BPL uses the earlier elapsed time for a trailing opponent and falls back to confirmation without history", () => {
  const mine = appendLiveScore(appendLiveScore(undefined, sample(2, 0, { elapsed_ms: 0 }), 10),
    sample(300, 9, { elapsed_ms: 3000 }), 3100);
  const lanes = new Map([
    [me!.player_id, mine],
    [rival!.player_id, appendLiveScore(undefined, sample(100, 7, { elapsed_ms: 1500 }), 3100)],
  ]);
  const stage = buildLiveScoreStage(players.slice(0, 2), [], lanes, me!.player_id, "MISSCOUNT", null, 3100);
  assert.equal(stage.columns[1]?.score, 7);
  assert.equal(stage.columns[1]?.comparison?.elapsedMs, 1500);
  assert.equal(stage.columns[1]?.comparison?.delta, -2);
  lanes.delete(rival!.player_id);
  const confirmed = buildLiveScoreStage(players.slice(0, 2),
    [{ player_id: rival!.player_id, status: "PLAYED", metric_value: 11 }], lanes, me!.player_id, "MISSCOUNT", null, 3100);
  assert.equal(confirmed.columns[1]?.score, 11);
});

test("HOST_EVENT cannot render the usual room live score stage", (t) => {
  const original = roomStore.getState();
  t.after(() => {
    clearParticipationMode("HOST_EVENT");
    roomStore.setState(original);
  });
  roomStore.setState({ ...original, snapshot: getVisualScenario("arena-playing")!.room.snapshot });
  assert.equal(activateParticipationMode("HOST_EVENT"), true);
  const html = renderToStaticMarkup(<RoomLiveScore players={players} selfId={me!.player_id} isBpl={false}
    chartNotes={null} onSkip={() => {}} />);
  assert.equal(html, "");
});
