import type { JsonObject } from "../models/common";
import type { ExpectedKey } from "../models/expected-key";
import type {
  EventOverallResultEntry,
  EventRoomSnapshot,
  EventRoundResult,
} from "../models/host-event";
import type { SongUnlockSettings } from "../models/song-unlock";
import type { SourceType } from "../enums/source";
import { EVENT_MAX_PLAYERS } from "../constants/host-event";
import type { LiveScoreUpdatePayload } from "./client";

type EventLiveScoreSample = Omit<LiveScoreUpdatePayload, "round_index" | "generation" | "new_play">;

interface EventLiveScoreRound {
  round_id: string;
  generation: number;
}

export interface EventLiveScoreUpdatePayload extends EventLiveScoreRound, EventLiveScoreSample {}

export interface EventLiveScoreEntry extends EventLiveScoreSample {
  player_id: string;
  confirmed?: boolean;
  updated_at_ms: number;
}

export interface EventLiveScoreSnapshotPayload extends EventLiveScoreRound {
  server_time_ms: number;
  entries: EventLiveScoreEntry[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isLiveScoreSample(value: Record<string, unknown>): boolean {
  return isCount(value.elapsed_ms) && isCount(value.ex_score) && isCount(value.bp) &&
    (value.notes_judged === undefined || isCount(value.notes_judged)) &&
    (value.notes === undefined || (isCount(value.notes) && value.notes > 0)) &&
    (value.active === undefined || typeof value.active === "boolean") &&
    (value.valid === undefined || typeof value.valid === "boolean");
}

export function isEventLiveScoreUpdate(value: unknown): value is EventLiveScoreUpdatePayload {
  return isObject(value) && isId(value.round_id) && isCount(value.generation) && isLiveScoreSample(value);
}

export function isEventLiveScoreSnapshot(value: unknown): value is EventLiveScoreSnapshotPayload {
  return isObject(value) && isId(value.round_id) && isCount(value.generation) &&
    isCount(value.server_time_ms) && Array.isArray(value.entries) && value.entries.length <= EVENT_MAX_PLAYERS &&
    value.entries.every((entry: unknown) => isObject(entry) && isId(entry.player_id) && isLiveScoreSample(entry) &&
      isCount(entry.updated_at_ms) && entry.updated_at_ms <= (value.server_time_ms as number) &&
      (entry.confirmed === undefined || typeof entry.confirmed === "boolean")) &&
    new Set(value.entries.map((entry: EventLiveScoreEntry) => entry.player_id)).size === value.entries.length;
}

export interface EventJoinPayload {
  host_event_protocol: 2;
  client_version: string;
  join_code: string;
  display_name: string;
  source?: SourceType;
  song_unlocks?: SongUnlockSettings;
}

interface EventActionBase {
  action: string;
  request_id: string;
  generation: number;
  event_id?: string;
}

interface EventStartedActionBase extends EventActionBase {
  event_id: string;
}

interface EventRoundActionBase extends EventStartedActionBase {
  round_id: string;
}

interface EventSelectionActionBase extends EventRoundActionBase {
  selection_revision: number;
}

export interface StartEventAction extends EventActionBase {
  action: "START_EVENT";
}

export interface ConfirmPickAction extends EventStartedActionBase {
  action: "CONFIRM_PICK";
  chart_key: string;
  selection_revision: number;
}

export interface CancelPickAction extends EventSelectionActionBase {
  action: "CANCEL_PICK";
}

export interface StartEventRoundAction extends EventSelectionActionBase {
  action: "START_ROUND";
}

export interface SubmitEventResultAction extends EventRoundActionBase {
  action: "SUBMIT";
  observed_key: ExpectedKey;
  metric_value: number;
  source_meta?: JsonObject;
}

export interface SkipEventRoundAction extends EventRoundActionBase {
  action: "SKIP";
}

export interface CloseEventRoundAction extends EventRoundActionBase {
  action: "CLOSE_ROUND";
}

export interface NextEventPickAction extends EventRoundActionBase {
  action: "NEXT_PICK";
}

export interface InvalidateEventRoundAction extends EventStartedActionBase {
  action: "INVALIDATE_ROUND";
  target_round_id: string;
}

export interface KickEventPlayerAction extends EventActionBase {
  action: "KICK";
  event_id?: string;
  target_player_id: string;
}

export interface LeaveEventAction extends EventActionBase {
  action: "LEAVE";
}

export interface EndEventAction extends EventActionBase {
  action: "END_EVENT";
  event_id?: string;
  round_id?: string;
}

export interface EventStateGetAction extends EventActionBase {
  action: "STATE_GET";
  event_id?: string;
}

export interface EventResultsGetAction extends EventActionBase {
  action: "RESULTS_GET";
  event_id?: string;
  cursor?: string;
  limit?: number;
}

export type EventRoomAction =
  | StartEventAction
  | ConfirmPickAction
  | CancelPickAction
  | StartEventRoundAction
  | SubmitEventResultAction
  | SkipEventRoundAction
  | CloseEventRoundAction
  | NextEventPickAction
  | InvalidateEventRoundAction
  | KickEventPlayerAction
  | LeaveEventAction
  | EndEventAction
  | EventStateGetAction
  | EventResultsGetAction;

export interface EventJoinAcceptedPayload {
  session_role: "HOST" | "PLAYER";
  event_room_snapshot: EventRoomSnapshot;
}

export interface EventStatePayload {
  event_room_snapshot: EventRoomSnapshot;
}

export interface EventActionAckPayload {
  request_id: string;
  accepted: true;
  applied_revision: number;
  duplicate?: boolean;
}

export interface EventResultsPayload {
  // EventRoomSnapshot is authoritative for fixed_roster_player_ids/scoring_size_n;
  // this payload remains a paged projection of public results only.
  public_revision: number;
  rounds: EventRoundResult[];
  overall_results?: EventOverallResultEntry[];
  next_cursor: string | null;
  resync_required: boolean;
}

export interface EventErrorPayload {
  code: string;
  message: string;
  request_id?: string;
}
