import { translate, useText, type MessageKey } from "../i18n";
import { RoomLanguageSettings } from "../features/settings/LanguageSettingsSection";
import { OverlayLobbyShortcut } from "../features/overlay/OverlayControls";
import {
  AUTO_REMATCH_RESULT_SECONDS,
  BPL4_ROUNDS,
  BPL_ROUNDS,
  CHART_DIFFICULTIES,
  CHART_SEARCH_PAGE_SIZE,
  HOST_SKIP_UNLOCK_SECONDS,
  MATCH_TTL_MINUTES,
  type ChartSearchEntry,
  type ChartSearchQuery,
  type CurrentRoundSnapshot,
  type ResultReadyPayload,
  type RoomPlayerSnapshot,
  type RoomStateSnapshot,
} from "@infinitas/shared";
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  ExternalLink,
  Share2,
  ShieldAlert,
  Volume2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DebugInjectionPanel } from "../components/DebugInjectionPanel";
import { RoomReconnectBanner } from "../components/RoomReconnectBanner";
import { ratedBlockReasonKey } from "../i18n/notices";
import { QuickChat, type QuickChatPad } from "../components/QuickChat";
import { RoomGamepad, RoomPadButton } from "../features/room/RoomGamepad";
import type { PadFeedback, RoomPadPhase, RoomPadTarget } from "../features/room/room-gamepad-model";
import {
  findVisualScenarioChart,
  findVisualScenarioChartByChartKey,
  getVisualScenario,
  listVisualScenarioCharts,
} from "../dev/visual-scenarios";
import {
  RoomArenaPresentational,
  type RoomArenaFinalResultPlayerSummary,
  type RoomArenaControlledState,
  type RoomArenaLogEntry,
  type RoomArenaMatchInfoItem,
  type RoomArenaPlayer,
  type RoomArenaResultPhasePlayerSummary,
} from "../components/RoomArena";
import {
  RoomBPLPresentational,
  type RoomBPLControlledState,
  type RoomBPLPlayer,
} from "../components/RoomBPL";
import {
  buildArenaControlledProps,
  buildBplControlledProps,
} from "../features/room/room-page-compose";
import { getServerTimeCorrectedNowMs, resolvePlayingRoundPresentation } from "../features/room/round-phase";
import { getAuthoritativePickingCountdownSeconds } from "../features/room/picking-countdown";
import { useChartSearch, useDebouncedSearchKeyword } from "../features/room/chart-search";
import { useDakenCursorPicker } from "../features/room/use-daken-cursor-picker";
import { DakenCursorCard } from "../components/DakenCursorCard";
import {
  formatQuickChatMessage,
  getVisibleQuickChatBubbles,
  readQuickChatMessages,
} from "../features/room/quick-chat";
import {
  resolveSongVersionDbValue,
  resolveSongVersionLabel,
  SongSearchModalView,
  type SongSearchModalSong,
} from "../components/SongSearchModalView";
import { useClipboardFeedback } from "../features/room/presentation-hooks";
import {
  buildPresentationPlayerMaps,
  formatCloseReasonLabel,
  formatCountdown,
  getDifficultyFromShortLabel,
  getDifficultyShortLabel,
  type RoomHistoryItem,
  type RoomSong,
} from "../features/room/presentation-shared";
import { runtimeConfig } from "../runtime/runtime-config";
import { useLocalResultArchiveStore } from "../services/result-archive";
import { logClientShareAnalytics } from "../services/share-analytics";
import { listCharts, listRoomCharts } from "../services/worker-api-client";
import {
  clearRoomPresentationSeOverride,
  getRoomPresentationSeOverride,
  playLobbyNotificationSound,
  setRoomPresentationSeOverride,
  useVoicePlaybackStore,
} from "../services/voice-announcer";
import { openExternalUrl } from "../services/tauri-bridge";
import { roomStore, useRoomStore, type RoomConnectionStatus } from "../stores/room-store";
import { RoomLiveScore } from "../components/RoomLiveScore";
import { isVoicePlaybackEnabled, useSettingsStore } from "../stores/settings-store";
import { useSongPackCatalog } from "../services/song-pack-catalog";
import { isSongUnlockUnset, previewSongUnlockFilter } from "../features/room/song-unlock-summary";
import { SongUnlockSummary } from "../components/SongUnlockSummary";
import { formatDateTime, stringifyJson } from "../utils/format";

type DisplayExpectedKey = {
  play_style: string;
  difficulty: string;
  title_search_key: string;
  chart_id?: number | null;
};

type ParsedResultPlayer = {
  playerId: string;
  displayName: string;
  totalPoints: number | null;
  totalExScore: number | null;
  roundWins: number | null;
  lastConfirmedAt: string | null;
};

type ParsedResultRound = {
  roundIndex: number;
  title: string;
  level: number | null;
  artist: string | null;
  expectedKey: DisplayExpectedKey | null;
  winnerPlayerIds: string[];
  results: Array<{
    playerId: string;
    displayName: string;
    metricValue: number | null;
    arenaPoints: number | null;
  }>;
};

type ChartSearchEntryWithVersion = ChartSearchEntry & {
  version?: string | null;
};

const BPL_PICK_CUTIN_SECONDS = 3;
const BPL_RESULT_PHASE_SECONDS = 10;
const ARENA_RESULT_PHASE_SECONDS = 10;
const DEFAULT_JOIN_PAGE_URL = "https://tts1374.github.io/infinitas_arena/join/";
const X_SHARE_HASHTAGS = ["INFINITAS_ARENA"] as const;

function isBplMode(mode: RoomStateSnapshot["settings"]["mode"]): boolean {
  return mode === "BPL" || mode === "BPL4";
}

function isBplFourStageMode(mode: RoomStateSnapshot["settings"]["mode"]): boolean {
  return mode === "BPL4";
}

function getBplStageCount(mode: RoomStateSnapshot["settings"]["mode"]): number {
  return isBplFourStageMode(mode) ? BPL4_ROUNDS : BPL_ROUNDS;
}

function getBplStageLabel(mode: RoomStateSnapshot["settings"]["mode"]): string {
  return `${getBplStageCount(mode)} STAGE`;
}

function getArchiveTone(status: string): string {
  if (status === "READY") {
    return "ok";
  }
  if (status === "ERROR") {
    return "danger";
  }

  return "warning";
}

function getVoiceTone(phase: string): string {
  if (phase === "UNAVAILABLE") {
    return "danger";
  }
  if (phase === "DISABLED") {
    return "warning";
  }

  return phase === "IDLE" ? "warning" : "ok";
}

function getIsoTimeMs(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }

  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function getRemainingSeconds(targetAtMs: number | null, nowMs: number): number | null {
  if (targetAtMs === null) {
    return null;
  }

  return Math.max(0, Math.ceil((targetAtMs - nowMs) / 1_000));
}

function resolveArenaMatchStartAtMs(snapshot: RoomStateSnapshot): number | null {
  const matchDeadlineAtMs = getIsoTimeMs(snapshot.timers.match_deadline);
  if (matchDeadlineAtMs !== null) {
    return matchDeadlineAtMs - MATCH_TTL_MINUTES * 60 * 1_000;
  }

  const playedRoundStartedAtMs = snapshot.frozen_rounds
    .map((round) => getIsoTimeMs(round.started_at))
    .filter((value): value is number => value !== null);
  if (playedRoundStartedAtMs.length > 0) {
    return Math.min(...playedRoundStartedAtMs);
  }

  return getIsoTimeMs(snapshot.created_at);
}

function getNextClockTickDelayMs(nowMs: number, anchorAtMs: number | null): number {
  if (anchorAtMs === null) {
    const offset = nowMs % 1_000;
    return offset === 0 ? 1_000 : 1_000 - offset;
  }

  const elapsedFromAnchorMs = nowMs - anchorAtMs;
  const offset = ((elapsedFromAnchorMs % 1_000) + 1_000) % 1_000;
  return offset === 0 ? 1_000 : 1_000 - offset;
}

function getDifficultyId(difficulty: string | null | undefined): string {
  return getDifficultyShortLabel(difficulty);
}

function describeAutoRematchBlockReason(reason: string | null | undefined): string {
  switch (reason) {
    case "LAST_MATCH_NOT_NORMAL":
      return translate("match.rematchStoppedPrevious");
    case "HOST_DISCONNECTED":
      return translate("match.rematchStoppedHost");
    case "INSUFFICIENT_PLAYERS":
      return translate("match.rematchStoppedPlayers");
    case "SOURCE_UNAVAILABLE":
      return translate("match.rematchStoppedTracker");
    case "AUTO_REMATCH_STOPPED":
      return translate("match.rematchStoppedByHost");
    default:
      return translate("match.rematchStopped");
  }
}

function getDifficultyFromId(difficultyId: string | null): (typeof CHART_DIFFICULTIES)[number] | null {
  return getDifficultyFromShortLabel(difficultyId);
}

function formatSongKeyTitle(
  titleSearchKey: string,
  playStyle: string | null | undefined,
  difficulty: string | null | undefined,
): string {
  return `${titleSearchKey}(${playStyle ?? "SP"}${getDifficultyShortLabel(difficulty)})`;
}

function getExpectedKeyCacheKey(expectedKey: DisplayExpectedKey | null | undefined): string | null {
  if (!expectedKey) {
    return null;
  }

  if (typeof expectedKey.chart_id === "number" && Number.isInteger(expectedKey.chart_id) && expectedKey.chart_id > 0) {
    return `chart_id::${expectedKey.chart_id}`;
  }

  return `${expectedKey.play_style}:${expectedKey.difficulty}:${expectedKey.title_search_key}`;
}

function parsePickChartKey(pickChartKey: string | null | undefined): CurrentRoundSnapshot["expected_key"] | null {
  if (!pickChartKey) {
    return null;
  }

  const trimmed = pickChartKey.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const parsedChartId =
        typeof parsed.chart_id === "number" && Number.isInteger(parsed.chart_id) && parsed.chart_id > 0
          ? parsed.chart_id
          : typeof parsed.chart_id === "string" && /^\d+$/.test(parsed.chart_id)
            ? Number.parseInt(parsed.chart_id, 10)
            : null;
      const parsedPlayStyle =
        parsed.play_style === "SP" || parsed.play_style === "DP" ? parsed.play_style : null;
      const parsedDifficulty =
        typeof parsed.difficulty === "string" &&
        CHART_DIFFICULTIES.includes(parsed.difficulty as (typeof CHART_DIFFICULTIES)[number])
          ? (parsed.difficulty as (typeof CHART_DIFFICULTIES)[number])
          : null;
      const parsedTitleSearchKey =
        typeof parsed.title_search_key === "string" ? parsed.title_search_key.trim() : "";
      if (parsedPlayStyle !== null && parsedDifficulty !== null && parsedTitleSearchKey.length > 0) {
        return {
          play_style: parsedPlayStyle,
          difficulty: parsedDifficulty,
          title_search_key: parsedTitleSearchKey,
          ...(parsedChartId === null ? {} : { chart_id: parsedChartId }),
        };
      }
      if (typeof parsed.chart_key === "string") {
        return parsePickChartKey(parsed.chart_key);
      }
    } catch {
      return null;
    }
  }

  const [playStyle, difficulty, ...titleParts] = trimmed.split("::");
  const titleSearchKey = titleParts.join("::").trim();
  if (
    (playStyle !== "SP" && playStyle !== "DP") ||
    !CHART_DIFFICULTIES.includes(difficulty as (typeof CHART_DIFFICULTIES)[number]) ||
    titleSearchKey.length === 0
  ) {
    return null;
  }

  const parsedDifficulty = difficulty as (typeof CHART_DIFFICULTIES)[number];
  return {
    play_style: playStyle,
    difficulty: parsedDifficulty,
    title_search_key: titleSearchKey,
  };
}

function findVisualScenarioChartByPickKey(id: string, pickChartKey: string): ChartSearchEntry | null {
  return (
    findVisualScenarioChartByChartKey(id, pickChartKey) ??
    findVisualScenarioChart(id, parsePickChartKey(pickChartKey))
  );
}

function compareMetricValues(winMetric: RoomStateSnapshot["settings"]["win_metric"], left: number, right: number): number {
  if (left === right) {
    return 0;
  }

  if (winMetric === "SCORE") {
    return left > right ? 1 : -1;
  }

  return left < right ? 1 : -1;
}

function formatSongArtist(artist: string | null | undefined): string {
  return artist && artist.trim().length > 0 ? artist : "BEMANI Series";
}

function getChartVersionLabel(chart: ChartSearchEntry | null | undefined): string | null {
  if (!chart) {
    return null;
  }

  const rawVersion = (chart as ChartSearchEntryWithVersion).version;
  return resolveSongVersionLabel(typeof rawVersion === "string" ? rawVersion : null);
}

function formatLevelFilterLabel(levelFilter: RoomStateSnapshot["settings"]["level_filter"]): string {
  switch (levelFilter) {
    case "LV8_10":
      return "Lv8-10";
    case "LV10":
      return "Lv10";
    case "LV11":
      return "Lv11";
    case "LV12":
      return "Lv12";
    default:
      return "NO LIMIT";
  }
}

function formatRegulationLabel(
  playStyle: RoomStateSnapshot["settings"]["play_style"],
  levelFilter: RoomStateSnapshot["settings"]["level_filter"],
): string {
  return `${playStyle} / ${formatLevelFilterLabel(levelFilter)}`;
}

function formatRoomTitle(
  mode: RoomStateSnapshot["settings"]["mode"],
  playStyle: RoomStateSnapshot["settings"]["play_style"],
  roomComment: string,
): string {
  const comment = roomComment.trim();
  if (comment.length > 0) {
    return comment;
  }

  return `${isBplMode(mode) ? `BPL (${getBplStageLabel(mode)})` : "ARENA"} ${playStyle}`;
}

function buildJoinPageUrl(baseUrl: string, roomId: string): string {
  try {
    const resolved = new URL(baseUrl, window.location.origin);
    if (!resolved.pathname.endsWith("/")) {
      resolved.pathname = `${resolved.pathname}/`;
    }
    resolved.searchParams.set("r", roomId);
    return resolved.toString();
  } catch {
    const encodedRoomId = encodeURIComponent(roomId);
    return `${DEFAULT_JOIN_PAGE_URL}?r=${encodedRoomId}`;
  }
}

function buildXShareText(
  roomName: string,
  joinPageUrl: string,
  joinCode: string | null,
): string {
  const parts = [`【INFINITAS Arena】${roomName}`];
  if (joinCode !== null && joinCode.trim().length > 0) {
    parts.push(`join code:${joinCode.trim()}`);
  }
  parts.push(X_SHARE_HASHTAGS.map((tag) => `#${tag}`).join(" "));
  parts.push(joinPageUrl);

  return parts.join(" ");
}

function getLobbyStartIssues(snapshot: RoomStateSnapshot): string[] {
  const issues: string[] = [];

  if (snapshot.players.length < 2) {
    issues.push(translate("match.minPlayers"));
  }

  if (isBplMode(snapshot.settings.mode) && snapshot.players.length !== 2) {
    issues.push(translate("match.bplNeedsTwo"));
  }

  const notReadyPlayers = snapshot.players.filter(
    (player) => player.player_id !== snapshot.host_player_id && !player.ready,
  );
  if (notReadyPlayers.length === 1) {
    issues.push(translate("match.waitForPlayer", { player: notReadyPlayers[0]?.display_name || translate("match.onePlayer") }));
  } else if (notReadyPlayers.length > 1) {
    issues.push(translate("match.waitForPlayers", { count: notReadyPlayers.length }));
  }

  if (
    snapshot.result_ready ||
    snapshot.current_round !== null ||
    snapshot.picks.length > 0 ||
    snapshot.frozen_rounds.length > 0 ||
    snapshot.timers.picking_deadline !== null ||
    snapshot.timers.match_deadline !== null ||
    snapshot.timers.result_deadline !== null
  ) {
    issues.push(translate("match.previousFinishing"));
  }

  return issues;
}

