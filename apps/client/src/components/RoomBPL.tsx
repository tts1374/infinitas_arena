import { useText } from "../i18n";
import { RoomPadButton, useRoomPad } from "../features/room/RoomGamepad";
import { RoomSkipButton } from "./RoomSkipButton";
import {
    User, CheckCircle2, Circle, LogOut,
    Database, Swords, Music, Copy, Check, Clock, MessageSquare
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { RoomPickDecisionCutIn, RoomSearchModalGate } from '../features/room/presentation-components';
import {
    formatCountdown,
    formatOrdinal,
    getDifficultyBadgeClass,
    getDifficultyBadgeLabel,
    maskJoinCode,
    type RoomHistoryItem,
    type RoomPlayerStatusLabel,
    type RoomSong
} from '../features/room/presentation-shared';
import { resolveSongVersionLabel } from './SongSearchModalView';
import { SongUnlockUnsetBadge } from './SongUnlockSummary';
import { PLAYER_STATUS_LABELS, type RoomSearchModalContent } from './RoomArena';

export type Song = RoomSong;
export type HistoryItem = RoomHistoryItem;

export interface ResultPhasePlayerSummary {
    metricValue: number | null;
    stagePoints: number;
    totalPoints: number;
    outcome: 'WINNER' | 'LOSER' | 'DRAW';
}

export interface FinalResultPlayerSummary {
    totalPoints: number;
    isWinner: boolean;
}

export interface RoomBPLPlayer {
    id: string;
    name: string;
    isReady: boolean;
    isHost: boolean;
    songUnlockUnset?: boolean;
    side: 'LEFT' | 'RIGHT';
}

export interface RoomBPLLogEntry {
    id: string;
    text: string;
    tone?: 'default' | 'accent';
}

export interface RoomBPLControlledState {
    roomStatus: 'WAITING' | 'SELECTING' | 'PLAYING' | 'RESULT' | 'CLOSED';
    isReady: boolean;
    closeReason: string;
    ratingNotice?: string;
    resultTimer: number;
    currentTurn: number;
    roundCount: number;
    picks: (Song | null)[];
    history: HistoryItem[];
    showSearch: boolean;
    lastPickedSong: Song | null;
    showCutIn: boolean;
    copiedId: boolean;
    copiedCode: boolean;
    lobbyTimer: number;
    roomId: string;
    joinCode: string;
    lobbyActions?: ReactNode;
    battleModeLabel?: string;
    playTime: number;
    playingPhase: 'MUSIC_SELECT' | 'PLAY_START' | 'IN_PLAY';
    playingCountdownSeconds?: number | null;
    playingContent?: ReactNode;
    unlockSummary?: ReactNode;
    playingMatchInfo?: readonly { label: string; value: string }[];
    playerStatus: Record<string, RoomPlayerStatusLabel>;
    playerMetrics?: Record<string, number | null>;
    metricLabel?: string;
    resultPlayers?: Record<string, ResultPhasePlayerSummary>;
    resultRegulationLabel?: string;
    finalResultPlayers?: Record<string, FinalResultPlayerSummary>;
    finalWinningPlayerName?: string;
    isHost: boolean;
    players: RoomBPLPlayer[];
    logs?: RoomBPLLogEntry[];
    quickChat?: ReactNode;
    quickChatBubbles?: Record<string, string>;
    roundPickerNames?: Array<string | null>;
    selfPlayerId?: string;
    disablePrimaryAction?: boolean;
    startBlockedReason?: string;
    disableLeave?: boolean;
    searchModal: RoomSearchModalContent;
    onCopyRoomId?: () => void;
    onCopyJoinCode?: () => void;
    onOpenSearch?: () => void;
    onPrimaryAction?: () => void;
    onSkip?: (playerId: string) => void;
    onProceedToResult?: () => void;
    onLeaveRoom?: () => void;
    onRemakeStage?: () => void;
}

export function RoomBPLPresentational(props: RoomBPLControlledState) {
    return <RoomBPL {...props} />;
}

const BPL_MUSIC_SELECT_SECONDS = 45;
const BPL_PLAY_START_SECONDS = 10;
const BPL_PLAY_BEGIN_SECONDS = BPL_MUSIC_SELECT_SECONDS + BPL_PLAY_START_SECONDS;
const BPL_STAGE_COUNT = 4;
const BPL_REGULATION_LABEL = `${BPL_STAGE_COUNT} STAGES`;

export default function RoomBPL({
    roomStatus,
    isReady,
    closeReason,
    ratingNotice,
    resultTimer,
    currentTurn,
    roundCount,
    picks,
    history,
    showSearch,
    lastPickedSong,
    showCutIn,
    copiedId,
    copiedCode,
    lobbyTimer,
    roomId,
    joinCode,
    lobbyActions,
    battleModeLabel = '',
    playTime,
    playingPhase,
    playingCountdownSeconds,
    playingContent,
    unlockSummary,
    playingMatchInfo,
    playerStatus,
    playerMetrics,
    metricLabel,
    resultPlayers,
    resultRegulationLabel,
    finalResultPlayers,
    finalWinningPlayerName,
    isHost,
    players,
    logs,
    quickChat,
    quickChatBubbles,
    roundPickerNames,
    selfPlayerId,
    disablePrimaryAction,
    startBlockedReason,
    disableLeave,
    searchModal,
    onCopyRoomId,
    onCopyJoinCode,
    onOpenSearch,
    onPrimaryAction,
    onSkip,
    onProceedToResult,
    onLeaveRoom,
    onRemakeStage,
}: RoomBPLControlledState) {
  const t = useText();
    const showStartBlockedReason = roomStatus === 'WAITING' && isHost && Boolean(startBlockedReason);
    const hasJoinCode = joinCode.trim().length > 0;
    const maskedJoinCode = hasJoinCode ? maskJoinCode(joinCode) : '';
    const handleCopyRoomId = () => {
        onCopyRoomId?.();
    };
    const handleCopyJoinCode = () => {
        onCopyJoinCode?.();
    };
    const resolvedPlayingCountdownSeconds = playingCountdownSeconds ?? (
        playingPhase === 'MUSIC_SELECT' ? Math.max(0, BPL_MUSIC_SELECT_SECONDS - playTime) :
            playingPhase === 'PLAY_START' ? Math.max(0, BPL_PLAY_BEGIN_SECONDS - playTime) :
                Math.max(0, playTime - BPL_PLAY_BEGIN_SECONDS)
    );
    const resolvedPlayerMetrics = playerMetrics ?? {};
    const resolvedMetricLabel = metricLabel ?? 'EX SCORE';
    const resolvedResultPlayers = resultPlayers ?? {};
    const resolvedResultRegulationLabel = resultRegulationLabel ?? BPL_REGULATION_LABEL;
    const resolvedLogs = logs ?? [];
    const pad = useRoomPad();
    const resolvedQuickChat = quickChat ?? null;
    const resolvedQuickChatBubbles = quickChatBubbles ?? {};
    const latestLogId = resolvedLogs[resolvedLogs.length - 1]?.id ?? '';
    const resolvedFinalResultPlayers = finalResultPlayers ?? {};
    const logsViewportRef = useRef<HTMLDivElement | null>(null);
    const totalStages = Math.max(1, picks.length);
    const currentPlayingSong = picks[roundCount - 1] || picks[totalStages - 1] || null;
    const currentResultSong = picks[roundCount - 1] || picks[totalStages - 1] || null;
    const currentPlayingSongVersion = resolveSongVersionLabel(currentPlayingSong?.version);
    const currentResultSongVersion = resolveSongVersionLabel(currentResultSong?.version);
    const currentPlayingSongPlayStyle = currentPlayingSong?.playStyle ?? '-';
    const currentPlayingSongDifficulty = currentPlayingSong?.difficulty ?? 'A';
    const currentPlayingSongLevel = currentPlayingSong?.level ?? '12';
    const currentResultSongPlayStyle = currentResultSong?.playStyle ?? '-';
    const currentResultSongDifficulty = currentResultSong?.difficulty ?? 'A';
    const currentResultSongLevel = currentResultSong?.level ?? '12';

    const resolvedSelfPlayerId = selfPlayerId ?? (isHost ? '1' : '2');
    const emphasizeLeave = roomStatus === 'WAITING' && players.some((player) => player.id === resolvedSelfPlayerId && player.songUnlockUnset);
    const resolvedFinalWinningPlayerName = finalWinningPlayerName ?? players[0]?.name ?? '';
    const primaryDisabled = disablePrimaryAction ?? false;
    const leaveDisabled = disableLeave ?? (roomStatus === 'SELECTING' || roomStatus === 'PLAYING');
    const leftPlayer = players[0] ?? { id: '1', name: '-', isReady: false, isHost: true, side: 'LEFT' as const };
    const rightPlayer = players[1] ?? { id: '2', name: '-', isReady: false, isHost: false, side: 'RIGHT' as const };
    const resolvedRoundPickerNames = roundPickerNames ?? Array.from(
        { length: totalStages },
        (_, index) => (index % 2 === 0 ? leftPlayer.name : rightPlayer.name),
    );
    const currentRoundPickerName = resolvedRoundPickerNames[roundCount - 1] ?? null;

    useEffect(() => {
        if (logsViewportRef.current) {
            logsViewportRef.current.scrollTop = logsViewportRef.current.scrollHeight;
        }
    }, [resolvedLogs.length, latestLogId]);

    return (
        <div className={`gp-room-layout flex h-screen w-screen bg-[#0f0f10] text-white font-sans ${unlockSummary ? 'overflow-x-hidden overflow-y-auto max-lg:flex-col' : 'overflow-hidden'} ${playingContent && roomStatus === 'PLAYING' ? 'room-live-layout' : ''}`}>

            {showCutIn ? <RoomPickDecisionCutIn song={lastPickedSong} /> : null}

            <RoomSearchModalGate
                modal={searchModal}
                isOpen={showSearch}
                onClose={() => undefined}
                onSelect={() => undefined}
            />

            {/* メイン対峙エリア */}
            <main className={`flex-1 flex flex-col p-8 relative ${unlockSummary ? 'min-w-0 max-lg:flex-none max-sm:p-3' : 'overflow-hidden'}`}>
                {/* HUD: Room Details (Top Left Stack) */}
                <div className={`absolute top-4 left-6 flex flex-col gap-2 z-10 pointer-events-auto ${unlockSummary ? 'max-xl:static max-xl:mb-2 max-xl:w-fit' : ''}`}>
                        <div className="bg-black/60 border border-white/10 backdrop-blur-md rounded-lg px-3 py-2 flex flex-col min-w-[200px]">
                            <span className="text-[9px] font-black text-gray-500 uppercase tracking-tighter mb-0.5">{t("match.roomId")}</span>
                            <div className="flex items-center justify-between gap-3">
                            <span className="font-mono font-bold text-cyan-500 text-xs truncate max-w-[120px]">{roomId || '-'}</span>
                            <button
                                onClick={handleCopyRoomId}
                                className="text-gray-500 hover:text-cyan-400 transition-colors shrink-0"
                            >
                                {copiedId ? <Check size={12} /> : <Copy size={12} />}
                            </button>
                        </div>
                    </div>
                    {hasJoinCode && (
                        <div className="bg-black/60 border border-white/10 backdrop-blur-md rounded-lg px-3 py-2 flex flex-col min-w-[200px]">
                            <span className="text-[9px] font-black text-gray-500 uppercase tracking-tighter mb-0.5">{t("match.joinCode")}</span>
                            <div className="flex items-center justify-between gap-3">
                                <span className="font-mono font-bold text-amber-500/50 text-sm tracking-[0.2em] truncate">{maskedJoinCode}</span>
                                <button
                                    onClick={handleCopyJoinCode}
                                    className="text-gray-500 hover:text-amber-400 transition-colors shrink-0"
                                >
                                    {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {/* HUD: Timer (Top Right) - Only show in WAITING state */}
                {roomStatus === 'WAITING' && (
                    <div className={`absolute top-4 right-6 z-10 flex items-center gap-3 pointer-events-auto ${lobbyActions && unlockSummary ? 'max-xl:static max-xl:mb-2 max-xl:self-end' : ''}`}>
                        <div className="bg-red-500/10 border border-red-500/20 backdrop-blur-md rounded-lg px-3 py-1.5 flex flex-col min-w-[80px] items-center">
                            <span className="text-[8px] font-black text-red-400 uppercase tracking-tighter flex items-center gap-1">
                                <Clock size={8} /> {t("match.timeLimit")}
                            </span>
                            <span className={`font-mono font-bold text-xs ${lobbyTimer < 60 ? 'text-red-500 animate-pulse' : 'text-gray-300'}`}>
                                {formatCountdown(lobbyTimer)}
                            </span>
                        </div>
                        {lobbyActions}
                    </div>
                )}

                {/* 上部：BPLシリーズ ロゴ風ヘッダー */}
                <header className={`flex justify-center ${unlockSummary ? 'mb-3' : 'mb-6'}`}>
                    <div className="flex items-center gap-3 sm:gap-6 bg-linear-to-b/srgb from-[#252526] to-transparent px-4 sm:px-12 py-4 rounded-b-3xl border-x border-b border-white/5">
                        <div className="text-right">
                            <p className="text-[10px] font-black text-cyan-500 uppercase tracking-[0.3em]">{t("match.battleMode")}</p>
                            <h2 className="text-2xl font-black italic tracking-tighter whitespace-nowrap">{battleModeLabel || '-'}</h2>
                        </div>
                        <div className="h-10 w-[1px] bg-white/10"></div>
                        <div className="text-left">
                            <p className="text-[10px] font-black text-gray-500 uppercase tracking-[0.3em]">{t("match.regulation")}</p>
                            <h2 className="text-2xl font-black italic tracking-tighter text-gray-300 whitespace-nowrap">{resolvedResultRegulationLabel}</h2>
                        </div>
                    </div>
                </header>
                {unlockSummary ? <div className="mb-3">{unlockSummary}</div> : null}
                {/* 中央：VS 対峙セクション */}
                <div className={`flex-1 flex items-center justify-between gap-8 relative ${unlockSummary ? 'px-2 lg:px-6 max-sm:flex-col max-sm:items-stretch' : 'px-10'}`}>

                    {/* 背景の巨大な "VS" タイポグラフィ */}
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <span className="text-[250px] font-black italic text-white/[0.02] select-none tracking-tighter">VS</span>
                    </div>

                    {/* 左プレイヤー (1P) */}
                    <div className={`relative flex-1 max-w-[400px] flex flex-col gap-4 transition-all ${leftPlayer.isReady ? 'scale-105' : ''}`}>
                        {resolvedQuickChatBubbles[leftPlayer.id] ? (
                            <div className="absolute top-[240px] left-[60%] z-30 min-w-max max-w-[240px] rounded-2xl border-2 border-cyan-500 bg-white px-4 py-2 text-left text-sm font-bold text-black shadow-[0_0_20px_rgba(0,0,0,0.5)] animate-in fade-in slide-in-from-top-2 duration-300">
                                {resolvedQuickChatBubbles[leftPlayer.id]}
                                <div className="absolute -top-2 left-4 border-solid border-b-8 border-x-8 border-t-0 border-b-white border-x-transparent" />
                            </div>
                        ) : null}
                        <div className={`h-[320px] rounded-3xl border-4 relative overflow-hidden flex flex-col items-center justify-center transition-all ${leftPlayer.isReady
                            ? (roomStatus === 'SELECTING' && currentTurn % 2 === 0 ? 'bg-cyan-500/20 border-white shadow-[0_0_80px_rgba(6,182,212,0.4)] ring-4 ring-cyan-500/50' : 'bg-cyan-500/10 border-cyan-500 shadow-[0_0_50px_rgba(6,182,212,0.2)]')
                            : 'bg-[#252526] border-white/10'
                            }`}>
                            {roomStatus === 'SELECTING' && currentTurn % 2 === 0 && (
                                <div className="absolute top-0 left-0 right-0 bg-cyan-500 text-black text-center py-1 font-black italic text-xs tracking-[0.3em] animate-pulse">
                                    {t("match.hostTurn")}
                                </div>
                            )}
                            <div className={`p-8 rounded-full mb-4 ${leftPlayer.isReady ? 'bg-cyan-500 text-black' : 'bg-gray-800 text-gray-500'}`}>
                                <User size={80} />
                            </div>
                            <h3 className="text-3xl font-black italic tracking-tight">{leftPlayer.name}</h3>
                            {leftPlayer.songUnlockUnset ? <SongUnlockUnsetBadge /> : null}
                            <p className="text-xs font-bold text-cyan-500 mt-2 uppercase tracking-widest">{t("match.hostFirst")}</p>

                            {/* ステータスバッジ */}
                            <div className="absolute bottom-4 left-4 bg-black/40 backdrop-blur-md px-3 py-1 rounded-full border border-white/10 flex items-center gap-2">
                                <span className="text-[10px] font-bold uppercase">{leftPlayer.isReady ? "READY" : t("match.waiting")}</span>
                            </div>
                        </div>
                        {leftPlayer.isReady && roomStatus === 'WAITING' && (
                            <div className="flex items-center justify-center gap-2 text-cyan-400 font-black italic animate-pulse">
                                <CheckCircle2 size={24} /> READY
                            </div>
                        )}
                        {roomStatus === 'SELECTING' && currentTurn % 2 === 0 && (
                            <button
                                onClick={() => onOpenSearch?.()}
                                className="bg-cyan-500 text-black py-4 rounded-2xl font-black italic text-xl shadow-lg shadow-cyan-500/20 hover:scale-105 transition-transform active:scale-95"
                            >
                                {t("match.selectMusic")}
                            </button>
                        )}
                    </div>

                    {/* 中央：VSエンブレム */}
                    <div className="z-10 bg-white text-black w-20 h-20 rounded-full flex items-center justify-center shadow-[0_0_30px_rgba(255,255,255,0.2)] border-8 border-[#0f0f10]">
                        <Swords size={32} />
                    </div>

                    {/* 右プレイヤー (2P) */}
                    <div className={`relative flex-1 max-w-[400px] flex flex-col gap-4 transition-all ${rightPlayer.isReady ? 'scale-105' : ''}`}>
                        {resolvedQuickChatBubbles[rightPlayer.id] ? (
                            <div className="absolute top-[240px] right-[60%] z-30 min-w-max max-w-[240px] rounded-2xl border-2 border-amber-500 bg-white px-4 py-2 text-left text-sm font-bold text-black shadow-[0_0_20px_rgba(0,0,0,0.5)] animate-in fade-in slide-in-from-top-2 duration-300">
                                {resolvedQuickChatBubbles[rightPlayer.id]}
                                <div className="absolute -top-2 right-4 border-solid border-b-8 border-x-8 border-t-0 border-b-white border-x-transparent" />
                            </div>
                        ) : null}
                        <div className={`h-[320px] rounded-3xl border-4 relative overflow-hidden flex flex-col items-center justify-center transition-all ${rightPlayer.isReady
                            ? (roomStatus === 'SELECTING' && currentTurn % 2 === 1 ? 'bg-amber-500/20 border-white shadow-[0_0_80px_rgba(245,158,11,0.4)] ring-4 ring-amber-500/50' : 'bg-amber-500/10 border-amber-500 shadow-[0_0_50px_rgba(245,158,11,0.2)]')
                            : 'bg-[#252526] border-white/10'
                            }`}>
                            {roomStatus === 'SELECTING' && currentTurn % 2 === 1 && (
                                <div className="absolute top-0 left-0 right-0 bg-amber-500 text-black text-center py-1 font-black italic text-xs tracking-[0.3em] animate-pulse">
                                    {t("match.guestTurn")}
                                </div>
                            )}
                            <div className={`p-8 rounded-full mb-4 ${rightPlayer.isReady ? 'bg-amber-500 text-black' : 'bg-gray-800 text-gray-500'}`}>
                                <User size={80} />
                            </div>
                            <h3 className="text-3xl font-black italic tracking-tight">{rightPlayer.name}</h3>
                            {rightPlayer.songUnlockUnset ? <SongUnlockUnsetBadge /> : null}
                            <p className="text-xs font-bold text-amber-500 mt-2 uppercase tracking-widest">{t("match.guestSecond")}</p>

                            <div className="absolute bottom-4 right-4 bg-black/40 backdrop-blur-md px-3 py-1 rounded-full border border-white/10 flex items-center gap-2">
                                <span className="text-[10px] font-bold uppercase">{rightPlayer.isReady ? "READY" : t("match.waiting")}</span>
                            </div>
                        </div>
                        {rightPlayer.isReady && roomStatus === 'WAITING' ? (
                            <div className="flex items-center justify-center gap-2 text-amber-500 font-black italic animate-pulse">
                                <CheckCircle2 size={24} /> READY
                            </div>
                        ) : roomStatus === 'WAITING' && (
                            <div className="flex items-center justify-center gap-2 text-gray-600 font-black italic">
                                <Circle size={24} /> {t("match.waiting")}
                            </div>
                        )}
                        {roomStatus === 'SELECTING' && currentTurn % 2 === 1 && (
                            <div className="bg-amber-500/10 text-amber-500 py-4 rounded-2xl font-black italic text-xl border-2 border-amber-500/50 text-center animate-pulse">
                                {t("match.selecting")}
                            </div>
                        )}
                    </div>
                </div>

                {/* 下部：ストラテジーエリア */}
                {roomStatus !== 'PLAYING' ? (
                    <footer className={`mt-4 flex h-52 gap-4 px-2 md:px-4 ${unlockSummary ? 'max-sm:h-auto max-sm:flex-col' : ''}`}>
                        <div className="flex min-w-0 flex-1 flex-col gap-3">
                            <div
                                className="grid h-24 gap-3"
                                style={{ gridTemplateColumns: `repeat(${totalStages}, minmax(0, 1fr))` }}
                            >
                                {picks.map((pick, index) => {
                                    const isHostTurn = index % 2 === 0;
                                    const fallbackLabel = resolvedRoundPickerNames[index] === 'SYSTEM RANDOM'
                                        ? 'SYSTEM RANDOM'
                                        : resolvedRoundPickerNames[index]
                                            ? `${resolvedRoundPickerNames[index]}'S PICK`
                                            : `${formatOrdinal(index + 1).toUpperCase()} PICK`;
                                    return (
                                        <div
                                            key={`pick-slot-${index}`}
                                            className={`rounded-2xl border p-3 flex flex-col justify-center transition-all ${pick
                                                ? (isHostTurn ? 'bg-cyan-500/10 border-cyan-500' : 'bg-amber-500/10 border-amber-500')
                                                : (isHostTurn ? 'bg-[#1a1a1b] border-white/5' : 'bg-[#1a1a1b] border-white/5 border-dashed')
                                                }`}
                                        >
                                            <span className="text-[9px] font-black text-gray-500 uppercase mb-0.5">{formatOrdinal(index + 1)} {t("match.match")}</span>
                                            <div className="flex flex-col font-bold">
                                                <span className={pick
                                                    ? 'text-white text-lg font-black italic truncate'
                                                    : (isHostTurn ? 'text-cyan-400/50' : 'text-amber-500/50')}
                                                >
                                                    {pick ? pick.title : fallbackLabel}
                                                </span>
                                                {pick?.artist ? (
                                                    <span className={`text-[10px] font-black italic tracking-widest leading-none truncate ${isHostTurn ? 'text-cyan-500' : 'text-amber-500'}`}>
                                                        {pick.artist}
                                                    </span>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="flex min-h-0 flex-1 gap-3">
                                <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-xl border border-white/5 bg-[#1a1a1b] p-3 overflow-hidden">
                                    <div className="flex items-center gap-3 text-gray-500 border-b border-white/5 pb-1">
                                        <MessageSquare size={14} />
                                        <span className="text-[10px] font-black uppercase tracking-widest">{t("match.chatLogs")}</span>
                                    </div>
                                    <div ref={logsViewportRef} className="min-h-0 flex-1 overflow-y-auto pr-2 text-sm custom-scrollbar space-y-1">
                                        {resolvedLogs.length === 0 ? (
                                            <p className="text-gray-500 italic">{t("match.waitingForReady")}</p>
                                        ) : resolvedLogs.map((entry) => (
                                            <p
                                                key={entry.id}
                                                className={entry.tone === 'accent' ? 'text-cyan-400/90 font-bold' : 'text-gray-300'}
                                            >
                                                {entry.text}
                                            </p>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className={`flex flex-col gap-2 rounded-2xl bg-white/5 p-4 ${pad?.inlineChat ? "w-64" : "w-56"}`}>
                            <div className={pad?.inlineChat ? "flex items-center gap-3" : "contents"}>
                                <RoomPadButton target="primary"
                                    onClick={() => onPrimaryAction?.()}
                                    disabled={primaryDisabled}
                                    aria-describedby={showStartBlockedReason ? 'bpl-start-blocked-reason' : undefined}
                                    className={`min-h-12 w-full flex-1 rounded-xl font-black italic text-xl transition-all active:scale-95 ${roomStatus === 'SELECTING'
                                        ? 'bg-gray-800 text-gray-600 cursor-not-allowed'
                                        : (primaryDisabled
                                            ? 'bg-gray-800 text-gray-500 cursor-not-allowed'
                                            : (isHost
                                            ? 'bg-cyan-500 text-black shadow-lg shadow-cyan-500/20 shadow-cyan-500/50'
                                            : (isReady ? 'border-2 border-amber-500 text-amber-500' : 'bg-white text-black shadow-xl'))
                                            )
                                        }`}
                                >
                                    {roomStatus === 'SELECTING' ? 'SELECTING...' : (isHost ? t("match.start") : (isReady ? 'CANCEL READY' : 'READY UP'))}
                                </RoomPadButton>
                                {pad?.inlineChat ? resolvedQuickChat : null}
                            </div>
                            {showStartBlockedReason ? (
                                <p id="bpl-start-blocked-reason" className="wrap-break-word text-xs font-bold text-amber-200">
                                    {startBlockedReason}
                                </p>
                            ) : null}
                        </div>
                    </footer>
                ) : (
                    <div className={`absolute inset-0 z-40 bg-[#0f0f10] flex flex-col p-12 ${playingContent ? 'room-live-overlay' : ''}`}>
                        {/* PLAYING HEADER */}
                        {playingContent ? (
                            <div className="room-live-round room-live-bpl-round">
                                <span className="room-live-stage-label">{formatOrdinal(roundCount)} {t("match.stage")}</span>
                                <div className="room-live-clock" data-phase={playingPhase}>
                                    <span>{playingPhase.replaceAll('_', ' ')}</span>
                                    <b>{resolvedPlayingCountdownSeconds}<span>sec</span></b>
                                    {playTime >= BPL_MUSIC_SELECT_SECONDS - 10 && playTime < BPL_MUSIC_SELECT_SECONDS &&
                                        <small>{t("match.startingSoon")}</small>}
                                    {playTime >= BPL_PLAY_BEGIN_SECONDS - 3 && playTime < BPL_PLAY_BEGIN_SECONDS &&
                                        <small>{t("match.go")}</small>}
                                </div>
                                <div className="room-live-bpl-track">
                                    <span className="text-[10px] text-cyan-400">{currentPlayingSongVersion}</span>
                                    <h2>{currentPlayingSong?.title}</h2>
                                    <p><span>{currentPlayingSongPlayStyle}</span>
                                        <span className={`${getDifficultyBadgeClass(currentPlayingSongDifficulty)} px-2 rounded-full`}>
                                            {getDifficultyBadgeLabel(currentPlayingSongDifficulty)}
                                        </span>
                                        <span>Lv{currentPlayingSongLevel}</span>
                                        {currentRoundPickerName && <span>{t("match.selectedBy")} {currentRoundPickerName}</span>}
                                    </p>
                                </div>
                                <span className="text-amber-300 text-sm">{resolvedMetricLabel}</span>
                            </div>
                        ) : <div className="flex justify-between items-start mb-12">
                            <div className="flex flex-col gap-2">
                                <div className="flex items-center gap-4">
                                    <span className="bg-white text-black px-4 py-1 font-black italic text-2xl tracking-tighter">{formatOrdinal(roundCount)} {t("match.stage")}</span>
                                    <div className="h-8 w-[2px] bg-white/20" />
                                    <div className="flex flex-col">
                                        <span className="text-[10px] font-black text-gray-500 tracking-widest">{t("match.roundProgress")}</span>
                                        <div className="flex items-center gap-2">
                                            {[...Array(10)].map((_, i) => (
                                                <div key={i} className={`h-1.5 w-6 rounded-full ${i < (playTime / 120 * 10) ? 'bg-cyan-500 shadow-[0_0_10px_rgba(6,182,212,0.5)]' : 'bg-white/5'}`} />
                                            ))}
                                        </div>
                                    </div>
                                </div>
                                <div className="mt-8">
                                    <div className="mb-1 min-h-4">
                                        {currentPlayingSongVersion && (
                                            <span className="text-[10px] font-black text-cyan-500 tracking-[0.2em] italic block drop-shadow-[0_0_6px_rgba(6,182,212,0.45)]">
                                                {currentPlayingSongVersion}
                                            </span>
                                        )}
                                    </div>
                                    <h2 className="text-5xl font-black italic tracking-tighter text-white drop-shadow-[0_0_20px_rgba(255,255,255,0.2)] line-clamp-2 leading-tight break-all">
                                        {currentPlayingSong?.title || 'Unknown Track'}
                                    </h2>
                                    <div className="flex flex-wrap items-center gap-4 mt-1">
                                        <span className="text-xl font-bold text-gray-500 tracking-widest truncate max-w-xs xl:max-w-md">{currentPlayingSong?.artist || '-'}</span>
                                        <div className="h-4 w-[1px] bg-white/20" />
                                        <span className="text-sm font-black italic tracking-[0.25em] text-gray-300">{currentPlayingSongPlayStyle}</span>
                                        <span className={`${getDifficultyBadgeClass(currentPlayingSongDifficulty)} px-3 py-1 rounded-full text-xs font-black italic tracking-[0.2em]`}>{getDifficultyBadgeLabel(currentPlayingSongDifficulty)}</span>
                                        <span className="text-3xl font-black italic tracking-tighter text-cyan-500">Lv{currentPlayingSongLevel}</span>
                                    </div>
                                    <p className="mt-2 text-xs font-bold text-gray-400 uppercase tracking-widest">
                                        {t("match.selectedBy")} {currentRoundPickerName ?? '-'}
                                    </p>
                                </div>
                            </div>

                            {/* MAIN TIMER */}
                            <div className="flex flex-col items-end">
                                <div className={`p-6 rounded-3xl border-4 flex flex-col items-center justify-center min-w-[320px] transition-all ${playingPhase === 'MUSIC_SELECT' ? 'border-cyan-500 bg-cyan-500/5 shadow-[0_0_50px_rgba(6,182,212,0.2)]' :
                                    playingPhase === 'PLAY_START' ? 'border-amber-500 bg-amber-500/5 shadow-[0_0_50px_rgba(245,158,11,0.2)]' :
                                        'border-red-500 bg-red-500/5 shadow-[0_0_50px_rgba(239,68,68,0.2)]'
                                    }`}>
                                    <span className={`text-sm font-black italic tracking-[0.3em] mb-2 ${playingPhase === 'MUSIC_SELECT' ? 'text-cyan-500' :
                                        playingPhase === 'PLAY_START' ? 'text-amber-500' :
                                            'text-red-500'
                                        }`}>
                                        {playingPhase === 'MUSIC_SELECT' ? t("match.musicSelect") :
                                            playingPhase === 'PLAY_START' ? t("match.playStart") : t("match.inPlay")}
                                    </span>
                                    <div className="flex items-baseline gap-1">
                                        <span className="text-8xl font-black italic tracking-tighter font-mono">
                                            {resolvedPlayingCountdownSeconds}
                                        </span>
                                        <span className="text-2xl font-black text-gray-600 uppercase">sec</span>
                                    </div>

                                    <div className="mt-4 flex flex-col items-center min-h-[2.5rem] justify-center">
                                        {playTime >= BPL_MUSIC_SELECT_SECONDS - 10 && playTime < BPL_MUSIC_SELECT_SECONDS && (
                                            <div className="flex gap-1 animate-pulse">
                                                {[...Array(5)].map((_, i) => (
                                                    <div key={i} className="w-2 h-2 rounded-full bg-cyan-500 shadow-[0_0_10px_rgba(6,182,212,0.8)]" />
                                                ))}
                                                <span className="text-[10px] font-black text-cyan-400 ml-2">{t("match.startingSoon")}</span>
                                            </div>
                                        )}
                                        {playTime >= BPL_PLAY_BEGIN_SECONDS - 3 && playTime < BPL_PLAY_BEGIN_SECONDS && (
                                            <div className="flex gap-1 animate-pulse">
                                                {[...Array(3)].map((_, i) => (
                                                    <div key={i} className="w-3 h-3 rounded-full bg-red-600 shadow-[0_0_10px_rgba(220,38,38,0.8)]" />
                                                ))}
                                                <span className="text-[10px] font-black text-red-500 ml-2 uppercase">{t("match.go")}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>}

                        {/* PLAYER STATUS GRID */}
                        {playingContent ?? <div className="grid grid-cols-2 gap-8 flex-1">
                            {players.map(p => (
                                <div key={p.id} className={`rounded-3xl border-4 p-6 flex flex-col justify-between transition-all ${playerStatus[p.id] === 'PLAYED' ? 'border-green-500 bg-green-500/5' :
                                    playerStatus[p.id] === 'SKIPPED' ? 'border-gray-500 bg-gray-500/5' :
                                        playerStatus[p.id] === 'TIMEOUT' ? 'border-red-900 bg-red-900/10' :
                                            'border-white/10 bg-white/5'
                                    }`}>
                                    <div className="flex justify-between items-start">
                                        <div className="flex items-center gap-4">
                                            <div className={`p-4 rounded-full ${p.id === '1' ? 'bg-cyan-500 text-black' : 'bg-amber-500 text-black'}`}>
                                                <User size={32} />
                                            </div>
                                            <div>
                                                <h3 className="text-3xl font-black italic tracking-tighter">{p.name}</h3>
                                            </div>
                                        </div>

                                        <div className={`px-4 py-1.5 rounded-full font-black italic tracking-widest text-sm ${playerStatus[p.id] === 'PLAYED' ? 'bg-green-500 text-black' :
                                            playerStatus[p.id] === 'SKIPPED' ? 'bg-gray-700 text-white' :
                                                playerStatus[p.id] === 'TIMEOUT' ? 'bg-red-900 text-white' :
                                                    'bg-white/10 text-gray-300'
                                            } whitespace-nowrap`}>
                                            {t(PLAYER_STATUS_LABELS[playerStatus[p.id] ?? "UNCONFIRMED"])}
                                        </div>
                                    </div>

                                    {/* Action Area */}
                                    <div className="flex gap-4">
                                        {playerStatus[p.id] === 'UNCONFIRMED' && (
                                            <>
                                                {p.id === resolvedSelfPlayerId ? (
                                                    <RoomSkipButton onSkip={() => onSkip?.(p.id)} className="flex-1 bg-white/10 hover:bg-white/20 text-white py-3 rounded-2xl font-black italic tracking-widest transition-all text-sm" />
                                                ) : (
                                                    <div className="flex-1 h-12 bg-white/5 rounded-2xl flex items-center justify-center">
                                                        <span className="text-[10px] font-bold text-gray-400 uppercase animate-pulse">{t("match.waitingForResults")}</span>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                        {playerStatus[p.id] === 'PLAYED' && (
                                            <div className="flex-1 flex flex-col items-center">
                                                <span className="text-[8px] font-black text-green-500 uppercase tracking-[0.3em] mb-1">{t("match.statistics")}</span>
                                                <div className="text-4xl font-black italic tracking-tighter text-white">
                                                    {resolvedPlayerMetrics[p.id] ?? '-'} <span className="text-lg text-gray-500 font-sans">{resolvedMetricLabel}</span>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>}

                        {/* HOST CONTROL BAR */}
                        {isHost && playingPhase === 'IN_PLAY' && playTime >= (240 + BPL_PLAY_BEGIN_SECONDS) && (
                            <div className="mt-4 flex justify-center">
                                <button
                                    className="bg-red-600/20 hover:bg-red-600 text-red-500 hover:text-white px-10 py-3 rounded-full border-2 border-red-500/30 text-xs font-black italic tracking-[0.3em] transition-all uppercase shadow-lg shadow-red-600/20"
                                    onClick={() => onProceedToResult?.()}
                                >
                                    {t("match.forceAdvance")}
                                </button>
                            </div>
                        )}
                    </div>
                )
                }

                {
                    roomStatus === 'RESULT' && (
                        <div className="gp-room-overlay fixed inset-0 z-[100] bg-[#0f0f10] flex flex-col p-6 overflow-hidden animate-in zoom-in-95 duration-500">
                            {/* 背景装飾 */}
                            <div className="absolute top-0 right-0 p-8 opacity-5 select-none pointer-events-none">
                                <span className="text-[150px] font-black italic tracking-tighter leading-none">{t("match.resultShort")}</span>
                            </div>

                            <header className="flex justify-between items-start mb-4 relative">
                                <div className="flex flex-col gap-4">
                                    <div className="flex items-center gap-3">
                                        <div className="bg-amber-500 text-black px-4 py-0.5 font-black italic text-xl tracking-tighter uppercase">{t("match.stageResult")}</div>
                                        <span className="text-lg font-bold text-gray-500 tracking-[0.2em] uppercase">{t("match.stage")} {roundCount}</span>
                                    </div>
                                    <div className="mt-2 text-left">
                                        <div className="mb-1 min-h-4">
                                            {currentResultSongVersion && (
                                                <span className="text-[10px] font-black text-cyan-500 tracking-[0.2em] italic block drop-shadow-[0_0_6px_rgba(6,182,212,0.45)]">
                                                    {currentResultSongVersion}
                                                </span>
                                            )}
                                        </div>
                                        <h2 className="text-3xl font-black italic tracking-tighter text-white leading-tight drop-shadow-2xl line-clamp-1">
                                            {currentResultSong?.title || 'Unknown Track'}
                                        </h2>
                                        <div className="mt-1 flex flex-wrap items-center gap-3 max-w-xl">
                                            <p className="text-base font-bold text-gray-400 truncate">{currentResultSong?.artist || '-'}</p>
                                            <div className="h-4 w-[1px] bg-white/20" />
                                            <span className="text-xs font-black italic tracking-[0.25em] text-gray-300">{currentResultSongPlayStyle}</span>
                                            <span className={`${getDifficultyBadgeClass(currentResultSongDifficulty)} px-3 py-1 rounded-full text-xs font-black italic tracking-[0.2em]`}>{getDifficultyBadgeLabel(currentResultSongDifficulty)}</span>
                                            <span className="text-2xl font-black italic tracking-tighter text-cyan-500">Lv{currentResultSongLevel}</span>
                                        </div>
                                        {ratingNotice ? <p className="mt-3 text-sm text-gray-300">{ratingNotice}</p> : null}
                                    </div>
                                </div>
                                <div className="flex flex-col items-end gap-2">
                                    <div className="flex items-center gap-4 mb-4">
                                        <span className="text-[10px] font-black text-amber-500 uppercase tracking-[0.4em] italic">{t("match.autoProceed")}</span>
                                        <span className="text-5xl font-black italic text-white font-mono whitespace-nowrap">{t("match.countdownSeconds", { seconds: resultTimer })}</span>
                                    </div>
                                <div className="bg-white/5 p-6 rounded-3xl border border-white/10 flex items-center gap-6 backdrop-blur-xl">
                                        <div className="text-right">
                                            <p className="text-[10px] font-black text-gray-500 uppercase">{t("match.battleMode")}</p>
                                            <p className="text-xl font-black italic tracking-tighter">{battleModeLabel}</p>
                                        </div>
                                        <div className="w-[1px] h-10 bg-white/10" />
                                        <div className="text-left">
                                            <p className="text-[10px] font-black text-gray-500 uppercase">{t("match.regulation")}</p>
                                            <p className="text-xl font-black italic tracking-tighter text-amber-400">{resolvedResultRegulationLabel}</p>
                                        </div>
                                    </div>
                                </div>
                            </header>
                            <div className="flex-1 flex gap-6 items-center px-4 relative">
                                {players.map((p) => {
                                    const resultPlayer = resolvedResultPlayers[p.id];
                                    const isWinner = resultPlayer?.outcome === 'WINNER';
                                    const isDraw = resultPlayer?.outcome === 'DRAW';
                                    return (
                                        <div key={p.id} className={`flex-1 flex flex-col items-center gap-3 p-6 rounded-[1.5rem] border-4 transition-all ${isWinner
                                            ? 'bg-amber-500/10 border-amber-500 shadow-[0_0_80px_rgba(245,158,11,0.2)]'
                                            : isDraw
                                                ? 'bg-cyan-500/10 border-cyan-500 shadow-[0_0_80px_rgba(6,182,212,0.18)]'
                                                : 'bg-white/5 border-white/10 opacity-60'
                                            }`}>
                                            <div className={`w-20 h-20 rounded-full border-4 flex items-center justify-center bg-gray-900 ${isWinner
                                                ? 'border-amber-500'
                                                : isDraw
                                                    ? 'border-cyan-500'
                                                    : 'border-gray-800'
                                                }`}>
                                                <User size={48} className={isWinner ? 'text-amber-500' : isDraw ? 'text-cyan-400' : 'text-gray-700'} />
                                            </div>
                                            <div className="text-center">
                                                <p className="text-xl font-black italic tracking-tighter mb-0.5">{isWinner ? 'STAGE WINNER' : isDraw ? 'DRAW GAME' : 'CONTENDER'}</p>
                                                <p className="text-base font-bold text-gray-400 uppercase tracking-widest">{p.name}</p>
                                            </div>
                                            <div className="flex flex-col items-center">
                                                <span className="text-[10px] font-black text-gray-500 uppercase tracking-widest">{resolvedMetricLabel}</span>
                                                <span className={`text-5xl font-black italic leading-none ${isWinner || isDraw ? 'text-white' : 'text-gray-700'}`}>
                                                    {resultPlayer?.metricValue ?? '-'}
                                                </span>
                                            </div>
                                            <div className="flex gap-3 w-full">
                                                <div className="flex-1 bg-black/40 p-2 rounded-lg border border-white/5 flex flex-col items-center">
                                                    <span className="text-[8px] font-black text-gray-500 uppercase mb-0.5">{t("match.winPoints")}</span>
                                                    <span className={`text-xl font-black italic ${isWinner ? 'text-amber-500' : isDraw ? 'text-cyan-400' : 'text-white'}`}>+{resultPlayer?.stagePoints ?? 0}</span>
                                                </div>
                                                <div className="flex-1 bg-black/40 p-2 rounded-lg border border-white/5 flex flex-col items-center">
                                                    <span className="text-[8px] font-black text-gray-500 uppercase mb-0.5">{t("match.total")}</span>
                                                    <span className="text-xl font-black italic text-white">{resultPlayer?.totalPoints ?? 0}</span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}

                                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                                    <div className="bg-white/10 backdrop-blur-3xl p-6 rounded-full border border-white/20 shadow-2xl">
                                        <Swords size={60} className="text-white animate-pulse" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )
                }

                {
                    roomStatus === 'CLOSED' && (
                        <div className="gp-room-overlay fixed inset-0 z-[120] bg-[#050505] flex flex-col p-10 animate-in fade-in duration-1000 overflow-hidden">
                            <div className="absolute inset-0 bg-linear-to-t/srgb from-cyan-950/20 to-transparent pointer-events-none" />

                            <header className="flex justify-between items-start mb-12 relative">
                                <div className="flex flex-col gap-6">
                                    <div className="flex items-center gap-6">
                                        <div className="bg-white text-black px-6 py-2 font-black italic text-2xl tracking-tighter uppercase shadow-[0_0_30px_rgba(255,255,255,0.2)]">{t("error.roomClosed")}</div>
                                        <div className="h-10 w-[2px] bg-white/20" />
                                        <span className="text-xl font-bold text-gray-500 tracking-[0.4em] uppercase">{closeReason}</span>
                                    </div>
                                    <h2 className="text-5xl font-black italic tracking-tighter text-transparent bg-clip-text bg-linear-to-b/srgb from-white to-gray-600 leading-tight uppercase">{t("match.finalResultHeading")}</h2>
                                    {ratingNotice ? <p className="text-sm text-gray-300">{ratingNotice}</p> : null}
                                </div>
                                <div className="text-right">
                                    <p className="text-[10px] font-black text-cyan-500 uppercase tracking-[0.5em] mb-2">{t("match.leagueRecord")}</p>
                                    <div className="bg-white/5 px-6 py-4 rounded-2xl border border-white/10 backdrop-blur-3xl shadow-2xl">
                                        <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-1">{t("match.winningPlayer")}</p>
                                        <p className="text-3xl font-black italic tracking-tighter text-cyan-400">{resolvedFinalWinningPlayerName || '-'}</p>
                                    </div>
                                </div>
                            </header>

                            <div className="flex-1 flex gap-12 items-center px-10 relative">
                                {players.map((p) => {
                                    const finalResultPlayer = resolvedFinalResultPlayers[p.id];
                                    const totalPts = finalResultPlayer?.totalPoints ?? 0;
                                    const isWinner = finalResultPlayer?.isWinner ?? false;
                                    return (
                                        <div key={p.id} className={`flex-1 flex flex-col items-center gap-4 p-6 rounded-3xl border-4 transition-all hover:scale-105 ${isWinner ? 'bg-cyan-500/10 border-cyan-500 shadow-[0_0_100px_rgba(6,182,212,0.2)]' : 'bg-white/5 border-white/10 opacity-60'
                                            }`}>
                                            <div className={`w-24 h-24 rounded-full border-4 flex items-center justify-center bg-gray-900 ${isWinner ? 'border-cyan-500' : 'border-gray-800'}`}>
                                                <User size={60} className={isWinner ? 'text-cyan-400' : 'text-gray-700'} />
                                            </div>
                                            <div className="text-center">
                                                <p className="text-2xl font-black italic tracking-tighter mb-0.5">{isWinner ? 'CONGRATULATIONS' : 'TOTAL STATS'}</p>
                                                <p className="text-lg font-bold text-gray-400 uppercase tracking-widest">{p.name}</p>
                                            </div>
                                            <div className="flex flex-col items-center gap-1">
                                                <span className="text-[10px] font-black text-gray-500 uppercase tracking-[0.6em]">{t("match.cumulativePoints")}</span>
                                                <span className={`text-6xl font-black italic leading-none ${isWinner ? 'text-white' : 'text-gray-600'}`}>{totalPts}<span className="text-xl">pts</span></span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            <footer className="mt-12 flex justify-center gap-8 relative z-10">
                                <RoomPadButton target="to-lobby"
                                    onClick={() => onLeaveRoom?.()}
                                    className="px-12 py-4 bg-cyan-500 hover:bg-cyan-400 text-black font-black italic text-xl rounded-2xl transition-all active:scale-95 shadow-[0_0_40px_rgba(6,182,212,0.3)] uppercase tracking-tighter"
                                >
                                    {t("match.backToRoomList")}
                                </RoomPadButton>
                                {isHost && onRemakeStage !== undefined && (
                                    <RoomPadButton target="rematch"
                                        onClick={() => onRemakeStage?.()}
                                        className="px-10 py-4 bg-white/5 hover:bg-white/10 text-white font-black italic text-base rounded-2xl transition-all border-2 border-white/10 uppercase tracking-tighter backdrop-blur-xl"
                                    >
                                        {t("match.rematch")}
                                    </RoomPadButton>
                                )}
                            </footer>
                        </div>
                    )
                }
                {pad?.inlineChat ? null : resolvedQuickChat}
            </main >

            {/* 右サイドバー：対戦履歴など */}
            {
                roomStatus !== 'CLOSED' && (
                    <aside className={`w-[320px] bg-[#151516] border-l border-white/5 p-6 flex flex-col gap-6 ${unlockSummary ? 'shrink-0 max-lg:w-full' : ''}`}>

                        <div className="flex-1 bg-[#1a1a1b] rounded-2xl border border-white/5 p-4 overflow-hidden flex flex-col">
                            <p className="text-[10px] font-black text-gray-600 uppercase mb-4 flex items-center gap-2">
                                <Database size={14} /> {t("history.title")}
                            </p>
                            <div className="flex-1 overflow-y-auto space-y-4 pr-1 custom-scrollbar">
                                {history.length === 0 ? (
                                    <div className="h-full flex flex-col items-center justify-center text-gray-400 space-y-4">
                                        <Music size={48} strokeWidth={1} className="text-gray-600" />
                                        <div className="text-center px-4">
                                            <p className="font-bold uppercase tracking-widest text-[10px]">{t("match.noRoundResults")}</p>
                                        </div>
                                    </div>
                                ) : (
                                    history.map((item, idx) => (
                                        <div key={idx} className="bg-white/5 border border-white/10 rounded-xl p-3 hover:border-cyan-500/50 transition-all group animate-in slide-in-from-right duration-500">
                                            <div className="flex justify-between items-start mb-2">
                                                <span className="text-[9px] font-black text-cyan-500 uppercase tracking-tighter italic">RD {item.round}</span>
                                                <span className="text-[9px] font-black text-gray-500 uppercase">{resolvedMetricLabel}</span>
                                            </div>
                                            <div className="mb-2">
                                                <h4 className="font-bold text-xs text-white truncate group-hover:text-cyan-400 transition-colors italic">{item.song.title}</h4>
                                            </div>
                                            <div className="space-y-1">
                                                {['1', '2'].map(pid => (
                                                    <div key={pid} className={`flex justify-between items-center px-2 py-1 rounded-sm ${item.winnerId === pid ? 'bg-cyan-500/10 border border-cyan-500/30' : 'bg-white/5 border border-transparent'}`}>
                                                        <div className="flex items-center gap-2">
                                                            <span className={`text-[9px] font-black ${item.winnerId === pid ? 'text-cyan-400' : 'text-gray-500'}`}>P{pid}</span>
                                                            {item.winnerId === pid && <span className="bg-cyan-500 text-black px-1 rounded-sm text-[7px] font-black italic">{t("match.win")}</span>}
                                                        </div>
                                                        <span className={`font-mono font-bold text-[11px] ${item.winnerId === pid ? 'text-cyan-400' : 'text-gray-400'}`}>{item.scores[pid]}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        {roomStatus === 'PLAYING' && playingMatchInfo && (
                            <section className="pt-4 border-t border-white/5">
                                <h3 className="mb-3 text-[10px] font-black text-gray-400 uppercase tracking-widest">{t("match.info")}</h3>
                                <div className="grid grid-cols-2 gap-2">
                                    {playingMatchInfo.map(({ label, value }) => (
                                        <div key={label} className="bg-white/5 p-2 rounded-lg border border-white/5">
                                            <span className="block text-[8px] text-gray-400 font-bold uppercase">{label}</span>
                                            <span className="text-[11px] font-bold text-cyan-400">{value}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        )}
                        <RoomPadButton target="leave"
                            onClick={() => onLeaveRoom?.()}
                            disabled={leaveDisabled}
                            className={`flex items-center justify-center gap-2 transition-colors text-xs font-bold py-2 mt-auto ${leaveDisabled
                                ? 'text-gray-800 cursor-not-allowed'
                                : emphasizeLeave ? 'rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20' : 'text-gray-600 hover:text-red-400'
                                }`}
                        >
                            <LogOut size={14} /> {t("match.leaveRoom")}
                        </RoomPadButton>
                    </aside>
                )
            }
        </div >
    );
}
