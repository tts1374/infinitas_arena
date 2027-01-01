import React, { type CSSProperties } from "react";
import { padButtonLabel, useRoomPad } from "../features/room/RoomGamepad";

export function RoomSkipButton({ onSkip, className }: { onSkip: () => void; className?: string }) {
  const pad = useRoomPad();
  if (!pad) return <button type="button" onClick={onSkip} className={className}>SKIP</button>;
  const percent = pad.skipPercent;
  const holdLabel = pad.skipComplete ? "SKIP 実行"
    : percent === 0 ? "長押し 1.5s SKIP" : `SKIP ${percent}% (${(percent * 1.5 / 100).toFixed(1)}s)`;
  return (
    <button type="button" onClick={onSkip} className={`gp-skip-button ${className ?? ""}`}
      style={{ "--gp-skip-progress": `${percent}%` } as CSSProperties} data-hold-percent={percent}>
      <span className="gp-skip-label"><kbd>{padButtonLabel(pad.bindings.skip)}</kbd>{holdLabel}</span>
    </button>
  );
}