function isLobbyAllReady(snapshot: RoomStateSnapshot): boolean {
  return (
    snapshot.players.length >= 2 &&
    snapshot.players
      .filter((player) => player.player_id !== snapshot.host_player_id)
      .every((player) => player.ready)
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function parseResultPlayers(resultReady: ResultReadyPayload | null): ParsedResultPlayer[] {
  const perPlayerRecord = asRecord(resultReady?.per_player);
  const playersValue = perPlayerRecord?.players;
  if (!Array.isArray(playersValue)) {
    return [];
  }

  const players: ParsedResultPlayer[] = [];
  for (const value of playersValue) {
    const record = asRecord(value);
    const playerId = asString(record?.player_id);
    const displayName = asString(record?.display_name);
    if (record === null || playerId === null || displayName === null) {
      continue;
    }

    players.push({
      playerId,
      displayName,
      totalPoints: asNumber(record.total_points),
      totalExScore: asNumber(record.total_ex_score),
      roundWins: asNumber(record.round_wins),
      lastConfirmedAt: asString(record.last_confirmed_at),
    });
  }

  return players.sort((left, right) => {
    const leftPrimary = left.roundWins ?? left.totalPoints ?? Number.NEGATIVE_INFINITY;
    const rightPrimary = right.roundWins ?? right.totalPoints ?? Number.NEGATIVE_INFINITY;
    if (leftPrimary !== rightPrimary) {
      return rightPrimary - leftPrimary;
    }

    return (right.totalExScore ?? Number.NEGATIVE_INFINITY) - (left.totalExScore ?? Number.NEGATIVE_INFINITY);
  });
}

function parseResultRounds(resultReady: ResultReadyPayload | null): ParsedResultRound[] {
  const perRoundRecord = asRecord(resultReady?.per_round);
  const roundsValue = perRoundRecord?.rounds;
  if (!Array.isArray(roundsValue)) {
    return [];
  }

  const rounds: ParsedResultRound[] = [];
  for (const value of roundsValue) {
    const record = asRecord(value);
    const displayRecord = asRecord(record?.display);
    const expectedKeyRecord = asRecord(record?.expected_key);
    if (record === null || displayRecord === null) {
      continue;
    }

    const roundIndex = asNumber(record.round_index);
    const title = asString(displayRecord.title);
    if (roundIndex === null || title === null) {
      continue;
    }

    const results: ParsedResultRound["results"] = [];
    const resultsValue = Array.isArray(record.results) ? record.results : [];
    for (const resultValue of resultsValue) {
      const resultRecord = asRecord(resultValue);
      const playerId = asString(resultRecord?.player_id);
      const displayName = asString(resultRecord?.display_name);
      if (resultRecord === null || playerId === null || displayName === null) {
        continue;
      }

      results.push({
        playerId,
        displayName,
        metricValue: asNumber(resultRecord.metric_value),
        arenaPoints: asNumber(resultRecord.arena_points),
      });
    }

    rounds.push({
      roundIndex,
      title,
      level: asNumber(displayRecord.level),
      artist: asString(displayRecord.artist) ?? asString(record.artist),
      expectedKey:
        expectedKeyRecord === null ||
        asString(expectedKeyRecord.play_style) === null ||
        asString(expectedKeyRecord.difficulty) === null ||
        asString(expectedKeyRecord.title_search_key) === null
          ? null
          : {
              play_style: asString(expectedKeyRecord.play_style) ?? "",
              difficulty: asString(expectedKeyRecord.difficulty) ?? "",
              title_search_key: asString(expectedKeyRecord.title_search_key) ?? "",
              ...(typeof expectedKeyRecord.chart_id === "number" &&
              Number.isInteger(expectedKeyRecord.chart_id) &&
              expectedKeyRecord.chart_id > 0
                ? { chart_id: expectedKeyRecord.chart_id }
                : {}),
            },
      winnerPlayerIds: asStringArray(record.winner_player_ids),
      results,
    });
  }

  return rounds.sort((left, right) => left.roundIndex - right.roundIndex);
}

function formatDurationLabel(totalSeconds: number | null): string {
  if (totalSeconds === null) {
    return "-";
  }

  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}H ${String(minutes).padStart(2, "0")}M ${String(seconds).padStart(2, "0")}S`;
  }

  return `${minutes}M ${String(seconds).padStart(2, "0")}S`;
}

const ROOM_CONNECTION_STATUS_LABELS: Record<RoomConnectionStatus, MessageKey> = {
  DISCONNECTED: "match.disconnected",
  CONNECTING: "match.connecting",
  JOINING: "match.joining",
  CONNECTED: "match.connected",
  CLOSED: "match.closed",
  ERROR: "match.connectionError",
};

function getConnectionTone(status: RoomConnectionStatus): string {
  switch (status) {
    case "CONNECTED":
      return "text-emerald-300";
    case "ERROR":
      return "text-red-300";
    case "CLOSED":
      return "text-amber-300";
    default:
      return "text-gray-300";
  }
}

function getPlayerStatus(currentRound: CurrentRoundSnapshot | null, playerId: string) {
  const confirmed = currentRound?.confirmed.find((entry) => entry.player_id === playerId);
  if (!confirmed) {
    return {
      label: "UNCONFIRMED",
      metric: null,
      reason: null,
    };
  }

  return {
    label: confirmed.status,
    metric: confirmed.metric_value,
    reason: confirmed.reason,
  };
}

function DebugRoundPanel(props: {
  currentRound: CurrentRoundSnapshot;
  metricValue: string;
  onMetricValueChange: (value: string) => void;
  onSubmit: () => void;
  isHost: boolean;
  forceAdvanceDisabled: boolean;
  forceAdvanceRemainingSeconds: number | null;
  onForceAdvance: () => void;
}) {
  const {
    currentRound,
    metricValue,
    onMetricValueChange,
    onSubmit,
    isHost,
    forceAdvanceDisabled,
    forceAdvanceRemainingSeconds,
    onForceAdvance,
  } = props;

  return (
    <section className="rounded-2xl border border-white/5 bg-[#252526] p-4 shadow-xl">
      <p className="mb-4 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
        <Database size={14} /> Debug Actions
      </p>
      <div className="space-y-4">
        <label className="block space-y-2 text-sm font-bold text-gray-300">
          <span>Metric value</span>
          <input
            type="number"
            min={0}
            value={metricValue}
            onChange={(event) => onMetricValueChange(event.currentTarget.value)}
            className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-hidden"
          />
        </label>
        <button
          type="button"
          onClick={onSubmit}
          className="w-full rounded-2xl bg-cyan-500 px-4 py-3 text-sm font-black uppercase tracking-[0.25em] text-black transition-all hover:bg-cyan-400"
        >
          Submit Score
        </button>
        {isHost ? (
          <button
            type="button"
            onClick={onForceAdvance}
            disabled={forceAdvanceDisabled}
            className={`w-full rounded-2xl px-4 py-3 text-sm font-black uppercase tracking-[0.25em] transition-all ${
              forceAdvanceDisabled
                ? "cursor-not-allowed border border-white/10 bg-white/5 text-gray-600"
                : "border-2 border-red-500/30 bg-red-600/20 text-red-500 hover:bg-red-600 hover:text-white"
            }`}
          >
            {forceAdvanceDisabled
              ? `Force Finalize ${formatCountdown(forceAdvanceRemainingSeconds)}`
              : `Force Finalize Round ${currentRound.round_index + 1}`}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function DebugSection(props: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const { title, children, defaultOpen = false } = props;

  return (
    <details open={defaultOpen} className="overflow-hidden rounded-[1.5rem] border border-white/10 bg-[#151516] shadow-xl">
      <summary className="cursor-pointer list-none px-5 py-4 text-sm font-black uppercase tracking-[0.25em] text-gray-200">{title}</summary>
      <div className="border-t border-white/5 p-5">{children}</div>
    </details>
  );
}

export function RoomPage({ onOpenObsSettings }: { onOpenObsSettings?: () => void } = {}) {
  const t = useText();
  const snapshot = useRoomStore((state) => state.snapshot);
  const resultReady = useRoomStore((state) => state.resultReady);
  const serverTimeOffsetMs = useRoomStore((state) => state.serverTimeOffsetMs);
  const connectionPlayerId = useRoomStore((state) => state.connectionPlayerId);
  const connectionStatus = useRoomStore((state) => state.connectionStatus);
  const connectionDetail = useRoomStore((state) => state.connectionDetail);
  const errorDialog = useRoomStore((state) => state.errorDialog);
  const roundConfirmations = useRoomStore((state) => state.roundConfirmations);
  const endedRoundIndices = useRoomStore((state) => state.endedRoundIndices);
  const eventLog = useRoomStore((state) => state.eventLog);
  const savedSettings = useSettingsStore((state) => state.saved);
  const { gamepadEnabled, gamepadBindings, gamepadDeviceId } = useSettingsStore((state) => state.draft);
  const packCatalog = useSongPackCatalog(
    savedSettings.apiBaseUrl,
    snapshot?.room_state === "LOBBY" || snapshot?.room_state === "PICKING",
  );
  const activePlayerId = connectionPlayerId ?? savedSettings.playerId;
  const archiveStatus = useLocalResultArchiveStore((state) => state.status);
  const archiveStorage = useLocalResultArchiveStore((state) => state.storage);
  const archivePath = useLocalResultArchiveStore((state) => state.filePath);
  const archiveStorageKey = useLocalResultArchiveStore((state) => state.storageKey);
  const archiveLastSavedAt = useLocalResultArchiveStore((state) => state.lastSavedAt);
  const archiveSaveCount = useLocalResultArchiveStore((state) => state.saveCount);
  const archiveLastError = useLocalResultArchiveStore((state) => state.lastError);
  const archiveLatest = useLocalResultArchiveStore((state) => state.latestArchive);
  const voicePhase = useVoicePlaybackStore((state) => state.phase);
  const voiceDetail = useVoicePlaybackStore((state) => state.detail);
  const voiceLastUpdatedAt = useVoicePlaybackStore((state) => state.lastUpdatedAt);
  const voicePendingCues = useVoicePlaybackStore((state) => state.pendingCues);
  const joinPageBaseUrl =
    import.meta.env?.VITE_JOIN_PAGE_URL?.trim() || DEFAULT_JOIN_PAGE_URL;

  const [metricValue, setMetricValue] = useState("0");
  const [chartDifficulty, setChartDifficulty] = useState<(typeof CHART_DIFFICULTIES)[number] | "">("");
  const [chartLevel, setChartLevel] = useState("");
  const [chartKeyword, setChartKeyword] = useState("");
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);
  const debouncedChartKeyword = useDebouncedSearchKeyword(chartKeyword);
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());
  const correctedClockNowMs = getServerTimeCorrectedNowMs(clockNowMs, serverTimeOffsetMs);
  const roomIdCopy = useClipboardFeedback();
  const joinCodeCopy = useClipboardFeedback();
  const shareUrlCopy = useClipboardFeedback();
  const copiedRoomId = roomIdCopy.copied;
  const copiedJoinCode = joinCodeCopy.copied;
  const copiedShareUrl = shareUrlCopy.copied;
  const [includeJoinCodeInXShare, setIncludeJoinCodeInXShare] = useState(false);
  const [showHostLeaveConfirm, setShowHostLeaveConfirm] = useState(false);
  const [showRoomAudioMenu, setShowRoomAudioMenu] = useState(false);
  const [debugPanelsVisible, setDebugPanelsVisible] = useState(true);
  const [roomPresentationSeEnabled, setRoomPresentationSeEnabled] = useState(savedSettings.enablePresentationSe);
  const [arenaLobbyLogs, setArenaLobbyLogs] = useState<Array<Omit<RoomArenaLogEntry, "text"> & {
    message: MessageKey;
    player?: string;
  }>>([]);
  const [pendingOwnPickCutIn, setPendingOwnPickCutIn] = useState<ChartSearchEntry | null>(null);
  const [ownPickCutInChart, setOwnPickCutInChart] = useState<ChartSearchEntry | null>(null);
  const [resolvedChartsByExpectedKey, setResolvedChartsByExpectedKey] = useState<Record<string, ChartSearchEntry | null>>({});
  const [resolvedChartsByPickKey, setResolvedChartsByPickKey] = useState<Record<string, ChartSearchEntry | null>>({});
  const [matchResultStartedAtMs, setMatchResultStartedAtMs] = useState<number | null>(null);
  const cutInTimeoutRef = useRef<number | null>(null);
  const autoTriggeredCutInKeyRef = useRef<string | null>(null);
  const arenaLobbyLogSequenceRef = useRef(0);
  const previousArenaLobbySnapshotRef = useRef<RoomStateSnapshot | null>(null);
  const previousLobbySoundSnapshotRef = useRef<RoomStateSnapshot | null>(null);
  const skipLobbySoundDiffRef = useRef(true);
  const previousRoomStateRef = useRef<RoomStateSnapshot["room_state"] | null>(null);
  const previousRoomIdRef = useRef<string | null>(null);
  const initialShareClosedByStateRef = useRef(false);
  const pickerModalVisibleRef = useRef(false);
  const quickChatPadRef = useRef<QuickChatPad>(null);
  const mySubmittedPicks = snapshot?.picks.filter((pick) => pick.player_id === activePlayerId) ?? [];
  const mySubmittedPick = mySubmittedPicks[mySubmittedPicks.length - 1] ?? null;
  const visualScenarioPresentation =
    runtimeConfig.mockScenarioId === null
      ? null
      : getVisualScenario(runtimeConfig.mockScenarioId)?.presentation ?? null;
  const requiredPickCountPerPlayer =
    snapshot && isBplFourStageMode(snapshot.settings.mode) ? 2 : 1;
  const showPickerModal =
    snapshot?.room_state === "PICKING" &&
    activePlayerId !== null &&
    mySubmittedPicks.length < requiredPickCountPerPlayer;

  const chartRoomId = snapshot?.room_state === "PICKING" ? snapshot.room_id : null;
  const chartPlayStyle = snapshot?.settings.play_style;
  const chartLevelFilter = snapshot?.settings.level_filter;
  const cursorRules = { playStyle: chartPlayStyle ?? "SP", levelFilter: chartLevelFilter ?? "ANY" } as const;
  const usedPickKeys = new Set(snapshot?.picks.map(pick => pick.pick_chart_key));
  const ownPickKeys = new Set(mySubmittedPicks.map(pick => pick.pick_chart_key));
  const canSubmitPick = showPickerModal && connectionStatus === "CONNECTED" && errorDialog === null;
  const cursorPicker = useDakenCursorPicker({
    apiBaseUrl: savedSettings.apiBaseUrl,
    roomId: showPickerModal ? chartRoomId : null,
    roomGeneration: snapshot?.generation,
    matchId: snapshot?.current_match_id,
    playerId: activePlayerId,
    submittedPickCount: mySubmittedPicks.length,
    unlockFilterKey: JSON.stringify(snapshot?.match_song_unlock_filter ?? null),
    rules: cursorRules,
    usedKeys: usedPickKeys,
    canSubmit: canSubmitPick,
    submitPick: (chart) => {
      if (!roomStore.submitPick(chart.chart_key)) return false;
      setPendingOwnPickCutIn(chart);
      return true;
    },
  });
  const chartQuery = useMemo<ChartSearchQuery | null>(() => {
    if (chartPlayStyle === undefined || chartLevelFilter === undefined) return null;
    const level = chartLevel === "" ? undefined : Number(chartLevel);
    if (level !== undefined && (!Number.isInteger(level) || level < 1 || level > 12)) return null;
    const version = selectedVersion ? resolveSongVersionDbValue(selectedVersion) : null;
    const keyword = debouncedChartKeyword.trim();
    return {
      play_style: chartPlayStyle,
      level_filter: chartLevelFilter,
      ...(chartDifficulty === "" ? {} : { difficulty: chartDifficulty }),
      ...(level === undefined ? {} : { level }),
      ...(version === null ? {} : { version }),
      ...(keyword === "" ? {} : { keyword }),
    };
  }, [chartPlayStyle, chartLevelFilter, chartDifficulty, chartLevel, debouncedChartKeyword, selectedVersion]);
  const requestChartPage = useCallback(async (roomId: string, query: ChartSearchQuery, signal?: AbortSignal) => (
    runtimeConfig.mockScenarioId === null
      ? listRoomCharts(savedSettings.apiBaseUrl, roomId, query, signal)
      : listVisualScenarioCharts(runtimeConfig.mockScenarioId, query)
  ), [savedSettings.apiBaseUrl]);
  const { reader: chartReader, results: chartSearch } = useChartSearch(
    requestChartPage, chartRoomId, chartQuery, snapshot?.generation,
  );
  const chartResults = chartSearch.charts;

  useEffect(() => {
    const wasVisible = pickerModalVisibleRef.current;
    pickerModalVisibleRef.current = showPickerModal;
    if (!showPickerModal || wasVisible) {
      return;
    }

    setChartDifficulty("");
    setChartLevel("");
    setChartKeyword("");
    setSelectedVersion(null);
  }, [showPickerModal]);

  useEffect(() => {
    setResolvedChartsByExpectedKey({});
    setResolvedChartsByPickKey({});
  }, [snapshot?.room_id]);

  useEffect(() => {
    if (snapshot === null) {
      return;
    }

    const targets = [
      ...(snapshot.current_round ? [snapshot.current_round.expected_key] : []),
      ...snapshot.frozen_rounds.map((round) => round.expected_key),
    ];
    const missingTargets = targets.filter((expectedKey, index, allTargets) => {
      const cacheKey = getExpectedKeyCacheKey(expectedKey);
      if (cacheKey === null) {
        return false;
      }

      return (
        allTargets.findIndex((candidate) => getExpectedKeyCacheKey(candidate) === cacheKey) === index &&
        !(cacheKey in resolvedChartsByExpectedKey)
      );
    });
    if (missingTargets.length === 0) {
      return;
    }

    let cancelled = false;

    void Promise.all(
      missingTargets.map(async (expectedKey) => {
        const cacheKey = getExpectedKeyCacheKey(expectedKey);
        if (cacheKey === null) {
          return null;
        }

        try {
          const resolvedChart =
            runtimeConfig.mockScenarioId !== null
              ? findVisualScenarioChart(runtimeConfig.mockScenarioId, expectedKey)
              : (
                  await listCharts(savedSettings.apiBaseUrl, {
                    play_style: expectedKey.play_style as RoomStateSnapshot["settings"]["play_style"],
                    level_filter: snapshot.settings.level_filter,
                    difficulty: expectedKey.difficulty as (typeof CHART_DIFFICULTIES)[number],
                    keyword: expectedKey.title_search_key,
                    limit: CHART_SEARCH_PAGE_SIZE,
                  })
                ).charts.find(
                  (chart) =>
                    chart.play_style === expectedKey.play_style &&
                    chart.difficulty === expectedKey.difficulty &&
                    chart.title_search_key === expectedKey.title_search_key &&
                    (
                      typeof expectedKey.chart_id !== "number" ||
                      !Number.isInteger(expectedKey.chart_id) ||
                      expectedKey.chart_id <= 0 ||
                      chart.chart_id === expectedKey.chart_id
                    ),
                ) ?? null;

          return [cacheKey, resolvedChart] as const;
        } catch {
          return [cacheKey, null] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) {
        return;
      }

      setResolvedChartsByExpectedKey((current) => {
        const next = { ...current };
        for (const entry of entries) {
          if (entry === null) {
            continue;
          }

          next[entry[0]] = entry[1];
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    resolvedChartsByExpectedKey,
    savedSettings.apiBaseUrl,
    snapshot,
  ]);

  useEffect(() => {
    if (snapshot === null) {
      return;
    }

    const missingPickChartKeys = snapshot.picks
      .map((pick) => pick.pick_chart_key)
      .filter((pickChartKey, index, allPickChartKeys) => (
        allPickChartKeys.indexOf(pickChartKey) === index &&
        !(pickChartKey in resolvedChartsByPickKey)
      ));
    if (missingPickChartKeys.length === 0) {
      return;
    }

    let cancelled = false;

    void Promise.all(
      missingPickChartKeys.map(async (pickChartKey) => {
        try {
          const resolvedChart =
            runtimeConfig.mockScenarioId !== null
              ? findVisualScenarioChartByPickKey(runtimeConfig.mockScenarioId, pickChartKey)
              : await (async () => {
                  const parsedPickChartKey = parsePickChartKey(pickChartKey);
                  if (parsedPickChartKey === null) {
                    return null;
                  }

                  const response = await listCharts(savedSettings.apiBaseUrl, {
                    play_style: parsedPickChartKey.play_style as RoomStateSnapshot["settings"]["play_style"],
                    level_filter: snapshot.settings.level_filter,
                    difficulty: parsedPickChartKey.difficulty as (typeof CHART_DIFFICULTIES)[number],
                    keyword: parsedPickChartKey.title_search_key,
                    limit: CHART_SEARCH_PAGE_SIZE,
                  });
                  return response.charts.find((chart) => chart.chart_key === pickChartKey) ?? null;
                })();

          return [pickChartKey, resolvedChart] as const;
        } catch {
          return [pickChartKey, null] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) {
        return;
      }

      setResolvedChartsByPickKey((current) => {
        const next = { ...current };
        for (const [pickChartKey, resolvedChart] of entries) {
          next[pickChartKey] = resolvedChart;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    resolvedChartsByPickKey,
    savedSettings.apiBaseUrl,
    snapshot,
  ]);

  useEffect(() => {
    if (
      snapshot?.room_state !== "LOBBY" &&
      snapshot?.room_state !== "PICKING" &&
      snapshot?.room_state !== "PLAYING" &&
      snapshot?.room_state !== "RESULT"
    ) {
      setClockNowMs(Date.now());
      return;
    }

    let timeoutId: number | null = null;
    const anchorAtMs =
      snapshot?.room_state === "PLAYING" ? getIsoTimeMs(snapshot?.current_round?.round_started_at) : null;

    const tickClock = () => {
      const nowMs = Date.now();
      setClockNowMs(nowMs);
      const displayNowMs = getServerTimeCorrectedNowMs(nowMs, serverTimeOffsetMs);
      timeoutId = window.setTimeout(tickClock, getNextClockTickDelayMs(displayNowMs, anchorAtMs));
    };

    tickClock();
    return () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    snapshot?.room_state,
    snapshot?.current_round?.round_started_at,
    snapshot?.timers.picking_deadline,
    snapshot?.timers.ready_check_deadline,
    snapshot?.timers.result_deadline,
    serverTimeOffsetMs,
  ]);

  useEffect(() => {
    if (snapshot === null) {
      setMatchResultStartedAtMs(null);
      previousRoomStateRef.current = null;
      previousRoomIdRef.current = null;
      return;
    }

    const previousRoomState = previousRoomStateRef.current;
    const previousRoomId = previousRoomIdRef.current;
    if (snapshot.room_state === "RESULT") {
      if (previousRoomState !== "RESULT" || previousRoomId !== snapshot.room_id) {
        setMatchResultStartedAtMs(correctedClockNowMs);
      }
    } else if (matchResultStartedAtMs !== null) {
      setMatchResultStartedAtMs(null);
    }

    previousRoomStateRef.current = snapshot.room_state;
    previousRoomIdRef.current = snapshot.room_id;
  }, [correctedClockNowMs, matchResultStartedAtMs, snapshot]);

  useEffect(() => {
    const roomHost =
      snapshot?.players.find((player) => player.player_id === activePlayerId) ?? null;
    const amHost =
      snapshot?.host_player_id === activePlayerId || roomHost?.role === "HOST";

    if (
      snapshot?.room_state === "LOBBY" &&
      snapshot.settings.auto_match !== true &&
      amHost &&
      roomHost &&
      !roomHost.ready
    ) {
      roomStore.setReady(true);
    }
  }, [activePlayerId, snapshot]);

  useEffect(() => {
    if (
      snapshot === null ||
      snapshot.room_state === "PICKING" ||
      snapshot.room_state === "PLAYING"
    ) {
      setShowHostLeaveConfirm(false);
    }
  }, [snapshot]);

  useEffect(() => {
    return () => {
      if (cutInTimeoutRef.current !== null) {
        window.clearTimeout(cutInTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setPendingOwnPickCutIn(null);
    setOwnPickCutInChart(null);
    setShowRoomAudioMenu(false);
    shareUrlCopy.reset();
    setIncludeJoinCodeInXShare(false);
    initialShareClosedByStateRef.current = false;
    if (cutInTimeoutRef.current !== null) {
      window.clearTimeout(cutInTimeoutRef.current);
      cutInTimeoutRef.current = null;
    }
  }, [snapshot?.room_id]);

  useEffect(() => {
    if (snapshot === null) {
      return;
    }

    if (snapshot.room_state !== "LOBBY") {
      initialShareClosedByStateRef.current = true;
    }
  }, [snapshot?.room_state]);

  useEffect(() => {
    if (snapshot === null) {
      clearRoomPresentationSeOverride();
      return;
    }

    const roomOverride = getRoomPresentationSeOverride(snapshot.room_id);
    setRoomPresentationSeEnabled(roomOverride ?? savedSettings.enablePresentationSe);
  }, [savedSettings.enablePresentationSe, snapshot?.room_id]);

  useEffect(() => {
    const roomId = roomStore.getState().snapshot?.room_id ?? null;
    if (roomId === null) {
      return;
    }

    setRoomPresentationSeOverride(roomId, roomPresentationSeEnabled);
  }, [roomPresentationSeEnabled]);

  useEffect(() => {
    if (pendingOwnPickCutIn === null || mySubmittedPick?.pick_chart_key !== pendingOwnPickCutIn.chart_key) {
      return;
    }

    if (cutInTimeoutRef.current !== null) {
      window.clearTimeout(cutInTimeoutRef.current);
    }

    setOwnPickCutInChart(pendingOwnPickCutIn);
    setPendingOwnPickCutIn(null);
    cutInTimeoutRef.current = window.setTimeout(() => {
      setOwnPickCutInChart(null);
      cutInTimeoutRef.current = null;
    }, BPL_PICK_CUTIN_SECONDS * 1_000);
  }, [mySubmittedPick?.pick_chart_key, pendingOwnPickCutIn]);

  useEffect(() => {
    const ownPickCutInChartKey = visualScenarioPresentation?.ownPickCutInChartKey ?? null;
    const roomId = snapshot?.room_id ?? null;
    if (ownPickCutInChartKey === null || roomId === null) {
      autoTriggeredCutInKeyRef.current = null;
      return;
    }

    if (mySubmittedPick?.pick_chart_key !== ownPickCutInChartKey) {
      return;
    }

    const triggerKey = `${roomId}:${ownPickCutInChartKey}`;
    if (autoTriggeredCutInKeyRef.current === triggerKey) {
      return;
    }

    const resolvedChart =
      resolvedChartsByPickKey[ownPickCutInChartKey] ??
      findVisualScenarioChartByPickKey(runtimeConfig.mockScenarioId ?? "", ownPickCutInChartKey);
    if (resolvedChart === null) {
      return;
    }

    autoTriggeredCutInKeyRef.current = triggerKey;
    setPendingOwnPickCutIn(resolvedChart);
  }, [
    mySubmittedPick?.pick_chart_key,
    resolvedChartsByPickKey,
    snapshot?.room_id,
    visualScenarioPresentation?.ownPickCutInChartKey,
  ]);

  useEffect(() => {
    if (snapshot === null) {
      previousLobbySoundSnapshotRef.current = null;
      skipLobbySoundDiffRef.current = true;
      return;
    }

    if (connectionStatus !== "CONNECTED") {
      previousLobbySoundSnapshotRef.current = snapshot;
      skipLobbySoundDiffRef.current = true;
      return;
    }

    const previousSnapshot = previousLobbySoundSnapshotRef.current;
    if (skipLobbySoundDiffRef.current) {
      // After reconnect, keep the first authoritative snapshot as baseline only.
      if (previousSnapshot === null || previousSnapshot !== snapshot) {
        previousLobbySoundSnapshotRef.current = snapshot;
        skipLobbySoundDiffRef.current = false;
      }
      return;
    }

    if (previousSnapshot === null || previousSnapshot.room_id !== snapshot.room_id) {
      previousLobbySoundSnapshotRef.current = snapshot;
      return;
    }

    if (previousSnapshot.room_state !== "LOBBY" || snapshot.room_state !== "LOBBY") {
      previousLobbySoundSnapshotRef.current = snapshot;
      return;
    }

    const previousPlayersById = new Map(previousSnapshot.players.map((player) => [player.player_id, player]));
    const joinedByOtherPlayer = snapshot.players.some(
      (player) => player.player_id !== activePlayerId && !previousPlayersById.has(player.player_id),
    );
    if (joinedByOtherPlayer) {
      void playLobbyNotificationSound("room_join");
    }

    if (!isLobbyAllReady(previousSnapshot) && isLobbyAllReady(snapshot)) {
      void playLobbyNotificationSound("all_ready");
    }

    previousLobbySoundSnapshotRef.current = snapshot;
  }, [activePlayerId, connectionStatus, snapshot]);

  useEffect(() => {
    if (snapshot === null || snapshot.settings.mode !== "ARENA") {
      previousArenaLobbySnapshotRef.current = snapshot;
      setArenaLobbyLogs([]);
      return;
    }

    const previousSnapshot = previousArenaLobbySnapshotRef.current;
    const createLogEntry = (message: MessageKey, tone: "default" | "accent" = "default", player?: string) => ({
      id: `arena-log-${arenaLobbyLogSequenceRef.current++}`,
      message,
      tone,
      ...(player === undefined ? {} : { player }),
    });
    const hostName =
      snapshot.players.find((player) => player.player_id === snapshot.host_player_id)?.display_name ?? "HOST";
    const meInRoom =
      snapshot.players.find((player) => player.player_id === activePlayerId) ?? null;

    if (previousSnapshot === null || previousSnapshot.room_id !== snapshot.room_id) {
      const initialLogs = [
        createLogEntry("match.chatCreated", "default", hostName),
        createLogEntry("match.waitingForReady", "accent"),
      ];
      if (meInRoom && meInRoom.player_id !== snapshot.host_player_id && snapshot.players.length > 1) {
        initialLogs.push(createLogEntry("match.chatJoined", "default", meInRoom.display_name));
      }
      setArenaLobbyLogs(initialLogs);
      previousArenaLobbySnapshotRef.current = snapshot;
      return;
    }

    const isRemadeLobby =
      previousSnapshot.room_id === snapshot.room_id &&
      previousSnapshot.room_state !== "LOBBY" &&
      snapshot.room_state === "LOBBY" &&
      snapshot.current_round === null &&
      snapshot.picks.length === 0 &&
      snapshot.frozen_rounds.length === 0;
    if (isRemadeLobby) {
      setArenaLobbyLogs([
        createLogEntry("match.waitingForReady", "accent"),
      ]);
      previousArenaLobbySnapshotRef.current = snapshot;
      return;
    }

    const nextLogs: ReturnType<typeof createLogEntry>[] = [];
    const previousPlayersById = new Map(previousSnapshot.players.map((player) => [player.player_id, player]));
    const currentPlayersById = new Map(snapshot.players.map((player) => [player.player_id, player]));

    snapshot.players.forEach((player) => {
      if (!previousPlayersById.has(player.player_id)) {
        nextLogs.push(createLogEntry("match.chatJoined", "default", player.display_name));
      }
    });

    previousSnapshot.players.forEach((player) => {
      if (!currentPlayersById.has(player.player_id)) {
        nextLogs.push(createLogEntry("match.chatLeft", "default", player.display_name));
      }
    });

    snapshot.players.forEach((player) => {
      if (player.player_id === snapshot.host_player_id) {
        return;
      }

      const previousPlayer = previousPlayersById.get(player.player_id);
      if (!previousPlayer || previousPlayer.ready === player.ready) {
        return;
      }

      nextLogs.push(
        createLogEntry(
          player.ready ? "match.chatReady" : "match.chatNotReady",
          "default",
          player.display_name,
        ),
      );
    });

    if (!isLobbyAllReady(previousSnapshot) && isLobbyAllReady(snapshot)) {
      nextLogs.push(createLogEntry("match.chatAllReady", "accent"));
    }

    if (nextLogs.length > 0) {
      setArenaLobbyLogs((current) => [...current, ...nextLogs]);
    }

    previousArenaLobbySnapshotRef.current = snapshot;
  }, [activePlayerId, snapshot]);

  if (snapshot === null) {
    return (
      <section className="page-grid">
        <article className="panel">
          <div className="panel-header">
            <div>
              <h2>{t("match.noCurrentRoom")}</h2>
            </div>
            <span className={`status-pill ${connectionStatus === "ERROR" ? "danger" : "warning"}`}>
              {t(ROOM_CONNECTION_STATUS_LABELS[connectionStatus])}
            </span>
          </div>
          {connectionStatus === "ERROR" ? <p>{t("match.rejoinFromLobby")}</p> : null}
        </article>
      </section>
    );
  }

  const me = snapshot.players.find((player) => player.player_id === activePlayerId) ?? null;
  const lobbyParticipants = snapshot.room_state === "LOBBY"
    ? snapshot.players.filter((player) => player.connected)
    : [];
  const unsetPlayerIds = new Set(
    lobbyParticipants.filter((player) => isSongUnlockUnset(player.song_unlocks)).map((player) => player.player_id),
  );
  const pickingUnlockFilter = snapshot.room_state === "PICKING" ? snapshot.match_song_unlock_filter : null;
  const packCatalogProps = {
    catalog: packCatalog.status === "ready" ? packCatalog.packs : null,
    catalogLoading: packCatalog.status === "loading",
  };
  const pickingUnlockSummary = pickingUnlockFilter
    ? <SongUnlockSummary key="picking" filter={pickingUnlockFilter} phase="picking" {...packCatalogProps} />
    : null;
  const roomUnlockSummary = snapshot.room_state === "LOBBY" ? (
    <SongUnlockSummary
      key="lobby"
      filter={previewSongUnlockFilter(lobbyParticipants.map((player) => player.song_unlocks))}
      phase="lobby"
      unsetCount={unsetPlayerIds.size}
      ownUnlockUnset={me !== null && unsetPlayerIds.has(me.player_id)}
      {...packCatalogProps}
    />
  ) : showPickerModal ? null : pickingUnlockSummary;
  const isHost = snapshot.host_player_id === activePlayerId || me?.role === "HOST";
  const currentRound = snapshot.current_round;
  const lobbyStartIssues = snapshot.room_state === "LOBBY" ? getLobbyStartIssues(snapshot) : [];
  const startBlockedReason = isHost && snapshot.room_state === "LOBBY"
    ? snapshot.settings.auto_match === true
      ? t("match.autoMatchStarting")
      : lobbyStartIssues.join(" ")
    : "";
  const currentRoundDisplay =
    currentRound === null ? null : snapshot.frozen_rounds.find((round) => round.round_index === currentRound.round_index) ?? null;
  const pickingCountdown = getAuthoritativePickingCountdownSeconds(snapshot.timers.picking_deadline, correctedClockNowMs);
  const resultCountdown = getRemainingSeconds(getIsoTimeMs(snapshot.timers.result_deadline), correctedClockNowMs);
  const privateAutoRematchEnabled =
    snapshot.settings.visibility === "PRIVATE" && snapshot.settings.auto_rematch === true;
  const autoRematchDueAtMs = getIsoTimeMs(snapshot.auto_rematch_due_at);
  const autoRematchCountdownSeconds =
    getRemainingSeconds(autoRematchDueAtMs, correctedClockNowMs) ??
    (privateAutoRematchEnabled && snapshot.room_state === "RESULT" && snapshot.auto_rematch_cancelled !== true
      ? AUTO_REMATCH_RESULT_SECONDS
      : null);
  const autoRematchOptOutSet = new Set(snapshot.next_match_opt_out_player_ids ?? []);
  const meOptedOut = me !== null && autoRematchOptOutSet.has(me.player_id);
  const autoRematchPanelVisible = privateAutoRematchEnabled && snapshot.room_state === "RESULT";
  const autoRematchActive =
    autoRematchPanelVisible &&
    snapshot.auto_rematch_cancelled !== true &&
    autoRematchDueAtMs !== null;

  const isBpl = isBplMode(snapshot.settings.mode);
  const isBplFourStage = isBplFourStageMode(snapshot.settings.mode);
  const bplStageCount = getBplStageCount(snapshot.settings.mode);
  const leaveRoomDisabled = snapshot.room_state === "PICKING" || snapshot.room_state === "PLAYING";
  const orderedPlayers = [...snapshot.players].sort((left, right) => {
    const leftHost = left.player_id === snapshot.host_player_id || left.role === "HOST" ? 1 : 0;
    const rightHost = right.player_id === snapshot.host_player_id || right.role === "HOST" ? 1 : 0;
    if (leftHost !== rightHost) {
      return rightHost - leftHost;
    }

    return left.display_name.localeCompare(right.display_name);
  });
  const slots = isBpl
    ? [orderedPlayers[0] ?? null, orderedPlayers[1] ?? null]
    : Array.from({ length: snapshot.settings.max_players }, (_, index) => orderedPlayers[index] ?? null);
  const resultPlayers = parseResultPlayers(resultReady);
  const resultRounds = parseResultRounds(resultReady);
  const winnerIds = new Set(resultReady?.summary.winner_player_ids ?? []);
  const historyRounds: ParsedResultRound[] = (() => {
    if (resultRounds.length > 0) {
      return resultRounds;
    }

    if (isBpl) {
      return endedRoundIndices.reduce<ParsedResultRound[]>((rounds, roundIndex) => {
            const frozenRound = snapshot.frozen_rounds.find((round) => round.round_index === roundIndex);
            const confirmations = roundConfirmations[roundIndex] ?? [];
            if (frozenRound === undefined || confirmations.length < 2) {
              return rounds;
            }

            const confirmationByPlayerId = new Map(confirmations.map((entry) => [entry.player_id, entry]));
            const results = slots
              .filter((player): player is RoomPlayerSnapshot => player !== null)
              .map((player) => ({
                playerId: player.player_id,
                displayName: player.display_name,
                metricValue: confirmationByPlayerId.get(player.player_id)?.metric_value ?? null,
                arenaPoints: null,
              }));
            if (results.length < 2 || results.some((result) => result.metricValue === null)) {
              return rounds;
            }

            const leftResult = results[0];
            const rightResult = results[1];
            if (
              leftResult === undefined ||
              rightResult === undefined ||
              leftResult.metricValue === null ||
              rightResult.metricValue === null
            ) {
              return rounds;
            }

            const comparison = compareMetricValues(
              snapshot.settings.win_metric,
              leftResult.metricValue,
              rightResult.metricValue,
            );
            const winnerPlayerIds =
              comparison === 0 ? [] : [comparison > 0 ? leftResult.playerId : rightResult.playerId];

            const cacheKey = getExpectedKeyCacheKey(frozenRound.expected_key);
            const resolvedChart =
              cacheKey === null ? null : resolvedChartsByExpectedKey[cacheKey] ?? null;
            rounds.push({
              roundIndex,
              title: frozenRound.display.title,
              level: frozenRound.display.level,
              artist: resolvedChart?.artist ?? null,
              expectedKey: frozenRound.expected_key,
              winnerPlayerIds,
              results,
            });

            return rounds;
          }, []);
    }

    return endedRoundIndices.reduce<ParsedResultRound[]>((rounds, roundIndex) => {
      const frozenRound = snapshot.frozen_rounds.find((round) => round.round_index === roundIndex);
      const confirmations = roundConfirmations[roundIndex] ?? [];
      if (frozenRound === undefined || confirmations.length === 0) {
        return rounds;
      }

      const confirmationByPlayerId = new Map(confirmations.map((entry) => [entry.player_id, entry]));
      const rankedPlayers = orderedPlayers
        .map((player) => {
          const confirmation = confirmationByPlayerId.get(player.player_id);
          return confirmation
            ? {
                playerId: player.player_id,
                metricValue: confirmation.metric_value,
              }
            : null;
        })
        .filter((entry): entry is { playerId: string; metricValue: number } => entry !== null)
        .sort((left, right) => {
          const comparison = compareMetricValues(
            snapshot.settings.win_metric,
            left.metricValue,
            right.metricValue,
          );
          if (comparison !== 0) {
            return comparison > 0 ? -1 : 1;
          }

          return left.playerId.localeCompare(right.playerId);
        });

      const rankByPlayerId = new Map<string, number>();
      let previousMetricValue: number | null = null;
      let previousRank = 0;
      rankedPlayers.forEach((entry, index) => {
        if (previousMetricValue !== null && entry.metricValue === previousMetricValue) {
          rankByPlayerId.set(entry.playerId, previousRank);
          return;
        }

        previousMetricValue = entry.metricValue;
        previousRank = index + 1;
        rankByPlayerId.set(entry.playerId, previousRank);
      });

      const results = orderedPlayers.map((player) => {
        const confirmation = confirmationByPlayerId.get(player.player_id);
        const rank = rankByPlayerId.get(player.player_id) ?? null;
        return {
          playerId: player.player_id,
          displayName: player.display_name,
          metricValue: confirmation?.metric_value ?? null,
          arenaPoints:
            rank === null
              ? null
              : rank === 1
                ? 2
                : rank === 2
                  ? 1
                  : 0,
        };
      });

      const winnerPlayerIds = results
        .filter((result) => result.arenaPoints === 2)
        .map((result) => result.playerId);

      rounds.push({
        roundIndex,
        title: frozenRound.display.title,
        level: frozenRound.display.level,
        artist: null,
        expectedKey: frozenRound.expected_key,
        winnerPlayerIds,
        results,
      });

      return rounds;
    }, []);
  })();
  const playersById = new Map(snapshot.players.map((player) => [player.player_id, player]));
  const picksByAcceptedOrder = [...snapshot.picks].sort((left, right) => {
    const leftAcceptedAtMs = getIsoTimeMs(left.accepted_at) ?? Number.MAX_SAFE_INTEGER;
    const rightAcceptedAtMs = getIsoTimeMs(right.accepted_at) ?? Number.MAX_SAFE_INTEGER;
    if (leftAcceptedAtMs !== rightAcceptedAtMs) {
      return leftAcceptedAtMs - rightAcceptedAtMs;
    }

    return left.player_id.localeCompare(right.player_id);
  });
  const roundPickByIndex = new Map(picksByAcceptedOrder.map((pick, index) => [index, pick]));
  const roundPickerNameByIndex = new Map(
    picksByAcceptedOrder.map((pick, index) => [index, playersById.get(pick.player_id)?.display_name ?? pick.player_id]),
  );
  const defaultBplPickerNames = [
    slots[0]?.display_name ?? "HOST",
    slots[1]?.display_name ?? "GUEST",
  ];
  const bplRoundPickerNames: Array<string | null> = Array.from(
    { length: bplStageCount },
    (_, index) =>
      roundPickerNameByIndex.get(index) ??
      (!isBplFourStage && index === bplStageCount - 1
        ? "SYSTEM RANDOM"
        : defaultBplPickerNames[index % defaultBplPickerNames.length] ?? null),
  );
  const arenaCurrentRoundPickerName =
    currentRound === null ? null : roundPickerNameByIndex.get(currentRound.round_index) ?? null;
  const roomIdLabel = snapshot.room_id;
  const joinCodeLabel = snapshot.settings.join_code ?? "";
  const shareRoomName = formatRoomTitle(
    snapshot.settings.mode,
    snapshot.settings.play_style,
    snapshot.settings.room_comment,
  );
  const shareJoinPageUrl = buildJoinPageUrl(joinPageBaseUrl, roomIdLabel);
  const isInitialLobbyShareWindow =
    snapshot.room_state === "LOBBY" &&
    !initialShareClosedByStateRef.current &&
    snapshot.current_round === null &&
    snapshot.picks.length === 0 &&
    snapshot.frozen_rounds.length === 0 &&
    !snapshot.result_ready;
  const canShowSharePanel =
    isHost &&
    snapshot.settings.visibility === "PUBLIC" &&
    isInitialLobbyShareWindow;
  const shareJoinCode =
    includeJoinCodeInXShare && joinCodeLabel.trim().length > 0 ? joinCodeLabel.trim() : null;
  const xShareText = buildXShareText(shareRoomName, shareJoinPageUrl, shareJoinCode);
  const publicSharePanel: ReactNode = canShowSharePanel ? (
    <div className="rounded-2xl border border-cyan-400/30 bg-[#10151d]/95 p-4 shadow-[0_14px_36px_rgba(0,0,0,0.55)] backdrop-blur-xs">
      <div className="mb-3 flex items-center justify-between">
        <p className="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.24em] text-cyan-200">
          <Share2 size={12} />
          {t("match.shareRoom")}
        </p>
        <span className="rounded-full border border-cyan-400/35 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-100">
          {t("match.hostOnly")}
        </span>
      </div>
      <p className="text-sm font-semibold text-white">{shareRoomName}</p>
      <div className="mt-2 flex items-start gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2">
        <p className="min-w-0 flex-1 break-all text-xs leading-4 text-cyan-100/80 max-h-8 overflow-hidden">
          {shareJoinPageUrl}
        </p>
        <button
          type="button"
          onClick={handleCopyShareUrl}
          className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-white/20 bg-black/25 px-2 py-1 text-[10px] font-black uppercase tracking-[0.15em] text-gray-100 transition-all hover:border-white/35 hover:bg-white/10"
        >
          {copiedShareUrl ? <Check size={12} /> : <Copy size={12} />}
          {copiedShareUrl ? t("common.copied") : t("common.copy")}
        </button>
      </div>
      <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-gray-200">
        <span className="font-semibold">{t("match.includePasscode")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={includeJoinCodeInXShare}
          onClick={() => setIncludeJoinCodeInXShare((current) => !current)}
          className={`rounded-lg border px-2 py-1 text-[10px] font-black uppercase tracking-[0.2em] transition-all ${
            includeJoinCodeInXShare
              ? "border-cyan-400 bg-cyan-400/15 text-cyan-100"
              : "border-white/15 bg-black/30 text-gray-400 hover:border-white/30"
          }`}
        >
          {includeJoinCodeInXShare ? "ON" : "OFF"}
        </button>
      </label>
      <div className="mt-3">
        <button
          type="button"
          onClick={handleShareToX}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-cyan-400"
        >
          <ExternalLink size={14} />
          {t("match.shareOnX")}
        </button>
      </div>
    </div>
  ) : null;
  const currentExpectedKey = currentRound?.expected_key ?? null;
  const currentExpectedKeyCacheKey = getExpectedKeyCacheKey(currentExpectedKey);
  const currentResolvedChart =
    currentExpectedKeyCacheKey === null ? null : resolvedChartsByExpectedKey[currentExpectedKeyCacheKey] ?? null;
  const roundLevel = currentRoundDisplay?.display.level ?? null;
  const currentSongLevel = currentResolvedChart?.level ?? roundLevel;
  const activeBplPickIndex = snapshot.room_state === "PICKING"
    ? Math.min(snapshot.picks.length, Math.max(0, bplStageCount - 1))
    : null;
  const displayResultPlayers = resultPlayers.length > 0
    ? resultPlayers
    : orderedPlayers.map((player) => ({
        playerId: player.player_id,
        displayName: player.display_name,
        totalPoints: null,
        totalExScore: null,
        roundWins: null,
        lastConfirmedAt: null,
      }));
  const currentRoundStartAtMs = getIsoTimeMs(currentRound?.round_started_at);
  const forceAdvanceUnlockAtMs =
    currentRoundStartAtMs === null ? null : currentRoundStartAtMs + HOST_SKIP_UNLOCK_SECONDS * 1_000;
  const forceAdvanceRemainingSeconds = getRemainingSeconds(forceAdvanceUnlockAtMs, correctedClockNowMs);
  const forceAdvanceDisabled =
    currentRound === null ||
    forceAdvanceRemainingSeconds === null ||
    forceAdvanceRemainingSeconds > 0;
  const latestHistoryRound = historyRounds.reduce<ParsedResultRound | null>((latestRound, round) => {
    if (latestRound === null || round.roundIndex > latestRound.roundIndex) {
      return round;
    }

    return latestRound;
  }, null);
  const bplResultRound =
    isBpl && snapshot.room_state === "RESULT"
      ? latestHistoryRound
      : isBpl && currentRound !== null && currentRound.round_index > 0
        ? historyRounds.find((round) => round.roundIndex === currentRound.round_index - 1) ?? null
        : null;
  const arenaResultRound =
    !isBpl && snapshot.room_state === "RESULT"
      ? latestHistoryRound
      : !isBpl && currentRound !== null && currentRound.round_index > 0
        ? historyRounds.find((round) => round.roundIndex === currentRound.round_index - 1) ?? null
        : null;
  const bplPlayingPresentation = resolvePlayingRoundPresentation({
    roomState: snapshot.room_state,
    currentRound,
    nowMs: correctedClockNowMs,
    hasPreviousResultRound: bplResultRound !== null,
    resultPhaseSeconds: BPL_RESULT_PHASE_SECONDS,
  });
  const arenaPlayingPresentation = resolvePlayingRoundPresentation({
    roomState: snapshot.room_state,
    currentRound,
    nowMs: correctedClockNowMs,
    hasPreviousResultRound: arenaResultRound !== null,
    resultPhaseSeconds: ARENA_RESULT_PHASE_SECONDS,
  });
  const finalMatchResultCountdownSeconds =
    snapshot.room_state === "RESULT"
      ? Math.max(
          0,
          BPL_RESULT_PHASE_SECONDS -
          Math.floor((correctedClockNowMs - (matchResultStartedAtMs ?? correctedClockNowMs)) / 1_000),
        )
      : null;
  const ownPickCutInTitle =
    ownPickCutInChart?.title.trim().length
      ? ownPickCutInChart.title
      : ownPickCutInChart
        ? formatSongKeyTitle(ownPickCutInChart.title_search_key, ownPickCutInChart.play_style, ownPickCutInChart.difficulty)
        : null;
  const ownPickCutInArtist = formatSongArtist(ownPickCutInChart?.artist ?? null);
  const soundEnabledLabel = savedSettings.voiceMuted
    ? "Sound muted"
    : isVoicePlaybackEnabled(savedSettings)
      ? `Volume ${savedSettings.voiceVolume}`
      : "Sound disabled";
  const roomPresentationSeStatusLabel = roomPresentationSeEnabled ? "ON" : "OFF";
  const roomAudioVisible =
    snapshot.room_state === "LOBBY" ||
    snapshot.room_state === "PICKING" ||
    autoRematchPanelVisible;
  const roomAudioAnchorClass = autoRematchPanelVisible
    ? "gp-bottom-overlay fixed right-4 bottom-[8.5rem] z-[140]"
    : "fixed right-4 top-4 z-[140]";

  function requestLeaveRoom(): boolean {
    if (leaveRoomDisabled) return false;
    if (isHost) setShowHostLeaveConfirm(true);
    else roomStore.leaveRoom();
    return true;
  }

  function confirmLeaveRoom(): void {
    setShowHostLeaveConfirm(false);
    if (!leaveRoomDisabled) roomStore.leaveRoom();
  }

  function handleCopyShareUrl(): void {
    if (!shareJoinPageUrl) {
      return;
    }

    logClientShareAnalytics("share_url_generated", {
      roomId: roomIdLabel,
      source: "copy",
      includeJoinCodeInX: includeJoinCodeInXShare,
    });
    shareUrlCopy.copy(shareJoinPageUrl);
  }

  async function handleShareToX(): Promise<void> {
    if (!shareJoinPageUrl) {
      return;
    }

    logClientShareAnalytics("share_url_generated", {
      roomId: roomIdLabel,
      source: "x_intent",
      includeJoinCodeInX: includeJoinCodeInXShare,
      hasJoinCode: joinCodeLabel.trim().length > 0,
    });
    const intentUrl = new URL("https://x.com/intent/tweet");
    intentUrl.searchParams.set("text", xShareText);

    try {
      await openExternalUrl(intentUrl.toString());
    } catch (error) {
      logClientShareAnalytics("share_url_generated", {
        roomId: roomIdLabel,
        source: "x_intent_failed",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function submitManualResult(): void {
    if (!currentRound) {
      return;
    }

    const parsedMetricValue = Number(metricValue);
    if (!Number.isInteger(parsedMetricValue) || parsedMetricValue < 0) {
      return;
    }

    roomStore.submitResult({
      round_index: currentRound.round_index,
      observed_key: currentRound.expected_key,
      metric_value: parsedMetricValue,
    });
  }

  const chartResultsByKey = new Map(chartResults.map((chart) => [chart.chart_key, chart]));
  const getResolvedPickChart = (pickChartKey: string): ChartSearchEntry | null => (
    chartResultsByKey.get(pickChartKey) ??
    resolvedChartsByPickKey[pickChartKey] ??
    (pendingOwnPickCutIn?.chart_key === pickChartKey ? pendingOwnPickCutIn : null) ??
    (ownPickCutInChart?.chart_key === pickChartKey ? ownPickCutInChart : null) ??
    null
  );
  const filteredPickerCharts = chartResults.filter((chart) => {
    if (!selectedVersion) {
      return true;
    }

    return getChartVersionLabel(chart) === selectedVersion;
  });
  const pickerSongs: SongSearchModalSong[] = filteredPickerCharts.map((chart) => {
    const chartVersion = getChartVersionLabel(chart);
    return {
      id: chart.chart_key,
      title: chart.title,
      artist: chart.artist,
      ...(chartVersion ? { version: chartVersion } : {}),
      difficulty: getDifficultyId(chart.difficulty),
      level: chart.level,
      genre: chart.genre,
      disabled: ownPickKeys.has(chart.chart_key),
    };
  });
  const pickerModal = (
    <SongSearchModalView
      isOpen={showPickerModal}
      dakenCursorCard={
        <DakenCursorCard
          card={cursorPicker.card}
          rules={cursorRules}
          selectedCandidate={cursorPicker.selectedCandidate}
          gamepadBindings={gamepadEnabled ? gamepadBindings : undefined}
          refreshing={cursorPicker.refreshing}
          refreshFailed={cursorPicker.refreshFailed}
          submitFailed={cursorPicker.submitFailed}
          canSubmit={canSubmitPick}
          firstPickAlreadyChosen={requiredPickCountPerPlayer > 1 && cursorPicker.card.kind === "RULE_VIOLATION" && ownPickKeys.has(cursorPicker.card.chart.chart_key)}
          onDecide={cursorPicker.decide}
          onCancel={cursorPicker.cancel}
          onRefresh={() => void cursorPicker.refetch()}
        />
      }
      highlightManualSearch={cursorPicker.card.kind === "COUNTER_OFFLINE" || cursorPicker.card.kind === "NO_SELECTION"}
      unlockSummary={pickingUnlockSummary}
      search={chartKeyword}
      selectedDiff={chartDifficulty ? getDifficultyId(chartDifficulty) : null}
      selectedLevel={chartLevel ? Number(chartLevel) : null}
      selectedVersion={selectedVersion}
      {...(
        snapshot && isBplMode(snapshot.settings.mode) && snapshot.room_state === "PICKING"
          ? {
              selectionProgressLabel:
                `PICK ${Math.min(mySubmittedPicks.length + 1, requiredPickCountPerPlayer)} / ${requiredPickCountPerPlayer}`,
              selectionProgressIsSecond: mySubmittedPicks.length > 0,
            }
          : {}
      )}
      timeLeft={pickingCountdown}
      displayedSongs={pickerSongs}
      totalSongs={pickerSongs.length}
      matchedSongCount={chartSearch.totalCount}
      hasMore={!chartSearch.error && chartSearch.nextCursor !== null}
      isLoadingMore={chartSearch.loading}
      statusContent={chartSearch.loading && chartResults.length === 0 ? (
        <p role="status" className="p-3 text-sm text-zinc-300">{t("match.loadingPicks")}</p>
      ) : null}
      onRetry={chartSearch.error ? chartReader.retry : undefined}
      onSearchChange={setChartKeyword}
      onToggleDiff={(difficultyId) => {
        const nextDifficulty = getDifficultyFromId(chartDifficulty === getDifficultyFromId(difficultyId) ? null : difficultyId);
        setChartDifficulty(nextDifficulty ?? "");
      }}
      onToggleLevel={(level) => {
        setChartLevel(chartLevel === String(level) ? "" : String(level));
      }}
      onToggleVersion={(version) => {
        setSelectedVersion(version.length > 0 ? version : null);
      }}
      onLoadMore={chartReader.loadMore}
      onSelect={(song) => {
        if (typeof song.id !== "string") {
          return;
        }

        const selectedChart = chartResultsByKey.get(song.id);
        if (!selectedChart || ownPickKeys.has(selectedChart.chart_key)) {
          return;
        }

        cursorPicker.submitManual(selectedChart);
      }}
    />
  );

  const actualToMockId = new Map<string, string>();
  const mockIdToActualId = new Map<string, string>();
  orderedPlayers.slice(0, 4).forEach((player, index) => {
    const mockId = String(index + 1);
    actualToMockId.set(player.player_id, mockId);
    mockIdToActualId.set(mockId, player.player_id);
  });
  const quickChatMessages = readQuickChatMessages(snapshot);
  const visibleQuickChatBubbles = getVisibleQuickChatBubbles(quickChatMessages, correctedClockNowMs);
  const quickChatBubblesByPresentationId = Object.entries(visibleQuickChatBubbles).reduce<Record<string, string>>(
    (bubbles, [actualPlayerId, message]) => {
      const presentationPlayerId = actualToMockId.get(actualPlayerId);
      if (presentationPlayerId === undefined) {
        return bubbles;
      }

      bubbles[presentationPlayerId] = formatQuickChatMessage(message, t);
      return bubbles;
    },
    {},
  );
  const quickChatVisible = snapshot.room_state === "LOBBY" || snapshot.room_state === "PICKING";
  const quickChatAvailable = me !== null && quickChatVisible;
  const quickChatDisabledReason =
    me === null
      ? t("match.chatJoinFirst")
      : quickChatVisible
        ? undefined
        : t("match.chatAvailable");
  const quickChatLogEntries: RoomArenaLogEntry[] = quickChatMessages.map((message) => ({
    id: `quick-chat-${message.id}`,
    text: `${message.displayName}: ${formatQuickChatMessage(message, t)}`,
  }));
  const quickChat = quickChatVisible ? (
    <QuickChat
      available={quickChatAvailable}
      padRef={quickChatPadRef}
      inlineTriggerOnNarrowScreen={roomUnlockSummary !== null}
      messages={quickChatMessages}
      onSubmit={(input) => roomStore.sendQuickChat(input)}
      {...(quickChatDisabledReason === undefined ? {} : { disabledReason: quickChatDisabledReason })}
    />
  ) : null;

  const roundSongsByIndex = new Map<number, {
    selectionTitle: string;
    playingTitle: string;
    artist: string;
    version?: string;
    playStyle: string;
    level: string | number;
    difficultyId: string;
  }>();
  const registerRoundSong = (
    roundIndex: number,
    expectedKey: DisplayExpectedKey | null | undefined,
    fallbackTitle: string,
    fallbackLevel: number | null | undefined,
  ) => {
    const cacheKey = getExpectedKeyCacheKey(expectedKey);
    const resolvedChart = cacheKey === null ? null : resolvedChartsByExpectedKey[cacheKey] ?? null;
    const resolvedChartVersion = getChartVersionLabel(resolvedChart);
    roundSongsByIndex.set(roundIndex, {
      selectionTitle: expectedKey
        ? formatSongKeyTitle(expectedKey.title_search_key, expectedKey.play_style, expectedKey.difficulty)
        : fallbackTitle,
      playingTitle: resolvedChart?.title ?? fallbackTitle,
      artist: formatSongArtist(resolvedChart?.artist ?? null),
      ...(resolvedChartVersion ? { version: resolvedChartVersion } : {}),
      playStyle: expectedKey?.play_style ?? snapshot.settings.play_style,
      level: resolvedChart?.level ?? fallbackLevel ?? "?",
      difficultyId: getDifficultyId(expectedKey?.difficulty),
    });
  };

  snapshot.frozen_rounds.forEach((round) => {
    if (
      round.started_at === null &&
      currentRound?.round_index !== round.round_index &&
      !endedRoundIndices.includes(round.round_index)
    ) {
      return;
    }

    registerRoundSong(
      round.round_index,
      round.expected_key,
      round.display.title,
      round.display.level,
    );
  });

  if (currentRound && !roundSongsByIndex.has(currentRound.round_index)) {
    registerRoundSong(
      currentRound.round_index,
      currentRound.expected_key,
      currentResolvedChart?.title ?? currentRoundDisplay?.display.title ?? currentRound.expected_key.title_search_key,
      currentSongLevel,
    );
  }

  const bplPlayers: RoomBPLPlayer[] = Array.from({ length: 2 }, (_, index) => {
    const player = slots[index];
    const isPlayerHost = player?.player_id === snapshot.host_player_id || player?.role === "HOST";
    return {
      id: String(index + 1),
      name: player?.display_name ?? (index === 0 ? "HOST" : "GUEST"),
      isReady: player ? (isPlayerHost ? true : player.ready) : false,
      isHost: isPlayerHost,
      songUnlockUnset: player != null && unsetPlayerIds.has(player.player_id),
      side: index === 0 ? "LEFT" : "RIGHT",
    };
  });
  const arenaPlayers: RoomArenaPlayer[] = Array.from({ length: 4 }, (_, index) => {
    const player = orderedPlayers[index] ?? null;
    const isPlayerHost = player?.player_id === snapshot.host_player_id || player?.role === "HOST";
    return {
      id: String(index + 1),
      name:
        player?.display_name ??
        (index === 0
          ? "PLAYER_ONE (HOST)"
          : index === 1
            ? "RIVAL_KUN"
            : index === 2
              ? "IIDX_CHAMP"
              : "ARENA_PRO"),
      isReady: player ? (isPlayerHost ? true : player.ready) : false,
      isHost: isPlayerHost,
      songUnlockUnset: player !== null && unsetPlayerIds.has(player.player_id),
    };
  });

  const buildHistorySong = (round: ParsedResultRound): RoomSong => {
    const song = roundSongsByIndex.get(round.roundIndex);
    return {
      title: song?.playingTitle ?? round.title,
      artist: song?.artist ?? formatSongArtist(round.artist),
      ...(song?.version ? { version: song.version } : {}),
      playStyle: song?.playStyle ?? round.expectedKey?.play_style ?? snapshot.settings.play_style,
      level: song?.level ?? round.level ?? "?",
      ...(song?.difficultyId ? { difficulty: song.difficultyId } : {}),
    };
  };

  const bplHistory: RoomHistoryItem[] = [...historyRounds]
    .filter((round) => round.results.slice(0, 2).every((result) => result.metricValue !== null))
    .reverse()
    .map((round) => {
      const scores: Record<string, number> = { "1": 0, "2": 0 };
      round.results.slice(0, 2).forEach((result) => {
        const mockId = actualToMockId.get(result.playerId);
        if (mockId && result.metricValue !== null) {
          scores[mockId] = result.metricValue;
        }
      });
      const winnerId =
        round.winnerPlayerIds.length === 0
          ? "DRAW"
          : (actualToMockId.get(round.winnerPlayerIds[0] ?? "") ?? "DRAW");

      return {
        round: round.roundIndex + 1,
        song: buildHistorySong(round),
        scores,
        winnerId,
      };
    });
  const arenaHistory: RoomHistoryItem[] = [...historyRounds]
    .filter((round) => round.results.some((result) => result.metricValue !== null || result.arenaPoints !== null))
    .reverse()
    .map((round) => {
      const scores: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0 };
      round.results.slice(0, 4).forEach((result) => {
        const mockId = actualToMockId.get(result.playerId);
        const value = result.arenaPoints ?? result.metricValue;
        if (mockId && value !== null) {
          scores[mockId] = value;
        }
      });
      const winnerId =
        round.winnerPlayerIds.length === 0
          ? "DRAW"
          : (actualToMockId.get(round.winnerPlayerIds[0] ?? "") ?? "DRAW");

      return {
        round: round.roundIndex + 1,
        song: buildHistorySong(round),
        scores,
        winnerId,
      };
    });

  const bplPicks: Array<RoomSong | null> = Array.from({ length: bplStageCount }, (_, index) => {
    const roundSong = roundSongsByIndex.get(index);
    if (roundSong) {
      const revealActualSong =
        endedRoundIndices.includes(index) ||
        currentRound?.round_index === index ||
        bplResultRound?.roundIndex === index;
      return {
        title: revealActualSong ? roundSong.playingTitle : roundSong.selectionTitle,
        artist: roundSong.artist,
        ...(roundSong.version ? { version: roundSong.version } : {}),
        playStyle: roundSong.playStyle,
        level: roundSong.level,
        difficulty: roundSong.difficultyId,
      };
    }

    const playerPick = roundPickByIndex.get(index) ?? null;
    if (playerPick) {
      const isOwnPick = activePlayerId !== null && playerPick.player_id === activePlayerId;
      const shouldMaskPick = snapshot.room_state === "PICKING" && !isOwnPick;
      if (shouldMaskPick) {
        return {
          title: t("match.pickDone"),
          artist: t("match.titleHidden"),
          playStyle: snapshot.settings.play_style,
          level: "?",
          difficulty: "-",
        };
      }
      const parsedPickChartKey = parsePickChartKey(playerPick.pick_chart_key);
      const resolvedPickChart = getResolvedPickChart(playerPick.pick_chart_key);
      const resolvedPickChartVersion = getChartVersionLabel(resolvedPickChart);
      return {
        title: parsedPickChartKey
          ? formatSongKeyTitle(
              parsedPickChartKey.title_search_key,
              parsedPickChartKey.play_style,
              parsedPickChartKey.difficulty,
            )
          : resolvedPickChart?.title ?? t("match.pickDone"),
        artist: formatSongArtist(resolvedPickChart?.artist ?? null),
        ...(resolvedPickChartVersion ? { version: resolvedPickChartVersion } : {}),
        playStyle: parsedPickChartKey?.play_style ?? snapshot.settings.play_style,
        level: resolvedPickChart?.level ?? "?",
        difficulty: getDifficultyId(parsedPickChartKey?.difficulty ?? resolvedPickChart?.difficulty),
      };
    }

    return null;
  });

  const arenaPicks: Record<string, RoomSong | null> = {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
  };
  snapshot.picks.forEach((pick) => {
    const mockId = actualToMockId.get(pick.player_id);
    if (!mockId) {
      return;
    }

    const resolvedPickChart = getResolvedPickChart(pick.pick_chart_key);
    const parsedPickChartKey = parsePickChartKey(pick.pick_chart_key);
    const resolvedPickChartVersion = getChartVersionLabel(resolvedPickChart);
    const isOwnPick = pick.player_id === activePlayerId;

    arenaPicks[mockId] = {
      title:
        isOwnPick
          ? resolvedPickChart?.title ??
            parsedPickChartKey?.title_search_key ??
            t("match.pickDone")
          : t("match.pickDone"),
      artist: isOwnPick ? formatSongArtist(resolvedPickChart?.artist ?? null) : t("match.titleHidden"),
      ...(isOwnPick && resolvedPickChartVersion ? { version: resolvedPickChartVersion } : {}),
      playStyle: parsedPickChartKey?.play_style ?? snapshot.settings.play_style,
      difficulty: isOwnPick
        ? getDifficultyId(parsedPickChartKey?.difficulty ?? resolvedPickChart?.difficulty)
        : "-",
      level: isOwnPick ? resolvedPickChart?.level ?? "?" : "?",
    };
  });
  roundSongsByIndex.forEach((roundSong, roundIndex) => {
    const mockId = String(roundIndex + 1);
    if (!(mockId in arenaPicks)) {
      return;
    }

    arenaPicks[mockId] = {
      title: roundSong.playingTitle,
      artist: roundSong.artist,
      ...(roundSong.version ? { version: roundSong.version } : {}),
      playStyle: roundSong.playStyle,
      difficulty: roundSong.difficultyId,
      level: typeof roundSong.level === "number" ? roundSong.level : 12,
    };
  });

  const { playerStatus: bplPlayerStatus, playerMetrics: bplPlayerMetrics } = buildPresentationPlayerMaps(
    bplPlayers,
    slots.map((player) => player?.player_id ?? null),
    (playerId) => getPlayerStatus(currentRound, playerId),
  );
  const bplMetricLabel = snapshot.settings.win_metric === "MISSCOUNT" ? "BP" : "EX SCORE";
  const bplResultPlayers = bplPlayers.reduce<Record<string, {
    metricValue: number | null;
    stagePoints: number;
    totalPoints: number;
    outcome: "WINNER" | "LOSER" | "DRAW";
  }>>((accumulator, player, index) => {
    const actualPlayer = slots[index];
    if (!actualPlayer || !bplResultRound) {
      return accumulator;
    }

    const currentRoundResult = bplResultRound.results.find((result) => result.playerId === actualPlayer.player_id) ?? null;
    const cumulativeRounds = historyRounds.filter((round) => round.roundIndex <= bplResultRound.roundIndex);
    const totalPoints = cumulativeRounds.reduce((sum, round) => {
      const leftResult = round.results[0];
      const rightResult = round.results[1];
      if (
        !leftResult ||
        !rightResult ||
        leftResult.metricValue === null ||
        rightResult.metricValue === null
      ) {
        return sum;
      }

      const comparison = compareMetricValues(
        snapshot.settings.win_metric,
        leftResult.metricValue,
        rightResult.metricValue,
      );
      if (comparison === 0) {
        return (actualPlayer.player_id === leftResult.playerId || actualPlayer.player_id === rightResult.playerId)
          ? sum + 1
          : sum;
      }

      const winnerPlayerId = comparison > 0 ? leftResult.playerId : rightResult.playerId;
      return actualPlayer.player_id === winnerPlayerId ? sum + 1 : sum;
    }, 0);

    const leftResult = bplResultRound.results[0];
    const rightResult = bplResultRound.results[1];
    let outcome: "WINNER" | "LOSER" | "DRAW" = "LOSER";
    let stagePoints = 0;
    if (
      leftResult &&
      rightResult &&
      leftResult.metricValue !== null &&
      rightResult.metricValue !== null
    ) {
      const comparison = compareMetricValues(
        snapshot.settings.win_metric,
        leftResult.metricValue,
        rightResult.metricValue,
      );
      if (comparison === 0) {
        outcome = "DRAW";
        stagePoints = 1;
      } else {
        const winnerPlayerId = comparison > 0 ? leftResult.playerId : rightResult.playerId;
        outcome = actualPlayer.player_id === winnerPlayerId ? "WINNER" : "LOSER";
        stagePoints = actualPlayer.player_id === winnerPlayerId ? 1 : 0;
      }
    }

    accumulator[player.id] = {
      metricValue: currentRoundResult?.metricValue ?? null,
      stagePoints,
      totalPoints,
      outcome,
    };
    return accumulator;
  }, {});
  const derivedBplTotalPointsByPlayerId = historyRounds.reduce<Record<string, number>>((accumulator, round) => {
    const leftResult = round.results[0];
    const rightResult = round.results[1];
    if (
      !leftResult ||
      !rightResult ||
      leftResult.metricValue === null ||
      rightResult.metricValue === null
    ) {
      return accumulator;
    }

    const comparison = compareMetricValues(
      snapshot.settings.win_metric,
      leftResult.metricValue,
      rightResult.metricValue,
    );
    if (comparison === 0) {
      accumulator[leftResult.playerId] = (accumulator[leftResult.playerId] ?? 0) + 1;
      accumulator[rightResult.playerId] = (accumulator[rightResult.playerId] ?? 0) + 1;
      return accumulator;
    }

    const winnerPlayerId = comparison > 0 ? leftResult.playerId : rightResult.playerId;
    accumulator[winnerPlayerId] = (accumulator[winnerPlayerId] ?? 0) + 1;
    return accumulator;
  }, {});
  const displayResultPlayerById = new Map(displayResultPlayers.map((player) => [player.playerId, player]));
  const derivedBplWinnerPlayerIds = winnerIds.size > 0
    ? [...winnerIds]
    : slots
        .filter((player): player is RoomPlayerSnapshot => player !== null)
        .map((player) => ({
          playerId: player.player_id,
          totalPoints:
            displayResultPlayerById.get(player.player_id)?.totalPoints ??
            derivedBplTotalPointsByPlayerId[player.player_id] ??
            0,
        }))
        .reduce<Array<string>>((currentWinners, player) => {
          if (currentWinners.length === 0) {
            return [player.playerId];
          }

          const currentBest = currentWinners[0]
            ? (
                displayResultPlayerById.get(currentWinners[0])?.totalPoints ??
                derivedBplTotalPointsByPlayerId[currentWinners[0]] ??
                0
              )
            : Number.NEGATIVE_INFINITY;
          if (player.totalPoints > currentBest) {
            return [player.playerId];
          }
          if (player.totalPoints === currentBest) {
            return [...currentWinners, player.playerId];
          }

          return currentWinners;
        }, []);
  const bplWinningPlayerName = derivedBplWinnerPlayerIds
    .map((playerId) => (
      slots.find((player) => player?.player_id === playerId)?.display_name ??
      displayResultPlayerById.get(playerId)?.displayName ??
      null
    ))
    .filter((playerName): playerName is string => playerName !== null)
    .join(" / ") || "DRAW";
  const bplFinalResultPlayers = bplPlayers.reduce<Record<string, {
    totalPoints: number;
    isWinner: boolean;
  }>>((accumulator, player, index) => {
    const actualPlayer = slots[index];
    if (!actualPlayer) {
      return accumulator;
    }

    accumulator[player.id] = {
      totalPoints:
        displayResultPlayerById.get(actualPlayer.player_id)?.totalPoints ??
        derivedBplTotalPointsByPlayerId[actualPlayer.player_id] ??
        0,
      isWinner: derivedBplWinnerPlayerIds.includes(actualPlayer.player_id),
    };
    return accumulator;
  }, {});
  const { playerStatus: arenaPlayerStatus, playerMetrics: arenaPlayerMetrics } = buildPresentationPlayerMaps(
    arenaPlayers,
    orderedPlayers.map((player) => player?.player_id ?? null),
    (playerId) => getPlayerStatus(currentRound, playerId),
  );
  const arenaMetricLabel = snapshot.settings.win_metric === "MISSCOUNT" ? "BP" : "EX SCORE";
  const arenaResultSong = arenaResultRound ? buildHistorySong(arenaResultRound) : null;
  const arenaResultRoundResultsByPlayerId = new Map(
    (arenaResultRound?.results ?? []).map((result) => [result.playerId, result]),
  );
  const rankedArenaResultRoundResults = (arenaResultRound?.results ?? [])
    .filter((result): result is ParsedResultRound["results"][number] & { metricValue: number } => result.metricValue !== null)
    .sort((left, right) => {
      const comparison = compareMetricValues(
        snapshot.settings.win_metric,
        left.metricValue,
        right.metricValue,
      );
      if (comparison !== 0) {
        return comparison > 0 ? -1 : 1;
      }

      return left.playerId.localeCompare(right.playerId);
    });
  const arenaResultRoundRankByPlayerId = rankedArenaResultRoundResults.reduce<Map<string, number>>((accumulator, result, resultIndex) => {
    const previousResult = resultIndex > 0 ? rankedArenaResultRoundResults[resultIndex - 1] : null;
    const previousRank = previousResult ? accumulator.get(previousResult.playerId) ?? resultIndex : 0;
    accumulator.set(
      result.playerId,
      previousResult && previousResult.metricValue === result.metricValue ? previousRank : resultIndex + 1,
    );
    return accumulator;
  }, new Map<string, number>());
  const arenaResultPlayers = arenaPlayers.reduce<Record<string, RoomArenaResultPhasePlayerSummary>>((accumulator, player, index) => {
    const actualPlayer = orderedPlayers[index] ?? null;
    if (!actualPlayer || !arenaResultRound) {
      return accumulator;
    }

    const actualResult = arenaResultRoundResultsByPlayerId.get(actualPlayer.player_id);
    const rank = arenaResultRoundRankByPlayerId.get(actualPlayer.player_id) ?? null;
    accumulator[player.id] = {
      rank,
      stagePoints:
        rank === null
          ? 0
          : rank === 1
            ? 2
            : rank === 2
              ? 1
              : 0,
      metricValue: actualResult?.metricValue ?? null,
      isWinner: rank === 1,
    };
    return accumulator;
  }, {});
  const sortedArenaFinalPlayers = [...displayResultPlayers].sort((left, right) => {
    const leftPoints = left.totalPoints ?? Number.NEGATIVE_INFINITY;
    const rightPoints = right.totalPoints ?? Number.NEGATIVE_INFINITY;
    if (leftPoints !== rightPoints) {
      return rightPoints - leftPoints;
    }

    const leftExScore = left.totalExScore ?? Number.NEGATIVE_INFINITY;
    const rightExScore = right.totalExScore ?? Number.NEGATIVE_INFINITY;
    if (leftExScore !== rightExScore) {
      return rightExScore - leftExScore;
    }

    return left.displayName.localeCompare(right.displayName);
  });
  const arenaFinalRankByPlayerId = sortedArenaFinalPlayers.reduce<Map<string, number>>((accumulator, player, playerIndex) => {
    const previousPlayer = playerIndex > 0 ? sortedArenaFinalPlayers[playerIndex - 1] : null;
    const previousRank = previousPlayer ? accumulator.get(previousPlayer.playerId) ?? playerIndex : 0;
    accumulator.set(
      player.playerId,
      previousPlayer &&
        previousPlayer.totalPoints === player.totalPoints
        ? previousRank
        : playerIndex + 1,
    );
    return accumulator;
  }, new Map<string, number>());
  const arenaFinalResultPlayers = arenaPlayers.reduce<Record<string, RoomArenaFinalResultPlayerSummary>>((accumulator, player, index) => {
    const actualPlayer = orderedPlayers[index] ?? null;
    if (!actualPlayer) {
      return accumulator;
    }

    const resultPlayer = displayResultPlayers.find((entry) => entry.playerId === actualPlayer.player_id) ?? null;
    const rank = arenaFinalRankByPlayerId.get(actualPlayer.player_id) ?? null;
    accumulator[player.id] = {
      rank,
      totalPoints: resultPlayer?.totalPoints ?? 0,
      isWinner: rank === 1,
    };
    return accumulator;
  }, {});
  const arenaFinalDurationMsCandidates = [
    getIsoTimeMs(snapshot.closed_at),
    ...displayResultPlayers.map((player) => getIsoTimeMs(player.lastConfirmedAt)),
  ].filter((value): value is number => value !== null);
  const arenaFinalEndAtMs =
    arenaFinalDurationMsCandidates.length > 0
      ? Math.max(...arenaFinalDurationMsCandidates)
      : correctedClockNowMs;
  const arenaFinalDurationReferenceMs =
    snapshot.room_state === "RESULT" ? correctedClockNowMs : arenaFinalEndAtMs;
  const arenaMatchStartedAtMs = resolveArenaMatchStartAtMs(snapshot);
  const arenaFinalDurationLabel = formatDurationLabel(
    arenaMatchStartedAtMs === null
      ? null
      : Math.max(
          0,
          MATCH_TTL_MINUTES * 60 - Math.floor((arenaFinalDurationReferenceMs - arenaMatchStartedAtMs) / 1_000),
        ),
  );
  const arenaRoomName = formatRoomTitle(
    snapshot.settings.mode,
    snapshot.settings.play_style,
    snapshot.settings.room_comment,
  );
  const arenaBattleModeLabel = formatRegulationLabel(snapshot.settings.play_style, snapshot.settings.level_filter);
  const arenaRegCount = snapshot.settings.max_players;
  const arenaTotalRounds = snapshot.frozen_rounds.length > 0 ? snapshot.frozen_rounds.length : snapshot.players.length;
  const arenaMatchInfoItems: RoomArenaMatchInfoItem[] = [
    { label: t("lobby.mode"), value: isBpl ? t("match.bplSongCount", { count: bplStageCount }) : "ARENA" },
    { label: t("lobby.winMetric"), value: arenaMetricLabel },
    { label: t("match.players"), value: `${snapshot.players.length} / ${snapshot.settings.max_players}` },
    { label: t("match.visibility"), value: t(snapshot.settings.visibility === "PRIVATE" ? "match.private" : "match.public") },
  ];

  const lobbyActions = snapshot.room_state === "LOBBY" ? (
    <>
      {onOpenObsSettings ? <OverlayLobbyShortcut layout="panel" onOpenSettings={onOpenObsSettings} /> : null}
    </>
  ) : null;
  const autoMatch = snapshot.settings.auto_match === true;
  const primaryDisabled = snapshot.room_state !== "LOBBY" || autoMatch || (isHost && lobbyStartIssues.length > 0);
  const playingPresentation = isBpl ? bplPlayingPresentation : arenaPlayingPresentation;
  const resultRound = isBpl ? bplResultRound : arenaResultRound;
  const resultPhaseSeconds = isBpl ? BPL_RESULT_PHASE_SECONDS : ARENA_RESULT_PHASE_SECONDS;
  const roomStatus: RoomArenaControlledState["roomStatus"] =
    snapshot.room_state === "LOBBY" ? "WAITING"
      : snapshot.room_state === "PICKING" ? "SELECTING"
        : snapshot.room_state === "PLAYING" ? playingPresentation.roomStatus
          : snapshot.room_state === "RESULT" && resultRound &&
            (finalMatchResultCountdownSeconds ?? resultPhaseSeconds) > 0 ? "RESULT" : "CLOSED";
  const ratingNotice = snapshot.room_state === "RESULT" && resultReady?.summary.is_rated === false
    ? { ratingNotice: t(ratedBlockReasonKey(resultReady.summary.rated_block_reason)) }
    : {};

  const selfActualPlayerId = me?.player_id ?? null;
  const selfMockPlayerId = selfActualPlayerId === null ? null : actualToMockId.get(selfActualPlayerId) ?? null;
  const selfConfirmed = currentRound !== null && [
    ...currentRound.confirmed, ...(roundConfirmations[currentRound.round_index] ?? []),
  ].some(confirmation => confirmation.player_id === selfActualPlayerId);
  const skipRound = snapshot.room_state === "PLAYING" && roomStatus === "PLAYING" &&
    selfMockPlayerId !== null && connectionStatus === "CONNECTED" && !selfConfirmed
    ? currentRound?.round_index ?? null : null;

  const onMockSkip = (mockPlayerId: string) => {
    if (currentRound === null || selfMockPlayerId === null || mockPlayerId !== selfMockPlayerId) return false;
    return roomStore.skipSelf(currentRound.round_index, "OTHER");
  };
  const onPadSkip = () => {
    const latest = roomStore.getState();
    const round = latest.snapshot?.current_round;
    if (skipRound === null || !round || latest.snapshot?.room_state !== "PLAYING" ||
      latest.snapshot.room_id !== snapshot.room_id || latest.snapshot.generation !== snapshot.generation ||
      (latest.connectionPlayerId ?? savedSettings.playerId) !== selfActualPlayerId ||
      latest.connectionStatus !== "CONNECTED" || round.round_index !== skipRound ||
      [...round.confirmed, ...(latest.roundConfirmations[skipRound] ?? [])].some(entry => entry.player_id === selfActualPlayerId)) return false;
    return selfMockPlayerId !== null && onMockSkip(selfMockPlayerId);
  };
  const onPrimaryRoomAction = () => {
    if (primaryDisabled) return false;
    return isHost ? roomStore.startMatch() : roomStore.setReady(!(me?.ready ?? false));
  };
  const onReturnToLobby = () => isHost && !autoMatch && roomStore.returnToLobby();
  const padPhase: RoomPadPhase =
    roomStatus === "WAITING" ? "lobby"
      : roomStatus === "SELECTING" ? showPickerModal ? "picker" : "submitted"
        : roomStatus === "CLOSED" && !(autoMatch && snapshot.room_state === "CLOSED") ? "closed" : "idle";
  const canPadRematch = snapshot.room_state === "RESULT" && isHost && !autoMatch;
  const closedSnapshot = snapshot.room_state === "CLOSED";

  function onPadTarget(target: RoomPadTarget): PadFeedback {
    switch (target) {
      case "primary": return onPrimaryRoomAction() ? "confirm" : "error";
      case "leave": return requestLeaveRoom() ? "confirm" : "error";
      case "to-lobby":
        if (padPhase !== "closed") return "error";
        if (closedSnapshot) roomStore.leaveRoom();
        else if (!requestLeaveRoom()) return "error";
        return "confirm";
      case "rematch": return canPadRematch && onReturnToLobby() ? "confirm" : "error";
      case "stay":
        setShowHostLeaveConfirm(false);
        return "cancel";
      case "confirm-leave":
        if (leaveRoomDisabled) return "error";
        confirmLeaveRoom();
        return "confirm";
      case "chat": return "error";
    }
  }
  const roomSurface = (() => {
    if (snapshot.room_state === "CLOSED") {
      if (snapshot.settings.auto_match === true) {
        return null;
      }
      return (
        <section className="relative flex min-h-full items-center justify-center overflow-hidden bg-[#0b0b0c] px-6">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(239,68,68,0.14),transparent_40%)]" />
          <div className="relative w-full max-w-md rounded-[2rem] border border-white/10 bg-[#17181a] p-8 shadow-2xl">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-500/10 text-red-300">
              <ShieldAlert size={30} />
            </div>
            <p className="mt-6 text-center text-[10px] font-black uppercase tracking-[0.35em] text-red-400">{t("error.roomClosed")}</p>
            <h2 className="mt-2 text-center text-3xl font-black tracking-tight text-white">{t("match.roomEnded")}</h2>
            <p className="mt-4 text-center text-sm font-bold text-gray-400">
              {formatCloseReasonLabel(snapshot.close_reason)}
            </p>
            <p className="mt-1 text-center text-xs font-medium text-gray-500">
              {formatDateTime(snapshot.closed_at)}
            </p>
            <RoomPadButton
              target="to-lobby"
              type="button"
              onClick={() => roomStore.leaveRoom()}
              className="mt-8 w-full rounded-2xl bg-white px-5 py-3 text-sm font-black uppercase tracking-[0.25em] text-black transition-all hover:bg-gray-200"
            >
              {t("match.backToRoomList")}
            </RoomPadButton>
          </div>
        </section>
      );
    }

    const playingContent = snapshot.room_state === "PLAYING" && currentRound && orderedPlayers.length > 0 ? (
      <RoomLiveScore players={orderedPlayers} selfId={selfActualPlayerId} isBpl={isBpl}
        chartNotes={currentResolvedChart?.notes ?? null}
        onSkip={() => { if (selfMockPlayerId !== null) onMockSkip(selfMockPlayerId); }} />
    ) : null;
    const lastMockPickedSong =
      ownPickCutInChart === null
        ? null
        : {
            title: ownPickCutInTitle ?? ownPickCutInChart.title,
            artist: ownPickCutInArtist,
            level: ownPickCutInChart.level,
          };

    if (isBpl) {
      const bplRoomStatus = roomStatus;
      const bplRoundCount =
        bplRoomStatus === "RESULT"
          ? (bplResultRound?.roundIndex ?? 0) + 1
          : currentRound
            ? currentRound.round_index + 1
            : historyRounds.length > 0
              ? historyRounds[historyRounds.length - 1]!.roundIndex + 1
              : 1;
      const controlledProps: RoomBPLControlledState = buildBplControlledProps({
        roomStatus: bplRoomStatus,
        isReady: isHost ? true : me?.ready ?? false,
        closeReason: formatCloseReasonLabel(snapshot.close_reason ?? "ALL_ROUNDS_COMPLETED"),
        resultTimer:
          bplRoomStatus === "RESULT"
            ? snapshot.room_state === "RESULT"
              ? finalMatchResultCountdownSeconds ?? BPL_RESULT_PHASE_SECONDS
              : bplPlayingPresentation.resultTimer ?? BPL_RESULT_PHASE_SECONDS
            : resultCountdown ?? BPL_RESULT_PHASE_SECONDS,
        showSearch: showPickerModal,
        showCutIn: ownPickCutInChart !== null,
        lastPickedSong: lastMockPickedSong,
        copiedId: copiedRoomId,
        copiedCode: copiedJoinCode,
        lobbyTimer: getRemainingSeconds(getIsoTimeMs(snapshot.timers.ready_check_deadline), correctedClockNowMs) ?? 0,
        roomId: roomIdLabel,
        joinCode: joinCodeLabel,
        playTime: bplPlayingPresentation.playElapsedSeconds,
        playingPhase: bplPlayingPresentation.playingPhase,
        playingCountdownSeconds: bplPlayingPresentation.playingCountdownSeconds,
        isHost,
        selfPlayerId: selfMockPlayerId ?? (isHost ? "1" : "2"),
        searchModal: pickerModal,
        disablePrimaryAction: primaryDisabled,
        ...(startBlockedReason ? { startBlockedReason } : {}),
        disableLeave: leaveRoomDisabled,
        onCopyRoomId: () => roomIdCopy.copy(roomIdLabel),
        onCopyJoinCode: () => joinCodeCopy.copy(joinCodeLabel),
        onPrimaryAction: onPrimaryRoomAction,
        onSkip: onMockSkip,
        onProceedToResult: () => {
          if (currentRound) {
            roomStore.forceAdvance(currentRound.round_index);
          }
        },
        onLeaveRoom: requestLeaveRoom,
        ...(snapshot.settings.auto_match === true ? {} : { onRemakeStage: onReturnToLobby }),
        currentTurn: activeBplPickIndex ?? 0,
        roundCount: bplRoundCount,
        picks: bplPicks,
        history: bplHistory,
        battleModeLabel: formatRegulationLabel(snapshot.settings.play_style, snapshot.settings.level_filter),
        playerStatus: bplPlayerStatus,
        playerMetrics: bplPlayerMetrics,
        metricLabel: bplMetricLabel,
        resultPlayers: bplResultPlayers,
        resultRegulationLabel: getBplStageLabel(snapshot.settings.mode),
        finalResultPlayers: bplFinalResultPlayers,
        finalWinningPlayerName: bplWinningPlayerName,
        players: bplPlayers,
        logs: quickChatLogEntries,
        quickChat,
        quickChatBubbles: quickChatBubblesByPresentationId,
        roundPickerNames: bplRoundPickerNames,
      });

      return <RoomBPLPresentational {...controlledProps} {...ratingNotice} unlockSummary={roomUnlockSummary} playingContent={playingContent} playingMatchInfo={arenaMatchInfoItems} lobbyActions={lobbyActions} />;
    }

    const arenaRoomStatus = roomStatus;
    const arenaRoundCount =
      arenaRoomStatus === "RESULT"
        ? (arenaResultRound?.roundIndex ?? 0) + 1
        : currentRound
          ? currentRound.round_index + 1
          : historyRounds.length > 0
            ? historyRounds[historyRounds.length - 1]!.roundIndex + 1
            : 1;
    const controlledProps: RoomArenaControlledState = buildArenaControlledProps({
      roomStatus: arenaRoomStatus,
      isReady: isHost ? true : me?.ready ?? false,
      closeReason: formatCloseReasonLabel(snapshot.close_reason ?? "ALL_ROUNDS_COMPLETED"),
      resultTimer:
        arenaRoomStatus === "RESULT"
          ? snapshot.room_state === "RESULT"
            ? finalMatchResultCountdownSeconds ?? ARENA_RESULT_PHASE_SECONDS
            : arenaPlayingPresentation.resultTimer ?? ARENA_RESULT_PHASE_SECONDS
          : resultCountdown ?? ARENA_RESULT_PHASE_SECONDS,
      showSearch: showPickerModal,
      showCutIn: ownPickCutInChart !== null,
      lastPickedSong: lastMockPickedSong,
      copiedId: copiedRoomId,
      copiedCode: copiedJoinCode,
      lobbyTimer: getRemainingSeconds(getIsoTimeMs(snapshot.timers.ready_check_deadline), correctedClockNowMs) ?? 0,
      roomId: roomIdLabel,
      joinCode: joinCodeLabel,
      playTime: arenaPlayingPresentation.playElapsedSeconds,
      playingPhase: arenaPlayingPresentation.playingPhase,
      playingCountdownSeconds: arenaPlayingPresentation.playingCountdownSeconds,
      isHost,
      selfPlayerId: selfMockPlayerId ?? (isHost ? "1" : "2"),
      searchModal: pickerModal,
      disablePrimaryAction: primaryDisabled,
      ...(startBlockedReason ? { startBlockedReason } : {}),
      disableLeave: leaveRoomDisabled,
      onCopyRoomId: () => roomIdCopy.copy(roomIdLabel),
      onCopyJoinCode: () => joinCodeCopy.copy(joinCodeLabel),
      onPrimaryAction: onPrimaryRoomAction,
      onSkip: onMockSkip,
      onProceedToResult: () => {
        if (currentRound) {
          roomStore.forceAdvance(currentRound.round_index);
        }
      },
      onLeaveRoom: requestLeaveRoom,
      ...(snapshot.settings.auto_match === true ? {} : { onRemakeStage: onReturnToLobby }),
      roundCount: arenaRoundCount,
      history: arenaHistory,
      playerPicks: arenaPicks,
      currentPlayers: snapshot.players.length,
      maxPlayers: snapshot.settings.max_players,
      roomName: arenaRoomName,
      battleModeLabel: arenaBattleModeLabel,
      regCount: arenaRegCount,
      isPrivateRoom: snapshot.settings.visibility === "PRIVATE",
      pickingCountdownSeconds: pickingCountdown,
      logs: [
        ...arenaLobbyLogs.map(({ message, player, ...log }) => ({
          ...log,
          text: t(message, player === undefined ? undefined : { player }),
        })),
        ...quickChatLogEntries,
      ],
      quickChat,
      quickChatBubbles: quickChatBubblesByPresentationId,
      matchInfoItems: arenaMatchInfoItems,
      publicSharePanel,
      playerStatus: arenaPlayerStatus,
      playerMetrics: arenaPlayerMetrics,
      metricLabel: arenaMetricLabel,
      resultSong: arenaResultSong,
      resultPlayers: arenaResultPlayers,
      durationLabel: arenaFinalDurationLabel,
      finalResultPlayers: arenaFinalResultPlayers,
      totalRounds: arenaTotalRounds,
      allPlayers: arenaPlayers,
      selectedByName: arenaCurrentRoundPickerName,
      onToggleReady: onPrimaryRoomAction,
    });

    return <RoomArenaPresentational {...controlledProps} {...ratingNotice} unlockSummary={roomUnlockSummary} playingContent={playingContent} lobbyActions={lobbyActions} />;
  })();

  const roomContent = <>
      {roomSurface}

      {autoRematchPanelVisible ? (
        <div className="gp-bottom-overlay pointer-events-none fixed bottom-4 left-0 right-0 z-[145] px-4 md:left-auto md:right-4 md:w-[min(460px,calc(100vw-2rem))]">
          <div className="pointer-events-auto rounded-2xl border border-cyan-500/30 bg-[#0d1820]/95 p-4 shadow-[0_16px_48px_rgba(0,0,0,0.45)] backdrop-blur-xs">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <p className="text-[10px] font-black uppercase tracking-[0.25em] text-cyan-300">{t("lobby.autoRematch")}</p>
                <p className="text-sm font-bold text-white">
                  {autoRematchActive
                    ? t("match.nextMatchIn", { seconds: autoRematchCountdownSeconds ?? AUTO_REMATCH_RESULT_SECONDS })
                    : describeAutoRematchBlockReason(snapshot.auto_rematch_block_reason)}
                </p>
                {meOptedOut ? (
                  <p className="text-xs font-semibold text-amber-300">{t("match.sittingOut")}</p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => roomStore.stopAutoRematch()}
                  disabled={!isHost || snapshot.auto_rematch_cancelled === true}
                  className={`rounded-xl border px-3 py-2 text-xs font-black uppercase tracking-[0.15em] transition-all ${
                    !isHost || snapshot.auto_rematch_cancelled === true
                      ? "cursor-not-allowed border-white/10 bg-black/20 text-gray-500"
                      : "border-red-400/50 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                  }`}
                >
                  {t("match.stopAutoRematch")}
                </button>
                <button
                  type="button"
                  onClick={() => roomStore.optOutNextMatch()}
                  disabled={me === null || meOptedOut || snapshot.auto_rematch_cancelled === true}
                  className={`rounded-xl border px-3 py-2 text-xs font-black uppercase tracking-[0.15em] transition-all ${
                    me === null || meOptedOut || snapshot.auto_rematch_cancelled === true
                      ? "cursor-not-allowed border-white/10 bg-black/20 text-gray-500"
                      : "border-amber-400/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25"
                  }`}
                >
                  {t("match.sitOut")}
                </button>
                <button
                  type="button"
                  onClick={requestLeaveRoom}
                  className="rounded-xl border border-white/20 bg-black/20 px-3 py-2 text-xs font-black uppercase tracking-[0.15em] text-gray-200 transition-all hover:border-white/35 hover:bg-white/10"
                >
                  {t("match.leave")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {!roomAudioVisible && snapshot.room_state !== "CLOSED" ? (
        <div className="fixed right-4 bottom-4 z-[140]"><RoomLanguageSettings /></div>
      ) : null}

      {roomAudioVisible ? (
        <div className={`pointer-events-none ${roomAudioAnchorClass}`}>
          <div className="pointer-events-auto relative flex items-center justify-end gap-2">
            <RoomLanguageSettings />
            <button
              type="button"
              onClick={() => setShowRoomAudioMenu((current) => !current)}
              className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#111112]/90 px-3 py-2 text-[11px] font-black uppercase tracking-[0.2em] text-gray-200 shadow-[0_12px_24px_rgba(0,0,0,0.45)] backdrop-blur-xs transition-all hover:border-cyan-400/40 hover:text-cyan-200"
            >
              <Volume2 size={14} />
              {t("match.roomAudio")}
            </button>
            {showRoomAudioMenu ? (
              <div className="absolute right-0 top-full mt-2 w-[320px] rounded-2xl border border-white/10 bg-[#161618]/95 p-4 shadow-[0_20px_40px_rgba(0,0,0,0.55)] backdrop-blur-xs">
                <p className="text-[10px] font-black uppercase tracking-[0.3em] text-gray-500">{t("match.soundSettings")}</p>
                <button
                  type="button"
                  onClick={() => {
                    setRoomPresentationSeEnabled((current) => !current);
                  }}
                  className={`mt-3 flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-all ${
                    roomPresentationSeEnabled
                      ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-200"
                      : "border-white/10 bg-black/20 text-gray-300 hover:border-white/30"
                  }`}
                >
                  <div className="space-y-1">
                    <p className="text-sm font-bold">{t("match.roomSoundEffects")}</p>
                    <p className="text-xs font-semibold text-gray-500">
                      {t("match.soundResetNote")}
                    </p>
                  </div>
                  <span className="rounded-md border border-white/20 px-2 py-1 text-[10px] font-black uppercase tracking-[0.2em]">
                    {roomPresentationSeStatusLabel}
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {import.meta.env?.DEV && runtimeConfig.debugUiEnabled ? (
        <button
          type="button"
          onClick={() => setDebugPanelsVisible((visible) => !visible)}
          className="gp-bottom-overlay fixed bottom-6 left-6 z-[170] rounded-full border border-cyan-500/40 bg-[#252526]/95 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-cyan-300 shadow-[0_0_15px_rgba(6,182,212,0.2)] transition-colors hover:bg-cyan-500/10"
        >
          {debugPanelsVisible ? "Hide Debug" : "Show Debug"}
        </button>
      ) : null}

      {runtimeConfig.debugUiEnabled && debugPanelsVisible && snapshot.room_state === "PLAYING" && currentRound ? (
        <div className="gp-bottom-overlay fixed bottom-6 right-6 z-[160] w-[320px]">
          <DebugRoundPanel
            currentRound={currentRound}
            metricValue={metricValue}
            onMetricValueChange={setMetricValue}
            onSubmit={submitManualResult}
            isHost={isHost}
            forceAdvanceDisabled={forceAdvanceDisabled}
            forceAdvanceRemainingSeconds={forceAdvanceRemainingSeconds}
            onForceAdvance={() => roomStore.forceAdvance(currentRound.round_index)}
          />
        </div>
      ) : null}

      {showHostLeaveConfirm && isHost ? (
        <div className="gp-room-overlay fixed inset-0 z-[150] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md">
          <div
            className="w-full max-w-[480px] overflow-hidden rounded-3xl border border-red-500/20 bg-[#1a1a1c] shadow-[0_30px_90px_rgba(0,0,0,0.9)]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="host-leave-confirm-title"
          >
            <div className="p-8 pb-5 text-center">
              <div className="mb-6 inline-flex rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-red-500">
                <AlertTriangle size={32} strokeWidth={2.5} />
              </div>
              <h2 id="host-leave-confirm-title" className="mb-3 text-2xl font-black tracking-tight text-white">{t("match.confirmLeave")}</h2>
              <p className="text-sm font-medium text-gray-400">{t("match.leaveWarning")}</p>
            </div>
            <div className="grid grid-cols-2 gap-4 border-t border-white/5 px-8 py-6">
              <RoomPadButton
                target="stay"
                type="button"
                onClick={() => setShowHostLeaveConfirm(false)}
                className="rounded-2xl bg-white/5 py-4 font-bold text-gray-300 transition-all hover:bg-white/10"
              >
                {t("common.cancel")}
              </RoomPadButton>
              <RoomPadButton
                target="confirm-leave"
                type="button"
                onClick={confirmLeaveRoom}
                className="rounded-2xl bg-red-500 py-4 font-black text-black transition-all hover:bg-red-400"
              >
                {t("match.leaveRoom")}
              </RoomPadButton>
            </div>
          </div>
        </div>
      ) : null}

      {import.meta.env?.DEV && runtimeConfig.debugUiEnabled && debugPanelsVisible ? (
        <section className="space-y-4">
          <DebugSection title="Debug Actions">
            <div className="space-y-5">
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Manual RESULT_SUBMIT</p>
                {currentRound ? (
                  <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-end">
                    <label className="flex-1 space-y-2 text-sm font-bold text-gray-300">
                      <span>Metric value</span>
                      <input type="number" min={0} value={metricValue} onChange={(event) => setMetricValue(event.currentTarget.value)} className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white outline-hidden" />
                    </label>
                    <button type="button" onClick={submitManualResult} className="rounded-2xl bg-cyan-500 px-5 py-3 text-sm font-black uppercase tracking-[0.25em] text-black transition-all hover:bg-cyan-400">Submit</button>
                  </div>
                ) : (
                  <p className="mt-3 text-sm font-bold text-gray-500">No active round.</p>
                )}
              </div>
              <DebugInjectionPanel />
            </div>
          </DebugSection>

          <DebugSection title={t("settings.settingsSupport")}>
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Connection</p>
                <p className={`mt-3 text-xl font-black italic tracking-tight ${getConnectionTone(connectionStatus)}`}>{connectionStatus}</p>
                <p className="mt-2 text-sm font-bold text-gray-400">{connectionDetail}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Voice</p>
                <p className={`mt-3 text-xl font-black italic tracking-tight ${getVoiceTone(voicePhase)}`}>{voicePhase}</p>
                <p className="mt-2 text-sm font-bold text-gray-400">{soundEnabledLabel}</p>
                <p className="mt-2 text-sm font-bold text-gray-500">{voiceDetail}</p>
                <p className="mt-2 text-xs font-bold text-gray-500">Pending cues: {voicePendingCues} / Updated: {formatDateTime(voiceLastUpdatedAt)}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4 xl:col-span-2">
                <p className="text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Song Unlock Filter (START MATCH Fixed)</p>
                <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">
                    Fixed: {snapshot.match_song_unlock_filter === null ? "NO" : "YES"}
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">
                    BIT: {snapshot.match_song_unlock_filter?.include_bit ? "ON" : "OFF"}
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">
                    DJP: {snapshot.match_song_unlock_filter?.include_djp ? "ON" : "OFF"}
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">
                    LEGGENDARIA: {snapshot.match_song_unlock_filter?.include_leggendaria ? "ON" : "OFF"}
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">
                    Common Packs:{" "}
                    {snapshot.match_song_unlock_filter?.common_pack_ids.length
                      ? snapshot.match_song_unlock_filter.common_pack_ids.join(", ")
                      : "-"}
                  </div>
                </div>
                <div className="mt-3 space-y-2">
                  {snapshot.players.map((player) => (
                    <div
                      key={player.player_id}
                      className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-bold text-gray-300"
                    >
                      {player.display_name}: BIT{" "}
                      {player.song_unlocks?.bit_unlocked ? "ON" : "OFF"} / DJP{" "}
                      {player.song_unlocks?.djp_unlocked ? "ON" : "OFF"} / LEGG{" "}
                      {player.song_unlocks?.allow_leggendaria ? "ON" : "OFF"} / PACKS{" "}
                      {player.song_unlocks?.owned_pack_ids.length
                        ? player.song_unlocks.owned_pack_ids.join(", ")
                        : "-"}
                    </div>
                  ))}
                </div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4 xl:col-span-2">
                <p className="text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Local Archive</p>
                <p className={`mt-3 text-xl font-black italic tracking-tight ${getArchiveTone(archiveStatus)}`}>{archiveStatus}</p>
                <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">Storage: {archiveStorage}</div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">Save Count: {archiveSaveCount}</div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">Last Saved: {formatDateTime(archiveLastSavedAt)}</div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm font-bold text-gray-300">Latest State: {archiveLatest?.latest_snapshot.room_state ?? "-"}</div>
                </div>
                {archivePath ? <p className="mt-3 break-all font-mono text-xs text-gray-500">{archivePath}</p> : null}
                {!archivePath && archiveStorageKey ? <p className="mt-3 break-all font-mono text-xs text-gray-500">{archiveStorageKey}</p> : null}
                {archiveLastError ? <p className="mt-3 text-sm font-bold text-red-300">{archiveLastError}</p> : null}
              </div>
            </div>
          </DebugSection>

          <DebugSection title="Raw Payloads">
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="mb-3 text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Room Snapshot</p>
                <pre className="max-h-[420px] overflow-auto text-xs text-gray-300 custom-scrollbar">{stringifyJson(snapshot)}</pre>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
                <p className="mb-3 text-[10px] font-black uppercase tracking-[0.35em] text-gray-500">Result Ready</p>
                <pre className="max-h-[420px] overflow-auto text-xs text-gray-300 custom-scrollbar">{stringifyJson(resultReady)}</pre>
              </div>
            </div>
          </DebugSection>

          <DebugSection title="Events">
            {eventLog.length === 0 ? (
              <p className="text-sm font-bold text-gray-500">No server events yet.</p>
            ) : (
              <ul className="space-y-2 text-sm font-medium text-gray-300">
                {eventLog.map((entry, index) => (
                  <li key={`${entry}-${index}`} className="rounded-xl border border-white/10 bg-black/20 px-4 py-3 font-mono text-xs">
                    {entry}
                  </li>
                ))}
              </ul>
            )}
          </DebugSection>
        </section>
      ) : null}
  </>;
  return (
    <section id="visual-capture-root" className="flex h-full min-h-0 w-full flex-col text-white font-sans">
      <RoomReconnectBanner />
      {gamepadEnabled ? (
        <RoomGamepad
          bindings={gamepadBindings}
          requestedDeviceId={gamepadDeviceId}
          roomScope={JSON.stringify([snapshot.room_id, snapshot.generation, snapshot.current_match_id, activePlayerId])}
          playing={snapshot.room_state === "PLAYING"}
          phase={padPhase}
          dialog={showHostLeaveConfirm && isHost}
          blocked={errorDialog !== null}
          canRematch={canPadRematch}
          isHost={isHost}
          primaryDisabled={primaryDisabled}
          skipRound={skipRound}
          picker={{ card: cursorPicker.card, selectedCandidate: cursorPicker.selectedCandidate,
            refreshing: cursorPicker.refreshing, canSubmit: canSubmitPick }}
          onPickInput={cursorPicker.onGamepad}
          onChatInput={input => quickChatPadRef.current?.receive(input)}
          onTarget={onPadTarget}
          onSkip={onPadSkip}
        >
          {roomContent}
        </RoomGamepad>
      ) : roomContent}
    </section>
  );
}
