import { useText } from "../i18n";
import { RoomLanguageSettings } from "../features/settings/LanguageSettingsSection";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EVENT_LIVE_SCORE_EXPIRY_MS, type ChartSearchEntry, type EventParticipantState } from "@infinitas/shared";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, CircleAlert, Flag, History, Info, ListMusic, Radio, Settings2, Shield, Trophy, UserRoundMinus, Users, WifiOff, X } from "lucide-react";
import { eventRoomStore, useEventRoomStore, type EventRoomStoreState } from "../stores/event-room-store";
import { useSettingsStore } from "../stores/settings-store";
import { useSourceStore } from "../stores/source-store";
import { displayEventName } from "../features/event/event-name";
import { EventRoundsReview, EventRoundResults } from "../features/event/EventFinalReview";
import { BoardGrid } from "../features/event/EventBoard";
import { EventRoomTrackRow, EventRoundBoard, EventTotalBoard, eventTrackHeading } from "../features/event/EventRoomBoard";
import { EventHostInvite, shouldShowEventHostInvite } from "../features/event/EventHostInvite";
import { EventChartPicker } from "../features/event/EventChartPicker";
import { EventConfirmDialog, type EventConfirmation } from "../features/event/EventConfirmDialog";
import { OverlayLobbyShortcut } from "../features/overlay/OverlayControls";
import { buildEventLiveScoreStage, eventLiveGap, eventLiveRank, eventLiveTime } from "../features/event/event-live-score-stage";
import {
  describeEventRoomError, eventChartLabel, eventMetricLabel, eventEndReasonLabel, eventRoundHeading, eventRoundNumber,
  eventTypeLabel, hostDisconnectSeconds, participantStatusLabel, participationSummary, startRoundBlockReason,
} from "../features/event/event-presentation";
import { getDifficultyBadgeClass, getDifficultyBadgeLabel } from "../features/room/presentation-shared";
import { canUseEventUiAction, type EventUiAction } from "../services/event-action-policy";
import { liveScoreAt, liveScoreDeadline } from "../services/live-score-timeline";

const buttonOutline = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[9px] border px-[13px] text-xs font-extrabold disabled:cursor-not-allowed disabled:opacity-40";
const secondaryButton = `${buttonOutline} border-white/[0.12] bg-white/[0.045] text-zinc-200 hover:bg-white/10`;
const primaryButton = "event-dock-primary inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-linear-to-br/srgb from-cyan-400 to-cyan-500 px-[22px] text-[13.5px] font-black tracking-wide text-[#051318] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-[0.38]";
const railPanel = "min-w-0 rounded-xl border border-white/[0.07] bg-[#1c1f26] px-[13px] py-3";
const railHeading = "mb-2.5 flex items-center gap-[7px] text-[11px] font-black tracking-[0.07em] text-[#a1a9b8]";
const manageButton = `${buttonOutline} w-full`;
const warningButton = "border-amber-400/[0.34] bg-amber-500/[0.08] text-amber-200 hover:bg-amber-500/15";
const dangerButton = "border-red-400/[0.34] bg-red-500/[0.12] text-red-200 hover:bg-red-500/20";
const metaPill = "inline-flex min-w-0 items-center gap-[5px] rounded-md border px-[9px] py-[3px] text-[11px] font-extrabold leading-tight tabular-nums";
const neutralMetaPill = `${metaPill} border-white/[0.07] bg-white/5 text-[#a1a9b8]`;
const sourceStatusLabel = { IDLE: "eventRoom.checkingConnection", CONNECTING: "eventRoom.checkingConnection", RUNNING: "eventRoom.connected", ERROR: "eventRoom.checkConnection", UNAVAILABLE: "eventRoom.connectInDesktop" } as const;
const connectionBadge = {
  CONNECTED: { label: "eventRoom.connected", dot: "bg-emerald-400" },
  DISCONNECTED: { label: "eventRoom.disconnected", dot: "bg-amber-400" },
  LEFT: { label: "eventRoom.left", dot: "bg-zinc-500" },
  KICKED: { label: "eventRoom.removed", dot: "bg-red-400" },
} as const satisfies Record<EventParticipantState["connection_state"], { label: string; dot: string }>;

type ConfirmationRequest = EventConfirmation & {
  action: EventUiAction;
  send: () => boolean;
  scope: string;
};

function StatusPill({ children, tone }: { children: ReactNode; tone: "submitted" | "pending" | "eligible" | "neutral" }) {
  const color = {
    submitted: "bg-emerald-400/[0.14] text-emerald-300",
    pending: "bg-amber-500/[0.14] text-amber-200",
    eligible: "bg-cyan-400/[0.12] text-cyan-200",
    neutral: "bg-white/[0.06] text-[#a1a9b8]",
  }[tone];
  return <span className={`rounded-[5px] px-1.5 py-0.5 text-[9.5px] font-extrabold leading-tight sm:text-[10.5px] ${color}`}>{children}</span>;
}

function Troubleshooting({ details }: { details: string }) {
  const t = useText();
  return (
    <details className="mt-1.5">
      <summary className="w-fit cursor-pointer text-[11.5px] font-bold underline-offset-2 hover:underline">{t("glossary.technicalDetails")}</summary>
      <p className="mt-1.5 whitespace-pre-wrap wrap-break-word rounded-lg border border-white/[0.08] bg-black/35 px-2.5 py-2 font-mono text-[11px] [overflow-wrap:anywhere]">{details}</p>
    </details>
  );
}

function SourceWarning({ details, canSkip, className }: { details: string; canSkip: boolean; className: string }) {
  const t = useText();
  return <section className={`${className} ${railPanel} border-amber-400/35 text-amber-200`}>
    <h2 role="alert" className="flex items-center gap-1.5 text-xs font-black"><CircleAlert size={15} aria-hidden="true" />{t("eventRoom.trackerUnavailable")}</h2>
    <p className="mt-1 text-xs leading-snug">{t("eventRoom.checkTracker")}{canSkip ? t("eventRoom.skipIfNoSubmission") : ""}</p>
    <Troubleshooting details={details} />
  </section>;
}

