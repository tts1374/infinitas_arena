import type { EventRoomSnapshot, ExpectedKey, RoomStateSnapshot, SourceType } from "@infinitas/shared";
import {
  getSourceWatcherState,
  isTauriRuntime,
  listenToSourceWatcherEvents,
  type ParsedSourceChangePayload,
  type ParsedSourceObservationPayload,
  type ParsedSourceUnresolvedCasePayload,
  startSourceWatcher,
  stopSourceWatcher,
  type SourceWatcherEventKind,
  type SourceWatcherEventPayload,
  type SourceWatcherStatePayload,
  type SourceWatcherStatus,
} from "../services/tauri-bridge";
import { logE2EEvent } from "../services/e2e-observability";
import {
  submitNotebookForcedRegistration,
  submitParsedSourceChange,
  type NotebookDialogChartInfo,
  type NotebookForcedRegistrationPayload,
} from "../services/source-submission";
import {
  configureDakenApi, dakenApiEndpoint, findDakenApiChart, isNonNegativeInteger, listenToDakenApi,
  parseDakenApiResult, type DakenApiObservation, type DakenApiResultUpdate, type DakenApiScreenUpdate,
  type DakenApiStatus,
} from "../services/daken-api";
import { isDevControlObservationCurrent } from "../dev-control/adapter-source-gate";
import { roomStore } from "./room-store";
import { eventRoomStore } from "./event-room-store";
import { createExternalStore, useExternalStore } from "./create-store";
import { isValidPortNumber, type ClientSettings, type SourcePaths } from "./settings-store";

export interface SourceWatcherState {
  status: SourceWatcherStatus;
  source: SourceType | null;
  watchedPaths: string[];
  detail: string;
  lastEventAt: string | null;
}

export interface SourceWatcherEventLogEntry {
  kind: SourceWatcherEventKind;
  filePath: string | null;
  detail: string;
  occurredAt: string;
  parserOutput: ParsedSourceChangePayload | null;
}

export interface SourceStoreState {
  watcherState: SourceWatcherState;
  lastEvent: SourceWatcherEventLogEntry | null;
  activeUnresolvedDialog: SourceUnresolvedDialog | null;
  unresolvedDialogQueue: SourceUnresolvedDialog[];
  runtimeReady: boolean;
}

type DialogAction = "accept" | "skip" | "close";

interface SourceDialogChartInfo {
  title: string;
  titleSearchKey: string | null;
  playStyle: "SP" | "DP";
  difficulty: string;
  metricLabel: "EX SCORE" | "BP";
  metricValue: number | null;
}

interface SourceUnresolvedDialogBase {
  id: string;
  source: SourceType;
  originLabel: string;
}

export interface SourceUnresolvedAliasDialog extends SourceUnresolvedDialogBase {
  kind: "unresolved_alias";
  expectedTarget: SourceDialogChartInfo;
  parsedResult: SourceDialogChartInfo;
  mismatchReason: string;
  forcePayload: NotebookForcedRegistrationPayload;
}

export interface SourceResolvedPartialDialog extends SourceUnresolvedDialogBase {
  kind: "resolved_partial";
  chart: SourceDialogChartInfo;
}

export interface SourceCatalogUnresolvedAliasDialog extends SourceUnresolvedDialogBase {
  kind: "unresolved_alias_catalog";
  chart: SourceDialogChartInfo;
  errorCode: "NB-UNRESOLVED-ALIAS";
}

export interface SourceAmbiguousRecentDialog extends SourceUnresolvedDialogBase {
  kind: "ambiguous_recent";
  chart: SourceDialogChartInfo;
  candidateCount: number;
  errorCode: "NB-AMBIGUOUS-RECENT";
}

export type SourceUnresolvedDialog =
  | SourceUnresolvedAliasDialog
  | SourceResolvedPartialDialog
  | SourceCatalogUnresolvedAliasDialog
  | SourceAmbiguousRecentDialog;

interface StartOptions {
  force?: boolean;
}

let attachedListener: (() => void) | null = null;
let attachPromise: Promise<void> | null = null;
let attachmentGeneration = 0;
let appliedConfigKey: string | null = null;
let unresolvedDialogSequence = 0;
let latestSettings: Pick<ClientSettings, "apiBaseUrl" | "source" | "sourcePaths" | "dakenCounterV3Port"> | null =
  null;
let dakenApiPort: number | null = null;
let dakenApiRevision = "";
let dakenApiConnection: number | null = null;
let dakenApiCaptureReady: boolean | null = null;
let dakenApiCommands = Promise.resolve();
let dakenApiResults = Promise.resolve();
let dakenApiSession: string | null = null;
let dakenApiConfirmation = 0;
let dakenApiPlay: { session: string; id: string; round: string | null } | null = null;
let lastDakenPhase: string | null = null;
let latestEventRoomSnapshot: EventRoomSnapshot | null = null;

