import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ChartSearchEntry } from "@infinitas/shared";
import { Window } from "happy-dom";
import { act } from "react";
import type { DakenApiChartObservation } from "../../services/daken-api";
import { sourceStore } from "../../stores/source-store";
import { useDakenCursorPicker } from "./use-daken-cursor-picker";

const chart = {
  title: "MENDES", title_search_key: "MENDES", title_qualifier: "", play_style: "SP",
  difficulty: "ANOTHER", level: 12, notes: 1831, chart_key: "mendes", artist: "Humanoid", genre: "TECHNO",
} satisfies ChartSearchEntry;
const select = { title: "MENDES", playStyle: "SP", difficulty: "ANOTHER", level: 12, notes: 1831 } satisfies DakenApiChartObservation;

async function mountPicker(t: TestContext) {
  const browser = new Window({ url: "http://localhost" });
  const original = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries({ window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const source = sourceStore.getState();
  sourceStore.setState({ ...source, connectionStatus: "RUNNING", dakenScreenMode: "select", dakenSelect: select });
  t.mock.method(globalThis, "fetch", async () => Response.json({ charts: [chart], next_cursor: null }));

  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.createElement("div"));
  const submitPick = t.mock.fn((_chart: ChartSearchEntry) => true);
  type Options = Parameters<typeof useDakenCursorPicker>[0];
  const initial = {
    apiBaseUrl: "http://localhost", roomId: "same-room", roomGeneration: 1, matchId: "first-match", playerId: "player",
    submittedPickCount: 0, unlockFilterKey: "", rules: { playStyle: "SP", levelFilter: "ANY" },
    usedKeys: new Set<string>(), canSubmit: true, submitPick,
  } satisfies Options;
  let current: ReturnType<typeof useDakenCursorPicker> | undefined;
  function Picker({ options }: { options: Options }) {
    current = useDakenCursorPicker(options);
    return null;
  }
  t.after(async () => {
    await act(async () => root.unmount());
    sourceStore.setState(source);
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) {
      const descriptor = original[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await browser.close();
  });
  const render = (patch: Partial<Options> = {}) => act(async () => root.render(<Picker options={{ ...initial, ...patch }} />));
  const picker = () => {
    assert.ok(current);
    return current;
  };
  const decide = async (expected: string) => {
    await act(async () => assert.equal(picker().decide(), expected));
  };
  await render();
  assert.equal(picker().card.kind, "READY_TO_PICK");
  return { render, picker, decide, submitPick };
}

test("同じ部屋・世代・提出数でも再戦の初回選曲に前試合の仮セットや提出が残らない", async t => {
  const { render, picker, decide, submitPick } = await mountPicker(t);
  await decide("stage");
  assert.deepEqual(picker().card, { kind: "CONFIRM_PENDING", chart, submitting: false });
  await decide("confirm");
  assert.deepEqual(picker().card, { kind: "CONFIRM_PENDING", chart, submitting: true });
  await render({ canSubmit: false });
  await render({ matchId: "rematch" });
  assert.equal(picker().card.kind, "READY_TO_PICK");
  await decide("stage");
  await decide("confirm");
  assert.equal(submitPick.mock.callCount(), 2);
});

test("同一選曲の一時切断では仮セットを保持し、復帰後に再送信できる", async t => {
  const { render, picker, decide, submitPick } = await mountPicker(t);
  await decide("stage");
  await decide("confirm");
  await decide("error");
  await render({ canSubmit: false });
  assert.deepEqual(picker().card, { kind: "CONFIRM_PENDING", chart, submitting: false });
  await decide("error");
  assert.equal(submitPick.mock.callCount(), 1);
  await render();
  await decide("confirm");
  assert.equal(submitPick.mock.callCount(), 2);
});

test("選曲画面を閉じて同じ選曲へ戻っても以前の仮セットと失敗表示は復活しない", async t => {
  const { render, picker, decide, submitPick } = await mountPicker(t);
  submitPick.mock.mockImplementationOnce(() => false);
  await decide("stage");
  await decide("error");
  assert.equal(picker().submitFailed, true);
  await render({ roomId: null, canSubmit: false });
  await render();
  assert.equal(picker().card.kind, "READY_TO_PICK");
  await decide("stage");
  assert.equal(picker().submitFailed, false);
});
