import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayView } from "./overlay-panel";
import type { OverlayPlayer, OverlaySnapshot } from "./overlay-snapshot";

const noLive = { enabled: false, spoilerProtected: false, shutterHeld: false };
const eventPlayers = Array.from({ length: 20 }, (_, index): OverlayPlayer => ({
  id: `internal-id-${index}`,
  name: `DJ ${String(index + 1).padStart(2, "0")}`,
  isSelf: false,
  totalRank: 20 - index,
  totalPoints: index + 1,
  trackRank: index + 1,
  trackMetricValue: 3000 - index * 100,
  trackMetricDiff: -index * 100,
  trackProgressRatio: (3000 - index * 100) / 4000,
}));
const event = {
  version: 1, active: true, updatedAt: 1, roomMode: "HOST_EVENT", rule: "EX_SCORE", phase: "PLAYING",
  round: { current: 2, total: null },
  track: { title: "選曲", difficulty: "SPA", level: 12 },
  live: { ...noLive, enabled: true },
  players: eventPlayers,
} satisfies OverlaySnapshot;

const arena = {
  ...event, roomMode: "ARENA",
  round: { current: 1, total: 4 },
  track: { ...event.track, pickedByName: "DJ 01", pickedByPlayerId: "internal-picker" },
  players: eventPlayers.slice(0, 4).map(player => ({ ...player, totalRank: 1, totalPoints: 0 })),
} satisfies OverlaySnapshot;

function render(snapshot: OverlaySnapshot | null, layout = "board", debug = false) {
  return renderToStaticMarkup(<OverlayView snapshot={snapshot} options={new URLSearchParams({
    layout, ...(debug ? { debug: "1" } : {}),
  })} />);
}

function count(markup: string, className: string) {
  return markup.split(`class="${className}"`).length - 1;
}

