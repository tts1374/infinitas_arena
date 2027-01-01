import assert from "node:assert/strict";
import test from "node:test";
import { CLOSE_REASONS, ERROR_CODES, HOST_EVENT_ABSENCE_REASONS, HOST_EVENT_END_REASONS, SKIP_REASONS, SUBMISSION_STATUSES, type RatedBlockReason } from "@infinitas/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { ErrorDialog } from "../components/ErrorDialog";
import { RoomReconnectBanner } from "../components/RoomReconnectBanner";
import { describeEventRoomError, eventAbsenceReasonLabel, eventEndReasonLabel } from "../features/event/event-presentation";
import { formatCloseReasonLabel } from "../features/room/presentation-shared";
import { listLobby } from "../services/worker-api-client";
import { roomStore } from "../stores/room-store";
import { i18n, translate, type MessageKey } from "./index";
import { locales } from "./locale";
import {
  eventErrorKey, httpErrorKey, httpFailure, noticeKey, noticeValues, ratedBlockReasonKey, roomActionDialog,
  roomClosedDialog, roomErrorDialog, roomJoinDialog, skipReasonKey, type RoomDialogState,
} from "./notices";

const joinCodes = [
  "CLIENT_VERSION_UNSUPPORTED", "SOURCE_DEPRECATED", "ROOM_FULL", "INVALID_STATE", "JOIN_CODE_INVALID",
  "ROOM_CLOSED", "ROOM_STATE_LOST", "INVALID_JOIN_PAYLOAD", "PLAYER_ALREADY_CONNECTED", "REJOIN_WINDOW_EXPIRED",
  "ROOM_JOIN_LOCKED", "ROOM_KIND_CONFLICT", "ROOM_JOIN_REJECTED", "NOT_FOUND",
] as const;
const startCodes = [
  "START_REQUIRES_MIN_PLAYERS", "NOT_ALL_PLAYERS_READY", "PREVIOUS_MATCH_NOT_CLEARED", "BPL_REQUIRES_TWO_PLAYERS",
  "AUTO_MATCH_ROOM_LOCKED", "INVALID_STATE",
] as const;
const pickCodes = ["PLAYER_ALREADY_PICKED", "INVALID_PICK_CHART_KEY", "PLAYER_NOT_FOUND", "INVALID_STATE", "PICK_REJECTED"] as const;
const eventCodes = [
  "ROOM_STATE_LOST", "EVENT_CLEANED_UP", "EVENT_ENDED", "STORAGE_FAILURE", "HISTORY_SAVE_FAILED", "STALE_SOCKET",
  "EVENT_JOIN_REJECTED", "NORMAL_ROOM_ACTIVE", "EVENT_JOIN_REQUIRED", "ROOM_FULL", "SOURCE_REQUIRED", "SOURCE_DEPRECATED",
  "PLAYER_KICKED", "TOURNAMENT_ALREADY_STARTED", "HOST_EVENT_ACCEPT_NEW_DISABLED", "HOST_DISCONNECTED",
  "CHART_NOT_AVAILABLE_TO_ALL", "SELECTION_CHANGED", "NO_ELIGIBLE_PLAYERS", "START_REQUIRES_ELIGIBLE_PLAYER",
  "START_REQUIRES_MIN_PLAYERS", "ROUND_ALREADY_CONFIRMED", "RESULT_KEY_MISMATCH", "INVALID_METRIC", "ROUND_LOCKED",
  "INVALID_ROUND", "EVENT_MISMATCH", "ROOM_MISMATCH", "PROTOCOL_MISMATCH", "IDEMPOTENCY_CONFLICT", "ACTION_REJECTED",
  "INVALID_ACTION", "NOT_HOST", "HOST_MUST_END_EVENT", "HOST_CANNOT_KICK_SELF", "ACTIVE_END_REQUIRES_CONFIRMATION",
  "NOT_PARTICIPANT", "NOT_ELIGIBLE", "ALREADY_JOINED", "INVALID_MESSAGE", "RECONNECTING", "SEND_FAILED", "TRANSPORT_ERROR",
  "CLIENT_VERSION_UNSUPPORTED", "INVALID_JOIN_PAYLOAD", "ROOM_KIND_CONFLICT", "INVALID_STATE",
] as const;
const httpCodes = [
  "BAD_REQUEST", "NOT_FOUND", "METHOD_NOT_ALLOWED", "VALIDATION_ERROR", "RATE_LIMITED", "DESTINATION_ERROR",
  "CONFIG_ERROR", "INTERNAL_ERROR",
] as const;
const ratedReasons = {
  private_room: true,
  missing_submission: true,
  mismatch_observed_key: true,
  incomplete_match: true,
  skip_occurred: true,
  timeout_occurred: true,
  force_advanced: true,
  result_conflict: true,
} satisfies Record<RatedBlockReason, true>;
const statusKeys = { PLAYED: "match.resultConfirmed", SKIPPED: "match.skipped", TIMEOUT: "match.timedOut" } as const;

function assertKey(key: MessageKey) {
  assert.notEqual(key, "notice.unknown");
  for (const locale of locales) {
    const value = i18n.getResource(locale, "translation", key);
    assert.ok(typeof value === "string" && value.trim(), `${locale}: ${key}`);
  }
}