function RoomError({ guidance, details, onClose }: { guidance: string; details: string; onClose?: () => void }) {
  const t = useText();
  return (
    <section className="flex shrink-0 items-start gap-[11px] rounded-xl border border-red-400/[0.36] bg-linear-to-r/srgb from-red-900/[0.52] to-red-950/[0.42] px-3.5 py-[11px] text-red-200">
      <CircleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-red-300" />
      <div className="min-w-0 flex-1">
        <p role="alert" className="text-[13px] font-extrabold leading-snug text-red-100">{guidance}</p>
        <Troubleshooting details={details} />
      </div>
      {onClose ? <button type="button" aria-label={t("eventRoom.dismissError")} onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-md hover:bg-red-400/15"><X size={16} aria-hidden="true" /></button> : null}
    </section>
  );
}

function SongHero({ title, chart, phase, roundHeading, caption, invalidated, accent, active, children }: {
  title: string;
  chart: { playStyle: string; difficulty: string; level: number | null } | null;
  phase: string;
  roundHeading: string;
  caption: string;
  invalidated: boolean;
  accent: "gold" | "cyan" | "purple";
  active: boolean;
  children?: ReactNode;
}) {
  const t = useText();
  return (
    <section data-accent={accent} className="event-hero relative flex shrink-0 flex-col justify-between gap-2.5 overflow-hidden rounded-[14px] border px-[13px] py-3 sm:flex-row sm:items-center sm:gap-4 sm:p-[12px_16px]">
      <div className="min-w-0 flex-1">
        <div className="mb-[5px] flex flex-wrap items-center gap-2">
          <span className={`rounded-[5px] border px-2 py-0.5 text-[10.5px] font-black leading-tight tracking-[0.08em] ${active ? "border-red-400/40 bg-red-400/[0.16] text-red-200" : accent === "gold" ? "border-amber-400/40 bg-amber-400/[0.16] text-amber-200" : accent === "purple" ? "border-purple-400/40 bg-purple-400/[0.16] text-purple-200" : "border-cyan-400/[0.36] bg-cyan-400/[0.16] text-cyan-300"}`}>{phase}</span>
          {chart ? <span data-difficulty={chart.difficulty} className={`event-hero-difficulty rounded-[5px] px-2 py-0.5 font-mono text-[11px] font-black leading-tight tracking-wide tabular-nums ${getDifficultyBadgeClass(chart.difficulty)}`}>{chart.playStyle} {getDifficultyBadgeLabel(chart.difficulty)} Lv.{chart.level ?? "-"}</span> : null}
          <span className="font-mono text-[11.5px] font-extrabold tracking-wide text-[#a1a9b8]">{roundHeading}</span>
          {active ? <span className="event-live-pill event-live-pulse border-cyan-400/25 bg-cyan-400/10 text-[10px] text-cyan-200">{t("eventRoom.liveRefresh")}</span> : null}
        </div>
        <h2 className="event-hero-title text-[19px]/[1.15] font-black tracking-[-0.02em] [overflow-wrap:anywhere] sm:text-[21px]/[1.2]">{title}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-bold text-[#a1a9b8]">
          <span>{caption}</span>
          {invalidated ? <span className="rounded-sm bg-amber-400/10 px-1.5 py-0.5 text-amber-200">{t("event.invalidated")}</span> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function HeroGauge({ label, value, total, connected, remainder }: {
  label: string;
  value: number;
  total: number;
  connected: number;
  remainder: string;
}) {
  const t = useText();
  return (
    <div className="flex min-w-0 shrink-0 flex-col gap-1 rounded-[11px] border border-white/[0.08] bg-[#0b0d11]/60 px-3 py-2 sm:min-w-[190px]">
      <div aria-hidden="true" className="flex flex-wrap items-baseline justify-between gap-x-2.5">
        <span className="text-[10.5px] font-extrabold tracking-wide text-[#a1a9b8]">{label}</span>
        <span className="font-mono text-xl font-black leading-none tabular-nums">{t("eventRoom.countOfTotal", { value, total })}</span>
      </div>
      <span className="sr-only">{label} {t("eventRoom.countOfTotal", { value, total })}</span>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={value} className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
        <div className="h-full rounded-full bg-linear-to-r/srgb from-cyan-500 to-emerald-400" style={{ width: `${total ? 100 * value / total : 0}%` }} />
      </div>
      <p className="flex flex-wrap justify-between gap-x-2 text-[11px] font-bold tabular-nums text-[#8490a1]"><span>{t("eventRoom.numberOfPlayers", { label: t("eventRoom.connectedLabel"), count: connected })}</span><strong className="text-amber-400">{remainder}</strong></p>
    </div>
  );
}

function PlayerCard({ player, isSelf, hostId, eligible, kick }: {
  player: EventParticipantState;
  isSelf: boolean;
  hostId: string;
  eligible: boolean;
  kick: ReactNode;
}) {
  const t = useText();
  const connection = connectionBadge[player.connection_state];
  const status = player.round_status !== null || player.pending_next || player.connection_state === "KICKED" || player.connection_state === "LEFT"
    ? participantStatusLabel(player)
    : eligible ? t("eventRoom.eligible") : t("eventRoom.participating");
  const statusTone = player.round_status === "SUBMITTED" ? "submitted"
    : player.round_status === "PENDING" || player.pending_next ? "pending"
      : eligible && player.connection_state !== "KICKED" && player.connection_state !== "LEFT" ? "eligible" : "neutral";
  const stripe = isSelf ? "self" : player.connection_state === "DISCONNECTED" && statusTone !== "submitted" ? "pending" : statusTone;
  const connectionLabel = <span className="inline-flex items-center gap-1 text-[#a1a9b8]"><span className={`size-1.5 shrink-0 rounded-full ${connection.dot}`} aria-hidden="true" />{t(connection.label)}</span>;

  return (
    <article data-stripe={stripe} className="event-player relative flex min-h-[54px] min-w-0 flex-col gap-1.5 overflow-hidden rounded-[11px] border border-white/[0.07] bg-[#1c1f26] px-[10px] py-2 sm:min-h-[60px] sm:px-3 sm:py-[9px]">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          {isSelf ? <p className="mb-0.5 text-[10px] font-black text-cyan-300">{player.player_id === hostId ? t("eventRoom.selfHost") : t("event.self")}</p> : null}
          <h3 className="text-xs font-black italic leading-snug [overflow-wrap:anywhere] sm:text-[13.5px]">{player.display_name}</h3>
        </div>
        {kick}
      </div>
      <p className="flex flex-wrap items-center justify-between gap-x-0.5 gap-y-1 text-[10px] font-bold sm:text-[10.5px]">
        {connectionLabel}
        <StatusPill tone={statusTone}>{status}</StatusPill>
      </p>
    </article>
  );
}

function allowsAction(state: EventRoomStoreState, action: EventUiAction) {
  return state.snapshot !== null && state.connectionStatus === "CONNECTED" && !state.leavePending && canUseEventUiAction({
    action, snapshot: state.snapshot, sessionRole: state.sessionRole, playerId: state.playerId,
    mutationPending: state.pendingMutationRequestIds.length > 0,
  });
}

function confirmationScope(state: EventRoomStoreState) {
  const snapshot = state.snapshot;
  return JSON.stringify([state.sessionRole, state.playerId, snapshot?.room_id, snapshot?.generation, snapshot?.event_id, snapshot?.revision]);
}

export function EventRoomPage({ onReturnToEntry, onOpenObsSettings }: { onReturnToEntry: () => void; onOpenObsSettings?: () => void }) {
  const t = useText();
  const state = useEventRoomStore((value) => value);
  const apiBaseUrl = useSettingsStore((value) => value.saved.apiBaseUrl);
  const sourceStatus = useSourceStore((value) => value.connectionStatus);
  const [nowMs, setNowMs] = useState(Date.now);
  const [selection, setSelection] = useState<{ scope: string; chart: ChartSearchEntry } | null>(null);
  const [viewedRoundId, setViewedRoundId] = useState<string | null>(null);
  const [resultView, setResultView] = useState<{ final: boolean; tab: "ROUND" | "OVERALL" } | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const stageRef = useRef<HTMLElement>(null);
  const snapshot = state.snapshot;
  const deadline = snapshot?.host_disconnect_deadline;
  const liveNow = performance.now();
  const [, refreshLiveScore] = useState(0);
  const liveExpiry = Math.min(...[...state.liveScores.values()]
    .filter(({ entry }) => !entry.confirmed)
    .map(({ timeline }) => liveScoreDeadline(timeline, EVENT_LIVE_SCORE_EXPIRY_MS))
    .filter(expiry => expiry > liveNow));
  useEffect(() => {
    if (!Number.isFinite(liveExpiry)) return;
    const timer = window.setTimeout(() => refreshLiveScore(count => count + 1), Math.max(0, liveExpiry - performance.now()));
    return () => window.clearTimeout(timer);
  }, [liveExpiry, liveNow]);
  useEffect(() => {
    if (!deadline) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const leaveRoom = () => { eventRoomStore.disconnect(); onReturnToEntry(); };
  const hasError = state.errorMessage !== null || Boolean(state.errorCode);
  const error = hasError ? describeEventRoomError(state.errorCode, state.errorMessage ?? "", t)
    : state.connectionStatus === "DISCONNECTED" ? describeEventRoomError("RECONNECTING", state.connectionDetail, t) : null;
  const dismissError = hasError ? eventRoomStore.clearError : undefined;
  if (!snapshot) {
    return (
      <div id="visual-capture-root" className="event-room-shell flex h-full min-w-0 flex-col items-start gap-4 p-4 text-white sm:p-6">
        {error ? <RoomError {...error} {...(dismissError ? { onClose: dismissError } : {})} /> : <p role="status">{t("eventRoom.joining")}</p>}
        <button type="button" className={secondaryButton} onClick={leaveRoom}><ArrowLeft size={16} aria-hidden="true" />{t("event.backToEntry")}</button>
      </div>
    );
  }

  const isHost = state.sessionRole === "HOST";
  const tournament = snapshot.settings.event_type === "TOURNAMENT";
  const lobby = snapshot.phase === "LOBBY";
  const picking = snapshot.phase === "PICKING";
  const active = snapshot.phase === "PLAYING" && snapshot.round_phase === "ACTIVE";
  const roundResult = snapshot.phase === "PLAYING" && snapshot.round_phase === "RESULT";
  const final = snapshot.phase === "RESULT" || snapshot.phase === "CLOSED";
  const participants = snapshot.participants
    .filter((player) => snapshot.host.plays || player.player_id !== snapshot.host.player_id)
    .sort((left, right) => Number(right.player_id === state.playerId) - Number(left.player_id === state.playerId));
  const self = participants.find((player) => player.player_id === state.playerId);
  const eligible = new Set(snapshot.current_eligible_player_ids);
  const playing = new Set(snapshot.current_playing_player_ids);
  const playingSelfId = state.playerId !== null && playing.has(state.playerId) ? state.playerId : null;
  const cards = active ? buildEventLiveScoreStage(participants, state.liveScores, playingSelfId, snapshot.settings.win_metric, liveNow) : [];
  const selfIndex = cards.findIndex(({ player }) => player.player_id === state.playerId);
  const selfLive = cards[selfIndex]?.live;
  const spoilerProtected = playingSelfId !== null && selfLive?.state === "waiting" && self?.round_status === "PENDING";
  const rival = selfLive?.state === "live" && selfIndex > 0 ? cards[selfIndex - 1] : undefined;
  const selfTimeline = state.playerId ? state.liveScores.get(state.playerId)?.timeline : undefined;
  const rivalTime = rival?.live.elapsedMs;
  const selfAtRival = selfTimeline && rivalTime != null ? liveScoreAt(selfTimeline, rivalTime, snapshot.settings.win_metric) : null;
  const rivalGap = selfAtRival !== null && rival?.live.score != null ? Math.round(selfAtRival) - rival.live.score : null;
  const seats = participants.filter((player) => player.connection_state === "CONNECTED" || player.connection_state === "DISCONNECTED").length;
  const done = participants.filter((player) => playing.has(player.player_id) && player.round_status !== null && player.round_status !== "PENDING").length;
  const remaining = Math.max(0, playing.size - done);
  const summary = participationSummary(snapshot);
  const eventName = displayEventName(snapshot.settings);
  const mode = eventTypeLabel(snapshot);
  const role = isHost ? snapshot.host.plays ? t("eventRoom.playingHost") : t("eventRoom.nonPlayingHost") : t("event.players");
  const disconnectSeconds = hostDisconnectSeconds(snapshot, nowMs);
  const reconnecting = state.connectionStatus !== "CONNECTED";
  const sending = state.submissionRequestId !== undefined && state.pendingMutationRequestIds.includes(state.submissionRequestId);
  const canUse = (action: EventUiAction) => allowsAction(state, action);
  const showSkip = active && self?.round_status === "PENDING" && playing.has(self.player_id);
  const sourceWarning = showSkip ? state.sourceUnavailableMessage : null;
  const chart = snapshot.selected_chart;
  const pickerScope = JSON.stringify([apiBaseUrl, snapshot.room_id, snapshot.generation, snapshot.event_id, snapshot.selection_revision, snapshot.phase, snapshot.host.connected, snapshot.settings.play_style]);
  const selectedChart = selection?.scope === pickerScope ? selection.chart : null;
  const roundHeading = lobby ? t("eventRoom.beforeEvent") : final && !state.resultsSyncComplete ? t("eventRoom.countingSongs") : eventRoundHeading(snapshot, state.resultRounds);
  const roundNumber = lobby || final ? 0 : eventRoundNumber(snapshot, state.resultRounds);
  const viewedIndex = state.resultRounds.findIndex((round) => round.round_id === viewedRoundId);
  const viewedRound = state.resultRounds[viewedIndex];
  const metricLabel = eventMetricLabel(snapshot.settings.win_metric);
  const selectingOverall = picking && tournament && (snapshot.latest_result !== null || state.resultRounds.length > 0);
  const heroChart = viewedRound?.chart ?? (final ? null : chart);
  const pickingPreview = picking && !viewedRound && !chart ? selectedChart : null;
  const heroDifficulty = heroChart
    ? { playStyle: heroChart.expected_key.play_style, difficulty: heroChart.expected_key.difficulty, level: heroChart.display.level }
    : pickingPreview && { playStyle: pickingPreview.play_style, difficulty: pickingPreview.difficulty, level: pickingPreview.level };
  const phaseLabel = viewedRound || roundResult ? t("eventRoom.roundResultPhase") : final ? t("eventRoom.finalResultPhase") : lobby ? t("eventRoom.lobbyPhase")
    : active ? t("eventRoom.playingPhase") : t("eventRoom.selectingPhase");
  const choosingNext = selectingOverall && !viewedRound;
  const songTitle = choosingNext ? t("eventRoom.standingsSoFar") : heroChart?.display.title ?? pickingPreview?.title
    ?? (final ? tournament ? t("eventRoom.finalStandings") : t("eventRoom.ended") : lobby ? t("eventRoom.waitingForPlayers") : t("eventRoom.selectChart"));
  const heroCaption = viewedRound ? metricLabel : final ? t("eventRoom.endReason", { reason: eventEndReasonLabel(snapshot.end_reason) })
    : choosingNext ? isHost ? chart ? t("eventRoom.shareSong") : t("eventRoom.pickNextSongHelp") : t("eventRoom.hostPicking")
    : lobby ? isHost ? t("eventRoom.inviteFirst") : t("eventRoom.awaitingHost")
      : picking && !chart ? isHost ? pickingPreview ? t("eventRoom.selectedChart") : t("eventRoom.pickCommon") : t("eventRoom.hostPicking") : metricLabel;
  const noValidRounds = final && state.resultsSyncComplete && state.resultRounds.every((round) => round.invalidated_at !== null);
  const resultTab = resultView?.final === final ? resultView.tab : final && tournament && !noValidRounds ? "OVERALL" : "ROUND";
  const showOverall = tournament && resultTab === "OVERALL";
  const showFinalRoundHistory = final && !showOverall && state.resultRounds.length > 0;
  const invalidationId = active ? snapshot.current_round_id : snapshot.latest_result?.round_id;
  const invalidationTitle = active ? chart?.display.title : snapshot.latest_result?.chart.display.title;
  const canInvalidate = invalidationId && (active || snapshot.latest_result?.invalidated_at === null);
  const scope = confirmationScope(state);
  const ask = (action: EventUiAction, options: EventConfirmation, send: () => boolean) => {
    if (canUse(action)) setConfirmation({ action, scope, send, ...options });
  };
  const participantById = new Map(participants.map(player => [player.player_id, player]));
  const connectionStatusFor = (id: string) => {
    const connection = participantById.get(id)?.connection_state;
    return connection === "DISCONNECTED" ? "disconnected" : connection === "KICKED" ? "kicked" : connection === "LEFT" ? "left" : undefined;
  };
  const renderKick = (id: string) => {
    const player = participantById.get(id);
    if (!isHost || final) return null;
    const name = player?.display_name;
    const host = id === snapshot.host.player_id;
    const disabled = !canUse("KICK") || !player || host || player.connection_state === "KICKED";
    return <button type="button" className="event-board-kick" disabled={disabled}
      aria-label={name ? t("eventRoom.managePlayer", { name }) : t("eventRoom.managePlayers")} title={host ? t("eventRoom.hostCannotBeRemoved") : t("eventRoom.removePlayer")}
      onClick={() => ask("KICK", { title: t("eventRoom.removeConfirm"), description: t("eventRoom.removeNamed", { name: name ?? "" }), impact: t("eventRoom.removeConsequence"), confirmLabel: t("eventRoom.removeAction"), tone: "danger" }, () => eventRoomStore.kick(id))}>
      <UserRoundMinus size={13} aria-hidden="true" />
    </button>;
  };
  const confirmStart = () => {
    if (tournament) {
      ask("START_EVENT", { title: t("eventRoom.startTournamentConfirm"), description: t("eventRoom.startWithCount", { count: seats }), impact: t("eventRoom.tournamentLock"), confirmLabel: t("eventRoom.startTournament"), tone: "primary" }, eventRoomStore.startEvent);
    } else {
      eventRoomStore.startEvent();
    }
  };
  const confirmSkip = () => ask("SKIP", {
    title: t("eventRoom.skipConfirm"),
    description: t("eventRoom.skipAbsence"),
    impact: t("eventRoom.skipConsequence", { note: tournament ? t("eventRoom.skipZero") : "" }),
    confirmLabel: t("eventRoom.skip"), tone: "warning",
  }, eventRoomStore.skip);
  const viewRound = (roundId: string) => {
    setViewedRoundId(roundId);
    stageRef.current?.scrollTo(0, 0);
    stageRef.current?.scrollIntoView({ block: "start" });
  };

  let guide: string;
  let blocker: string | null = null;
  let primaryAction: ReactNode = null;
  if (viewedRound) {
    guide = t("eventRoom.viewingConfirmed");
  } else if (lobby) {
    guide = isHost ? tournament ? t("eventRoom.startTournamentHelp") : t("eventRoom.startGroupHelp") : t("eventRoom.awaitingHost");
    if (isHost) {
      blocker = seats === 0 ? t("eventRoom.startNeedsPlayer") : null;
      primaryAction = <button type="button" className={primaryButton} disabled={!canUse("START_EVENT")} onClick={confirmStart}>{t("eventRoom.start")}<ArrowRight size={16} aria-hidden="true" /></button>;
    }
  } else if (picking && !chart) {
    guide = isHost ? t("eventRoom.confirmSharedChart") : t("eventRoom.hostPicking");
    if (isHost) primaryAction = <button type="button" className={primaryButton} disabled={!canUse("CONFIRM_PICK") || !selectedChart} onClick={() => { if (selectedChart) eventRoomStore.confirmPick(selectedChart.chart_key); }}>{t("eventRoom.confirmChart")}<ArrowRight size={16} aria-hidden="true" /></button>;
  } else if (picking) {
    guide = isHost ? t("eventRoom.startAfterSharing") : self?.pending_next ? t("eventRoom.joinNextSong") : t("eventRoom.getReadyInGame");
    if (isHost) {
      blocker = startRoundBlockReason(snapshot);
      primaryAction = <button type="button" className={primaryButton} disabled={blocker !== null || !canUse("START_ROUND")} onClick={() => eventRoomStore.startRound()}>{t("eventRoom.startSong")}<ArrowRight size={16} aria-hidden="true" /></button>;
    }
  } else if (active) {
    guide = t("eventRoom.provisionalHelp");
    if (showSkip) primaryAction = <button type="button" className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[9px] border px-[15px] text-[12.5px] font-extrabold disabled:cursor-not-allowed disabled:opacity-40 ${warningButton}`} disabled={!canUse("SKIP")} onClick={confirmSkip}><Flag size={15} aria-hidden="true" />{t("eventRoom.skipThisSong")}</button>;
  } else if (roundResult) {
    guide = isHost ? t("eventRoom.reviewBeforeNext") : t("eventRoom.waitForNextPick");
    if (isHost) primaryAction = <button type="button" className={primaryButton} disabled={!canUse("NEXT_PICK")} onClick={() => { setSelection(null); eventRoomStore.nextPick(); }}>{t("eventRoom.pickNextSong")}<ArrowRight size={16} aria-hidden="true" /></button>;
  } else {
    guide = t("eventRoom.checkEventLog");
    primaryAction = <button type="button" className={primaryButton} onClick={leaveRoom}><ArrowLeft size={16} aria-hidden="true" />{t("event.backToEntry")}</button>;
  }

  return (
    <div id="visual-capture-root" className="event-room-shell flex h-full min-w-0 flex-col overflow-hidden text-white">
      {disconnectSeconds !== null ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-amber-400/[0.55] bg-linear-to-r/srgb from-amber-500/[0.24] to-amber-600/[0.14] px-3 py-2 text-xs text-amber-100 sm:px-5">
          <strong className="inline-flex flex-wrap items-center gap-2 text-[13px] font-extrabold"><WifiOff size={16} aria-hidden="true" /><span className="sr-only">{t("eventRoom.reconnectTime", { seconds: disconnectSeconds })}</span><span aria-hidden="true">{t("eventRoom.waitingForHostReconnect")}</span><span aria-hidden="true" className="rounded-md bg-amber-500 px-[9px] py-0.5 font-mono font-black tabular-nums text-[#1c1104]">{t("eventRoom.secondsLeft", { seconds: disconnectSeconds })}</span></strong>
          <span className="font-semibold text-amber-200">{t("eventRoom.canStillSubmit")}</span>
        </div>
      ) : null}
      <header className="flex shrink-0 flex-col items-start justify-between gap-1.5 border-b border-white/[0.07] bg-[#16181e]/95 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-[11px] gap-y-2">
          <span className={`inline-flex shrink-0 items-center gap-[5px] rounded-[7px] border bg-linear-to-br/srgb px-2.5 py-1 text-[11px] font-black leading-tight tracking-wide ${tournament ? "border-amber-400/[0.42] from-amber-400/[0.22] to-amber-500/[0.08] text-amber-200 shadow-[0_0_16px_#f59e0b1f]" : "border-cyan-400/[0.38] from-cyan-400/20 to-cyan-500/[0.08] text-cyan-100"}`}>
            {tournament ? <Trophy size={13} aria-hidden="true" /> : <Users size={13} aria-hidden="true" />}{mode}
          </span>
          <h1 className="min-w-0 text-[15px]/[1.2] font-black tracking-tight [overflow-wrap:anywhere] sm:text-lg">{eventName}</h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={isHost ? `${metaPill} border-sky-400/[0.28] bg-sky-400/10 text-sky-100` : neutralMetaPill}>{isHost ? <Shield size={12} aria-hidden="true" /> : null}{role}</span>
          <span className={neutralMetaPill}>{snapshot.settings.play_style} · {metricLabel}</span>
          <span className={neutralMetaPill}>
            {!final ? <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${reconnecting || disconnectSeconds !== null ? "bg-amber-400" : "bg-emerald-400 shadow-[0_0_8px_#34d399]"}`} /> : null}
            {final ? state.resultsSyncComplete ? t("eventRoom.songsFinished", { count: state.resultRounds.length }) : t("eventRoom.loadingResults")
              : reconnecting ? t("eventRoom.reconnecting") : disconnectSeconds !== null ? t("eventRoom.hostDisconnected") : roundNumber > 0 ? `ROUND ${String(roundNumber).padStart(2, "0")}${roundResult ? " · RESULT" : active ? " · LIVE" : t("eventRoom.pickingBadge")}` : t("eventRoom.connecting")}
          </span>
          <RoomLanguageSettings />
          {onOpenObsSettings ? <OverlayLobbyShortcut layout="board" onOpenSettings={onOpenObsSettings} /> : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_268px] lg:grid-rows-[minmax(0,1fr)_auto]">
        <div className="custom-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto lg:contents">
          <section ref={stageRef} aria-label={t("eventRoom.progress")} className="custom-scrollbar flex min-h-0 min-w-0 shrink-0 flex-col gap-2 px-2.5 pb-2.5 pt-2.5 lg:col-start-1 lg:row-start-1 lg:overflow-y-auto lg:px-3.5">
            {error ? <RoomError {...error} {...(dismissError ? { onClose: dismissError } : {})} /> : reconnecting ? (
              <p role="status" className="flex shrink-0 items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm font-bold text-amber-100"><Radio size={16} aria-hidden="true" />{t("eventRoom.checkingEventConnection")}</p>
            ) : null}
            {viewedRound ? (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/20 bg-cyan-400/10 px-3 py-2 text-sm text-cyan-100">
                <span className="flex items-center gap-1.5 font-bold"><History size={16} aria-hidden="true" />{t("eventRoom.viewingPastSong")}</span>
                <button type="button" className={secondaryButton} onClick={() => setViewedRoundId(null)}><ArrowLeft size={16} aria-hidden="true" />{t("eventRoom.backToCurrent")}</button>
              </div>
            ) : null}
            {sourceWarning ? <SourceWarning details={sourceWarning} canSkip={canUse("SKIP")} className="shrink-0 lg:hidden" /> : null}
            <SongHero title={songTitle} chart={choosingNext ? null : heroDifficulty} phase={phaseLabel}
              roundHeading={viewedRound ? t("eventRoom.songOfTotal", { song: viewedIndex + 1, total: state.resultRounds.length }) : roundHeading}
              caption={heroCaption} invalidated={viewedRound ? viewedRound.invalidated_at !== null : Boolean(roundResult && snapshot.latest_result?.invalidated_at)}
              accent={selectingOverall && !viewedRound ? "purple" : tournament && (lobby || final || roundResult || Boolean(viewedRound)) ? "gold" : "cyan"} active={active && !viewedRound}
            >
              {!viewedRound && lobby ? <HeroGauge label={t("eventRoom.playerCount")} value={seats} total={20} connected={summary.connected} remainder={t("eventRoom.disconnectedCount", { count: seats - summary.connected })} /> : null}
              {!viewedRound && active ? <HeroGauge label={t("eventRoom.finalizedCount")} value={done} total={playing.size} connected={summary.connected} remainder={t("eventRoom.pendingCount", { count: remaining })} /> : null}
              {!viewedRound && picking ? <div className="flex min-w-0 flex-wrap items-center gap-2 sm:max-w-[50%] sm:justify-end">
                {choosingNext && (chart || pickingPreview) ? <div className="min-w-0 rounded-lg border border-purple-400/20 bg-black/20 px-2.5 py-1.5">
                  <p className="text-[10px] font-bold text-purple-200">{chart ? t("eventRoom.nextSong") : t("eventRoom.selectedChart")}</p>
                  <strong className="block text-xs wrap-break-word">{chart ? eventChartLabel(chart) : pickingPreview?.title}</strong>
                </div> : null}
                {!chart && isHost ? <EventChartPicker key={pickerScope} apiBaseUrl={apiBaseUrl} roomId={snapshot.room_id} playStyle={snapshot.settings.play_style} enabled={canUse("CONFIRM_PICK")} selected={selectedChart} onSelect={(candidate) => setSelection(candidate ? { scope: pickerScope, chart: candidate } : null)} /> : null}
              </div> : null}
            </SongHero>

            {viewedRound ? (
              <section className="min-w-0 shrink-0">
                <EventRoundResults key={viewedRound.round_id} entries={viewedRound.results} metricLabel={metricLabel} isTournament={tournament} selfPlayerId={state.playerId} showAllInitially={isHost} />
              </section>
            ) : final || roundResult ? (
              <section className="min-w-0 shrink-0 space-y-3.5" aria-label={final ? t("event.finalResults") : t("event.roundResults")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-black"><Trophy size={16} aria-hidden="true" className="text-cyan-300" />{showOverall ? t("event.overallStandings") : final ? t("event.finalResults") : t("eventRoom.songResults", { label: roundHeading })}</h2>
                  {tournament ? (
                    <div role="group" aria-label={t("eventRoom.resultView")} className="flex gap-1 rounded-[9px] border border-white/[0.07] bg-[#13151a] p-[3px]">
                      {(["ROUND", "OVERALL"] as const).map((tab) => (
                        <button key={tab} type="button" aria-pressed={resultTab === tab} onClick={() => setResultView({ final, tab })}
                          className="min-h-[27px] rounded-md border border-transparent px-3 text-xs font-extrabold text-[#a1a9b8] hover:text-white aria-pressed:border-cyan-400/[0.38] aria-pressed:bg-cyan-400/[0.12] aria-pressed:text-cyan-100">
                          {tab === "ROUND" ? t("eventRoom.songTab") : t("eventRoom.overallTab")}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                {final && !state.resultsSyncComplete ? <p role="status" className="rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-200">{t("eventRoom.partialLoading")}</p> : null}
                {noValidRounds ? (
                  <p className="text-sm text-zinc-300">
                    {state.resultRounds.length > 0 ? t("eventRoom.noValidSongs") : t("event.noConfirmedSongs")}
                    {tournament ? t("eventRoom.noWinner") : ""}
                  </p>
                ) : null}
                {showFinalRoundHistory ? (
                  <EventRoundsReview rounds={state.resultRounds} metricLabel={metricLabel} isTournament={tournament} selfPlayerId={state.playerId} showHighlights={!noValidRounds} showAllInitially={isHost} />
                ) : showOverall && !noValidRounds && (!final || state.resultsSyncComplete || snapshot.overall_results?.length) ? (
                  <EventTotalBoard entries={snapshot.overall_results ?? []} selfId={state.playerId} highlight={final} renderAction={renderKick} statusFor={connectionStatusFor} />
                ) : !final && !showOverall ? (
                  <EventRoundBoard result={snapshot.latest_result} overall={tournament ? snapshot.overall_results ?? [] : undefined} selfId={state.playerId} metric={snapshot.settings.win_metric} renderAction={renderKick} />
                ) : null}
              </section>
            ) : selectingOverall ? (
              <section className="shrink-0 space-y-2" aria-label={t("eventRoom.standingsWhilePicking")}>
                <h2 className="flex items-center gap-2 text-sm font-black"><Trophy size={15} aria-hidden="true" className="text-purple-300" />{t("event.overallStandings")} <span className="text-xs text-purple-300">TOTAL PT</span></h2>
                <EventTotalBoard entries={snapshot.overall_results ?? []} selfId={state.playerId} renderAction={renderKick} statusFor={connectionStatusFor} />
              </section>
            ) : (
              <>
                {active && self ? (
                  <section data-spoiler={spoilerProtected} className="event-board-self shrink-0 rounded-lg border px-3 py-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[12.5px] font-black">{t("eventRoom.yourSubmission")}</h2>
                        {selfLive?.state === "live" && !sending ? <span className="event-live-pill event-live-pulse text-[10px] text-cyan-200">LIVE</span> :
                          <StatusPill tone={self.round_status === "SUBMITTED" ? "submitted" : showSkip ? "pending" : "neutral"}>{sending && showSkip ? t("eventRoom.submitting") : selfLive?.state === "finished-pending" ? t("liveScore.pending") : showSkip && selfLive?.state === "waiting" ? t("liveScore.waiting") : participantStatusLabel(self)}</StatusPill>}
                        {selfLive?.state === "live" ? <span className="text-[11px] text-slate-300">{t("eventRoom.compareElapsed")}</span> : null}
                      </div>
                      {spoilerProtected ? <p className="text-xs text-violet-200">{t("eventRoom.startForLive")}</p>
                        : selfLive?.rank != null && selfLive.score !== null && selfLive.gap !== null ? (
                        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-mono text-[11px] font-bold text-[#a1a9b8]">
                          <span>{t("eventRoom.provisional")} <strong className="text-sm text-cyan-200">{eventLiveRank(selfLive.rank)}</strong></span>
                          <span>{metricLabel} <strong className="text-sm text-white">{selfLive.score.toLocaleString("en-US")}</strong></span>
                          <span className="rounded bg-rose-400/10 px-1.5 text-rose-200">{t("eventRoom.leadGap")} <strong>{eventLiveGap(selfLive.gap, selfLive.rank)}</strong></span>
                          {rival && rivalGap !== null ? <span className="text-emerald-200">{t("eventRoom.rivalGap", { player: rival.player.display_name })} <strong>{eventLiveGap(rivalGap)}</strong></span> : null}
                          {selfLive.elapsedMs !== null ? <span>{t("eventRoom.elapsed")} {eventLiveTime(selfLive.elapsedMs)}</span> : null}
                        </p>
                      ) : !reconnecting && !sending && showSkip ? <p className="text-[11.5px] text-[#a1a9b8]">{t("eventRoom.autoSubmit")}</p> : null}
                    </div>
                  </section>
                ) : null}
                {active && isHost && !snapshot.host.plays ? (
                  <p data-bp={metricLabel === "BP"} className="event-board-host-note">{metricLabel === "BP" ? t("eventRoom.sortBp") : t("eventRoom.sortScore")}  {t("eventRoom.viewElapsedAndSubmission")}</p>
                ) : null}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                  <h2 className="flex items-center gap-[7px] text-xs font-black"><Users size={15} aria-hidden="true" />{active ? t("eventRoom.provisionalRanks") : lobby ? t("eventRoom.participantList") : t("eventRoom.eligiblePlayers")}</h2>
                  <div className="flex flex-wrap gap-x-2.5 text-[10.5px] font-bold tabular-nums text-[#a1a9b8] sm:text-[11.5px]">
                    <span>{lobby ? t("eventRoom.tournamentCount", { count: seats }) : t("eventRoom.groupCount", { count: seats })}</span>
                    <span>{t("eventRoom.numberOfPlayers", { label: t("eventRoom.connectedLabel"), count: summary.connected })}</span>
                    {!lobby ? <span>{t("eventRoom.numberOfPlayers", { label: t("eventRoom.eligibleLabel"), count: summary.target })}</span> : null}
                    {summary.pendingNext > 0 ? <span className="text-amber-200">{t("eventRoom.numberOfPlayers", { label: t("eventRoom.nextSongLabel"), count: summary.pendingNext })}</span> : null}
                  </div>
                </div>
                {participants.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-white/15 px-3 py-5 text-sm text-zinc-400">{t("eventRoom.noParticipants")}{isHost ? t("eventRoom.hostCanWaitOrEnd") : ""}</p>
                ) : active ? (
                  <div className="event-board-app shrink-0" aria-label={t("eventRoom.liveStatus")}>
                    <BoardGrid entries={cards} columnHeading={eventTrackHeading(metricLabel, t("eventRoom.elapsed"))} renderRow={({ player, live }) => (
                      <EventRoomTrackRow key={player.player_id} name={player.display_name} self={player.player_id === state.playerId}
                        score={live} bp={metricLabel === "BP"} action={renderKick(player.player_id)}
                        meta={isHost && !snapshot.host.plays && live.state === "waiting" ? "0:00" : undefined} />
                    )} />
                  </div>
                ) : (
                  <div className="event-player-grid custom-scrollbar grid max-h-96 min-h-16 auto-rows-max grid-cols-2 content-start gap-2 overflow-y-auto pr-1 focus-visible:outline-3 focus-visible:-outline-offset-2 focus-visible:outline-cyan-400 lg:min-h-28 lg:max-h-none lg:flex-1 lg:grid-cols-4" tabIndex={0} aria-label={t("eventRoom.participantStatus")}>
                    {participants.map(player => <PlayerCard key={player.player_id} player={player} isSelf={player.player_id === state.playerId} hostId={snapshot.host.player_id}
                      eligible={eligible.has(player.player_id)} kick={renderKick(player.player_id)} />)}
                  </div>
                )}
              </>
            )}
          </section>

          <aside aria-label={t("eventRoom.details")} className="custom-scrollbar min-w-0 shrink-0 space-y-2.5 border-t border-white/[0.07] bg-[#121621] p-3 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:overflow-y-auto lg:border-l lg:border-t-0">
            {shouldShowEventHostInvite(isHost, snapshot.phase) ? <EventHostInvite eventName={eventName} roomId={snapshot.room_id} joinCode={snapshot.settings.join_code} /> : null}
            {sourceWarning ? <SourceWarning details={sourceWarning} canSkip={canUse("SKIP")} className="hidden lg:block" /> : null}
            <section className={railPanel}>
              <h2 className={railHeading}><Info size={13} aria-hidden="true" className="text-cyan-300" />{t("eventRoom.info")}</h2>
              <dl className="grid grid-cols-2 gap-[7px]">
                {([[t("eventRoom.mode"), mode], [t("eventRoom.style"), snapshot.settings.play_style], [t("eventRoom.metric"), metricLabel], [t("event.players"), `${seats}/20`], ["Host", snapshot.host.plays ? t("eventRoom.hostPlays") : t("eventRoom.hostRuns")]] as const).map(([key, value]) => (
                  <div key={key} className={`rounded-lg border border-white/[0.045] bg-[#13151a] px-[9px] py-[6px] ${key === "Host" ? "col-span-full flex items-center justify-between gap-2" : ""}`}>
                    <dt className="text-[10px] font-bold text-[#8490a1]">{key}</dt><dd className="text-[12.5px] font-black leading-snug tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className={railPanel}>
              <h2 className={railHeading}><ListMusic size={13} aria-hidden="true" className="text-cyan-300" />{t("eventRoom.songsSoFar")}</h2>
              {state.resultRounds.length ? (
                <ol className="space-y-1.5">
                  {state.resultRounds.map((round, index) => (
                    <li key={round.round_id}>
                    <button type="button" aria-pressed={viewedRoundId === round.round_id} data-current={!viewedRound && roundResult && !showOverall && snapshot.latest_result?.round_id === round.round_id} onClick={() => viewRound(round.round_id)} className="flex w-full items-center gap-2 rounded-[9px] border border-white/[0.07] bg-[#13151a] px-2.5 py-2 text-left hover:border-cyan-400/40 aria-pressed:border-cyan-400/40 aria-pressed:bg-cyan-400/[0.12] data-[current=true]:border-cyan-400/40 data-[current=true]:bg-cyan-400/[0.12]">
                        <span aria-label={t("event.songNumber", { song: index + 1 })} className="shrink-0 rounded-sm bg-cyan-400/[0.12] px-1.5 py-0.5 font-mono text-[10.5px] font-black tabular-nums text-cyan-300">R{String(index + 1).padStart(2, "0")}</span>
                        <span className="min-w-0 flex-1 text-xs font-bold [overflow-wrap:anywhere]">{eventChartLabel(round.chart)}</span>
                        {round.invalidated_at ? <span className="shrink-0 rounded-sm bg-amber-400/10 px-1.5 py-0.5 text-xs text-amber-200">{t("event.invalidated")}</span> : <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-zinc-400" />}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <p className="rounded-[9px] border border-dashed border-white/10 px-2.5 py-3.5 text-center text-[11.5px] text-[#8490a1]">{t("eventRoom.songResultsPlaceholder")}</p>}
            </section>
            {!final ? (
              <details open={active && isHost} className={`group ${railPanel}`}>
                <summary className="flex cursor-pointer list-none items-center gap-[7px] text-[11.5px] font-black tracking-wide text-[#a1a9b8] [&::-webkit-details-marker]:hidden">
                  <Settings2 size={13} aria-hidden="true" />{t("eventRoom.manageEvent")}<ChevronDown size={13} aria-hidden="true" className="ml-auto group-open:rotate-180" />
                </summary>
                <div className="mt-2.5 grid gap-[7px]">
                  {isHost ? (
                    <>
                      {picking && chart ? <button type="button" className={`${secondaryButton} w-full`} disabled={!canUse("CANCEL_PICK")} onClick={() => ask("CANCEL_PICK", { title: t("eventRoom.repickConfirm"), description: t("eventRoom.repickConsequence"), confirmLabel: t("eventRoom.repick"), tone: "warning" }, eventRoomStore.cancelPick)}>{t("eventRoom.repick")}</button> : null}
                      {active ? <button type="button" className={`${manageButton} ${warningButton}`} disabled={!canUse("CLOSE_ROUND")} onClick={() => ask("CLOSE_ROUND", { title: t("eventRoom.closeSubmissionsConfirm"), description: t("eventRoom.closeSubmissionsAbsences", { count: remaining }), impact: t("eventRoom.closeSubmissionsConsequence", { note: tournament ? t("eventRoom.absenceZero") : "" }), confirmLabel: t("eventRoom.closeSubmissions"), tone: "warning" }, eventRoomStore.closeRound)}>{t("eventRoom.closeSubmissions")}</button> : null}
                      {invalidationId ? <button type="button" className={`${manageButton} ${dangerButton}`} disabled={!canInvalidate || !canUse("INVALIDATE_ROUND")} onClick={() => ask("INVALIDATE_ROUND", { title: t("eventRoom.voidConfirm"), description: t("eventRoom.songToVoid", { song: invalidationTitle ?? t("eventRoom.thisSong") }), impact: t("eventRoom.voidConsequence"), confirmLabel: t("eventRoom.voidSong"), tone: "danger" }, () => eventRoomStore.invalidateRound(invalidationId))}>{picking ? t("eventRoom.voidPrevious") : t("eventRoom.voidCurrent")}</button> : null}
                      <button type="button" className={`${manageButton} ${dangerButton}`} disabled={!canUse("END_EVENT")} onClick={() => ask("END_EVENT", { title: t("eventRoom.endConfirm"), description: t("eventRoom.endConsequence"), impact: t("eventRoom.endCurrentSong"), confirmLabel: t("eventRoom.end"), tone: "danger" }, eventRoomStore.endEvent)}>{t("eventRoom.end")}</button>
                    </>
                  ) : (
                    <button type="button" className={`${manageButton} ${dangerButton}`} disabled={!canUse("LEAVE")} onClick={() => ask("LEAVE", { title: t("eventRoom.leaveConfirm"), description: t("eventRoom.leaveConsequence"), confirmLabel: t("eventRoom.leave"), tone: "danger" }, eventRoomStore.leave)}>{state.leavePending ? t("eventRoom.leaving") : t("eventRoom.leave")}</button>
                  )}
                </div>
              </details>
            ) : null}
            {(!isHost || snapshot.host.plays) && !sourceWarning ? <section className={railPanel}>
              <h2 className={railHeading}><Radio size={13} aria-hidden="true" className="text-cyan-300" />{t("glossary.scoreTracker")}</h2>
              <p className="text-xs font-semibold text-slate-300">{t("eventRoom.trackerPrefix")} {t(sourceStatusLabel[sourceStatus])}</p>
            </section> : null}
          </aside>
        </div>

        <footer className="event-main-action flex shrink-0 flex-wrap items-center justify-between gap-x-3.5 gap-y-2 border-t border-white/[0.12] bg-linear-to-b/srgb from-[#1a1d24] to-[#15171d] px-3 py-2.5 shadow-[0_-8px_24px_#0006] lg:col-start-1 lg:row-start-2 lg:px-[18px] lg:py-[11px]">
          <div className="min-w-0 flex-1 basis-full text-[12.5px] font-semibold leading-snug text-[#a1a9b8] sm:basis-0">
            <p>{guide}</p>
            {blocker ? <p className="font-bold text-amber-200">{blocker}</p> : null}
          </div>
          {primaryAction}
        </footer>
      </div>
      {confirmation ? (
        <EventConfirmDialog
          {...confirmation}
          disabled={confirmation.scope !== scope || !canUse(confirmation.action)}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            const current = eventRoomStore.getState();
            if (confirmation.scope !== confirmationScope(current) || !allowsAction(current, confirmation.action)) return;
            setConfirmation(null);
            confirmation.send();
          }}
        />
      ) : null}
    </div>
  );
}
