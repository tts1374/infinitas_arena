import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChartSearchEntry, EventChart, EventParticipantState } from "@infinitas/shared";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, CircleAlert, Disc3, Flag, Headphones, History, Info, ListMusic, Radio, Settings2, Shield, Trophy, UserRoundMinus, Users, WifiOff, X } from "lucide-react";
import { eventRoomStore, useEventRoomStore, type EventRoomStoreState } from "../stores/event-room-store";
import { useSettingsStore } from "../stores/settings-store";
import { displayEventName } from "../features/event/event-name";
import { EventOverallResults, EventRoundsReview, EventRoundResults } from "../features/event/EventFinalReview";
import { EventHostInvite, shouldShowEventHostInvite } from "../features/event/EventHostInvite";
import { EventChartPicker } from "../features/event/EventChartPicker";
import { EventConfirmDialog, type EventConfirmation } from "../features/event/EventConfirmDialog";
import {
  describeEventRoomError, eventChartLabel, eventMetricLabel, eventEndReasonLabel, eventRoundHeading,
  eventTypeLabel, hostDisconnectSeconds, participantStatusLabel, participationSummary, startRoundBlockReason,
} from "../features/event/event-presentation";
import { getDifficultyBadgeClass, getDifficultyBadgeLabel } from "../features/room/presentation-shared";
import { canUseEventUiAction, type EventUiAction } from "../services/event-action-policy";

const secondaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/15 px-3 text-sm font-bold text-zinc-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40";
const primaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-sm font-black text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40";
const railPanel = "min-w-0 rounded-xl border border-white/10 bg-[#252526] p-4";
const railHeading = "mb-3 flex items-center gap-2 text-sm font-black";
const waitingForPick = "Hostが選曲しています。";
const connectionBadge = {
  CONNECTED: { label: "接続中", dot: "bg-emerald-400" },
  DISCONNECTED: { label: "切断中", dot: "bg-amber-400" },
  LEFT: { label: "退出", dot: "bg-zinc-500" },
  KICKED: { label: "Kick済み", dot: "bg-red-400" },
} satisfies Record<EventParticipantState["connection_state"], { label: string; dot: string }>;

type ConfirmationRequest = EventConfirmation & {
  action: EventUiAction;
  send: () => boolean;
  scope: string;
};

