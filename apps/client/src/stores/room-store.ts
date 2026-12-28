import {
  REJOIN_COOLDOWN_SECONDS,
  type CloseReason,
  type ClientMessagePayloadMap,
  type ClientMessageType,
  type ErrorCode,
  type LiveScoreUpdatedPayload,
  type ResultReadyPayload,
  type RoomStateSnapshot,
  type ServerMessage,
  type ServerMessagePayloadMap,
  type SkipReason,
  type SoundEffectKey,
  type SourceType,
} from "@infinitas/shared";
import { recreateRoom } from "../services/worker-api-client";
import { logE2EEvent } from "../services/e2e-observability";
import { RoomSocketClient, type SocketConnectionState } from "../services/ws-client";
import { getActiveParticipationMode } from "../services/participation-mode";
import {
  appendLiveScore, compareLiveScores, liveScoreDeadline, LIVE_SCORE_EXPIRY_MS, nextLocalLiveScore,
  type LiveScoreComparison, type LiveScoreObservation, type LiveScoreTimeline,
} from "../services/live-score-timeline";
import { createExternalStore, useExternalStore } from "./create-store";

export type RoomConnectionStatus =
  | "DISCONNECTED"
  | "CONNECTING"
  | "JOINING"
  | "CONNECTED"
  | "CLOSED"
  | "ERROR";

export interface RoomDialogState {
  title: string;
  description: string;
  blocking: boolean;
  code?: string;
  technicalDetail?: string;
}

export interface RoomStoreState {
  roomId: string | null;
  joinCode: string | null;
  connectionPlayerId: string | null;
  connectionStatus: RoomConnectionStatus;
  connectionDetail: string;
  snapshot: RoomStateSnapshot | null;
  resultReady: ResultReadyPayload | null;
  serverTimeOffsetMs: number | null;
  errorDialog: RoomDialogState | null;
  roundConfirmations: Record<number, Array<ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"]>>;
  endedRoundIndices: number[];
  eventLog: string[];
  audioEvents: RoomAudioEvent[];
  liveScoreTimelines: ReadonlyMap<string, LiveScoreTimeline>;
}

export interface RoomConnectionSettings {
  apiBaseUrl: string;
  playerId: string;
  displayName: string;
  source: SourceType;
  bitUnlockEnabled: boolean;
  djpUnlockEnabled: boolean;
  allowLeggendaria: boolean;
  ownedPackIds: number[];
}

interface RoomReconnectContext {
  connection: {
    roomId: string;
    joinCode: string | null;
  };
  settings: RoomConnectionSettings;
}