test("HOST EVENT shows ten score cards per column without headings or row status", () => {
  const markup = render(event);
  const [, left, right] = markup.split('class="board-event-column"');
  assert.ok(left && right);
  assert.equal(count(left, "board-event-card"), 10);
  assert.equal(count(right, "board-event-card"), 10);
  assert.match(left, /DJ 01.*DJ 10/);
  assert.match(right, /DJ 11.*DJ 20/);
  assert.equal(count(markup, "board-wide-bar-fill"), 20);
  assert.match(left, /3,000.*1ST.*TOT 1pt.*transform:scaleX\(0\.75\)/);
  assert.match(left, /data-tone="behind">-100/);
  assert.doesNotMatch(left + right, /READY|PLAYING|FINISHED|<th[ >]|class="badge|>RANK<|>PLAYER</);
  assert.doesNotMatch(markup, /event-board-status|event-board-kick|event-board-time|event-board-column-heading/);
  assert.match(markup, /HOST EVENT.*TRACK 2.*SPA Lv.12.*EX SCORE.*LIVE.*2秒更新/);

  const confirmed = event.players.map(player => ({ ...player, totalPoints: 21, totalRank: 1 }));
  const result = render({ ...event, phase: "RESULT", live: noLive, players: confirmed });
  assert.equal(count(result, "board-wide-bar-fill"), 20);
  assert.match(result, /phase-badge">RESULT/);
});

test("HOST EVENT lobby, selection and final use only overall ranks and points", () => {
  const cases = [
    { phase: "LOBBY", round: { current: 0, total: null }, players: eventPlayers.map(player => ({ ...player, totalPoints: 0, totalRank: 1 })) },
    { phase: "SELECTING", round: { current: 2, total: null }, players: eventPlayers },
    { phase: "FINAL", round: { current: 2, total: 2 }, players: eventPlayers.map(player => ({ ...player, totalPoints: 21, totalRank: 1 })) },
  ] satisfies Pick<OverlaySnapshot, "phase" | "round" | "players">[];
  for (const scenario of cases) {
    const markup = render({
      ...event, ...scenario, track: null, live: noLive,
      players: scenario.players.map(player => ({
        ...player, trackRank: null, trackMetricValue: null, trackMetricDiff: null, trackProgressRatio: 0,
      })),
    });
    assert.equal(count(markup, "board-event-pt-row"), 20);
    assert.match(markup, /OVERALL STANDINGS — TOTAL POINTS.*TOTAL PT/);
    assert.doesNotMatch(markup, /board-wide-bar|track-score|TOT \d|THIS TRACK/);
    if (scenario.phase === "SELECTING") assert.match(markup, /DJ 20.*20 pt.*DJ 01.*1 pt/);
  }
});

test("stage boards preserve an empty center and keep track meters out of the points boxes", () => {
  const markup = render(arena);
  assert.match(markup, /ROUND 1 \/ 4.*PICK: DJ 01/);
  assert.match(markup, /class="board-stage-middle" aria-hidden="true"><\/div>/);
  assert.match(markup, /data-columns="4"/);
  assert.equal(count(markup, "board-stage-card"), 4);
  assert.match(markup, /transform:scaleY\(0\.75\)/);
  for (const box of markup.split('class="board-stage-total"').slice(1)) {
    assert.match(box, /^><div class="board-stage-label">TOTAL PT<\/div><div class="board-stage-points mono">0 pt<\/div>/);
    assert.doesNotMatch(box.slice(0, box.indexOf("</div></div>")), /meter|track-score/);
  }

  const [first, second] = arena.players;
  assert.ok(first && second);
  for (const [roomMode, roundTotal] of [["BPL", 3], ["BPL4", 4]] as const) {
    const bp = render({
      ...arena, roomMode, rule: "MISS_COUNT", round: { current: 1, total: roundTotal },
      players: [
        { ...first, isSelf: true, trackRank: 2, trackMetricValue: 21, trackMetricDiff: 0, trackProgressRatio: 1 - 21 / 33 },
        { ...second, trackRank: 1, trackMetricValue: 3, trackMetricDiff: -18, trackProgressRatio: 1 - 3 / 33 },
      ],
    });
    assert.match(bp, new RegExp(`STAGE 1 / ${roundTotal}.*MISS COUNT.*data-columns="2"`));
    assert.equal(count(bp, "board-stage-card"), 2);
    assert.match(bp, /transform:scaleY\(0\.9090909090909\d*\).*>3<.*>1ST</);
    assert.match(bp, /transform:scaleY\(0\.3636363636363\d*\).*>21</);
    assert.match(bp, /DJ 02.*DJ 01/);
  }
});

test("final stage keeps scores and ranks blank even if the last track values are present", () => {
  const markup = render({
    ...arena, phase: "FINAL", round: { current: 4, total: 4 }, track: null, live: noLive,
    players: arena.players.map((player, index) => ({ ...player, totalPoints: 8 - index * 2, totalRank: index + 1 })),
  });
  assert.match(markup, /ROUND 4 \/ 4.*OVERALL STANDINGS.*8 pt.*OVERALL #1/);
  assert.equal(count(markup, "board-meter-fill"), 4);
  assert.equal(markup.split('style="transform:scaleY(0)"').length - 1, 4);
  assert.equal(markup.split('data-inactive="true"').length - 1, 4);
  assert.doesNotMatch(markup, /3,000|1ST|THIS TRACK #/);
});

test("pre-start does not disclose track values or order, and shutter keeps the score", () => {
  const blocked = render({ ...event, live: { ...event.live, spoilerProtected: true } });
  assert.match(blocked, /プレー開始待ち.*DJ 20.*DJ 01/);
  assert.doesNotMatch(blocked, /board-wide-bar|3,000|1ST/);

  const held = render({ ...event, live: { ...event.live, shutterHeld: true } });
  assert.match(held, /LIVE.*終了スコア保持.*3,000.*transform:scaleX\(0\.75\)/);
  assert.equal(count(held, "board-wide-bar-fill"), 20);
});

test("HOST EVENT MISS COUNT uses the published inverse ratios and rule-specific difference tones", () => {
  const visibleScores = [3, 6, 9, 12, 15];
  const players = visibleScores.map((score, index): OverlayPlayer => ({
    ...eventPlayers[index]!, totalRank: 1, totalPoints: 0, isSelf: index === 2,
    trackMetricValue: score, trackMetricDiff: score - 9, trackProgressRatio: (30 - score) / 30,
  }));
  const markup = render({ ...event, rule: "MISS_COUNT", round: { current: 1, total: null }, players });
  assert.match(markup, /MISS COUNT.*DJ 01.*transform:scaleX\(0\.9\)/);
  assert.match(markup, /DJ 02.*data-tone="ahead">-3.*transform:scaleX\(0\.8\)/);
  assert.match(markup, /data-self="true".*DJ 03.*transform:scaleX\(0\.7\)/);
  assert.match(markup, /DJ 04.*data-tone="behind">\+3.*transform:scaleX\(0\.6\)/);
});

test("null rounds and unavailable scores do not introduce false values", () => {
  const player = eventPlayers[0]!;
  const markup = render({
    ...event, round: { current: null, total: null, label: "TRACK 99" },
    players: [{ ...player, trackRank: null, trackMetricValue: null, trackMetricDiff: null, trackProgressRatio: 0 }, ...eventPlayers.slice(1)],
  });
  assert.doesNotMatch(markup, /board-round|null|TRACK 99/);
  assert.equal(count(markup, "board-wide-bar-fill"), 19);
  assert.match(markup, /rank-badge mono">—<.*DJ 01.*track-score mono">—/);
});

test("board renders only display fields, stays transparent when inactive, and leaves panel available", () => {
  const snapshot = {
    ...arena, joinCode: "secret-code", inviteUrl: "https://example.invalid/invite", passcode: "secret-pass",
    error: "raw-internal-error", track: { ...arena.track, title: "<script>楽曲</script>" },
  };
  const markup = render(snapshot);
  assert.match(markup, /&lt;script&gt;楽曲&lt;\/script&gt;/);
  assert.doesNotMatch(markup, /<script|<button|<input|secret-|example\.invalid|raw-internal-error|internal-id|internal-picker/);
  assert.equal(render(null), "");
  assert.equal(render({ ...arena, active: false }), "");
  assert.equal(render({ ...arena, phase: "IDLE" }), "");
  assert.match(render(null, "board", true), /対戦の開始を待っています/);
  assert.match(render(arena, "panel"), /panel-shell.*score-bar-fill/);
  assert.match(render(event, "panel"), /panel-shell.*rank-badge mono.*pt-chip/);
  assert.doesNotMatch(render(event, "panel"), /board-event-column|board-wide-bar/);
  assert.doesNotMatch(render(arena, "panel"), /board-shell/);
});
