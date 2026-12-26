import assert from "node:assert/strict";
import test from "node:test";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { DakenApiResultUpdate } from "../services/daken-api";
import type { SourceWatcherEventPayload } from "../services/tauri-bridge";
import type { ChartSearchEntry, EventRoomSnapshot, RoomStateSnapshot } from "@infinitas/shared";
import { sourceStore } from "./source-store";
import { roomStore } from "./room-store";
import { eventRoomStore } from "./event-room-store";
import { settingsStore } from "./settings-store";
import { getVisualScenario } from "../dev/visual-scenarios";
import { getEventVisualScenario } from "../dev/event-visual-scenarios";

test("リザルト手帳の未解決イベントからリザルト表示用の指標名を生成する", async (t) => {
  t.mock.method(console, "info", () => undefined);
  const previousRoom = roomStore.getState();
  const previousSource = sourceStore.getState();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: { crypto: globalThis.crypto }, configurable: true });
  const state = {
    status: "RUNNING", source: "inf-notebook", watchedPaths: [], detail: "", lastEventAtMs: null,
  } satisfies SourceWatcherEventPayload["state"];
  mockIPC(() => state, { shouldMockEvents: true });
  try {
    const scenario = getVisualScenario("arena-playing");
    const currentRound = scenario?.room.snapshot.current_round;
    assert.ok(scenario && currentRound);
    await sourceStore.attach();
    const event = {
      kind: "FILE_CHANGED", state, filePath: null, detail: "", occurredAtMs: Date.now(),
      parserOutput: {
        source: "inf-notebook", filePath: "", fileSizeBytes: 0, observations: [],
        unresolvedCases: [{
          kind: "ambiguous_recent", timestamp: "20261224-120000", playStyle: "SP", difficulty: "ANOTHER",
          title: "Fixture", titleSearchKey: "Fixture", score: 1900, misscount: 12, recentCandidateCount: 2,
        }],
      },
    } satisfies SourceWatcherEventPayload;
    for (const [win_metric, label, value, parserLabel] of [
      ["SCORE", "EX SCORE", 1900, "EXSCORE"], ["MISSCOUNT", "BP", 12, "MISSCOUNT"],
    ] as const) {
      const snapshot = {
        ...scenario.room.snapshot,
        current_round: { ...currentRound, confirmed: [] },
        settings: { ...scenario.room.snapshot.settings, win_metric },
      } satisfies RoomStateSnapshot;
      roomStore.setState({ ...previousRoom, ...scenario.room, snapshot });
      await emit("source-watcher://event", event);
      const dialog = sourceStore.getState().activeUnresolvedDialog;
      assert.equal(dialog?.kind, "ambiguous_recent");
      assert.equal(dialog.originLabel, "リザルト手帳");
      assert.equal(dialog.chart.metricLabel, label);
      assert.equal(dialog.chart.metricValue, value);
      sourceStore.resolveActiveUnresolvedDialog("close");

      await emit<SourceWatcherEventPayload>("source-watcher://event", {
        ...event,
        parserOutput: {
          ...event.parserOutput,
          unresolvedCases: [],
          observations: [{
            timestamp: "20261224-120000", playStyle: "SP", difficulty: "HYPER",
            title: "Different chart", titleSearchKey: "Different chart", score: 1900, misscount: 12,
          }],
        },
      });
      const mismatch = sourceStore.getState().activeUnresolvedDialog;
      assert.equal(mismatch?.kind, "unresolved_alias");
      assert.equal(mismatch.expectedTarget.metricLabel, label);
      assert.equal(mismatch.parsedResult.metricLabel, label);
      assert.equal(mismatch.forcePayload.parsedResult.metricLabel, parserLabel);
      sourceStore.resolveActiveUnresolvedDialog("skip");
    }
  } finally {
    sourceStore.detach();
    sourceStore.setState(previousSource);
    roomStore.setState(previousRoom);
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

for (const mode of ["NORMAL", "CASUAL", "TOURNAMENT"] as const) {
  test(`v3 ${mode}: submits only new confirmations with matching play, round and catalog evidence`, async (t) => {
    t.mock.method(console, "warn", () => {});
    const oldNormal = roomStore.getState();
    const oldEvent = eventRoomStore.getState();
    const oldSource = sourceStore.getState();
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { value: { crypto: globalThis.crypto }, configurable: true });

    const submitted: { key: unknown; meta: unknown }[] = [];
    t.mock.method(roomStore, "submitResult", (input: Parameters<typeof roomStore.submitResult>[0]) => {
      submitted.push({ key: input.observed_key, meta: input.source_meta });
      return true;
    });
    t.mock.method(eventRoomStore, "submitResult", (...[key, _metric, meta]: Parameters<typeof eventRoomStore.submitResult>) => {
      submitted.push({ key, meta });
      return true;
    });
    const expected = { play_style: "SP", difficulty: "ANOTHER", title_search_key: "song", chart_id: 42 } as const;
    const chart = {
      chart_key: "song", ...expected, level: 12, notes: 2000, title: "Song",
      title_qualifier: "", artist: "", genre: "",
    } satisfies ChartSearchEntry;
    const normal = getVisualScenario("arena-playing")!.room.snapshot;
    assert.ok(normal.current_round);
    const normalRound = { ...normal, current_round: { ...normal.current_round, confirmed: [], expected_key: expected } };
    const eventBase = getEventVisualScenario("event-playing-host-casual")!.state;
    assert.ok(eventBase.snapshot);
    const event = {
      ...eventBase.snapshot,
      settings: { ...eventBase.snapshot.settings, event_type: mode === "TOURNAMENT" ? "TOURNAMENT" : "CASUAL" },
      phase: "PLAYING", round_phase: "ACTIVE", event_id: "event", current_round_id: "round-1",
      selected_chart: { chart_key: "song", expected_key: expected, display: { title: "Song", level: 12 } },
      current_playing_player_ids: ["player"],
      participants: [{ player_id: "player", display_name: "PLAYER", connection_state: "CONNECTED", pending_next: false, round_status: "PENDING" }],
    } satisfies EventRoomSnapshot;
    function setRound(index: number) {
      if (mode === "NORMAL") {
        eventRoomStore.setState({ ...oldEvent, snapshot: null });
        const snapshot = { ...normalRound, current_round: { ...normalRound.current_round, round_index: index } };
        roomStore.setState({ ...oldNormal, connectionStatus: "CONNECTED", snapshot });
        sourceStore.syncRoomSnapshot(snapshot);
      } else {
        roomStore.setState({ ...oldNormal, snapshot: null });
        const snapshot = { ...event, current_round_id: `round-${index}` };
        eventRoomStore.setState({ ...eventBase, connectionStatus: "CONNECTED", playerId: "player", snapshot });
        sourceStore.syncEventRoomSnapshot(snapshot);
      }
    }

    let revision = "";
    let connection = 1;
    mockIPC((command, args) => {
      if (command === "configure_daken_api") {
        revision = (args as { revision: string }).revision;
      }
      return { status: "IDLE", source: null, watchedPaths: [], detail: "", lastEventAtMs: null };
    }, { shouldMockEvents: true });
    const reportConnection = (connected: boolean) => emit("daken-api-status", { revision, connection, connected });
    let session = "session-1";
    let counter = 0;
    let currentPlay = "";
    async function play(snapshot = false) {
      currentPlay = `play-${++counter}`;
      await emit("daken-api-screen", {
        revision, connection, snapshot,
        envelope: { session_id: session, play_id: currentPlay, data: { mode: "play", capture_ready: true } },
      });
    }
    let sequence = 0;
    function result(options: {
      confirmation?: number; snapshot?: boolean; music?: { title?: string; level?: number; notes?: number };
      exScore?: number | null; bp?: number | null; battle?: boolean; dead?: boolean; play?: string | null;
    } = {}) {
      const seq = ++sequence;
      return emit<DakenApiResultUpdate>("daken-api-result", {
        revision, connection, snapshot: options.snapshot ?? false,
        envelope: {
          version: 1, type: "result", sequence: seq, session_id: session,
          play_id: options.play === undefined ? currentPlay : options.play, timestamp_ms: Date.now(),
          data: {
            status: "confirmed", confirmation_sequence: options.confirmation ?? seq,
            music: { title: "Song", style: "SP", difficulty: "ANOTHER", level: 12, notes: 2000, ...options.music },
            ex_score: options.exScore === undefined ? 2000 : options.exScore,
            bp: options.bp === undefined ? 10 : options.bp, lamp: "clear",
            option: { battle: options.battle ?? false }, dead: options.dead ?? false,
          },
        },
      });
    }
    function charts(entries: ChartSearchEntry[], next_cursor: string | null = null) {
      return Response.json({ charts: entries, next_cursor });
    }
    let search: (url: URL) => Response | Promise<Response> = () => charts([chart]);
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      return url.pathname === "/api/charts" ? search(url) : Response.json({ title_search_keys: ["song"] });
    });
    try {
      setRound(0);
      await sourceStore.start({ ...settingsStore.getState().saved, source: "daken_counter_v3" });
      await flush();
      assert.ok(revision);
      await reportConnection(true);
      await play(true);
      await result({ snapshot: true });
      await result();
      await flush();
      assert.equal(submitted.length, 0, "snapshot cannot establish a new play");
      await play();
      await result({ dead: true });
      await flush();
      assert.deepEqual(submitted[0]?.key, expected);
      assert.equal((submitted[0]?.meta as Record<string, unknown>).dead, true);

      await result({ confirmation: sequence });
      await reportConnection(false);
      connection++;
      await reportConnection(true);
      await result({ snapshot: true, confirmation: sequence - 1 });
      await flush();
      assert.equal(submitted.length, 1, "re-display and reconnect do not count again");

      for (const invalid of [{ bp: null }, { exScore: null }, { battle: true }, { play: null }] as const) {
        await play();
        await result(invalid);
      }
      await flush();
      assert.equal(submitted.length, 1);

      const collision = { ...chart, chart_id: 43, title: "Song (Variant)", title_qualifier: "(Variant)", notes: 2100 };
      search = url => url.searchParams.get("cursor") ? charts([collision]) : charts([chart], "next");
      await play();
      await result();
      await flush();
      assert.equal(submitted.length, 2, "note count can narrow a same-name collision across catalog pages");

      search = () => charts([chart, { ...collision, notes: 2000 }]);
      await play();
      await result();
      await flush();
      assert.equal(submitted.length, 2, "an ambiguous chart must not use the expected ID as a tie-breaker");

      search = () => charts([{ ...chart, chart_id: 43 }]);
      await play();
      await result();
      await flush();
      assert.equal(submitted.length, 2);

      search = url => url.searchParams.get("keyword") === "song" ? charts([chart]) : charts([]);
      session = "session-2";
      sequence = 0;
      await play();
      await result({ music: { title: "Alias" }, exScore: 0, bp: 0 });
      await flush();
      assert.equal(submitted.length, 3, "a new session resets confirmation dedupe and an exact alias resolves independently");

      await play();
      setRound(1);
      await result();
      await flush();
      assert.equal(submitted.length, 3, "a delayed confirmation retains its previous play context");

      let complete: ((response: Response) => void) | undefined;
      search = () => new Promise<Response>(resolve => { complete = resolve; });
      await play();
      await result();
      await flush();
      assert.ok(complete);
      await play();
      await result();
      setRound(2);
      setRound(1);
      complete(charts([chart]));
      await flush();
      assert.equal(submitted.length, 3, "in-flight and queued results cannot survive a transient round change");
    } finally {
      sourceStore.detach();
      await flush();
      sourceStore.setState(oldSource);
      roomStore.setState(oldNormal);
      eventRoomStore.setState(oldEvent);
      if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });
}
