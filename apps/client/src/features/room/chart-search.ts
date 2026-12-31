import { CHART_SEARCH_PAGE_SIZE, type ChartSearchEntry, type ChartSearchQuery, type ChartSearchResponse } from "@infinitas/shared";
import { useEffect, useMemo, useState } from "react";

export const CHART_SEARCH_DEBOUNCE_MS = 200;

export interface ChartSearchState {
  charts: ChartSearchEntry[];
  nextCursor: string | null;
  totalCount?: number;
  loading: boolean;
  error: boolean;
}

type ChartSearchRequest = (roomId: string, query: ChartSearchQuery, signal?: AbortSignal) => Promise<ChartSearchResponse>;

const emptyResults: ChartSearchState = { charts: [], nextCursor: null, loading: false, error: false };
const loadingResults: ChartSearchState = { ...emptyResults, loading: true };

/** Debounces non-empty chart search keywords while applying clears immediately. */
export function useDebouncedSearchKeyword(keyword: string, delayMs = CHART_SEARCH_DEBOUNCE_MS): string {
  const [debounced, setDebounced] = useState(keyword);
  const isCleared = keyword.trim() === "";
  useEffect(() => {
    if (isCleared) {
      setDebounced("");
      return;
    }
    const timer = setTimeout(() => setDebounced(keyword), delayMs);
    return () => clearTimeout(timer);
  }, [keyword, delayMs, isCleared]);
  return isCleared ? "" : debounced;
}

/** Owns one room/query generation; obsolete responses never replace its candidates. */
export function createChartSearch(request: ChartSearchRequest, changed: (state: ChartSearchState) => void) {
  let generation = 0;
  let disposed = true;
  let roomId = "";
  let query: ChartSearchQuery;
  let failedCursor: string | null = null;
  let activeController: AbortController | null = null;
  let state = emptyResults;
  const publish = (next: ChartSearchState) => { state = next; changed(next); };
  const abortActive = () => {
    activeController?.abort();
    activeController = null;
  };
  async function load(cursor: string | null) {
    if (disposed || state.loading) return;
    const current = generation;
    const controller = new AbortController();
    activeController = controller;
    failedCursor = cursor;
    publish({ ...state, loading: true, error: false });
    try {
      const response = await request(
        roomId,
        { ...query, limit: CHART_SEARCH_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) },
        controller.signal,
      );
      if (activeController === controller) activeController = null;
      if (current !== generation || controller.signal.aborted) return;
      const charts = cursor === null ? response.charts : [...state.charts, ...response.charts];
      publish({
        charts: [...new Map(charts.map(chart => [chart.chart_key, chart])).values()],
        nextCursor: response.next_cursor,
        ...(response.total_count === undefined ? {} : { totalCount: response.total_count }),
        loading: false,
        error: false,
      });
    } catch {
      if (activeController === controller) activeController = null;
      if (current === generation && !controller.signal.aborted) {
        publish({ ...state, loading: false, error: true });
      }
    }
  }
  return {
    reset(nextRoomId: string, nextQuery: ChartSearchQuery) {
      abortActive();
      generation++;
      disposed = false;
      roomId = nextRoomId;
      query = nextQuery;
      state = emptyResults;
      return load(null);
    },
    loadMore() { return !state.error && state.nextCursor ? load(state.nextCursor) : Promise.resolve(); },
    retry() { return state.error ? load(failedCursor) : Promise.resolve(); },
    dispose() {
      abortActive();
      generation++;
      disposed = true;
    },
  };
}

type ChartSearchReader = ReturnType<typeof createChartSearch>;

export function useChartSearch(request: ChartSearchRequest, roomId: string | null, query: ChartSearchQuery | null, roomGeneration?: number) {
  const [latest, setLatest] = useState<{ reader: ChartSearchReader; results: ChartSearchState } | null>(null);
  const reader = useMemo(() => {
    const reader: ChartSearchReader = createChartSearch(request, results => setLatest({ reader, results }));
    return reader;
  }, [request, roomId, query, roomGeneration]);
  useEffect(() => {
    if (roomId === null || query === null) return;
    void reader.reset(roomId, query);
    return () => reader.dispose();
  }, [reader, roomId, query]);
  const results = roomId === null || query === null ? emptyResults : latest?.reader === reader ? latest.results : loadingResults;
  return { reader, results };
}
