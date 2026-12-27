import type { CurrentRoundConfirmedPlayer, RoomPlayerSnapshot, WinMetric } from "@infinitas/shared";
import { compareLiveScores, liveScoreAt, visibleLiveScore, type LiveScoreTimeline } from "../../services/live-score-timeline";

type ScorePlayer = Pick<RoomPlayerSnapshot, "player_id" | "display_name" | "connected">;
type ScoreConfirmation = Pick<CurrentRoundConfirmedPlayer, "player_id" | "status" | "metric_value">;
type ScoreState = "live" | "finished-pending" | "confirmed" | "waiting-for-start" | "waiting-for-result" | "skipped" | "timed-out";

export function liveBpCeiling(largest: number): number {
  return Math.max(30, Math.ceil((largest + 10) / 3) * 3);
}

export function buildLiveScoreStage(
  players: readonly ScorePlayer[],
  confirmations: readonly ScoreConfirmation[],
  timelines: ReadonlyMap<string, LiveScoreTimeline>,
  selfId: string | null,
  winMetric: WinMetric,
  chartNotes: number | null,
  nowMs: number,
) {
  const isBp = winMetric === "MISSCOUNT";
  const confirmedById = new Map(confirmations.map((entry) => [entry.player_id, entry]));
  const mine = selfId === null ? undefined : timelines.get(selfId);
  const columns = players.map((player, index) => {
    const id = player.player_id;
    const confirmation = confirmedById.get(id);
    const timeline = player.connected ? timelines.get(id) : undefined;
    const sample = visibleLiveScore(timeline, nowMs);
    const score = confirmation?.status === "PLAYED" ? confirmation.metric_value
      : confirmation || !sample ? null : isBp ? sample.bp : sample.ex_score;
    let state: ScoreState;
    switch (confirmation?.status) {
      case "PLAYED": state = "confirmed"; break;
      case "SKIPPED": state = "skipped"; break;
      case "TIMEOUT": state = "timed-out"; break;
      default:
        state = sample ? timeline?.status === "finished-pending" ? "finished-pending" : "live"
          : timeline || !player.connected ? "waiting-for-result" : "waiting-for-start";
    }
    const comparison = id === selfId || confirmation
      ? null : compareLiveScores(mine, timeline, winMetric, nowMs);
    return {
      id, name: player.display_name, index, score, state,
      isSelf: id === selfId, sample, timeline,
      comparison: comparison?.status === "live" ? comparison : null,
    };
  });

  const notes = chartNotes || columns.find(({ sample }) => sample?.notes)?.sample?.notes;
  const largest = Math.max(0, ...columns.map(({ score }) => score ?? 0));
  const ceiling = isBp ? liveBpCeiling(largest)
    : notes ? 2 * notes : Math.max(1, Math.ceil(largest * 1.15));

  // The provisional order uses one common observation time for participants still playing.
  const compareAt = Math.min(...columns.flatMap(({ state, sample }) => state === "live" && sample ? [sample.elapsed_ms] : []));
  const ranked = columns.flatMap(({ id, state, score, timeline }) => {
    const aligned = state === "live" && timeline ? liveScoreAt(timeline, compareAt, winMetric) : score;
    return aligned === null ? [] : [{ id, value: aligned }];
  }).sort((a, b) => isBp ? a.value - b.value : b.value - a.value);
  const ranks = new Map(ranked.map(({ id, value }) => [id, ranked.findIndex((entry) => entry.value === value) + 1]));

  return {
    isBp, ceiling, hasTheoreticalMaximum: !isBp && Boolean(notes),
    columns: columns.map(({ sample: _sample, timeline: _timeline, ...column }) => ({
      ...column,
      rank: ranks.get(column.id),
      height: column.score === null ? 0 : Math.max(0, Math.min(1, isBp
        ? 1 - column.score / ceiling
        : column.score / ceiling)),
    })),
  };
}
