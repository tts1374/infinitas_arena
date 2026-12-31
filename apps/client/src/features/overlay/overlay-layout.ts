export type OverlayLayout = "panel" | "board";

export const OVERLAY_LAYOUTS = [
  { id: "panel", label: "本人視点パネル", size: "520×960", use: "プレー画面の横に置く" },
  { id: "board", label: "大会主催者ボード (16:9)", size: "1920×1080", use: "配信画面全体に重ねる" },
] as const satisfies readonly { id: OverlayLayout; label: string; size: string; use: string }[];

export function buildOverlayUrl(port: number, layout: OverlayLayout): string {
  return `http://127.0.0.1:${port}/overlay?layout=${layout}`;
}
