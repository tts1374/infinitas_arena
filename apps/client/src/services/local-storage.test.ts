import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { getVisualScenario } from "../dev/visual-scenarios";
import { createEmptyStatsArchive, STATS_STORAGE_KEY } from "../features/stats/models";
import { runtimeConfig } from "../runtime/runtime-config";
import type { MockRoomStoreState } from "../stores/room-store";
import { readJsonResult, writeJson } from "./local-storage";
import type { LocalResultArchive } from "./result-archive";

const SETTINGS_KEY = "infinitas.client.settings.v1";
const HISTORY_KEY = "infinitas.client.match-history.overlay.v1";
const MALFORMED = '{"private-value":';
const scenario = getVisualScenario("bpl-final");
assert.ok(scenario);

function statsRoom(roomId: string): MockRoomStoreState {
  assert.ok(scenario);
  const round = scenario.room.snapshot.frozen_rounds[0];
  assert.ok(round?.started_at);
  return {
    scenarioId: scenario.id,
    ...scenario.room,
    resultReady: null,
    snapshot: {
      ...scenario.room.snapshot,
      room_id: roomId,
      room_state: "PLAYING",
      current_round: {
        round_index: round.round_index,
        expected_key: round.expected_key,
        round_started_at: round.started_at,
        soft_ttl_seconds: round.soft_ttl_seconds,
        confirmed: [{
          player_id: scenario.settings.playerId,
          status: "PLAYED",
          metric_value: 1234,
          reason: null,
          submitted_at: round.started_at,
          submitted_by: "SELF",
          source_meta: null,
        }],
      },
    },
  };
}

function mockStorage(t: TestContext) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const browser = { location: { search: "" }, get localStorage() { return storage; } };
  const warn = t.mock.method(console, "warn", () => {});
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  t.after(() => {
    if (previousWindow === undefined) {
      Reflect.deleteProperty(globalThis, "window");
    } else {
      Object.defineProperty(globalThis, "window", previousWindow);
    }
  });
  return { browser, storage, values, warn };
}

test("JSON storage keeps scoped keys and plain JSON compatible", (t) => {
  const { values } = mockStorage(t);
  t.mock.property(runtimeConfig, "instanceId", "fixture");
  const key = `${SETTINGS_KEY}:instance:fixture`;
  const original = { displayName: "旧設定" };
  values.set(key, JSON.stringify(original));
  assert.deepEqual(readJsonResult(SETTINGS_KEY), { status: "value", value: original });
  assert.deepEqual(readJsonResult(STATS_STORAGE_KEY), { status: "missing" });
  assert.deepEqual(writeJson(SETTINGS_KEY, { ...original, voiceVolume: 35 }), { status: "saved" });
  assert.deepEqual([...values], [[key, '{"displayName":"旧設定","voiceVolume":35}']]);
});

test("JSON storage reports quota, general, and security exceptions without exposing stored content", (t) => {
  const { browser, storage, values, warn } = mockStorage(t);
  values.set(SETTINGS_KEY, '{"displayName":"保存済"}');
  const setItem = t.mock.method(storage, "setItem", () => { throw new DOMException("private-value", "QuotaExceededError"); });
  assert.deepEqual(writeJson(SETTINGS_KEY, {}), { status: "error", reason: "QuotaExceededError" });
  setItem.mock.mockImplementation(() => { throw new Error("private-value"); });
  assert.deepEqual(writeJson(SETTINGS_KEY, {}), { status: "error", reason: "Error" });
  t.mock.method(storage, "getItem", () => { throw new DOMException("private-value", "SecurityError"); });
  assert.deepEqual(readJsonResult(SETTINGS_KEY), { status: "error", reason: "SecurityError" });
  assert.deepEqual(writeJson(SETTINGS_KEY, {}), { status: "error", reason: "SecurityError" });
  Object.defineProperty(browser, "localStorage", { get: () => { throw new DOMException("private-value", "SecurityError"); } });
  assert.deepEqual(readJsonResult(SETTINGS_KEY), { status: "error", reason: "SecurityError" });
  assert.deepEqual(writeJson(SETTINGS_KEY, {}), { status: "error", reason: "SecurityError" });
  assert.equal(setItem.mock.callCount(), 2);
  assert.equal(values.get(SETTINGS_KEY), '{"displayName":"保存済"}');
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
    ["[local-storage] write failed (QuotaExceededError)", SETTINGS_KEY],
    ["[local-storage] write failed (Error)", SETTINGS_KEY],
    ["[local-storage] read failed (SecurityError)", SETTINGS_KEY],
    ["[local-storage] write failed (SecurityError)", SETTINGS_KEY],
    ["[local-storage] read failed (SecurityError)", SETTINGS_KEY],
    ["[local-storage] write failed (SecurityError)", SETTINGS_KEY],
  ]);
});

