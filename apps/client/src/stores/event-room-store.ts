import {
  EVENT_LIVE_SCORE_EXPIRY_MS,
  type EventRoomAction,
  type EventRoomSnapshot,
  type EventRoundResult,
  type ExpectedKey,
  type JsonObject,
  type ServerMessage,
  type ServerMessagePayloadMap,
  type SongUnlockSettings,
  type SourceType,
} from "@infinitas/shared";
import { EventSocketClient, type EventSocketState } from "../services/event-ws-client";
import { buildEventKickAction, buildEventLeaveAction, canDispatchEventAction, releaseEventMutation, shouldDispatchQueuedEventLeave, trackEventMutation } from "../services/event-action-policy";
import { eventHistoryService } from "../services/event-history";
import { activeEventRound, applyEventLiveScores, canSendEventLiveScore, eventLiveScorePlayers, type EventLiveScoreReading } from "../services/event-live-score";
import { applyEventResultsPage, createEventResultsSyncState } from "../services/event-results-sync";
import { appendLiveScore, nextLocalLiveScore, type LiveScoreObservation, type LiveScoreTimeline } from "../services/live-score-timeline";
import { activateParticipationMode, clearParticipationMode } from "../services/participation-mode";
import { roomStore } from "./room-store";
import { createExternalStore, useExternalStore } from "./create-store";

export interface EventRoomStoreState {
  connectionStatus: EventSocketState | "IDLE" | "ERROR";
  connectionDetail: string;
  roomId: string | null;
  playerId: string | null;
  sessionRole: "HOST" | "PLAYER" | null;
  snapshot: EventRoomSnapshot | null;
  liveScores: ReadonlyMap<string, EventLiveScoreReading>;
  resultRounds: EventRoundResult[];
  resultsPublicRevision: number | null;
  resultsNextCursor: string | null;
  resultsSyncComplete: boolean;
  pendingMutationRequestIds: string[];
  submissionRequestId?: string;
  leavePending: boolean;
  sourceUnavailableMessage: string | null;
  errorMessage: string | null;
  errorCode?: string | null;
}

export interface EventRoomConnection {
  apiBaseUrl: string;
  roomId: string;
  playerId: string;
  displayName: string;
  joinCode: string;
  source?: SourceType;
  songUnlocks?: SongUnlockSettings;
}

const emptyLiveScores: EventRoomStoreState["liveScores"] = new Map();
const initialState: EventRoomStoreState = {
  connectionStatus: "IDLE",
  connectionDetail: "Not connected.",
  roomId: null,
  playerId: null,
  sessionRole: null,
  snapshot: null,
  liveScores: emptyLiveScores,
  resultRounds: [],
  resultsPublicRevision: null,
  resultsNextCursor: null,
  resultsSyncComplete: false,
  pendingMutationRequestIds: [],
  leavePending: false,
  sourceUnavailableMessage: null,
  errorMessage: null,
};

const internalStore = createExternalStore<EventRoomStoreState>(initialState);
let activeClient: EventSocketClient | null = null;
let awaitingResultsStateRefresh = false;
let queuedLeave = false;
let pendingLeaveRequestId: string | null = null;
let localLiveScore: LiveScoreTimeline | undefined;

function notePersistenceFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : "Failed to save event history.";
  internalStore.setState((state) => ({ ...state, errorMessage: message, errorCode: "HISTORY_SAVE_FAILED" }));
}