const DAKEN_COUNTER_V3_SOURCE: SourceType = "daken_counter_v3";
const DAKEN_COUNTER_V3_ORIGIN_LABEL = "打鍵カウンタv3";
const DAKEN_COUNTER_V3_WARNING_MESSAGE =
  "打鍵カウンタv3 に接続できませんでした。起動状態、ローカルAPI、ポート番号を確認してください。";
const DAKEN_COUNTER_V3_CAPTURE_WARNING =
  "ゲーム画面を読み取れません。打鍵カウンタv3 の映像設定を確認してください。";

const SOURCE_TOOL_NAMES = {
  inf_daken_counter: "旧打鍵カウンタ",
  daken_counter_v3: DAKEN_COUNTER_V3_ORIGIN_LABEL,
  "inf-notebook": "リザルト手帳",
  reflux: "Reflux",
} satisfies Record<SourceType, string>;

export function formatSourceToolName(source: SourceType): string {
  return SOURCE_TOOL_NAMES[source];
}

const initialState: SourceStoreState = {
  watcherState: {
    status: "IDLE",
    source: null,
    watchedPaths: [],
    detail: "Watcher not attached.",
    lastEventAt: null,
  },
  lastEvent: null,
  activeUnresolvedDialog: null,
  unresolvedDialogQueue: [],
  runtimeReady: false,
};

const internalStore = createExternalStore<SourceStoreState>(initialState);

function createConfigKey(
  settings: Pick<ClientSettings, "apiBaseUrl" | "source" | "sourcePaths" | "dakenCounterV3Port">,
): string {
  return JSON.stringify({
    apiBaseUrl: settings.apiBaseUrl,
    source: settings.source,
    sourcePaths: settings.sourcePaths,
    dakenCounterV3Port: settings.dakenCounterV3Port,
  });
}

function toIsoString(value: number | null): string | null {
  if (value === null) {
    return null;
  }

  return new Date(value).toISOString();
}

function mapWatcherState(payload: SourceWatcherStatePayload): SourceWatcherState {
  return {
    status: payload.status,
    source: payload.source,
    watchedPaths: payload.watchedPaths,
    detail: payload.detail,
    lastEventAt: toIsoString(payload.lastEventAtMs),
  };
}

function mapWatcherEvent(payload: SourceWatcherEventPayload): SourceWatcherEventLogEntry {
  return {
    kind: payload.kind,
    filePath: payload.filePath,
    detail: payload.detail,
    occurredAt: new Date(payload.occurredAtMs).toISOString(),
    parserOutput: payload.parserOutput,
  };
}

interface DakenCounterV3RoundContext {
  expectedKey: ExpectedKey;
  identity: string;
}

function currentDakenCounterV3RoundContext(): DakenCounterV3RoundContext | null {
  const event = eventRoomStore.getState();
  const snapshot = event.snapshot;
  if (snapshot !== null) {
    if (event.connectionStatus !== "CONNECTED" || snapshot.phase !== "PLAYING" || snapshot.round_phase !== "ACTIVE" ||
      !snapshot.event_id || !snapshot.current_round_id || !snapshot.selected_chart || !event.playerId ||
      !snapshot.current_playing_player_ids.includes(event.playerId) ||
      snapshot.participants.find(player => player.player_id === event.playerId)?.round_status !== "PENDING") return null;
    return { expectedKey: snapshot.selected_chart.expected_key,
      identity: JSON.stringify([snapshot.room_id, snapshot.generation, snapshot.event_id, snapshot.current_round_id,
        snapshot.selection_revision, event.playerId, snapshot.selected_chart.expected_key]) };
  }
  const normal = roomStore.getState();
  const room = normal.snapshot;
  if (normal.connectionStatus !== "CONNECTED" || room?.room_state !== "PLAYING" || !room.current_round) return null;
  return { expectedKey: room.current_round.expected_key,
    identity: JSON.stringify([room.room_id, room.generation, room.current_match_id, room.current_round.round_index, room.current_round.expected_key]) };
}

async function resolveDakenCounterV3ObservationAgainstCurrentRound(
  observation: DakenApiObservation,
  expected: ExpectedKey,
  apiBaseUrl: string,
): Promise<ParsedSourceObservationPayload | null> {
  if (observation.playStyle !== expected.play_style || observation.difficulty !== expected.difficulty) {
    return null;
  }

  const chart = await findDakenApiChart(apiBaseUrl, observation);
  if (!chart || chart.title_search_key !== expected.title_search_key ||
    (expected.chart_id != null && chart.chart_id !== expected.chart_id)) {
    return null;
  }
  return { ...observation, chartId: chart.chart_id, titleSearchKey: chart.title_search_key };
}

