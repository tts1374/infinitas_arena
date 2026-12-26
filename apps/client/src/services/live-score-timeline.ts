import type { LiveScoreUpdatePayload, WinMetric } from "@infinitas/shared";

export const LIVE_SCORE_EXPIRY_MS = 5_000;
const LIVE_SCORE_MIN_INTERVAL_MS = 500;
const MAX_SAMPLES = 2_048;

export type LiveScoreSample = Pick<LiveScoreUpdatePayload, "elapsed_ms" | "ex_score" | "bp" | "notes_judged">;

interface TimedSample extends LiveScoreSample {
  updatedAtMs: number;
}

export interface LiveScoreTimeline {
  samples: readonly TimedSample[];
  active: boolean;
}

export function liveScoreDeadline(timeline: LiveScoreTimeline | undefined): number {
  return timeline?.active ? timeline.samples.at(-1)!.updatedAtMs + LIVE_SCORE_EXPIRY_MS : 0;
}

export function nextLocalLiveScore(
  timeline: LiveScoreTimeline | undefined,
  sample: LiveScoreSample | null,
  nowMs: number,
): (LiveScoreSample & { active: boolean }) | null {
  const last = timeline?.samples.at(-1);
  if (sample === null) return timeline?.active && last ? {
    elapsed_ms: last.elapsed_ms, ex_score: last.ex_score, bp: last.bp,
    ...(last.notes_judged === undefined ? {} : { notes_judged: last.notes_judged }),
    active: false,
  } : null;
  if (last && (nowMs - last.updatedAtMs < LIVE_SCORE_MIN_INTERVAL_MS || (timeline?.active &&
    (sample.elapsed_ms < last.elapsed_ms ||
      (sample.ex_score === last.ex_score && sample.bp === last.bp && sample.notes_judged === last.notes_judged))))) {
    return null;
  }
  return { ...sample, active: true };
}

export function appendLiveScore(
  timeline: LiveScoreTimeline | undefined,
  sample: LiveScoreSample & { active?: boolean },
  updatedAtMs: number,
): LiveScoreTimeline | undefined {
  if (sample.active === false && timeline) return timeline.active ? { ...timeline, active: false } : timeline;
  const last = timeline?.samples.at(-1);
  if (last && liveScoreDeadline(timeline) > updatedAtMs && sample.elapsed_ms < last.elapsed_ms) return timeline;
  const history = !last || sample.elapsed_ms < last.elapsed_ms ? [] : timeline!.samples;
  const samples = sample.elapsed_ms === last?.elapsed_ms
    ? history.slice(0, -1)
    : history.slice(1 - MAX_SAMPLES);
  const { elapsed_ms, ex_score, bp, notes_judged } = sample;
  return { samples: [...samples, { elapsed_ms, ex_score, bp,
    ...(notes_judged === undefined ? {} : { notes_judged }), updatedAtMs }], active: sample.active !== false };
}

function scoreAt(samples: readonly TimedSample[], elapsedMs: number, metric: "ex_score" | "bp"): number {
  const end = samples.findIndex((sample) => sample.elapsed_ms >= elapsedMs);
  const after = samples[end]!;
  if (after.elapsed_ms === elapsedMs) return after[metric];
  const before = samples[end - 1]!;
  const fraction = (elapsedMs - before.elapsed_ms) / (after.elapsed_ms - before.elapsed_ms);
  return before[metric] + (after[metric] - before[metric]) * fraction;
}

export type LiveScoreComparison =
  | { status: "waiting-for-start" | "waiting-for-result" }
  | {
      status: "live";
      elapsedMs: number;
      myScore: number;
      opponentScore: number;
      delta: number;
      advantageDelta: number;
      delayMs: number;
    };

export function compareLiveScores(
  mine: LiveScoreTimeline | undefined,
  opponent: LiveScoreTimeline | undefined,
  winMetric: WinMetric,
  nowMs: number,
): LiveScoreComparison {
  if ((mine && liveScoreDeadline(mine) <= nowMs) || (opponent && liveScoreDeadline(opponent) <= nowMs)) {
    return { status: "waiting-for-result" };
  }
  if (!mine || !opponent) return { status: "waiting-for-start" };
  const myLast = mine.samples.at(-1)!;
  const opponentLast = opponent.samples.at(-1)!;
  const elapsedMs = Math.min(myLast.elapsed_ms, opponentLast.elapsed_ms);
  if (elapsedMs < Math.max(mine.samples[0]!.elapsed_ms, opponent.samples[0]!.elapsed_ms)) {
    return { status: "waiting-for-start" };
  }

  const metric = winMetric === "MISSCOUNT" ? "bp" : "ex_score";
  const myScore = scoreAt(mine.samples, elapsedMs, metric);
  const opponentScore = scoreAt(opponent.samples, elapsedMs, metric);
  const delta = myScore - opponentScore;
  return {
    status: "live", elapsedMs, myScore, opponentScore, delta,
    advantageDelta: winMetric === "MISSCOUNT" && delta !== 0 ? -delta : delta,
    delayMs: (opponentLast.updatedAtMs - opponentLast.elapsed_ms) - (myLast.updatedAtMs - myLast.elapsed_ms),
  };
}
