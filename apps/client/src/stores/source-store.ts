import { SOURCE_OPTIONS, type ChartSearchEntry, type EventRoomSnapshot, type ExpectedKey, type RoomStateSnapshot } from "@infinitas/shared";
import { isTauriRuntime } from "../services/tauri-bridge";
import { logE2EEvent } from "../services/e2e-observability";
import { submitParsedSourceChange } from "../services/source-submission";
import {
  configureDakenApi, dakenApiEndpoint, fetchDakenApiState, findDakenApiChart, isNonNegativeInteger, listenToDakenApi,
  parseDakenApiPlay, parseDakenApiPlayChart, parseDakenApiResult, parseDakenApiSelect, type DakenApiChartObservation, type DakenApiObservation,
  type DakenApiPlayUpdate, type DakenApiResultUpdate, type DakenApiScreenUpdate, type DakenApiSelectUpdate,
  type DakenApiStatus,
} from "../services/daken-api";
import { isDevControlObservationCurrent } from "../dev-control/adapter-source-gate";
import { getActiveParticipationMode } from "../services/participation-mode";
import { canSendEventLiveScore } from "../services/event-live-score";
import { LIVE_SCORE_EXPIRY_MS, type LiveScoreObservation } from "../services/live-score-timeline";
import { roomStore } from "./room-store";
import { eventRoomStore } from "./event-room-store";
import { createExternalStore, useExternalStore } from "./create-store";
import { isValidPortNumber, type ClientSettings } from "./settings-store";

type ConnectionStatus = "IDLE" | "CONNECTING" | "RUNNING" | "ERROR" | "UNAVAILABLE";

export interface SourceStoreState {
  connectionStatus: ConnectionStatus;
  dakenSelect: DakenApiChartObservation | null;
  dakenScreenMode: string | null;
  activeUnresolvedDialog: SourceUnresolvedDialog | null;
  unresolvedDialogQueue: SourceUnresolvedDialog[];
}

export interface SourceUnresolvedDialog {
  expectedChart?: { title: string; playStyle: ExpectedKey["play_style"]; difficulty: string };
  chart: {
    title: string;
    titleSearchKey: string;
    playStyle: "SP" | "DP";
    difficulty: string;
    metricLabel: "EX SCORE" | "BP";
    metricValue: number;
  };
}

type SourceSettings = Pick<ClientSettings, "apiBaseUrl" | "dakenCounterV3Port">;

let attachedListener: (() => void) | null = null;
let attachPromise: Promise<void> | null = null;
let attachmentGeneration = 0;
let latestSettings: SourceSettings | null = null;
let settingsVisible = false;
let dakenApiPort: number | null = null;
let dakenApiRevision = "";
let dakenApiConnection: number | null = null;
let dakenApiCaptureReady: boolean | null = null;
let dakenApiScreenMode: string | null = null;
let lastSelectEnvelope: DakenApiSelectUpdate["envelope"] | null = null;
let screenUpdates = 0;
let selectUpdates = 0;
let refreshRequest = 0;
let dakenApiCommands = Promise.resolve();
let dakenApiResults = Promise.resolve();
let dakenApiSession: string | null = null;
let dakenApiConfirmation = 0;
interface ReceivedLiveScore {
  sample: LiveScoreObservation;
  receivedAtMs: number;
}

interface NormalLiveChartCheck {
  key: string;
  chart: DakenApiChartObservation;
  status: "pending" | "matched" | "retry";
  latest?: ReceivedLiveScore;
}

interface DakenApiPlaySession {
  session: string;
  id: string;
  round: string | null;
  liveConnection: number | null;
  captureLost?: boolean;
  endedSeen?: boolean;
  lastLive?: ReceivedLiveScore;
  liveScorePublished?: boolean;
  liveChartMismatch?: boolean;
  normalChart?: NormalLiveChartCheck;
  eventChart?: { key: string; matched: boolean; latest: ReceivedLiveScore | null };
}
let dakenApiPlay: DakenApiPlaySession | null = null;
let lastDakenPhase: string | null = null;
let latestEventRoomSnapshot: EventRoomSnapshot | null = null;