function Badge({ children, accent = false }: { children: ReactNode; accent?: boolean }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-bold ${accent ? "border-cyan-400/25 bg-cyan-400/10 text-cyan-200" : "border-white/10 bg-white/5 text-zinc-200"}`}>{children}</span>;
}

function Troubleshooting({ details }: { details: string }) {
  return (
    <details className="mt-1.5">
      <summary className="w-fit cursor-pointer text-xs font-bold underline-offset-2 hover:underline">トラブルの詳細</summary>
      <p className="mt-2 whitespace-pre-wrap break-words rounded-md border border-current/10 bg-black/20 px-2 py-1.5 font-mono text-xs [overflow-wrap:anywhere]">{details}</p>
    </details>
  );
}

function RoomError({ guidance, details, onClose }: { guidance: string; details: string; onClose?: () => void }) {
  return (
    <section className="flex shrink-0 items-start gap-2.5 rounded-xl border border-red-400/25 bg-red-950/40 p-3 text-red-100">
      <CircleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-red-300" />
      <div className="min-w-0 flex-1">
        <p role="alert" className="text-sm font-bold leading-relaxed">{guidance}</p>
        <Troubleshooting details={details} />
      </div>
      {onClose ? <button type="button" aria-label="エラーを閉じる" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-md hover:bg-red-400/15"><X size={16} aria-hidden="true" /></button> : null}
    </section>
  );
}

function SongHero({ title, chart, phase, roundHeading, metric, invalidated }: {
  title: string;
  chart: EventChart | null;
  phase: string;
  roundHeading: string;
  metric: string;
  invalidated: boolean;
}) {
  return (
    <section className="flex shrink-0 items-start gap-3 rounded-xl border border-white/10 border-l-cyan-400/70 bg-gradient-to-r from-[#192c32] to-[#252526] p-3.5 sm:gap-4 sm:p-5">
      <div className="hidden size-12 shrink-0 place-items-center self-center rounded-xl border border-cyan-400/20 bg-cyan-400/10 text-cyan-300 sm:grid"><Disc3 size={25} aria-hidden="true" /></div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2"><Badge accent>{phase}</Badge><span className="text-xs font-bold tabular-nums text-zinc-300">{roundHeading}</span></div>
        <h2 className="text-xl font-black leading-tight [overflow-wrap:anywhere] sm:text-[1.65rem]">{title}</h2>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-bold text-zinc-300">
          {chart ? <span className={`rounded-md px-2 py-0.5 tabular-nums ${getDifficultyBadgeClass(chart.expected_key.difficulty)}`}>{chart.expected_key.play_style} {getDifficultyBadgeLabel(chart.expected_key.difficulty)} Lv{chart.display.level ?? "-"}</span> : null}
          <span>{metric}</span>
          {invalidated ? <span className="rounded bg-amber-400/10 px-1.5 py-0.5 text-amber-200">無効</span> : null}
        </div>
      </div>
    </section>
  );
}

function PlayerCard({ player, isSelf, hostId, eligible, kickDisabled, onKick }: {
  player: EventParticipantState;
  isSelf: boolean;
  hostId: string;
  eligible: boolean;
  kickDisabled: boolean;
  onKick?: () => void;
}) {
  const connection = connectionBadge[player.connection_state];
  const status = player.round_status !== null || player.pending_next || player.connection_state === "KICKED" || player.connection_state === "LEFT"
    ? participantStatusLabel(player)
    : eligible ? "この曲に参加" : "参加中";
  const statusClass = player.round_status === "SUBMITTED" ? "bg-emerald-400/10 text-emerald-300"
    : player.round_status === "PENDING" || player.pending_next ? "bg-amber-400/10 text-amber-200"
      : "bg-white/[0.07] text-zinc-300";

  return (
    <article className={`event-player flex min-w-0 flex-col gap-1.5 rounded-lg border px-2.5 py-2.5 sm:px-3 ${isSelf ? "border-cyan-400/45 bg-[#173038]" : "border-white/10 bg-[#252526]"}`}>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          {isSelf ? <p className="text-[11px] font-bold text-cyan-300">{player.player_id === hostId ? "あなた・Host" : "あなた"}</p> : null}
          <h3 className="text-sm font-black leading-snug [overflow-wrap:anywhere]">{player.display_name}</h3>
        </div>
        {onKick ? (
          <button type="button" disabled={kickDisabled} aria-label={`${player.display_name}の管理`} title="参加者をKick" onClick={onKick} className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded text-zinc-400 hover:bg-red-400/10 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-40">
            <UserRoundMinus size={15} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold">
        <span className="inline-flex items-center gap-1 text-zinc-300"><span className={`size-1.5 rounded-full ${connection.dot}`} aria-hidden="true" />{connection.label}</span>
        <span className={`rounded px-1.5 py-0.5 ${statusClass}`}>{status}</span>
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

export function EventRoomPage({ onReturnToEntry }: { onReturnToEntry: () => void }) {
  const state = useEventRoomStore((value) => value);
  const apiBaseUrl = useSettingsStore((value) => value.saved.apiBaseUrl);
  const [nowMs, setNowMs] = useState(Date.now);
  const [selection, setSelection] = useState<{ scope: string; chart: ChartSearchEntry } | null>(null);
  const [viewedRoundId, setViewedRoundId] = useState<string | null>(null);
  const [resultTab, setResultTab] = useState<"ROUND" | "OVERALL">("ROUND");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const stageRef = useRef<HTMLElement>(null);
  const snapshot = state.snapshot;
  const deadline = snapshot?.host_disconnect_deadline;
  useEffect(() => {
    if (!deadline) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const leaveRoom = () => { eventRoomStore.disconnect(); onReturnToEntry(); };
  const error = state.errorMessage ? describeEventRoomError(state.errorCode, state.errorMessage)
    : state.connectionStatus === "DISCONNECTED" ? describeEventRoomError("RECONNECTING", state.connectionDetail) : null;
  const dismissError = state.errorMessage ? eventRoomStore.clearError : undefined;
  if (!snapshot) {
    return (
      <div id="visual-capture-root" className="flex h-full min-w-0 flex-col items-start gap-4 bg-[#1e1e1e] p-4 text-white sm:p-6">
        {error ? <RoomError {...error} {...(dismissError ? { onClose: dismissError } : {})} /> : <p role="status">開催へ接続しています…</p>}
        <button type="button" className={secondaryButton} onClick={leaveRoom}><ArrowLeft size={16} aria-hidden="true" />合同・大会へ戻る</button>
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
  const seats = participants.filter((player) => player.connection_state === "CONNECTED" || player.connection_state === "DISCONNECTED").length;
  const done = participants.filter((player) => playing.has(player.player_id) && player.round_status !== null && player.round_status !== "PENDING").length;
  const remaining = Math.max(0, playing.size - done);
  const summary = participationSummary(snapshot);
  const metricLabel = eventMetricLabel(snapshot.settings.win_metric);
  const eventName = displayEventName(snapshot.settings);
  const mode = eventTypeLabel(snapshot);
  const role = isHost ? snapshot.host.plays ? "主催者（プレーあり）" : "主催者（進行のみ）" : "参加者";
  const disconnectSeconds = hostDisconnectSeconds(snapshot, nowMs);
  const reconnecting = state.connectionStatus !== "CONNECTED";
  const sending = state.submissionRequestId !== undefined && state.pendingMutationRequestIds.includes(state.submissionRequestId);
  const canUse = (action: EventUiAction) => allowsAction(state, action);
  const showSkip = active && self?.round_status === "PENDING" && playing.has(self.player_id);
  const chart = snapshot.selected_chart;
  const pickerScope = JSON.stringify([apiBaseUrl, snapshot.room_id, snapshot.generation, snapshot.event_id, snapshot.selection_revision, snapshot.phase, snapshot.host.connected, snapshot.settings.play_style]);
  const selectedChart = selection?.scope === pickerScope ? selection.chart : null;
  const roundHeading = lobby ? "" : final && !state.resultsSyncComplete ? "曲数を確認中" : eventRoundHeading(snapshot, state.resultRounds);
  const viewedIndex = state.resultRounds.findIndex((round) => round.round_id === viewedRoundId);
  const viewedRound = state.resultRounds[viewedIndex];
  const heroChart = viewedRound?.chart ?? chart;
  const phaseLabel = viewedRound || roundResult ? "曲別結果" : final ? "最終結果" : lobby ? "待機室" : active ? "プレー・提出待ち" : chart ? "Host開始待ち" : "選曲";
  const songTitle = heroChart?.display.title ?? (final ? "開催終了" : lobby ? "参加者を待っています" : "譜面を選択");
  const noValidRounds = final && state.resultsSyncComplete && state.resultRounds.every((round) => round.invalidated_at !== null);
  const showOverall = tournament && resultTab === "OVERALL";
  const showFinalRoundHistory = final && !showOverall && state.resultRounds.length > 0;
  const invalidationId = active ? snapshot.current_round_id : snapshot.latest_result?.round_id;
  const invalidationTitle = active ? chart?.display.title : snapshot.latest_result?.chart.display.title;
  const canInvalidate = invalidationId && (active || snapshot.latest_result?.invalidated_at === null);
  const scope = confirmationScope(state);
  const ask = (action: EventUiAction, options: EventConfirmation, send: () => boolean) => {
    if (canUse(action)) setConfirmation({ action, scope, send, ...options });
  };
  const confirmStart = () => {
    if (tournament) {
      ask("START_EVENT", { title: "大会を開始しますか？", description: `参加者${seats}人で開始します。この人数で順位の配点が決まり、開始後は新しい参加者を追加できません。`, confirmLabel: "大会を開始", tone: "primary" }, eventRoomStore.startEvent);
    } else {
      eventRoomStore.startEvent();
    }
  };
  const confirmSkip = () => ask("SKIP", {
    title: "この曲をスキップしますか？",
    description: `自分を欠場として確定します。この曲への提出はできなくなります。${tournament ? "大会では0ptです。" : ""}`,
    confirmLabel: "スキップする", tone: "warning",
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
    guide = "確定した曲の結果を閲覧しています。";
  } else if (lobby) {
    guide = isHost ? "参加者を確認して開催を開始します。" : "Hostの開催開始を待っています。";
    if (isHost) {
      blocker = seats === 0 ? "参加者が1人以上そろうと開始できます。" : null;
      primaryAction = <button type="button" className={primaryButton} disabled={!canUse("START_EVENT")} onClick={confirmStart}>開催開始<ArrowRight size={16} aria-hidden="true" /></button>;
    }
  } else if (picking && !chart) {
    guide = isHost ? "参加者と共有する譜面を確定してください。" : waitingForPick;
    if (isHost) primaryAction = <button type="button" className={primaryButton} disabled={!canUse("CONFIRM_PICK") || !selectedChart} onClick={() => { if (selectedChart) eventRoomStore.confirmPick(selectedChart.chart_key); }}>この譜面を確定<ArrowRight size={16} aria-hidden="true" /></button>;
  } else if (picking) {
    guide = isHost ? "通話・配信で曲と開始を共有したら、プレーを始めてください。" : self?.pending_next ? "次の曲から参加します。" : "ゲーム内で準備して、Hostの開始を待っています。";
    if (isHost) {
      blocker = startRoundBlockReason(snapshot);
      primaryAction = <button type="button" className={primaryButton} disabled={blocker !== null || !canUse("START_ROUND")} onClick={() => eventRoomStore.startRound()}>この曲のプレーを開始<ArrowRight size={16} aria-hidden="true" /></button>;
    }
  } else if (active) {
    guide = "スコアと順位は曲の結果が確定してから表示します。";
    if (showSkip) primaryAction = <button type="button" className={`${secondaryButton} border-amber-400/25 text-amber-100`} disabled={!canUse("SKIP")} onClick={confirmSkip}><Flag size={15} aria-hidden="true" />この曲をスキップする</button>;
  } else if (roundResult) {
    guide = isHost ? "曲の結果を確認して次の選曲へ進みます。" : "Hostが次の曲を選ぶまでお待ちください。";
    if (isHost) primaryAction = <button type="button" className={primaryButton} disabled={!canUse("NEXT_PICK")} onClick={() => { setSelection(null); eventRoomStore.nextPick(); }}>次の曲を選ぶ<ArrowRight size={16} aria-hidden="true" /></button>;
  } else {
    guide = "この端末に保存した結果は開催履歴で確認できます。";
    primaryAction = <button type="button" className={primaryButton} onClick={leaveRoom}><ArrowLeft size={16} aria-hidden="true" />合同・大会へ戻る</button>;
  }

  return (
    <div id="visual-capture-root" className="flex h-full min-w-0 flex-col overflow-hidden bg-[#1e1e1e] text-white">
      {disconnectSeconds !== null ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-amber-400/40 bg-amber-300 px-3 py-2 text-xs text-[#251708] sm:px-5">
          <strong className="inline-flex items-center gap-2 text-sm font-black tabular-nums"><WifiOff size={17} aria-hidden="true" />{`Host再接続待ち・残り ${disconnectSeconds}秒`}</strong>
          <span className="font-bold">結果は引き続き提出できます。進行・スキップは一時停止中です。</span>
        </div>
      ) : null}
      <header className="shrink-0 border-b border-white/10 bg-[#252526] px-3 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="min-w-0 text-lg font-black leading-tight [overflow-wrap:anywhere] sm:text-2xl">{eventName}</h1>
          <div className="flex flex-wrap gap-1.5">
            <Badge accent>{tournament ? <Trophy size={13} aria-hidden="true" /> : <Users size={13} aria-hidden="true" />}{mode}</Badge>
            <Badge>{isHost ? <Shield size={13} aria-hidden="true" /> : null}{role}</Badge>
            <Badge>{snapshot.settings.play_style}</Badge>
            <Badge>{metricLabel}</Badge>
          </div>
        </div>
      </header>

      <div className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[minmax(0,1fr)] lg:gap-4 lg:overflow-hidden lg:p-4">
        <section ref={stageRef} aria-label="開催の進行" className="custom-scrollbar flex min-h-0 min-w-0 shrink-0 flex-col gap-3 lg:overflow-y-auto">
          {error ? <RoomError {...error} {...(dismissError ? { onClose: dismissError } : {})} /> : reconnecting ? (
            <p role="status" className="flex shrink-0 items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm font-bold text-amber-100"><Radio size={16} aria-hidden="true" />開催との接続を確認しています…</p>
          ) : null}
          {viewedRound ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/20 bg-cyan-400/10 px-3 py-2 text-sm text-cyan-100">
              <span className="flex items-center gap-1.5 font-bold"><History size={16} aria-hidden="true" />過去曲を閲覧中</span>
              <button type="button" className={secondaryButton} onClick={() => setViewedRoundId(null)}><ArrowLeft size={16} aria-hidden="true" />現在の開催へ戻る</button>
            </div>
          ) : null}
          <SongHero title={songTitle} chart={heroChart} phase={phaseLabel}
            roundHeading={viewedRound ? `第${viewedIndex + 1}曲／全${state.resultRounds.length}曲` : roundHeading}
            metric={metricLabel} invalidated={viewedRound ? viewedRound.invalidated_at !== null : Boolean(roundResult && snapshot.latest_result?.invalidated_at)}
          />

          {viewedRound ? (
            <section className={railPanel}>
              <EventRoundResults key={viewedRound.round_id} entries={viewedRound.results} metricLabel={metricLabel} isTournament={tournament} selfPlayerId={state.playerId} showAllInitially={isHost} />
            </section>
          ) : final || roundResult ? (
            <section className={railPanel} aria-label={final ? "最終結果" : "曲別結果"}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-black"><Trophy size={18} aria-hidden="true" className="text-cyan-300" />{final ? "最終結果" : `${roundHeading}の結果`}</h2>
                {tournament ? (
                  <div role="group" aria-label="結果の表示" className="flex gap-1 rounded-lg border border-white/10 bg-[#1a1a1e] p-1">
                    {(["ROUND", "OVERALL"] as const).map((tab) => (
                      <button key={tab} type="button" aria-pressed={resultTab === tab} onClick={() => setResultTab(tab)}
                        className="min-h-8 rounded-md border border-transparent px-3 text-sm font-bold text-zinc-300 hover:text-white aria-pressed:border-cyan-400/30 aria-pressed:bg-cyan-400/10 aria-pressed:text-cyan-100">
                        {tab === "ROUND" ? "曲別" : "総合"}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              {final ? (
                <div className="mb-4 space-y-1 rounded-lg border border-white/10 bg-[#1a1a1e] px-3 py-2.5 text-sm text-zinc-300">
                  <p>終了理由：{eventEndReasonLabel(snapshot.end_reason)}</p>
                  {!state.resultsSyncComplete ? <p role="status" className="text-amber-200">結果を読み込み中です。受信済みの結果を表示しています。</p> : null}
                </div>
              ) : null}
              {noValidRounds ? (
                <p className={`text-sm text-zinc-300 ${showFinalRoundHistory ? "mb-4" : ""}`}>
                  {state.resultRounds.length > 0 ? "有効な確定曲はありません。" : "確定した曲はありません。"}
                  {tournament ? "優勝者はありません。" : ""}
                </p>
              ) : null}
              {showFinalRoundHistory ? (
                <EventRoundsReview rounds={state.resultRounds} metricLabel={metricLabel} isTournament={tournament} selfPlayerId={state.playerId} showHighlights={!noValidRounds} showAllInitially={isHost} />
              ) : showOverall && !noValidRounds && (!final || state.resultsSyncComplete || snapshot.overall_results?.length) ? (
                <EventOverallResults entries={snapshot.overall_results ?? []} selfPlayerId={state.playerId} showHighlights />
              ) : !final && !showOverall ? (
                <EventRoundResults key={snapshot.latest_result?.round_id} entries={snapshot.latest_result?.results ?? []} metricLabel={metricLabel} isTournament={tournament} selfPlayerId={state.playerId} showAllInitially={isHost} />
              ) : null}
            </section>
          ) : (
            <>
              {picking && !chart && isHost ? <EventChartPicker key={pickerScope} apiBaseUrl={apiBaseUrl} roomId={snapshot.room_id} playStyle={snapshot.settings.play_style} enabled={canUse("CONFIRM_PICK")} selected={selectedChart} onSelect={(candidate) => setSelection(candidate ? { scope: pickerScope, chart: candidate } : null)} /> : null}
              {active ? (
                <div className="shrink-0 space-y-2 rounded-xl border border-white/10 bg-[#252526] px-3 py-2.5 sm:px-4">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="text-sm font-black tabular-nums">{`提出・欠場確定 ${done}/${playing.size}人`}</span>
                    <span className="text-xs font-bold tabular-nums text-zinc-300">未確定 {remaining}人</span>
                  </div>
                  <div role="progressbar" aria-label="提出・欠場確定人数" aria-valuemin={0} aria-valuemax={playing.size || 1} aria-valuenow={done} className="h-1.5 overflow-hidden rounded-full bg-black/40">
                    <div className="h-full rounded-full bg-emerald-400" style={{ width: `${playing.size ? 100 * done / playing.size : 0}%` }} />
                  </div>
                </div>
              ) : null}
              {active && self ? (
                <section className="shrink-0 rounded-xl border border-white/10 bg-[#252526] px-3 py-2.5 sm:px-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="flex items-center gap-2 text-sm font-black"><Headphones size={16} aria-hidden="true" className="text-cyan-300" />あなたの提出</h2>
                    <Badge accent={self.round_status === "SUBMITTED"}>{sending && showSkip ? "送信中" : participantStatusLabel(self)}</Badge>
                    {!reconnecting && !sending && showSkip && !state.sourceUnavailableMessage ? <p className="text-xs text-zinc-300">プレー結果は連携ツールから自動送信します。</p> : null}
                  </div>
                  {state.sourceUnavailableMessage && showSkip ? (
                    <div className="mt-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-amber-100">
                      <p role="alert" className="flex items-center gap-2 text-sm font-bold"><CircleAlert size={16} aria-hidden="true" />連携ツールを利用できません。</p>
                      <p className="mt-1 text-xs">連携ツールの状態を確認して、復旧をお待ちください。{canUse("SKIP") ? "必要ならこの曲をスキップできます。" : ""}</p>
                      <Troubleshooting details={state.sourceUnavailableMessage} />
                    </div>
                  ) : null}
                </section>
              ) : null}
              <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs font-bold tabular-nums text-zinc-400">
                <h2 className="flex items-center gap-2 text-sm text-white"><Users size={17} aria-hidden="true" className="text-cyan-300" />{lobby ? `参加者 ${seats}/20人` : `参加者 ${seats}人`}</h2>
                <span>接続 {summary.connected}人</span>
                {!lobby ? <span>この曲の対象 {summary.target}人</span> : null}
                {summary.pendingNext > 0 ? <span className="text-amber-200">次曲から参加 {summary.pendingNext}人</span> : null}
              </div>
              <div className="event-player-grid custom-scrollbar grid max-h-96 min-h-16 grid-cols-2 content-start gap-2 overflow-y-auto pr-1 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-cyan-400 lg:min-h-28 lg:max-h-none lg:flex-1 lg:grid-cols-4" tabIndex={0} aria-label="参加対象・接続・提出状況">
                {participants.length === 0 ? (
                  <p className="col-span-full rounded-xl border border-dashed border-white/15 px-3 py-5 text-sm text-zinc-400">参加者はいません。{isHost ? "Hostは待機または終了できます。" : ""}</p>
                ) : participants.map((player) => (
                  <PlayerCard key={player.player_id} player={player} isSelf={player.player_id === state.playerId} hostId={snapshot.host.player_id} eligible={eligible.has(player.player_id)}
                    kickDisabled={!canUse("KICK")}
                    {...(isHost && player.player_id !== snapshot.host.player_id && player.connection_state !== "KICKED" ? {
                      onKick: () => ask("KICK", { title: "参加者をKickしますか？", description: `${player.display_name}さんをKickします。この開催には再参加できません。提出済みの結果は保持されます。`, confirmLabel: "Kickする", tone: "danger" }, () => eventRoomStore.kick(player.player_id)),
                    } : {})}
                  />
                ))}
              </div>
            </>
          )}
        </section>

        <aside aria-label="開催の詳細" className="custom-scrollbar min-w-0 shrink-0 space-y-3 lg:overflow-y-auto">
          {shouldShowEventHostInvite(isHost, snapshot.phase) ? <EventHostInvite eventName={eventName} roomId={snapshot.room_id} joinCode={snapshot.settings.join_code} /> : null}
          <section className={railPanel}>
            <h2 className={railHeading}><Info size={17} aria-hidden="true" className="text-cyan-300" />開催情報</h2>
            <dl className="divide-y divide-white/10 text-sm">
              {([["モード", mode], ["プレースタイル", snapshot.settings.play_style], ["勝敗指標", metricLabel], ["参加者", `${seats}/20`], ["Host", snapshot.host.plays ? "プレー兼任" : "進行のみ"]] as const).map(([key, value]) => (
                <div key={key} className="flex flex-wrap justify-between gap-x-3 py-1.5"><dt className="text-zinc-400">{key}</dt><dd className="font-bold tabular-nums">{value}</dd></div>
              ))}
            </dl>
          </section>
          <section className={railPanel}>
            <h2 className={railHeading}><ListMusic size={17} aria-hidden="true" className="text-cyan-300" />ここまでの曲</h2>
            {state.resultRounds.length ? (
              <ol className="space-y-1.5">
                {state.resultRounds.map((round, index) => (
                  <li key={round.round_id}>
                    <button type="button" aria-pressed={viewedRoundId === round.round_id} onClick={() => viewRound(round.round_id)} className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-[#1a1a1e] p-2 text-left hover:bg-white/5 aria-pressed:border-cyan-400/40 aria-pressed:bg-cyan-400/10">
                      <span className="shrink-0 text-xs font-bold tabular-nums text-zinc-400">第{index + 1}曲</span>
                      <span className="min-w-0 flex-1 text-xs font-bold [overflow-wrap:anywhere]">{eventChartLabel(round.chart)}</span>
                      {round.invalidated_at ? <span className="shrink-0 rounded bg-amber-400/10 px-1.5 py-0.5 text-xs text-amber-200">無効</span> : <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-zinc-400" />}
                    </button>
                  </li>
                ))}
              </ol>
            ) : <p className="text-xs text-zinc-400">曲別結果はここに表示されます。</p>}
          </section>
          {!final ? (
            <details className={`group ${railPanel}`}>
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-black [&::-webkit-details-marker]:hidden">
                <Settings2 size={17} aria-hidden="true" className="text-cyan-300" />開催の管理<ChevronDown size={16} aria-hidden="true" className="ml-auto text-zinc-400 group-open:rotate-180" />
              </summary>
              <div className="mt-3 grid gap-2">
                {isHost ? (
                  <>
                    {picking && chart ? <button type="button" className={secondaryButton} disabled={!canUse("CANCEL_PICK")} onClick={() => ask("CANCEL_PICK", { title: "譜面を選び直しますか？", description: "確定した譜面を取り消します。新しい譜面を選んだら参加者に共有してください。", confirmLabel: "選び直す", tone: "warning" }, eventRoomStore.cancelPick)}>選び直す</button> : null}
                    {active ? <button type="button" className={`${secondaryButton} border-amber-400/25 text-amber-100`} disabled={!canUse("CLOSE_ROUND")} onClick={() => ask("CLOSE_ROUND", { title: "未提出を締め切りますか？", description: `未提出の${remaining}人を欠場として締め切ります。以降、この曲への提出はできません。${tournament ? "欠場は0ptです。" : ""}`, confirmLabel: "未提出を締め切る", tone: "warning" }, eventRoomStore.closeRound)}>未提出を締め切る</button> : null}
                    {invalidationId ? <button type="button" className={`${secondaryButton} border-red-400/25 text-red-200`} disabled={!canInvalidate || !canUse("INVALIDATE_ROUND")} onClick={() => ask("INVALIDATE_ROUND", { title: "曲を無効にしますか？", description: `「${invalidationTitle ?? "この曲"}」を全員の集計から除外します。曲の履歴は保持されます。`, confirmLabel: "曲を無効にする", tone: "danger" }, () => eventRoomStore.invalidateRound(invalidationId))}>{picking ? "前の曲を無効にする" : "この曲を無効にする"}</button> : null}
                    <button type="button" className={`${secondaryButton} border-red-400/25 bg-red-400/10 text-red-200 hover:bg-red-400/20`} disabled={!canUse("END_EVENT")} onClick={() => ask("END_EVENT", { title: "開催を終了しますか？", description: "参加者全員の開催が終了します。進行中の曲は無効になります。", confirmLabel: "開催を終了", tone: "danger" }, eventRoomStore.endEvent)}>開催を終了</button>
                  </>
                ) : (
                  <button type="button" className={`${secondaryButton} border-red-400/25 text-red-200`} disabled={!canUse("LEAVE")} onClick={() => ask("LEAVE", { title: "開催から退出しますか？", description: "退出後に参加し直した場合は次の曲から参加します。確定済みの曲には戻れません。", confirmLabel: "開催から退出", tone: "danger" }, eventRoomStore.leave)}>{state.leavePending ? "退出処理中…" : "開催から退出"}</button>
                )}
              </div>
            </details>
          ) : null}
        </aside>
      </div>

      <footer className="event-main-action flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-white/10 bg-[#252526] px-3 py-2.5 shadow-[0_-8px_20px_#0004] sm:px-5 sm:py-3">
        <div className="min-w-0 flex-1 basis-full text-xs leading-relaxed text-zinc-300 sm:basis-0 sm:text-sm">
          <p>{guide}</p>
          {blocker ? <p className="font-bold text-amber-200">{blocker}</p> : null}
        </div>
        {primaryAction}
      </footer>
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
