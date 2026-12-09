import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChartSearchEntry, ChartSearchQuery, PlayStyle } from "@infinitas/shared";
import { Disc3, Search, TriangleAlert } from "lucide-react";
import { SongSearchModalView, resolveSongVersionDbValue } from "../../components/SongSearchModalView";
import { listRoomCharts } from "../../services/worker-api-client";
import { getDifficultyBadgeClass, getDifficultyBadgeLabel, getDifficultyFromShortLabel, getDifficultyShortLabel } from "../room/presentation-shared";
import { createEventChartSearch, type EventChartSearchState } from "./event-chart-search";
import { eventChartSearchMessage } from "./event-presentation";

const emptyResults: EventChartSearchState = { charts: [], nextCursor: null, loading: true, error: false };

export function EventChartPicker({ apiBaseUrl, roomId, playStyle, enabled, selected, onSelect }: {
  apiBaseUrl: string;
  roomId: string;
  playStyle: PlayStyle;
  enabled: boolean;
  selected: ChartSearchEntry | null;
  onSelect: (chart: ChartSearchEntry | null) => void;
}) {
  const [open, setOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [difficulty, setDifficulty] = useState<string | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => { setOpen(false); openButton.current?.focus(); }, []);
  const query: ChartSearchQuery = useMemo(() => {
    const chartDifficulty = getDifficultyFromShortLabel(difficulty);
    return { play_style: playStyle, level_filter: "ANY", keyword: search, ...(chartDifficulty ? { difficulty: chartDifficulty } : {}), ...(level === null ? {} : { level }), ...(version === null ? {} : { version: resolveSongVersionDbValue(version) ?? version }) };
  }, [playStyle, search, difficulty, level, version]);
  const queryKey = JSON.stringify([roomId, query]);
  const [result, setResult] = useState<{ key: string; value: EventChartSearchState } | null>(null);
  const reader = useMemo(() => createEventChartSearch((room, params) => listRoomCharts(apiBaseUrl, room, params), value => setResult({ key: queryKey, value })), [apiBaseUrl, queryKey]);
  useEffect(() => {
    void reader.reset(roomId, query);
    return () => reader.dispose();
  }, [reader, roomId, query]);
  const results = result?.key === queryKey ? result.value : emptyResults;
  const status = eventChartSearchMessage(results.error ? "ERROR" : results.loading && results.charts.length === 0 ? "LOADING" : "READY", search, results.charts.length);
  function changeFilter(change: () => void) { onSelect(null); change(); }
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#252526] p-3">
      <div className="flex min-w-0 items-start gap-3">
        <Disc3 size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-cyan-300" />
        {selected ? (
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-bold text-zinc-400">選択中の譜面</p>
            <p className="break-words font-black [overflow-wrap:anywhere]">{selected.title}</p>
            <span className={`inline-flex rounded-md px-2 py-0.5 text-xs tabular-nums ${getDifficultyBadgeClass(selected.difficulty)}`}>
              {selected.play_style} {getDifficultyBadgeLabel(selected.difficulty)} Lv{selected.level}
            </span>
          </div>
        ) : <p className="text-sm text-zinc-300">参加者全員が遊べる譜面から選びます。</p>}
      </div>
      <button ref={openButton} type="button" disabled={!enabled} onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 text-sm font-bold text-cyan-100 hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-40"><Search size={16} aria-hidden="true" />{selected ? "別の譜面を選ぶ" : "曲を選ぶ"}</button>
    </div>
    <SongSearchModalView
      isOpen={open && enabled}
      search={search}
      selectedDiff={difficulty}
      selectedLevel={level}
      selectedVersion={version}
      timeLeft={null}
      hideTimer
      displayedSongs={results.error ? [] : results.charts.map(chart => ({ id: chart.chart_key, title: chart.title, artist: chart.artist, ...(chart.version ? { version: chart.version } : {}), difficulty: getDifficultyShortLabel(chart.difficulty), level: chart.level, genre: chart.genre }))}
      totalSongs={results.charts.length}
      hasMore={!results.error && results.nextCursor !== null}
      isLoadingMore={results.loading}
      onSearchChange={value => changeFilter(() => setSearch(value))}
      onToggleDiff={value => changeFilter(() => setDifficulty(current => current === value ? null : value))}
      onToggleLevel={value => changeFilter(() => setLevel(current => current === value ? null : value))}
      onToggleVersion={value => changeFilter(() => setVersion(value || null))}
      onLoadMore={() => void reader.loadMore()}
      onSelect={song => {
        if (!enabled || results.error) return;
        const chart = results.charts.find(candidate => candidate.chart_key === song.id);
        if (chart) { onSelect(chart); closePicker(); }
      }}
      onClose={closePicker}
      searchPlaceholder="曲名・アーティストで検索"
      subtitle="全員が遊べる譜面から選択"
      footerLabel="選択後に譜面を確認・確定します"
      statusContent={status ? (
        <div role={results.error ? "alert" : "status"} className={`flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm ${results.error ? "border-amber-400/25 bg-amber-400/10 text-amber-100" : "border-white/10 bg-[#252526] text-zinc-300"}`}>
          {results.error ? <TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-amber-300" /> : null}
          <p>{status}</p>
          {results.error ? <button type="button" onClick={() => void reader.retry()} className="min-h-9 rounded-md border border-amber-400/30 px-2.5 font-bold hover:bg-amber-400/15">もう一度読み込む</button> : null}
        </div>
      ) : null}
    />
  </>;
}
