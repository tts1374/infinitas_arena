import type { CurrentRoundConfirmedPlayer, RoomPlayerSnapshot, WinMetric } from "@infinitas/shared";
import { liveScoreAt, visibleLiveScore, type LiveScoreComparison, type LiveScoreTimeline } from "../../services/live-score-timeline";

type ScorePlayer = Pick<RoomPlayerSnapshot, "player_id" | "display_name" | "connected">;
type ScoreConfirmation = Pick<CurrentRoundConfirmedPlayer, "player_id" | "status" | "metric_value">
  & Partial<Pick<CurrentRoundConfirmedPlayer, "reason">>;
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
  const readings = players.map((player, index) => {
    const id = player.player_id;
    const confirmation = confirmedById.get(id);
    const timeline = player.connected ? timelines.get(id) : undefined;
    const sample = confirmation?.status === "PLAYED" && timeline?.status !== "stopped"
      ? timeline?.samples.at(-1) : visibleLiveScore(timeline, nowMs);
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
    const skipReason = state === "skipped" && id === selfId ? confirmation?.reason : null;
    return { id, name: player.display_name, index, score, state, isSelf: id === selfId, sample, timeline, skipReason };
  });

  const self = readings.find(({ isSelf }) => isSelf);
  const columns = readings.map(({ sample, timeline, ...column }) => {
    let comparison: Extract<LiveScoreComparison, { status: "live" }> | null = null;
    if (!column.isSelf && self?.state === "waiting-for-start") {
      return { ...column, score: null, comparison };
    }
    if (!column.isSelf && self?.state === "live" && self.sample && self.timeline &&
        column.score !== null && timeline && sample) {
      const elapsedMs = Math.min(self.sample.elapsed_ms, sample.elapsed_ms);
      const opponent = liveScoreAt(timeline, elapsedMs, winMetric);
      const mine = liveScoreAt(self.timeline, elapsedMs, winMetric);
      column.score = opponent === null ? null : Math.round(opponent);
      if (column.score !== null && mine !== null) {
        const myScore = Math.round(mine);
        const delta = myScore - column.score;
        comparison = {
          status: "live", elapsedMs, myScore, opponentScore: column.score, delta,
          advantageDelta: isBp && delta !== 0 ? -delta : delta,
          delayMs: (sample.updatedAtMs - sample.elapsed_ms) - (self.sample.updatedAtMs - self.sample.elapsed_ms),
        };
      }
    }
    return { ...column, comparison };
  });

  const notes = chartNotes || (self?.state === "waiting-for-start" ? null
    : readings.find(({ sample }) => sample?.notes)?.sample?.notes);
  const largest = Math.max(0, ...columns.map(({ score }) => score ?? 0));
  const ceiling = isBp ? liveBpCeiling(largest)
    : notes ? 2 * notes : Math.max(1, Math.ceil(largest * 1.15));

  const ranked = columns.flatMap(({ id, score }) => score === null ? [] : [{ id, value: score }])
    .sort((a, b) => isBp ? a.value - b.value : b.value - a.value);
  const ranks = new Map(ranked.map(({ id, value }) => [id, ranked.findIndex((entry) => entry.value === value) + 1]));

  return {
    isBp, ceiling, hasTheoreticalMaximum: !isBp && Boolean(notes),
    columns: columns.map((column) => ({
      ...column,
      rank: ranks.get(column.id),
      height: column.score === null ? 0 : Math.max(0, Math.min(1, isBp
        ? 1 - column.score / ceiling
        : column.score / ceiling)),
    })),
  };
}
