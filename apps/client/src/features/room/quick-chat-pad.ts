import type { GamepadDirection } from "../gamepad/gamepad-settings-model";

export type ChatPadZone = "categories" | "phrases" | "actions";
export type ChatPadAction = "remove" | "send";

export interface ChatPadGuideState {
  zone: ChatPadZone;
  action: ChatPadAction;
  hasDraft: boolean;
}

export const INITIAL_CHAT_PAD_GUIDE: ChatPadGuideState = { zone: "categories", action: "send", hasDraft: false };

type PhraseRect = Pick<DOMRectReadOnly, "top" | "left" | "width">;

export function getPhraseRows(rects: readonly PhraseRect[]): number[][] {
  if (rects.length === 0) return [];
  const indices = rects.map((_, index) => index);
  // Without layout measurements, preserve access to every phrase in DOM order.
  if (rects.every(rect => rect.width === 0)) return [indices];

  const rows: number[][] = [];
  for (const index of indices.sort((a, b) => rects[a]!.top - rects[b]!.top)) {
    const lastRow = rows.at(-1);
    if (lastRow && Math.abs(rects[index]!.top - rects[lastRow[0]!]!.top) <= 2) {
      lastRow.push(index);
    } else {
      rows.push([index]);
    }
  }
  return rows.map(row => row.sort((a, b) => rects[a]!.left - rects[b]!.left));
}

export function movePhraseFocus(rects: readonly PhraseRect[], index: number, direction: GamepadDirection, targetX: number | null) {
  const rows = getPhraseRows(rects);
  const rowIndex = rows.findIndex(row => row.includes(index));
  const row = rows[rowIndex];
  if (!row) return { index, targetX };

  if (direction === "left" || direction === "right") {
    const column = row.indexOf(index);
    if (direction === "left" && column === 0) return { index, targetX: null, exit: "categories" as const };
    const next = row[column + (direction === "left" ? -1 : 1)];
    return { index: next ?? index, targetX: null };
  }

  const centerX = (phrase: number) => rects[phrase]!.left + rects[phrase]!.width / 2;
  const x = targetX ?? centerX(index);
  if (direction === "up" && rowIndex === 0) return { index, targetX: x, exit: "actions" as const };
  const nextRow = rows[rowIndex + (direction === "up" ? -1 : 1)];
  const next = nextRow?.reduce((best, phrase) =>
    Math.abs(centerX(phrase) - x) < Math.abs(centerX(best) - x) ? phrase : best);
  return { index: next ?? index, targetX: x };
}
