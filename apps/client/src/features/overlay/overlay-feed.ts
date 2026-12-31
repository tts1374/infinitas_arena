import type { OverlaySnapshot } from "./overlay-snapshot";

export function subscribeToOverlay(
  update: (snapshot: OverlaySnapshot | null) => void,
  open = () => new EventSource("/events"),
  retryMs = 2_000,
): () => void {
  let source: EventSource;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function connect() {
    retry = undefined;
    source = open();
    source.addEventListener("snapshot", ({ data }: MessageEvent<string>) => {
      try {
        const snapshot: OverlaySnapshot = JSON.parse(data);
        update(snapshot?.version === 1 ? snapshot : null);
      } catch {
        update(null);
      }
    });
    source.onerror = () => {
      update(null);
      // The browser retries a dropped stream. Recreate the source only if it gave up.
      if (source.readyState === source.CLOSED && retry === undefined) {
        source.close();
        retry = setTimeout(connect, retryMs);
      }
    };
  }

  connect();
  return () => {
    clearTimeout(retry);
    source.close();
  };
}