function effectiveSourcePhase(snapshot: RoomStateSnapshot | null): string | null {
  return latestEventRoomSnapshot?.phase ?? snapshot?.room_state ?? null;
}

function updateDakenCounterV3WatcherState(status: SourceWatcherStatus, detail: string): void {
  const watchedPaths = dakenApiPort === null ? [] : [dakenApiEndpoint(dakenApiPort)];
  internalStore.setState(state => ({
    ...state,
    watcherState: {
      status, source: DAKEN_COUNTER_V3_SOURCE, watchedPaths, detail, lastEventAt: new Date().toISOString(),
    },
  }));
}

function setDakenApiPort(port: number | null): void {
  if (!isTauriRuntime() || port === dakenApiPort) return;
  dakenApiPort = port;
  const revision = crypto.randomUUID();
  dakenApiRevision = revision;
  dakenApiConnection = null;
  dakenApiCaptureReady = null;
  dakenApiPlay = null;
  dakenApiResults = Promise.resolve();
  if (port !== null) updateDakenCounterV3WatcherState("IDLE", "打鍵カウンタv3 に接続中です。");

  // Order start, stop and port changes even when settings change while IPC is in flight.
  dakenApiCommands = dakenApiCommands.then(async () => {
    if (revision === dakenApiRevision) await configureDakenApi(port, revision);
  }).catch(error => {
    if (port !== null && revision === dakenApiRevision) {
      dakenApiPort = null;
      updateDakenCounterV3WatcherState("ERROR", DAKEN_COUNTER_V3_WARNING_MESSAGE);
      reportDakenApiAvailability(false);
      console.warn("打鍵カウンタv3: local API setup failed.", error);
    }
  });
}

function reportDakenApiAvailability(available: boolean, detail = DAKEN_COUNTER_V3_WARNING_MESSAGE): void {
  if (effectiveSourcePhase(roomStore.getState().snapshot) === "PLAYING" && !available) {
    roomStore.reportSourceUnavailable(detail);
    eventRoomStore.reportSourceUnavailable(detail);
  }
  roomStore.setSourceAvailability(available);
  eventRoomStore.setSourceAvailability(available);
}

function handleDakenApiStatus(status: DakenApiStatus): void {
  if (status.revision !== dakenApiRevision || dakenApiPort === null) return;
  const previousConnection = dakenApiConnection;
  dakenApiConnection = status.connected ? status.connection : null;
  if (!status.connected) dakenApiCaptureReady = null;
  if (status.connected) {
    updateDakenCounterV3WatcherState("RUNNING", "打鍵カウンタv3 に接続しました。");
    reportDakenApiAvailability(true);
    void logE2EEvent(previousConnection === null && status.connection > 1 ? "reconnect_succeeded" : "watcher_started", {
      source: DAKEN_COUNTER_V3_SOURCE,
      watchedPaths: [dakenApiEndpoint(dakenApiPort)],
    });
  } else if (internalStore.getState().watcherState.status !== "ERROR") {
    dakenApiResults = Promise.resolve();
    updateDakenCounterV3WatcherState("ERROR", DAKEN_COUNTER_V3_WARNING_MESSAGE);
    reportDakenApiAvailability(false);
    void logE2EEvent("reconnect_started", { source: DAKEN_COUNTER_V3_SOURCE });
  }
}

function isCurrentDakenApiUpdate(update: { revision: string; connection: number }): boolean {
  return update.revision === dakenApiRevision && update.connection === dakenApiConnection;
}

function handleDakenApiScreen(update: DakenApiScreenUpdate): void {
  if (!isCurrentDakenApiUpdate(update)) return;
  const { session_id: session, play_id: id, data } = update.envelope;
  if (typeof data.capture_ready === "boolean" && data.capture_ready !== dakenApiCaptureReady) {
    dakenApiCaptureReady = data.capture_ready;
    if (effectiveSourcePhase(roomStore.getState().snapshot) === "PLAYING") {
      reportDakenApiAvailability(data.capture_ready, DAKEN_COUNTER_V3_CAPTURE_WARNING);
    }
  }
  if (data.mode !== "play" || !data.capture_ready || !id) return;

  if (dakenApiPlay?.session !== session || dakenApiPlay.id !== id) {
    // Replayed screen state alone cannot assign an already ongoing play to a new round.
    dakenApiPlay = { session, id, round: update.snapshot ? null : currentDakenCounterV3RoundContext()?.identity ?? null };
  }
}