test("JSON storage keeps malformed data in place, including data corrupted after reading", (t) => {
  const { storage, values, warn } = mockStorage(t);
  const setItem = t.mock.method(storage, "setItem");
  values.set(SETTINGS_KEY, "{}");
  assert.equal(readJsonResult(SETTINGS_KEY).status, "value");
  values.set(SETTINGS_KEY, MALFORMED);
  assert.deepEqual(readJsonResult(SETTINGS_KEY), { status: "malformed" });
  assert.deepEqual(writeJson(SETTINGS_KEY, {}), { status: "malformed" });
  assert.equal(setItem.mock.callCount(), 0);
  assert.deepEqual([...values], [[SETTINGS_KEY, MALFORMED]]);
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
    ["[local-storage] read failed (malformed)", SETTINGS_KEY],
    ["[local-storage] write failed (malformed)", SETTINGS_KEY],
  ]);
});

test("settings keep the saved value and draft on failed autosave and replacement", async (t) => {
  const { storage, values, warn } = mockStorage(t);
  const original = JSON.stringify({ ...scenario.settings, dakenCounterV3Port: 9901 });
  values.set(SETTINGS_KEY, original);
  const { settingsStore } = await import("../stores/settings-store");
  const saved = settingsStore.getState().saved;
  assert.equal(saved.playerId, scenario.settings.playerId);
  settingsStore.update("displayName", "変更後");
  const draft = settingsStore.getState().draft;
  const setItem = t.mock.method(storage, "setItem", () => { throw new DOMException("full", "QuotaExceededError"); });
  assert.deepEqual(settingsStore.save(), { status: "error", reason: "QuotaExceededError" });
  assert.deepEqual(settingsStore.replaceAll(draft, { persist: true }), { status: "error", reason: "QuotaExceededError" });
  assert.equal(settingsStore.getState().saved, saved);
  assert.equal(settingsStore.getState().draft, draft);
  assert.equal(settingsStore.getState().lastSavedAt, null);
  assert.equal(values.get(SETTINGS_KEY), original);
  assert.deepEqual(warn.mock.calls[0]?.arguments, ["[local-storage] write failed (QuotaExceededError)", SETTINGS_KEY]);

  setItem.mock.restore();
  assert.deepEqual(settingsStore.save(), { status: "saved" });
  assert.equal(settingsStore.getState().saved.displayName, "変更後");
  assert.deepEqual(JSON.parse(values.get(SETTINGS_KEY)!), {
    ...settingsStore.getState().saved, dakenCounterV3ApiPortMigrated: true,
  });

  values.set(SETTINGS_KEY, MALFORMED);
  assert.deepEqual(settingsStore.save(), { status: "malformed" });
  assert.equal(values.get(SETTINGS_KEY), MALFORMED);
});

