import { trackDifference } from "./overlay-panel-model";
import type { OverlayPlayer, OverlayRule } from "./overlay-snapshot";

const numberFormat = new Intl.NumberFormat("en-US");

export { BoardRank as Rank } from "../event/EventBoard";

export function Score({ player, visible = true }: { player: OverlayPlayer; visible?: boolean }) {
  return <span className="track-score mono">
    {visible && player.trackMetricValue !== null ? numberFormat.format(player.trackMetricValue) : "—"}
  </span>;
}

export function Difference({ player, rule, visible = true }: {
  player: OverlayPlayer;
  rule: OverlayRule;
  visible?: boolean;
}) {
  const { label, tone } = visible ? trackDifference(player, rule) : { label: "—", tone: "neutral" };
  return <span className="track-diff mono" data-tone={tone}>{label}</span>;
}
