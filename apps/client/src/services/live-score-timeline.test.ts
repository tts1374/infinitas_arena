import assert from "node:assert/strict";
import test from "node:test";
import { parseDakenApiPlay, type DakenApiPlayUpdate } from "./daken-api";
import { appendLiveScore, compareLiveScores, nextLocalLiveScore, visibleLiveScore } from "./live-score-timeline";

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
  assert.equal(parseDakenApiPlay({ ...frame, envelope: {
    ...frame.envelope, data: { ...frame.envelope.data, valid: false },
  } }), null);
  assert.deepEqual(parseDakenApiPlay({ ...frame, envelope: {
    ...frame.envelope, data: { ...frame.envelope.data, active: false,
      observed_at_ms: 2_000, ex_score: 3_102, bp: 7, music: { notes: 1_800 } },
  } }), {
    elapsed_ms: 1_000, ex_score: 3_102, bp: 7, notes_judged: 1, notes: 1_800, active: false, valid: true,
  });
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
  assert.deepEqual(stop, { elapsed_ms: 0, ex_score: 2, bp: 0, active: false, valid: false });
  assert.equal(nextLocalLiveScore(appendLiveScore(timeline, stop!, 200), null, 201), null);
});

test("a valid terminal frame bypasses throttling, survives expiry and ignores later invalidation", () => {
  const start = { elapsed_ms: 500, ex_score: 45, bp: 1, notes: 800 };
  const timeline = appendLiveScore(undefined, start, 100);
  const last = { elapsed_ms: 600, ex_score: 280, bp: 4, active: false, valid: true };
  assert.deepEqual(nextLocalLiveScore(timeline, last, 110), last);
  const finished = appendLiveScore(timeline, last, 110);
  assert.equal(finished.status, "finished-pending");
  assert.equal(visibleLiveScore(finished, 10_000)?.ex_score, 280);
  assert.equal(visibleLiveScore(finished, 10_000)?.notes, 800);
  assert.equal(appendLiveScore(finished, { ...last, valid: false }, 130), finished);
  assert.equal(nextLocalLiveScore(finished, null, 140), null);
  assert.equal(visibleLiveScore(appendLiveScore(timeline, { ...last, valid: false }, 110), 110), undefined);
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