test("settings migrate the old default port once and normalize legacy tool settings", async (t) => {
  const { values } = mockStorage(t);
  const original = {
    ...scenario.settings, source: "reflux", dakenCounterV3Port: 8767,
    sourceDirectories: { dakenDirectory: "", notebookDirectory: "C:/notebook", refluxDirectory: "D:/reflux" },
    sourcePaths: { refluxLatestJson: "D:/reflux/latest.json" },
  };
  values.set(SETTINGS_KEY, JSON.stringify(original));
  const load = async (tag: string) => {
    const modulePath = `../stores/settings-store.ts?migration-test=${tag}`;
    return (await import(modulePath) as typeof import("../stores/settings-store")).settingsStore;
  };

  const migrated = await load("legacy");
  assert.equal(migrated.getState().saved.dakenCounterV3Port, 8769);
  assert.equal(migrated.getState().saved.source, "daken_counter_v3");
  assert.deepEqual(JSON.parse(values.get(SETTINGS_KEY)!), {
    ...original, dakenCounterV3Port: 8769, dakenCounterV3ApiPortMigrated: true,
  });

  migrated.update("dakenCounterV3Port", 8767);
  assert.equal(migrated.save().status, "saved");
  const reloaded = await load("reset");
  assert.equal(reloaded.getState().saved.dakenCounterV3Port, 8767);
  assert.equal(reloaded.getState().saved.source, "daken_counter_v3");
  const stored = JSON.parse(values.get(SETTINGS_KEY)!);
  assert.equal(stored.playerId, original.playerId);
  assert.equal(stored.displayName, original.displayName);
  assert.equal(stored.sourcePaths, undefined);
  assert.equal(stored.sourceDirectories, undefined);

  const notebook = { ...original, source: "inf-notebook", dakenCounterV3Port: 9001 };
  values.set(SETTINGS_KEY, JSON.stringify(notebook));
  const migratedNotebook = (await load("notebook")).getState().saved;
  assert.equal(migratedNotebook.source, "daken_counter_v3");
  assert.equal(migratedNotebook.dakenCounterV3Port, 9001);
  assert.deepEqual(JSON.parse(values.get(SETTINGS_KEY)!), notebook);

  values.delete(SETTINGS_KEY);
  const fresh = (await load("empty")).getState().saved;
  assert.equal(fresh.source, "daken_counter_v3");
  assert.equal(fresh.dakenCounterV3Port, 8769);
});

for (const failure of ["malformed", "SecurityError"] as const) {
  test(`settings startup with ${failure} keeps the original until reload`, async (t) => {
    const { storage, values, warn } = mockStorage(t);
    const original = failure === "malformed" ? MALFORMED : JSON.stringify(scenario.settings);
    values.set(SETTINGS_KEY, original);
    const getItem = failure === "SecurityError"
      ? t.mock.method(storage, "getItem", () => { throw new DOMException("blocked", "SecurityError"); })
      : null;
    const modulePath = `../stores/settings-store.ts?storage-test=${failure}`;
    const { settingsStore } = await import(modulePath) as typeof import("../stores/settings-store");
    getItem?.mock.restore();
    settingsStore.update("displayName", "初期値から更新");
    assert.notEqual(settingsStore.save().status, "saved");
    assert.equal(values.get(SETTINGS_KEY), original);
    assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
      [`[local-storage] read failed (${failure})`, SETTINGS_KEY],
      [`[local-storage] write failed (${failure})`, SETTINGS_KEY],
    ]);
  });
}