let activeClient: RoomSocketClient | null = null;
let activeMockScenarioId: string | null = null;
const requestIdsByKey = new Map<string, string>();
const DJ_NAME_PATTERN = /^[a-zA-Z0-9.\-*&!?#$]*$/;
const DJ_NAME_MAX_LENGTH = 6;
const RECONNECT_DELAY_MS = 1_200;
const RECONNECT_WINDOW_SECONDS = REJOIN_COOLDOWN_SECONDS;
const RECONNECT_MAX_ATTEMPTS = Math.ceil((RECONNECT_WINDOW_SECONDS * 1_000) / RECONNECT_DELAY_MS);
const ROOM_EXPIRED_MESSAGE = "部屋の有効期限が切れました。一覧に戻って再参加してください。";
const ROOM_STATE_CHANGED_MESSAGE = "部屋の状態が変わりました。一覧に戻ってください。";
const DEPRECATED_SOURCE_MESSAGE = "打鍵カウンタv3を連携ツールに設定してから、もう一度参加してください。";
const QUICK_CHAT_POST_MESSAGE_TYPE = "QUICK_CHAT_POST" as ClientMessageType;
let reconnectContext: RoomReconnectContext | null = null;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let reconnectDeadlineAtMs: number | null = null;
let lastSourceAvailability: boolean | null = null;

export interface MockRoomStoreState {
  scenarioId: string;
  roomId: string | null;
  joinCode: string | null;
  connectionStatus: RoomConnectionStatus;
  connectionDetail: string;
  snapshot: RoomStateSnapshot | null;
  resultReady: ResultReadyPayload | null;
  serverTimeOffsetMs?: number | null;
  errorDialog?: RoomDialogState | null;
  roundConfirmations: Record<number, Array<ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"]>>;
  endedRoundIndices: number[];
  eventLog?: string[];
  audioEvents?: RoomAudioEvent[];
}

export interface RoomAudioEvent {
  kind: SoundEffectKey;
  eventId: string;
  scheduledAt: string;
  closeReason?: CloseReason | null;
}

const emptyLiveScores: RoomStoreState["liveScoreTimelines"] = new Map();
const initialState: RoomStoreState = {
  roomId: null,
  joinCode: null,
  connectionPlayerId: null,
  connectionStatus: "DISCONNECTED",
  connectionDetail: "No active room.",
  snapshot: null,
  resultReady: null,
  serverTimeOffsetMs: null,
  errorDialog: null,
  roundConfirmations: {},
  endedRoundIndices: [],
  eventLog: [],
  audioEvents: [],
  liveScoreTimelines: emptyLiveScores,
};

const internalStore = createExternalStore<RoomStoreState>(initialState);
let liveScoreExpiryTimer: ReturnType<typeof setTimeout> | undefined;
let scheduledTimelines = emptyLiveScores;

internalStore.subscribe(() => {
  const { liveScoreTimelines } = internalStore.getState();
  if (liveScoreTimelines !== scheduledTimelines) {
    scheduledTimelines = liveScoreTimelines;
    scheduleLiveScoreExpiry();
  }
});

function scheduleLiveScoreExpiry(): void {
  clearTimeout(liveScoreExpiryTimer);
  const nowMs = performance.now();
  const deadlines = Array.from(scheduledTimelines.values(), (timeline) => liveScoreDeadline(timeline));
  const next = Math.min(...deadlines.filter((deadline) => deadline > nowMs));
  if (!Number.isFinite(next)) return;
  liveScoreExpiryTimer = setTimeout(() => {
    // Notify subscribers when an update expires even if the socket is silent.
    internalStore.setState((state) => ({ ...state }));
    scheduleLiveScoreExpiry();
  }, Math.ceil(next - nowMs));
}

function liveScoreRound(state: RoomStoreState) {
  const { snapshot } = state;
  const round = snapshot?.current_round;
  if (getActiveParticipationMode() === "HOST_EVENT" || state.connectionStatus !== "CONNECTED" ||
      snapshot?.room_state !== "PLAYING" || !round || snapshot.generation === undefined ||
      state.endedRoundIndices.includes(round.round_index)) return null;
  return { snapshot, round, generation: snapshot.generation };
}

function canTrackLiveScore(state: RoomStoreState, playerId: string): boolean {
  const context = liveScoreRound(state);
  return context !== null && context.snapshot.players.some((player) => player.player_id === playerId && player.connected) &&
    !context.round.confirmed.some((player) => player.player_id === playerId) &&
    !state.roundConfirmations[context.round.round_index]?.some((player) => player.player_id === playerId);
}

function keepSnapshotLiveScores(state: RoomStoreState, next: RoomStateSnapshot): RoomStoreState["liveScoreTimelines"] {
  const previous = state.snapshot;
  if (!previous || next.room_state !== "PLAYING" || !next.current_round ||
      next.room_id !== previous.room_id || next.generation !== previous.generation ||
      next.current_match_id !== previous.current_match_id ||
      next.current_round.round_index !== previous.current_round?.round_index ||
      next.current_round.round_started_at !== previous.current_round?.round_started_at) return emptyLiveScores;
  const entries = [...state.liveScoreTimelines].filter(([id]) =>
    next.players.some((player) => player.player_id === id && player.connected) &&
    !next.current_round?.confirmed.some((player) => player.player_id === id && player.status !== "PLAYED"));
  return entries.length === state.liveScoreTimelines.size ? state.liveScoreTimelines : new Map(entries);
}

function recordLiveScore(playerId: string, payload: LiveScoreObservation, nowMs: number, newPlay: boolean): void {
  const state = internalStore.getState();
  const current = state.liveScoreTimelines.get(playerId);
  const next = appendLiveScore(newPlay ? undefined : current, payload, nowMs, LIVE_SCORE_EXPIRY_MS, { allowTerminalCorrection: true });
  if (next === current) return;
  internalStore.setState({ ...state, liveScoreTimelines: new Map(state.liveScoreTimelines).set(playerId, next) });
}

function receiveLiveScore(message: ServerMessage<"LIVE_SCORE_UPDATED">): void {
  const state = internalStore.getState();
  const context = liveScoreRound(state);
  const payload: LiveScoreUpdatedPayload | undefined = message.payload;
  if (!context || message.room_id !== context.snapshot.room_id || !payload ||
      payload.round_index !== context.round.round_index || payload.generation !== context.generation ||
      typeof payload.player_id !== "string" || payload.player_id === state.connectionPlayerId ||
      !canTrackLiveScore(state, payload.player_id) ||
      ![payload.elapsed_ms, payload.ex_score, payload.bp, payload.notes_judged === undefined ? 0 : payload.notes_judged]
        .every((value) => Number.isInteger(value) && value >= 0) ||
      (payload.notes !== undefined && (!Number.isInteger(payload.notes) || payload.notes <= 0)) ||
      (payload.active !== undefined && typeof payload.active !== "boolean") ||
      (payload.valid !== undefined && typeof payload.valid !== "boolean") ||
      (payload.new_play !== undefined && (payload.new_play !== true || payload.valid !== true || payload.active === undefined))) return;
  recordLiveScore(payload.player_id, payload, performance.now(), payload.new_play === true);
}

export function selectLiveScoreComparison(state: RoomStoreState, opponentId: string, nowMs = performance.now()): LiveScoreComparison {
  const context = liveScoreRound(state);
  const myId = state.connectionPlayerId;
  if (!context || myId === null || opponentId === myId ||
      !canTrackLiveScore(state, myId) || !canTrackLiveScore(state, opponentId)) return { status: "waiting-for-result" };
  return compareLiveScores(state.liveScoreTimelines.get(myId), state.liveScoreTimelines.get(opponentId),
    context.snapshot.settings.win_metric, nowMs);
}

export function useRoomLiveScore(opponentId: string): LiveScoreComparison {
  return selectLiveScoreComparison(useRoomStore((state) => state), opponentId);
}

function mapSocketState(state: SocketConnectionState): RoomConnectionStatus {
  switch (state) {
    case "CONNECTING":
      return "CONNECTING";
    case "JOINING":
      return "JOINING";
    case "CONNECTED":
      return "CONNECTED";
    case "DISCONNECTED":
    default:
      return "DISCONNECTED";
  }
}

function appendEventLog(message: string): void {
  internalStore.setState((state) => ({
    ...state,
    eventLog: [message, ...state.eventLog].slice(0, 12),
  }));
}

function clearRequestIds(): void {
  requestIdsByKey.clear();
  lastSourceAvailability = null;
}

function updateServerTimeOffset(serverTime: string, receivedAtMs: number): void {
  const serverTimeMs = Date.parse(serverTime);
  if (Number.isNaN(serverTimeMs)) {
    return;
  }

  internalStore.setState((state) => ({
    ...state,
    serverTimeOffsetMs: serverTimeMs - receivedAtMs,
  }));
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function clearReconnectContext(): void {
  clearReconnectTimer();
  reconnectAttempts = 0;
  reconnectDeadlineAtMs = null;
  reconnectContext = null;
}

function resetReconnectAttempts(): void {
  clearReconnectTimer();
  reconnectAttempts = 0;
  reconnectDeadlineAtMs = null;
}

function getReconnectRemainingSeconds(nowMs: number): number {
  if (reconnectDeadlineAtMs === null) {
    return RECONNECT_WINDOW_SECONDS;
  }

  return Math.max(0, Math.ceil((reconnectDeadlineAtMs - nowMs) / 1_000));
}

function formatReconnectDetail(attempt: number, remainingSeconds: number): string {
  return `再接続を試しています... 残り${remainingSeconds}s (${attempt}回目)`;
}

function markReconnectTimeout(): void {
  clearReconnectTimer();
  reconnectAttempts = 0;
  reconnectDeadlineAtMs = null;
  appendEventLog("Reconnect window expired.");
  internalStore.setState((state) => ({
    ...state,
    connectionStatus: "ERROR",
    connectionDetail: "ルームに接続できませんでした。",
  }));
  setErrorDialog(
    "ルームに接続できませんでした",
    "再接続時間を超過しました。再試行するか、一覧に戻ってください。",
    "RECONNECT_TIMEOUT",
    true,
  );
}

function canAutoReconnect(state: RoomStoreState): boolean {
  return (
    activeMockScenarioId === null &&
    reconnectContext !== null &&
    state.snapshot !== null &&
    state.snapshot.room_state !== "CLOSED" &&
    state.connectionStatus !== "CLOSED"
  );
}

function hasReconnectInFlight(state: RoomStoreState): boolean {
  return (
    reconnectContext !== null &&
    state.snapshot !== null &&
    state.snapshot.room_state !== "CLOSED" &&
    (reconnectDeadlineAtMs !== null ||
      reconnectTimer !== null ||
      reconnectAttempts > 0 ||
      state.connectionStatus === "CONNECTING" ||
      state.connectionStatus === "JOINING")
  );
}

function getOrCreateRequestId(key: string): string {
  const existing = requestIdsByKey.get(key);
  if (existing !== undefined) {
    return existing;
  }

  const nextId = crypto.randomUUID();
  requestIdsByKey.set(key, nextId);
  return nextId;
}

function getCurrentGeneration(): number | null {
  const generation = internalStore.getState().snapshot?.generation;
  return typeof generation === "number" && Number.isInteger(generation) && generation > 0 ? generation : null;
}

function requireCurrentGeneration(): number | null {
  const generation = getCurrentGeneration();
  if (generation !== null) {
    return generation;
  }

  // Mock scenarios can omit generation in snapshots; actions are handled locally.
  if (activeMockScenarioId !== null) {
    return 1;
  }

  setErrorDialog("部屋の状態が変わりました", ROOM_STATE_CHANGED_MESSAGE, "ROOM_STATE_CHANGED", true);
  return null;
}

function pushAudioEvent(event: RoomAudioEvent): void {
  internalStore.setState((state) => ({
    ...state,
    audioEvents: [event, ...state.audioEvents].slice(0, 24),
  }));
}

function setErrorDialog(
  title: string,
  description: string,
  code?: string,
  blocking = false,
  technicalDetail?: string,
): void {
  const errorDialog: RoomDialogState = {
    title,
    description,
    blocking,
    ...(code === undefined ? {} : { code }),
    ...(technicalDetail ? { technicalDetail } : {}),
  };

  internalStore.setState((state) => ({
    ...state,
    errorDialog,
  }));
}

function upsertRoundConfirmation(payload: ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"]): void {
  internalStore.setState((state) => {
    const currentEntries = state.roundConfirmations[payload.round_index] ?? [];
    const nextEntries = currentEntries.some((entry) => entry.player_id === payload.player_id)
      ? currentEntries.map((entry) => (entry.player_id === payload.player_id ? payload : entry))
      : [...currentEntries, payload];
    const liveScoreTimelines = new Map(state.liveScoreTimelines);
    if (state.snapshot?.current_round?.round_index === payload.round_index && payload.status !== "PLAYED") {
      liveScoreTimelines.delete(payload.player_id);
    }

    return {
      ...state,
      liveScoreTimelines,
      roundConfirmations: {
        ...state.roundConfirmations,
        [payload.round_index]: nextEntries,
      },
    };
  });
}

function markRoundEnded(roundIndex: number): void {
  internalStore.setState((state) => ({
    ...state,
    liveScoreTimelines: state.snapshot?.current_round?.round_index === roundIndex ? emptyLiveScores : state.liveScoreTimelines,
    endedRoundIndices: state.endedRoundIndices.includes(roundIndex)
      ? state.endedRoundIndices
      : [...state.endedRoundIndices, roundIndex].sort((left, right) => left - right),
  }));
}

function buildSourceUnavailableDescription(roomState: RoomStateSnapshot["room_state"] | undefined): string {
  const guidance = "連携ツールの起動状態とアプリの連携設定を確認してください。";
  if (roomState === "PLAYING") {
    return `${guidance} スコアを自動提出できない場合は、対戦画面の「SKIP」ボタンでこのラウンドをスキップしてください。`;
  }

  return guidance;
}

function buildRoomStateLostDescription(): string {
  return "ルームを終了しました。対戦の途中結果は、この端末に保存された対戦記録を確認してください。";
}

function startMatchRejectMessage(reason: string): string {
  switch (reason) {
    case "START_REQUIRES_MIN_PLAYERS":
      return "対戦には2人以上必要です。参加者がそろってから開始してください。";
    case "NOT_ALL_PLAYERS_READY":
      return "全員がREADYになってから対戦を開始してください。";
    case "PREVIOUS_MATCH_NOT_CLEARED":
      return "前の対戦の終了処理が終わってから開始してください。";
    case "BPL_REQUIRES_TWO_PLAYERS":
      return "BPLの対戦は2人で開始できます。参加人数を確認してください。";
    case "AUTO_MATCH_ROOM_LOCKED":
      return "自動マッチングの準備が整うと対戦が始まります。開始までお待ちください。";
    case "INVALID_STATE":
      return "ルームのロビーへ戻ってから新しい対戦を開始してください。";
    default:
      return "参加人数とREADYの状態を確認して、もう一度お試しください。";
  }
}

function pickRejectMessage(reason: string): string {
  switch (reason) {
    case "PLAYER_ALREADY_PICKED":
      return "選曲は確定済みです。他の参加者の選曲が終わるまでお待ちください。";
    case "INVALID_PICK_CHART_KEY":
      return "選んだ譜面は指定できません。候補から別の譜面を選んでください。";
    case "PLAYER_NOT_FOUND":
      return "ルームに参加してから選曲してください。";
    default:
      return "ルームの選曲状況を確認し、選曲できる場合はもう一度お試しください。";
  }
}

function roomClosedDialog(reason: CloseReason): {
  title: string;
  description: string;
} {
  switch (reason) {
    case "ALL_ROUNDS_COMPLETED":
      return {
        title: "対戦が終了しました",
        description: "全ラウンドが完了したため、ルームを終了しました。",
      };
    case "MATCH_TTL_EXPIRED":
      return {
        title: "ルームの有効期限が切れました",
        description: ROOM_EXPIRED_MESSAGE,
      };
    case "READY_CHECK_TTL_EXPIRED":
      return {
        title: "ルームの有効期限が切れました",
        description: ROOM_EXPIRED_MESSAGE,
      };
    case "HOST_DISCONNECTED":
      return {
        title: "ルームが終了しました",
        description: "ホストとの接続が切れたため、ルームを終了しました。",
      };
    case "HOST_ABORTED":
      return {
        title: "ルームが終了しました",
        description: "ホストが対戦を中断したため、ルームを終了しました。",
      };
    case "PICKING_ABORTED":
      return {
        title: "ルームが終了しました",
        description: "選曲フェーズが中断されたため、ルームを終了しました。",
      };
    case "FORCE_CLOSED":
      return {
        title: "ルームが終了しました",
        description: "ルームが強制的に終了されました。",
      };
    case "ROOM_STATE_LOST":
      return {
        title: "ルームの状態を復元できませんでした",
        description: buildRoomStateLostDescription(),
      };
    default:
      return {
        title: "ルームが終了しました",
        description: "ルームが終了しました。",
      };
  }
}

function joinRejectDialog(reason: string, hasSnapshot: boolean): Omit<RoomDialogState, "blocking"> & { blocking?: boolean } {
  const unsupportedVersionPrefix = "CLIENT_VERSION_UNSUPPORTED:";
  if (reason === "CLIENT_VERSION_UNSUPPORTED" || reason.startsWith(unsupportedVersionPrefix)) {
    const message = reason.slice(unsupportedVersionPrefix.length).trim();
    const requiredVersion = /v\d+\.\d+\.\d+(?= 以上)/.exec(message)?.[0];
    return {
      title: "アップデートが必要です",
      description: `アプリを${requiredVersion ? `${requiredVersion}以上` : "最新版"}に更新してから、ルームへ入り直してください。`,
      code: "CLIENT_VERSION_UNSUPPORTED",
      ...(message ? { technicalDetail: message } : {}),
    };
  }

  switch (reason) {
    case "SOURCE_DEPRECATED":
      return {
        title: "参加できません",
        description: DEPRECATED_SOURCE_MESSAGE,
        code: reason,
      };
    case "ROOM_FULL":
      return {
        title: "参加できません",
        description: "部屋が満員でした",
      };
    case "INVALID_STATE":
      return {
        title: "参加できません",
        description: "対戦開始済みでした",
      };
    case "JOIN_CODE_INVALID":
      return {
        title: "参加できません",
        description: "合言葉が一致しませんでした",
      };
    case "ROOM_CLOSED":
      return {
        title: "参加できません",
        description: ROOM_EXPIRED_MESSAGE,
      };
    case "ROOM_STATE_LOST":
      if (!hasSnapshot) {
        return {
          title: "参加できません",
          description: "ルームの状態を復元できませんでした。ロビー一覧に戻り、別のルームを選ぶか作成してください。",
          code: reason,
        };
      }

      return {
        title: "ルームの状態を復元できませんでした",
        description: buildRoomStateLostDescription(),
        code: reason,
        blocking: true,
      };
    default:
      return {
        title: "ルームに参加できませんでした",
        description: "ロビー一覧に戻り、ルームの状況を確認してからもう一度お試しください。",
        technicalDetail: reason,
      };
  }
}

function closeCurrentClient(sendLeaveMessage: boolean): void {
  const client = activeClient;
  activeClient = null;
  client?.disconnect(sendLeaveMessage);
}

function roomErrorFromCode(code: ErrorCode, roomState: RoomStateSnapshot["room_state"] | undefined): Pick<RoomDialogState, "title" | "description"> {
  switch (code) {
    case "ROOM_FULL":
      return { title: "ルームが満員です", description: "ロビー一覧に戻り、空きのあるルームを選んでください。" };
    case "JOIN_CODE_INVALID":
      return { title: "合言葉が一致しません", description: "ホストに合言葉を確認して、もう一度入力してください。" };
    case "NOT_HOST":
      return { title: "ホスト専用の操作です", description: "ルームのホストに操作を依頼してください。" };
    case "INVALID_STATE":
      return { title: "現在の対戦状況では操作できません", description: "ルームの進行状況を確認してください。" };
    case "START_REQUIRES_MIN_PLAYERS":
      return { title: "参加人数が足りません", description: startMatchRejectMessage(code) };
    case "RESULT_KEY_MISMATCH":
      return { title: "対戦譜面とリザルトが一致しません", description: "現在のラウンドで指定されている譜面を確認してください。" };
    case "ROUND_ALREADY_CONFIRMED":
      return { title: "ラウンドの結果は確定済みです", description: "対戦画面で現在の進行状況を確認してください。" };
    case "HOST_SKIP_LOCKED":
      return { title: "強制進行はまだできません", description: "強制進行ボタンが有効になるまでお待ちください。" };
    case "ROOM_STATE_LOST":
      return { title: "ルームの状態を復元できませんでした", description: buildRoomStateLostDescription() };
    case "SOURCE_UNAVAILABLE":
      return { title: "連携ツールを利用できません", description: buildSourceUnavailableDescription(roomState) };
    default:
      return { title: "ルームで操作を完了できませんでした", description: "ルームの進行状況を確認してから、もう一度お試しください。" };
  }
}

function formatEvent(message: ServerMessage): string | null {
  switch (message.type) {
    case "READY_STATUS_CHANGED": {
      const payload = message.payload as ServerMessagePayloadMap["READY_STATUS_CHANGED"];
      return `${payload.player_id} ready=${String(payload.ready)}.`;
    }
    case "PICK_ACCEPTED": {
      const payload = message.payload as ServerMessagePayloadMap["PICK_ACCEPTED"];
      return `${payload.player_id} picked ${payload.pick_chart_key}.`;
    }
    case "PICK_FROZEN": {
      const payload = message.payload as ServerMessagePayloadMap["PICK_FROZEN"];
      return `Frozen ${payload.frozen_rounds.length} rounds.`;
    }
    case "ROUND_BEGIN": {
      const payload = message.payload as ServerMessagePayloadMap["ROUND_BEGIN"];
      return `Round ${payload.round_index + 1} started.`;
    }
    case "PLAYER_ROUND_CONFIRMED": {
      const payload = message.payload as ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"];
      return `${payload.player_id} confirmed ${payload.status}.`;
    }
    case "ROUND_ENDED": {
      const payload = message.payload as ServerMessagePayloadMap["ROUND_ENDED"];
      return `Round ${payload.round_index + 1} ended.`;
    }
    case "FORCE_ADVANCE_APPLIED": {
      const payload = message.payload as ServerMessagePayloadMap["FORCE_ADVANCE_APPLIED"];
      return `Force advance applied to ${payload.timed_out_players.length} player(s).`;
    }
    case "RESULT_READY":
      return "Result summary ready.";
    case "ROOM_CLOSED": {
      const payload = message.payload as ServerMessagePayloadMap["ROOM_CLOSED"];
      return `Room closed: ${payload.close_reason}.`;
    }
    case "ROOM_NOTIFICATION": {
      const payload = message.payload as ServerMessagePayloadMap["ROOM_NOTIFICATION"];
      return `Notification: ${payload.kind}.`;
    }
    default:
      return null;
  }
}

function updateClosedSnapshot(closeReason: CloseReason, closedAt: string, resultReady: boolean): void {
  internalStore.setState((state) => ({
    ...state,
    liveScoreTimelines: emptyLiveScores,
    snapshot:
      state.snapshot === null
        ? null
        : {
            ...state.snapshot,
            room_state: "CLOSED",
            closed_at: closedAt,
            close_reason: closeReason,
            result_ready: resultReady,
          },
  }));
}

function startSocketConnection(
  connection: { roomId: string; joinCode: string | null },
  settings: RoomConnectionSettings,
  resetState: boolean,
): boolean {
  const displayNameError = validateDisplayName(settings.displayName);
  if (displayNameError !== null) {
    setErrorDialog("DJ NAMEを確認してください", displayNameError);
    return false;
  }
  const trimmedDisplayName = settings.displayName.trim();

  closeCurrentClient(false);
  activeMockScenarioId = null;

  if (resetState) {
    clearRequestIds();
    internalStore.setState({
      ...initialState,
      roomId: connection.roomId,
      joinCode: connection.joinCode,
      connectionPlayerId: settings.playerId,
      connectionStatus: "CONNECTING",
      connectionDetail: `Opening room ${connection.roomId}.`,
    });
  } else {
    const remainingSeconds = getReconnectRemainingSeconds(Date.now());
    internalStore.setState((state) => ({
      ...state,
      roomId: connection.roomId,
      joinCode: connection.joinCode,
      connectionPlayerId: settings.playerId,
      connectionStatus: "CONNECTING",
      connectionDetail: formatReconnectDetail(Math.max(reconnectAttempts, 1), remainingSeconds),
    }));
  }

  const client = new RoomSocketClient({
    apiBaseUrl: settings.apiBaseUrl,
    roomId: connection.roomId,
    playerId: settings.playerId,
    displayName: trimmedDisplayName,
    source: settings.source,
    bitUnlockEnabled: settings.bitUnlockEnabled,
    djpUnlockEnabled: settings.djpUnlockEnabled,
    allowLeggendaria: settings.allowLeggendaria,
    ownedPackIds: settings.ownedPackIds,
    joinCode: connection.joinCode,
    getCurrentGeneration,
    onMessage(message) {
      handleServerMessage(client, message);
    },
    onStateChange(state, detail) {
      if (activeClient !== client) {
        return;
      }

      if (state === "CONNECTED") {
        const completedReconnectAttempt = reconnectAttempts;
        resetReconnectAttempts();
        void logE2EEvent("websocket_connected", {
          roomId: connection.roomId,
          detail,
        });
        if (completedReconnectAttempt > 0) {
          void logE2EEvent("reconnect_succeeded", {
            roomId: connection.roomId,
            attempt: completedReconnectAttempt,
          });
        }
      }

      internalStore.setState((currentState) => ({
        ...currentState,
        connectionStatus:
          currentState.connectionStatus === "CLOSED" ? currentState.connectionStatus : mapSocketState(state),
        connectionDetail: detail,
        liveScoreTimelines: state === "CONNECTED" ? currentState.liveScoreTimelines : emptyLiveScores,
      }));
    },
    onError(error) {
      if (activeClient !== client) {
        return;
      }

      internalStore.setState((state) => ({
        ...state,
        connectionStatus: "ERROR",
        connectionDetail: error.message,
        liveScoreTimelines: emptyLiveScores,
      }));
    },
    onClose(event) {
      if (activeClient !== client) {
        return;
      }

      activeClient = null;
      const stateBeforeClose = internalStore.getState();
      const shouldAutoReconnect = event.code !== 1000 && canAutoReconnect(stateBeforeClose);
      internalStore.setState((state) => ({
        ...state,
        connectionStatus:
          state.connectionStatus === "CLOSED"
            ? "CLOSED"
            : shouldAutoReconnect
              ? "DISCONNECTED"
              : event.code === 1000
                ? "DISCONNECTED"
                : "ERROR",
        connectionDetail:
          state.connectionStatus === "CLOSED"
            ? state.connectionDetail
            : event.reason || `Socket closed (${event.code}).`,
      }));

      if (shouldAutoReconnect) {
        scheduleReconnect();
      } else {
        resetReconnectAttempts();
      }
    },
  });

  activeClient = client;

  try {
    client.connect();
    return true;
  } catch (error) {
    activeClient = null;
    internalStore.setState((state) => ({
      ...state,
      connectionStatus: "ERROR",
      connectionDetail: error instanceof Error ? error.message : "Failed to connect.",
    }));
    if (resetState) {
      setErrorDialog(
        "ルームに接続できませんでした",
        "ネットワーク接続を確認して、もう一度お試しください。",
        undefined,
        false,
        error instanceof Error ? error.message : undefined,
      );
    }
    return false;
  }
}

function scheduleReconnect(): void {
  const state = internalStore.getState();
  if (!canAutoReconnect(state)) {
    return;
  }

  const nowMs = Date.now();
  if (reconnectDeadlineAtMs === null) {
    reconnectDeadlineAtMs = nowMs + RECONNECT_WINDOW_SECONDS * 1_000;
  }

  const remainingMs = reconnectDeadlineAtMs - nowMs;
  if (remainingMs <= 0) {
    markReconnectTimeout();
    return;
  }

  if (reconnectAttempts >= RECONNECT_MAX_ATTEMPTS) {
    markReconnectTimeout();
    return;
  }

  reconnectAttempts += 1;
  const attempt = reconnectAttempts;
  const remainingSeconds = getReconnectRemainingSeconds(nowMs);
  void logE2EEvent("reconnect_started", {
    roomId: reconnectContext?.connection.roomId ?? null,
    attempt,
    remainingSeconds,
    maxAttempts: RECONNECT_MAX_ATTEMPTS,
  });
  appendEventLog(`Connection lost. Reconnecting (${remainingSeconds}s left, attempt ${attempt}/${RECONNECT_MAX_ATTEMPTS}).`);
  internalStore.setState((currentState) => ({
    ...currentState,
    connectionStatus: "CONNECTING",
    connectionDetail: formatReconnectDetail(attempt, remainingSeconds),
  }));

  clearReconnectTimer();
  const retryDelayMs = Math.min(RECONNECT_DELAY_MS, Math.max(100, remainingMs));
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    const context = reconnectContext;
    if (context === null || activeClient !== null) {
      return;
    }

    const connected = startSocketConnection(context.connection, context.settings, false);
    if (!connected) {
      scheduleReconnect();
    }
  }, retryDelayMs);
}

