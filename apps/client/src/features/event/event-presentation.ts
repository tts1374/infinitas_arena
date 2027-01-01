import { translate } from "../../i18n";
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

const eventErrorGuidance = new Map<string, string>([
  ["ROOM_STATE_LOST", "開催の状態を復元できませんでした。保存済みの結果は開催履歴で確認してください。"],
  ["EVENT_CLEANED_UP", "この開催の閲覧期限が過ぎました。保存済みの結果は開催履歴で確認してください。"],
  ["EVENT_ENDED", "この開催は終了しました。保存済みの結果は開催履歴で確認してください。"],
  ["STORAGE_FAILURE", "開催の変更を保存できませんでした。画面の状態を確認してから、もう一度お試しください。"],
  ["HISTORY_SAVE_FAILED", "開催履歴を保存できませんでした。端末の空き容量や保存先を確認してください。"],
  ["STALE_SOCKET", "この接続は無効になりました。合同・大会画面に戻り、開催へ接続し直してください。"],
  ["EVENT_JOIN_REJECTED", "開催に参加できませんでした。開催IDと参加コードを確認してください。"],
  ["NORMAL_ROOM_ACTIVE", "通常対戦への参加中は開催へ参加できません。通常対戦から退出してからお試しください。"],
  ["EVENT_JOIN_REQUIRED", "開催への参加を確認できませんでした。合同・大会画面から接続し直してください。"],
  ["ROOM_FULL", "この開催は満員です。空きができてから参加してください。"],
  ["SOURCE_REQUIRED", "参加するには連携ツールの設定が必要です。設定を確認してください。"],
  ["PLAYER_KICKED", "この開催には再参加できません。"],
  ["TOURNAMENT_ALREADY_STARTED", "開始済みの大会には新しく参加できません。"],
  ["HOST_EVENT_ACCEPT_NEW_DISABLED", "現在、新規参加の受付は停止しています。"],
  ["HOST_DISCONNECTED", "Hostが切断中です。再接続を待ってから進行してください。"],
  ["CHART_NOT_AVAILABLE_TO_ALL", "全員が遊べる譜面ではありません。別の譜面を選んでください。"],
  ["SELECTION_CHANGED", "選曲状況が変わりました。楽曲を確認して選び直してください。"],
  ["NO_ELIGIBLE_PLAYERS", "この曲の参加対象者がいません。参加者の状況を確認してください。"],
  ["START_REQUIRES_ELIGIBLE_PLAYER", "この曲の参加対象者がいません。参加者の状況を確認してください。"],
  ["START_REQUIRES_MIN_PLAYERS", "参加者が1人以上そろってから開催を開始してください。"],
  ["ROUND_ALREADY_CONFIRMED", "この曲の結果はすでに確定しています。画面の提出状況を確認してください。"],
  ["RESULT_KEY_MISMATCH", "プレーした譜面が選曲と一致しません。曲名と難易度を確認してください。"],
  ["INVALID_METRIC", "結果を受け付けられませんでした。連携ツールの状態を確認してください。"],
  ["ROUND_LOCKED", "すでに次の曲が始まっているため、この曲を無効にできません。"],
  ["INVALID_ROUND", "対象の曲が変わりました。現在の開催状況を確認してください。"],
  ["EVENT_MISMATCH", "開催の状態が変わりました。画面の状態を確認し、必要なら接続し直してください。"],
  ["ROOM_MISMATCH", "開催を確認できませんでした。開催IDを確認して接続し直してください。"],
  ["PROTOCOL_MISMATCH", "アプリを最新版に更新してから、開催へ接続し直してください。"],
  ["IDEMPOTENCY_CONFLICT", "操作の内容が競合しました。現在の開催状況を確認してから、もう一度お試しください。"],
  ["ACTION_REJECTED", "操作を受け付けられませんでした。現在の開催状況を確認してください。"],
  ["INVALID_ACTION", "操作を受け付けられませんでした。現在の開催状況を確認してください。"],
  ["SEND_FAILED", "操作を送信できませんでした。接続が戻ってから、もう一度お試しください。"],
  ["TRANSPORT_ERROR", "開催との通信に失敗しました。ネットワークの状態を確認してください。"],
  ["RECONNECTING", "開催との接続が切れました。再接続を待っています。"],
]);

export function isEventVersionMismatch(message: string): boolean {
  return /対応バージョンが一致しません/.test(message);
}

export function describeEventRoomError(code: string | null | undefined, message: string) {
  // Older display state contains only the message. Keep its text available for troubleshooting.
  const fallbackCode = /開催履歴を保存|Failed to save event history/i.test(message) ? "HISTORY_SAVE_FAILED"
    : isEventVersionMismatch(message) ? "PROTOCOL_MISMATCH" : null;
  return {
    guidance: eventErrorGuidance.get(code ?? fallbackCode ?? "") ?? "開催の操作を完了できませんでした。画面の状態を確認してから、もう一度お試しください。",
    details: code ? `${code}\n${message}` : message,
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
    default: return translate("event.absenceReasonUnavailable");
  }
}
