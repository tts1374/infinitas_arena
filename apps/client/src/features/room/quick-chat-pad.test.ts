import assert from "node:assert/strict";
import test from "node:test";
import { getPhraseRows, movePhraseFocus } from "./quick-chat-pad";

const rects = [
  { left: 0, width: 35, top: 10 },
  { left: 41, width: 48, top: 11 },
  { left: 95, width: 30, top: 10 },
  { left: 0, width: 74, top: 42 },
  { left: 0, width: 40, top: 73 },
  { left: 46, width: 42, top: 73 },
  { left: 94, width: 32, top: 73 },
];

test("フレーズ移動は実座標で行を区切り、左右は同じ行を移動する", () => {
  assert.deepEqual(getPhraseRows(rects), [[0, 1, 2], [3], [4, 5, 6]]);
  assert.deepEqual(movePhraseFocus(rects, 1, "left", 110), { index: 0, targetX: null });
  assert.deepEqual(movePhraseFocus(rects, 1, "right", null), { index: 2, targetX: null });
  assert.deepEqual(movePhraseFocus(rects, 2, "right", null), { index: 2, targetX: null });
  assert.deepEqual(movePhraseFocus(rects, 3, "left", null), { index: 3, targetX: null, exit: "categories" });
  assert.deepEqual(movePhraseFocus(rects, 2, "up", null), { index: 2, targetX: 110, exit: "actions" });
});

test("上下は中心 X が近いフレーズへ移動し、短い行を挟んでも目標 X を保つ", () => {
  const middle = movePhraseFocus(rects, 2, "down", null);
  assert.deepEqual(middle, { index: 3, targetX: 110 });
  assert.deepEqual(movePhraseFocus(rects, middle.index, "down", middle.targetX), { index: 6, targetX: 110 });
  assert.deepEqual(movePhraseFocus(rects, middle.index, "up", middle.targetX), { index: 2, targetX: 110 });
  assert.deepEqual(movePhraseFocus(rects, 6, "down", null), { index: 6, targetX: 110 });
});

test("レイアウトなしでは DOM 順の一行として移動できる", () => {
  const unmeasured = rects.slice(0, 3).map(() => ({ top: 0, left: 0, width: 0 }));
  assert.deepEqual(getPhraseRows(unmeasured), [[0, 1, 2]]);
  assert.deepEqual(movePhraseFocus(unmeasured, 1, "right", null), { index: 2, targetX: null });
  assert.deepEqual(movePhraseFocus([], 0, "down", null), { index: 0, targetX: null });
});
