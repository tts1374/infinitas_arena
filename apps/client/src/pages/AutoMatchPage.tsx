import { translate, useText, type MessageKey } from "../i18n";
import { httpFailure } from "../i18n/notices";
import {
  MATCHMAKING_ARENA_MAX_PLAYERS,
  MATCHMAKING_ARENA_MIN_PLAYERS,
  MATCHMAKING_INITIAL_RATING_RANGE,
  PLAY_STYLES,
  WIN_METRICS,
  type MatchmakingQueueTicket,
  type Mode,
  type PlayStyle,
  type WinMetric,
} from "@infinitas/shared";
import { Activity, CheckCircle2, ChevronRight, Radar, Settings2, Swords, UserRound, Users, X, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppView } from "../components/AppSidebar";
import { getCurrentRating } from "../features/stats/stats";
import { canApplyWaitingCountPollResult, resolveWaitingCountPollValue } from "./auto-match-waiting-count-polling";
import {
  cancelMatchmakingQueueTicket,
  enqueueMatchmakingQueue,
  getMatchmakingQueueTicket,
  getMatchmakingWaitingCount,
} from "../services/worker-api-client";
import { roomStore, useRoomStore } from "../stores/room-store";
import { useStatsArchiveStore } from "../services/stats-archive";
import { isRoomEntryReady, useSettingsStore } from "../stores/settings-store";

interface AutoMatchProps {
  onNavigate: (screen: AppView) => void;
}

type MatchState = "CONFIG" | "IN_QUEUE" | "MATCH_FOUND";

const queueFailureMessages = {
  enqueue: "autoMatch.startFailed",
  poll: "autoMatch.checkFailed",
  cancel: "autoMatch.cancelFailed",
} as const;

interface QueueFailure {
  action: keyof typeof queueFailureMessages;
  messageKey?: MessageKey;
  detail?: string;
}

function describeQueueFailure(action: QueueFailure["action"], error: unknown): QueueFailure {
  return { action, ...httpFailure(error, queueFailureMessages[action]) };
}

export function AutoMatchFailureNotice({ failure }: { failure: QueueFailure }) {
  const t = useText();
  return (
    <div className="mt-4 w-full max-w-3xl rounded-xl border border-rose-400/30 bg-rose-950/30 px-4 py-3 text-sm text-rose-100">
      <p role="alert" className="font-semibold">{t(failure.messageKey ?? queueFailureMessages[failure.action])}</p>
      {failure.detail?.trim() ? (
        <details className="mt-2 text-xs text-gray-300">
          <summary className="cursor-pointer">{t("glossary.technicalDetails")}</summary>
          <p className="mt-2 whitespace-pre-wrap wrap-break-word">{failure.detail}</p>
        </details>
      ) : null}
    </div>
  );
}

const QUEUE_POLL_INTERVAL_MS = 2_000;
const WAITING_COUNT_POLL_INTERVAL_MS = 5_000;
const CANCEL_TOAST_HIDE_DELAY_MS = 3_000;
const AUTO_MATCH_PHASE1_MODES: Mode[] = ["ARENA", "BPL4"];
const winMetricLabels: Record<WinMetric, string> = {
  SCORE: "EX SCORE",
  MISSCOUNT: "BP",
};

function getModeDescription(mode: Mode): string {
  if (mode === "ARENA") {
    return translate("autoMatch.arenaDescription");
  }
  if (mode === "BPL4") {
    return translate("autoMatch.bplExDescription");
  }
  return translate("autoMatch.bplBpDescription");
}

function getModeCardLabel(mode: Mode): string {
  if (mode === "BPL4") {
    return "BPL(4 STAGE)";
  }
  return mode;
}

function getQueuedPlayersLabel(mode: Mode): string {
  return mode === "ARENA"
    ? `${MATCHMAKING_ARENA_MIN_PLAYERS}-${MATCHMAKING_ARENA_MAX_PLAYERS}`
    : "2";
}

function formatCurrentRating(value: number | null): string {
  return value === null ? "--" : String(Math.round(value));
}

