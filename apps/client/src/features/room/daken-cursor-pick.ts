import {
  CHART_SEARCH_PAGE_SIZE,
  type ChartSearchEntry, type ChartSearchQuery, type ChartSearchResponse, type LevelFilter, type PlayStyle,
} from "@infinitas/shared";
import type { DakenApiChartObservation } from "../../services/daken-api";
import { listCharts, listRoomCharts, resolveChartAlias } from "../../services/worker-api-client";

export const LEVEL_FILTER_LABELS: Record<LevelFilter, string> = {
  ANY: "", LV8_10: "Lv8〜10", LV10: "Lv10", LV11: "Lv11", LV12: "Lv12",
};
const LEVEL_RANGES: Record<LevelFilter, [number, number]> = {
  ANY: [1, 12], LV8_10: [8, 10], LV10: [10, 10], LV11: [11, 11], LV12: [12, 12],
};

export interface DakenCursorRules {
  playStyle: PlayStyle;
  levelFilter: LevelFilter;
}

export type DakenCursorViolation = "STYLE" | "LEVEL" | "UNLOCK" | "DUPLICATE";
export type DakenCursorMatch =
  | { chart: ChartSearchEntry; violation: DakenCursorViolation | null }
  | { candidates: ChartSearchEntry[] };

export type DakenCursorCardState =
  | { kind: "COUNTER_OFFLINE" }
  | { kind: "NO_SELECTION"; lookup?: "loading" | "failed" }
  | { kind: "UNMATCHED_MASTER"; observation: DakenApiChartObservation; candidates: ChartSearchEntry[] }
  | { kind: "RULE_VIOLATION"; chart: ChartSearchEntry; violation: DakenCursorViolation }
  | { kind: "READY_TO_PICK"; chart: ChartSearchEntry }
  | { kind: "CONFIRM_PENDING"; chart: ChartSearchEntry; submitting: boolean };

export type DakenCursorConfirmation = { scope: string; chart: ChartSearchEntry; submitting: boolean };

export function getDakenCursorCardState(input: {
  connected: boolean;
  observation: DakenApiChartObservation | null;
  match: DakenCursorMatch | null | "failed";
  usedKeys: ReadonlySet<string>;
  scope: string;
  confirmation: DakenCursorConfirmation | null;
}): DakenCursorCardState {
  const { connected, observation, match, usedKeys, scope, confirmation } = input;
  if (confirmation?.scope === scope && !usedKeys.has(confirmation.chart.chart_key)) {
    return { kind: "CONFIRM_PENDING", chart: confirmation.chart, submitting: confirmation.submitting };
  }
  if (!connected) return { kind: "COUNTER_OFFLINE" };
  if (!observation) return { kind: "NO_SELECTION" };
  if (match === null || match === "failed") {
    return { kind: "NO_SELECTION", lookup: match === null ? "loading" : "failed" };
  }
  if ("candidates" in match) {
    return { kind: "UNMATCHED_MASTER", observation, candidates: match.candidates.filter(chart => !usedKeys.has(chart.chart_key)).slice(0, 3) };
  }
  const violation = usedKeys.has(match.chart.chart_key) ? "DUPLICATE" : match.violation;
  return violation ? { kind: "RULE_VIOLATION", chart: match.chart, violation } : { kind: "READY_TO_PICK", chart: match.chart };
}

export function stageDakenCursorPick(
  card: DakenCursorCardState, scope: string, candidateIndex: number,
): DakenCursorConfirmation | null {
  const chart = card.kind === "READY_TO_PICK" ? card.chart
    : card.kind === "UNMATCHED_MASTER" ? card.candidates[candidateIndex] : undefined;
  return chart ? { scope, chart, submitting: false } : null;
}

export function normalizeDakenCursorTitle(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s]/gu, "");
}

function chartTitles(chart: ChartSearchEntry): string[] {
  const title = chart.title.trim();
  const qualifier = chart.title_qualifier.trim();
  return [
    title,
    qualifier && title.endsWith(qualifier) ? title.slice(0, -qualifier.length).trimEnd() : title,
  ];
}

function matchingCharts(charts: ChartSearchEntry[], observation: DakenApiChartObservation): ChartSearchEntry[] {
  const title = normalizeDakenCursorTitle(observation.title);
  const exact = charts.filter(chart => chartTitles(chart).includes(observation.title));
  return exact.length > 0 ? exact
    : charts.filter(chart => title && chartTitles(chart).some(value => normalizeDakenCursorTitle(value) === title));
}

