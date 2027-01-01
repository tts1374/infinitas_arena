import { EVENT_LIVE_SCORE_EXPIRY_MS } from "@infinitas/shared";
import { invoke } from "@tauri-apps/api/core";
import { currentLocale, i18n } from "../../i18n";
import { liveScoreDeadline } from "../../services/live-score-timeline";
import { getActiveParticipationMode } from "../../services/participation-mode";
import { isTauriRuntime } from "../../services/tauri-bridge";
import { createExternalStore, useExternalStore } from "../../stores/create-store";
import { eventRoomStore } from "../../stores/event-room-store";
import { roomStore } from "../../stores/room-store";
import { settingsStore } from "../../stores/settings-store";
import { selectOverlaySnapshot } from "./overlay-snapshot";

interface OverlayStatus {
  port: number | null;
  fallback: boolean;
  error: string | null;
}

const off: OverlayStatus = { port: null, fallback: false, error: null };
const overlayStatus = createExternalStore(off);
let retry: (() => void) | undefined;

export function useOverlayStatus(): OverlayStatus {
  return useExternalStore(overlayStatus, state => state);
}

export function retryOverlayStartup(): void {
  retry?.();
}

function isEnabled(): boolean {
  return settingsStore.getState().saved.obsOverlayEnabled === true;
}

export function startOverlayPublisher(): (() => void) | undefined {
  if (!isTauriRuntime()) return;
  let pending = false;
  let running = false;
  let stopped = false;
  let applied: boolean | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let lastContent: string | undefined;

  function schedule() {
    if (pending || stopped) return;
    pending = true;
    if (!running) queueMicrotask(() => { void sync(); });
  }

  async function sync() {
    running = true;
    try {
      while (pending && !stopped) {
        pending = false;
        clearTimeout(expiryTimer);
        const enabled = isEnabled();
        if (enabled !== applied) {
          applied = enabled;
          lastContent = undefined;
          overlayStatus.setState(off);
          const status = await invoke<OverlayStatus>("overlay_set_enabled", { enabled });
          if (stopped) return;
          if (applied !== enabled || enabled !== isEnabled()) continue;
          overlayStatus.setState(status);
        }
        if (!enabled || overlayStatus.getState().port === null) continue;

        const eventState = eventRoomStore.getState();
        const normalState = roomStore.getState();
        const mode = getActiveParticipationMode();
        const now = performance.now();
        const room = mode === "HOST_EVENT" || (mode === null && eventState.snapshot)
          ? { kind: "event" as const, state: eventState } : { kind: "normal" as const, state: normalState };
        const { updatedAt, ...content } = { ...selectOverlaySnapshot(room, Date.now(), now), locale: currentLocale() };
        if (room.kind === "event" && content.live.enabled) {
          const nextExpiry = Math.min(...[...eventState.liveScores.values()]
            .filter(({ entry }) => !entry.confirmed)
            .map(({ timeline }) => liveScoreDeadline(timeline, EVENT_LIVE_SCORE_EXPIRY_MS))
            .filter(deadline => deadline > now));
          if (Number.isFinite(nextExpiry)) {
            expiryTimer = setTimeout(schedule, Math.max(0, Math.ceil(nextExpiry - performance.now())));
          }
        }
        const key = JSON.stringify(content);
        if (key !== lastContent) {
          await invoke("overlay_update_snapshot", { snapshot: { ...content, updatedAt } });
          lastContent = key;
        }
      }
    } catch (error) {
      if (!stopped) {
        overlayStatus.setState({ ...off, error: String(error) });
        // Clear the published state when the desktop bridge rejects an update.
        await invoke("overlay_set_enabled", { enabled: false }).catch(() => undefined);
      }
    } finally {
      running = false;
      if (pending && !stopped) queueMicrotask(() => { void sync(); });
    }
  }

  retry = () => {
    applied = undefined;
    schedule();
  };
  const stop = [settingsStore.subscribe(schedule), roomStore.subscribe(schedule), eventRoomStore.subscribe(schedule)];
  i18n.on("languageChanged", schedule);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(expiryTimer);
    retry = undefined;
    stop.forEach(unsubscribe => unsubscribe());
    i18n.off("languageChanged", schedule);
  };
}
