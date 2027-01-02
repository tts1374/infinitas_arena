import { EVENT_LIVE_SCORE_EXPIRY_MS } from "@infinitas/shared";
import { invoke } from "@tauri-apps/api/core";
import { currentLocale, i18n } from "../../i18n";
import { liveScoreDeadline, LIVE_SCORE_EXPIRY_MS, type LiveScoreTimeline } from "../../services/live-score-timeline";
import { getActiveParticipationMode } from "../../services/participation-mode";
import { isTauriRuntime } from "../../services/tauri-bridge";
import { createExternalStore, useExternalStore } from "../../stores/create-store";
import { eventRoomStore } from "../../stores/event-room-store";
import { roomStore } from "../../stores/room-store";
import { settingsStore } from "../../stores/settings-store";
import { selectOverlaySnapshot, type OverlayPhase, type OverlayRoom } from "./overlay-snapshot";
import { createOverlayThrottle } from "./overlay-throttle";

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

function activeRoom(): NonNullable<OverlayRoom> {
  const mode = getActiveParticipationMode();
  const event = eventRoomStore.getState();
  return mode === "HOST_EVENT" || (mode === null && event.snapshot)
    ? { kind: "event", state: event } : { kind: "normal", state: roomStore.getState() };
}

function roomInputs(room: NonNullable<OverlayRoom>) {
  if (room.kind === "event") {
    const { snapshot, connectionStatus, playerId, resultRounds, resultsSyncComplete } = room.state;
    return [room.kind, snapshot, connectionStatus, playerId, resultRounds, resultsSyncComplete];
  }
  const { snapshot, connectionStatus, connectionPlayerId, resultReady, endedRoundIndices, roundConfirmations } = room.state;
  return [room.kind, snapshot, connectionStatus, connectionPlayerId, resultReady, endedRoundIndices, roundConfirmations];
}

function hasImmediateScoreChange(previous: NonNullable<OverlayRoom>, next: NonNullable<OverlayRoom>): boolean {
  if (previous.kind === "event" && next.kind === "event") {
    const before = previous.state.liveScores;
    const after = next.state.liveScores;
    return [...before.keys()].some(id => !after.has(id)) || [...after].some(([id, reading]) => {
      const last = before.get(id);
      return reading !== last && (reading.entry.confirmed || isTerminalChange(last?.timeline, reading.timeline));
    });
  }
  if (previous.kind === "normal" && next.kind === "normal") {
    const before = previous.state.liveScoreTimelines;
    const after = next.state.liveScoreTimelines;
    return [...before.keys()].some(id => !after.has(id)) ||
      [...after].some(([id, timeline]) => isTerminalChange(before.get(id), timeline));
  }
  return true;
}

function isTerminalChange(before: LiveScoreTimeline | undefined, after: LiveScoreTimeline | undefined) {
  return after !== undefined && after !== before &&
    (after.status !== "live" || (before !== undefined && before.status !== "live"));
}

export function startOverlayPublisher(): (() => void) | undefined {
  if (!isTauriRuntime()) return;
  let pending = false;
  let running = false;
  let stopped = false;
  let applied: boolean | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let lastContent: string | undefined;
  let lastPhase: OverlayPhase | undefined;
  let enabled = isEnabled();
  let previousRoom = activeRoom();
  let previousInputs = roomInputs(previousRoom);
  const liveUpdates = createOverlayThrottle(300, schedule);

  function schedule() {
    if (pending || stopped) return;
    pending = true;
    if (!running) queueMicrotask(() => { void sync(); });
  }

  function scheduleImmediate() {
    liveUpdates.reset();
    schedule();
  }

  function onSettingsChange() {
    const next = isEnabled();
    if (enabled === next) return;
    enabled = next;
    clearTimeout(expiryTimer);
    scheduleImmediate();
  }

  function onRoomChange() {
    const room = activeRoom();
    const values = roomInputs(room);
    const structureChanged = values.some((value, index) => value !== previousInputs[index]);
    const liveChanged = room.kind === "event"
      ? previousRoom.kind !== "event" || room.state.liveScores !== previousRoom.state.liveScores
      : previousRoom.kind !== "normal" || room.state.liveScoreTimelines !== previousRoom.state.liveScoreTimelines;
    const previous = previousRoom;
    previousRoom = room;
    previousInputs = values;
    if (!enabled || (!structureChanged && !liveChanged)) return;
    if (structureChanged || lastPhase !== "PLAYING" || hasImmediateScoreChange(previous, room)) {
      scheduleImmediate();
    } else {
      liveUpdates.push(undefined);
    }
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

        const now = performance.now();
        const room = activeRoom();
        const { updatedAt, ...content } = { ...selectOverlaySnapshot(room, Date.now(), now), locale: currentLocale() };
        lastPhase = content.phase;
        if (content.live.enabled) {
          // Expiry also has to publish when the stores' selected references stay the same.
          const deadlines = room.kind === "event" ? [...room.state.liveScores.values()]
            .filter(({ entry }) => !entry.confirmed)
            .map(({ timeline }) => liveScoreDeadline(timeline, EVENT_LIVE_SCORE_EXPIRY_MS))
            : [...room.state.liveScoreTimelines.values()].map(timeline => liveScoreDeadline(timeline, LIVE_SCORE_EXPIRY_MS));
          const nextExpiry = Math.min(...deadlines.filter(deadline => deadline > now));
          if (Number.isFinite(nextExpiry)) {
            expiryTimer = setTimeout(scheduleImmediate, Math.max(0, Math.ceil(nextExpiry - performance.now())));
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
    scheduleImmediate();
  };
  const stop = [settingsStore.subscribe(onSettingsChange), roomStore.subscribe(onRoomChange), eventRoomStore.subscribe(onRoomChange)];
  i18n.on("languageChanged", scheduleImmediate);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(expiryTimer);
    liveUpdates.reset();
    retry = undefined;
    stop.forEach(unsubscribe => unsubscribe());
    i18n.off("languageChanged", scheduleImmediate);
  };
}
