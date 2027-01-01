import { isMessageKey, type MessageKey } from "./index";
import { httpErrorDetails, WorkerApiError } from "../services/worker-api-client";

type NoticeValues = Record<string, string | number>;

export interface RoomDialogState {
  titleKey: MessageKey;
  descriptionKey: MessageKey;
  values?: NoticeValues;
  blocking: boolean;
  code?: string;
  technicalDetail?: string;
}

export function noticeKey(
  group: "room" | "join" | "start" | "pick" | "close" | "event" | "http",
  code: unknown,
  fallback: MessageKey = "notice.unknown",
): MessageKey {
  if (typeof code !== "string") return fallback;
  const key = `${group}Notice.${code}`;
  return isMessageKey(key) ? key : fallback;
}

function roomDialog(
  code: string,
  descriptionKey: MessageKey,
  options: Partial<Omit<RoomDialogState, "code" | "descriptionKey">> = {},
): RoomDialogState {
  return { code, titleKey: "notice.unknownTitle", descriptionKey, blocking: false, ...options };
}

const roomTitles = new Map<string, MessageKey>([
  ["ROOM_FULL", "notice.fullTitle"],
  ["ROOM_NOT_FOUND", "notice.expiredTitle"],
  ["JOIN_CODE_INVALID", "notice.passcodeTitle"],
  ["NOT_HOST", "notice.hostOnlyTitle"],
  ["INVALID_STATE", "notice.invalidStateTitle"],
  ["START_REQUIRES_MIN_PLAYERS", "notice.minPlayersTitle"],
  ["RESULT_KEY_MISMATCH", "notice.chartMismatchTitle"],
  ["ROUND_ALREADY_CONFIRMED", "notice.roundConfirmedTitle"],
  ["HOST_SKIP_LOCKED", "notice.advanceLockedTitle"],
  ["ROOM_EXPIRED", "notice.expiredTitle"],
  ["ROOM_STATE_LOST", "notice.restoreTitle"],
  ["SOURCE_UNAVAILABLE", "notice.sourceTitle"],
  ["SOURCE_DEPRECATED", "notice.joinTitle"],
  ["ROOM_STATE_CHANGED", "notice.stateChangedTitle"],
  ["RECONNECT_TIMEOUT", "notice.connectTitle"],
  ["TRANSPORT_ERROR", "notice.connectTitle"],
  ["RECREATE_FAILED", "notice.recreateTitle"],
]);

export function roomErrorDialog(code: string, options: { playing?: boolean; blocking?: boolean; detail?: string } = {}): RoomDialogState {
  const descriptionKey = code === "SOURCE_UNAVAILABLE" && options.playing ? "roomNotice.sourcePlaying"
    : code === "INVALID_MESSAGE" ? "notice.invalidMessage" : noticeKey("room", code);
  return roomDialog(code, descriptionKey, {
    titleKey: roomTitles.get(code) ?? "notice.unknownTitle",
    blocking: options.blocking ?? false,
    ...(options.detail ? { technicalDetail: options.detail } : {}),
  });
}

export function roomJoinDialog(reason: unknown, hasSnapshot: boolean): RoomDialogState {
  const code = typeof reason === "string" && reason ? reason : "INVALID_MESSAGE";
  if (code === "CLIENT_VERSION_UNSUPPORTED" || code.startsWith("CLIENT_VERSION_UNSUPPORTED:")) {
    const detail = code.slice("CLIENT_VERSION_UNSUPPORTED:".length).trim();
    const version = /v(\d+\.\d+\.\d+)/.exec(detail)?.[1];
    return roomDialog("CLIENT_VERSION_UNSUPPORTED", version ? "joinNotice.minimumVersion" : "joinNotice.CLIENT_VERSION_UNSUPPORTED", {
      titleKey: "notice.versionTitle",
      ...(version ? { values: { version } } : {}),
      ...(detail ? { technicalDetail: detail } : {}),
    });
  }
  if (code === "ROOM_STATE_LOST" && hasSnapshot) return roomErrorDialog(code, { blocking: true });
  if (code === "ROOM_FULL") return roomErrorDialog(code);
  if (code === "ROOM_CLOSED") return roomDialog(code, "roomNotice.ROOM_EXPIRED", { titleKey: "notice.expiredTitle" });
  if (code === "NOT_FOUND" || code === "ROOM_NOT_FOUND") {
    return roomDialog(code, "roomNotice.ROOM_NOT_FOUND", { titleKey: "notice.joinTitle" });
  }
  return roomDialog(code, noticeKey("join", code, noticeKey("room", code)), { titleKey: "notice.joinTitle" });
}

export function roomActionDialog(group: "start" | "pick", reason: unknown): RoomDialogState {
  const code = typeof reason === "string" && reason ? reason : "INVALID_MESSAGE";
  const fallback = group === "start" && reason === "START_REQUIRES_MIN_PLAYERS"
    ? "roomNotice.START_REQUIRES_MIN_PLAYERS"
    : "notice.unknown";
  return roomDialog(code, noticeKey(group, code, fallback), {
    titleKey: group === "start" ? "notice.startTitle" : "notice.pickTitle",
  });
}

export function roomClosedDialog(reason: string): RoomDialogState {
  if (reason === "ROOM_STATE_LOST") return roomErrorDialog(reason, { blocking: true });
  if (reason === "READY_CHECK_TTL_EXPIRED" || reason === "MATCH_TTL_EXPIRED") {
    return roomErrorDialog("ROOM_EXPIRED", { blocking: true, detail: reason });
  }
  return roomDialog("ROOM_CLOSED", noticeKey("close", reason), {
    titleKey: reason === "ALL_ROUNDS_COMPLETED" ? "notice.endedTitle" : "notice.closedTitle",
    blocking: true,
    ...(reason ? { technicalDetail: reason } : {}),
  });
}

export function eventErrorKey(code: unknown): MessageKey {
  switch (code) {
    case "SOURCE_DEPRECATED": return "roomNotice.SOURCE_DEPRECATED";
    case "START_REQUIRES_ELIGIBLE_PLAYER": return "eventNotice.NO_ELIGIBLE_PLAYERS";
    case "INVALID_ACTION": return "eventNotice.ACTION_REJECTED";
    default: return noticeKey("event", code);
  }
}

export function httpErrorKey(code: unknown, fallback: MessageKey = "notice.unknown"): MessageKey {
  return code === "VALIDATION_ERROR" ? "httpNotice.BAD_REQUEST" : noticeKey("http", code, fallback);
}

export function httpFailure(error: unknown, fallback: MessageKey, validationKey?: MessageKey) {
  const detail = httpErrorDetails(error);
  const code = error instanceof WorkerApiError ? error.code : null;
  const messageKey = code === "VALIDATION_ERROR" && validationKey ? validationKey : httpErrorKey(code, fallback);
  return { messageKey, ...(detail ? { detail } : {}) };
}

export function noticeValues(t: (key: MessageKey) => string): NoticeValues {
  return { tracker: t("glossary.scoreTracker"), daken: t("glossary.dakenCounter") };
}

export function ratedBlockReasonKey(reason: string | null | undefined): MessageKey {
  const key = `ratedNotice.${reason}`;
  return isMessageKey(key) ? key : "ratedNotice.unknown";
}

export function skipReasonKey(reason: string): MessageKey {
  const key = `skipNotice.${reason}`;
  return isMessageKey(key) ? key : "match.skipped";
}