function handleDakenApiResult(update: DakenApiResultUpdate): void {
  if (!isCurrentDakenApiUpdate(update)) return;
  const { envelope } = update;
  const { session_id: session, play_id: play, data } = envelope;
  const confirmation = data.confirmation_sequence;
  if (typeof session !== "string" || !session || !isNonNegativeInteger(confirmation) ||
    confirmation === 0 || confirmation > envelope.sequence) return;

  if (session !== dakenApiSession) {
    dakenApiSession = session;
    dakenApiConfirmation = 0;
  }
  // First confirmation sequences grow within a session. A re-display can carry an older one.
  if (confirmation <= dakenApiConfirmation) return;
  dakenApiConfirmation = confirmation;
  if (update.snapshot || !play || dakenApiPlay?.session !== session || dakenApiPlay.id !== play) return;

  const round = currentDakenCounterV3RoundContext();
  const settings = latestSettings;
  if (!round || dakenApiPlay.round !== round.identity || !settings || dakenApiPort === null) return;
  const observation = parseDakenApiResult(envelope);
  if (!observation) return;
  const endpoint = dakenApiEndpoint(dakenApiPort);
  const sourceFingerprint = `${session}:${confirmation}`;
  if (import.meta.env?.MODE === "dev-control" && !isDevControlObservationCurrent({
    source: DAKEN_COUNTER_V3_SOURCE, timestamp: observation.timestamp, sourceFingerprint,
  })) return;
  observation.sourceFingerprint = sourceFingerprint;

  // Bind the result at receipt, including a transient change while a catalog request is queued.
  let changed = false;
  const checkRound = () => { changed ||= currentDakenCounterV3RoundContext()?.identity !== round.identity; };
  const stopNormal = roomStore.subscribe(checkRound);
  const stopEvent = eventRoomStore.subscribe(checkRound);
  const stillCurrent = () => !changed && isCurrentDakenApiUpdate(update) && dakenApiSession === session &&
    latestSettings?.apiBaseUrl === settings.apiBaseUrl && currentDakenCounterV3RoundContext()?.identity === round.identity;

  dakenApiResults = dakenApiResults.then(async () => {
    if (!stillCurrent()) return;
    const resolved = await resolveDakenCounterV3ObservationAgainstCurrentRound(observation, round.expectedKey, settings.apiBaseUrl)
      .catch(error => {
        console.warn("打鍵カウンタv3: chart lookup failed.", error);
        return null;
      });
    if (!stillCurrent()) return;

    const parsedChange: ParsedSourceChangePayload = {
      source: DAKEN_COUNTER_V3_SOURCE,
      filePath: endpoint,
      fileSizeBytes: 0,
      observations: resolved ? [resolved] : [],
      unresolvedCases: resolved ? [] : [{
        kind: "unresolved_alias", ...observation, recentCandidateCount: null,
      }],
    };
    if (!resolved) {
      enqueueUnresolvedDialogs(buildUnresolvedDialogsFromParserOutput(parsedChange));
      void logE2EEvent("normalize_failed", { source: DAKEN_COUNTER_V3_SOURCE, message: "Chart could not be confirmed." });
      return;
    }

    void logE2EEvent("file_detected", { source: DAKEN_COUNTER_V3_SOURCE, filePath: endpoint });
    void logE2EEvent("file_parsed", { source: DAKEN_COUNTER_V3_SOURCE, observationCount: 1, sourceFingerprint });
    const outcome = submitParsedSourceChange(parsedChange, DAKEN_COUNTER_V3_ORIGIN_LABEL);
    if (!outcome.ok) roomStore.noteLocalEvent(`Source auto-submit skipped: ${outcome.message}`);
    void logE2EEvent(outcome.ok ? "normalize_succeeded" : "normalize_failed", {
      source: DAKEN_COUNTER_V3_SOURCE, message: outcome.message,
    });
  }).catch(error => console.warn("打鍵カウンタv3: result processing failed.", error))
    .finally(() => { stopNormal(); stopEvent(); });
}

function syncDakenCounterV3RoomLifecycle(snapshot: RoomStateSnapshot | null): void {
  const settings = latestSettings;
  const phase = settings?.source === DAKEN_COUNTER_V3_SOURCE ? effectiveSourcePhase(snapshot) : null;
  const enteredPlaying = phase === "PLAYING" && lastDakenPhase !== "PLAYING";
  lastDakenPhase = phase;
  if (settings?.source !== DAKEN_COUNTER_V3_SOURCE) {
    setDakenApiPort(null);
    return;
  }
  if (!isTauriRuntime()) return;
  if (phase === null || phase === "CLOSED") {
    if (dakenApiPort !== null || internalStore.getState().watcherState.source !== DAKEN_COUNTER_V3_SOURCE) {
      setDakenApiPort(null);
      updateDakenCounterV3WatcherState("IDLE", "ルームに参加すると打鍵カウンタv3 に接続します。");
    }
    return;
  }
  if (!isValidPortNumber(settings.dakenCounterV3Port)) {
    setDakenApiPort(null);
    updateDakenCounterV3WatcherState("ERROR", DAKEN_COUNTER_V3_WARNING_MESSAGE);
    reportDakenApiAvailability(false);
    return;
  }
  setDakenApiPort(settings.dakenCounterV3Port);
  if (enteredPlaying) {
    if (dakenApiCaptureReady === false) reportDakenApiAvailability(false, DAKEN_COUNTER_V3_CAPTURE_WARNING);
    else reportDakenApiAvailability(dakenApiConnection !== null);
  }
}