function applySnapshot(snapshot: EventRoomSnapshot): "STALE" | "APPLIED" | "RESTART_RESULTS" {
  const current = internalStore.getState().snapshot;
  if (current !== null && snapshot.revision < current.revision) return "STALE";
  const state = internalStore.getState();
  const round = activeEventRound(snapshot);
  const sameLiveRound = round !== null && activeEventRound(current)?.round_id === round.round_id &&
    current?.generation === round.generation && current.room_id === snapshot.room_id;
  if (!sameLiveRound || state.playerId === null || !canSendEventLiveScore(snapshot, state.playerId)) localLiveScore = undefined;
  const eligible = sameLiveRound && state.liveScores.size > 0 ? eventLiveScorePlayers(snapshot) : null;
  const latestPublicRevision = snapshot.latest_result?.public_revision ?? null;
  const restartResults =
    current?.event_id !== snapshot.event_id ||
    (current?.phase !== "RESULT" && snapshot.phase === "RESULT") ||
    (latestPublicRevision !== null && (state.resultsPublicRevision === null || latestPublicRevision > state.resultsPublicRevision));
  const sync = restartResults ? createEventResultsSyncState() : {
    rounds: state.resultRounds,
    publicRevision: state.resultsPublicRevision,
    nextCursor: state.resultsNextCursor,
    complete: state.resultsSyncComplete,
  };
  internalStore.setState((previous) => ({
    ...previous,
    snapshot,
    liveScores: eligible ? new Map([...previous.liveScores].filter(([id]) => eligible.has(id))) : emptyLiveScores,
    resultRounds: sync.rounds,
    resultsPublicRevision: sync.publicRevision,
    resultsNextCursor: sync.nextCursor,
    resultsSyncComplete: sync.complete,
  }));
  void eventHistoryService.ingestSnapshot(snapshot, { complete: sync.complete, publicRevision: sync.publicRevision }).catch(notePersistenceFailure);
  return restartResults ? "RESTART_RESULTS" : "APPLIED";
}

function requestResultsPage(cursor: string | null): boolean {
  const base = currentBase();
  return base ? sendAction({ action: "RESULTS_GET", request_id: requestId(), ...base, ...(cursor ? { cursor } : {}), limit: 50 }) : false;
}

function beginResultsSync(): boolean {
  const reset = createEventResultsSyncState();
  internalStore.setState((state) => ({
    ...state,
    resultRounds: reset.rounds,
    resultsPublicRevision: reset.publicRevision,
    resultsNextCursor: reset.nextCursor,
    resultsSyncComplete: reset.complete,
  }));
  const snapshot = internalStore.getState().snapshot;
  if (snapshot) void eventHistoryService.ingestSnapshot(snapshot, { complete: false, publicRevision: null, resetResults: true }).catch(notePersistenceFailure);
  return requestResultsPage(null);
}

