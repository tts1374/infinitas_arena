import type { OverlayPlayer, OverlayRule, OverlaySnapshot } from "./overlay-snapshot";

export const modeLabels = { ARENA: "ARENA", BPL: "BPL", BPL4: "BPL4", HOST_EVENT: "HOST EVENT" };
export const ruleLabels = { EX_SCORE: "EX SCORE", MISS_COUNT: "MISS COUNT" };

export function roundLabel({ round, roomMode }: OverlaySnapshot): string | null {
  if (round.current === null || round.current < 1) return null;
  const unit = roomMode === "ARENA" ? "ROUND" : roomMode === "HOST_EVENT" ? "TRACK" : "STAGE";
  const suffix = round.total !== null && round.total > 0 ? ` / ${round.total}` : "";
  return `${unit} ${round.current}${suffix}`;
}

export function trackProgressRatio(value: number | null, max: number, rule: OverlayRule): number {
  if (value === null) return 0;
  const ratio = rule === "MISS_COUNT" ? 1 - value / (Math.max(1, max) * 1.15) : value / Math.max(1, max);
  return Math.min(1, Math.max(0.12, ratio));
}

export function trackDifference(player: OverlayPlayer, rule: OverlayRule) {
  const diff = player.trackMetricDiff;
  if (player.trackRank === 1) return { label: "1ST", tone: "neutral" };
  if (diff === null || diff === 0) return { label: diff === null ? "—" : "0", tone: "neutral" };
  return {
    label: diff > 0 ? `+${diff}` : String(diff),
    tone: (rule === "MISS_COUNT" ? diff < 0 : diff > 0) ? "ahead" : "behind",
  };
}

export function sortOverall(players: OverlayPlayer[]) {
  return [...players].sort((a, b) => b.totalPoints - a.totalPoints);
}

export function sortTrack(players: OverlayPlayer[]) {
  return [...players].sort((a, b) =>
    (a.trackRank ?? Number.MAX_SAFE_INTEGER) - (b.trackRank ?? Number.MAX_SAFE_INTEGER));
}

export function sameTrackPlayer(left: OverlayPlayer, right: OverlayPlayer): boolean {
  return left === right || (left.id === right.id && left.name === right.name && left.isSelf === right.isSelf &&
    left.totalPoints === right.totalPoints && left.totalRank === right.totalRank &&
    left.trackRank === right.trackRank && left.trackMetricValue === right.trackMetricValue &&
    left.trackMetricDiff === right.trackMetricDiff && left.trackProgressRatio === right.trackProgressRatio);
}

export const HOST_PAGE_SIZE = 5;
const HOST_FIXED_ROWS = 3;
const SELF_FIXED_ROWS = 5;

export function hostPageCount(size: number): number {
  return Math.max(1, Math.ceil((size - HOST_FIXED_ROWS) / HOST_PAGE_SIZE));
}

export function eventRows(sorted: OverlayPlayer[], page: number) {
  const self = sorted.findIndex(player => player.isSelf);
  if (self === -1) {
    const start = HOST_FIXED_ROWS + page * HOST_PAGE_SIZE;
    return {
      fixed: sorted.slice(0, HOST_FIXED_ROWS),
      caption: sorted.length > HOST_FIXED_ROWS ? `AUTO PAGE ${page + 1} / ${hostPageCount(sorted.length)}` : null,
      rest: sorted.slice(start, start + HOST_PAGE_SIZE),
    };
  }
  if (self < SELF_FIXED_ROWS) return { fixed: sorted.slice(0, 7), caption: null, rest: [] };
  const start = Math.max(SELF_FIXED_ROWS, self - 1);
  return {
    fixed: sorted.slice(0, SELF_FIXED_ROWS),
    caption: "• • •",
    rest: sorted.slice(start, self + 2),
  };
}
