import assert from "node:assert/strict";
import test from "node:test";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { DakenApiPlayUpdate, DakenApiResultUpdate } from "../services/daken-api";
import type { ChartSearchEntry, EventRoomSnapshot } from "@infinitas/shared";
import { sourceStore } from "./source-store";
import { roomStore } from "./room-store";
import { eventRoomStore } from "./event-room-store";
import { settingsStore } from "./settings-store";
import { getVisualScenario } from "../dev/visual-scenarios";
import { getEventVisualScenario } from "../dev/event-visual-scenarios";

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
    const live = t.mock.method(roomStore, "publishLocalLiveScore", () => true);
    const eventLive = t.mock.method(eventRoomStore, "publishLocalLiveScore", () => true);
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
    const normalRound = {
      ...normal, current_round: { ...normal.current_round, confirmed: [], expected_key: expected },
      frozen_rounds: [{ ...normal.frozen_rounds[0]!, expected_key: expected, display: { title: "Song", level: 12 } }],
    };
    const eventBase = getEventVisualScenario("event-playing-host-casual")!.state;
    assert.ok(eventBase.snapshot);
    const event = {
      ...eventBase.snapshot,
      settings: { ...eventBase.snapshot.settings, event_type: mode === "TOURNAMENT" ? "TOURNAMENT" : "CASUAL" },
      phase: "PLAYING", round_phase: "ACTIVE", event_id: "event", current_round_id: "round-1",
      selected_chart: { chart_key: "song", expected_key: expected, display: { title: "Song", level: 12 } },
      current_playing_player_ids: ["player"],
      current_eligible_player_ids: ["player"],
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
    }, { shouldMockEvents: true });
    const reportConnection = (connected: boolean) => emit("daken-api-status", { revision, connection, connected });
    let session = "session-1";
    let counter = 0;
    let currentPlay = "";
    function screen(mode: string, capture_ready = true, id: string | null = currentPlay, snapshot = false) {
      return emit("daken-api-screen", {
        revision, connection, snapshot,
        envelope: { session_id: session, play_id: id, data: { mode, capture_ready } },
      });
    }
    async function play(snapshot = false) {
      currentPlay = `play-${++counter}`;
      await screen("play", true, currentPlay, snapshot);
    }
    function livePlay(data: Partial<DakenApiPlayUpdate["envelope"]["data"]> = {}, id: string | null = currentPlay) {
      return emit<DakenApiPlayUpdate>("daken-api-play", {
        revision, connection, firstNoteAtMs: 1_000,
        envelope: { session_id: session, play_id: id, timestamp_ms: 1_100,
          data: { active: true, valid: true, observed_at_ms: 1_000, ex_score: 2, bp: 0,
            judge: { pg: 1, gr: 0, gd: 0, bd: 0, pr: 0 },
            ...(mode === "NORMAL" ? {} : { music: { title: "Song", style: "SP", difficulty: "ANOTHER", level: 12 } }), ...data },
        },
      });
    }
    let sequence = 0;
    function result(options: {
      confirmation?: number; snapshot?: boolean; music?: Partial<NonNullable<DakenApiResultUpdate["envelope"]["data"]["music"]>>;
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
      await sourceStore.start(settingsStore.getState().saved);
      await flush();
      assert.ok(revision);
      await reportConnection(true);
      await play(true);
      await livePlay();
      assert.equal(live.mock.calls.some(({ arguments: [sample] }) => sample !== null), false);
      assert.equal(eventLive.mock.calls.some(({ arguments: [sample] }) => sample !== null), false);
      await result({ snapshot: true });
      await result();
      await flush();
      assert.equal(submitted.length, 0, "snapshot cannot establish a new play");
      await play();
      live.mock.resetCalls();
      eventLive.mock.resetCalls();
      await livePlay();
      await flush();
      await livePlay({ valid: false });
      await screen("result");
      await livePlay({ active: false, ex_score: 3_102, bp: 7, observed_at_ms: 8_000 }, mode === "NORMAL" ? null : currentPlay);
      assert.deepEqual(live.mock.calls.map(({ arguments: [sample] }) => sample), mode === "NORMAL"
        ? [{ elapsed_ms: 0, ex_score: 2, bp: 0, notes_judged: 1 },
          { elapsed_ms: 0, ex_score: 2, bp: 0, notes_judged: 1, active: false, valid: true },
          { elapsed_ms: 7_000, ex_score: 3_102, bp: 7, notes_judged: 1, active: false, valid: true }]
        : []);
      assert.deepEqual(eventLive.mock.calls.map(({ arguments: [sample] }) => sample), mode === "NORMAL" ? []
        : [{ elapsed_ms: 0, ex_score: 2, bp: 0, notes_judged: 1 }, null,
          { elapsed_ms: 7_000, ex_score: 3_102, bp: 7, notes_judged: 1, active: false, valid: true }]);
      if (mode !== "NORMAL") {
        eventLive.mock.resetCalls();
        await livePlay();
        assert.equal(eventLive.mock.callCount(), 0, "late play sample follows terminal");
      }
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
      if (mode === "NORMAL") {
        let nowMs = 100;
        t.mock.method(performance, "now", () => nowMs);
        await play();
        live.mock.resetCalls();
        await livePlay({ music: { title: "sOnG", style: "SP", difficulty: "ANOTHER" }, ex_score: 600, bp: 3 });
        await screen("unknown", false, null);
        await livePlay({ active: false, valid: false });
        assert.equal(live.mock.callCount(), 1, "capture gaps do not publish a stop");
        await screen("result", false, null);
        assert.deepEqual(live.mock.calls[1]?.arguments[0],
          { elapsed_ms: 0, ex_score: 600, bp: 3, notes_judged: 1, active: false, valid: true });

        await play();
        live.mock.resetCalls();
        await livePlay();
        await screen("unknown", false, null);
        nowMs += 5_000;
        await screen("result", true, null);
        assert.equal(live.mock.callCount(), 1, "a result screen cannot revive an expired score");

        await play();
        live.mock.resetCalls();
        await livePlay();
        setRound(1);
        await screen("result");
        assert.equal(live.mock.callCount(), 1, "fallback cannot cross a round change");
        setRound(0);

        await play();
        live.mock.resetCalls();
        await livePlay();
        await reportConnection(false);
        connection++;
        await reportConnection(true);
        await screen("result");
        await livePlay({ active: false, ex_score: 700 });
        assert.equal(live.mock.callCount(), 1, "disconnect leaves expiry in charge and reconnect cannot finish an old play");

        for (const music of [{ title: "Another Song" }, { style: "DP" }, { difficulty: "HYPER" }]) {
          await play();
          live.mock.resetCalls();
          await livePlay({ music });
          await livePlay();
          await screen("result");
          assert.equal(live.mock.callCount(), 0, "wrong chart cannot leak through a later frame without music");
        }
      } else {
        await play();
        eventLive.mock.resetCalls();
        await livePlay({ music: { title: "Song", style: "DP", difficulty: "ANOTHER" } });
        await flush();
        assert.equal(eventLive.mock.callCount(), 0, "wrong chart cannot send a live score");

        let releaseChart!: (value: Response) => void;
        search = () => new Promise(resolve => { releaseChart = resolve; });
        await play();
        eventLive.mock.resetCalls();
        await livePlay();
        const held = eventRoomStore.getState();
        eventRoomStore.setState({ ...held, connectionStatus: "DISCONNECTED" });
        eventRoomStore.setState(held);
        releaseChart(charts([chart]));
        await flush();
        assert.equal(eventLive.mock.callCount(), 0, "chart lookup cannot deliver a frame from before reconnect");
        search = () => charts([chart]);
      }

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
      assert.deepEqual(sourceStore.getState().activeUnresolvedDialog?.chart, {
        title: "Song", titleSearchKey: "Song", playStyle: "SP", difficulty: "ANOTHER",
        metricLabel: "EX SCORE", metricValue: 2000,
      });
      sourceStore.closeUnresolvedDialog();
      assert.equal(sourceStore.getState().activeUnresolvedDialog, null);

      search = () => charts([{ ...chart, chart_id: 43 }]);
      await play();
      await result();
      await flush();
      assert.equal(submitted.length, 2);
      assert.deepEqual(sourceStore.getState().activeUnresolvedDialog?.expectedChart,
        { title: "Song", playStyle: "SP", difficulty: "ANOTHER" });
      sourceStore.closeUnresolvedDialog();

      const different = {
        ...chart, chart_id: 44, title: "Other Song", title_search_key: "other song", play_style: "DP", difficulty: "HYPER",
      } satisfies ChartSearchEntry;
      search = () => charts([different]);
      await play();
      await result({ music: { title: "Other Song", style: "DP", difficulty: "HYPER" } });
      await flush();
      assert.equal(submitted.length, 2);
      assert.equal(sourceStore.getState().activeUnresolvedDialog?.chart.title, "Other Song");
      assert.equal(sourceStore.getState().activeUnresolvedDialog?.expectedChart?.title, "Song");
      sourceStore.closeUnresolvedDialog();

      search = () => charts([chart]);
      await play();
      await result({ music: { title: "sOnG" } });
      await flush();
      assert.equal(submitted.length, 3, "case-insensitive chart match can submit");

      search = () => charts([{ ...chart, title: "SONG", chart_id: 45 }, chart]);
      await play();
      await result();
      await flush();
      assert.equal(submitted.length, 4, "the exact title takes precedence over a folded match");

      search = url => url.searchParams.get("keyword") === "song" ? charts([chart]) : charts([]);
      session = "session-2";
      sequence = 0;
      await play();
      await result({ music: { title: "Alias" }, exScore: 0, bp: 0 });
      await flush();
      assert.equal(submitted.length, 5, "a new session resets confirmation dedupe and an exact alias resolves independently");

      await play();
      setRound(1);
      await result();
      await flush();
      assert.equal(submitted.length, 5, "a delayed confirmation retains its previous play context");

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
      assert.equal(submitted.length, 5, "in-flight and queued results cannot survive a transient round change");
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
