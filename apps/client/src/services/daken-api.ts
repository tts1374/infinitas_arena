import { CHART_DIFFICULTIES, type ChartDifficulty, type ChartSearchEntry, type PlayStyle } from "@infinitas/shared";
import { isTauriRuntime } from "./tauri-bridge";
import type { ParsedSourceObservationPayload } from "./source-observation";
import type { LiveScoreObservation } from "./live-score-timeline";
import { listCharts, resolveChartAlias } from "./worker-api-client";

interface DakenApiResult {
  version: 1;
  type: "result";
  session_id: string;
  play_id: string | null;
  sequence: number;
  timestamp_ms: number;
  data: {
    status: "confirmed";
    confirmation_sequence: number | null;
    music: {
      title: string;
      style: PlayStyle;
      difficulty: string;
      level: number | null;
      notes: number | null;
    } | null;
    ex_score: number | null;
    bp: number | null;
    lamp: string | null;
    option: { battle: boolean | null } | null;
    dead: boolean | null;
  };
}

export interface DakenApiStatus {
  revision: string;
  connection: number;
  connected: boolean;
}

export interface DakenApiResultUpdate {
  revision: string;
  connection: number;
  snapshot: boolean;
  envelope: DakenApiResult;
}

export interface DakenApiScreenUpdate {
  revision: string;
  connection: number;
  snapshot: boolean;
  envelope: {
    session_id: string;
    play_id: string | null;
    data: { mode: string; capture_ready: boolean };
  };
}

export interface DakenApiSelectUpdate {
  revision: string;
  connection: number;
  snapshot: boolean;
  envelope: {
    session_id: string;
    sequence: number;
    data: { music: unknown };
  };
}

export interface DakenApiPlayUpdate {
  revision: string;
  connection: number;
  firstNoteAtMs: number | null;
  envelope: {
    session_id: string;
    play_id: string | null;
    timestamp_ms: number;
    data: {
      active: boolean;
      valid: boolean;
      observed_at_ms: number | null;
      ex_score: number | null;
      bp: number | null;
      judge: Partial<Record<"pg" | "gr" | "gd" | "bd" | "pr" | "cb", number>> | null;
      music?: { title?: string; style?: string; difficulty?: string; level?: number | null; notes?: number | null } | null;
    };
  };
}

export function dakenApiEndpoint(port: number): string {
  return `ws://127.0.0.1:${port}/api/v1?topics=play,result,screen,select`;
}

export async function configureDakenApi(port: number | null, revision: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("configure_daken_api", { port, revision });
}

