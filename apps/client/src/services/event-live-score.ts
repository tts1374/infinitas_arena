import {
  EVENT_LIVE_SCORE_EXPIRY_MS,
  type EventLiveScoreEntry,
  type EventLiveScoreSnapshotPayload,
  type EventRoomSnapshot,
} from "@infinitas/shared";
import { appendLiveScore, type LiveScoreTimeline } from "./live-score-timeline";

export interface EventLiveScoreReading {
  entry: EventLiveScoreEntry;
  timeline: LiveScoreTimeline;
}

export function activeEventRound(snapshot: EventRoomSnapshot | null) {
  return snapshot?.phase === "PLAYING" && snapshot.round_phase === "ACTIVE" && snapshot.current_round_id
    ? { round_id: snapshot.current_round_id, generation: snapshot.generation } : null;
}

export function eventLiveScorePlayers(snapshot: EventRoomSnapshot): Set<string> {
  const eligible = new Set(snapshot.current_eligible_player_ids);
  const playing = new Set(snapshot.current_playing_player_ids);
  return new Set(snapshot.participants
    .filter(player => player.connection_state === "CONNECTED" && !player.pending_next &&
      eligible.has(player.player_id) && playing.has(player.player_id) &&
      (player.round_status === "PENDING" || player.round_status === "SUBMITTED"))
    .map(player => player.player_id));
}

export function canSendEventLiveScore(snapshot: EventRoomSnapshot, playerId: string): boolean {
  return snapshot.current_eligible_player_ids.includes(playerId) && snapshot.current_playing_player_ids.includes(playerId) &&
    snapshot.participants.some(player => player.player_id === playerId && player.round_status === "PENDING" &&
      player.connection_state === "CONNECTED" && !player.pending_next);
}

export function applyEventLiveScores(
  snapshot: EventRoomSnapshot | null,
  current: ReadonlyMap<string, EventLiveScoreReading>,
  payload: EventLiveScoreSnapshotPayload,
  receivedAtMs: number,
): ReadonlyMap<string, EventLiveScoreReading> {
  const round = activeEventRound(snapshot);
  if (!snapshot || !round || payload.round_id !== round.round_id || payload.generation !== round.generation) return current;
  const eligible = eventLiveScorePlayers(snapshot);
  const next = new Map<string, EventLiveScoreReading>();
  for (const entry of payload.entries) {
    const id = entry.player_id;
    if (!eligible.has(id)) continue;
    const previous = current.get(id);
    const wasFinished = previous?.timeline.status === "finished-pending";
    // A terminal correction can share the server timestamp of the held sample.
    if (previous && (entry.updated_at_ms < previous.entry.updated_at_ms ||
        previous.entry.confirmed || (entry.updated_at_ms === previous.entry.updated_at_ms && !entry.confirmed && !wasFinished))) {
      next.set(id, previous);
      continue;
    }
    if (entry.confirmed) {
      // The confirmed value has no independent elapsed time. Keep the observed curve for comparisons.
      next.set(id, { entry, timeline: previous?.timeline ?? { samples: [], status: "finished-pending" } });
      continue;
    }
    // Carry forward the age on the server so a later aggregate cannot refresh an idle player.
    const updatedAt = receivedAtMs - (payload.server_time_ms - entry.updated_at_ms);
    const timeline = appendLiveScore(previous?.timeline, entry, updatedAt, EVENT_LIVE_SCORE_EXPIRY_MS, { allowTerminalCorrection: true });
    if (previous && wasFinished && timeline === previous.timeline) {
      next.set(id, previous);
    } else {
      next.set(id, { entry, timeline });
    }
  }
  // An aggregate can omit a newly submitted player before their confirmed entry is ready.
  for (const { player_id: id, round_status } of snapshot.participants) {
    const previous = current.get(id);
    if (round_status === "SUBMITTED" && eligible.has(id) && previous && !next.has(id)) next.set(id, previous);
  }
  return next;
}
