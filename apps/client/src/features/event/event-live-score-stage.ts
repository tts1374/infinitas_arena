import { EVENT_LIVE_SCORE_EXPIRY_MS, type EventParticipantState, type WinMetric } from "@infinitas/shared";
import type { EventLiveScoreReading } from "../../services/event-live-score";
import { liveScoreAt, visibleLiveScore } from "../../services/live-score-timeline";
import { liveBpCeiling } from "../room/live-score-stage";

export const eventLiveStatusLabel = {
  live: "LIVE",
  "finished-pending": "確定待ち",
  confirmed: "✓ 確定",
  stale: "取得停止",
  disconnected: "切断中",
  skipped: "SKIP",
  next: "次曲から参加",
  waiting: "開始待ち",
  absent: "欠場",
  left: "退出",
  kicked: "Kick済み",
};

export interface EventLiveCardScore {
  state: keyof typeof eventLiveStatusLabel;
  rank: number | null;
  score: number | null;
  gap: number | null;
  fill: number | null;
}

export function eventLiveRank(rank: number): string {
  const suffix = rank >= 11 && rank <= 13 ? "TH" : ({ 1: "ST", 2: "ND", 3: "RD" } as Record<number, string>)[rank % 10] ?? "TH";
  return `${rank}${suffix}`;
}

export function eventLiveGap(value: number): string {
  return value === 0 ? "TOP" : `${value > 0 ? "+" : ""}${value.toLocaleString("en-US")}`;
}

export function buildEventLiveScoreStage(
  players: readonly EventParticipantState[],
  scores: ReadonlyMap<string, EventLiveScoreReading>,
  selfId: string | null,
  winMetric: WinMetric,
  nowMs: number,
): Array<{ player: EventParticipantState; live: EventLiveCardScore }> {
  const isBp = winMetric === "MISSCOUNT";
  const metric = isBp ? "bp" : "ex_score";
  const cards = players.map(player => {
    const reading = scores.get(player.player_id);
    const sample = visibleLiveScore(reading?.timeline, nowMs, EVENT_LIVE_SCORE_EXPIRY_MS);
    let state: EventLiveCardScore["state"];
    if (player.connection_state === "DISCONNECTED") state = "disconnected";
    else if (player.round_status === "SUBMITTED") state = "confirmed";
    else if (player.connection_state === "KICKED") state = "kicked";
    else if (player.connection_state === "LEFT") state = "left";
    else if (player.round_status === "SKIPPED") state = "skipped";
    else if (player.pending_next) state = "next";
    else if (player.round_status === "ABSENT") state = "absent";
    else if (reading?.timeline.status === "finished-pending") state = "finished-pending";
    else if (sample) state = "live";
    else state = reading ? "stale" : "waiting";
    const score = state === "confirmed" ? reading?.entry.confirmed ? reading.entry[metric] : (sample?.[metric] ?? null)
      : state === "live" || state === "finished-pending" ? sample?.[metric] ?? null : null;
    return { player, reading, sample, state, score };
  });
  const self = cards.find(({ player }) => player.player_id === selfId);
  if (self?.state === "waiting" && self.player.round_status === "PENDING") {
    return cards.map(({ player, state }) => ({
      player, live: { state, score: null, rank: null, gap: null, fill: null },
    }));
  }

  const ranked = cards.map(card => {
    const timeline = card.reading?.timeline;
    const latest = card.state === "confirmed" ? timeline?.samples.at(-1) : card.sample;
    let score = card.score;
    if (self?.state === "live" && self.sample && card !== self && score !== null && timeline && latest) {
      const elapsedMs = Math.min(self.sample.elapsed_ms, latest.elapsed_ms);
      const atSameTime = liveScoreAt(timeline, elapsedMs, winMetric);
      score = atSameTime === null ? null : Math.round(atSameTime);
    }
    return { ...card, score, hideTrack: card.score !== null && score === null };
  }).sort((left, right) => {
    if (left.score === null) return Number(right.score !== null);
    if (right.score === null) return -1;
    return isBp ? left.score - right.score : right.score - left.score;
  });

  const largest = Math.max(0, ...ranked.map(({ score }) => score ?? 0));
  const notes = cards.find(({ score, reading }) => score !== null && reading?.entry.notes)?.reading?.entry.notes;
  const ceiling = isBp ? liveBpCeiling(largest) : notes ? 2 * notes : Math.max(1, Math.ceil(largest * 1.15));
  const top = ranked[0]?.score ?? 0;
  return ranked.map(({ player, state, score, hideTrack }) => ({
    player,
    live: {
      state, score,
      rank: score === null ? null : ranked.findIndex(card => card.score === score) + 1,
      gap: score === null ? null : score - top,
      fill: hideTrack ? null : score === null ? 0 : Math.max(0, Math.min(1, isBp ? 1 - score / ceiling : score / ceiling)),
    },
  }));
}
