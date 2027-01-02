import type { OverlaySnapshot } from "./overlay-snapshot";
import { createOverlayThrottle } from "./overlay-throttle";

function isSameLiveTrack(previous: OverlaySnapshot | null, next: OverlaySnapshot): boolean {
  return previous?.active === next.active && previous.phase === "PLAYING" && next.phase === "PLAYING" &&
    previous.locale === next.locale && previous.roomMode === next.roomMode && previous.rule === next.rule &&
    previous.round.current === next.round.current && previous.round.total === next.round.total &&
    previous.track?.title === next.track?.title && previous.track?.difficulty === next.track?.difficulty &&
    previous.track?.level === next.track?.level && previous.track?.pickedByPlayerId === next.track?.pickedByPlayerId &&
    previous.live.enabled && next.live.enabled && previous.live.spoilerProtected === next.live.spoilerProtected &&
    previous.live.shutterHeld === next.live.shutterHeld;
}

export function subscribeToOverlay(
  update: (snapshot: OverlaySnapshot | null) => void,
  { lite = false, open = () => new EventSource("/events"), retryMs = 2_000 } = {},
): () => void {
  let source: EventSource;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let previous: OverlaySnapshot | null = null;
  const liveUpdates = createOverlayThrottle(1_000, update);

  function receive(snapshot: OverlaySnapshot | null) {
    // The feed exposes round results and the held-score indicator as immediate
    // boundaries. Live score samples within a track use the latest value.
    if (lite && snapshot && isSameLiveTrack(previous, snapshot)) {
      liveUpdates.push(snapshot);
    } else {
      liveUpdates.reset();
      if (lite && snapshot?.phase === "PLAYING" && snapshot.live.enabled &&
          snapshot.players.some(player => player.trackMetricValue !== null)) {
        liveUpdates.push(snapshot);
      } else {
        update(snapshot);
      }
    }
    previous = snapshot;
  }

  function connect() {
    retry = undefined;
    source = open();
    source.addEventListener("snapshot", ({ data }: MessageEvent<string>) => {
      try {
        const snapshot: OverlaySnapshot = JSON.parse(data);
        receive(snapshot?.version === 1 ? snapshot : null);
      } catch {
        receive(null);
      }
    });
    source.onerror = () => {
      receive(null);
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
    liveUpdates.reset();
    source.close();
  };
}
