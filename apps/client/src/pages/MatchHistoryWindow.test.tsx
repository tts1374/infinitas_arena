import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

// Vite loads the window stylesheet in the app. Node only renders the markup.
const stylesheet = new URL("./match-history-window.css", import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    return url === stylesheet
      ? { format: "module", source: "", shortCircuit: true }
      : nextLoad(url, context);
  },
});
const { MatchHistoryWindow } = await import("./MatchHistoryWindow").finally(() => hooks.deregister());

function renderHistory(search: string) {
  const initialWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { search }, localStorage: { getItem: () => null } },
  });
  try {
    return renderToStaticMarkup(<MatchHistoryWindow />);
  } finally {
    if (initialWindow) {
      Object.defineProperty(globalThis, "window", initialWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
}

test("対戦履歴ウィンドウの見出しと今回の起動のみの案内を空状態で表示する", () => {
  const markup = renderHistory("");

  assert.match(markup, /<h1>Match History<\/h1>/);
  assert.match(markup, /<span>今回の起動のみ<\/span>/);
  assert.match(markup, /この起動セッションの試合履歴はまだありません。/);
});

test("対戦履歴ウィンドウは記録があっても今回の起動のみの案内とゲーム用語を表示する", () => {
  const markup = renderHistory("?scenario=match-history-window");

  assert.match(markup, /<span>今回の起動のみ<\/span>/);
  assert.match(markup, />BPL<\/span>/);
  assert.match(markup, />WIN 5 - 2<\/strong>/);
  assert.match(markup, /BP 5 \/ 2 pt/);
  assert.doesNotMatch(markup, /この起動セッションの試合履歴はまだありません。/);
});
