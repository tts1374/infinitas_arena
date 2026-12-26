import type { ExpectedKey, PlayStyle, SourceType } from "@infinitas/shared";

export interface ParsedSourceObservationPayload {
  timestamp: string;
  playStyle: PlayStyle | null;
  difficulty: string;
  title: string;
  titleSearchKey: string;
  chartId?: number | null;
  score: number;
  misscount: number;
  sourceFingerprint?: string;
  sourceMetaExtras?: Record<string, string | number | boolean | null>;
}

export interface ParsedSourceChangePayload {
  source: SourceType;
  filePath: string;
  fileSizeBytes: number;
  observations: ParsedSourceObservationPayload[];
}

export function observationMatchesExpected(
  observation: ParsedSourceObservationPayload,
  expectedKey: ExpectedKey,
): boolean {
  const expectedChartId =
    typeof expectedKey.chart_id === "number" && Number.isInteger(expectedKey.chart_id) && expectedKey.chart_id > 0
      ? expectedKey.chart_id
      : null;
  const observedChartId =
    typeof observation.chartId === "number" && Number.isInteger(observation.chartId) && observation.chartId > 0
      ? observation.chartId
      : null;

  if (expectedChartId !== null && observedChartId !== null && observedChartId !== expectedChartId) return false;

  const observedPlayStyle = observation.playStyle ?? expectedKey.play_style;
  return observedPlayStyle === expectedKey.play_style &&
    observation.difficulty === expectedKey.difficulty &&
    observation.titleSearchKey === expectedKey.title_search_key;
}
