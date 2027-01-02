import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { getVisualScenario } from "../../dev/visual-scenarios";
import { appendLiveScore } from "../../services/live-score-timeline";
import { eventRoomStore } from "../../stores/event-room-store";
import { roomStore } from "../../stores/room-store";
import { settingsStore } from "../../stores/settings-store";
import { startOverlayPublisher } from "./overlay-publisher";
import type { OverlaySnapshot } from "./overlay-snapshot";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function mockPublisher(t: TestContext, scenario: "arena-lobby" | "arena-playing") {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: { crypto: globalThis.crypto }, configurable: true });
  const originalSettings = settingsStore.getState();
  const originalRoom = roomStore.getState();
  t.after(() => {
    roomStore.setState(originalRoom);
    settingsStore.setState(originalSettings);
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const { settings, room } = getVisualScenario(scenario)!;
  settingsStore.replaceAll({ ...settings, obsOverlayEnabled: true });
  const projections = t.mock.fn(() => room.snapshot.settings);
  const snapshot = { ...room.snapshot, get settings() { return projections(); } };
  roomStore.setState({ ...originalRoom, snapshot, connectionStatus: "CONNECTED" });
  const snapshots: OverlaySnapshot[] = [];
  mockIPC((command, args) => {
    if (command === "overlay_set_enabled") return { port: 18181, fallback: false, error: null };
    if (command === "overlay_update_snapshot") snapshots.push((args as { snapshot: OverlaySnapshot }).snapshot);
    return undefined;
  });

  const stop = startOverlayPublisher();
  assert.ok(stop);
  return { projections, stop, snapshots, originalRoom, room, settings };
}

test("skips projection and serialization for unrelated updates and clears a departed room", async t => {
  const originalStringify = JSON.stringify;
  const serialized: unknown[] = [];
  t.mock.method(JSON, "stringify", (value: unknown) => {
    if (typeof value === "object" && value !== null && "phase" in value && "players" in value) serialized.push(value);
    return originalStringify(value);
  });
  const { projections, stop, snapshots, originalRoom, settings } = mockPublisher(t, "arena-lobby");
  try {
    await flush();
    assert.deepEqual(snapshots.map(snapshot => snapshot.phase), ["LOBBY"]);
    const before = projections.mock.callCount();
    roomStore.setState(state => ({ ...state, connectionDetail: "irrelevant detail" }));
    eventRoomStore.setState(state => ({ ...state, errorMessage: "irrelevant event detail" }));
    settingsStore.replaceAll({ ...settings, obsOverlayEnabled: true, obsOverlayLayout: "board" });
    await flush();
    assert.equal(snapshots.length, 1);
    assert.equal(projections.mock.callCount(), before);
    assert.equal(serialized.length, 1);
    roomStore.setState(originalRoom);
    await flush();
    assert.deepEqual(snapshots.map(snapshot => [snapshot.phase, snapshot.active]), [["LOBBY", true], ["IDLE", false]]);
    assert.deepEqual(snapshots[1]?.players, []);
  } finally {
    stop();
  }
});

test("publishes leading and trailing live scores and immediately publishes chart changes and confirmations", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { stop, snapshots, room } = mockPublisher(t, "arena-playing");
  const current = room.snapshot.current_round!;
  const target = room.snapshot.players[2]!.player_id;
  const scores = () => snapshots.map(snapshot => snapshot.players.find(player => player.id === target)?.trackMetricValue);
  const advance = async (ms: number) => {
    now += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  function live(score: number) {
    roomStore.setState(state => ({
      ...state,
      liveScoreTimelines: new Map(state.liveScoreTimelines).set(target, appendLiveScore(state.liveScoreTimelines.get(target),
        { elapsed_ms: score, ex_score: score, bp: 0 }, now)),
    }));
  }

  try {
    await flush();
    assert.deepEqual(scores(), [null]);
    live(100);
    await flush();
    assert.deepEqual(scores(), [null, 100]);
    await advance(100);
    live(150);
    await advance(100);
    live(200);
    await advance(99);
    assert.deepEqual(scores(), [null, 100]);
    await advance(1);
    assert.deepEqual(scores(), [null, 100, 200]);

    live(250);
    const next = { ...room.snapshot, frozen_rounds: room.snapshot.frozen_rounds.map(track =>
      track.round_index === current.round_index ? { ...track, display: { ...track.display, title: "別の曲" } } : track) };
    roomStore.setState(state => ({ ...state, snapshot: next }));
    await flush();
    assert.equal(snapshots.at(-1)?.track?.title, "別の曲");
    assert.equal(scores().at(-1), 250);
    live(300);
    await flush();
    live(350);
    roomStore.setState(state => ({ ...state, snapshot: { ...next, current_round: { ...current, confirmed: [
      ...current.confirmed, {
        player_id: target, metric_value: 360, status: "PLAYED", reason: null, submitted_by: "SELF",
        submitted_at: new Date(0).toISOString(), source_meta: null,
      },
    ] } } }));
    await flush();
    assert.equal(scores().at(-1), 360);
    assert.equal(snapshots.at(-1)?.phase, "PLAYING");
    roomStore.setState(state => ({ ...state, endedRoundIndices: [current.round_index] }));
    await flush();
    assert.equal(snapshots.at(-1)?.phase, "RESULT");
    const count = snapshots.length;
    await advance(1_000);
    assert.equal(snapshots.length, count);
  } finally {
    stop();
  }
});

test("publishes expiry without a store change and clears pending live updates on stop", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { stop, snapshots, room } = mockPublisher(t, "arena-playing");
  const target = room.snapshot.players[2]!.player_id;
  const score = () => snapshots.at(-1)?.players.find(player => player.id === target)?.trackMetricValue;
  function live(value: number) {
    roomStore.setState(state => ({
      ...state,
      liveScoreTimelines: new Map([[target, appendLiveScore(undefined, { elapsed_ms: value, ex_score: value, bp: 0 }, now)]]),
    }));
  }
  try {
    await flush();
    live(50);
    await flush();
    assert.equal(score(), 50);
    now = 5_000;
    t.mock.timers.tick(5_000);
    await flush();
    assert.equal(score(), null);
    live(75);
    await flush();
    assert.equal(score(), 75);
    live(100);
  } finally {
    stop();
  }
  now += 10_000;
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(score(), 75);
});