function handleMessage(message: ServerMessage): void {
  if (message.type === "EVENT_LIVE_SCORE_SNAPSHOT") {
    const state = internalStore.getState();
    if (state.connectionStatus !== "CONNECTED" || state.leavePending) return;
    const payload = message.payload as ServerMessagePayloadMap["EVENT_LIVE_SCORE_SNAPSHOT"];
    const liveScores = applyEventLiveScores(state.snapshot, state.liveScores, payload, performance.now());
    if (liveScores !== state.liveScores) internalStore.setState({ ...state, liveScores });
    return;
  }
  if (message.type === "EVENT_JOIN_ACCEPTED") {
    const payload = message.payload as ServerMessagePayloadMap["EVENT_JOIN_ACCEPTED"];
    internalStore.setState((state) => ({ ...state, sessionRole: payload.session_role }));
    applySnapshot(payload.event_room_snapshot);
    beginResultsSync();
    sendQueuedLeaveWhenReady();
    return;
  }
  if (message.type === "EVENT_STATE") {
    const snapshotResult = applySnapshot((message.payload as ServerMessagePayloadMap["EVENT_STATE"]).event_room_snapshot);
    if (snapshotResult !== "STALE" && (snapshotResult === "RESTART_RESULTS" || awaitingResultsStateRefresh)) {
      awaitingResultsStateRefresh = false;
      beginResultsSync();
    }
    return;
  }
  if (message.type === "EVENT_ACTION_ACK") {
    const payload = message.payload as ServerMessagePayloadMap["EVENT_ACTION_ACK"];
    activeClient?.acknowledge(payload.request_id);
    const leaveAcknowledged = payload.request_id === pendingLeaveRequestId;
    internalStore.setState((state) => ({
      ...state,
      pendingMutationRequestIds: releaseEventMutation(payload.request_id, state.pendingMutationRequestIds),
    }));
    if (leaveAcknowledged) {
      resetEventConnection();
    } else {
      sendQueuedLeaveWhenReady();
    }
    return;
  }
  if (message.type === "EVENT_RESULTS") {
    if (awaitingResultsStateRefresh) return;
    const payload = message.payload as ServerMessagePayloadMap["EVENT_RESULTS"];
    const snapshot = internalStore.getState().snapshot;
    if (snapshot === null) return;
    const state = internalStore.getState();
    const update = applyEventResultsPage({
      rounds: state.resultRounds,
      publicRevision: state.resultsPublicRevision,
      nextCursor: state.resultsNextCursor,
      complete: state.resultsSyncComplete,
    }, payload);
    internalStore.setState((previous) => ({
      ...previous,
      resultRounds: update.state.rounds,
      resultsPublicRevision: update.state.publicRevision,
      resultsNextCursor: update.state.nextCursor,
      resultsSyncComplete: update.state.complete,
    }));
    if (update.restartRequired) {
      awaitingResultsStateRefresh = true;
      void eventHistoryService.ingestSnapshot(snapshot, { complete: false, publicRevision: null, resetResults: true }).catch(notePersistenceFailure);
      eventRoomStore.requestState();
      return;
    }
    void eventHistoryService.ingestResults(snapshot, payload.rounds, payload.public_revision, payload.overall_results, update.state.complete).catch(notePersistenceFailure);
    if (update.state.nextCursor !== null) requestResultsPage(update.state.nextCursor);
    return;
  }
  if (message.type === "EVENT_ERROR") {
    const payload = message.payload as ServerMessagePayloadMap["EVENT_ERROR"] | null | undefined;
    const requestId = typeof payload?.request_id === "string" ? payload.request_id : undefined;
    if (requestId) {
      activeClient?.acknowledge(requestId);
    }
    internalStore.setState((state) => ({
      ...state,
      pendingMutationRequestIds: requestId
        ? releaseEventMutation(requestId, state.pendingMutationRequestIds)
        : state.pendingMutationRequestIds,
      errorMessage: typeof payload?.message === "string" ? payload.message : "Invalid EVENT_ERROR payload.",
      errorCode: typeof payload?.code === "string" ? payload.code : null,
    }));
    if (requestId === pendingLeaveRequestId) {
      pendingLeaveRequestId = null;
      queuedLeave = false;
      internalStore.setState((state) => ({ ...state, leavePending: false }));
    } else {
      sendQueuedLeaveWhenReady();
    }
  }
}

function sendAction(action: EventRoomAction): boolean {
  if (activeClient === null) return false;
  const current = internalStore.getState();
  if (!canDispatchEventAction(action, current.pendingMutationRequestIds)) return false;
  try {
    activeClient.sendAction(action);
    internalStore.setState((state) => ({
      ...state,
      pendingMutationRequestIds: trackEventMutation(action, state.pendingMutationRequestIds),
      ...(action.action === "SUBMIT" ? { submissionRequestId: action.request_id } : {}),
      errorMessage: null,
      errorCode: null,
    }));
    return true;
  } catch (error) {
    internalStore.setState((state) => ({
      ...state,
      errorMessage: error instanceof Error ? error.message : "Event action failed.",
      errorCode: "SEND_FAILED",
    }));
    return false;
  }
}

function currentBase(): { generation: number; event_id?: string } | null {
  const snapshot = internalStore.getState().snapshot;
  if (snapshot === null) return null;
  return {
    generation: snapshot.generation,
    ...(snapshot.event_id ? { event_id: snapshot.event_id } : {}),
  };
}

function requestId(): string {
  return crypto.randomUUID();
}

