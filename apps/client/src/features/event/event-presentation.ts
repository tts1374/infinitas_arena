import { translate } from "../../i18n";
import { eventErrorKey, noticeValues } from "../../i18n/notices";
import { HOST_EVENT_DISCONNECT_GRACE_SECONDS, type EventParticipantState, type EventRoomSnapshot, type EventRoundResult, type EventRoundResultEntry } from "@infinitas/shared";
import { getDifficultyShortLabel } from "../room/presentation-shared";

export function eventChartLabel(chart: EventRoundResult["chart"]): string {
  return `${chart.display.title}(${chart.expected_key.play_style}${getDifficultyShortLabel(chart.expected_key.difficulty)})`;
}

export function eventMetricLabel(metric: "SCORE" | "MISSCOUNT"): string {
  return metric === "SCORE" ? "EX SCORE" : "BP";
}

export type EventChartSearchStatus = "IDLE" | "LOADING" | "READY";

export function eventChartSearchMessage(status: EventChartSearchStatus, keyword: string, resultCount: number): string | null {
  if (status === "LOADING") return translate("event.commonChartsLoading");
  if (status !== "READY" || resultCount > 0) return null;
  return keyword.trim().length > 0
    ? translate("event.noCommonChartSearch")
    : translate("event.noCommonChart");
}

export function buildEventInviteText(eventName: string, roomId: string, joinCode: string): string {
  return translate("event.inviteText", { name: eventName, eventId: roomId, passcode: joinCode });
}

export function describeEventRoomError(code: string | null | undefined, message: string, t = translate) {
  return {
    guidance: t(eventErrorKey(code), noticeValues(t)),
    details: [code, message].filter(Boolean).join("\n"),
  };
}

export function eventRoundHeading(snapshot: EventRoomSnapshot, syncedRounds: EventRoundResult[]): string {
  if (snapshot.phase === "RESULT" || snapshot.phase === "CLOSED") return translate("event.totalSongs", { count: syncedRounds.length });
  return translate("event.songNumber", { song: eventRoundNumber(snapshot, syncedRounds) });
}

export function eventRoundNumber(snapshot: EventRoomSnapshot, syncedRounds: EventRoundResult[]): number {
  if (snapshot.phase === "PLAYING" && snapshot.round_phase === "RESULT" && snapshot.latest_result) {
    const resultIndex = syncedRounds.findIndex((round) => round.round_id === snapshot.latest_result?.round_id);
    if (resultIndex >= 0) return resultIndex + 1;
  }
  return syncedRounds.length + 1;
}

export interface EventRankingRow extends EventRoundResultEntry {
  is_self: boolean;
}

export function eventTypeLabel(snapshot: EventRoomSnapshot): string {
  return snapshot.settings.event_type === "TOURNAMENT" ? translate("event.tournament") : translate("event.groupPlay");
}

export function participationSummary(snapshot: EventRoomSnapshot): { connected: number; target: number; pendingNext: number } {
  return {
    connected: snapshot.participants.filter((participant) => participant.connection_state === "CONNECTED").length,
    target: (snapshot.phase === "PLAYING" ? snapshot.current_playing_player_ids : snapshot.current_eligible_player_ids).length,
    pendingNext: snapshot.participants.filter((participant) => participant.pending_next).length,
  };
}

export function participantStatusLabel(participant: EventParticipantState): string {
  if (participant.round_status === "SUBMITTED") return translate("event.submitted");
  if (participant.round_status === "SKIPPED") return translate("match.skipped");
  if (participant.round_status === "ABSENT") return translate("event.absent");
  if (participant.pending_next) return translate("eventRoom.nextSongLabel");
  if (participant.connection_state === "LEFT" || participant.connection_state === "KICKED") return translate("event.notEligible");
  return participant.round_status === "PENDING" ? translate("event.notSubmitted") : translate("eventRoom.participating");
}

export function clientRankingRows(entries: EventRoundResultEntry[], selfPlayerId: string): EventRankingRow[] {
  const stable = [...entries].sort((left, right) => {
    if (left.rank === null && right.rank !== null) return 1;
    if (left.rank !== null && right.rank === null) return -1;
    return (left.rank ?? Number.MAX_SAFE_INTEGER) - (right.rank ?? Number.MAX_SAFE_INTEGER);
  });
  const selected = new Set(stable.slice(0, 3).map((entry) => entry.player_id));
  for (const entry of stable) {
    if (entry.rank !== null && entry.rank <= 3) selected.add(entry.player_id);
  }
  const selfIndex = stable.findIndex((entry) => entry.player_id === selfPlayerId);
  if (selfIndex >= 0) {
    for (let index = Math.max(0, selfIndex - 2); index <= Math.min(stable.length - 1, selfIndex + 2); index += 1) {
      selected.add(stable[index]!.player_id);
    }
  }
  return stable.filter((entry) => selected.has(entry.player_id)).map((entry) => ({ ...entry, is_self: entry.player_id === selfPlayerId }));
}

export function startRoundBlockReason(snapshot: EventRoomSnapshot): string | null {
  if (snapshot.selected_chart === null) return translate("event.confirmSongHelp");
  if (!snapshot.host.connected) return translate("event.awaitHostReconnect");
  if (snapshot.current_eligible_player_ids.length === 0) return translate("event.noEligible");
  return null;
}

export function hostDisconnectSeconds(snapshot: EventRoomSnapshot, nowMs: number): number | null {
  if (snapshot.host_disconnect_deadline === null) return null;
  return Math.min(HOST_EVENT_DISCONNECT_GRACE_SECONDS, Math.max(0, Math.ceil((Date.parse(snapshot.host_disconnect_deadline) - nowMs) / 1000)));
}

export function eventEndReasonLabel(reason: string | null): string {
  switch (reason) {
    case "HOST_ENDED": return translate("event.hostEnded");
    case "HOST_DISCONNECTED": return translate("event.hostDidNotReconnect");
    case "ROOM_STATE_LOST": return translate("event.stateLost");
    default: return reason === null ? translate("event.noEndReason") : translate("event.endReasonUnavailable");
  }
}

export function eventAbsenceReasonLabel(reason: string): string {
  switch (reason) {
    case "DEADLINE": return translate("event.missedDeadline");
    case "NOT_PRESENT": return translate("event.notPresentAtStart");
    case "SKIP": return translate("match.skipped");
    case "LEFT": return translate("eventRoom.left");
    case "KICKED": return translate("eventRoom.removed");
    case "DISCONNECTED": return translate("eventRoom.disconnected");
    default: return translate("event.absenceReasonUnavailable");
  }
}
