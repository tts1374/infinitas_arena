import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { subscribeToOverlay } from "./overlay-feed";
import { OverlayView } from "./overlay-panel";
import { eventRows, hostPageCount, roundLabel, trackDifference, trackProgressRatio } from "./overlay-panel-model";
import type { OverlayPlayer, OverlaySnapshot } from "./overlay-snapshot";

function players(count: number, self = 1): OverlayPlayer[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `internal-id-${index}`,
    name: `DJ ${index + 1}`,
    isSelf: index === self,
    totalRank: count - index,
    totalPoints: index * 2,
    trackRank: index + 1,
    trackMetricValue: 3000 - index * 100,
    trackMetricDiff: index === 0 ? 0 : -100 * index,
    trackProgressRatio: 1,
  }));
}

const arena = {
  version: 1, active: true, updatedAt: 1, roomMode: "ARENA", rule: "EX_SCORE", phase: "PLAYING",
  round: { current: 2, total: 4, label: "ROUND 2 / 4" },
  track: { title: "選曲", difficulty: "SPA", level: 12, pickedByPlayerId: "internal-picker-id", pickedByName: "DJ 2" },
  live: { enabled: true, spoilerProtected: false, shutterHeld: false, referencePlayerId: "internal-reference-id" },
  players: players(4),
} satisfies OverlaySnapshot;
const event = {
  ...arena, roomMode: "HOST_EVENT", round: { current: null, total: null }, players: players(20, 13),
} satisfies OverlaySnapshot;

function render(snapshot: OverlaySnapshot | null, search = "?layout=panel") {
  return renderToStaticMarkup(<OverlayView snapshot={snapshot} options={new URLSearchParams(search)} />);
}

function countBars(markup: string) {
  return (markup.match(/class="score-bar-fill"/g) ?? []).length;
}