test("every inventoried error and status reason has guidance or a label in ja, en and ko", async (t) => {
  t.after(() => i18n.changeLanguage("ja"));
  for (const dialog of [
    ...ERROR_CODES.map((code) => roomErrorDialog(code)),
    ...joinCodes.map((code) => roomJoinDialog(code, false)),
    ...CLOSE_REASONS.map((code) => roomClosedDialog(code)),
    ...startCodes.map((code) => roomActionDialog("start", code)),
    ...pickCodes.map((code) => roomActionDialog("pick", code)),
    ...["RECONNECT_TIMEOUT", "ROOM_EXPIRED", "ROOM_STATE_CHANGED", "RECREATE_FAILED", "SEND_FAILED", "TRANSPORT_ERROR"]
      .map((code) => roomErrorDialog(code)),
  ]) {
    assertKey(dialog.titleKey);
    assertKey(dialog.descriptionKey);
  }
  for (const code of eventCodes) assertKey(eventErrorKey(code));
  for (const code of httpCodes) assertKey(httpErrorKey(code));
  for (const code of Object.keys(ratedReasons)) assertKey(ratedBlockReasonKey(code));
  for (const code of SKIP_REASONS) {
    assert.equal(skipReasonKey(code), `skipNotice.${code}`);
    assertKey(skipReasonKey(code));
  }
  for (const status of SUBMISSION_STATUSES) assertKey(statusKeys[status]);
  assertKey(noticeKey("room", "RECONNECTING"));
  assertKey("source.unresolvedCode");
  for (const locale of locales) {
    await i18n.changeLanguage(locale);
    for (const code of CLOSE_REASONS) assert.notEqual(formatCloseReasonLabel(code), formatCloseReasonLabel("UNKNOWN"));
    for (const code of HOST_EVENT_END_REASONS) assert.notEqual(eventEndReasonLabel(code), eventEndReasonLabel("UNKNOWN"));
    for (const code of [...HOST_EVENT_ABSENCE_REASONS, "DISCONNECTED"]) {
      assert.notEqual(eventAbsenceReasonLabel(code), eventAbsenceReasonLabel("UNKNOWN"));
    }
  }
});

test("dialog data can be reused across language changes while details start closed", async (t) => {
  t.after(() => i18n.changeLanguage("ja"));
  const raw = "このバージョンはサポート対象外です。v2.13.4 以上に更新してください。";
  const unknown = "FUTURE_FAILURE";
  const unknownDetail = "Worker said: C:\\fixture\\internal.json";
  t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { code: "RATE_LIMITED", message: raw },
  }, { status: 429 }));
  const failure = await listLobby("https://example.com").then(
    () => assert.fail("Expected the API request to fail."),
    (error: unknown) => httpFailure(error, "settings.feedbackFailed"),
  );
  const cases = [
    [roomJoinDialog("ROOM_FULL", false), [/空きのあるルーム/, /open spot/, /자리가 있는 방/]],
    [roomJoinDialog("NOT_FOUND", false), [/ルームが見つかりません/, /room was not found/, /방을 찾을 수 없습니다/]],
    [roomClosedDialog("READY_CHECK_TTL_EXPIRED"), [/有効期限/, /Room expired/, /유효기간/]],
    [roomJoinDialog(`CLIENT_VERSION_UNSUPPORTED: ${raw}`, false), [/v2\.13\.4 以上/, /v2\.13\.4 or later/, /\(v2\.13\.4\) 이상/]],
    [roomErrorDialog("RECONNECT_TIMEOUT"), [/再試行/, /Try again/, /다시 시도/]],
    [roomErrorDialog("SOURCE_UNAVAILABLE", { playing: true }), [/連携ツール.*SKIP/, /Score Tracker.*SKIP/, /스코어 트래커.*SKIP/]],
    [roomErrorDialog(unknown, { detail: unknownDetail }), [/時間をおいて/, /Wait a moment/, /잠시 후/]],
  ] as const satisfies readonly (readonly [RoomDialogState, readonly RegExp[]])[];
  for (const [index, locale] of locales.entries()) {
    await i18n.changeLanguage(locale);
    for (const [dialog, expected] of cases) {
      const markup = renderToStaticMarkup(<ErrorDialog dialog={dialog} onClose={() => {}} />);
      const [body, details] = markup.split("<details>");
      assert.ok(body && details);
      assert.match(body, expected[index]!);
      assert.ok(!body.includes(raw) && !body.includes(unknown) && !body.includes(unknownDetail));
      assert.ok(details.includes(translate("glossary.technicalDetails")));
      if (dialog.technicalDetail) assert.ok(details.includes(dialog.technicalDetail));
    }
    const noVersion = roomJoinDialog("CLIENT_VERSION_UNSUPPORTED: 古いクライアントです", false);
    assert.doesNotMatch(translate(noVersion.descriptionKey, noVersion.values), /\{\{/);
    assert.equal(roomJoinDialog(null, false).descriptionKey, "notice.unknown");
    assert.equal(failure.messageKey, "httpNotice.RATE_LIMITED");
    assert.equal(failure.detail, `HTTP 429\nRATE_LIMITED\n${raw}`);
    assert.ok(!translate(failure.messageKey, noticeValues(translate)).includes(raw));
    const eventError = describeEventRoomError(unknown, raw);
    assert.equal(eventError.guidance, translate("notice.unknown"));
    assert.equal(eventError.details, `${unknown}\n${raw}`);
  }
});

test("the reconnect banner translates the existing attempt and remaining time", async (t) => {
  const previous = roomStore.getState();
  t.after(async () => {
    roomStore.setState(previous);
    await i18n.changeLanguage("ja");
  });
  const now = 100_000;
  t.mock.method(Date, "now", () => now);
  roomStore.setState({ ...previous, reconnecting: { attempt: 2, deadlineAtMs: now + 23_000 } });
  const words = [/再接続.*残り 23 秒（2回目）/, /Reconnecting.*23 s left \(attempt 2\)/, /재접속.*23초 \(2회차\)/];
  for (const [index, locale] of locales.entries()) {
    await i18n.changeLanguage(locale);
    assert.match(renderToStaticMarkup(<RoomReconnectBanner />), words[index]!);
  }
});