function nextUnresolvedDialogId(): string {
  unresolvedDialogSequence += 1;
  return `source-unresolved-${Date.now()}-${unresolvedDialogSequence}`;
}

function getActiveRoundWinMetric(): RoomStateSnapshot["settings"]["win_metric"] | null {
  const snapshot = roomStore.getState().snapshot;
  if (snapshot === null || snapshot.room_state !== "PLAYING" || snapshot.current_round === null) {
    return null;
  }

  return snapshot.settings.win_metric;
}

function normalizePlayStyle(value: string): "SP" | "DP" {
  return value === "DP" ? "DP" : "SP";
}

function buildDialogChartInfo(
  unresolvedCase: ParsedSourceUnresolvedCasePayload,
  winMetric: RoomStateSnapshot["settings"]["win_metric"],
): SourceDialogChartInfo {
  const metricValue =
    winMetric === "SCORE" ? unresolvedCase.score : unresolvedCase.misscount;
  return {
    title:
      unresolvedCase.title.trim().length > 0
        ? unresolvedCase.title
        : (unresolvedCase.titleSearchKey ?? "(unknown)"),
    titleSearchKey: unresolvedCase.titleSearchKey,
    playStyle: normalizePlayStyle(unresolvedCase.playStyle),
    difficulty: unresolvedCase.difficulty,
    metricLabel: winMetric === "SCORE" ? "EX SCORE" : "BP",
    metricValue,
  };
}

function buildUnresolvedDialogsFromParserOutput(
  parserOutput: ParsedSourceChangePayload,
): SourceUnresolvedDialog[] {
  const winMetric = getActiveRoundWinMetric();
  if (winMetric === null) {
    return [];
  }

  const originLabel = formatSourceToolName(parserOutput.source);
  const unresolvedCases = parserOutput.unresolvedCases ?? [];
  const dialogs: SourceUnresolvedDialog[] = [];
  for (const unresolvedCase of unresolvedCases) {
    if (unresolvedCase.kind === "unresolved_alias") {
      dialogs.push({
        id: nextUnresolvedDialogId(),
        kind: "unresolved_alias_catalog",
        source: parserOutput.source,
        originLabel,
        chart: buildDialogChartInfo(unresolvedCase, winMetric),
        errorCode: "NB-UNRESOLVED-ALIAS",
      });
      continue;
    }

    if (unresolvedCase.kind === "resolved_partial") {
      dialogs.push({
        id: nextUnresolvedDialogId(),
        kind: "resolved_partial",
        source: parserOutput.source,
        originLabel,
        chart: buildDialogChartInfo(unresolvedCase, winMetric),
      });
      continue;
    }

    if (unresolvedCase.kind === "ambiguous_recent") {
      dialogs.push({
        id: nextUnresolvedDialogId(),
        kind: "ambiguous_recent",
        source: parserOutput.source,
        originLabel,
        chart: buildDialogChartInfo(unresolvedCase, winMetric),
        candidateCount: Math.max(2, unresolvedCase.recentCandidateCount ?? 2),
        errorCode: "NB-AMBIGUOUS-RECENT",
      });
    }
  }

  return dialogs;
}

function formatNotebookDialogChart(chart: NotebookDialogChartInfo): SourceDialogChartInfo {
  return { ...chart, metricLabel: chart.metricLabel === "EXSCORE" ? "EX SCORE" : "BP" };
}

function buildUnresolvedAliasDialog(
  source: SourceType,
  originLabel: string,
  pending: {
    expectedTarget: NotebookDialogChartInfo;
    parsedResult: NotebookDialogChartInfo;
    mismatchReason: string;
    forcePayload: NotebookForcedRegistrationPayload;
  },
): SourceUnresolvedAliasDialog {
  return {
    id: nextUnresolvedDialogId(),
    kind: "unresolved_alias",
    source,
    originLabel,
    expectedTarget: formatNotebookDialogChart(pending.expectedTarget),
    parsedResult: formatNotebookDialogChart(pending.parsedResult),
    mismatchReason: pending.mismatchReason,
    forcePayload: pending.forcePayload,
  };
}