function foldTitle(title: string): string {
  return title.normalize("NFKC").trim().toLowerCase().replace(/\s+\(/g, "(").replace(/\s+/g, " ");
}

function disambiguate(charts: ChartSearchEntry[], observation: DakenApiChartObservation): ChartSearchEntry | undefined {
  const plausible = charts.length <= 1 ? charts : charts.filter(chart =>
    (observation.level === null || chart.level === observation.level) &&
    (observation.notes === null || chart.notes == null || chart.notes === observation.notes));
  return plausible.length === 1 ? plausible[0] : undefined;
}

function localViolation(chart: ChartSearchEntry, rules: DakenCursorRules): DakenCursorViolation | null {
  if (chart.play_style !== rules.playStyle) return "STYLE";
  const [min, max] = LEVEL_RANGES[rules.levelFilter];
  return chart.level < min || chart.level > max ? "LEVEL" : null;
}

function candidateScore(title: string, chart: ChartSearchEntry): number {
  return Math.max(...chartTitles(chart).map(value => {
    const candidate = normalizeDakenCursorTitle(value);
    if (!candidate) return 0;
    if (title === candidate) return 2 * title.length;
    if (Math.min(title.length, candidate.length) >= 2 && (candidate.includes(title) || title.includes(candidate))) {
      return Math.min(title.length, candidate.length);
    }
    const candidateCharacters = [...candidate];
    const prefix = [...title].findIndex((character, index) => character !== candidateCharacters[index]);
    return prefix >= 4 ? prefix : 0;
  }));
}

type ChartPage = (query: ChartSearchQuery, signal: AbortSignal) => Promise<ChartSearchResponse>;

async function searchPages(page: ChartPage, query: ChartSearchQuery, signal: AbortSignal, stopAtKey?: string) {
  let cursor: string | null = null;
  const seen = new Set<string>();
  const entries = new Map<string, ChartSearchEntry>();
  do {
    signal.throwIfAborted();
    const response = await page({ ...query, limit: CHART_SEARCH_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) }, signal);
    for (const chart of response.charts) entries.set(chart.chart_key, chart);
    if (stopAtKey !== undefined && entries.has(stopAtKey)) break;
    cursor = response.next_cursor;
    if (cursor !== null && seen.has(cursor)) throw new Error("Repeated chart search cursor");
    if (cursor !== null) seen.add(cursor);
  } while (cursor !== null);
  signal.throwIfAborted();
  return [...entries.values()];
}

export async function resolveDakenCursor(
  apiBaseUrl: string, roomId: string, rules: DakenCursorRules,
  observation: DakenApiChartObservation, signal: AbortSignal,
  catalogPartitions?: Map<string, ChartSearchEntry[]>,
): Promise<DakenCursorMatch> {
  const { title, playStyle, difficulty } = observation;
  const catalogPage: ChartPage = (query, signal) => listCharts(apiBaseUrl, query, signal);
  const roomPage: ChartPage = (query, signal) => listRoomCharts(apiBaseUrl, roomId, query, signal);
  const catalogQuery: ChartSearchQuery = { play_style: playStyle, difficulty, level_filter: "ANY" };
  const roomQuery: ChartSearchQuery = { play_style: rules.playStyle, level_filter: rules.levelFilter };
  const searchCatalog = (keyword: string) => searchPages(catalogPage, { ...catalogQuery, keyword }, signal);
  const keywords = title.normalize("NFKC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const token = keywords.reduce((longest, word) => word.length > longest.length ? word : longest, "");
  const initial = await searchCatalog(title);
  const folded = foldTitle(title);
  let matching = matchingCharts(initial.filter(chart => chartTitles(chart).some(value => foldTitle(value) === folded)), observation);
  if (matching.length === 0) {
    const aliases = await resolveChartAlias(apiBaseUrl, { alias: title, play_style: playStyle, difficulty }, signal);
    const keys = [...new Set(aliases.title_search_keys)];
    matching = (await Promise.all(keys.map(async key =>
      (await searchCatalog(key)).filter(chart => chart.title_search_key === key)))).flat();
  }
  if (matching.length === 0 && normalizeDakenCursorTitle(title)) {
    // A punctuation-insensitive match needs the complete partition to detect
    // collisions between spellings that the server's keyword search separates.
    const partition = `${playStyle}:${difficulty}`;
    let charts = catalogPartitions?.get(partition);
    if (charts === undefined) {
      charts = await searchPages(catalogPage, catalogQuery, signal);
      catalogPartitions?.set(partition, charts);
    }
    matching = matchingCharts(charts, observation);
  }
  const chart = disambiguate([...new Map(matching.map(chart => [chart.chart_key, chart])).values()], observation);
  if (chart) {
    const violation = localViolation(chart, rules);
    if (violation) return { chart, violation };
    const allowed = await searchPages(roomPage, { ...roomQuery, difficulty, keyword: chart.title }, signal, chart.chart_key);
    return { chart, violation: allowed.some(candidate => candidate.chart_key === chart.chart_key) ? null : "UNLOCK" };
  }
  const candidates = await searchPages(roomPage, { ...roomQuery, ...(token.length >= 2 ? { keyword: token } : {}) }, signal);
  const normalizedTitle = normalizeDakenCursorTitle(title);
  return {
    candidates: candidates.map(chart => ({ chart, score: candidateScore(normalizedTitle, chart) }))
      .filter(candidate => candidate.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.chart.difficulty === difficulty) - Number(a.chart.difficulty === difficulty))
      .map(candidate => candidate.chart),
  };
}

export function createDakenCursorLookup(
  resolve: (observation: DakenApiChartObservation, signal: AbortSignal) => Promise<DakenCursorMatch>,
) {
  const cached = new Map<string, DakenCursorMatch>();
  let active: AbortController | null = null;
  function cancel() {
    active?.abort();
    active = null;
  }
  return {
    cancel,
    async read(observation: DakenApiChartObservation, publish: (match: DakenCursorMatch | "failed") => void, reload = false) {
      cancel();
      const { title, playStyle, difficulty, level, notes } = observation;
      const key = JSON.stringify([title, playStyle, difficulty, level, notes]);
      const previous = cached.get(key);
      if (!reload && previous) {
        publish(previous);
        return;
      }
      if (reload) cached.delete(key);
      const controller = new AbortController();
      active = controller;
      try {
        const match = await resolve(observation, controller.signal);
        if (controller.signal.aborted) return;
        cached.set(key, match);
        if (cached.size > 40) {
          const oldest = cached.keys().next().value;
          if (oldest !== undefined) cached.delete(oldest);
        }
        publish(match);
      } catch {
        if (!controller.signal.aborted) publish("failed");
      } finally {
        if (active === controller) active = null;
      }
    },
  };
}
