import { useText } from "../i18n";
import React, { type CSSProperties } from "react";
import { padButtonLabel, useRoomPad } from "../features/room/RoomGamepad";

export function RoomSkipButton({ onSkip, className }: { onSkip: () => void; className?: string }) {
  const t = useText();
  const pad = useRoomPad();
  if (!pad) return <button type="button" onClick={onSkip} className={className}>SKIP</button>;
  const percent = pad.skipPercent;
  const holdLabel = pad.skipComplete ? t("match.skipNow")
    : percent === 0 ? t("match.skipHold") : `SKIP ${percent}% (${(percent * 1.5 / 100).toFixed(1)}s)`;
  return (
    <button type="button" onClick={onSkip} className={`gp-skip-button ${className ?? ""}`}
      style={{ "--gp-skip-progress": `${percent}%` } as CSSProperties} data-hold-percent={percent}>
      <span className="gp-skip-label"><kbd>{padButtonLabel(pad.bindings.skip)}</kbd>{holdLabel}</span>
    </button>
  );
}
