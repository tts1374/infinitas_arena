import assert from "node:assert/strict";
import test from "node:test";
import type { ChartSearchEntry } from "@infinitas/shared";
import type { DakenApiChartObservation } from "../../services/daken-api";
import {
  createDakenCursorLookup, getDakenCursorCardState, normalizeDakenCursorTitle, resolveDakenCursor, stageDakenCursorPick,
  type DakenCursorMatch,
} from "./daken-cursor-pick";

const mendes = {
  title: "MENDES", title_search_key: "MENDES", title_qualifier: "", play_style: "SP",
  difficulty: "ANOTHER", level: 12, notes: 1831, chart_key: "mendes", artist: "Humanoid", genre: "TECHNO",
} satisfies ChartSearchEntry;
const stasis = { ...mendes, chart_key: "stasis", title: "Stasis", level: 11 } satisfies ChartSearchEntry;
const select = { title: "MENDES", playStyle: "SP", difficulty: "ANOTHER", level: 12, notes: 1831 } satisfies DakenApiChartObservation;
const rules = { playStyle: "SP", levelFilter: "LV12" } as const;

test("名寄せは全角・大文字小文字・記号とエイリアスに対応し、曖昧な同名譜面を自動確定しない", async t => {
  let alias: string[] = [];
  let catalog: ChartSearchEntry[] = [mendes];
  t.mock.method(globalThis, "fetch", async (request: RequestInfo | URL) => {
    const url = new URL(String(request));
    if (url.pathname.endsWith("/resolve")) return Response.json({ title_search_keys: alias });
    if (url.pathname.includes("/rooms/")) return Response.json({ charts: catalog, next_cursor: null });
    const keyword = url.searchParams.get("keyword")?.normalize("NFKC").toLowerCase();
    const charts = keyword ? catalog.filter(chart => chart.title.toLowerCase().includes(keyword)) : catalog;
    return Response.json({ charts, next_cursor: null });
  });
  const resolve = (title: string) => resolveDakenCursor("http://example.test", "room", rules, { ...select, title }, new AbortController().signal);
  assert.equal(normalizeDakenCursorTitle(" Ｍｅｎｄｅｓ・― "), "mendes");
  assert.deepEqual(await resolve("Ｍｅｎｄｅｓ・"), { chart: mendes, violation: null });
  alias = ["MENDES"];
  assert.deepEqual(await resolve("メンデス"), { chart: mendes, violation: null });
  alias = [];
  const variant = { ...mendes, chart_key: "variant", title: "MENDES (Alt.)", title_qualifier: "(Alt.)" };
  catalog = [mendes, variant];
  assert.deepEqual(await resolve("MENDES"), { candidates: [mendes, variant] });
});

test("SP/DP・レベル・共通解禁を判定し、ルームの許可リストにある部分一致だけを出す", async t => {
  let catalog: ChartSearchEntry[] = [mendes, stasis];
  let eligible: ChartSearchEntry[] = [];
  t.mock.method(globalThis, "fetch", async (request: RequestInfo | URL) => {
    const url = new URL(String(request));
    if (url.pathname.endsWith("/resolve")) return Response.json({ title_search_keys: [] });
    return Response.json({
      charts: url.pathname.includes("/rooms/") ? eligible : catalog,
      next_cursor: null,
    });
  });
  const resolve = (title: string, playStyle: "SP" | "DP" = "SP") =>
    resolveDakenCursor("http://example.test", "room", rules, { ...select, title, playStyle }, new AbortController().signal);
  assert.deepEqual(await resolve("Stasis"), { chart: stasis, violation: "LEVEL" });
  assert.deepEqual(await resolve("MENDES"), { chart: mendes, violation: "UNLOCK" });
  const dp = { ...mendes, play_style: "DP", chart_key: "dp" } satisfies ChartSearchEntry;
  catalog = [dp];
  assert.deepEqual(await resolve("MENDES", "DP"), { chart: dp, violation: "STYLE" });
  const hyper = { ...mendes, difficulty: "HYPER", chart_key: "hyper" } satisfies ChartSearchEntry;
  catalog = [mendes, stasis];
  eligible = [hyper, stasis, mendes];
  assert.deepEqual(await resolve("Mend"), { candidates: [mendes, hyper] });
});

test("6状態、候補最大3件、仮セットの曲固定・解除、BPL4の2曲目と既出曲", () => {
  const input = { connected: true, observation: select, match: { chart: mendes, violation: null }, usedKeys: new Set<string>(), scope: "pick1", confirmation: null };
  const ready = getDakenCursorCardState(input);
  assert.equal(ready.kind, "READY_TO_PICK");
  assert.equal(getDakenCursorCardState({ ...input, connected: false }).kind, "COUNTER_OFFLINE");
  assert.equal(getDakenCursorCardState({ ...input, observation: null }).kind, "NO_SELECTION");
  const candidates = Array.from({ length: 5 }, (_, i) => ({ ...mendes, chart_key: String(i) }));
  const unmatched = getDakenCursorCardState({ ...input, match: { candidates }, usedKeys: new Set(["0"]) });
  assert.equal(unmatched.kind, "UNMATCHED_MASTER");
  assert.deepEqual(unmatched.candidates.map(chart => chart.chart_key), ["1", "2", "3"]);
  assert.equal(stageDakenCursorPick(unmatched, input.scope, 2)?.chart.chart_key, "3");
  assert.equal(stageDakenCursorPick(unmatched, input.scope, 3), null);
  const confirmation = stageDakenCursorPick(ready, input.scope, 0);
  assert.deepEqual(getDakenCursorCardState({ ...input, confirmation, observation: null }), { kind: "CONFIRM_PENDING", chart: mendes, submitting: false });
  assert.equal(getDakenCursorCardState({ ...input, observation: null }).kind, "NO_SELECTION", "戻ると最新のカーソル状態へ復帰");
  const usedKeys = new Set([mendes.chart_key]);
  const duplicate = getDakenCursorCardState({ ...input, confirmation, usedKeys, scope: "pick2" });
  assert.deepEqual(duplicate, { kind: "RULE_VIOLATION", chart: mendes, violation: "DUPLICATE" });
  assert.equal(stageDakenCursorPick(duplicate, "pick2", 0), null);
  const next = getDakenCursorCardState({ ...input, confirmation, usedKeys, scope: "pick2", match: { chart: stasis, violation: null } });
  assert.equal(stageDakenCursorPick(next, "pick2", 0)?.chart, stasis);
});

test("古い取得が後から完了しても最新曲だけを通知し、再訪はキャッシュを使う", async () => {
  const pending: Array<{ signal: AbortSignal; resolve: (match: DakenCursorMatch) => void }> = [];
  const published: Array<DakenCursorMatch | "failed"> = [];
  const lookup = createDakenCursorLookup((_observation, signal) => new Promise(resolve => pending.push({ signal, resolve })));
  const oldRead = lookup.read(select, match => published.push(match));
  const next = { ...select, title: stasis.title };
  const newRead = lookup.read(next, match => published.push(match));
  assert.ok(pending[0]?.signal.aborted);
  const current = { chart: stasis, violation: "LEVEL" } as const;
  pending[1]?.resolve(current);
  pending[0]?.resolve({ chart: mendes, violation: null });
  await Promise.all([oldRead, newRead]);
  assert.equal(published.length, 1);
  assert.deepEqual(published[0], current);
  await lookup.read(next, match => published.push(match));
  assert.deepEqual(published, [current, current]);
  assert.equal(pending.length, 2);
});