function enqueueUnresolvedDialogs(newDialogs: SourceUnresolvedDialog[]): void {
  if (newDialogs.length === 0) {
    return;
  }

  internalStore.setState((state) => {
    const queue = [...state.unresolvedDialogQueue, ...newDialogs];
    if (state.activeUnresolvedDialog !== null) {
      return {
        ...state,
        unresolvedDialogQueue: queue,
      };
    }

    const [nextDialog, ...remainingQueue] = queue;
    return {
      ...state,
      activeUnresolvedDialog: nextDialog ?? null,
      unresolvedDialogQueue: remainingQueue,
    };
  });

  const firstUnresolvedDialog = newDialogs.find(
    (dialog) => dialog.kind === "unresolved_alias" || dialog.kind === "unresolved_alias_catalog",
  );
  if (firstUnresolvedDialog) {
    void logE2EEvent("unresolved_alias_dialog_opened", {
      source: firstUnresolvedDialog.source,
      kind: firstUnresolvedDialog.kind,
      originLabel: firstUnresolvedDialog.originLabel,
    });
  }
}

function advanceUnresolvedDialogQueue(): void {
  internalStore.setState((state) => {
    if (state.unresolvedDialogQueue.length === 0) {
      return {
        ...state,
        activeUnresolvedDialog: null,
      };
    }

    const [nextDialog, ...remainingQueue] = state.unresolvedDialogQueue;
    return {
      ...state,
      activeUnresolvedDialog: nextDialog ?? null,
      unresolvedDialogQueue: remainingQueue,
    };
  });
}

function handleWatcherError(payload: SourceWatcherEventPayload): void {
  if (payload.kind !== "ERROR") {
    return;
  }

  roomStore.reportSourceUnavailable(payload.detail);
  roomStore.setSourceAvailability(false);
  eventRoomStore.reportSourceUnavailable(payload.detail);
  eventRoomStore.setSourceAvailability(false);
}

function handleWatcherEvent(payload: SourceWatcherEventPayload): void {
  internalStore.setState((state) => ({
    ...state,
    runtimeReady: true,
    watcherState: mapWatcherState(payload.state),
    lastEvent: mapWatcherEvent(payload),
  }));

  handleWatcherError(payload);

  if (payload.kind !== "FILE_CHANGED" || payload.parserOutput === null) {
    if (payload.kind === "STARTED") {
      void logE2EEvent("watcher_started", {
        source: payload.state.source,
        detail: payload.detail,
      });
    }
    return;
  }
  roomStore.setSourceAvailability(true);
  eventRoomStore.setSourceAvailability(true);
  void logE2EEvent("file_detected", {
    source: payload.parserOutput.source,
    filePath: payload.filePath,
    detail: payload.detail,
  });
  void logE2EEvent("file_parsed", {
    source: payload.parserOutput.source,
    observationCount: payload.parserOutput.observations.length,
    unresolvedCount: payload.parserOutput.unresolvedCases?.length ?? 0,
  });

  const originLabel = formatSourceToolName(payload.parserOutput.source);
  const unresolvedDialogs = buildUnresolvedDialogsFromParserOutput(payload.parserOutput);
  const outcome = submitParsedSourceChange(payload.parserOutput, originLabel);
  if (outcome.pendingUnresolvedAlias) {
    unresolvedDialogs.push(
      buildUnresolvedAliasDialog(
        payload.parserOutput.source,
        originLabel,
        outcome.pendingUnresolvedAlias,
      ),
    );
  }

  enqueueUnresolvedDialogs(unresolvedDialogs);
  if (outcome.ok) {
    void logE2EEvent("normalize_succeeded", {
      source: payload.parserOutput.source,
      originLabel,
      unresolvedCount: unresolvedDialogs.length,
    });
  } else {
    void logE2EEvent("normalize_failed", {
      source: payload.parserOutput.source,
      originLabel,
      message: outcome.message,
      hasPendingUnresolvedAlias: outcome.pendingUnresolvedAlias !== undefined,
    });
  }

  if (!outcome.ok && outcome.pendingUnresolvedAlias === undefined && unresolvedDialogs.length === 0) {
    roomStore.noteLocalEvent(`Source auto-submit skipped: ${outcome.message}`);
  }
}

function getMissingPathMessage(source: SourceType, paths: SourcePaths): string | null {
  if (source === "inf_daken_counter" && paths.dakenTodayUpdateXml.trim().length === 0) {
    return "Set inf_daken_counter / today_update.xml before starting the watcher.";
  }

  if (source === "inf-notebook" && paths.notebookExportRecentJson.trim().length === 0) {
    return "Set inf-notebook / export/recent.json before starting the watcher.";
  }

  if (source === "inf-notebook" && paths.notebookRecordsRecentJson.trim().length === 0) {
    return "Set inf-notebook / records/summary.json before starting the watcher.";
  }

  if (source === "reflux" && paths.refluxLatestJson.trim().length === 0) {
    return "Set Reflux / latest.json before starting the watcher.";
  }

  if (source === "reflux" && paths.refluxTrackerTsv.trim().length === 0) {
    return "Set Reflux / tracker.tsv before starting the watcher.";
  }

  return null;
}