function formatQueueSeconds(elapsedSeconds: number): string {
  const minutes = Math.floor(elapsedSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (elapsedSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export function AutoMatchPage({ onNavigate }: AutoMatchProps) {
  const t = useText();
  const savedSettings = useSettingsStore((state) => state.saved);
  const statsArchive = useStatsArchiveStore((state) => state.archive);
  const roomConnectionStatus = useRoomStore((state) => state.connectionStatus);
  const roomSnapshot = useRoomStore((state) => state.snapshot);
  const roomEntryReady = isRoomEntryReady(savedSettings);
  const roomEntryRequiredMessage = t("autoMatch.setupNeeded");

  const [matchState, setMatchState] = useState<MatchState>("CONFIG");
  const [mode, setMode] = useState<Mode>("ARENA");
  const [playStyle, setPlayStyle] = useState<PlayStyle>("SP");
  const [winMetric, setWinMetric] = useState<WinMetric>("SCORE");
  const [ticket, setTicket] = useState<MatchmakingQueueTicket | null>(null);
  const [waitingCount, setWaitingCount] = useState<number | null>(null);
  const [queueTimeSeconds, setQueueTimeSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<MessageKey | QueueFailure | null>(null);
  const [displayedPlayers, setDisplayedPlayers] = useState(1);
  const [playerIncreasePulse, setPlayerIncreasePulse] = useState(false);
  const previousFoundPlayersRef = useRef(1);
  const waitingCountRequestIdRef = useRef(0);
  const statusMessageTimerIdRef = useRef<number | null>(null);

  const currentRating = getCurrentRating(statsArchive, mode === "ARENA" ? "ARENA" : "BPL", playStyle);
  const estimatedRating = currentRating ?? 1500;
  const ticketId = ticket?.ticket_id ?? null;
  const currentTolerance = ticket?.current_tolerance ?? MATCHMAKING_INITIAL_RATING_RANGE;
  const queuedPlayersLabel = getQueuedPlayersLabel(mode);
  const queuePlayerLimit = mode === "ARENA" ? MATCHMAKING_ARENA_MAX_PLAYERS : 2;
  const foundPlayers = ticket === null
    ? 1
    : ticket.status === "MATCHED"
      ? ticket.matched_player_count ?? 1
      : Math.min(ticket.candidate_count + 1, queuePlayerLimit);

  useEffect(() => {
    if (matchState !== "IN_QUEUE") {
      previousFoundPlayersRef.current = 1;
      setDisplayedPlayers(1);
      setPlayerIncreasePulse(false);
      return;
    }

    let pulseTimerId: number | undefined;
    if (foundPlayers > previousFoundPlayersRef.current) {
      setPlayerIncreasePulse(true);
      pulseTimerId = window.setTimeout(() => {
        setPlayerIncreasePulse(false);
      }, 850);
    }
    previousFoundPlayersRef.current = foundPlayers;
    setDisplayedPlayers(foundPlayers);
    return () => {
      if (pulseTimerId !== undefined) {
        window.clearTimeout(pulseTimerId);
      }
    };
  }, [foundPlayers, matchState]);

  useEffect(() => {
    if (matchState !== "MATCH_FOUND") {
      return;
    }

    if (roomSnapshot !== null || roomConnectionStatus === "CONNECTING" || roomConnectionStatus === "JOINING") {
      return;
    }

    if (roomConnectionStatus !== "ERROR" && roomConnectionStatus !== "CLOSED") {
      return;
    }

    if (ticket?.status !== "MATCHED" || ticket.room_id === null) {
      return;
    }

    setMatchState("IN_QUEUE");
    setStatusMessage("autoMatch.joinRetry");
  }, [matchState, roomConnectionStatus, roomSnapshot, ticket]);

  useEffect(() => {
    return () => {
      if (statusMessageTimerIdRef.current !== null) {
        window.clearTimeout(statusMessageTimerIdRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (matchState !== "CONFIG") {
      setWaitingCount(null);
      return;
    }

    const requestId = waitingCountRequestIdRef.current + 1;
    waitingCountRequestIdRef.current = requestId;
    let disposed = false;
    let timerId: number | null = null;
    setWaitingCount(null);

    const refreshWaitingCount = async (): Promise<void> => {
      try {
        const response = await getMatchmakingWaitingCount(savedSettings.apiBaseUrl, {
          mode,
          play_style: playStyle,
          win_metric: winMetric,
        });
        const nextWaitingCount = resolveWaitingCountPollValue(
          {
            disposed,
            requestId,
            latestRequestId: waitingCountRequestIdRef.current,
          },
          response.waiting_count,
        );
        if (nextWaitingCount !== undefined) {
          setWaitingCount(nextWaitingCount);
        }
      } catch {
        const fallbackWaitingCount = resolveWaitingCountPollValue(
          {
            disposed,
            requestId,
            latestRequestId: waitingCountRequestIdRef.current,
          },
          null,
        );
        if (fallbackWaitingCount !== undefined) {
          setWaitingCount(fallbackWaitingCount);
        }
      } finally {
        if (canApplyWaitingCountPollResult({ disposed, requestId, latestRequestId: waitingCountRequestIdRef.current })) {
          timerId = window.setTimeout(() => {
            void refreshWaitingCount();
          }, WAITING_COUNT_POLL_INTERVAL_MS);
        }
      }
    };

    void refreshWaitingCount();
    return () => {
      disposed = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [matchState, mode, playStyle, winMetric, savedSettings.apiBaseUrl]);

  function connectToMatchedRoom(roomId: string): boolean {
    return roomStore.connect(
      { roomId },
      {
        apiBaseUrl: savedSettings.apiBaseUrl,
        playerId: savedSettings.playerId,
        displayName: savedSettings.displayName,
        source: savedSettings.source,
        bitUnlockEnabled: savedSettings.bitUnlockEnabled,
        djpUnlockEnabled: savedSettings.djpUnlockEnabled,
        allowLeggendaria: savedSettings.allowLeggendaria,
        ownedPackIds: savedSettings.ownedPackIds,
      },
    );
  }

  useEffect(() => {
    if (matchState !== "IN_QUEUE") {
      return;
    }

    const intervalId = window.setInterval(() => {
      setQueueTimeSeconds((current) => current + 1);
    }, 1_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [matchState, ticketId]);

  useEffect(() => {
    if (matchState !== "IN_QUEUE" || ticketId === null) {
      return;
    }

    let disposed = false;

    const pollTicket = async (): Promise<void> => {
      try {
        const nextTicket = await getMatchmakingQueueTicket(savedSettings.apiBaseUrl, ticketId);
        if (disposed) {
          return;
        }

        setTicket(nextTicket);
        if (nextTicket.status === "MATCHED" && nextTicket.room_id !== null) {
          setMatchState("MATCH_FOUND");
          setStatusMessage(null);
          const connected = connectToMatchedRoom(nextTicket.room_id);
          if (!connected) {
            setMatchState("IN_QUEUE");
            setStatusMessage("autoMatch.joinRetry");
          }
          return;
        }
        if (nextTicket.status === "CANCELLED") {
          setMatchState("CONFIG");
          setQueueTimeSeconds(0);
          setTicket(null);
          setStatusMessage("autoMatch.wasCancelled");
        }
      } catch (error) {
        if (disposed) {
          return;
        }
        setMatchState("CONFIG");
        setQueueTimeSeconds(0);
        setTicket(null);
        setStatusMessage(describeQueueFailure("poll", error));
      }
    };

    void pollTicket();
    const intervalId = window.setInterval(() => {
      void pollTicket();
    }, QUEUE_POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, [matchState, ticketId, savedSettings.apiBaseUrl]);

  async function handleStartQueue(): Promise<void> {
    if (busy || !roomEntryReady) {
      return;
    }

    setBusy(true);
    setStatusMessage(null);
    setQueueTimeSeconds(0);

    try {
      const nextTicket = await enqueueMatchmakingQueue(savedSettings.apiBaseUrl, {
        mode,
        play_style: playStyle,
        win_metric: winMetric,
        rating: Math.max(0, Math.trunc(estimatedRating)),
        player_id: savedSettings.playerId,
        display_name: savedSettings.displayName.trim(),
      });

      setTicket(nextTicket);
      if (nextTicket.status === "MATCHED" && nextTicket.room_id !== null) {
        setMatchState("MATCH_FOUND");
        setStatusMessage(null);
        const connected = connectToMatchedRoom(nextTicket.room_id);
        if (!connected) {
          setMatchState("IN_QUEUE");
          setStatusMessage("autoMatch.joinRetry");
        }
      } else {
        setMatchState("IN_QUEUE");
      }
    } catch (error) {
      setMatchState("CONFIG");
      setStatusMessage(describeQueueFailure("enqueue", error));
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelQueue(): Promise<void> {
    const currentTicketId = ticket?.ticket_id;

    if (!currentTicketId || busy) {
      return;
    }

    setBusy(true);
    setStatusMessage((current) => typeof current === "string" ? current : null);
    try {
      await cancelMatchmakingQueueTicket(savedSettings.apiBaseUrl, currentTicketId);
      setMatchState("CONFIG");
      setQueueTimeSeconds(0);
      setTicket(null);
      const message = "autoMatch.cancelled";
      setStatusMessage(message);
      if (statusMessageTimerIdRef.current !== null) {
        window.clearTimeout(statusMessageTimerIdRef.current);
      }
      statusMessageTimerIdRef.current = window.setTimeout(() => {
        setStatusMessage((current) => (current === message ? null : current));
        statusMessageTimerIdRef.current = null;
      }, CANCEL_TOAST_HIDE_DELAY_MS);
    } catch (error) {
      setStatusMessage(describeQueueFailure("cancel", error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full w-full overflow-hidden rounded-2xl border border-white/5 bg-[#0a0a0f] font-sans text-white">
      <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,#312e8133,#0a0a0f,#0a0a0f)]" />
        <div className="absolute left-0 top-0 h-[1px] w-full bg-linear-to-r/srgb from-transparent via-cyan-500/50 to-transparent opacity-50" />

        <header className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-4 pb-6 pt-6 sm:px-12 sm:pt-12">
          <div>
            <h1 className="flex items-center gap-3 text-3xl font-black tracking-tight sm:gap-4 sm:text-4xl">
              <Zap className="shrink-0 text-cyan-400" size={32} />
              {t("lobby.autoMatch")}
            </h1>
            <p className="mt-2 font-medium tracking-wide text-gray-400">
              {t("autoMatch.system")}
            </p>
          </div>
          {matchState === "CONFIG" ? (
            <button
              type="button"
              onClick={() => onNavigate("lobby")}
              aria-label={t("common.backToLobby")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/5 transition-all hover:bg-white/10"
            >
              <X size={20} className="text-gray-400" />
            </button>
          ) : null}
        </header>

        <div className="relative z-10 flex flex-1 shrink-0 flex-col items-center justify-center p-4 sm:p-8">
          {matchState === "CONFIG" ? (
            <div className="grid w-full max-w-5xl animate-in items-start gap-4 fade-in slide-in-from-bottom-8 duration-500 lg:grid-cols-[minmax(0,1fr)_minmax(0,42%)] lg:gap-8">
              <div className="rounded-3xl border border-white/5 bg-[#15151a] p-4 shadow-2xl sm:p-8">
                <h2 className="mb-4 flex items-center gap-3 text-xl font-bold text-white/90 sm:mb-8">
                  <Settings2 className="text-cyan-400" /> {t("autoMatch.options")}
                </h2>

                  <div className="space-y-6 sm:space-y-8">
                    <div>
                      <label className="mb-3 block text-xs font-black uppercase tracking-widest text-gray-500">{t("lobby.mode")}</label>
                      <div className="grid grid-cols-2 gap-4">
                      {AUTO_MATCH_PHASE1_MODES.map((candidateMode) => (
                        <button
                          type="button"
                          key={candidateMode}
                          onClick={() => setMode(candidateMode)}
                          className={`rounded-2xl border p-4 text-left transition-all ${
                            mode === candidateMode
                              ? "border-indigo-500 bg-linear-to-br/srgb from-indigo-600/20 to-purple-600/20 text-white shadow-[0_0_20px_rgba(99,102,241,0.2)]"
                              : "border-white/5 bg-white/[0.02] text-gray-400 hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className={`mb-3 flex h-10 w-10 items-center justify-center rounded-xl ${mode === candidateMode ? "bg-indigo-500/20 text-indigo-400" : "bg-white/5"}`}>
                            {candidateMode === "ARENA" ? <Users size={20} /> : <Swords size={20} />}
                          </div>
                          <div className="text-lg font-bold">{getModeCardLabel(candidateMode)}</div>
                          <div className="mt-1 text-[10px] font-medium opacity-60">
                            {getModeDescription(candidateMode)}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 sm:gap-8">
                    <div>
                      <label className="mb-3 block text-xs font-black uppercase tracking-widest text-gray-500">{t("lobby.playStyle")}</label>
                      <div className="flex rounded-xl bg-black/40 p-1">
                        {PLAY_STYLES.map((candidatePlayStyle) => (
                          <button
                            type="button"
                            key={candidatePlayStyle}
                            onClick={() => setPlayStyle(candidatePlayStyle)}
                            className={`flex-1 rounded-lg py-2 text-sm font-bold transition-all ${
                              playStyle === candidatePlayStyle
                                ? "bg-[#2d2d30] text-cyan-400 shadow-md"
                                : "text-gray-500 hover:text-gray-300"
                            }`}
                          >
                            {candidatePlayStyle}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="mb-3 block text-xs font-black uppercase tracking-widest text-gray-500">{t("lobby.winMetric")}</label>
                      <div className="flex rounded-xl bg-black/40 p-1">
                        {WIN_METRICS.map((candidateMetric) => (
                          <button
                            type="button"
                            key={candidateMetric}
                            onClick={() => setWinMetric(candidateMetric)}
                            className={`flex-1 rounded-lg py-2 text-sm font-bold transition-all ${
                              winMetric === candidateMetric
                                ? "bg-[#2d2d30] text-purple-400 shadow-md"
                                : "text-gray-500 hover:text-gray-300"
                            }`}
                          >
                            {winMetricLabels[candidateMetric]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-4 sm:gap-6">
                <div className="bg-[#15151a] border border-white/5 rounded-3xl p-4 sm:p-6 shadow-xl relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-500/10 blur-3xl rounded-full" />
                  <h3 className="text-sm font-bold text-gray-400 mb-6 flex items-center gap-2">
                    <Activity size={16} /> {t("autoMatch.playerStatus")}
                  </h3>
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <div className="text-[10px] text-gray-500 font-black uppercase mb-1">{t("stats.currentRating")}</div>
                        <div className="text-4xl font-black text-transparent bg-clip-text bg-linear-to-r/srgb from-cyan-400 to-blue-500">
                          {formatCurrentRating(currentRating)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-gray-500 font-black uppercase mb-1">{t("autoMatch.waitingPlayers")}</div>
                        <div className="text-4xl font-black text-transparent bg-clip-text bg-linear-to-r/srgb from-yellow-400 to-orange-500">
                          {t("autoMatch.waitingCount", { count: waitingCount ?? "—" })}
                        </div>
                      </div>
                    </div>
                    <div className="pt-4 border-t border-white/5">
                      <div className="text-[10px] text-gray-500 font-black uppercase mb-2">{t("autoMatch.searchConditions")}</div>
                      <ul className="text-sm font-semibold space-y-2">
                        <li className="flex justify-between gap-2">
                          <span className="text-gray-400">{t("autoMatch.ratingRange")}</span>
                          <span className="text-right text-cyan-400">{t("autoMatch.ratingExpands", { range: MATCHMAKING_INITIAL_RATING_RANGE })}</span>
                        </li>
                        <li className="flex justify-between">
                          <span className="text-gray-400">{t("match.players")}</span>
                          <span className="text-white">{queuedPlayersLabel}</span>
                        </li>
                        <li className="flex justify-between">
                          <span className="text-gray-400">{t("eventRoom.metric")}</span>
                          <span className="text-white">{winMetricLabels[winMetric]}</span>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>

                {!roomEntryReady ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-200">
                    <p className="text-sm font-bold">{roomEntryRequiredMessage}</p>
                    <button
                      type="button"
                      onClick={() => onNavigate("settings")}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-black transition-colors hover:bg-amber-400"
                    >
                      {t("common.openBasicSettings")} <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                ) : null}
                <button
                  type="button"
                  disabled={busy || !roomEntryReady}
                  onClick={() => {
                    void handleStartQueue();
                  }}
                  className={`w-full h-14 sm:h-[84px] text-black font-black text-xl rounded-3xl shadow-[0_15px_40px_rgba(6,182,212,0.3)] transition-all flex items-center justify-center ${
                    busy || !roomEntryReady
                      ? "cursor-not-allowed bg-gray-800 text-gray-500 shadow-none"
                      : "bg-linear-to-r/srgb from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 hover:shadow-[0_20px_50px_rgba(6,182,212,0.5)] active:scale-95"
                  }`}
                >
                  {t("autoMatch.start")}
                </button>
              </div>
            </div>
          ) : null}

          {matchState === "IN_QUEUE" ? (
            <div className="flex w-full max-w-2xl animate-in zoom-in-95 flex-col items-center justify-center duration-500">
              <div className="relative mb-10 flex h-64 w-64 items-center justify-center">
                <div className="absolute inset-0 animate-[spin_20s_linear_infinite] rounded-full border border-cyan-500/20 border-dashed" />
                <div className="absolute inset-4 rounded-full border border-cyan-500/40 opacity-50" />
                <div className="absolute inset-12 rounded-full border border-purple-500/40 opacity-30" />
                <div className="absolute left-0 top-1/2 h-[2px] w-1/2 -translate-y-1/2 origin-right animate-[spin_3s_linear_infinite] bg-linear-to-r/srgb from-transparent to-cyan-400" />
                <div className="relative z-10 flex h-24 w-24 items-center justify-center rounded-full border border-cyan-500/50 bg-black/50 shadow-[0_0_30px_rgba(6,182,212,0.5)] backdrop-blur-sm">
                  <Radar className="h-10 w-10 text-cyan-400" />
                </div>
                {[
                  "absolute right-10 top-5",
                  "absolute bottom-8 left-10",
                  "absolute left-4 top-1/2 -translate-y-1/2",
                ].map((positionClass, index) => {
                  const active = displayedPlayers > index + 1;
                  return (
                    <div
                      key={positionClass}
                      className={`${positionClass} flex h-8 w-8 items-center justify-center rounded-full border border-yellow-400/40 bg-yellow-400/10 text-yellow-300 shadow-[0_0_12px_rgba(250,204,21,0.2)] transition-all duration-300 ${
                        active ? "scale-100 opacity-100" : "scale-75 opacity-0"
                      } ${playerIncreasePulse && active ? "animate-pulse" : ""}`}
                    >
                      <UserRound size={15} strokeWidth={2.5} />
                    </div>
                  );
                })}
              </div>

              <div className="mb-8 space-y-4 text-center">
                <h2 className="flex flex-col items-center gap-2 text-3xl font-black uppercase tracking-widest text-white">
                  {t("autoMatch.searching")}
                  <span className="flex gap-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500" style={{ animationDelay: "0.2s" }} />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500" style={{ animationDelay: "0.4s" }} />
                  </span>
                </h2>
                <div className="flex justify-center gap-6 font-mono text-sm text-gray-400">
                  <div className="flex flex-col items-center">
                    <span className="mb-1 text-[10px] text-gray-600">{t("autoMatch.elapsed")}</span>
                    <span className="text-xl text-cyan-400">{formatQueueSeconds(queueTimeSeconds)}</span>
                  </div>
                  <div className="h-10 w-px bg-white/10" />
                  <div className="flex flex-col items-center">
                    <span className="mb-1 text-[10px] text-gray-400">{t("autoMatch.ratingRange")}</span>
                    <span className="text-xl font-bold text-purple-400 transition-all duration-500">
                      ±{currentTolerance}
                    </span>
                  </div>
                  <div className="h-10 w-px bg-white/10" />
                  <div className="flex flex-col items-center">
                    <span className="mb-1 text-[10px] text-gray-600">{t("match.players")}</span>
                    <span className={`text-xl font-bold text-yellow-400 transition-all duration-500 ${playerIncreasePulse ? "scale-110" : "scale-100"}`}>
                      {displayedPlayers} / {queuePlayerLimit}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  void handleCancelQueue();
                }}
                className="rounded-full border border-red-500/50 bg-transparent px-8 py-3 text-sm font-bold text-red-400 transition-all hover:bg-red-500/10"
              >
                {t("common.cancel")}
              </button>
            </div>
          ) : null}

          {matchState === "MATCH_FOUND" ? (
            <div className="flex animate-in zoom-in-110 flex-col items-center justify-center duration-700">
              <div className="mb-8 flex h-40 w-40 animate-bounce items-center justify-center rounded-full bg-linear-to-br/srgb from-green-400 to-emerald-600 shadow-[0_0_80px_rgba(52,211,153,0.6)] transition-all">
                <CheckCircle2 className="h-20 w-20 text-white" />
              </div>
              <h2 className="mb-4 text-5xl font-black italic tracking-tighter text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.5)]">
                {t("autoMatch.found")}
              </h2>
              <p className="mb-2 font-bold text-gray-300">{t("autoMatch.opponentFound")}</p>
              <div className="flex animate-pulse items-center gap-2 text-sm font-bold text-cyan-400">
                {t("autoMatch.joiningAutomatically")} <ChevronRight size={16} />
              </div>
            </div>
          ) : null}

          {statusMessage && typeof statusMessage !== "string" ? (
            <AutoMatchFailureNotice key={statusMessage.action} failure={statusMessage} />
          ) : null}
          {typeof statusMessage === "string" ? (
            <div className="absolute bottom-8 left-1/2 w-full max-w-3xl -translate-x-1/2 px-4">
              <div className="rounded-xl border border-white/10 bg-black/70 px-4 py-3 text-sm font-semibold text-gray-100 backdrop-blur-sm">
                {t(statusMessage)}
              </div>
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
