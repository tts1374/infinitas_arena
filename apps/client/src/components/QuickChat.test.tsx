import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickChat, type QuickChatProps } from "./QuickChat";

test("クイックチャットを開くボタンに日本語のツールチップとアクセシブルな名前がある", () => {
  const props = {
    available: true,
    messages: [],
    onSubmit: () => true,
  } satisfies QuickChatProps;

  const markup = renderToStaticMarkup(<QuickChat {...props} />);
  assert.match(markup, /<button[^>]*title="クイックチャットを開く"[^>]*aria-label="クイックチャットを開く"/);
});