async function ensureAttached(): Promise<void> {
  if (attachPromise !== null) {
    await attachPromise;
    return;
  }

  if (attachedListener !== null) {
    return;
  }

  const generation = attachmentGeneration;
  attachPromise = (async () => {
    if (!isTauriRuntime()) {
      internalStore.setState((state) => ({
        ...state,
        runtimeReady: false,
        watcherState: {
          status: "UNAVAILABLE",
          source: null,
          watchedPaths: [],
          detail: "Source watcher is available only inside the Tauri desktop app.",
          lastEventAt: null,
        },
      }));
      return;
    }

    const stopWatcher = await listenToSourceWatcherEvents(handleWatcherEvent);
    try {
      const stopDaken = await listenToDakenApi(handleDakenApiStatus, handleDakenApiResult, handleDakenApiScreen);
      const stopListeners = () => { stopWatcher(); stopDaken(); };
      if (generation !== attachmentGeneration) {
        stopListeners();
        return;
      }
      attachedListener = stopListeners;
    } catch (error) {
      stopWatcher();
      throw error;
    }

    const statePayload = await getSourceWatcherState();
    if (generation !== attachmentGeneration) return;
    internalStore.setState((state) => ({
      ...state,
      runtimeReady: true,
      watcherState: mapWatcherState(statePayload),
    }));
  })().finally(() => {
    if (generation === attachmentGeneration) attachPromise = null;
  });

  await attachPromise;
}

function logUnresolvedAliasDecision(
  dialog: SourceUnresolvedAliasDialog,
  userAccepted: boolean,
): void {
  const logPayload: {
    expected_target: SourceUnresolvedAliasDialog["expectedTarget"];
    parsed_result: SourceUnresolvedAliasDialog["parsedResult"];
    mismatch_reason: string;
    user_accepted: boolean;
    user_skipped?: boolean;
  } = {
    expected_target: dialog.expectedTarget,
    parsed_result: dialog.parsedResult,
    mismatch_reason: dialog.mismatchReason,
    user_accepted: userAccepted,
  };
  if (!userAccepted) {
    logPayload.user_skipped = true;
  }
  console.info("inf-notebook unresolved_alias decision", logPayload);
}

