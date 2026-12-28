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
  fill: number;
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
  const self = cards.find(({ player, state }) => player.player_id === selfId && state === "live");
  const ranked = cards.map(card => {
    let rankValue = card.score;
    // Express each opponent's interpolated lead over the local player on a common scale.
    if (self?.sample && self.reading && card !== self && card.state === "live" && card.sample && card.reading) {
      const compareAt = Math.min(self.sample.elapsed_ms, card.sample.elapsed_ms);
      const mine = liveScoreAt(self.reading.timeline, compareAt, winMetric);
      const theirs = liveScoreAt(card.reading.timeline, compareAt, winMetric);
      if (mine !== null && theirs !== null) rankValue = Math.round(self.sample[metric] + theirs - mine);
    }
    return { ...card, rankValue };
  }).sort((left, right) => {
    if (left.rankValue === null) return Number(right.rankValue !== null);
    if (right.rankValue === null) return -1;
    return isBp ? left.rankValue - right.rankValue : right.rankValue - left.rankValue;
  });

  const largest = Math.max(0, ...cards.map(({ score }) => score ?? 0));
  const notes = cards.find(({ score, reading }) => score !== null && reading?.entry.notes)?.reading?.entry.notes;
  const ceiling = isBp ? liveBpCeiling(largest) : notes ? 2 * notes : Math.max(1, Math.ceil(largest * 1.15));
  const top = ranked[0]?.rankValue ?? 0;
  return ranked.map(({ player, state, score, rankValue }) => ({
    player,
    live: {
      state, score,
      rank: rankValue === null ? null : ranked.findIndex(card => card.rankValue === rankValue) + 1,
      gap: rankValue === null ? null : rankValue - top,
      fill: score === null ? 0 : Math.max(0, Math.min(1, isBp ? 1 - score / ceiling : score / ceiling)),
    },
  }));
}
