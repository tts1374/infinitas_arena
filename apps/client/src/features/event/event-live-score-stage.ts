import type { MessageKey } from "../../i18n";
import { EVENT_LIVE_SCORE_EXPIRY_MS, type EventParticipantState, type WinMetric } from "@infinitas/shared";
import type { EventLiveScoreReading } from "../../services/event-live-score";
import { liveScoreAt, visibleLiveScore } from "../../services/live-score-timeline";
import { liveBpCeiling } from "../room/live-score-stage";

export const eventLiveStatusLabel = {
  live: "LIVE",
  "finished-pending": "liveScore.pending",
  confirmed: "liveScore.confirmed",
  stale: "eventLive.stale",
  disconnected: "eventRoom.disconnected",
  skipped: "SKIP",
  next: "eventRoom.nextSongLabel",
  waiting: "liveScore.waiting",
  absent: "event.absent",
  left: "eventRoom.left",
  kicked: "eventRoom.removed",
} as const satisfies Record<string, MessageKey | "LIVE" | "SKIP">;

export interface EventLiveCardScore {
  state: keyof typeof eventLiveStatusLabel;
  rank: number | null;
  score: number | null;
  gap: number | null;
  fill: number | null;
  elapsedMs: number | null;
  scoreConfirmed: boolean;
}

export function eventLiveRank(rank: number): string {
  const suffix = rank >= 11 && rank <= 13 ? "TH" : ({ 1: "ST", 2: "ND", 3: "RD" } as Record<number, string>)[rank % 10] ?? "TH";
  return `${rank}${suffix}`;
}

export function eventLiveGap(value: number, rank?: number): string {
  if (rank === 1) return "1ST";
  return value === 0 ? "±0" : `${value > 0 ? "+" : ""}${value.toLocaleString("en-US")}`;
}

export function eventLiveTime(elapsedMs: number): string {
  const seconds = Math.floor(elapsedMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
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
    if (player.connection_state === "KICKED") state = "kicked";
    else if (player.connection_state === "DISCONNECTED") state = "disconnected";
    else if (player.connection_state === "LEFT") state = "left";
    else if (player.round_status === "SUBMITTED") state = "confirmed";
    else if (player.round_status === "SKIPPED") state = "skipped";
    else if (player.pending_next) state = "next";
    else if (player.round_status === "ABSENT") state = "absent";
    else if (sample?.notes_judged === 0) state = "waiting";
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
      player, live: { state, score: null, rank: null, gap: null, fill: null, elapsedMs: null, scoreConfirmed: false },
    }));
  }

  const ranked = cards.map(card => {
    const timeline = card.reading?.timeline;
    const confirmed = card.state === "confirmed" && card.reading?.entry.confirmed === true;
    const latest = confirmed ? timeline?.samples.at(-1) : card.sample;
    let elapsedMs = latest?.elapsed_ms ?? null;
    let scoreConfirmed = confirmed;
    let score = card.score;
    if (self?.state === "live" && self.sample && card !== self && score !== null && timeline && latest) {
      elapsedMs = Math.min(self.sample.elapsed_ms, latest.elapsed_ms);
      const atSameTime = liveScoreAt(timeline, elapsedMs, winMetric);
      score = atSameTime === null ? null : Math.round(atSameTime);
      scoreConfirmed = false;
    }
    return { ...card, score, elapsedMs, scoreConfirmed, progress: confirmed ? card.reading?.entry : latest,
      hideTrack: card.score !== null && score === null };
  }).sort((left, right) => {
    if (left.score === null) return Number(right.score !== null);
    if (right.score === null) return -1;
    if (!isBp) return right.score - left.score;
    return left.score - right.score || (self ? 0 :
      (right.progress?.notes_judged ?? 0) - (left.progress?.notes_judged ?? 0) ||
      (right.progress?.elapsed_ms ?? 0) - (left.progress?.elapsed_ms ?? 0));
  });

  const largest = Math.max(0, ...ranked.map(({ score }) => score ?? 0));
  const notes = cards.find(({ score, reading }) => score !== null && reading?.entry.notes)?.reading?.entry.notes;
  const ceiling = isBp ? liveBpCeiling(largest) : notes ? 2 * notes : Math.max(1, Math.ceil(largest * 1.15));
  const top = ranked[0]?.score ?? 0;
  return ranked.map(({ player, state, score, hideTrack, elapsedMs, scoreConfirmed }, index) => ({
    player,
    live: {
      state, score,
      rank: score === null ? null : index + 1,
      gap: score === null ? null : score - top,
      fill: hideTrack ? null : score === null ? 0 : Math.max(0, Math.min(1, isBp ? 1 - score / ceiling : score / ceiling)),
      elapsedMs: score === null ? null : elapsedMs,
      scoreConfirmed,
    },
  }));
}