function resetEventConnection(): void {
  const client = activeClient;
  activeClient = null;
  client?.disconnect();
  awaitingResultsStateRefresh = false;
  queuedLeave = false;
  pendingLeaveRequestId = null;
  localLiveScore = undefined;
  clearParticipationMode("HOST_EVENT");
  internalStore.setState(initialState);
}

function sendQueuedLeaveWhenReady(): boolean {
  if (activeClient === null || !shouldDispatchQueuedEventLeave({
    queued: queuedLeave,
    pendingLeaveRequestId,
    pendingMutationRequestIds: internalStore.getState().pendingMutationRequestIds,
  })) return false;
  const base = currentBase();
  if (!base) return false;
  const leaveRequestId = requestId();
  const sent = sendAction(buildEventLeaveAction(leaveRequestId, base));
  if (sent) pendingLeaveRequestId = leaveRequestId;
  return sent;
}

export const eventRoomStore = {
  ...internalStore,
  connect(connection: EventRoomConnection): boolean {
    const normalState = roomStore.getState();
    if (normalState.snapshot !== null || normalState.connectionStatus === "CONNECTING" || normalState.connectionStatus === "JOINING") {
      internalStore.setState((state) => ({ ...state, errorMessage: "通常対戦への参加中は開催へ参加できません。", errorCode: "NORMAL_ROOM_ACTIVE" }));
      return false;
    }
    if (!activateParticipationMode("HOST_EVENT")) return false;
    awaitingResultsStateRefresh = false;
    queuedLeave = false;
    pendingLeaveRequestId = null;
    localLiveScore = undefined;
    activeClient?.disconnect();
    const client = new EventSocketClient({
      apiBaseUrl: connection.apiBaseUrl,
      roomId: connection.roomId,
      playerId: connection.playerId,
      join: {
        join_code: connection.joinCode,
        display_name: connection.displayName,
        ...(connection.source ? { source: connection.source } : {}),
        ...(connection.songUnlocks ? { song_unlocks: connection.songUnlocks } : {}),
      },
      onMessage: handleMessage,
      onStateChange: (connectionStatus, connectionDetail) => {
        if (connectionStatus !== "CONNECTED") localLiveScore = undefined;
        internalStore.setState((state) => ({ ...state, connectionStatus, connectionDetail,
          liveScores: connectionStatus === "CONNECTED" ? state.liveScores : emptyLiveScores }));
      },
      onError: (error, code) => internalStore.setState((state) => ({
        ...state,
        connectionStatus: "ERROR",
        liveScores: emptyLiveScores,
        errorMessage: error.message,
        errorCode: code,
      })),
      onClose: () => {
        if (activeClient !== client) return;
        internalStore.setState((state) => ({ ...state, connectionStatus: "DISCONNECTED" }));
      },
    });
    activeClient = client;
    internalStore.setState({ ...initialState, connectionStatus: "CONNECTING", roomId: connection.roomId, playerId: connection.playerId });
    activeClient.connect();
    return true;
  },
  disconnect(): void {
    resetEventConnection();
  },
  leave(): boolean {
    if (queuedLeave || activeClient === null || currentBase() === null) return false;
    queuedLeave = true;
    internalStore.setState((state) => ({ ...state, leavePending: true, errorMessage: null, errorCode: null }));
    return internalStore.getState().pendingMutationRequestIds.length > 0 || sendQueuedLeaveWhenReady();
  },
  startEvent(): boolean {
    const base = currentBase();
    return base ? sendAction({ action: "START_EVENT", request_id: requestId(), generation: base.generation }) : false;
  },
  confirmPick(chartKey: string): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id) return false;
    return sendAction({ action: "CONFIRM_PICK", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, chart_key: chartKey, selection_revision: snapshot.selection_revision });
  },
  cancelPick(): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id || !snapshot.current_round_id) return false;
    return sendAction({ action: "CANCEL_PICK", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, round_id: snapshot.current_round_id, selection_revision: snapshot.selection_revision });
  },
  startRound(): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id || !snapshot.current_round_id) return false;
    return sendAction({ action: "START_ROUND", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, round_id: snapshot.current_round_id, selection_revision: snapshot.selection_revision });
  },
  submitResult(observedKey: ExpectedKey, metricValue: number, sourceMeta?: JsonObject): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id || !snapshot.current_round_id) return false;
    const submitRequestId = requestId();
    const sent = sendAction({ action: "SUBMIT", request_id: submitRequestId, generation: snapshot.generation, event_id: snapshot.event_id, round_id: snapshot.current_round_id, observed_key: observedKey, metric_value: metricValue, ...(sourceMeta ? { source_meta: sourceMeta } : {}) });
    return sent;
  },
  publishLocalLiveScore(sample: LiveScoreObservation | null): boolean {
    const { snapshot, playerId, connectionStatus, leavePending } = internalStore.getState();
    const round = activeEventRound(snapshot);
    if (!activeClient || !snapshot || !round || playerId === null || connectionStatus !== "CONNECTED" || leavePending ||
        !canSendEventLiveScore(snapshot, playerId)) return false;
    const now = performance.now();
    const score = nextLocalLiveScore(localLiveScore, sample, now, true, { allowTerminalCorrection: true });
    if (!score || !activeClient.sendLiveScore({ ...round, ...score })) return false;
    localLiveScore = appendLiveScore(localLiveScore, score, now, EVENT_LIVE_SCORE_EXPIRY_MS, { allowTerminalCorrection: true });
    return true;
  },
  skip(): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id || !snapshot.current_round_id) return false;
    return sendAction({ action: "SKIP", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, round_id: snapshot.current_round_id });
  },
  closeRound(): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id || !snapshot.current_round_id) return false;
    return sendAction({ action: "CLOSE_ROUND", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, round_id: snapshot.current_round_id });
  },
  nextPick(): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id || !snapshot.current_round_id) return false;
    return sendAction({ action: "NEXT_PICK", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, round_id: snapshot.current_round_id });
  },
  invalidateRound(roundId: string): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot?.event_id) return false;
    return sendAction({ action: "INVALIDATE_ROUND", request_id: requestId(), generation: snapshot.generation, event_id: snapshot.event_id, target_round_id: roundId });
  },
  kick(playerId: string): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot) return false;
    return sendAction(buildEventKickAction(requestId(), snapshot, playerId));
  },
  endEvent(): boolean {
    const snapshot = internalStore.getState().snapshot;
    if (!snapshot) return false;
    return sendAction({ action: "END_EVENT", request_id: requestId(), generation: snapshot.generation, ...(snapshot.event_id ? { event_id: snapshot.event_id } : {}), ...(snapshot.current_round_id ? { round_id: snapshot.current_round_id } : {}) });
  },
  requestState(): boolean {
    const base = currentBase();
    return base ? sendAction({ action: "STATE_GET", request_id: requestId(), ...base }) : false;
  },
  requestResults(cursor?: string): boolean {
    return cursor ? requestResultsPage(cursor) : beginResultsSync();
  },
  interruptTransportForE2E(reconnectDelayMs: number): boolean {
    return activeClient?.interruptTransportForE2E(reconnectDelayMs) ?? false;
  },
  reportSourceUnavailable(detail: string): void {
    const snapshot = internalStore.getState().snapshot;
    if (snapshot?.phase !== "PLAYING") return;
    internalStore.setState((state) => ({ ...state, sourceUnavailableMessage: detail }));
  },
  setSourceAvailability(available: boolean): void {
    if (available) {
      internalStore.setState((state) => ({ ...state, sourceUnavailableMessage: null }));
    }
  },
  clearError(): void {
    internalStore.setState((state) => ({ ...state, errorMessage: null, errorCode: null }));
  },
  hydrateVisualState(state: EventRoomStoreState): void {
    resetEventConnection();
    internalStore.setState(state);
  },
};

export function useEventRoomStore<TSelected>(selector: (state: EventRoomStoreState) => TSelected): TSelected {
  return useExternalStore(internalStore, selector);
}
