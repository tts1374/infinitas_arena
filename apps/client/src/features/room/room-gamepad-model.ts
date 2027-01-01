import type { GamepadInput } from "../gamepad/gamepad-bridge";
import type { GamepadDirection } from "../gamepad/gamepad-settings-model";
import type { DakenCursorCardState } from "./daken-cursor-pick";

export type RoomPadPhase = "lobby" | "picker" | "submitted" | "closed" | "idle";
export type RoomPadTarget = "primary" | "chat" | "leave" | "stay" | "confirm-leave" | "to-lobby" | "rematch";
export type PadFeedback = "stage" | "confirm" | "cancel" | "error";

export function isRoomPadLocked(roomState: string | undefined, screenMode: string | null): boolean {
  return roomState === "PLAYING" || screenMode === "play";
}

export function roomPadTargets(phase: RoomPadPhase, dialog: boolean, canRematch: boolean): readonly RoomPadTarget[] {
  if (dialog) return ["stay", "confirm-leave"];
  if (phase === "lobby") return ["primary", "chat", "leave"];
  if (phase === "submitted") return ["chat"];
  if (phase === "closed") return canRematch ? ["to-lobby", "rematch"] : ["to-lobby"];
  return [];
}

export function moveRoomPadTarget(targets: readonly RoomPadTarget[], target: RoomPadTarget | null, direction: GamepadDirection) {
  const current = target === null ? 0 : Math.max(0, targets.indexOf(target));
  const delta = direction === "left" || direction === "up" ? -1 : 1;
  return targets[Math.max(0, Math.min(targets.length - 1, current + delta))] ?? null;
}

export interface SkipHold {
  scope: string;
  percent: number;
  complete: boolean;
}

export function advanceSkipHold(previous: SkipHold | null, scope: string | null, input: GamepadInput): SkipHold | null {
  if (scope === null || input.kind === "skipCancelled") return null;
  if (input.kind === "skipProgress" && input.percent === 0) return { scope, percent: 0, complete: false };
  if (previous?.scope !== scope || previous.complete) return previous;
  if (input.kind === "skipProgress" && input.percent > previous.percent && input.percent <= 100) {
    return { ...previous, percent: input.percent };
  }
  if (input.kind === "skipCompleted" && previous.percent === 100) return { ...previous, complete: true };
  return previous;
}

export interface RoomPadGuideCopy {
  phase: string;
  move?: string | undefined;
  moveKey?: string | undefined;
  confirm?: string | undefined;
  cancel?: string | undefined;
  refresh?: string | undefined;
  hint?: string | undefined;
}

export function getPickerPadGuide(card: DakenCursorCardState, selected: number): RoomPadGuideCopy {
  switch (card.kind) {
    case "READY_TO_PICK": return { phase: "選曲中", confirm: "認識曲を仮セット", refresh: "再取得" };
    case "CONFIRM_PENDING": return card.submitting
      ? { phase: "選曲・提出中" }
      : { phase: "選曲・仮セット中", confirm: "この曲で確定", cancel: "仮セット解除" };
    case "UNMATCHED_MASTER": return {
      phase: "選曲・候補選択",
      ...(card.candidates.length > 0 ? { confirm: "候補を仮セット" } : { hint: "下の一覧から手動選曲" }),
      ...(card.candidates.length > 1 ? { move: `候補を移動 (${selected + 1}/${card.candidates.length})` } : {}),
      refresh: "再取得",
    };
    case "RULE_VIOLATION": return { phase: "選曲・対象外", hint: "別の曲へカーソル移動", refresh: "再取得" };
    case "COUNTER_OFFLINE": return { phase: "選曲・未接続", hint: "または下の一覧から手動選曲", refresh: "状態を再取得" };
    case "NO_SELECTION": return { phase: "選曲中", hint: "曲にカーソルを合わせてください", refresh: "再取得" };
  }
}
