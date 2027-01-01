import assert from "node:assert/strict";
import test from "node:test";
import type { GamepadInput } from "../gamepad/gamepad-bridge";
import type { DakenCursorCardState } from "./daken-cursor-pick";
import { advanceSkipHold, getPickerPadGuide, isRoomPadLocked, moveRoomPadTarget, roomPadTargets } from "./room-gamepad-model";

test("ルームの初期パッドフォーカスと移動先はフェーズ・退出確認・再戦権限に従う", () => {
  const lobby = roomPadTargets("lobby", false, false);
  assert.deepEqual(lobby, ["primary", "chat", "leave"]);
  assert.equal(moveRoomPadTarget(lobby, "primary", "right"), "chat");
  assert.equal(moveRoomPadTarget(lobby, "chat", "right"), "leave");
  assert.equal(moveRoomPadTarget(lobby, "leave", "left"), "chat");
  assert.deepEqual(roomPadTargets("lobby", true, false), ["stay", "confirm-leave"]);
  assert.deepEqual(roomPadTargets("submitted", false, false), ["chat"]);
  assert.deepEqual(roomPadTargets("picker", false, false), []);
  assert.deepEqual(roomPadTargets("closed", false, false), ["to-lobby"]);
  assert.equal(moveRoomPadTarget(roomPadTargets("closed", false, true), "to-lobby", "right"), "rematch");
});

test("ルームと打鍵カウンタのどちらが演奏中でも全通常操作をロックする", () => {
  assert.equal(isRoomPadLocked("PLAYING", null), true);
  assert.equal(isRoomPadLocked("PICKING", "play"), true);
  assert.equal(isRoomPadLocked("PLAYING", "play"), true);
  assert.equal(isRoomPadLocked("PICKING", "select"), false);
  assert.equal(isRoomPadLocked("LOBBY", null), false);
});

test("SKIP は開始から完了まで同じラウンドで、現在も SKIP 可能な長押しを1回だけ実行する", () => {
  const progress = (percent: number): GamepadInput => ({ kind: "skipProgress", deviceId: "pad", percent });
  const complete = { kind: "skipCompleted", deviceId: "pad" } satisfies GamepadInput;
  const cancel = { kind: "skipCancelled", deviceId: "pad" } satisfies GamepadInput;
  assert.equal(advanceSkipHold(null, null, progress(0)), null);
  assert.equal(advanceSkipHold(null, "round", progress(60)), null);
  const start = advanceSkipHold(null, "round", progress(0));
  assert.equal(start?.percent, 0);
  const holding = advanceSkipHold(start, "round", progress(60));
  assert.equal(holding?.percent, 60);
  assert.equal(advanceSkipHold(holding, "round", complete), holding);
  assert.equal(advanceSkipHold(holding, "round", cancel), null);
  const full = advanceSkipHold(holding, "round", progress(100));
  assert.equal(full?.percent, 100);
  assert.equal(full?.complete, false);
  assert.equal(advanceSkipHold(full, null, complete), null);
  assert.equal(advanceSkipHold(full, "next-round", complete), full);
  const finished = advanceSkipHold(full, "round", complete);
  assert.equal(finished?.complete, true);
  assert.equal(advanceSkipHold(finished, "round", complete), finished);
});

test("選曲カードの状態を、実行できる操作と次の行動に対応付ける", () => {
  const offline = { kind: "COUNTER_OFFLINE" } satisfies DakenCursorCardState;
  const absent = { kind: "NO_SELECTION" } satisfies DakenCursorCardState;
  assert.deepEqual(getPickerPadGuide(offline, 0), {
    phase: "選曲・未接続", hint: "または下の一覧から手動選曲", refresh: "状態を再取得",
  });
  assert.equal(getPickerPadGuide(absent, 0).confirm, undefined);
  assert.equal(getPickerPadGuide(absent, 0).refresh, "再取得");
});
