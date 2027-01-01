import { translate } from "../../i18n";
import type { GamepadInput } from "../gamepad/gamepad-bridge";
import type { GamepadDirection } from "../gamepad/gamepad-settings-model";
import type { DakenCursorCardState } from "./daken-cursor-pick";
import type { ChatPadGuideState } from "./quick-chat-pad";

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
  confirmKeySuffix?: string;
  cancel?: string | undefined;
  refresh?: string | undefined;
  hint?: string | undefined;
}

export function getChatPadGuide({ zone, action, hasDraft }: ChatPadGuideState, phase: RoomPadPhase): RoomPadGuideCopy {
  const shared = {
    phase: phase === "submitted" ? translate("pad.submittedWaiting") : translate("pad.quickChat"),
    cancel: hasDraft ? translate("chat.undo") : translate("pad.closeChat"),
    refresh: hasDraft ? translate("settings.send") : undefined,
  };
  switch (zone) {
    case "categories": return { ...shared, moveKey: "↑ ↓", move: translate("pad.switchRow"), confirm: translate("pad.toComment"), confirmKeySuffix: "・→" };
    case "phrases": return { ...shared, move: translate("pad.move"), confirm: translate("pad.add") };
    case "actions": return { ...shared, moveKey: "← →", move: translate("pad.switch"), confirm: action === "send" ? translate("settings.send") : translate("chat.undo"), hint: translate("pad.downToComment") };
  }
}

export function getPickerPadGuide(card: DakenCursorCardState, selected: number): RoomPadGuideCopy {
  switch (card.kind) {
    case "READY_TO_PICK": return { phase: translate("pad.picking"), confirm: translate("pad.pinDetected"), refresh: translate("pad.refresh") };
    case "CONFIRM_PENDING": return card.submitting
      ? { phase: translate("pad.sendingPick") }
      : { phase: translate("pad.pickPinned"), confirm: translate("cursor.confirmSong"), cancel: translate("pad.clearPinned") };
    case "UNMATCHED_MASTER": return {
      phase: translate("pad.pickCandidate"),
      ...(card.candidates.length > 0 ? { confirm: translate("pad.pinCandidate") } : { hint: translate("pad.pickManually") }),
      ...(card.candidates.length > 1 ? { move: translate("pad.moveCandidate", { current: selected + 1, total: card.candidates.length }) } : {}),
      refresh: translate("pad.refresh"),
    };
    case "RULE_VIOLATION": return { phase: translate("pad.pickIneligible"), hint: translate("pad.moveOtherSong"), refresh: translate("pad.refresh") };
    case "COUNTER_OFFLINE": return { phase: translate("pad.pickOffline"), hint: translate("pad.orPickManually"), refresh: translate("pad.refreshStatus") };
    case "NO_SELECTION": return { phase: translate("pad.picking"), hint: translate("pad.moveToSong"), refresh: translate("pad.refresh") };
  }
}