function handleServerMessage(client: RoomSocketClient, message: ServerMessage): void {
  if (activeClient !== client) {
    return;
  }
  if (message.type === "LIVE_SCORE_UPDATED") {
    receiveLiveScore(message as ServerMessage<"LIVE_SCORE_UPDATED">);
    return;
  }
  updateServerTimeOffset(message.server_time, Date.now());
  void logE2EEvent("websocket_message_received", {
    messageType: message.type,
  });

  const eventMessage = formatEvent(message);
  if (eventMessage) {
    appendEventLog(eventMessage);
  }

  switch (message.type) {
    case "ROOM_JOIN_ACCEPTED":
    case "ROOM_UPDATED":
    case "STATE_SNAPSHOT": {
      const payload = message.payload as { room_state_snapshot: RoomStateSnapshot };
      const previousSnapshot = internalStore.getState().snapshot;
      const previousMatchId = previousSnapshot?.current_match_id ?? previousSnapshot?.room_id ?? null;
      const nextMatchId = payload.room_state_snapshot.current_match_id ?? payload.room_state_snapshot.room_id;
      const enteredFirstRoundPlaying =
        payload.room_state_snapshot.room_state === "PLAYING" &&
        payload.room_state_snapshot.current_round?.round_index === 0 &&
        (
          previousSnapshot === null ||
          previousSnapshot.room_id !== payload.room_state_snapshot.room_id ||
          previousSnapshot.room_state !== "PLAYING" ||
          previousSnapshot.current_round?.round_index !== 0 ||
          previousSnapshot.current_round?.round_started_at !== payload.room_state_snapshot.current_round.round_started_at
        );
      const startedNewMatchFromResult =
        previousSnapshot !== null &&
        previousSnapshot.room_id === payload.room_state_snapshot.room_id &&
        previousSnapshot.room_state === "RESULT" &&
        (payload.room_state_snapshot.room_state === "PICKING" || enteredFirstRoundPlaying);
      const startedNewMatchByMatchId =
        previousSnapshot !== null &&
        previousSnapshot.room_id === payload.room_state_snapshot.room_id &&
        previousMatchId !== null &&
        previousMatchId !== nextMatchId;
      const startedAutoMatchPicking =
        previousSnapshot !== null &&
        previousSnapshot.room_id === payload.room_state_snapshot.room_id &&
        previousSnapshot.room_state === "LOBBY" &&
        payload.room_state_snapshot.room_state === "PICKING" &&
        payload.room_state_snapshot.settings.auto_match === true;
      if (message.type === "ROOM_JOIN_ACCEPTED") {
        void logE2EEvent("room_join_succeeded", {
          roomId: payload.room_state_snapshot.room_id,
          playerCount: payload.room_state_snapshot.players.length,
        });
      }
      const shouldResetRoundHistory =
        startedNewMatchFromResult ||
        startedNewMatchByMatchId ||
        (
          payload.room_state_snapshot.room_state === "LOBBY" &&
          payload.room_state_snapshot.current_round === null &&
          payload.room_state_snapshot.picks.length === 0 &&
          payload.room_state_snapshot.frozen_rounds.length === 0 &&
          !payload.room_state_snapshot.result_ready
        );
      if (
        payload.room_state_snapshot.room_state === "CLOSED" &&
        previousSnapshot?.room_state !== "CLOSED"
      ) {
        appendEventLog(`Room closed: ${payload.room_state_snapshot.close_reason ?? "CLOSED"}.`);
      }
      if (startedAutoMatchPicking) {
        pushAudioEvent({
          kind: "round_intro",
          eventId: `auto_match_picking_start:${payload.room_state_snapshot.room_id}:${nextMatchId}:${payload.room_state_snapshot.generation ?? "na"}`,
          scheduledAt: new Date().toISOString(),
        });
      }

      // Authoritative snapshots mark the end of a request cycle, so stale request_ids
      // must not leak into later rounds or rematches.
      clearRequestIds();

      internalStore.setState((state) => ({
        ...state,
        snapshot: payload.room_state_snapshot,
        liveScoreTimelines: keepSnapshotLiveScores(state, payload.room_state_snapshot),
        resultReady:
          payload.room_state_snapshot.result_ready && !shouldResetRoundHistory
            ? state.resultReady
            : null,
        roundConfirmations: shouldResetRoundHistory ? {} : state.roundConfirmations,
        endedRoundIndices: shouldResetRoundHistory ? [] : state.endedRoundIndices,
        roomId: payload.room_state_snapshot.room_id,
        connectionStatus: "CONNECTED",
        connectionDetail: `Connected to ${payload.room_state_snapshot.room_state}.`,
      }));
      if (previousSnapshot?.room_state !== payload.room_state_snapshot.room_state) {
        void logE2EEvent("state_changed", {
          roomId: payload.room_state_snapshot.room_id,
          previousState: previousSnapshot?.room_state ?? null,
          nextState: payload.room_state_snapshot.room_state,
        });
      }
      return;
    }
    case "ROOM_NOTIFICATION": {
      const payload = message.payload as ServerMessagePayloadMap["ROOM_NOTIFICATION"];
      pushAudioEvent({
        kind: payload.kind,
        eventId: payload.event_id,
        scheduledAt: payload.scheduled_at,
      });
      return;
    }
    case "ROOM_JOIN_REJECTED": {
      const payload = message.payload as ServerMessagePayloadMap["ROOM_JOIN_REJECTED"];
      const currentState = internalStore.getState();
      if (payload.reason === "PLAYER_ALREADY_CONNECTED" && canAutoReconnect(currentState)) {
        closeCurrentClient(false);
        appendEventLog("Join rejected: PLAYER_ALREADY_CONNECTED. Retrying...");
        scheduleReconnect();
        return;
      }

      const { snapshot } = currentState;
      const dialog = joinRejectDialog(payload.reason, snapshot !== null);
      clearReconnectContext();
      closeCurrentClient(false);
      internalStore.setState((state) => ({
        ...state,
        connectionStatus: dialog.blocking ? "CLOSED" : "ERROR",
        connectionDetail: dialog.description,
      }));
      setErrorDialog(dialog.title, dialog.description, dialog.code, dialog.blocking ?? false, dialog.technicalDetail);
      return;
    }
    case "START_MATCH_REJECTED": {
      const payload = message.payload as ServerMessagePayloadMap["START_MATCH_REJECTED"];
      setErrorDialog("対戦を開始できませんでした", startMatchRejectMessage(payload.reason), payload.reason);
      return;
    }
    case "PLAYER_ROUND_CONFIRMED": {
      const payload = message.payload as ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"];
      upsertRoundConfirmation(payload);
      return;
    }
    case "ROUND_ENDED": {
      const payload = message.payload as ServerMessagePayloadMap["ROUND_ENDED"];
      markRoundEnded(payload.round_index);
      return;
    }
    case "PICK_REJECTED": {
      const payload = message.payload as ServerMessagePayloadMap["PICK_REJECTED"];
      setErrorDialog("選曲を確定できませんでした", pickRejectMessage(payload.reason), payload.reason);
      return;
    }
    case "RESULT_READY": {
      const payload = message.payload as ResultReadyPayload;
      internalStore.setState((state) => ({
        ...state,
        resultReady: payload,
        liveScoreTimelines: emptyLiveScores,
      }));
      void logE2EEvent("result_received", {
        roomId: internalStore.getState().roomId,
      });
      return;
    }
    case "ROOM_CLOSED": {
      const payload = message.payload as ServerMessagePayloadMap["ROOM_CLOSED"];
      const closedDialog = roomClosedDialog(payload.close_reason);
      const isExpiredCloseReason =
        payload.close_reason === "READY_CHECK_TTL_EXPIRED" ||
        payload.close_reason === "MATCH_TTL_EXPIRED";
      clearReconnectContext();
      clearRequestIds();
      updateClosedSnapshot(payload.close_reason, payload.closed_at, payload.result_ready);
      pushAudioEvent({
        kind: "cancel",
        eventId: payload.event_id,
        scheduledAt: payload.closed_at,
        closeReason: payload.close_reason,
      });
      internalStore.setState((state) => ({
        ...state,
        connectionStatus: "CLOSED",
        connectionDetail: closedDialog.description,
      }));
      if (payload.close_reason !== "ALL_ROUNDS_COMPLETED") {
        setErrorDialog(
          closedDialog.title,
          closedDialog.description,
          isExpiredCloseReason ? "ROOM_EXPIRED" : "ROOM_CLOSED",
          true,
        );
      }
      return;
    }
    case "ERROR": {
      const payload = message.payload as ServerMessagePayloadMap["ERROR"];
      pushAudioEvent({
        kind: "error",
        eventId: `error:${message.server_time}:${payload.code}`,
        scheduledAt: message.server_time,
      });
      const snapshot = internalStore.getState().snapshot;
      const detail = payload.message.trim();
      const isRoomStateChanged =
        payload.code === "INVALID_STATE" &&
        detail === ROOM_STATE_CHANGED_MESSAGE;
      const dialog = isRoomStateChanged
        ? { title: "部屋の状態が変わりました", description: ROOM_STATE_CHANGED_MESSAGE }
        : roomErrorFromCode(payload.code, snapshot?.room_state);

      if (payload.code === "ROOM_STATE_LOST" || isRoomStateChanged) {
        clearReconnectContext();
        closeCurrentClient(false);
        if (payload.code === "ROOM_STATE_LOST") {
          updateClosedSnapshot("FORCE_CLOSED", message.server_time, internalStore.getState().resultReady !== null);
          appendEventLog("Room state lost. Showing the latest local snapshot.");
        } else {
          appendEventLog("Room generation changed. Return to lobby.");
        }
      }

      internalStore.setState((state) => ({
        ...state,
        connectionStatus:
          payload.code === "ROOM_STATE_LOST"
            ? "CLOSED"
            : isRoomStateChanged
              ? "ERROR"
              : state.connectionStatus,
        connectionDetail:
          payload.code === "ROOM_STATE_LOST"
            ? "Room state lost."
            : isRoomStateChanged
              ? ROOM_STATE_CHANGED_MESSAGE
              : state.connectionDetail,
      }));
      setErrorDialog(
        dialog.title,
        dialog.description,
        isRoomStateChanged ? "ROOM_STATE_CHANGED" : payload.code,
        payload.code === "ROOM_STATE_LOST" || payload.code === "SOURCE_UNAVAILABLE" || isRoomStateChanged,
        !isRoomStateChanged && detail.length > 0 && detail !== dialog.description ? detail : undefined,
      );
      return;
    }
    default:
      return;
  }
}