test("stats keep collecting on quota failure and write the same schema on a later update", async (t) => {
  const { storage, values, warn } = mockStorage(t);
  const original = { ...createEmptyStatsArchive(), updated_at: "2026-01-01T00:00:00.000Z" };
  values.set(STATS_STORAGE_KEY, JSON.stringify(original));
  const { roomStore } = await import("../stores/room-store");
  const { statsArchiveService } = await import("./stats-archive");
  assert.deepEqual(statsArchiveService.getState().archive, original);
  const setItem = t.mock.method(storage, "setItem", () => { throw new DOMException("full", "QuotaExceededError"); });
  statsArchiveService.start();
  t.after(() => statsArchiveService.stop());
  roomStore.hydrateMockScenario(statsRoom("first-stats-room"));
  assert.equal(statsArchiveService.getState().status, "ERROR");
  assert.ok(statsArchiveService.getState().archive.play_results.length > 0);
  assert.equal(values.get(STATS_STORAGE_KEY), JSON.stringify(original));
  assert.deepEqual(warn.mock.calls[0]?.arguments, ["[local-storage] write failed (QuotaExceededError)", STATS_STORAGE_KEY]);

  setItem.mock.restore();
  roomStore.hydrateMockScenario(statsRoom("next-stats-room"));
  assert.equal(statsArchiveService.getState().status, "READY");
  assert.equal(values.get(STATS_STORAGE_KEY), JSON.stringify(statsArchiveService.getState().archive));
  assert.equal(statsArchiveService.getState().archive.schema_version, original.schema_version);
});

test("stats startup warns and keeps malformed originals despite in-memory updates", async (t) => {
  const { values, warn } = mockStorage(t);
  const { roomStore } = await import("../stores/room-store");
  values.set(STATS_STORAGE_KEY, MALFORMED);
  const modulePath = "./stats-archive.ts?storage-test=malformed";
  const { statsArchiveService } = await import(modulePath) as typeof import("./stats-archive");
  assert.equal(statsArchiveService.getState().status, "ERROR");
  assert.deepEqual(statsArchiveService.getState().archive, createEmptyStatsArchive());
  statsArchiveService.start();
  t.after(() => statsArchiveService.stop());
  roomStore.hydrateMockScenario(statsRoom("corrupted-stats-room"));
  assert.ok(statsArchiveService.getState().archive.play_results.length > 0);
  assert.equal(values.get(STATS_STORAGE_KEY), MALFORMED);
  assert.deepEqual(warn.mock.calls[0]?.arguments, ["[local-storage] read failed (malformed)", STATS_STORAGE_KEY]);
  assert.deepEqual(warn.mock.calls[1]?.arguments, ["[local-storage] write failed (malformed)", STATS_STORAGE_KEY]);
});

test("history keeps prior data on startup and reset failures, and writes a readable v1 document", async (t) => {
  const { storage, values, warn } = mockStorage(t);
  const { matchHistoryOverlayService, readMatchHistory } = await import("./match-history-overlay");
  const legacy = { session_started_at: "2026-01-01T00:00:00.000Z", matches: [] };
  values.set(HISTORY_KEY, JSON.stringify(legacy));
  assert.deepEqual(readMatchHistory(), { ...legacy, schema_version: 1, active_mode: null });
  const setItem = t.mock.method(storage, "setItem", () => { throw new DOMException("full", "QuotaExceededError"); });
  matchHistoryOverlayService.start();
  t.after(() => matchHistoryOverlayService.stop());
  assert.deepEqual(await matchHistoryOverlayService.resetHistory(), { status: "error", reason: "QuotaExceededError" });
  assert.equal(values.get(HISTORY_KEY), JSON.stringify(legacy));
  assert.deepEqual(warn.mock.calls[0]?.arguments, ["[local-storage] write failed (QuotaExceededError)", HISTORY_KEY]);

  setItem.mock.restore();
  assert.deepEqual(await matchHistoryOverlayService.resetHistory(), { status: "saved" });
  assert.equal(values.get(HISTORY_KEY), JSON.stringify(readMatchHistory()));
  assert.equal(readMatchHistory().schema_version, 1);

  matchHistoryOverlayService.stop();
  values.set(HISTORY_KEY, MALFORMED);
  matchHistoryOverlayService.start();
  assert.deepEqual(readMatchHistory().matches, []);
  assert.deepEqual(await matchHistoryOverlayService.resetHistory(), { status: "malformed" });
  assert.equal(values.get(HISTORY_KEY), MALFORMED);
  assert.deepEqual(warn.mock.calls.slice(-3).map((call) => call.arguments), [
    ["[local-storage] write failed (malformed)", HISTORY_KEY],
    ["[local-storage] read failed (malformed)", HISTORY_KEY],
    ["[local-storage] write failed (malformed)", HISTORY_KEY],
  ]);
});

