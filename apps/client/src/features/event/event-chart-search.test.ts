import assert from "node:assert/strict";
import test from "node:test";
import type { ChartSearchEntry, ChartSearchQuery, ChartSearchResponse } from "@infinitas/shared";
import { createChartSearch, type ChartSearchState } from "../room/chart-search";

const chart = (key: string): ChartSearchEntry => ({ chart_key: key, play_style: "SP", difficulty: "ANOTHER", level: 12, title: key, title_qualifier: "", artist: "artist", genre: "genre", title_search_key: key });
const query: ChartSearchQuery = { play_style: "SP", level_filter: "ANY", keyword: "" };
function fixture() {
  const requests: { room: string; query: ChartSearchQuery; signal: AbortSignal | undefined; resolve: (response: ChartSearchResponse) => void; reject: () => void }[] = [];
  let latest: ChartSearchState = { charts: [], nextCursor: null, loading: false, error: false };
  const reader = createChartSearch((room, query, signal) => new Promise((resolve, reject) => requests.push({ room, query, signal, resolve, reject: () => reject(new Error("unavailable")) })), next => { latest = next; });
  return { reader, requests, get latest() { return latest; } };
}

test("room candidates continue past the first API page with one in-flight cursor request", async () => {
  const f = fixture();
  const first = f.reader.reset("room", query);
  const firstPage = Array.from({ length: 50 }, (_, index) => chart(`chart-${index}`));
  assert.equal(f.requests[0]!.query.limit, 50);
  f.requests[0]!.resolve({ charts: firstPage, next_cursor: "50", total_count: 51 }); await first;
  assert.equal(f.latest.totalCount, 51);
  const more = f.reader.loadMore(); await f.reader.loadMore();
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1]!.query.cursor, "50");
  assert.equal(f.requests[1]!.query.limit, 50);
  const later = chart("later");
  f.requests[1]!.resolve({ charts: [firstPage[0]!, later], next_cursor: null, total_count: 51 }); await more;
  assert.deepEqual(f.latest.charts, [...firstPage, later]);
  assert.equal(f.latest.nextCursor, null);
  const next = f.reader.reset("another-room", query);
  f.requests[2]!.resolve({ charts: [chart("next")], next_cursor: "page-2" }); await next;
  assert.equal(f.latest.totalCount, undefined, "older Worker responses do not inherit a previous search count");
  f.reader.dispose(); await f.reader.loadMore();
  assert.equal(f.requests.length, 3, "a queued observer callback cannot start reads after unmount");
});

test("search/room changes and disposal reject obsolete successful or failed responses", async () => {
  const f = fixture();
  const old = f.reader.reset("old-room", query);
  const current = f.reader.reset("new-room", { ...query, keyword: "new", difficulty: "HYPER", level: 10, version: "30" });
  assert.equal(f.latest.charts.length, 0);
  f.requests[1]!.resolve({ charts: [chart("current")], next_cursor: null }); await current;
  f.requests[0]!.resolve({ charts: [chart("obsolete")], next_cursor: "old" }); await old;
  assert.deepEqual(f.latest.charts.map(chart => chart.chart_key), ["current"]);
  assert.equal(f.requests[1]!.room, "new-room");
  assert.deepEqual(f.requests[1]!.query, { ...query, keyword: "new", difficulty: "HYPER", level: 10, version: "30", limit: 50 });
  const pending = f.reader.reset("new-round", query); f.reader.dispose();
  f.requests[2]!.reject(); await pending;
  assert.equal(f.latest.error, false);
});

test("next-page failures remain visible and explicit retry uses the same cursor", async () => {
  const f = fixture();
  const first = f.reader.reset("room", query);
  f.requests[0]!.resolve({ charts: [chart("first")], next_cursor: "page-2", total_count: 2 }); await first;
  const more = f.reader.loadMore(); f.requests[1]!.reject(); await more;
  assert.equal(f.latest.error, true);
  assert.equal(f.latest.charts[0]!.chart_key, "first");
  assert.equal(f.latest.totalCount, 2);
  await f.reader.loadMore(); assert.equal(f.requests.length, 2);
  const retry = f.reader.retry(); assert.equal(f.requests[2]!.query.cursor, "page-2");
  await f.reader.retry();
  assert.equal(f.requests.length, 3);
  f.requests[2]!.resolve({ charts: [chart("later")], next_cursor: null }); await retry;
  assert.equal(f.latest.error, false);
  assert.deepEqual(f.latest.charts.map(chart => chart.chart_key), ["first", "later"]);
  assert.equal(f.latest.totalCount, undefined);
});

test("first-page failure retries without a cursor and clears the error on success", async () => {
  const f = fixture();
  const first = f.reader.reset("room", query);
  f.requests[0]!.reject(); await first;
  assert.equal(f.latest.error, true);
  assert.deepEqual(f.latest.charts, []);
  const retry = f.reader.retry();
  assert.deepEqual(f.requests[1]!.query, { ...query, limit: 50 });
  f.requests[1]!.resolve({ charts: [], next_cursor: null, total_count: 0 }); await retry;
  assert.equal(f.latest.error, false);
  assert.equal(f.latest.totalCount, 0);
});

test("reset and dispose abort the in-flight AbortSignal before starting a new request", async () => {
  const f = fixture();
  const first = f.reader.reset("room-1", { ...query, keyword: "a" });
  assert.equal(f.requests[0]!.signal?.aborted, false);

  const second = f.reader.reset("room-1", { ...query, keyword: "ab" });
  assert.equal(f.requests[0]!.signal?.aborted, true);
  assert.equal(f.requests[1]!.signal?.aborted, false);

  f.requests[0]!.reject();
  await first;
  assert.equal(f.latest.error, false);

  f.reader.dispose();
  assert.equal(f.requests[1]!.signal?.aborted, true);
  f.requests[1]!.reject();
  await second;
  assert.equal(f.latest.error, false);
});
