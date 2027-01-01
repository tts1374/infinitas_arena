import { useText } from "../i18n";
import { Trans } from "react-i18next";
import React, { useEffect, useRef, useState } from 'react';
import { Search, Music, ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react';
import {
    DIFFICULTY_PRESENTATIONS,
    resolveDifficultyPresentation,
} from '../features/room/presentation-shared';

export const LEVELS = Array.from({ length: 12 }, (_, i) => i + 1);

export const VERSIONS = [
    'INFINITAS',
    '1st style',
    'substream',
    '2nd style',
    '3rd style',
    '4th style',
    '5th style',
    '6th style',
    '7th style',
    '8th style',
    '9th style',
    '10th style',
    'IIDX RED',
    'HAPPY SKY',
    'DistorteD',
    'GOLD',
    'DJ TROOPERS',
    'EMPRESS',
    'SIRIUS',
    'Resort Anthem',
    'Lincle',
    'tricoro',
    'SPADA',
    'PENDUAL',
    'copula',
    'SINOBUZ',
    'CANNON BALLERS',
    'Rootage',
    'HEROIC VERSE',
    'BISTROVER',
    'CastHour',
    'RESIDENT',
    'EPOLIS',
    'Pinky Crush',
    'Sparkle Shower',
] as const;

const VERSION_LABEL_BY_DB_VALUE = {
    '0': 'INFINITAS',
    '1': '1st style',
    SS: 'substream',
    '2': '2nd style',
    '3': '3rd style',
    '4': '4th style',
    '5': '5th style',
    '6': '6th style',
    '7': '7th style',
    '8': '8th style',
    '9': '9th style',
    '10': '10th style',
    '11': 'IIDX RED',
    '12': 'HAPPY SKY',
    '13': 'DistorteD',
    '14': 'GOLD',
    '15': 'DJ TROOPERS',
    '16': 'EMPRESS',
    '17': 'SIRIUS',
    '18': 'Resort Anthem',
    '19': 'Lincle',
    '20': 'tricoro',
    '21': 'SPADA',
    '22': 'PENDUAL',
    '23': 'copula',
    '24': 'SINOBUZ',
    '25': 'CANNON BALLERS',
    '26': 'Rootage',
    '27': 'HEROIC VERSE',
    '28': 'BISTROVER',
    '29': 'CastHour',
    '30': 'RESIDENT',
    '31': 'EPOLIS',
    '32': 'Pinky Crush',
    '33': 'Sparkle Shower',
} as const;

const VERSION_LABEL_LOOKUP = new Map<string, string>(
    Object.entries(VERSION_LABEL_BY_DB_VALUE).flatMap(([dbValue, label]) => [
        [dbValue.toUpperCase(), label],
        [label.toUpperCase(), label],
    ]),
);

const VERSION_DB_VALUE_BY_LABEL = new Map<string, string>(
    Object.entries(VERSION_LABEL_BY_DB_VALUE).map(([dbValue, label]) => [label.toUpperCase(), dbValue]),
);

function getSongDifficultyPresentation(difficulty: string | null | undefined) {
    return resolveDifficultyPresentation(difficulty);
}

export function resolveSongVersionLabel(version: string | null | undefined): string | null {
    if (typeof version !== 'string') {
        return null;
    }

    const trimmed = version.trim();
    if (trimmed.length === 0) {
        return null;
    }

    return VERSION_LABEL_LOOKUP.get(trimmed.toUpperCase()) ?? trimmed;
}

export function resolveSongVersionDbValue(versionLabel: string | null | undefined): string | null {
    if (typeof versionLabel !== 'string') {
        return null;
    }

    const trimmed = versionLabel.trim();
    if (trimmed.length === 0) {
        return null;
    }

    return VERSION_DB_VALUE_BY_LABEL.get(trimmed.toUpperCase()) ?? trimmed;
}

export interface SongSearchModalSong {
    id?: string | number;
    title: string;
    artist: string;
    version?: string;
    difficulty: string;
    level: number;
    genre?: string;
    disabled?: boolean;
}

export interface SongSearchModalViewProps {
    isOpen: boolean;
    search: string;
    selectedDiff: string | null;
    selectedLevel: number | null;
    selectedVersion: string | null;
    timeLeft: number | null;
    displayedSongs: SongSearchModalSong[];
    totalSongs: number;
    matchedSongCount?: number | undefined;
    hasMore?: boolean;
    isLoadingMore?: boolean;
    onSearchChange: (value: string) => void;
    onToggleDiff: (difficultyId: string) => void;
    onToggleLevel: (level: number) => void;
    onToggleVersion: (version: string) => void;
    onSelect: (song: SongSearchModalSong) => void;
    onLoadMore?: () => void;
    onRetry?: (() => void) | undefined;
    searchPlaceholder?: string;
    subtitle?: string;
    footerLabel?: string;
    selectionProgressLabel?: string;
    selectionProgressIsSecond?: boolean;
    onClose?: () => void;
    statusContent?: React.ReactNode;
    unlockSummary?: React.ReactNode;
    hideTimer?: boolean;
    dakenCursorCard?: React.ReactNode;
    highlightManualSearch?: boolean;
}

export function SongSearchModalView({
    isOpen,
    search,
    selectedDiff,
    selectedLevel,
    selectedVersion,
    timeLeft,
    displayedSongs,
    totalSongs,
    matchedSongCount,
    hasMore = false,
    isLoadingMore = false,
    onSearchChange,
    onToggleDiff,
    onToggleLevel,
    onToggleVersion,
    onSelect,
    onLoadMore,
    onRetry,
    searchPlaceholder: customSearchPlaceholder,
    subtitle: customSubtitle,
    footerLabel: customFooterLabel,
    selectionProgressLabel,
    selectionProgressIsSecond = false,
    onClose,
    statusContent,
    unlockSummary,
    hideTimer = false,
    dakenCursorCard,
    highlightManualSearch = false,
}: SongSearchModalViewProps) {
    const t = useText();
    const searchPlaceholder = customSearchPlaceholder ?? t("event.searchSong");
    const subtitle = customSubtitle ?? t("picker.chooseSong");
    const footerLabel = customFooterLabel ?? t("picker.clickToChoose");
    const listViewportRef = useRef<HTMLDivElement | null>(null);
    const loadMoreRef = useRef<HTMLDivElement | null>(null);
    const versionMenuRef = useRef<HTMLDivElement | null>(null);
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const [isVersionMenuOpen, setIsVersionMenuOpen] = useState(false);

    useEffect(() => {
        if (!isOpen || !onClose) return;
        dialogRef.current?.querySelector<HTMLInputElement>('input')?.focus();
        const close = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
            if (event.key !== 'Tab') return;
            const controls = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]');
            const first = controls?.[0], last = controls?.[controls.length - 1];
            if (event.shiftKey && document.activeElement === first && last) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last && first) { event.preventDefault(); first.focus(); }
        };
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [isOpen, onClose]);

    useEffect(() => {
        if (!isOpen || !hasMore || isLoadingMore || onLoadMore === undefined || typeof IntersectionObserver === 'undefined') {
            return;
        }

        const sentinel = loadMoreRef.current;
        const root = listViewportRef.current;
        if (sentinel === null || root === null) {
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    onLoadMore();
                }
            },
            {
                root,
                rootMargin: '160px 0px',
            },
        );

        observer.observe(sentinel);
        return () => {
            observer.disconnect();
        };
    }, [displayedSongs.length, hasMore, isLoadingMore, isOpen, onLoadMore]);

    useEffect(() => {
        if (!isVersionMenuOpen) {
            return;
        }

        const onMouseDown = (event: MouseEvent) => {
            if (versionMenuRef.current !== null && !versionMenuRef.current.contains(event.target as Node)) {
                setIsVersionMenuOpen(false);
            }
        };

        window.addEventListener('mousedown', onMouseDown);
        return () => {
            window.removeEventListener('mousedown', onMouseDown);
        };
    }, [isVersionMenuOpen]);

    useEffect(() => {
        if (!isOpen) {
            setIsVersionMenuOpen(false);
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const retryButton = onRetry ? (
        <button type="button" onClick={onRetry} className="min-h-9 rounded-md border border-amber-400/30 px-2.5 font-bold hover:bg-amber-400/15">{t("picker.reload")}</button>
    ) : null;
    const hasCursorCard = dakenCursorCard != null;
    const searchInput = (
        <div className="relative group">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-cyan-500 group-focus-within:text-cyan-400 group-focus-within:drop-shadow-[0_0_8px_rgba(6,182,212,0.4)] transition-all" size={hasCursorCard ? 16 : 20} />
            <input
                type="text"
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                className={`w-full bg-black/60 border rounded-xl pr-4 text-sm font-bold text-white focus:outline-hidden focus:border-cyan-500 focus:bg-black/80 focus:shadow-[0_0_20px_rgba(6,182,212,0.1)] transition-all ${hasCursorCard ? "py-1.5 pl-10 placeholder:text-gray-400" : "py-2.5 pl-12 placeholder:text-gray-600"} ${highlightManualSearch ? "border-cyan-400/70" : "border-white/10"}`}
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                autoFocus={!hasCursorCard}
            />
        </div>
    );

    return (
        <div className="gp-room-overlay fixed inset-0 z-[200] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/80 backdrop-blur-xs" />

            <div ref={dialogRef} role={onClose ? "dialog" : undefined} aria-modal={onClose ? true : undefined} aria-label={onClose ? t("picker.dialog") : undefined} className={`gp-song-dialog relative w-full max-w-2xl bg-[#1e1e1f] border border-white/10 rounded-3xl flex flex-col h-[90vh] shadow-2xl ${hasCursorCard ? "overflow-y-auto" : "overflow-hidden"}`}>
                <header className="p-4 sm:px-6 sm:py-4 border-b border-white/5 bg-linear-to-r/srgb from-cyan-500/20 to-transparent">
                    <div className={`flex justify-between items-center gap-2 ${hasCursorCard ? "" : "mb-4"}`}>
                        {onClose ? <button type="button" onClick={onClose} className="absolute right-4 top-2 text-sm text-gray-300" aria-label={t("picker.close")}>{t("common.close")}</button> : null}
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-cyan-500 text-black rounded-lg shadow-[0_0_15px_rgba(6,182,212,0.4)]">
                                <Music size={20} />
                            </div>
                            <div className="flex flex-col">
                                <div className={hasCursorCard ? "flex items-center flex-wrap gap-x-2 gap-y-1" : undefined}>
                                    <h2 className="text-2xl font-black italic tracking-tighter uppercase text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.3)] leading-none">{t("picker.pickMusic")}</h2>
                                    {hasCursorCard && selectionProgressLabel ? (
                                        <span className={`inline-flex w-fit rounded-full border px-2 py-0.5 text-[10px] font-black italic tracking-[0.15em] ${selectionProgressIsSecond ? "border-amber-400/40 bg-amber-400/10 text-amber-200" : "border-cyan-500/40 bg-cyan-500/10 text-cyan-200"}`}>
                                            {selectionProgressLabel}
                                        </span>
                                    ) : null}
                                </div>
                                <span className="text-[9px] font-black text-cyan-500/80 tracking-widest uppercase mt-1">{subtitle}</span>
                                {!hasCursorCard && selectionProgressLabel ? (
                                    <span className="mt-1 inline-flex w-fit rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-black italic tracking-[0.15em] text-cyan-200">
                                        {selectionProgressLabel}
                                    </span>
                                ) : null}
                            </div>
                        </div>

                        {!hideTimer ? <div className={`flex flex-col items-end px-6 py-2 rounded-xl border-2 transition-all ${timeLeft !== null && timeLeft <= 10 ? 'border-red-500 bg-red-500/10 shadow-[0_0_20px_rgba(239,68,68,0.2)] animate-pulse' :
                            timeLeft !== null && timeLeft <= 30 ? 'border-amber-500 bg-amber-500/10' :
                                'border-cyan-500/30 bg-cyan-500/5'
                            }`}>
                            <span className={`text-[10px] font-black uppercase tracking-widest leading-none mb-1 ${hasCursorCard ? "text-gray-400" : "text-gray-500"}`}>{t("picker.timeLeft")}</span>
                            <span className={`text-3xl font-mono font-black italic tracking-tighter leading-none ${timeLeft !== null && timeLeft <= 10 ? 'text-red-500' :
                                timeLeft !== null && timeLeft <= 30 ? 'text-amber-500' :
                                    'text-cyan-400'
                                }`}>
                                {timeLeft === null
                                    ? "--:--"
                                    : `${Math.floor(timeLeft / 60)}:${(timeLeft % 60).toString().padStart(2, '0')}`}
                            </span>
                        </div> : null}
                    </div>

                    {!hasCursorCard ? searchInput : null}
                </header>

                {hasCursorCard ? <div className="shrink-0 border-b border-white/5 bg-[#18191d] px-4 py-2.5 sm:px-6">{dakenCursorCard}</div> : null}
                {unlockSummary ? <div className="relative z-20 shrink-0 px-4 pt-2 sm:px-6">{unlockSummary}</div> : null}

                <div className={`bg-[#151516] border-b border-white/5 p-4 sm:px-6 ${hasCursorCard ? "shrink-0 space-y-2 sm:py-2.5" : "space-y-4 sm:py-4"}`}>
                    {hasCursorCard ? <>
                        <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="text-[10px] font-extrabold tracking-wider text-gray-400">{t("picker.manualSearch")}</span>
                            {highlightManualSearch ? <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2 text-[10px] font-extrabold text-cyan-200">{t("picker.useMouse")}</span> : null}
                        </div>
                        {searchInput}
                    </> : null}
                    <div className={`grid gap-2 sm:items-end ${hasCursorCard ? "grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]" : "grid-cols-1 gap-4 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]"}`}>
                        <div>
                            <span className={`text-[10px] font-black uppercase tracking-widest mb-1.5 block ${hasCursorCard ? "text-gray-400" : "text-gray-500"}`}>{t("picker.version")}</span>
                            <div ref={versionMenuRef} className="relative">
                                <button
                                    type="button"
                                    onClick={() => setIsVersionMenuOpen((current) => !current)}
                                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-black transition-all ${isVersionMenuOpen
                                        ? 'border-cyan-500 bg-black/80 shadow-[0_0_16px_rgba(6,182,212,0.15)]'
                                        : 'border-white/10 bg-black/60 hover:bg-black/70'
                                        }`}
                                >
                                    <span className="truncate text-white">{selectedVersion || t("picker.all")}</span>
                                    <ChevronDown
                                        size={14}
                                        className={`text-cyan-400 transition-transform ${isVersionMenuOpen ? 'rotate-180' : ''}`}
                                    />
                                </button>
                                {isVersionMenuOpen ? (
                                    <div className="absolute left-0 right-0 top-[calc(100%+0.5rem)] z-20 rounded-xl border border-white/10 bg-[#0f0f10]/95 p-1 shadow-[0_14px_30px_rgba(0,0,0,0.45)] backdrop-blur-xs">
                                        <div className="max-h-44 overflow-y-auto custom-scrollbar pr-1">
                                            {['', ...VERSIONS].map((version) => {
                                                const label = version || t("picker.all");
                                                const selected = (selectedVersion ?? '') === version;
                                                return (
                                                    <button
                                                        key={label}
                                                        type="button"
                                                        onClick={() => {
                                                            onToggleVersion(version);
                                                            setIsVersionMenuOpen(false);
                                                        }}
                                                        className={`w-full rounded-md px-2 py-1.5 text-left text-[11px] font-black tracking-wide transition-colors ${selected
                                                            ? 'bg-cyan-500 text-black'
                                                            : 'text-gray-200 hover:bg-white/10'
                                                            }`}
                                                    >
                                                        {label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </div>

                        <div>
                            <span className={`text-[10px] font-black uppercase tracking-widest mb-1.5 block ${hasCursorCard ? "text-gray-400" : "text-gray-500"}`}>{t("source.difficulty")}</span>
                            <div className={`flex ${hasCursorCard ? "gap-1" : "gap-2"}`}>
                                {DIFFICULTY_PRESENTATIONS.map(diff => (
                                    <button
                                        key={diff.shortLabel}
                                        onClick={() => onToggleDiff(diff.shortLabel)}
                                        className={`flex-1 py-1.5 rounded-lg font-black italic text-xs transition-all border-2 ${selectedDiff === diff.shortLabel
                                            ? `${diff.colorClass} border-white text-white scale-105 shadow-lg`
                                            : `bg-white/5 border-transparent ${hasCursorCard ? "text-gray-300" : "text-gray-500"} hover:bg-white/10`
                                            }`}
                                    >
                                        {diff.shortLabel}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div>
                        <span className={`text-[10px] font-black uppercase tracking-widest mb-1.5 block ${hasCursorCard ? "text-gray-400" : "text-gray-500"}`}>{t("picker.level")}</span>
                        <div className={`grid ${hasCursorCard ? "grid-cols-12 gap-1 sm:gap-1.5" : "grid-cols-6 gap-2"}`}>
                            {LEVELS.map(level => (
                                <button
                                    key={level}
                                    onClick={() => onToggleLevel(level)}
                                    className={`${hasCursorCard ? "py-1 text-[10px] sm:text-xs" : "py-1.5 text-xs"} rounded-lg font-black italic transition-all border-2 ${selectedLevel === level
                                        ? 'bg-cyan-500 border-white text-black scale-105 shadow-lg'
                                        : `bg-white/5 border-transparent ${hasCursorCard ? "text-gray-300" : "text-gray-500"} hover:bg-white/10`
                                        }`}
                                >
                                    {level}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                <div ref={listViewportRef} className={`flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar ${hasCursorCard ? "min-h-30" : ""}`}>
                    {statusContent}
                    {displayedSongs.length > 0 ? (
                        <>
                            {displayedSongs.map(song => {
                                const difficultyPresentation = getSongDifficultyPresentation(song.difficulty);
                                return (
                                    <button
                                        key={song.id ?? `${song.title}:${song.difficulty}:${song.level}`}
                                        onClick={() => onSelect(song)}
                                        disabled={song.disabled}
                                        className={`w-full group bg-white/5 enabled:hover:bg-white/10 border border-white/5 enabled:hover:border-cyan-500/50 rounded-xl flex items-center gap-4 transition-all text-left disabled:opacity-55 ${hasCursorCard ? "px-3 py-2" : "p-4"}`}
                                    >
                                        <div className={`${hasCursorCard ? "size-12" : "size-16"} bg-[#252526] rounded-lg shrink-0 relative overflow-hidden flex items-center justify-center border border-white/5`}>
                                            <Music size={24} className="text-gray-700" />
                                            <div className={`absolute bottom-0 right-0 left-0 h-1 ${difficultyPresentation?.colorClass ?? 'bg-slate-500'
                                                }`} />
                                        </div>

                                        <div className="flex-1 overflow-hidden">
                                            <div className="flex items-center gap-2 mb-1">
                                                <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-sm text-white ${difficultyPresentation?.colorClass ?? 'bg-slate-500'
                                                    }`}>
                                                    {difficultyPresentation?.shortLabel ?? song.difficulty}
                                                </span>
                                                <span className="text-[10px] font-black text-cyan-500 tracking-widest uppercase">{song.genre ?? '-'}</span>
                                                {song.disabled ? <span className="text-[10px] font-bold text-red-200">{t("cursor.alreadyPicked")}</span> : null}
                                            </div>
                                            <h3 className="text-lg font-black italic tracking-tighter truncate leading-tight text-white group-hover:text-cyan-400 transition-colors">
                                                {song.title}
                                            </h3>
                                            <p className="text-xs font-bold text-gray-400 truncate group-hover:text-gray-300 transition-colors">{song.artist}</p>
                                        </div>

                                        <div className="text-right">
                                            <div className="text-2xl font-black italic tracking-tighter text-gray-500 group-hover:text-white transition-colors">
                                                Lv{song.level}
                                            </div>
                                            <ChevronRight size={16} className="text-gray-700 group-hover:text-cyan-500 ml-auto transition-colors" />
                                        </div>
                                    </button>
                                );
                            })}
                            {hasMore || isLoadingMore ? (
                                <div ref={loadMoreRef} className="flex items-center justify-center py-4 text-[10px] font-black uppercase tracking-[0.2em] text-gray-500">
                                    {isLoadingMore ? t("picker.loading") : t("picker.scrollForMore")}
                                </div>
                            ) : null}
                        </>
                    ) : retryButton ? (
                        <div role="alert" className="flex min-h-full flex-col items-center justify-center gap-4 py-8 text-center text-sm text-amber-100">
                            <TriangleAlert size={40} aria-hidden="true" className="shrink-0 text-amber-300" />
                            <p>{t("picker.noChoices")}</p>
                            {retryButton}
                        </div>
                    ) : statusContent ? null : (
                        <div className="flex-1 flex flex-col items-center justify-center text-gray-600 gap-4 py-12">
                            <Search size={48} />
                            <p className="font-black italic tracking-widest uppercase">{t("picker.noMatches")}</p>
                        </div>
                    )}
                </div>

                {displayedSongs.length > 0 && retryButton ? (
                    <div className="mx-4 my-2 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 p-3 text-sm text-amber-100" role="alert">
                        <TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-amber-300" />
                        <p>{t("picker.moreFailed")}</p>
                        {retryButton}
                    </div>
                ) : null}

                <footer className="p-4 bg-black/40 border-t border-white/5 flex shrink-0 flex-wrap justify-between items-center gap-x-3 gap-y-1 text-[10px] font-bold text-gray-400 uppercase tracking-[0.2em]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="whitespace-nowrap text-xs tracking-normal">
                            <Trans
                                i18nKey="picker.showing"
                                values={{ shown: matchedSongCount === undefined ? String(totalSongs) : `${totalSongs} / ${matchedSongCount}` }}
                                components={{ count: <span className="text-cyan-400" /> }}
                            />
                        </span>
                        {hasMore ? <span className="text-amber-400">{t("picker.moreHint")}</span> : null}
                    </div>
                    <span>{footerLabel}</span>
                </footer>
            </div>
        </div>
    );
}
