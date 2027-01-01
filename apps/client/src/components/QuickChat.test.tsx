import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { Window } from "happy-dom";
import { act, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GamepadInput, GamepadSnapshot } from "../features/gamepad/gamepad-bridge";
import { DEFAULT_GAMEPAD_BINDINGS, type GamepadDirection } from "../features/gamepad/gamepad-settings-model";
import { RoomGamepad } from "../features/room/RoomGamepad";
import type { PadFeedback } from "../features/room/room-gamepad-model";
import { i18n } from "../i18n";
import { QuickChat, type QuickChatPad, type QuickChatProps } from "./QuickChat";

test("クイックチャットを開くボタンに日本語のツールチップとアクセシブルな名前がある", () => {
  const props = {
    available: true,
    messages: [],
    onSubmit: () => true,
  } satisfies QuickChatProps;

  const markup = renderToStaticMarkup(<QuickChat {...props} />);
  assert.match(markup, /<button[^>]*title="クイックチャットを開く"[^>]*aria-label="クイックチャットを開く"/);
});

async function mountChat(t: TestContext, withPad = true) {
  const browser = new Window({ url: "http://localhost" });
  const original = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries({ window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) {
      const descriptor = original[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await browser.close();
  });

  const deviceId = "test-pad";
  const snapshot = {
    revision: 1, requestedDeviceId: null, selectedDeviceId: deviceId, failed: false,
    devices: [{ id: deviceId, name: "Test Pad", vendorId: null, productId: null, connection: null,
      faceLabels: ["A", "B", "X", "Y"], iidxCandidate: false }],
  } satisfies GamepadSnapshot;
  if (withPad) mockIPC(command => {
    if (command === "list_gamepads") return snapshot;
    throw new Error(`Unexpected IPC command: ${command}`);
  }, { shouldMockEvents: true });
  const padRef = createRef<QuickChatPad>();
  const onSubmit = t.mock.fn((_input: Parameters<QuickChatProps["onSubmit"]>[0]) => true);
  let feedback: PadFeedback | void;
  async function render(available = true, messages: QuickChatProps["messages"] = []) {
    const chat = <QuickChat available={available} messages={messages} onSubmit={onSubmit} padRef={padRef} />;
    await act(async () => root.render(withPad ? (
      <RoomGamepad bindings={DEFAULT_GAMEPAD_BINDINGS} requestedDeviceId={null} roomScope="room"
        playing={false} phase="lobby" dialog={false} blocked={false} canRematch={false}
        isHost primaryDisabled={false} skipRound={null}
        picker={{ card: { kind: "NO_SELECTION" }, selectedCandidate: 0, refreshing: false, canSubmit: false }}
        onPickInput={() => {}} onChatInput={input => (feedback = padRef.current?.receive(input))}
        onTarget={() => "error"} onSkip={() => false}
      >{chat}</RoomGamepad>
    ) : chat));
  }
  const button = (name: string) => {
    const match = Array.from(container.querySelectorAll("button")).find(element =>
      (element.getAttribute("aria-label") ?? element.textContent) === name);
    assert.ok(match, name);
    return match;
  };
  const click = (name: string) => act(async () => button(name).click());
  const focused = () => {
    const control = container.querySelector(".gp-chat-drawer button.gp-focused");
    return control?.getAttribute("aria-label") ?? control?.textContent;
  };
  const guide = (key: string) => Array.from(container.querySelectorAll(".gp-guide-action kbd"))
    .find(element => element.textContent === key)?.parentElement?.textContent;
  const sendInput = async (input: GamepadInput) => {
    feedback = undefined;
    await act(async () => emit("gamepad://input", input));
    return feedback;
  };
  const move = (direction: GamepadDirection) => sendInput({ kind: "move", deviceId, direction });
  const press = (action: "confirm" | "cancel" | "refresh") => sendInput({ kind: "press", deviceId, action });
  await render();
  return { container, render, button, click, focused, guide, press, move, onSubmit };
}

test("開いたクイックチャットの受信履歴は表示言語の切り替えに追従する", async (t) => {
  const { container, click, render } = await mountChat(t, false);
  t.after(async () => { await i18n.changeLanguage("ja"); });
  await render(true, [{
    id: "received",
    playerId: "sender",
    displayName: "SENDER",
    phraseIds: ["a-002", "ya-001"],
    message: "ありがとうよろしく",
    sentAt: "2026-05-05T00:00:00.000Z",
  }]);
  await click("クイックチャットを開く");

  for (const [locale, expected] of [["ja", "ありがとうよろしく"], ["en", "Thanks Good luck"], ["ko", "고마워요 잘 부탁해"]]) {
    await act(async () => { await i18n.changeLanguage(locale); });
    assert.equal(container.querySelector(".rounded-tl-sm")?.textContent, expected, locale);
  }
});

test("チャットの3ゾーンでガイドが切り替わり、Aで追加し操作バーから送信できる", async t => {
  const { container, focused, guide, move, press, onSubmit } = await mountChat(t);
  await move("right");
  await press("confirm");
  assert.equal(focused(), "あ行");
  assert.equal(container.querySelectorAll(".gp-chat-title .gp-pad-badge").length, 1);
  assert.equal(guide("↑ ↓"), "↑ ↓行切替");
  assert.equal(guide("A・→"), "A・→コメント欄へ");
  assert.equal(guide("B"), "Bチャットを閉じる");
  assert.equal(guide("Y"), undefined);
  await move("up");
  assert.equal(focused(), "あ行");
  await move("down");
  assert.equal(focused(), "か行");
  await move("right");
  assert.equal(focused(), "これ");
  assert.equal(container.querySelectorAll(".gp-chat-drawer button .gp-pad-badge").length, 0);
  await move("left");
  assert.equal(focused(), "か行");
  await move("up");
  await press("confirm");
  assert.equal(focused(), "お願いします");
  assert.equal(guide("A"), "A追加");
  assert.equal(await press("confirm"), "stage");
  await move("right");
  assert.equal(focused(), "ありがとう");
  assert.equal(await press("confirm"), "stage");
  assert.equal(onSubmit.mock.callCount(), 0);
  assert.equal(guide("B"), "B1つ戻す");
  assert.equal(guide("Y"), "Y送信");
  await move("up");
  assert.equal(focused(), "送信");
  assert.equal(guide("A"), "A送信");
  await move("left");
  assert.equal(focused(), "1つ戻す");
  assert.equal(guide("A"), "A1つ戻す");
  assert.equal(await press("confirm"), "cancel");
  assert.equal(focused(), "1つ戻す");
  await move("down");
  assert.equal(focused(), "ありがとう");
  await move("up");
  assert.equal(focused(), "送信");
  assert.equal(await press("confirm"), "confirm");
  assert.deepEqual(onSubmit.mock.calls[0]?.arguments, [{ phraseIds: ["a-001"], message: "お願いします" }]);
  assert.equal(focused(), "ありがとう");
  assert.equal(guide("Y"), undefined);
  await press("confirm");
  await move("up");
  await move("left");
  assert.equal(await press("confirm"), "cancel");
  assert.equal(focused(), "ありがとう");
  await press("confirm");
  await move("up");
  await move("left");
  assert.equal(await press("refresh"), "confirm");
  assert.deepEqual(onSubmit.mock.calls[1]?.arguments, [{ phraseIds: ["a-002"], message: "ありがとう" }]);
  assert.equal(focused(), "ありがとう");
});

test("Bは1つ戻してから閉じ、Yは空なら無操作で送信失敗時は組み立てを保持する", async t => {
  const { click, container, focused, guide, move, press, render, onSubmit } = await mountChat(t);
  await click("クイックチャットを開く");
  assert.equal(await press("refresh"), undefined);
  await move("right");
  await press("confirm");
  await press("confirm");
  await press("confirm");
  assert.equal(await press("confirm"), "error");
  await move("left");
  assert.equal(focused(), "あ行");
  assert.equal(await press("cancel"), "cancel");
  await move("up");
  assert.equal(focused(), "送信");
  assert.equal(await press("cancel"), "cancel");
  assert.equal(await press("cancel"), "cancel");
  assert.equal(focused(), "お願いします");
  assert.ok(container.querySelector(".gp-chat-drawer"));
  assert.equal(await press("cancel"), "cancel");
  assert.equal(container.querySelector(".gp-chat-drawer"), null);
  await click("クイックチャットを開く");
  assert.equal(focused(), "あ行");
  await click("お願いします");
  onSubmit.mock.mockImplementationOnce(() => false);
  assert.equal(await press("refresh"), "error");
  assert.match(container.textContent ?? "", /送信できませんでした。接続状態を確認してください/);
  assert.equal(guide("Y"), "Y送信");
  assert.equal(await press("refresh"), "confirm");
  assert.equal(focused(), "あ行");
  assert.equal(guide("Y"), undefined);
  await render(false);
  await press("confirm");
  assert.equal(await press("confirm"), "error");
});

test("パッドOFFでもクリックでカテゴリ切替・追加・削除・送信・閉じるを操作できる", async t => {
  const { button, click, container, onSubmit } = await mountChat(t, false);
  await click("クイックチャットを開く");
  await click("か行");
  await click("これ");
  await click("ここ");
  await click("1つ戻す");
  await click("送信");
  assert.deepEqual(onSubmit.mock.calls[0]?.arguments, [{ phraseIds: ["ka-001"], message: "これ" }]);
  assert.ok(button("送信").disabled);
  assert.equal(container.querySelector(".gp-focused,.gp-pad-badge,.gp-guide-bar"), null);
  await click("クイックチャットを閉じる");
  assert.ok(button("クイックチャットを開く"));
});
