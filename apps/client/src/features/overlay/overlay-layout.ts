export type OverlayLayout = "panel" | "board";

export const OVERLAY_LAYOUTS = [
  { id: "panel", label: "obs.panelLabel", size: "520×960", use: "obs.panelUse" },
  { id: "board", label: "obs.boardLabel", size: "1920×1080", use: "obs.boardUse" },
] as const satisfies readonly { id: OverlayLayout; label: string; size: string; use: string }[];

export function isOverlayLite(options: URLSearchParams): boolean {
  return options.get("lite") === "1";
}

export function buildOverlayUrl(port: number, layout: OverlayLayout, { lite = false } = {}): string {
  return `http://127.0.0.1:${port}/overlay?layout=${layout}${lite ? "&lite=1" : ""}`;
}
