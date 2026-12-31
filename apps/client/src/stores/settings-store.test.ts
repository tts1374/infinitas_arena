import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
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
  assert.equal(saved.obsOverlayEnabled, false);
  assert.equal(saved.obsOverlayLayout, "panel");
  assert.equal(browser.localStorage.getItem(key), old);
  assert.equal(restored.save({ ...saved, obsOverlayEnabled: true, obsOverlayLayout: "board" }).status, "saved");
  const { settingsStore: reloaded }: { settingsStore: typeof settingsStore } =
    await import(new URL("./settings-store.ts?new-obs", import.meta.url).href);
  assert.equal(reloaded.getState().saved.obsOverlayEnabled, true);
  assert.equal(reloaded.getState().saved.obsOverlayLayout, "board");
});