const [DAKEN_COUNTER_V3_SOURCE] = SOURCE_OPTIONS;
const DAKEN_COUNTER_V3_ORIGIN_LABEL = "打鍵カウンタv3";
const DAKEN_COUNTER_V3_WARNING_MESSAGE =
  "打鍵カウンタv3 に接続できませんでした。起動状態、ローカルAPI、ポート番号を確認してください。";
const DAKEN_COUNTER_V3_CAPTURE_WARNING =
  "ゲーム画面を読み取れません。打鍵カウンタv3 の映像設定を確認してください。";
// Allow time for v3's 10-second result bridge and the gap since the last valid sample.
const DAKEN_RESULT_BRIDGE_MS = 12_000;

const initialState: SourceStoreState = {
  connectionStatus: "IDLE",
  dakenSelect: null,
  dakenScreenMode: null,
  activeUnresolvedDialog: null,
  unresolvedDialogQueue: [],
};

const internalStore = createExternalStore<SourceStoreState>(initialState);

interface DakenCounterV3RoundContext {
  expectedKey: ExpectedKey;
  expectedTitle: string;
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
    return { expectedKey: snapshot.selected_chart.expected_key, expectedTitle: snapshot.selected_chart.display.title,
      identity: JSON.stringify([snapshot.room_id, snapshot.generation, snapshot.event_id, snapshot.current_round_id,
        snapshot.selection_revision, event.playerId, snapshot.selected_chart.expected_key]) };
  }
  const normal = roomStore.getState();
  const room = normal.snapshot;
  if (normal.connectionStatus !== "CONNECTED" || room?.room_state !== "PLAYING" || !room.current_round) return null;
  const currentRound = room.current_round;
  return { expectedKey: currentRound.expected_key,
    expectedTitle: room.frozen_rounds.find(round => round.round_index === currentRound.round_index)?.display.title ??
      currentRound.expected_key.title_search_key,
    identity: JSON.stringify([room.room_id, room.generation, room.current_match_id, currentRound.round_index,
      currentRound.round_started_at, currentRound.expected_key]) };
}

function matchesExpectedChart(chart: ChartSearchEntry, expected: ExpectedKey): boolean {
  return chart.play_style === expected.play_style && chart.difficulty === expected.difficulty &&
    chart.title_search_key === expected.title_search_key &&
    (expected.chart_id == null || chart.chart_id === expected.chart_id);
}

async function resolveCurrentChart(observation: DakenApiChartObservation, expected: ExpectedKey, apiBaseUrl: string) {
  if (observation.playStyle !== expected.play_style || observation.difficulty !== expected.difficulty) {
    return null;
  }

  const chart = await findDakenApiChart(apiBaseUrl, observation);
  return chart && matchesExpectedChart(chart, expected) ? chart : null;
}

function isEventParticipation(): boolean {
  return latestEventRoomSnapshot !== null || getActiveParticipationMode() === "HOST_EVENT";
}

function stopLocalLiveScore(): void {
  if (isEventParticipation()) {
    if (dakenApiPlay?.eventChart) dakenApiPlay.eventChart.latest = null;
    eventRoomStore.publishLocalLiveScore(null);
  } else {
    if (dakenApiPlay) delete dakenApiPlay.lastLive;
    roomStore.publishLocalLiveScore(null);
  }
}

function effectiveSourcePhase(snapshot: RoomStateSnapshot | null): string | null {
  return latestEventRoomSnapshot?.phase ?? snapshot?.room_state ?? null;
}

function updateConnectionStatus(connectionStatus: ConnectionStatus): void {
  internalStore.setState((state) => ({
    ...state, connectionStatus,
    ...(connectionStatus === "RUNNING" ? {} : { dakenSelect: null, dakenScreenMode: null }),
  }));
}

