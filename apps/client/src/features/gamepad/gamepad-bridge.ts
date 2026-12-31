import { useEffect, useRef } from "react";
import { isTauriRuntime } from "../../services/tauri-bridge";
import { useSettingsStore } from "../../stores/settings-store";
import type { GamepadAction, GamepadBindings, GamepadButton, GamepadDirection } from "./gamepad-settings-model";

export interface GamepadDevice {
  id: string;
  name: string;
  vendorId: number | null;
  productId: number | null;
  connection: "usb" | "bluetooth" | "xinput" | null;
  faceLabels: [string, string, string, string];
  iidxCandidate: boolean;
}

export interface GamepadSnapshot {
  revision: number;
  devices: GamepadDevice[];
  requestedDeviceId: string | null;
  selectedDeviceId: string | null;
  failed: boolean;
}

interface GamepadConfig {
  enabled: boolean;
  deviceId: string | null;
  deviceName: string | null;
  bindings: GamepadBindings;
  mode: "actions" | "test";
}

/**
 * One event stream for the selected pad. Test mode emits only raw press edges.
 * Normal mode emits D-pad edges, debounced presses, and a SKIP attempt from
 * 0% to one cancellation or 100% followed by completion. Room actions should
 * check the current screen and local play state before acting on these events.
 * After a name-based reconnect, deviceId is the active ID in DeviceSnapshot,
 * which can differ from the saved device ID.
 */
export type GamepadInput = { deviceId: string } & (
  | { kind: "raw"; button: GamepadButton }
  | { kind: "move"; direction: GamepadDirection }
  | { kind: "press"; action: Exclude<GamepadAction, "skip"> }
  | { kind: "skipProgress"; percent: number }
  | { kind: "skipCancelled" }
  | { kind: "skipCompleted" }
);

export async function listGamepads(): Promise<GamepadSnapshot> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("list_gamepads");
}

export async function listenToGamepadDevices(receive: (snapshot: GamepadSnapshot) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<GamepadSnapshot>("gamepad://devices", event => receive(event.payload), { target: "main" });
}

export async function listenToGamepadInput(receive: (event: GamepadInput) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<GamepadInput>("gamepad://input", event => receive(event.payload), { target: "main" });
}

export function useGamepadConfiguration(testMode: boolean): void {
  const enabled = useSettingsStore(state => state.draft.gamepadEnabled);
  const deviceId = useSettingsStore(state => state.draft.gamepadDeviceId);
  const deviceName = useSettingsStore(state => state.draft.gamepadDeviceName);
  const bindings = useSettingsStore(state => state.draft.gamepadBindings);
  const pending = useRef(Promise.resolve());

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let obsolete = false;
    const config: GamepadConfig = { enabled, deviceId, deviceName, bindings, mode: testMode ? "test" : "actions" };
    pending.current = pending.current.then(async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      if (!obsolete) await invoke("configure_gamepad", { config });
    }).catch(() => {
      // The settings device list reports an unavailable desktop monitor.
    });
    return () => { obsolete = true; };
  }, [enabled, deviceId, deviceName, bindings, testMode]);
}
