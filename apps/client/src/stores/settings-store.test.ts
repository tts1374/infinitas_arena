import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { DEFAULT_GAMEPAD_BINDINGS } from "../features/gamepad/gamepad-settings-model";
import { buildScopedStorageKey } from "../runtime/runtime-config";
import type { settingsStore } from "./settings-store";

test("restores OBS off when the saved v1 settings predate OBS", async t => {
  const browser = new Window({ url: "http://localhost" });
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  t.after(async () => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
    await browser.happyDOM.close();
  });
  const key = buildScopedStorageKey("infinitas.client.settings.v1");
  const old = JSON.stringify({ displayName: "OLD", dakenCounterV3Port: 8769, voiceVolume: 25 });
  browser.localStorage.setItem(key, old);
  const url = new URL("./settings-store.ts?legacy-obs", import.meta.url);
  const { settingsStore: restored }: { settingsStore: typeof settingsStore } = await import(url.href);
  const { saved } = restored.getState();
  assert.equal(saved.displayName, "OLD");
  assert.equal(saved.voiceVolume, 25);
  assert.equal(saved.locale, "auto");
  assert.equal(saved.obsOverlayEnabled, false);
  assert.equal(saved.obsOverlayLayout, "panel");
  assert.equal(saved.obsOverlayLite, false);
  assert.equal(saved.gamepadEnabled, false);
  assert.equal(saved.gamepadDeviceId, null);
  assert.equal(saved.gamepadDeviceName, null);
  assert.deepEqual(saved.gamepadBindings, DEFAULT_GAMEPAD_BINDINGS);
  assert.equal(browser.localStorage.getItem(key), old);
  restored.update("displayName", "DRAFT");
  assert.equal(restored.saveLocale("ko").status, "saved");
  assert.equal(restored.getState().draft.displayName, "DRAFT");
  assert.equal(restored.getState().saved.displayName, "OLD");
  assert.equal(restored.save({ ...restored.getState().saved, obsOverlayEnabled: true, obsOverlayLayout: "board", obsOverlayLite: true }).status, "saved");
  const { settingsStore: reloaded }: { settingsStore: typeof settingsStore } =
    await import(new URL("./settings-store.ts?new-obs", import.meta.url).href);
  assert.equal(reloaded.getState().saved.obsOverlayEnabled, true);
  assert.equal(reloaded.getState().saved.obsOverlayLayout, "board");
  assert.equal(reloaded.getState().saved.obsOverlayLite, true);
  assert.equal(reloaded.getState().saved.locale, "ko");
});

test("recovers invalid gamepad settings and round-trips valid v1 settings", async t => {
  const browser = new Window({ url: "http://localhost" });
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  t.after(async () => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
    await browser.happyDOM.close();
  });
  const key = buildScopedStorageKey("infinitas.client.settings.v1");
  browser.localStorage.setItem(key, JSON.stringify({
    displayName: "DJTEST",
    gamepadEnabled: "true",
    gamepadDeviceId: 123,
    gamepadDeviceName: "Gamepad",
    gamepadBindings: {
      confirm: { code: "east", label: "B ボタン" },
      refresh: { code: "dpadUp", label: "十字キー" },
      skip: { code: "east", label: "B ボタン" },
    },
  }));
  const { settingsStore: restored }: { settingsStore: typeof settingsStore } =
    await import(new URL("./settings-store.ts?invalid-gamepad", import.meta.url).href);
  const { saved } = restored.getState();
  assert.equal(saved.displayName, "DJTEST");
  assert.equal(saved.gamepadEnabled, false);
  assert.equal(saved.gamepadDeviceId, null);
  assert.equal(saved.gamepadDeviceName, null);
  assert.deepEqual(saved.gamepadBindings, {
    ...DEFAULT_GAMEPAD_BINDINGS,
    confirm: DEFAULT_GAMEPAD_BINDINGS.cancel,
    cancel: DEFAULT_GAMEPAD_BINDINGS.confirm,
  });
  const next = { ...saved, gamepadEnabled: true, gamepadDeviceId: "chosen", gamepadDeviceName: "Xbox Controller" };
  assert.equal(restored.save(next).status, "saved");
  const { settingsStore: reloaded }: { settingsStore: typeof settingsStore } =
    await import(new URL("./settings-store.ts?valid-gamepad", import.meta.url).href);
  assert.deepEqual(reloaded.getState().saved, next);
});
