import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { eventHistoryService, type EventHistoryDocument, type UnreadableEventHistory } from "../services/event-history";
import { EventHistoryDetail, EventHistoryPage } from "./EventHistoryPage";

const receivedAt = "2026-10-25T03:37:00.000Z";
const partial = {
  schema_version: 2, event_id: "example-history", room_id: "example-room",
  settings: { event_name: "秋の大会", event_type: "TOURNAMENT", host_plays: false, play_style: "SP", win_metric: "SCORE", visibility: "PRIVATE", join_code: "ABCDEFGH" },
  host: { player_id: "host", display_name: "Host", connected: true, plays: false },
  participants: [], fixed_roster_player_ids: ["p1"], scoring_size_n: 1,
  started_at: "2026-10-25T03:30:00.000Z", ended_at: null, end_reason: null,
  rounds: [{
    round_id: "first",
    chart: { chart_key: "first-chart", expected_key: { play_style: "SP", difficulty: "ANOTHER", title_search_key: "Example Song" }, display: { title: "Example Song", level: 12 } },
    playing_player_ids: ["p1"], started_at: "2026-10-25T03:32:00.000Z", confirmed_at: receivedAt, invalidated_at: null, public_revision: 1,
    results: [{ player_id: "p1", display_name: "PLAYER", status: "SUBMITTED", metric_value: 2400, absence_reason: null, rank: 1, tournament_points: 1, confirmed_at: receivedAt }],
  }],
  overall_results: [{ player_id: "p1", display_name: "PLAYER", total_points: 1, rank: 1 }],
  last_public_revision: 1, synced_round_count: 1, results_sync_complete: false,
  last_received_at: receivedAt, completeness: "PARTIAL",
} satisfies EventHistoryDocument;
const unreadable = {
  readable: false, storage_key: "future-record", event_id: null, schema_version: 99, raw: { schema_version: 99 },
} satisfies UnreadableEventHistory;
const noOp = () => undefined;

test("empty history points back to the dedicated entry", (context) => {
  context.mock.method(eventHistoryService, "list", () => []);
  const markup = renderToStaticMarkup(<EventHistoryPage onNavigateToEntry={noOp} />);
  assert.match(markup, /開催履歴はありません/);
  assert.match(markup, /<button[^>]*>合同・大会へ/);
});

test("the list labels partial histories and keeps unsupported entries visible but unopenable", (context) => {
  context.mock.method(eventHistoryService, "list", () => [partial, unreadable]);
  const markup = renderToStaticMarkup(<EventHistoryPage onNavigateToEntry={noOp} />);
  assert.match(markup, /秋の大会/);
  assert.match(markup, /大会・1人・1曲/);
  assert.match(markup, /一部の結果のみ/);
  assert.match(markup, /このバージョンでは開けません。元の履歴データはこの端末に保持されています/);
  assert.equal((markup.match(/<button/g) ?? []).length, 1);
});

test("detail shows the received scope, timestamp, tournament standings, and round results", () => {
  const markup = renderToStaticMarkup(<EventHistoryDetail history={partial} onBack={noOp} />);
  assert.match(markup, /一部の結果のみ/);
  assert.match(markup, /この端末に届いた範囲の結果/);
  assert.match(markup, /最終受信時刻 <time dateTime="2026-10-25T03:37:00\.000Z"/);
  assert.match(markup, /総合結果/);
  assert.match(markup, /曲別結果/);
  assert.match(markup, /Example Song/);
  assert.match(markup, /2400/);
  const complete = { ...partial, completeness: "COMPLETE", results_sync_complete: true, ended_at: receivedAt, end_reason: "HOST_ENDED" } satisfies EventHistoryDocument;
  const completeMarkup = renderToStaticMarkup(<EventHistoryDetail history={complete} onBack={noOp} />);
  assert.doesNotMatch(completeMarkup, /一部の結果のみ|最終受信時刻/);
});