test("ARENA renders four live columns separately from points sorted descending", () => {
  const markup = render(arena);
  assert.match(markup, /ROUND 2 \/ 4/);
  assert.match(markup, /PICK: DJ 2/);
  assert.match(markup, /data-columns="4"/);
  assert.equal(countBars(markup), 4);
  const [track, overall] = markup.split('data-zone="overall-standings"');
  assert.ok(track && overall);
  assert.doesNotMatch(track, /\bpt\b|TOT /);
  assert.equal(countBars(overall), 0);
  assert.ok(overall.indexOf("6 pt") < overall.indexOf("4 pt"));
  assert.match(markup, /bar-column" data-self="true"/);
});

test("BPL and BPL4 use two columns and retain the final track during the shutter", () => {
  for (const roomMode of ["BPL", "BPL4"] as const) {
    const snapshot = { ...arena, roomMode, players: players(2), live: { ...arena.live, shutterHeld: true } };
    const markup = render(snapshot);
    assert.match(markup, /STAGE 2 \/ 4/);
    assert.match(markup, /data-columns="2"/);
    assert.match(markup, /FINAL TRACK/);
    assert.equal(countBars(markup), 2);
  }
  assert.match(render({ ...arena, phase: "RESULT" }), /FINAL TRACK/);
});

test("zero live measurements remain valid while unavailable ones have no filled bar", () => {
  const [first, second] = players(2);
  assert.ok(first && second);
  const snapshot = {
    ...arena,
    players: [
      { ...first, trackMetricValue: 0 },
      { ...second, trackRank: null, trackMetricValue: null, trackMetricDiff: null },
    ],
  } satisfies OverlaySnapshot;
  const markup = render(snapshot);
  assert.match(markup, /track-score mono">0</);
  assert.match(markup, /track-score mono">—</);
  assert.equal(countBars(markup), 1);
});

test("LOBBY, SELECTING and FINAL contain no graph, including for HOST EVENT", () => {
  for (const phase of ["LOBBY", "SELECTING", "FINAL"] as const) {
    for (const room of [arena, event]) {
      const markup = render({ ...room, phase });
      assert.match(markup, /OVERALL STANDINGS/);
      assert.match(markup, /TOTAL PT/);
      assert.doesNotMatch(markup, /score-bar|THIS TRACK/);
    }
  }
});

test("twenty-player track and point views pin self with neighbours and show only their own section", () => {
  const playing = render(event);
  assert.match(playing, /THIS TRACK — EX SCORE \(2s AGG\)/);
  assert.match(playing, /TOT \d+pt/);
  assert.match(playing, /BAR = EX SCORE/);
  assert.match(playing, /DJ 13.*DJ 14.*DJ 15/);
  assert.match(playing, /event-track-row" data-self="true"/);
  assert.match(playing, /• • •/);
  assert.equal(countBars(playing), 8);
  const final = render({ ...event, phase: "FINAL" });
  assert.match(final, /event-pt-row" data-self="true"/);
  assert.match(final, /TOTAL PT \(NO BAR\)/);
  assert.doesNotMatch(final, /score-bar|TOT \d|BAR =/);
  assert.equal(eventRows(players(20), 0).fixed.length, 7);
  for (const self of [5, 19]) {
    const { rest, caption } = eventRows(players(20, self), 0);
    assert.ok(rest.some(player => player.isSelf));
    assert.equal(caption, "• • •");
  }
});

test("non-participant pagination retains top three and cycles through every other rank", () => {
  const sorted = players(20, -1);
  const host = { ...event, players: sorted } satisfies OverlaySnapshot;
  assert.equal(hostPageCount(sorted.length), 4);
  const paged = Array.from({ length: 4 }, (_, page) => {
    const { fixed, caption, rest } = eventRows(sorted, page);
    assert.deepEqual(fixed.map(player => player.trackRank), [1, 2, 3]);
    assert.equal(caption, `AUTO PAGE ${page + 1} / 4`);
    assert.equal(rest.length, page < 3 ? 5 : 2);
    return rest;
  }).flat();
  assert.deepEqual(paged, sorted.slice(3));
  assert.match(render(host), /AUTO PAGE 1 \/ 4/);
  assert.match(render(host), /HOST FALLBACK: TOP 3 \+ PAGED/);
  assert.match(render({ ...arena, players: players(5) }), /2s AGG/);
});

test("score ratios and difference tones follow the displayed rule", () => {
  assert.equal(trackProgressRatio(null, 3000, "EX_SCORE"), 0);
  assert.equal(trackProgressRatio(300, 3000, "EX_SCORE"), 0.12);
  assert.equal(trackProgressRatio(1500, 3000, "EX_SCORE"), 0.5);
  assert.equal(trackProgressRatio(3000, 1000, "EX_SCORE"), 1);
  assert.equal(trackProgressRatio(0, 0, "MISS_COUNT"), 1);
  assert.equal(trackProgressRatio(100, 100, "MISS_COUNT"), 1 - 1 / 1.15);
  assert.equal(trackProgressRatio(10, 100, "MISS_COUNT"), 1 - 10 / (100 * 1.15));
  assert.equal(trackProgressRatio(150, 100, "MISS_COUNT"), 0.12);
  const [, second] = players(2);
  assert.ok(second);
  assert.deepEqual(trackDifference(second, "MISS_COUNT"), { label: "-100", tone: "ahead" });
  assert.deepEqual(trackDifference(second, "EX_SCORE"), { label: "-100", tone: "behind" });
  assert.equal(trackDifference({ ...second, trackMetricDiff: 100 }, "MISS_COUNT").tone, "behind");
  assert.equal(trackDifference({ ...second, trackMetricDiff: 100 }, "EX_SCORE").tone, "ahead");
});

test("pre-start protection and pending round counts hide values without displaying raw null", () => {
  const markup = render({ ...event, live: { ...event.live, spoilerProtected: true } });
  assert.match(markup, /プレー開始を待っています/);
  assert.doesNotMatch(markup, /score-bar|3,000|null|0 \/ 0|panel-round/);
  assert.equal(roundLabel({ ...event, round: { current: 2, total: null } }), "TRACK 2");
  assert.equal(roundLabel({ ...event, round: { current: 0, total: 0 } }), null);
});

test("only display fields enter the panel DOM", () => {
  const snapshot = {
    ...arena, joinCode: "secret-code", inviteUrl: "https://example.invalid/invite",
    passcode: "secret-pass", error: "raw-internal-error",
    track: { ...arena.track, title: "<script>ordinary DJ name</script>" },
  };
  const markup = render(snapshot);
  assert.match(markup, /&lt;script&gt;ordinary DJ name&lt;\/script&gt;/);
  assert.doesNotMatch(markup, /<script|<button|<input|secret-|example\.invalid|raw-internal-error|internal-id|internal-picker|internal-reference/);
});

test("SSE loss and inactive snapshots render nothing outside debug mode", () => {
  assert.equal(render(null), "");
  assert.equal(render({ ...arena, active: false }), "");
  assert.equal(render({ ...arena, phase: "IDLE" }), "");
  assert.equal(render(null, "?layout=board"), "");
  assert.match(render(null, "?debug=1"), /対戦の開始を待っています/);
});

class Feed extends EventTarget {
  readonly CLOSED = 2;
  readyState = 0;
  onerror: (() => void) | null = null;
  close() { this.readyState = this.CLOSED; }
  snapshot(snapshot: OverlaySnapshot) {
    this.dispatchEvent(new MessageEvent("snapshot", { data: JSON.stringify(snapshot) }));
  }
}

test("subscription drops its snapshot on error and retries a terminal SSE disconnect", async () => {
  const feeds: Feed[] = [];
  const rendered: string[] = [];
  let onRestart: (feed: Feed) => void;
  const restarted = new Promise<Feed>(resolve => { onRestart = resolve; });
  const open = () => {
    const feed = new Feed();
    feeds.push(feed);
    if (feeds.length === 2) onRestart(feed);
    return feed as unknown as EventSource;
  };
  const stop = subscribeToOverlay(snapshot => rendered.push(render(snapshot)), { open, retryMs: 0 });
  try {
    const first = feeds[0];
    assert.ok(first);
    first.snapshot(arena);
    assert.equal(countBars(rendered.at(-1)!), 4);
    first.onerror?.();
    assert.equal(rendered.at(-1), "");
    assert.equal(feeds.length, 1);
    first.close();
    first.onerror?.();
    const next = await restarted;
    next.snapshot(arena);
    assert.equal(countBars(rendered.at(-1)!), 4);
  } finally {
    stop();
  }
  assert.equal(feeds.at(-1)?.readyState, 2);
});

test("only lite=1 marks the root of either overlay layout", () => {
  assert.match(render(arena, "?layout=panel&lite=1"), /<main class="panel-shell" data-lite="true">/);
  assert.match(render(arena, "?layout=board&lite=1"), /<main class="board-shell" data-lite="true">/);
  for (const query of ["", "?lite=0", "?lite=true", "?lite=01"]) {
    assert.doesNotMatch(render(arena, query), /data-lite/);
  }
});

test("lite confines live updates to one per second and applies the latest update", t => {
  const feed = new Feed();
  const updates: Array<number | undefined> = [];
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const advance = (ms: number) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
  const stop = subscribeToOverlay(snapshot => updates.push(snapshot?.updatedAt), {
    lite: true, open: () => feed as unknown as EventSource,
  });

  feed.snapshot({ ...arena, phase: "LOBBY", updatedAt: 0 });
  feed.snapshot({ ...arena, updatedAt: 1 });
  feed.snapshot({ ...arena, updatedAt: 2 });
  feed.snapshot({ ...arena, updatedAt: 3 });
  feed.snapshot({ ...arena, updatedAt: 4 });
  advance(999);
  assert.deepEqual(updates, [0, 1]);
  advance(1);
  assert.deepEqual(updates, [0, 1, 4]);

  feed.snapshot({ ...arena, updatedAt: 5 });
  const nextTrack = { ...arena, track: { ...arena.track, title: "別の曲" } };
  feed.snapshot({ ...nextTrack, updatedAt: 6 });
  feed.snapshot({ ...nextTrack, updatedAt: 7 });
  feed.snapshot({ ...nextTrack, updatedAt: 8 });
  feed.snapshot({ ...nextTrack, live: { ...arena.live, shutterHeld: true }, updatedAt: 9 });
  feed.snapshot({ ...nextTrack, phase: "RESULT", updatedAt: 10 });
  advance(1_000);
  assert.deepEqual(updates, [0, 1, 4, 6, 9, 10]);

  feed.snapshot({ ...arena, updatedAt: 11 });
  feed.snapshot({ ...arena, updatedAt: 12 });
  feed.snapshot({ ...arena, updatedAt: 13 });
  feed.onerror?.();
  advance(1_000);
  assert.deepEqual(updates.slice(-3), [10, 11, undefined]);
  feed.snapshot({ ...arena, updatedAt: 14 });
  feed.snapshot({ ...arena, updatedAt: 15 });
  feed.snapshot({ ...arena, updatedAt: 16 });
  stop();
  advance(1_000);
  assert.deepEqual(updates.slice(-2), [undefined, 14]);
});
