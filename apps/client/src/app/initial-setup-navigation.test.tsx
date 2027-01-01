import assert from "node:assert/strict";
import test from "node:test";
import type { LobbyListResponse, MatchmakingWaitingCountResponse, SongPack } from "@infinitas/shared";
import { Window } from "happy-dom";
import { act } from "react";

const songPack = {
  inf_pack_id: 1,
  pack_code: "test-pack",
  pack_name: "Test Pack",
  display_order: 1,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
} satisfies SongPack;

test("初回起動と設定済みでロビー・自動マッチ・設定を行き来できる", async (t) => {
  const browser = new Window({ url: "http://localhost" });
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true };
  const originalGlobals = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  t.after(async () => {
    await browser.happyDOM.close();
    for (const key of Object.keys(globals)) {
      const descriptor = originalGlobals[key as keyof typeof globalThis];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  t.mock.method(globalThis, "fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/api/lobby":
        return Response.json({ rooms: [], serverTime: Date.now() } satisfies LobbyListResponse);
      case "/api/song-packs":
        return Response.json({ song_packs: [songPack] });
      case "/api/matchmaking/waiting-count":
        return Response.json({ waiting_count: 0 } satisfies MatchmakingWaitingCountResponse);
      case "/api/capabilities":
        return Response.json({});
      default:
        throw new Error(`Unexpected request: ${url}`);
    }
  });
  assert.equal(browser.localStorage.length, 0);
  const [{ App }, { createRoot }, { buildScopedStorageKey }, { sourceStore }] = await Promise.all([
    import("./App"),
    import("react-dom/client"),
    import("../runtime/runtime-config"),
    import("../stores/source-store"),
  ]);
  const settingsKey = buildScopedStorageKey("infinitas.client.settings.v1");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  function button(name: string) {
    const element = Array.from(container.querySelectorAll("button")).find(
      (candidate) => candidate.getAttribute("aria-label") === name ||
        candidate.title === name ||
        candidate.textContent?.trim() === name,
    );
    assert.ok(element, name);
    return element;
  }

  function tab(category: string) {
    const element = container.querySelector<HTMLButtonElement>(`#settings-tab-${category}`);
    assert.ok(element, category);
    return element;
  }

  function checkInitialSettings() {
    assert.equal(tab("basic").getAttribute("aria-selected"), "true");
    assert.ok(container.querySelector("#settings-dj-name"));
    assert.equal(container.querySelector("#settings-source-input"), null);
    assert.equal(tab("advanced").getAttribute("aria-selected"), "false");
    assert.equal(container.querySelectorAll('[aria-labelledby="initial-settings-title"] li').length, 3);
    assert.match(tab("basic").textContent ?? "", /要設定/);
    assert.match(tab("songs").textContent ?? "", /未設定/);
    assert.match(tab("tools").textContent ?? "", /要確認/);
  }

  async function click(name: string) {
    await act(async () => button(name).click());
  }

  try {
    await act(async () => root.render(<App />));
    assert.ok(button("自動マッチ"));
    assert.match(container.textContent ?? "", /楽曲パック・解禁曲が未設定/);

    await click("基本設定を開く");
    checkInitialSettings();
    assert.equal(browser.localStorage.getItem(settingsKey), null);
    await click("次へ：連携ツールを確認");
    assert.equal(tab("tools").getAttribute("aria-selected"), "true");
    assert.equal(document.activeElement, tab("tools"));
    assert.ok(container.querySelector("#settings-source-input"));

    await click("戻る");
    await click("自動マッチ");
    assert.equal(button("マッチングを開始").disabled, true);
    await click("基本設定を開く");
    checkInitialSettings();

    await click("戻る");
    const scrollIntoView = t.mock.method(browser.HTMLElement.prototype, "scrollIntoView");
    await click("楽曲パック・解禁曲の設定を開く");
    assert.equal(tab("songs").getAttribute("aria-selected"), "true");
    assert.equal(button("BIT解禁曲").disabled, false);
    assert.equal(button(songPack.pack_name).disabled, false);
    const heading = container.querySelector("#settings-song-unlocks");
    assert.equal(document.activeElement, heading);
    assert.ok(scrollIntoView.mock.calls.some((call) => call.this === heading));

    await act(async () => tab("basic").click());
    const name = container.querySelector<HTMLInputElement>("#settings-dj-name");
    assert.ok(name);
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      assert.ok(setValue);
      setValue.call(name, "DJTEST");
      name.dispatchEvent(new window.Event("input", { bubbles: true }));
      tab("songs").click();
    });
    assert.match(browser.localStorage.getItem(settingsKey) ?? "", /"displayName":"DJTEST"/);
    await act(async () => {
      button(songPack.pack_name).click();
      button("BIT解禁曲").click();
      button("戻る").click();
    });
    const saved = browser.localStorage.getItem(settingsKey);
    assert.ok(saved);
    assert.match(saved, /"displayName":"DJTEST"/);
    assert.match(saved, /"ownedPackIds":\[1\]/);
    assert.match(saved, /"bitUnlockEnabled":true/);
    assert.doesNotMatch(container.textContent ?? "", /基本設定を開く|楽曲パック・解禁曲が未設定/);

    await click("自動マッチ");
    assert.equal(button("マッチングを開始").disabled, false);
    assert.doesNotMatch(container.textContent ?? "", /基本設定を開く/);
    await click("ロビーへ戻る");
    await click("設定");
    await act(async () => {
      sourceStore.setState({ ...sourceStore.getState(), connectionStatus: "RUNNING" });
    });
    assert.equal(tab("basic").getAttribute("aria-selected"), "true");
    assert.equal(container.querySelector("#initial-settings-title"), null);
    assert.doesNotMatch(tab("basic").textContent ?? "", /要設定/);
    assert.match(tab("songs").textContent ?? "", /1\/1/);
    assert.match(tab("tools").textContent ?? "", /接続済/);
    assert.equal(container.querySelector<HTMLInputElement>("#settings-dj-name")?.value, "DJTEST");
    assert.equal(browser.localStorage.getItem(settingsKey), saved);
  } finally {
    await act(() => root.unmount());
  }
});
