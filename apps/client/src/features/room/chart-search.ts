import { CHART_SEARCH_PAGE_SIZE, type ChartSearchEntry, type ChartSearchQuery, type ChartSearchResponse } from "@infinitas/shared";
import { useEffect, useMemo, useState } from "react";

export interface ChartSearchState {
  charts: ChartSearchEntry[];
  nextCursor: string | null;
  totalCount?: number;
  loading: boolean;
  error: boolean;
}

type ChartSearchRequest = (roomId: string, query: ChartSearchQuery) => Promise<ChartSearchResponse>;

const emptyResults: ChartSearchState = { charts: [], nextCursor: null, loading: false, error: false };
const loadingResults: ChartSearchState = { ...emptyResults, loading: true };

/** Owns one room/query generation; obsolete responses never replace its candidates. */
export function createChartSearch(request: ChartSearchRequest, changed: (state: ChartSearchState) => void) {
  let generation = 0;
  let disposed = true;
  let roomId = "";
  let query: ChartSearchQuery;
  let failedCursor: string | null = null;
  let state = emptyResults;
  const publish = (next: ChartSearchState) => { state = next; changed(next); };
  async function load(cursor: string | null) {
    if (disposed || state.loading) return;
    const current = generation;
    failedCursor = cursor;
    publish({ ...state, loading: true, error: false });
    try {
      const response = await request(roomId, { ...query, limit: CHART_SEARCH_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) });
      if (current !== generation) return;
      const charts = cursor === null ? response.charts : [...state.charts, ...response.charts];
      publish({
        charts: [...new Map(charts.map(chart => [chart.chart_key, chart])).values()],
        nextCursor: response.next_cursor,
        ...(response.total_count === undefined ? {} : { totalCount: response.total_count }),
        loading: false,
        error: false,
      });
    } catch {
      if (current === generation) publish({ ...state, loading: false, error: true });
    }
  }
  return {
    reset(nextRoomId: string, nextQuery: ChartSearchQuery) {
      generation++;
      disposed = false;
      roomId = nextRoomId;
      query = nextQuery;
      state = emptyResults;
      return load(null);
    },
    loadMore() { return !state.error && state.nextCursor ? load(state.nextCursor) : Promise.resolve(); },
    retry() { return state.error ? load(failedCursor) : Promise.resolve(); },
    dispose() { generation++; disposed = true; },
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
