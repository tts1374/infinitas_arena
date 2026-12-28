import type { LiveScoreUpdatePayload, WinMetric } from "@infinitas/shared";

export const LIVE_SCORE_EXPIRY_MS = 5_000;
const LIVE_SCORE_MIN_INTERVAL_MS = 500;
const MAX_SAMPLES = 2_048;

export type LiveScoreSample = Pick<LiveScoreUpdatePayload, "elapsed_ms" | "ex_score" | "bp" | "notes_judged" | "notes">;
export type LiveScoreObservation = LiveScoreSample & Pick<LiveScoreUpdatePayload, "active" | "valid">;

interface TimedSample extends LiveScoreSample {
  updatedAtMs: number;
}

export interface LiveScoreTimeline {
  samples: readonly TimedSample[];
  status: "live" | "finished-pending" | "stopped";
}

interface LiveScoreFinishOptions {
  allowTerminalCorrection?: boolean;
}

function isFinishCorrection(last: TimedSample, sample: LiveScoreObservation | null): boolean {
  return sample?.active === false && sample.valid === true && sample.elapsed_ms >= last.elapsed_ms &&
    (sample.elapsed_ms !== last.elapsed_ms || sample.ex_score !== last.ex_score || sample.bp !== last.bp ||
      (sample.notes_judged !== undefined && sample.notes_judged !== last.notes_judged) ||
      (sample.notes !== undefined && sample.notes !== last.notes));
}

export function liveScoreDeadline(timeline: LiveScoreTimeline | undefined, expiryMs = LIVE_SCORE_EXPIRY_MS): number {
  return timeline?.status === "live" ? timeline.samples.at(-1)!.updatedAtMs + expiryMs : 0;
}

export function visibleLiveScore(timeline: LiveScoreTimeline | undefined, nowMs: number, expiryMs = LIVE_SCORE_EXPIRY_MS): TimedSample | undefined {
  return timeline?.status === "finished-pending" || liveScoreDeadline(timeline, expiryMs) > nowMs
    ? timeline?.samples.at(-1)
    : undefined;
}

export function nextLocalLiveScore(
  timeline: LiveScoreTimeline | undefined,
  sample: LiveScoreObservation | null,
  nowMs: number,
  refreshUnchanged = false,
  { allowTerminalCorrection = false }: LiveScoreFinishOptions = {},
): (LiveScoreObservation & { active: boolean }) | null {
  const last = timeline?.samples.at(-1);
  if (timeline?.status === "finished-pending" && (!allowTerminalCorrection || !last || !isFinishCorrection(last, sample))) return null;
  if (sample === null || sample.valid === false || (sample.active === false && sample.valid !== true)) {
    return timeline?.status === "live" && last ? {
      elapsed_ms: last.elapsed_ms, ex_score: last.ex_score, bp: last.bp,
      active: false, valid: false,
    } : null;
  }
  if (sample.active === false && sample.valid === true) return { ...sample, active: false };
  if (last && nowMs - last.updatedAtMs < LIVE_SCORE_MIN_INTERVAL_MS) return null;
  if (last && timeline?.status === "live") {
    const unchanged = sample.ex_score === last.ex_score && sample.bp === last.bp &&
      sample.notes_judged === last.notes_judged && (sample.notes === undefined || sample.notes === last.notes);
    if (sample.elapsed_ms < last.elapsed_ms || (refreshUnchanged ? sample.elapsed_ms === last.elapsed_ms : unchanged)) return null;
  }
  return { ...sample, active: true };
}

export function appendLiveScore(
  timeline: LiveScoreTimeline | undefined,
  sample: LiveScoreObservation,
  updatedAtMs: number,
  expiryMs = LIVE_SCORE_EXPIRY_MS,
  { allowTerminalCorrection = false }: LiveScoreFinishOptions = {},
): LiveScoreTimeline {
  const last = timeline?.samples.at(-1);
  if (timeline?.status === "finished-pending" && (!allowTerminalCorrection || !last || !isFinishCorrection(last, sample))) return timeline;
  const finished = sample.active === false && sample.valid === true;
  if (sample.valid === false || (sample.active === false && !finished)) {
    return timeline?.status === "stopped" ? timeline : { samples: timeline?.samples ?? [], status: "stopped" };
  }
  if (!finished && timeline && last && liveScoreDeadline(timeline, expiryMs) > updatedAtMs && sample.elapsed_ms < last.elapsed_ms) return timeline;
  const elapsed_ms = finished && last ? Math.max(last.elapsed_ms, sample.elapsed_ms) : sample.elapsed_ms;
  const history = !last || elapsed_ms < last.elapsed_ms ? [] : timeline!.samples;
  const samples = elapsed_ms === last?.elapsed_ms
    ? history.slice(0, -1)
    : history.slice(1 - MAX_SAMPLES);
  const { ex_score, bp, notes_judged } = sample;
  const notes = sample.notes ?? (history.length > 0 ? last?.notes : undefined);
  return {
    samples: [...samples, {
      elapsed_ms, ex_score, bp, updatedAtMs,
      ...(notes_judged === undefined ? {} : { notes_judged }),
      ...(notes === undefined ? {} : { notes }),
    }],
    status: finished ? "finished-pending" : "live",
  };
}

export function liveScoreAt(timeline: LiveScoreTimeline, elapsedMs: number, winMetric: WinMetric): number | null {
  const { samples } = timeline;
  const metric = winMetric === "MISSCOUNT" ? "bp" : "ex_score";
  const end = samples.findIndex((sample) => sample.elapsed_ms >= elapsedMs);
  const after = samples[end];
  if (!after) return null;
  if (after.elapsed_ms === elapsedMs) return after[metric];
  const before = samples[end - 1];
  if (!before) return null;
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
  const myLast = visibleLiveScore(mine, nowMs);
  const opponentLast = visibleLiveScore(opponent, nowMs);
  if ((mine && !myLast) || (opponent && !opponentLast)) {
    return { status: "waiting-for-result" };
  }
  if (!mine || !opponent || !myLast || !opponentLast) return { status: "waiting-for-start" };
  const elapsedMs = Math.min(myLast.elapsed_ms, opponentLast.elapsed_ms);
  const myScore = liveScoreAt(mine, elapsedMs, winMetric);
  const opponentScore = liveScoreAt(opponent, elapsedMs, winMetric);
  if (myScore === null || opponentScore === null) return { status: "waiting-for-start" };
  const delta = myScore - opponentScore;
  return {
    status: "live", elapsedMs, myScore, opponentScore, delta,
    advantageDelta: winMetric === "MISSCOUNT" && delta !== 0 ? -delta : delta,
    delayMs: (opponentLast.updatedAtMs - opponentLast.elapsed_ms) - (myLast.updatedAtMs - myLast.elapsed_ms),
  };
}
