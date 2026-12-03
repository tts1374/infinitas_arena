import assert from "node:assert/strict";
import test from "node:test";
import { CLOSE_REASONS, type CloseReason } from "@infinitas/shared";
import {
  DIFFICULTY_PRESENTATIONS,
  buildPresentationPlayerMaps,
  formatCloseReasonLabel,
  formatCountdown,
  formatOrdinal,
  formatRankLabel,
  getDifficultyBadgeClass,
  getDifficultyBadgeLabel,
  getDifficultyFromShortLabel,
  getDifficultyPresentation,
  getDifficultyPresentationByShortLabel,
  getDifficultyShortLabel,
  maskJoinCode,
  normalizeRoomPlayerStatus,
  resolveDifficultyPresentation,
} from "./presentation-shared";

test("maskJoinCode preserves length", () => {
  assert.equal(maskJoinCode("ARENA123"), "********");
});

test("formatCloseReasonLabel shows Japanese labels for all room close reasons", () => {
  const expected = {
    ALL_ROUNDS_COMPLETED: "全ラウンドが完了しました",
    MATCH_TTL_EXPIRED: "対戦の制限時間を超過しました",
    READY_CHECK_TTL_EXPIRED: "待機時間が終了しました",
    HOST_DISCONNECTED: "ホストとの接続が切れました",
    HOST_ABORTED: "ホストが対戦を中断しました",
    PICKING_ABORTED: "選曲が中断されました",
    FORCE_CLOSED: "ルームが強制終了されました",
    ROOM_STATE_LOST: "ルームの状態を復元できませんでした",
  } satisfies Record<CloseReason, string>;

  for (const reason of CLOSE_REASONS) {
    assert.equal(formatCloseReasonLabel(reason), expected[reason]);
  }
  assert.equal(formatCloseReasonLabel(null), "終了理由は不明です");
  assert.equal(formatCloseReasonLabel("UNKNOWN_REASON"), "終了理由は不明です");
});

test("formatCountdown renders placeholder for null", () => {
  assert.equal(formatCountdown(null), "--:--");
});

test("formatCountdown renders mm:ss", () => {
  assert.equal(formatCountdown(125), "2:05");
});

test("formatOrdinal handles ordinal suffixes", () => {
  assert.equal(formatOrdinal(1), "1st");
  assert.equal(formatOrdinal(2), "2nd");
  assert.equal(formatOrdinal(3), "3rd");
  assert.equal(formatOrdinal(11), "11th");
  assert.equal(formatOrdinal(23), "23rd");
});

test("formatRankLabel supports null ranks", () => {
  assert.equal(formatRankLabel(null), "-");
  assert.equal(formatRankLabel(4), "4th");
});

test("difficulty presentation helpers share a single canonical mapping", () => {
  assert.equal(DIFFICULTY_PRESENTATIONS.length, 5);
  assert.deepEqual(
    DIFFICULTY_PRESENTATIONS.map((presentation) => [
      presentation.difficulty,
      presentation.shortLabel,
    ]),
    [
      ["BEGINNER", "B"],
      ["NORMAL", "N"],
      ["HYPER", "H"],
      ["ANOTHER", "A"],
      ["LEGGENDARIA", "L"],
    ],
  );
  assert.equal(getDifficultyPresentation("ANOTHER")?.shortLabel, "A");
  assert.equal(getDifficultyPresentationByShortLabel("L")?.difficulty, "LEGGENDARIA");
  assert.equal(resolveDifficultyPresentation("H")?.difficulty, "HYPER");
  assert.equal(getDifficultyShortLabel("LEGGENDARIA"), "L");
  assert.equal(getDifficultyFromShortLabel("B"), "BEGINNER");
  assert.equal(getDifficultyBadgeLabel("A"), "ANOTHER");
  assert.match(getDifficultyBadgeClass("A"), /bg-red-600/);
  assert.equal(getDifficultyBadgeLabel("UNKNOWN"), "UNKNOWN");
  assert.equal(getDifficultyShortLabel("UNKNOWN"), "-");
  assert.equal(getDifficultyFromShortLabel("UNKNOWN"), null);
});

test("normalizeRoomPlayerStatus falls back to UNCONFIRMED", () => {
  assert.equal(normalizeRoomPlayerStatus("PLAYED"), "PLAYED");
  assert.equal(normalizeRoomPlayerStatus("UNKNOWN"), "UNCONFIRMED");
  assert.equal(normalizeRoomPlayerStatus(null), "UNCONFIRMED");
});

test("buildPresentationPlayerMaps derives status and metrics together", () => {
  const maps = buildPresentationPlayerMaps(
    [{ id: "left" }, { id: "right" }, { id: "bench" }],
    ["p1", "p2", null],
    (playerId) =>
      playerId === "p1"
        ? { label: "PLAYED", metric: 1800 }
        : { label: "TIMEOUT", metric: null },
  );

  assert.deepEqual(maps.playerStatus, {
    left: "PLAYED",
    right: "TIMEOUT",
    bench: "UNCONFIRMED",
  });
  assert.deepEqual(maps.playerMetrics, {
    left: 1800,
    right: null,
    bench: null,
  });
});
