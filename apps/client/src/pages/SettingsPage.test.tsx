import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SongPack } from "@infinitas/shared";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { GamepadDevice, GamepadInput, GamepadSnapshot } from "../features/gamepad/gamepad-bridge";
import { DEFAULT_GAMEPAD_BINDINGS } from "../features/gamepad/gamepad-settings-model";
import { buildScopedStorageKey } from "../runtime/runtime-config";
import { settingsStore, type ClientSettings } from "../stores/settings-store";
import { sourceStore } from "../stores/source-store";
import { SettingsPage, SongPackErrorDialog } from "./SettingsPage";

function renderSettings(roomJoined = false) {
  const initial = settingsStore.getState();
  const fixture = { ...initial.saved, displayName: "DJTEST", dakenCounterV3Port: 9001 } satisfies ClientSettings;
  settingsStore.setState(() => ({ ...initial, saved: fixture, draft: fixture }));
  try {
    return renderToStaticMarkup(<SettingsPage roomJoined={roomJoined} onNavigateToLobby={() => {}} />);
  } finally {
    settingsStore.setState(() => initial);
  }
}

test("打鍵カウンタv3 の設定ポートと既定値は初期状態で閉じた接続先詳細に表示する", () => {
  const markup = renderSettings();
  const [, main, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>接続先の詳細<\/summary>(.*?)<\/details>/s) ?? [];
  assert.ok(main && details);
  assert.match(main, /打鍵カウンタv3/);
  assert.match(main, /ローカルAPIを有効にする/);
  assert.doesNotMatch(main, /リザルト手帳|Reflux|フォルダを選ぶ|ws:\/\//);
  assert.match(details, /ws:\/\/127\.0\.0\.1:9001\/api\/v1/);
  assert.match(details, /既定のポート番号 <code>8769<\/code>/);
});

test("入室中も接続の対処を表示し、ポート番号は編集できない", () => {
  const initial = sourceStore.getState();
  sourceStore.setState({ ...initial, connectionStatus: "ERROR" });
  try {
    const markup = renderSettings(true);
    assert.match(markup, /ルーム参加中は変更できません/);
    assert.match(markup, /<input id="settings-source-input"[^>]*\sdisabled=""/);
    assert.match(markup, /未接続/);
    assert.match(markup, /ローカルAPIの有効化、ポート番号を確認/);
  } finally {
    sourceStore.setState(initial);
  }
});

test("楽曲パック取得失敗では対処を通常表示し、例外は初期状態で閉じた詳細に入れる", () => {
  const error = new Error("Fixture request failed <503>");
  const markup = renderToStaticMarkup(<SongPackErrorDialog error={error} onClose={() => {}} />);
  const [, main, details] = markup.match(/^(.*?)<details class="[^"]*"><summary[^>]*>トラブルの詳細<\/summary>(.*?)<\/details>/s) ?? [];
  assert.ok(main && details);
  assert.match(main, /楽曲パック一覧の取得に失敗しました/);
  assert.match(main, /インターネット接続を確認し、ロビーに戻ってから設定画面を開き直してください/);
  assert.doesNotMatch(main, /Fixture request failed|APIの状態/);
  assert.match(details, /Fixture request failed &lt;503&gt;/);
});

test("例外詳細が空のときは楽曲パック取得失敗の対処だけを表示する", () => {
  const markup = renderToStaticMarkup(<SongPackErrorDialog error={new Error("")} onClose={() => {}} />);
  assert.match(markup, /インターネット接続を確認/);
  assert.doesNotMatch(markup, /トラブルの詳細|<details/);
});

const SETTINGS_KEY = buildScopedStorageKey("infinitas.client.settings.v1");
const INVALID_DJ_NAME = "不正";
const INVALID_PORT = "65536";
const PACK_NAMES = ["Pack One", "Pack Two"] as const;
const songPacks = PACK_NAMES.map((packName, index) => ({
  inf_pack_id: index + 1,
  pack_code: `test-pack-${index + 1}`,
  pack_name: packName,
  display_order: index,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
} satisfies SongPack));

async function mountSettings(t: TestContext, overrides: Partial<ClientSettings> = {}, roomJoined = false) {
  const browser = new Window({ url: "http://localhost" });
  const globals = { window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true };
  const originalGlobals = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }

  const initial = settingsStore.getState();
  const fixture = {
    ...initial.saved,
    displayName: "DJTEST",
    dakenCounterV3Port: 9001,
    bitUnlockEnabled: false,
    djpUnlockEnabled: false,
    allowLeggendaria: false,
    ownedPackIds: [],
    ...overrides,
  } satisfies ClientSettings;
  settingsStore.setState({ ...initial, saved: fixture, draft: fixture });
  browser.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...fixture, dakenCounterV3ApiPortMigrated: true }));
  t.mock.method(globalThis, "fetch", async () => Response.json({ song_packs: songPacks }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(browser, "setTimeout", setTimeout);
  t.mock.method(browser, "clearTimeout", clearTimeout);

  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let mounted = true;
  function unmount() {
    if (mounted) {
      mounted = false;
      root.unmount();
    }
  }
  t.after(async () => {
    act(unmount);
    settingsStore.setState(initial);
    await browser.happyDOM.close();
    for (const key of Object.keys(globals)) {
      const descriptor = originalGlobals[key as keyof typeof globalThis];
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  const showSettings = () => root.render(
    <StrictMode>
      <SettingsPage roomJoined={roomJoined} onNavigateToLobby={showLobby} />
    </StrictMode>,
  );
  function showLobby() {
    root.render(<h1>ロビー</h1>);
  }
  function button(text: string) {
    const element = Array.from(container.querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.trim() === text ||
        candidate.querySelector("h2")?.textContent === text);
    assert.ok(element, `Button not found: ${text}`);
    return element;
  }
  function input(id: string) {
    const element = container.querySelector<HTMLInputElement>(`#${id}`);
    assert.ok(element, `Input not found: ${id}`);
    return element;
  }
  function changeInput(id: string, value: string) {
    const element = input(id);
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    assert.ok(setValue);
    setValue.call(element, value);
    element.dispatchEvent(new window.Event("input", { bubbles: true }));
  }
  function assertSaved(expected: Partial<ClientSettings>) {
    const saved = settingsStore.getState().saved;
    for (const [key, value] of Object.entries(expected)) {
      assert.deepEqual(saved[key as keyof ClientSettings], value, key);
    }
    const stored = browser.localStorage.getItem(SETTINGS_KEY);
    assert.ok(stored);
    assert.deepEqual(JSON.parse(stored), { ...saved, dakenCounterV3ApiPortMigrated: true });
  }

  await act(async () => showSettings());
  return { assertSaved, browser, button, changeInput, container, fixture, input, showLobby, showSettings, unmount };
}

test("ゲームパッドは初期状態で見出しだけを表示し、ブラウザでは案内を表示する", async t => {
  const page = await mountSettings(t);
  const toggle = page.container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="ゲームパッド操作を有効化"]');
  assert.ok(toggle);
  const card = toggle.closest("section");
  assert.ok(card);
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  assert.doesNotMatch(card.textContent ?? "", /使用するコントローラ|入力テスト/);
  await act(async () => { toggle.click(); });
  assert.match(card.textContent ?? "", /デスクトップアプリの設定でコントローラを選んでください/);
  assert.equal(card.querySelector("select")?.disabled, true);
  page.assertSaved({ gamepadEnabled: true });
  assert.match(page.container.querySelector('[aria-live="polite"]')?.textContent ?? "", /保存しました/);
  await act(async () => { toggle.click(); });
  page.assertSaved({ gamepadEnabled: false });
  assert.equal(toggle.getAttribute("aria-checked"), "false");
});

test("設定画面で指定パッドの入力をテストし、十字キーを拒否し、重複する割り当てを保存する", async t => {
  const page = await mountSettings(t, {
    gamepadDeviceId: "xbox",
    gamepadDeviceName: "Xbox Wireless Controller",
  });
  const xbox = {
    id: "xbox", name: "Xbox Wireless Controller", vendorId: 0x045e, productId: null,
    connection: "usb", faceLabels: ["A ボタン", "B ボタン", "X ボタン", "Y ボタン"], iidxCandidate: false,
  } satisfies GamepadDevice;
  const dedicated = { ...xbox, id: "dedicated", name: "PHOENIXWAN", iidxCandidate: true } satisfies GamepadDevice;
  const connected = {
    revision: 1, devices: [xbox, dedicated], requestedDeviceId: xbox.id, selectedDeviceId: xbox.id, failed: false,
  } satisfies GamepadSnapshot;
  let listed: GamepadSnapshot = connected;
  let scans = 0;
  mockIPC(command => {
    if (command === "list_gamepads") {
      scans += 1;
      return listed;
    }
    return null;
  }, { shouldMockEvents: true });
  const toggle = page.container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="ゲームパッド操作を有効化"]');
  assert.ok(toggle);
  const card = toggle.closest("section");
  assert.ok(card);
  // Wait for the dynamic Tauri event registration as well as the React commit.
  await act(async () => { toggle.click(); });
  await act(async () => { await import("@tauri-apps/api/core"); });
  assert.match(card.textContent ?? "", /接続済み/);

  const raw = (deviceId: string, button: Extract<GamepadInput, { kind: "raw" }>["button"]) =>
    act(async () => { await emit<GamepadInput>("gamepad://input", { kind: "raw", deviceId, button }); });
  await raw(dedicated.id, { code: "south", label: "A ボタン", direction: null });
  assert.doesNotMatch(card.textContent ?? "", /入力検知/);
  await raw(xbox.id, { code: "south", label: "A ボタン", direction: null });
  assert.match(card.textContent ?? "", /入力検知 「決定（A ボタン）」/);
  await act(async () => { t.mock.timers.tick(1500); });
  assert.doesNotMatch(card.textContent ?? "", /入力検知/);

  const confirm = () => card.querySelector<HTMLButtonElement>('[aria-label="決定のボタンを割り当て"]');
  await act(async () => { confirm()?.click(); });
  assert.match(card.textContent ?? "", /入力待機中/);
  await raw(xbox.id, { code: "dpadUp", label: "十字キー ↑", direction: "up" });
  assert.match(card.querySelector('[role="alert"]')?.textContent ?? "", /十字キーは移動専用です/);
  await raw(xbox.id, { code: "east", label: "B ボタン", direction: null });
  assert.doesNotMatch(card.textContent ?? "", /入力待機中|十字キーは移動専用です/);
  page.assertSaved({
    gamepadEnabled: true,
    gamepadBindings: {
      ...DEFAULT_GAMEPAD_BINDINGS,
      confirm: DEFAULT_GAMEPAD_BINDINGS.cancel,
      cancel: DEFAULT_GAMEPAD_BINDINGS.confirm,
    },
  });
  await act(async () => { page.button("初期値に戻す").click(); });
  page.assertSaved({ gamepadBindings: DEFAULT_GAMEPAD_BINDINGS });

  listed = { ...connected, revision: 2, devices: [dedicated], selectedDeviceId: null };
  await act(async () => { await emit("gamepad://devices", listed); });
  assert.match(card.textContent ?? "", /前回選んだ「Xbox Wireless Controller」は現在未接続/);
  assert.equal(confirm()?.disabled, true);
  await act(async () => { page.button("再読込").click(); });
  assert.ok(scans >= 2);
  const select = card.querySelector("select");
  assert.ok(select);
  const option = select.querySelector<HTMLOptionElement>('option[value="dedicated"]');
  assert.match(option?.textContent ?? "", /非推奨・専コン候補/);
  assert.equal(option?.disabled, false);
  await act(async () => {
    select.value = dedicated.id;
    select.dispatchEvent(new page.browser.Event("change", { bubbles: true }) as unknown as Event);
  });
  page.assertSaved({ gamepadDeviceId: dedicated.id, gamepadDeviceName: dedicated.name });
});

test("各パック操作と解禁曲トグルはデバウンスを待たず保存され、直後に離脱しても反映される", async (t) => {
  const page = await mountSettings(t);
  const changes = [
    { label: PACK_NAMES[0], saved: { ownedPackIds: [1] } },
    { label: PACK_NAMES[0], saved: { ownedPackIds: [] } },
    { label: "すべて選択", saved: { ownedPackIds: [1, 2] } },
    { label: "すべて解除", saved: { ownedPackIds: [] } },
    { label: "BIT解禁曲", saved: { bitUnlockEnabled: true } },
    { label: "DJP解禁曲", saved: { djpUnlockEnabled: true } },
    { label: "LEGGENDARIA譜面", saved: { allowLeggendaria: true } },
  ];
  for (const { label, saved } of changes) {
    act(() => page.button(label).click());
    page.assertSaved(saved);
    act(page.showLobby);
    page.assertSaved(saved);
    await act(async () => page.showSettings());
  }
});

test("連続クリックと即時遷移で途中の状態に巻き戻らない", async (t) => {
  const page = await mountSettings(t);
  const write = t.mock.method(page.browser.localStorage, "setItem");
  act(() => {
    page.changeInput("settings-dj-name", "DJNEW");
    page.button("BIT解禁曲").click();
    page.button("BIT解禁曲").click();
    page.button(PACK_NAMES[0]).click();
    page.button(PACK_NAMES[1]).click();
    page.button("DJP解禁曲").click();
    page.button("戻る").click();
  });
  assert.match(page.container.textContent ?? "", /ロビー/);
  page.assertSaved({ displayName: "DJNEW", bitUnlockEnabled: false, djpUnlockEnabled: true, ownedPackIds: [1, 2] });
  const writesBeforeTick = write.mock.callCount();
  act(() => t.mock.timers.tick(500));
  assert.equal(write.mock.callCount(), writesBeforeTick);
});

for (const exit of ["戻る", "別画面への遷移", "アンマウント"] as const) {
  test(`${exit}でデバウンス待ちの最新の入力を保存する`, async (t) => {
    const page = await mountSettings(t);
    act(() => page.changeInput("settings-dj-name", "DJOLD"));
    page.assertSaved({ displayName: "DJTEST", dakenCounterV3Port: 9001 });
    act(() => {
      page.changeInput("settings-dj-name", "DJNEW");
      page.changeInput("settings-source-input", "9020");
      if (exit === "戻る") {
        page.button(exit).click();
      } else if (exit === "別画面への遷移") {
        page.showLobby();
      } else {
        page.unmount();
      }
    });
    page.assertSaved({ displayName: "DJNEW", dakenCounterV3Port: 9020 });
  });
}

test("不正な DJ NAME の入力とエラー表示を保ちながらポート番号・パック・解禁を保存する", async (t) => {
  const page = await mountSettings(t);
  act(() => {
    page.changeInput("settings-dj-name", INVALID_DJ_NAME);
    page.changeInput("settings-source-input", "9020");
    page.button(PACK_NAMES[0]).click();
    page.button("BIT解禁曲").click();
  });
  page.assertSaved({ displayName: "DJTEST", dakenCounterV3Port: 9020, ownedPackIds: [1], bitUnlockEnabled: true });
  assert.equal(page.input("settings-dj-name").value, INVALID_DJ_NAME);
  assert.match(page.container.textContent ?? "", /DJ NAME に使用できない文字が含まれています/);
  assert.match(page.container.textContent ?? "", /未保存（入力エラー）/);

  act(() => page.changeInput("settings-dj-name", "DJNEW"));
  act(() => t.mock.timers.tick(500));
  page.assertSaved({ displayName: "DJNEW", dakenCounterV3Port: 9020, ownedPackIds: [1], bitUnlockEnabled: true });
  assert.equal(page.container.querySelector("#settings-dj-name-error"), null);
});

test("不正なポート番号の入力とエラー表示を保ちながら DJ NAME・パック・解禁を保存する", async (t) => {
  const page = await mountSettings(t);
  act(() => {
    page.changeInput("settings-dj-name", "DJNEW");
    page.changeInput("settings-source-input", INVALID_PORT);
    page.button("すべて選択").click();
    page.button("LEGGENDARIA譜面").click();
  });
  page.assertSaved({ displayName: "DJNEW", dakenCounterV3Port: 9001, ownedPackIds: [1, 2], allowLeggendaria: true });
  assert.equal(page.input("settings-source-input").value, INVALID_PORT);
  assert.match(page.container.textContent ?? "", /ポート番号は 1〜65535 の整数で入力してください/);
  assert.match(page.container.textContent ?? "", /未保存（入力エラー）/);

  act(() => page.unmount());
  page.assertSaved({ displayName: "DJNEW", dakenCounterV3Port: 9001, ownedPackIds: [1, 2], allowLeggendaria: true });
});

test("両入力が不正でもパックを保存し、入力エラーを両方表示する", async (t) => {
  const page = await mountSettings(t);
  act(() => {
    page.changeInput("settings-dj-name", INVALID_DJ_NAME);
    page.changeInput("settings-source-input", INVALID_PORT);
    page.button("すべて選択").click();
  });
  page.assertSaved({ displayName: "DJTEST", dakenCounterV3Port: 9001, ownedPackIds: [1, 2] });
  assert.equal(page.input("settings-dj-name").value, INVALID_DJ_NAME);
  assert.equal(page.input("settings-source-input").value, INVALID_PORT);
  assert.equal(page.input("settings-dj-name").getAttribute("aria-invalid"), "true");
  assert.equal(page.input("settings-source-input").getAttribute("aria-invalid"), "true");
});

test("入室中はパック・解禁曲・ポート番号の操作をロックする", async (t) => {
  const page = await mountSettings(t, { ownedPackIds: [1] }, true);
  assert.ok(page.input("settings-source-input").disabled);
  act(() => {
    for (const label of [...PACK_NAMES, "すべて選択", "すべて解除", "BIT解禁曲", "DJP解禁曲", "LEGGENDARIA譜面"]) {
      const button = page.button(label);
      assert.ok(button.disabled, label);
      button.click();
    }
  });
  act(page.unmount);
  page.assertSaved(page.fixture);
});

for (const failure of ["malformed", "error"] as const) {
  test(`即時保存の ${failure} を表示し、保存済みの値を保持する`, async (t) => {
    const page = await mountSettings(t);
    if (failure === "malformed") {
      page.browser.localStorage.setItem(SETTINGS_KEY, "{invalid");
    } else {
      t.mock.method(page.browser.localStorage, "setItem", () => {
        throw new DOMException("test quota", "QuotaExceededError");
      });
    }
    const stored = page.browser.localStorage.getItem(SETTINGS_KEY);

    act(() => {
      page.changeInput("settings-dj-name", INVALID_DJ_NAME);
      page.button("BIT解禁曲").click();
    });
    const errorNotice = page.container.querySelector("footer [role=alert]");
    assert.ok(errorNotice);
    assert.match(errorNotice.textContent ?? "", failure === "malformed"
      ? /設定を読み込めず、変更を保存できませんでした/
      : /空き容量や保存先へのアクセス権を確認/);
    assert.match(page.container.textContent ?? "", /DJ NAME に使用できない文字が含まれています/);
    assert.equal(settingsStore.getState().saved.bitUnlockEnabled, false);
    assert.equal(settingsStore.getState().draft.bitUnlockEnabled, true);
    assert.equal(page.browser.localStorage.getItem(SETTINGS_KEY), stored);
  });
}