export const roomStore = {
  ...internalStore,
  hydrateMockScenario(input: MockRoomStoreState): void {
    clearReconnectContext();
    closeCurrentClient(false);
    clearRequestIds();
    activeMockScenarioId = input.scenarioId;
    internalStore.setState({
      ...initialState,
      roomId: input.roomId,
      joinCode: input.joinCode,
      connectionStatus: input.connectionStatus,
      connectionDetail: input.connectionDetail,
      snapshot: input.snapshot,
      resultReady: input.resultReady,
      serverTimeOffsetMs: input.serverTimeOffsetMs ?? null,
      errorDialog: input.errorDialog ?? null,
      roundConfirmations: input.roundConfirmations,
      endedRoundIndices: input.endedRoundIndices,
      eventLog: input.eventLog ?? [`Mock scenario: ${input.scenarioId}`],
      audioEvents: input.audioEvents ?? [],
    });
  },
  connect(
    connection: { roomId: string; joinCode?: string | null },
    settings: RoomConnectionSettings,
  ): boolean {
    if (getActiveParticipationMode() === "HOST_EVENT") {
      setErrorDialog("開催に参加中", "開催から退出してから通常対戦へ参加してください。", "PARTICIPATION_CONFLICT");
      return false;
    }
    if (settings.source !== "daken_counter_v3") {
      setErrorDialog(
        "この連携ツールでは参加できません",
        DEPRECATED_SOURCE_MESSAGE,
        "SOURCE_DEPRECATED",
      );
      return false;
    }

    const normalizedJoinCode = connection.joinCode?.trim() || null;
    reconnectContext = {
      connection: {
        roomId: connection.roomId,
        joinCode: normalizedJoinCode,
      },
      settings: {
        ...settings,
        displayName: settings.displayName.trim(),
      },
    };
    resetReconnectAttempts();
    void logE2EEvent("room_join_requested", {
      roomId: connection.roomId,
      hasJoinCode: normalizedJoinCode !== null,
      source: settings.source,
    });

    return startSocketConnection(
      {
        roomId: connection.roomId,
        joinCode: normalizedJoinCode,
      },
      settings,
      true,
    );
  },
  publishLocalLiveScore(sample: LiveScoreObservation | null, newPlay = false): boolean {
    const state = internalStore.getState();
    const context = liveScoreRound(state);
    const playerId = state.connectionPlayerId;
    if (!activeClient?.supportsLiveScore || !context || playerId === null || !canTrackLiveScore(state, playerId)) return false;
    const nowMs = performance.now();
    const previous = newPlay ? undefined : state.liveScoreTimelines.get(playerId);
    const score = nextLocalLiveScore(previous, sample, nowMs, true, { allowTerminalCorrection: true });
    if (!score) return false;
    try {
      activeClient.send("LIVE_SCORE_UPDATE", {
        ...score, round_index: context.round.round_index, generation: context.generation,
        ...(newPlay ? { new_play: true, valid: true } : {}),
      });
    } catch {
      if (score.active || newPlay) return false;
      // Display the local stop even when the transport is already unavailable.
    }
    recordLiveScore(playerId, score, nowMs, newPlay);
    return true;
  },
  leaveRoom(): void {
    clearReconnectContext();
    closeCurrentClient(true);
    clearRequestIds();
    activeMockScenarioId = null;
    internalStore.setState(initialState);
  },
  async recreateClosedRoom(settings: RoomConnectionSettings): Promise<boolean> {
    const state = internalStore.getState();
    const snapshot = state.snapshot;
    const hostPlayerId = state.connectionPlayerId;
    if (
      snapshot === null ||
      snapshot.room_state !== "CLOSED" ||
      hostPlayerId === null ||
      snapshot.host_player_id !== hostPlayerId
    ) {
      setErrorDialog("再作成できません", ROOM_STATE_CHANGED_MESSAGE, "ROOM_STATE_CHANGED", true);
      return false;
    }

    try {
      const response = await recreateRoom(settings.apiBaseUrl, {
        room_id: snapshot.room_id,
        host_player_id: hostPlayerId,
      });

      clearReconnectContext();
      closeCurrentClient(false);
      clearRequestIds();
      activeMockScenarioId = null;
      internalStore.setState((currentState) => ({
        ...currentState,
        errorDialog: null,
      }));

      return this.connect(
        {
          roomId: response.room_id,
          joinCode: response.settings.visibility === "PRIVATE" ? response.settings.join_code : null,
        },
        settings,
      );
    } catch (error) {
      setErrorDialog(
        "再作成に失敗しました",
        "ロビー一覧に戻って、新しくルームを作成してください。",
        "RECREATE_FAILED",
        false,
        error instanceof Error ? error.message : String(error),
      );
      return false;
    }
  },
  clearError(): void {
    internalStore.setState((state) => ({
      ...state,
      errorDialog: null,
    }));
  },
  retryReconnect(): boolean {
    const state = internalStore.getState();
    if (!canAutoReconnect(state) || activeClient !== null) {
      return false;
    }

    internalStore.setState((currentState) => ({
      ...currentState,
      errorDialog: null,
    }));
    reconnectAttempts = 0;
    reconnectDeadlineAtMs = null;
    scheduleReconnect();
    return true;
  },
  noteLocalEvent(message: string): void {
    if (internalStore.getState().snapshot === null) {
      return;
    }

    appendEventLog(message);
  },
  sendHeartbeatPing(): boolean {
    if (activeMockScenarioId !== null || activeClient === null) {
      return false;
    }

    try {
      activeClient.send("PING", {});
      return true;
    } catch {
      return false;
    }
  },
  reportSourceUnavailable(detail: string): void {
    const state = internalStore.getState();
    if (state.snapshot === null || state.snapshot.room_state === "CLOSED") {
      return;
    }

    const { title, description } = roomErrorFromCode("SOURCE_UNAVAILABLE", state.snapshot.room_state);
    if (
      state.errorDialog?.code === "SOURCE_UNAVAILABLE" &&
      state.errorDialog.description === description &&
      (state.errorDialog.technicalDetail ?? "") === detail
    ) {
      return;
    }

    appendEventLog(`Source unavailable: ${detail}`);
    setErrorDialog(
      title,
      description,
      "SOURCE_UNAVAILABLE",
      state.snapshot.room_state === "PLAYING",
      detail,
    );
  },
  send<TType extends ClientMessageType>(
    type: TType,
    payload: ClientMessagePayloadMap[TType],
  ): boolean {
    if (type === "READY_SET") {
      const readyPayload = payload as ClientMessagePayloadMap["READY_SET"];
      void logE2EEvent("ready_set_sent", {
        ready: readyPayload.ready,
      });
    }

    if (activeMockScenarioId !== null) {
      appendEventLog(`[mock] ${type}`);
      return true;
    }

    if (activeClient === null) {
      const state = internalStore.getState();
      if (hasReconnectInFlight(state)) {
        return false;
      }

      setErrorDialog("参加中のルームはありません", "ロビーからルームに参加してください。");
      pushAudioEvent({
        kind: "error",
        eventId: `error:local:${Date.now()}:no-active-room`,
        scheduledAt: new Date().toISOString(),
      });
      return false;
    }

    try {
      activeClient.send(type, payload);
      return true;
    } catch (error) {
      setErrorDialog(
        "ルームへの操作を送信できませんでした",
        "接続状態を確認して、もう一度お試しください。",
        undefined,
        false,
        error instanceof Error ? error.message : undefined,
      );
      pushAudioEvent({
        kind: "error",
        eventId: `error:local:${Date.now()}:send-failed`,
        scheduledAt: new Date().toISOString(),
      });
      return false;
    }
  },
  setReady(ready: boolean): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (
      snapshot === null ||
      snapshot.room_state !== "LOBBY" ||
      snapshot.settings.auto_match === true
    ) {
      return false;
    }

    const generation = requireCurrentGeneration();
    if (generation === null) {
      return false;
    }

    return this.send("READY_SET", {
      ready,
      generation,
    });
  },
  startMatch(): boolean {
    const generation = requireCurrentGeneration();
    if (generation === null) {
      return false;
    }

    return this.send("START_MATCH", {
      request_id: getOrCreateRequestId("START_MATCH"),
      generation,
    });
  },
  returnToLobby(): boolean {
    const generation = requireCurrentGeneration();
    if (generation === null) {
      return false;
    }

    return this.send("RETURN_TO_LOBBY", {
      request_id: getOrCreateRequestId("RETURN_TO_LOBBY"),
      generation,
    });
  },
  stopAutoRematch(): boolean {
    return this.send("AUTO_REMATCH_STOP", {
      request_id: getOrCreateRequestId("AUTO_REMATCH_STOP"),
    });
  },
  optOutNextMatch(): boolean {
    return this.send("AUTO_REMATCH_OPT_OUT", {
      request_id: getOrCreateRequestId("AUTO_REMATCH_OPT_OUT"),
    });
  },
  setSourceAvailability(available: boolean): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (snapshot === null || snapshot.room_state === "CLOSED") {
      lastSourceAvailability = null;
      return false;
    }

    if (lastSourceAvailability === available) {
      return false;
    }

    const sent = this.send("SOURCE_STATUS_SET", {
      request_id: `SOURCE_STATUS_SET:${available ? "1" : "0"}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      available,
    });
    if (sent) {
      lastSourceAvailability = available;
    }
    return sent;
  },
  submitPick(pickChartKey: string): boolean {
    return this.send("PICK_SUBMIT", {
      request_id: getOrCreateRequestId(`PICK_SUBMIT:${pickChartKey}`),
      pick_chart_key: pickChartKey,
    });
  },
  sendQuickChat(input: { phraseIds: string[]; message: string }): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (
      snapshot === null ||
      (snapshot.room_state !== "LOBBY" && snapshot.room_state !== "PICKING")
    ) {
      return false;
    }

    const requestId = `QUICK_CHAT_POST:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    return this.send(QUICK_CHAT_POST_MESSAGE_TYPE, {
      request_id: requestId,
      phrase_ids: input.phraseIds,
    } as ClientMessagePayloadMap[ClientMessageType]);
  },
  submitResult(input: {
    round_index: number;
    observed_key: ClientMessagePayloadMap["RESULT_SUBMIT"]["observed_key"];
    metric_value: number;
    source_meta?: ClientMessagePayloadMap["RESULT_SUBMIT"]["source_meta"];
  }): boolean {
    const generation = requireCurrentGeneration();
    if (generation === null) {
      return false;
    }

    const requestKey =
      `RESULT_SUBMIT:${input.round_index}:${input.metric_value}:` +
      `${input.observed_key.play_style}:${input.observed_key.difficulty}:${input.observed_key.title_search_key}`;
    return this.send("RESULT_SUBMIT", {
      request_id: getOrCreateRequestId(requestKey),
      generation,
      round_index: input.round_index,
      observed_key: input.observed_key,
      metric_value: input.metric_value,
      ...(input.source_meta === undefined ? {} : { source_meta: input.source_meta }),
    });
  },
  skipSelf(roundIndex: number, reason: SkipReason): boolean {
    return this.send("SKIP_SELF", {
      request_id: getOrCreateRequestId(`SKIP_SELF:${roundIndex}:${reason}`),
      round_index: roundIndex,
      reason,
    });
  },
  skipHostAssign(roundIndex: number, targetPlayerId: string, reason: SkipReason): boolean {
    return this.send("SKIP_HOST_ASSIGN", {
      request_id: getOrCreateRequestId(`SKIP_HOST_ASSIGN:${roundIndex}:${targetPlayerId}:${reason}`),
      round_index: roundIndex,
      target_player_id: targetPlayerId,
      reason,
    });
  },
  forceAdvance(roundIndex: number): boolean {
    return this.send("FORCE_ADVANCE", {
      request_id: getOrCreateRequestId(`FORCE_ADVANCE:${roundIndex}`),
    });
  },
};

export function useRoomStore<TSelected>(selector: (state: RoomStoreState) => TSelected): TSelected {
  return useExternalStore(internalStore, selector);
}

function validateDisplayName(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return "DJ NAMEを入力してください。";
  }

  if (Array.from(trimmed).length > DJ_NAME_MAX_LENGTH) {
    return "DJ NAMEは6文字以内で入力してください。";
  }

  if (!DJ_NAME_PATTERN.test(trimmed)) {
    return "DJ NAMEには半角英数字と記号（. - * & ! ? # $）を使ってください。";
  }

  return null;
}