test("local results append to an existing archive and report quota and corruption without a false save", async (t) => {
  const { storage, values, warn } = mockStorage(t);
  const { roomStore } = await import("../stores/room-store");
  const { localResultArchiveService } = await import("./result-archive");
  const timestamp = "2026-01-01T00:00:00.000Z";
  const { snapshot: currentSnapshot, resultReady } = scenario.room;
  const legacySources = ["inf-notebook", "reflux"] as const;
  const snapshot = {
    ...currentSnapshot,
    players: currentSnapshot.players.map((player, index) => ({
      ...player, source: legacySources[index % legacySources.length]!,
    })),
  } satisfies typeof currentSnapshot;
  assert.deepEqual([...new Set(snapshot.players.map((player) => player.source))], legacySources);
  const key = `infinitas.client.room-results.v1:${snapshot.room_id}`;
  const original = {
    schema_version: 1,
    room_id: snapshot.room_id,
    created_at: snapshot.created_at ?? null,
    updated_at: timestamp,
    latest_snapshot: snapshot,
    result_ready: resultReady,
    entries: [{ saved_at: timestamp, room_state_snapshot: snapshot, result_ready: resultReady }],
  } satisfies LocalResultArchive;
  values.set(key, JSON.stringify(original));
  const setItem = t.mock.method(storage, "setItem", () => { throw new DOMException("full", "QuotaExceededError"); });
  roomStore.hydrateMockScenario({ scenarioId: scenario.id, ...scenario.room });
  localResultArchiveService.start();
  t.after(() => localResultArchiveService.stop());
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(localResultArchiveService.getState().status, "ERROR");
  assert.equal(localResultArchiveService.getState().lastSavedAt, null);
  assert.equal(localResultArchiveService.getState().saveCount, 0);
  assert.equal(values.get(key), JSON.stringify(original));
  assert.match(roomStore.getState().eventLog[0] ?? "", /Local result save failed/);
  assert.deepEqual(warn.mock.calls[0]?.arguments, ["[local-storage] write failed (QuotaExceededError)", key]);

  setItem.mock.restore();
  roomStore.hydrateMockScenario({ scenarioId: scenario.id, ...scenario.room, resultReady: null });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const saved = localResultArchiveService.getState();
  assert.equal(saved.status, "READY");
  assert.equal(saved.saveCount, 3);
  assert.equal(saved.latestArchive?.schema_version, 1);
  assert.deepEqual(saved.latestArchive?.entries[0], original.entries[0]);
  assert.equal(values.get(key), JSON.stringify(saved.latestArchive));

  const corruptedRoomId = "corrupted-room";
  const corruptedKey = `infinitas.client.room-results.v1:${corruptedRoomId}`;
  values.set(corruptedKey, MALFORMED);
  roomStore.hydrateMockScenario({
    scenarioId: scenario.id,
    ...scenario.room,
    snapshot: { ...snapshot, room_id: corruptedRoomId },
    resultReady: null,
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const failed = localResultArchiveService.getState();
  assert.equal(failed.status, "ERROR");
  assert.equal(failed.roomId, corruptedRoomId);
  assert.equal(failed.lastSavedAt, null);
  assert.equal(failed.storageKey, null);
  assert.match(failed.lastError ?? "", /元のデータを保持/);
  assert.equal(values.get(corruptedKey), MALFORMED);
  assert.deepEqual(warn.mock.calls.slice(-2).map((call) => call.arguments), [
    ["[local-storage] read failed (malformed)", corruptedKey],
    ["[local-storage] write failed (malformed)", corruptedKey],
  ]);
});