function setDakenApiPort(port: number | null, retryDisconnected = false): void {
  if (!isTauriRuntime()) return;
  const retry = retryDisconnected && port !== null && dakenApiConnection === null;
  if (port === dakenApiPort && !retry) return;
  stopLocalLiveScore();
  dakenApiPort = port;
  const revision = crypto.randomUUID();
  dakenApiRevision = revision;
  dakenApiConnection = null;
  dakenApiCaptureReady = null;
  dakenApiScreenMode = null;
  lastSelectEnvelope = null;
  refreshRequest++;
  dakenApiPlay = null;
  dakenApiResults = Promise.resolve();
  updateConnectionStatus(port === null ? "IDLE" : "CONNECTING");

  // Order start, stop and port changes even when settings change while IPC is in flight.
  dakenApiCommands = dakenApiCommands.then(async () => {
    if (revision === dakenApiRevision) await configureDakenApi(port, revision);
  }).catch(error => {
    if (port !== null && revision === dakenApiRevision) {
      dakenApiPort = null;
      updateConnectionStatus("ERROR");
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
  if (dakenApiConnection !== previousConnection) {
    lastSelectEnvelope = null;
    // An initial connection can arrive during a manual refresh. Its topic
    // updates take precedence, while the refresh can still fill missing topics.
    if (previousConnection !== null) refreshRequest++;
  }
  if (!status.connected) {
    dakenApiCaptureReady = null;
    dakenApiScreenMode = null;
    if (isEventParticipation()) {
      stopLocalLiveScore();
    } else if (dakenApiPlay) {
      // A lost source connection cannot finish a play. Let its visible score expire.
      delete dakenApiPlay.lastLive;
    }
  }
  if (status.connected) {
    updateConnectionStatus("RUNNING");
    reportDakenApiAvailability(true);
    void logE2EEvent(previousConnection === null && status.connection > 1 ? "reconnect_succeeded" : "watcher_started", {
      source: DAKEN_COUNTER_V3_SOURCE,
      watchedPaths: [dakenApiEndpoint(dakenApiPort)],
    });
  } else if (internalStore.getState().connectionStatus !== "ERROR") {
    dakenApiResults = Promise.resolve();
    updateConnectionStatus("ERROR");
    reportDakenApiAvailability(false);
    void logE2EEvent("reconnect_started", { source: DAKEN_COUNTER_V3_SOURCE });
  }
}

function isCurrentDakenApiUpdate(update: { revision: string; connection: number }): boolean {
  return update.revision === dakenApiRevision && update.connection === dakenApiConnection;
}

function handleDakenApiSelect(update: DakenApiSelectUpdate): void {
  if (!isCurrentDakenApiUpdate(update)) return;
  const { envelope } = update;
  if (lastSelectEnvelope?.session_id === envelope.session_id && lastSelectEnvelope.sequence >= envelope.sequence) return;
  lastSelectEnvelope = envelope;
  selectUpdates++;
  internalStore.setState(state => ({ ...state, dakenSelect: parseDakenApiSelect(update) }));
}

function handleDakenApiScreen(update: DakenApiScreenUpdate): void {
  if (!isCurrentDakenApiUpdate(update)) return;
  const { session_id: session, play_id: id, data } = update.envelope;
  const previousMode = dakenApiScreenMode;
  dakenApiScreenMode = data.mode;
  screenUpdates++;
  if (data.mode !== internalStore.getState().dakenScreenMode) {
    internalStore.setState(state => ({ ...state, dakenScreenMode: data.mode }));
  }
  const play = dakenApiPlay;
  const eventParticipation = isEventParticipation();
  if (!update.snapshot && play?.session === session && play.liveConnection === update.connection) {
    if (data.capture_ready === false) play.captureLost = true;
    const leftPlay = previousMode === "play" && data.mode === "init" && data.capture_ready === true;
    if (!play.endedSeen && (id === null || id === play.id) && (leftPlay || data.mode === "result") &&
        (!eventParticipation || data.capture_ready === true) &&
        play.round === currentDakenCounterV3RoundContext()?.identity) {
      play.endedSeen = true;
      if (eventParticipation) {
        holdEventLiveScore(play);
      } else if (!play.normalChart || play.normalChart.status === "matched") {
        holdNormalLiveScore(play, play.lastLive);
      }
    }
  }
  if ((!data.capture_ready && eventParticipation) ||
      (data.mode === "play" && (eventParticipation || (data.capture_ready && id !== null)) &&
        (play?.session !== session || play.id !== id))) {
    stopLocalLiveScore();
  }
  if (typeof data.capture_ready === "boolean" && data.capture_ready !== dakenApiCaptureReady) {
    dakenApiCaptureReady = data.capture_ready;
    if (effectiveSourcePhase(roomStore.getState().snapshot) === "PLAYING") {
      reportDakenApiAvailability(data.capture_ready, DAKEN_COUNTER_V3_CAPTURE_WARNING);
    }
  }
  if (data.mode !== "play" || !data.capture_ready || !id) return;

  if (dakenApiPlay?.session !== session || dakenApiPlay.id !== id) {
    // Replayed screen state alone cannot assign an already ongoing play to a new round.
    dakenApiPlay = {
      session, id,
      round: update.snapshot ? null : currentDakenCounterV3RoundContext()?.identity ?? null,
      liveConnection: update.snapshot ? null : update.connection,
    };
  }
}

function handleDakenApiPlay(update: DakenApiPlayUpdate): void {
  if (!isCurrentDakenApiUpdate(update)) return;
  const { session_id: session, play_id: id, data } = update.envelope;
  const play = dakenApiPlay;
  const eventParticipation = isEventParticipation();
  const finished = data.active === false && data.valid === true;
  const terminalWithoutId = id === null && (eventParticipation ? data.active === false : finished);
  const round = currentDakenCounterV3RoundContext();
  if (play?.session !== session || (play.id !== id && !terminalWithoutId) ||
      play.liveConnection !== update.connection || !round || round.identity !== play.round) return;
  if (eventParticipation) {
    handleEventLivePlay(play, round, update);
    return;
  }
  if (data.valid !== true || play.liveChartMismatch) return;
  const { expectedKey, expectedTitle } = round;
  const music = data.music;
  const title = typeof music?.title === "string" ? music.title.trim().toLowerCase() : "";
  if ((music?.style && music.style !== expectedKey.play_style) ||
      (music?.difficulty && music.difficulty !== expectedKey.difficulty)) {
    rejectNormalLiveChart(play);
    return;
  }

  const settings = latestSettings;
  let chart = play.normalChart?.chart;
  if (title && title !== expectedTitle.trim().toLowerCase() && title !== expectedKey.title_search_key.toLowerCase()) {
    const parsed = parseDakenApiPlayChart(update);
    if (!parsed || !settings) {
      rejectNormalLiveChart(play);
      return;
    }
    chart = parsed;
  }

  const canRead = finished || (!play.endedSeen && dakenApiScreenMode === "play" && dakenApiCaptureReady === true);
  const sample = canRead ? parseDakenApiPlay(update) : null;
  if (chart && settings) {
    checkNormalLiveChart(play, round, update, settings.apiBaseUrl, chart, sample);
    return;
  }
  if (sample && !chart) publishNormalLiveScore(play, { sample, receivedAtMs: performance.now() });
}

function rejectNormalLiveChart(play: DakenApiPlaySession): void {
  // Keep the rejection for later frames that omit music.
  play.liveChartMismatch = true;
  delete play.normalChart;
  if (play.lastLive) stopLocalLiveScore();
}

function holdNormalLiveScore(play: DakenApiPlaySession, reading: ReceivedLiveScore | undefined): void {
  const expiryMs = play.captureLost ? LIVE_SCORE_EXPIRY_MS : DAKEN_RESULT_BRIDGE_MS;
  if (reading && performance.now() - reading.receivedAtMs < expiryMs) {
    // Keep the last reading visible while the terminal frame is still in flight.
    sendNormalLiveScore(play, { ...reading.sample, active: false, valid: true });
  }
}

function publishNormalLiveScore(play: DakenApiPlaySession, reading: ReceivedLiveScore): void {
  if (reading.sample.active === false) play.liveConnection = null;
  sendNormalLiveScore(play, reading.sample);
  if (reading.sample.active !== false && play.liveScorePublished &&
      reading.sample.elapsed_ms >= (play.lastLive?.sample.elapsed_ms ?? 0)) {
    play.lastLive = reading;
  }
}

function sendNormalLiveScore(play: DakenApiPlaySession, sample: LiveScoreObservation): void {
  if (roomStore.publishLocalLiveScore(sample, !play.liveScorePublished)) play.liveScorePublished = true;
}

function checkNormalLiveChart(
  play: DakenApiPlaySession,
  round: DakenCounterV3RoundContext,
  update: DakenApiPlayUpdate,
  apiBaseUrl: string,
  chart: DakenApiChartObservation,
  sample: LiveScoreObservation | null,
): void {
  const key = JSON.stringify([apiBaseUrl, chart]);
  const previous = play.normalChart;
  const check: NormalLiveChartCheck = previous?.key === key ? previous : { key, chart, status: "retry" };
  play.normalChart = check;
  if (check.status === "matched") {
    if (sample) publishNormalLiveScore(play, { sample, receivedAtMs: performance.now() });
    return;
  }

  if (sample && (sample.active === false || check.latest?.sample.active !== false)) {
    check.latest = { sample, receivedAtMs: performance.now() };
  }
  if (check.status === "pending") return;

  check.status = "pending";
  let changed = false;
  const checkRound = () => { changed ||= currentDakenCounterV3RoundContext()?.identity !== round.identity; };
  const stopNormal = roomStore.subscribe(checkRound);
  const stopEvent = eventRoomStore.subscribe(checkRound);
  function clearPending() {
    check.status = "retry";
    delete check.latest;
  }
  void resolveCurrentChart(chart, round.expectedKey, apiBaseUrl).then(resolved => {
    if (dakenApiPlay !== play || play.normalChart !== check) return;
    if (changed || !isCurrentDakenApiUpdate(update) || latestSettings?.apiBaseUrl !== apiBaseUrl ||
        isEventParticipation() || currentDakenCounterV3RoundContext()?.identity !== round.identity) {
      clearPending();
      return;
    }
    if (!resolved) {
      rejectNormalLiveChart(play);
      return;
    }

    check.status = "matched";
    const latest = check.latest;
    delete check.latest;
    if (latest?.sample.active === false) {
      publishNormalLiveScore(play, latest);
    } else if (play.endedSeen) {
      holdNormalLiveScore(play, latest ?? play.lastLive);
    } else if (latest && dakenApiScreenMode === "play" && dakenApiCaptureReady === true &&
        performance.now() - latest.receivedAtMs < LIVE_SCORE_EXPIRY_MS) {
      publishNormalLiveScore(play, latest);
    }
  }).catch(clearPending).finally(() => { stopNormal(); stopEvent(); });
}

function holdEventLiveScore(play: DakenApiPlaySession): void {
  const chart = play.eventChart;
  const latest = chart?.latest;
  if (!chart?.matched || !latest || play.captureLost ||
      performance.now() - latest.receivedAtMs >= DAKEN_RESULT_BRIDGE_MS) return;
  eventRoomStore.publishLocalLiveScore({ ...latest.sample, active: false, valid: true });
}

function handleEventLivePlay(play: DakenApiPlaySession, round: DakenCounterV3RoundContext, update: DakenApiPlayUpdate): void {
  const { snapshot, playerId } = eventRoomStore.getState();
  const settings = latestSettings;
  if (!snapshot || !playerId || !settings || !canSendEventLiveScore(snapshot, playerId)) return;
  const { active, valid } = update.envelope.data;
  if (valid === false) {
    if (active === false && !play.endedSeen) {
      play.endedSeen = true;
      if (dakenApiCaptureReady === true) holdEventLiveScore(play);
    }
    return;
  }
  if (active === false) play.liveConnection = null;
  if (active && (play.endedSeen || dakenApiScreenMode !== "play" || dakenApiCaptureReady !== true)) return;
  const sample = parseDakenApiPlay(update);
  if (!sample) return;
  const reading = { sample, receivedAtMs: performance.now() };
  const chart = parseDakenApiPlayChart(update);
  if (!chart) {
    if (active === false && play.eventChart) {
      play.eventChart.latest = reading;
      if (play.eventChart.matched) eventRoomStore.publishLocalLiveScore(sample);
    }
    return;
  }
  const key = JSON.stringify([settings.apiBaseUrl, chart]);
  if (play.eventChart?.key === key) {
    play.eventChart.latest = reading;
    if (play.eventChart.matched) eventRoomStore.publishLocalLiveScore(sample);
    return;
  }
  if (play.eventChart?.matched) stopLocalLiveScore();
  const pending: NonNullable<DakenApiPlaySession["eventChart"]> = { key, latest: reading, matched: false };
  play.eventChart = pending;
  let changed = false;
  const stop = eventRoomStore.subscribe(() => {
    changed ||= currentDakenCounterV3RoundContext()?.identity !== round.identity;
  });
  void resolveCurrentChart(chart, round.expectedKey, settings.apiBaseUrl).then(resolved => {
    if (dakenApiPlay !== play || play.eventChart !== pending) return;
    if (changed || !isCurrentDakenApiUpdate(update) || latestSettings?.apiBaseUrl !== settings.apiBaseUrl) {
      delete play.eventChart;
      return;
    }
    if (!resolved) return;
    pending.matched = true;
    const latest = pending.latest;
    if (!latest) return;
    if (play.endedSeen && latest.sample.active !== false) {
      holdEventLiveScore(play);
    } else {
      eventRoomStore.publishLocalLiveScore(latest.sample);
    }
  }).catch(() => {
    // A failed lookup cannot authorize this play. A later frame can try again.
    if (play.eventChart === pending) delete play.eventChart;
  }).finally(stop);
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
    const chart = await findDakenApiChart(settings.apiBaseUrl, observation)
      .catch(error => {
        console.warn("打鍵カウンタv3: chart lookup failed.", error);
        return null;
      });
    if (!stillCurrent()) return;

    if (!chart) {
      showUnresolvedResult(observation);
      void logE2EEvent("normalize_failed", { source: DAKEN_COUNTER_V3_SOURCE, message: "Chart could not be confirmed." });
      return;
    }
    if (!matchesExpectedChart(chart, round.expectedKey)) {
      showMismatchedResult(observation, chart, round);
      void logE2EEvent("normalize_failed", { source: DAKEN_COUNTER_V3_SOURCE, message: "Result differs from the current chart." });
      return;
    }

    const resolved = { ...observation, chartId: chart.chart_id, titleSearchKey: chart.title_search_key };
    void logE2EEvent("file_detected", { source: DAKEN_COUNTER_V3_SOURCE, filePath: endpoint });
    void logE2EEvent("file_parsed", { source: DAKEN_COUNTER_V3_SOURCE, observationCount: 1, sourceFingerprint });
    const outcome = submitParsedSourceChange({
      source: DAKEN_COUNTER_V3_SOURCE,
      filePath: endpoint,
      fileSizeBytes: 0,
      observations: [resolved],
    }, DAKEN_COUNTER_V3_ORIGIN_LABEL);
    if (!outcome.ok) roomStore.noteLocalEvent(`Source auto-submit skipped: ${outcome.message}`);
    void logE2EEvent(outcome.ok ? "normalize_succeeded" : "normalize_failed", {
      source: DAKEN_COUNTER_V3_SOURCE, message: outcome.message,
    });
  }).catch(error => console.warn("打鍵カウンタv3: result processing failed.", error))
    .finally(() => { stopNormal(); stopEvent(); });
}

function syncDakenCounterV3RoomLifecycle(snapshot: RoomStateSnapshot | null, retryDisconnected = false): void {
  const settings = latestSettings;
  if (!isTauriRuntime() || !attachedListener) return;
  const phase = effectiveSourcePhase(snapshot);
  const enteredPlaying = phase === "PLAYING" && lastDakenPhase !== "PLAYING";
  lastDakenPhase = phase;
  if (!settings || (!settingsVisible && (phase === null || phase === "CLOSED"))) {
    setDakenApiPort(null);
    return;
  }
  if (!isValidPortNumber(settings.dakenCounterV3Port)) {
    setDakenApiPort(null);
    updateConnectionStatus("ERROR");
    reportDakenApiAvailability(false);
    return;
  }
  setDakenApiPort(settings.dakenCounterV3Port, retryDisconnected);
  if (enteredPlaying) {
    if (dakenApiCaptureReady === false) reportDakenApiAvailability(false, DAKEN_COUNTER_V3_CAPTURE_WARNING);
    else reportDakenApiAvailability(dakenApiConnection !== null);
  }
}

function showMismatchedResult(observation: DakenApiObservation, chart: ChartSearchEntry, round: DakenCounterV3RoundContext): void {
  queueResultDialog({ ...observation, title: chart.title }, {
    title: round.expectedTitle, playStyle: round.expectedKey.play_style, difficulty: round.expectedKey.difficulty,
  });
}

function showUnresolvedResult(observation: DakenApiObservation): void {
  queueResultDialog(observation);
  void logE2EEvent("unresolved_alias_dialog_opened", { source: DAKEN_COUNTER_V3_SOURCE });
}

function queueResultDialog(observation: DakenApiObservation, expectedChart?: SourceUnresolvedDialog["expectedChart"]): void {
  const winMetric = latestEventRoomSnapshot?.settings.win_metric ?? roomStore.getState().snapshot?.settings.win_metric;
  if (!winMetric) return;
  const dialog: SourceUnresolvedDialog = {
    ...(expectedChart ? { expectedChart } : {}),
    chart: {
      title: observation.title,
      titleSearchKey: observation.titleSearchKey,
      playStyle: observation.playStyle,
      difficulty: observation.difficulty,
      metricLabel: winMetric === "SCORE" ? "EX SCORE" : "BP",
      metricValue: winMetric === "SCORE" ? observation.score : observation.misscount,
    },
  };
  internalStore.setState((state) => state.activeUnresolvedDialog
    ? { ...state, unresolvedDialogQueue: [...state.unresolvedDialogQueue, dialog] }
    : { ...state, activeUnresolvedDialog: dialog });
}

async function ensureAttached(): Promise<void> {
  if (attachedListener) return;
  if (attachPromise) return attachPromise;
  if (!isTauriRuntime()) {
    updateConnectionStatus("UNAVAILABLE");
    return;
  }
  const generation = attachmentGeneration;
  attachPromise = (async () => {
    try {
      const stop = await listenToDakenApi(handleDakenApiStatus, handleDakenApiResult, handleDakenApiScreen, handleDakenApiPlay, handleDakenApiSelect);
      if (generation !== attachmentGeneration) {
        stop();
        return;
      }
      attachedListener = stop;
    } catch (error) {
      if (generation !== attachmentGeneration) return;
      updateConnectionStatus("ERROR");
      reportDakenApiAvailability(false);
      console.warn("打鍵カウンタv3: local API listener setup failed.", error);
    } finally {
      if (generation === attachmentGeneration) attachPromise = null;
    }
  })();
  return attachPromise;
}

export const sourceStore = {
  ...internalStore,
  async refreshDakenApiState(): Promise<boolean> {
    const port = latestSettings?.dakenCounterV3Port;
    if (port === undefined || !isValidPortNumber(port)) return false;
    await ensureAttached();
    if (!attachedListener || port !== latestSettings?.dakenCounterV3Port) return false;
    syncDakenCounterV3RoomLifecycle(roomStore.getState().snapshot, true);
    if (dakenApiPort !== port) return false;
    const request = ++refreshRequest;
    const previousScreen = screenUpdates;
    const previousSelect = selectUpdates;
    try {
      if (dakenApiConnection === null) {
        await dakenApiCommands;
        if (request !== refreshRequest || dakenApiPort !== port) return false;
      }
      const snapshot = await fetchDakenApiState(port);
      if (request !== refreshRequest) return dakenApiConnection !== null;
      internalStore.setState(state => ({
        ...state,
        dakenScreenMode: previousScreen === screenUpdates ? snapshot.screenMode : state.dakenScreenMode,
        dakenSelect: previousSelect === selectUpdates ? snapshot.select : state.dakenSelect,
      }));
      return true;
    } catch {
      return false;
    }
  },
  closeUnresolvedDialog(): void {
    internalStore.setState((state) => ({
      ...state,
      activeUnresolvedDialog: state.unresolvedDialogQueue[0] ?? null,
      unresolvedDialogQueue: state.unresolvedDialogQueue.slice(1),
    }));
  },
  detach(): void {
    attachmentGeneration++;
    attachedListener?.();
    attachedListener = null;
    attachPromise = null;
    latestSettings = null;
    latestEventRoomSnapshot = null;
    lastDakenPhase = null;
    settingsVisible = false;
    setDakenApiPort(null);
    internalStore.setState(initialState);
  },
  async start(settings: SourceSettings): Promise<void> {
    latestSettings = settings;
    const generation = attachmentGeneration;
    await ensureAttached();
    if (generation !== attachmentGeneration || settings !== latestSettings) return;
    void logE2EEvent("datasource_initialized", {
      source: DAKEN_COUNTER_V3_SOURCE,
      apiBaseUrl: settings.apiBaseUrl,
      dakenCounterV3Port: settings.dakenCounterV3Port,
    });
    syncDakenCounterV3RoomLifecycle(roomStore.getState().snapshot);
  },
  setSettingsVisible(visible: boolean): void {
    settingsVisible = visible;
    syncDakenCounterV3RoomLifecycle(roomStore.getState().snapshot);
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
