import assert from "node:assert/strict";
import test from "node:test";
import { parseDakenApiPlay, type DakenApiPlayUpdate } from "./daken-api";
import { appendLiveScore, compareLiveScores, nextLocalLiveScore } from "./live-score-timeline";

const frame = {
  revision: "settings", connection: 1, firstNoteAtMs: 1_000,
  envelope: {
    session_id: "session", play_id: "play", timestamp_ms: 1_100,
    data: {
      active: true, valid: true, observed_at_ms: 1_000, ex_score: 2, bp: 0,
      judge: { pg: 1, gr: 0, gd: 0, bd: 0, pr: 0, cb: 25 },
    },
  },
} satisfies DakenApiPlayUpdate;

test("first judged note uses observed time as the zero point and excludes combo breaks", () => {
  assert.deepEqual(parseDakenApiPlay(frame), { elapsed_ms: 0, ex_score: 2, bp: 0, notes_judged: 1 });
  assert.equal(parseDakenApiPlay({ ...frame, firstNoteAtMs: null }), null);
  for (const field of ["active", "valid"] as const) {
    assert.equal(parseDakenApiPlay({ ...frame, envelope: {
      ...frame.envelope, data: { ...frame.envelope.data, [field]: false },
    } }), null);
  }
});

test("local updates skip unchanged metrics and preserve a 500 ms minimum for active samples", () => {
  const first = parseDakenApiPlay(frame)!;
  const active = nextLocalLiveScore(undefined, first, 100);
  assert.deepEqual(active, { ...first, active: true });
  const timeline = appendLiveScore(undefined, active!, 100);
  const changed = { ...first, elapsed_ms: 500, ex_score: 3 };
  assert.equal(nextLocalLiveScore(timeline, changed, 599), null);
  assert.deepEqual(nextLocalLiveScore(timeline, changed, 600), { ...changed, active: true });
  assert.equal(nextLocalLiveScore(timeline, { ...first, elapsed_ms: 750 }, 850), null);
  assert.equal(nextLocalLiveScore(timeline, { ...first, notes_judged: 2, elapsed_ms: 750 }, 850)?.active, true);
  assert.equal(nextLocalLiveScore(timeline, { ...first, bp: 1, elapsed_ms: 750 }, 850)?.active, true);
  const stop = nextLocalLiveScore(timeline, null, 200);
  assert.deepEqual(stop, { ...first, active: false });
  assert.equal(nextLocalLiveScore(appendLiveScore(timeline, stop!, 200), null, 201), null);
});

test("comparison interpolates the leading player at the smaller elapsed time for SCORE and MISSCOUNT", () => {
  const first = { elapsed_ms: 0, ex_score: 2, bp: 0 };
  const mine = appendLiveScore(appendLiveScore(undefined, first, 100), { elapsed_ms: 2_000, ex_score: 82, bp: 4 }, 2_100);
  const opponent = appendLiveScore(undefined, { elapsed_ms: 1_500, ex_score: 50, bp: 5 }, 2_200);
  assert.deepEqual(compareLiveScores(mine, opponent, "SCORE", 2_200), {
    status: "live", elapsedMs: 1_500, myScore: 62, opponentScore: 50, delta: 12, advantageDelta: 12, delayMs: 600,
  });
  assert.deepEqual(compareLiveScores(mine, opponent, "MISSCOUNT", 2_200), {
    status: "live", elapsedMs: 1_500, myScore: 3, opponentScore: 5, delta: -2, advantageDelta: 2, delayMs: 600,
  });
});

test("termination and exact five second expiry suspend comparison; no overlap waits for data", () => {
  const sample = { elapsed_ms: 0, ex_score: 2, bp: 0 };
  const timeline = appendLiveScore(undefined, sample, 100);
  assert.equal(compareLiveScores(timeline, timeline, "SCORE", 5_099).status, "live");
  assert.equal(compareLiveScores(timeline, timeline, "SCORE", 5_100).status, "waiting-for-result");
  assert.equal(compareLiveScores(timeline, appendLiveScore(timeline, { ...sample, active: false }, 150), "SCORE", 150).status,
    "waiting-for-result");
  const lateObservation = appendLiveScore(undefined, { ...sample, elapsed_ms: 450 }, 150);
  assert.equal(compareLiveScores(lateObservation, timeline, "SCORE", 150).status, "waiting-for-start");
  assert.equal(appendLiveScore(lateObservation, sample, 200), lateObservation);
});