export const sourceStore = {
  ...internalStore,
  async attach(): Promise<void> {
    await ensureAttached();
  },
  resolveActiveUnresolvedDialog(action: DialogAction): void {
    const activeDialog = internalStore.getState().activeUnresolvedDialog;
    if (activeDialog === null) {
      return;
    }

    if (activeDialog.kind === "unresolved_alias") {
      const userAccepted = action === "accept";
      logUnresolvedAliasDecision(activeDialog, userAccepted);
      if (userAccepted) {
        const outcome = submitNotebookForcedRegistration(
          activeDialog.forcePayload,
          activeDialog.originLabel,
        );
        if (!outcome.ok) {
          roomStore.noteLocalEvent(`Source auto-submit skipped: ${outcome.message}`);
        }
      } else {
        roomStore.noteLocalEvent("Source auto-submit skipped: unresolved_alias was not approved.");
      }
    } else if (activeDialog.kind === "resolved_partial") {
      roomStore.noteLocalEvent(
        `Source auto-submit skipped: ${activeDialog.originLabel} resolved_partial requires re-registration.`,
      );
    } else if (activeDialog.kind === "unresolved_alias_catalog") {
      roomStore.noteLocalEvent(
        `Source auto-submit skipped: ${activeDialog.errorCode} (unresolved alias).`,
      );
    } else {
      roomStore.noteLocalEvent(
        `Source auto-submit skipped: ${activeDialog.errorCode} (candidates=${activeDialog.candidateCount}).`,
      );
    }

    advanceUnresolvedDialogQueue();
  },
  detach(): void {
    attachmentGeneration++;
    attachedListener?.();
    attachedListener = null;
    attachPromise = null;
    latestSettings = null;
    latestEventRoomSnapshot = null;
    lastDakenPhase = null;
    setDakenApiPort(null);
    internalStore.setState((state) => ({
      ...state,
      runtimeReady: false,
      activeUnresolvedDialog: null,
      unresolvedDialogQueue: [],
    }));
  },
  async start(
    settings: Pick<ClientSettings, "apiBaseUrl" | "source" | "sourcePaths" | "dakenCounterV3Port">,
    options: StartOptions = {},
  ): Promise<void> {
    const generation = attachmentGeneration;
    await ensureAttached();
    if (generation !== attachmentGeneration) return;

    latestSettings = settings;
    void logE2EEvent("datasource_initialized", {
      source: settings.source,
      apiBaseUrl: settings.apiBaseUrl,
      dakenCounterV3Port: settings.dakenCounterV3Port,
      sourcePaths: settings.sourcePaths,
    });

    if (settings.source === DAKEN_COUNTER_V3_SOURCE) {
      appliedConfigKey = createConfigKey(settings);
      if (isTauriRuntime()) {
        const currentWatcherState = internalStore.getState().watcherState;
        if (
          currentWatcherState.source !== null &&
          currentWatcherState.source !== DAKEN_COUNTER_V3_SOURCE &&
          currentWatcherState.status !== "IDLE"
        ) {
          try {
            const stoppedPayload = await stopSourceWatcher();
            internalStore.setState((state) => ({
              ...state,
              watcherState: mapWatcherState(stoppedPayload),
            }));
          } catch {
            // noop: legacy watcher may already be inactive
          }
        }
      }

      syncDakenCounterV3RoomLifecycle(roomStore.getState().snapshot);
      return;
    }

    setDakenApiPort(null);

    if (!isTauriRuntime()) {
      return;
    }

    const missingPathMessage = getMissingPathMessage(settings.source, settings.sourcePaths);
    if (missingPathMessage) {
      appliedConfigKey = null;
      const currentWatcherState = internalStore.getState().watcherState;
      if (currentWatcherState.source !== null && currentWatcherState.status !== "IDLE") {
        try {
          const stoppedPayload = await stopSourceWatcher();
          internalStore.setState((state) => ({
            ...state,
            watcherState: mapWatcherState(stoppedPayload),
          }));
        } catch {
          // Keep the UI actionable even if the previous watcher has already exited.
        }
      }

      internalStore.setState((state) => ({
        ...state,
        watcherState: {
          ...state.watcherState,
          status: "IDLE",
          source: settings.source,
          watchedPaths: [],
          detail: missingPathMessage,
          lastEventAt: null,
        },
      }));
      roomStore.reportSourceUnavailable(missingPathMessage);
      roomStore.setSourceAvailability(false);
      eventRoomStore.reportSourceUnavailable(missingPathMessage);
      eventRoomStore.setSourceAvailability(false);
      return;
    }

    const nextConfigKey = createConfigKey(settings);
    const currentState = internalStore.getState().watcherState;
    if (!options.force && appliedConfigKey === nextConfigKey && currentState.status === "RUNNING") {
      return;
    }

    try {
      const payload = await startSourceWatcher({
        source: settings.source,
        sourcePaths: settings.sourcePaths,
        apiBaseUrl: settings.apiBaseUrl,
      });

      appliedConfigKey = nextConfigKey;
      internalStore.setState((state) => ({
        ...state,
        watcherState: mapWatcherState(payload),
      }));
      roomStore.setSourceAvailability(true);
      eventRoomStore.setSourceAvailability(true);
      void logE2EEvent("watcher_started", {
        source: settings.source,
        watchedPaths: payload.watchedPaths,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Failed to start watcher.";
      internalStore.setState((state) => ({
        ...state,
        watcherState: {
          ...state.watcherState,
          status: "ERROR",
          source: settings.source,
          detail: errorMessage,
          watchedPaths: [],
          lastEventAt: new Date().toISOString(),
        },
      }));
      roomStore.reportSourceUnavailable(errorMessage);
      roomStore.setSourceAvailability(false);
      eventRoomStore.reportSourceUnavailable(errorMessage);
      eventRoomStore.setSourceAvailability(false);
    }
  },
  async stop(): Promise<void> {
    latestSettings = null;
    setDakenApiPort(null);
    await ensureAttached();

    if (!isTauriRuntime()) {
      return;
    }

    try {
      const payload = await stopSourceWatcher();
      appliedConfigKey = null;
      internalStore.setState((state) => ({
        ...state,
        watcherState: mapWatcherState(payload),
      }));
    } catch (error) {
      internalStore.setState((state) => ({
        ...state,
        watcherState: {
          ...state.watcherState,
          status: "ERROR",
          detail: error instanceof Error ? error.message : "Failed to stop watcher.",
          lastEventAt: new Date().toISOString(),
        },
      }));
    }
  },
  syncRoomSnapshot(snapshot: RoomStateSnapshot | null): void {
    syncDakenCounterV3RoomLifecycle(snapshot);
  },
  syncEventRoomSnapshot(snapshot: EventRoomSnapshot | null): void {
    latestEventRoomSnapshot = snapshot;
    syncDakenCounterV3RoomLifecycle(roomStore.getState().snapshot);
  },
};

export function useSourceStore<TSelected>(
  selector: (state: SourceStoreState) => TSelected,
): TSelected {
  return useExternalStore(internalStore, selector);
}
