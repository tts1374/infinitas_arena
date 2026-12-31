import assert from "node:assert/strict";
import test from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { getVisualScenario } from "../../dev/visual-scenarios";
import { roomStore } from "../../stores/room-store";
import { settingsStore } from "../../stores/settings-store";
import { startOverlayPublisher } from "./overlay-publisher";
import type { OverlaySnapshot } from "./overlay-snapshot";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("publishes only changed snapshots and clears a departed room", async t => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: { crypto: globalThis.crypto }, configurable: true });
  const originalSettings = settingsStore.getState();
  const originalRoom = roomStore.getState();
  t.after(() => {
    roomStore.setState(originalRoom);
    settingsStore.setState(originalSettings);
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const { settings, room } = getVisualScenario("arena-lobby")!;
  settingsStore.replaceAll({ ...settings, obsOverlayEnabled: true });
  roomStore.setState({ ...originalRoom, snapshot: room.snapshot, connectionStatus: "CONNECTED" });
  const snapshots: OverlaySnapshot[] = [];
  mockIPC((command, args) => {
    if (command === "overlay_set_enabled") return { port: 18181, fallback: false, error: null };
    if (command === "overlay_update_snapshot") snapshots.push((args as { snapshot: OverlaySnapshot }).snapshot);
    return undefined;
  });

  const stop = startOverlayPublisher();
  assert.ok(stop);
  try {
    await flush();
    assert.deepEqual(snapshots.map(snapshot => snapshot.phase), ["LOBBY"]);
    roomStore.setState(state => ({ ...state, connectionDetail: "irrelevant detail" }));
    settingsStore.replaceAll({ ...settings, obsOverlayEnabled: true, obsOverlayLayout: "board" });
    await flush();
    assert.equal(snapshots.length, 1);
    roomStore.setState(originalRoom);
    await flush();
    assert.deepEqual(snapshots.map(snapshot => [snapshot.phase, snapshot.active]), [["LOBBY", true], ["IDLE", false]]);
    assert.deepEqual(snapshots[1]?.players, []);
  } finally {
    stop();
  }
});