export async function listenToDakenApi(
  onStatus: (payload: DakenApiStatus) => void,
  onResult: (payload: DakenApiResultUpdate) => void,
  onScreen: (payload: DakenApiScreenUpdate) => void,
  onPlay: (payload: DakenApiPlayUpdate) => void,
  onSelect: (payload: DakenApiSelectUpdate) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const stops: Array<() => void> = [];
  const stop = () => stops.forEach((unlisten) => unlisten());
  try {
    stops.push(await listen<DakenApiStatus>("daken-api-status", ({ payload }) => onStatus(payload)));
    stops.push(await listen<DakenApiResultUpdate>("daken-api-result", ({ payload }) => onResult(payload)));
    stops.push(await listen<DakenApiScreenUpdate>("daken-api-screen", ({ payload }) => onScreen(payload)));
    stops.push(await listen<DakenApiPlayUpdate>("daken-api-play", ({ payload }) => onPlay(payload)));
    stops.push(await listen<DakenApiSelectUpdate>("daken-api-select", ({ payload }) => onSelect(payload)));
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseDakenApiPlay(update: DakenApiPlayUpdate): LiveScoreObservation | null {
  const { firstNoteAtMs, envelope: { timestamp_ms, data } } = update;
  const { active, valid, observed_at_ms, ex_score, bp, judge } = data;
  const observedAtMs = observed_at_ms ?? timestamp_ms;
  if (typeof active !== "boolean" || valid !== true || !isNonNegativeInteger(firstNoteAtMs) ||
      !isNonNegativeInteger(observedAtMs) || observedAtMs < firstNoteAtMs ||
      !isNonNegativeInteger(ex_score) || !isNonNegativeInteger(bp)) return null;

  // Combo breaks may overlap the five judgement counts.
  const judgements = [judge?.pg, judge?.gr, judge?.gd, judge?.bd, judge?.pr];
  const judged = judgements.every(isNonNegativeInteger) ? judgements.reduce((total, count) => total + count, 0) : null;
  const notes = data.music?.notes;
  return {
    elapsed_ms: observedAtMs - firstNoteAtMs, ex_score, bp,
    ...(isNonNegativeInteger(judged) ? { notes_judged: judged } : {}),
    ...(isNonNegativeInteger(notes) && notes > 0 ? { notes } : {}),
    ...(active ? {} : { active: false, valid: true }),
  };
}

export interface DakenApiObservation extends ParsedSourceObservationPayload {
  playStyle: PlayStyle;
  difficulty: ChartDifficulty;
  level: number | null;
  notes: number | null;
}

export type DakenApiChartObservation = Pick<DakenApiObservation, "title" | "playStyle" | "difficulty" | "level" | "notes">;

function parseDakenApiMusic(value: unknown): DakenApiChartObservation | null {
  if (value === null || typeof value !== "object") return null;
  const music = value as Record<string, unknown>;
  if (typeof music.title !== "string" || !music.title.trim() ||
      (music.style !== "SP" && music.style !== "DP") ||
      !CHART_DIFFICULTIES.includes(music.difficulty as ChartDifficulty)) return null;
  return {
    title: music.title.trim(),
    playStyle: music.style,
    difficulty: music.difficulty as ChartDifficulty,
    level: isNonNegativeInteger(music.level) ? music.level : null,
    notes: isNonNegativeInteger(music.notes) ? music.notes : null,
  };
}

export function parseDakenApiPlayChart({ envelope: { data: { music } } }: DakenApiPlayUpdate): DakenApiChartObservation | null {
  return parseDakenApiMusic(music);
}

export function parseDakenApiSelect({ envelope }: DakenApiSelectUpdate): DakenApiChartObservation | null {
  return parseDakenApiMusic(envelope.data?.music);
}

function stateRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function parseDakenApiState(value: unknown) {
  const state = stateRecord(value);
  const screen = stateRecord(state?.screen);
  const select = stateRecord(state?.select);
  const screenData = stateRecord(screen?.data) ?? screen;
  const selectData = stateRecord(select?.data) ?? select;
  if (typeof screenData?.mode !== "string" || (state?.select !== null && !selectData)) {
    throw new Error("Invalid local API state");
  }
  return {
    screenMode: screenData.mode,
    select: parseDakenApiMusic(selectData && "music" in selectData ? selectData.music : selectData),
  };
}

export async function fetchDakenApiState(port: number): Promise<ReturnType<typeof parseDakenApiState>> {
  if (!isTauriRuntime()) throw new Error("Local API requires the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return parseDakenApiState(await invoke("fetch_daken_api_state", { port }));
  } catch {
    // Released v1 implementations expose the same state as WS snapshots.
    return parseDakenApiState(await invoke("fetch_daken_api_snapshot", { port }));
  }
}

export function parseDakenApiResult(envelope: DakenApiResult): DakenApiObservation | null {
  const { data, timestamp_ms } = envelope;
  const music = data.music;
  if (data.status !== "confirmed" || data.option?.battle === true || music == null ||
    typeof music.title !== "string" || !music.title.trim() || (music.style !== "SP" && music.style !== "DP") ||
    !CHART_DIFFICULTIES.includes(music.difficulty as ChartDifficulty) ||
    !isNonNegativeInteger(data.ex_score) || !isNonNegativeInteger(data.bp) ||
    !isNonNegativeInteger(timestamp_ms) || timestamp_ms > 8_640_000_000_000_000) return null;

  const title = music.title.trim();
  const notes = isNonNegativeInteger(music.notes) ? music.notes : null;
  return {
    timestamp: new Date(timestamp_ms).toISOString(),
    playStyle: music.style,
    difficulty: music.difficulty as ChartDifficulty,
    title,
    titleSearchKey: title,
    score: data.ex_score,
    misscount: data.bp,
    level: isNonNegativeInteger(music.level) ? music.level : null,
    notes,
    sourceMetaExtras: {
      notes,
      dead: typeof data.dead === "boolean" ? data.dead : null,
      lamp: typeof data.lamp === "string" ? data.lamp : null,
    },
  };
}

export async function findDakenApiChart(
  apiBaseUrl: string,
  observation: DakenApiChartObservation,
): Promise<(ChartSearchEntry & { chart_id: number }) | null> {
  async function search(keyword: string, matches: (chart: ChartSearchEntry) => boolean): Promise<ChartSearchEntry[]> {
    const charts: ChartSearchEntry[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    do {
      const response = await listCharts(apiBaseUrl, {
        play_style: observation.playStyle, difficulty: observation.difficulty, level_filter: "ANY",
        keyword, limit: 100, ...(cursor === undefined ? {} : { cursor }),
      });
      charts.push(...response.charts.filter(chart =>
        chart.play_style === observation.playStyle && chart.difficulty === observation.difficulty && matches(chart)));
      cursor = response.next_cursor ?? undefined;
      if (cursor !== undefined && seen.has(cursor)) throw new Error("Repeated chart search cursor");
      if (cursor !== undefined) seen.add(cursor);
    } while (cursor !== undefined);
    return charts;
  }

  function matchesTitle(chart: ChartSearchEntry, caseSensitive: boolean): boolean {
    const title = chart.title.trim();
    const qualifier = chart.title_qualifier.trim();
    const baseTitle = qualifier && title.endsWith(qualifier) ? title.slice(0, -qualifier.length).trimEnd() : title;
    return [title, baseTitle].some(value => caseSensitive ? value === observation.title
      : value.toLowerCase() === observation.title.toLowerCase());
  }

  // The catalog keyword search already returns case-insensitive matches across all pages.
  const titleMatches = await search(observation.title, chart => matchesTitle(chart, false));
  let candidates = titleMatches.filter(chart => matchesTitle(chart, true));
  if (candidates.length === 0) candidates = titleMatches;
  if (candidates.length === 0) {
    const aliases = await resolveChartAlias(apiBaseUrl, {
      alias: observation.title, play_style: observation.playStyle, difficulty: observation.difficulty,
    });
    const keys = [...new Set(aliases.title_search_keys)];
    candidates = (await Promise.all(keys.map(key => search(key, chart => chart.title_search_key === key)))).flat();
  }

  if (candidates.length > 1) {
    // An unknown catalog count cannot rule out a same-name chart.
    candidates = candidates.filter(chart => (observation.level === null || chart.level === observation.level) &&
      (observation.notes === null || chart.notes == null || chart.notes === observation.notes));
  }
  const candidate = candidates.length === 1 ? candidates[0] : undefined;
  const id = candidate?.chart_id;
  return candidate && isNonNegativeInteger(id) && id > 0 ? { ...candidate, chart_id: id } : null;
}
