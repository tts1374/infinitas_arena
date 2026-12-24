import assert from "node:assert/strict";
import test from "node:test";
import type { ExpectedKey, RoomStateSnapshot, ServerMessagePayloadMap } from "@infinitas/shared";
import type { ParsedSourceObservationPayload } from "./tauri-bridge";
import { roomStore } from "../stores/room-store";
import { settingsStore } from "../stores/settings-store";
import { getVisualScenario } from "../dev/visual-scenarios";
import { submitSkipReason } from "./source-submission";
import { observationMatchesExpected } from "./source-observation";

const expected = { play_style: "SP", difficulty: "ANOTHER", title_search_key: "Song", chart_id: 42 } satisfies ExpectedKey;
const observed = { timestamp: "20260907-120000", playStyle: "SP", difficulty: "ANOTHER", title: "Song", titleSearchKey: "Song", chartId: 42, score: 2000, misscount: 10 } satisfies ParsedSourceObservationPayload;

for (const source of ["inf-notebook", "daken_counter_v3", "reflux", "inf_daken_counter"] as const) {
  test(`${source} adopts only an observation matching the authoritative expected key`, () => {
    assert.equal(observationMatchesExpected(observed, expected, source), true);
    assert.equal(observationMatchesExpected({ ...observed, difficulty: "HYPER" }, expected, source), false);
  });
}

test("daken_counter_v3 requires chart id when the expected key has one", () => {
  assert.equal(observationMatchesExpected({ ...observed, chartId: null }, expected, "daken_counter_v3"), false);
  assert.equal(observationMatchesExpected({ ...observed, chartId: null }, expected, "reflux"), true);
});

class Socket extends EventTarget {
  static readonly OPEN = 1;
  static latest: Socket;
  readyState = 1;
  sent: string[] = [];
  constructor(_url: string) { super(); Socket.latest = this; queueMicrotask(() => this.dispatchEvent(new Event("open"))); }
  send(value: string): void { this.sent.push(value); }
  close(): void { this.readyState = 3; }
  receive(type: string, payload: unknown): void { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type, payload }) })); }
}

test("normal SOURCE_UNAVAILABLE points to SKIP and preserves the active round and TECH submission", async () => {
  const previousSocket = globalThis.WebSocket;
  const previousSettings = settingsStore.getState().saved;
  const scenario = getVisualScenario("arena-playing")!;
  const snapshot = { ...scenario.room.snapshot, current_round: { ...scenario.room.snapshot.current_round!, confirmed: [] } } satisfies RoomStateSnapshot;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  try {
    settingsStore.save({ ...scenario.settings, displayName: "TEST", source: "reflux" });
    assert.equal(roomStore.connect({ roomId: scenario.room.roomId!, joinCode: scenario.room.joinCode }, { ...scenario.settings, displayName: "TEST", source: "reflux" }), true);
    await Promise.resolve();
    const socket = Socket.latest;
    socket.receive("ROOM_JOIN_ACCEPTED", { room_state_snapshot: snapshot });
    roomStore.reportSourceUnavailable("入力ファイルを読み取れません");
    assert.equal(roomStore.getState().snapshot?.room_state, "PLAYING");
    const dialog = roomStore.getState().errorDialog;
    assert.equal(dialog?.code, "SOURCE_UNAVAILABLE");
    assert.equal(dialog?.title, "連携ツールを利用できません");
    assert.match(dialog.description, /対戦画面の「SKIP」ボタンでこのラウンドをスキップしてください/);
    assert.equal(dialog.technicalDetail, "入力ファイルを読み取れません");
    assert.equal(dialog.blocking, true);
    assert.equal(submitSkipReason("TECH", "source unavailable").ok, true);
    const action = JSON.parse(socket.sent.at(-1)!) as { type: string; payload: { reason: string; round_index: number } };
    assert.equal(action.type, "SKIP_SELF");
    assert.equal(action.payload.reason, "TECH");
    assert.equal(action.payload.round_index, snapshot.current_round.round_index);
    assert.equal(roomStore.getState().snapshot?.current_round?.confirmed.length, 0);
  } finally { roomStore.leaveRoom(); settingsStore.save(previousSettings); globalThis.WebSocket = previousSocket; }
});

test("server INVALID_STATE keeps Japanese guidance and the troubleshooting detail", async () => {
  const previousSocket = globalThis.WebSocket;
  const scenario = getVisualScenario("arena-lobby")!;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  try {
    assert.equal(roomStore.connect(
      { roomId: scenario.room.roomId!, joinCode: scenario.room.joinCode },
      { ...scenario.settings, displayName: "TEST" },
    ), true);
    await Promise.resolve();
    const socket = Socket.latest;
    socket.receive("ROOM_JOIN_ACCEPTED", { room_state_snapshot: scenario.room.snapshot });
    socket.receive("ERROR", {
      code: "INVALID_STATE",
      message: "  START_MATCH is only allowed in the lobby.  ",
    } satisfies ServerMessagePayloadMap["ERROR"]);

    assert.deepEqual(roomStore.getState().errorDialog, {
      code: "INVALID_STATE",
      title: "現在の対戦状況では操作できません",
      description: "ルームの進行状況を確認してください。",
      blocking: false,
      technicalDetail: "START_MATCH is only allowed in the lobby.",
    });
  } finally {
    roomStore.leaveRoom();
    globalThis.WebSocket = previousSocket;
  }
});
