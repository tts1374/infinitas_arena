import { useText } from "../../i18n";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ChartSearchEntry, ChartSearchQuery, PlayStyle } from "@infinitas/shared";
import { Search } from "lucide-react";
import { SongSearchModalView, resolveSongVersionDbValue } from "../../components/SongSearchModalView";
import { listRoomCharts } from "../../services/worker-api-client";
import { getDifficultyFromShortLabel, getDifficultyShortLabel } from "../room/presentation-shared";
import { useChartSearch, useDebouncedSearchKeyword } from "../room/chart-search";
import { eventChartSearchMessage } from "./event-presentation";

export function EventChartPicker({ apiBaseUrl, roomId, playStyle, enabled, selected, onSelect }: {
  apiBaseUrl: string;
  roomId: string;
  playStyle: PlayStyle;
  enabled: boolean;
  selected: ChartSearchEntry | null;
  onSelect: (chart: ChartSearchEntry | null) => void;
}) {
  const t = useText();
  const [open, setOpen] = useState(true);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearchKeyword(search);
  const [difficulty, setDifficulty] = useState<string | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => { setOpen(false); openButton.current?.focus(); }, []);
  const query: ChartSearchQuery = useMemo(() => {
    const chartDifficulty = getDifficultyFromShortLabel(difficulty);
    return { play_style: playStyle, level_filter: "ANY", keyword: debouncedSearch, ...(chartDifficulty ? { difficulty: chartDifficulty } : {}), ...(level === null ? {} : { level }), ...(version === null ? {} : { version: resolveSongVersionDbValue(version) ?? version }) };
  }, [playStyle, debouncedSearch, difficulty, level, version]);
  const request = useCallback((room: string, params: ChartSearchQuery, signal?: AbortSignal) => listRoomCharts(apiBaseUrl, room, params, signal), [apiBaseUrl]);
  const { reader, results } = useChartSearch(request, roomId, query);
  const status = results.error ? null : eventChartSearchMessage(results.loading && results.charts.length === 0 ? "LOADING" : "READY", debouncedSearch, results.charts.length);
  function changeFilter(change: () => void) { onSelect(null); change(); }
  return <>
    <button ref={openButton} type="button" disabled={!enabled} onClick={() => setOpen(true)} className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 self-start rounded-[9px] border border-cyan-400/30 bg-cyan-400/10 px-3 text-xs font-extrabold text-cyan-100 hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-40 sm:self-center"><Search size={15} aria-hidden="true" />{selected ? t("event.pickOtherChart") : t("event.pickSong")}</button>
    <SongSearchModalView
      isOpen={open && enabled}
      search={search}
      selectedDiff={difficulty}
      selectedLevel={level}
      selectedVersion={version}
      timeLeft={null}
      hideTimer
      displayedSongs={results.charts.map(chart => ({ id: chart.chart_key, title: chart.title, artist: chart.artist, ...(chart.version ? { version: chart.version } : {}), difficulty: getDifficultyShortLabel(chart.difficulty), level: chart.level, genre: chart.genre }))}
      totalSongs={results.charts.length}
      matchedSongCount={results.totalCount}
      hasMore={!results.error && results.nextCursor !== null}
      isLoadingMore={results.loading}
      onSearchChange={value => changeFilter(() => setSearch(value))}
      onToggleDiff={value => changeFilter(() => setDifficulty(current => current === value ? null : value))}
      onToggleLevel={value => changeFilter(() => setLevel(current => current === value ? null : value))}
      onToggleVersion={value => changeFilter(() => setVersion(value || null))}
      onLoadMore={reader.loadMore}
      onRetry={results.error ? reader.retry : undefined}
      onSelect={song => {
        if (!enabled) return;
        const chart = results.charts.find(candidate => candidate.chart_key === song.id);
        if (chart) { onSelect(chart); closePicker(); }
      }}
      onClose={closePicker}
      searchPlaceholder={t("event.searchSong")}
      subtitle={t("event.commonChartsOnly")}
      footerLabel={t("event.checkThenConfirm")}
      statusContent={status ? (
        <p role="status" className="rounded-lg border border-white/10 bg-[#252526] p-3 text-sm text-zinc-300">{status}</p>
      ) : null}
    />
  </>;
}
