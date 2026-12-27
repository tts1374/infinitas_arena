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
