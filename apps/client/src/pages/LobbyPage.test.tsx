import assert from "node:assert/strict";
import test from "node:test";
import type { SongPack } from "@infinitas/shared";
import { Window } from "happy-dom";
import { act } from "react";
import { settingsStore, type ClientSettings } from "../stores/settings-store";
import { LobbyPage } from "./LobbyPage";

test("TOP の設定チップは所持パック数と保存済みの解禁状態を表示する", async (t) => {
  const browser = new Window({ url: "http://localhost" });
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true };
  const originalGlobals = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const initial = settingsStore.getState();
  t.after(async () => {
    settingsStore.setState(initial);
    await browser.happyDOM.close();
    for (const key of Object.keys(globals) as (keyof typeof globals)[]) {
      const descriptor = originalGlobals[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  const saved = {
    ...initial.saved,
    bitUnlockEnabled: true,
    djpUnlockEnabled: true,
    allowLeggendaria: true,
    ownedPackIds: [41],
  } satisfies ClientSettings;
  settingsStore.setState({ ...initial, saved, draft: { ...saved, djpUnlockEnabled: false } });
  const catalog = [41, 92].map((id): SongPack => ({
    inf_pack_id: id,
    pack_code: `pack-${id}`,
    pack_name: `楽曲パック ${id}`,
    display_order: id,
    created_at: "2026-12-29T00:00:00.000Z",
    updated_at: "2026-12-29T00:00:00.000Z",
  }));
  let resolveCatalog!: (response: Response) => void;
  const catalogRequest = new Promise<Response>((resolve) => { resolveCatalog = resolve; });
  t.mock.method(globalThis, "fetch", () => catalogRequest);

  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    let openCount = 0;
    await act(() => root.render(<LobbyPage onOpenSongUnlockSettings={() => { openCount += 1; }} />));
    const chip = container.querySelector<HTMLButtonElement>('button[title="楽曲パック・解禁曲の設定を開く"]');
    assert.ok(chip);
    const statusSymbols = () => Array.from(chip.querySelectorAll("span[aria-hidden]"), (node) => node.textContent);
    const accessibleStates = () => Array.from(chip.querySelectorAll(".sr-only"), (node) => node.textContent);
    const expectCount = (text: string) => assert.equal(chip.firstElementChild?.textContent, text);

    await t.test("カタログ取得前は所持数のみ表示し、解禁状態は全て見える", () => {
      expectCount("楽曲パック 1");
      assert.deepEqual(statusSymbols(), ["○", "○", "○"]);
      assert.deepEqual(accessibleStates(), ["ON", "ON", "ON"]);
    });

    await t.test("カタログ取得後は総数も表示し、チップ全体から設定を開ける", async () => {
      await act(() => resolveCatalog(Response.json({ song_packs: catalog })));
      expectCount("楽曲パック 1 / 2");
      assert.doesNotMatch(chip.textContent ?? "", /41|92|inf_pack_id/);
      act(() => chip.click());
      assert.equal(openCount, 1);
    });

    await t.test("DJP だけ OFF なら状態を区別し通常色を維持する", () => {
      act(() => settingsStore.setState({ ...initial, saved: { ...saved, djpUnlockEnabled: false }, draft: saved }));
      assert.match(chip.textContent ?? "", /BIT ○.*DJP ×.*LEGGENDARIA ○/);
      assert.deepEqual(accessibleStates(), ["ON", "OFF", "ON"]);
      assert.ok(chip.classList.contains("bg-[#252526]"));
      assert.ok(!chip.classList.contains("bg-amber-500/10"));
    });

    await t.test("パックなし・全て OFF のときだけアンバーと未設定案内を表示する", () => {
      const allOff = { ...saved, bitUnlockEnabled: false, djpUnlockEnabled: false, allowLeggendaria: false };
      act(() => settingsStore.setState({ ...initial, saved: allOff, draft: allOff }));
      assert.ok(!chip.classList.contains("bg-amber-500/10"));

      const unset = { ...allOff, ownedPackIds: [] };
      act(() => settingsStore.setState({ ...initial, saved: unset, draft: unset }));
      expectCount("楽曲パック 0 / 2");
      assert.deepEqual(statusSymbols(), ["×", "×", "×"]);
      assert.ok(chip.classList.contains("bg-amber-500/10"));
      assert.match(container.textContent ?? "", /楽曲パック・解禁曲が未設定です/);
    });
  } finally {
    act(() => root.unmount());
  }
});
