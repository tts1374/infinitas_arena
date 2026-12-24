import assert from "node:assert/strict";
import test from "node:test";
import type { RoomStateSnapshot } from "@infinitas/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { getVisualScenario } from "../dev/visual-scenarios";
import { roomStore } from "../stores/room-store";
import { getSpectatorConfirmationLabel } from "../services/spectator-client";
import { RoomPage } from "./RoomPage";

function renderScenario(
  id: string,
  update: (snapshot: RoomStateSnapshot) => RoomStateSnapshot,
  withRoundResults = true,
): string {
  const previous = roomStore.getState();
  const scenario = getVisualScenario(id);
  assert.ok(scenario);
  const snapshot = update(scenario.room.snapshot);
  try {
    roomStore.setState({
      ...previous,
      ...scenario.room,
      snapshot,
      resultReady: withRoundResults ? scenario.room.resultReady : null,
      connectionPlayerId: snapshot.host_player_id,
    });
    return renderToStaticMarkup(<RoomPage />);
  } finally {
    roomStore.setState(previous);
  }
}

test("ARENA の対戦カードは観戦画面と同じ結果名を表示する", () => {
  const labels: string[] = [];
  const markup = renderScenario("arena-playing", (snapshot) => {
    const currentRound = snapshot.current_round;
    const entry = currentRound?.confirmed[0];
    const [, skipped, timeout] = snapshot.players;
    assert.ok(currentRound && entry && skipped && timeout);
    const confirmed = [
      entry,
      { ...entry, player_id: skipped.player_id, status: "SKIPPED", metric_value: 0 },
      { ...entry, player_id: timeout.player_id, status: "TIMEOUT", metric_value: 0 },
    ] satisfies typeof currentRound.confirmed;
    labels.push(getSpectatorConfirmationLabel(null), ...confirmed.map(getSpectatorConfirmationLabel));
    return { ...snapshot, current_round: { ...currentRound, confirmed } };
  });
  for (const label of labels) assert.ok(markup.includes(`>${label}<`), label);
  assert.match(markup, /IN PLAY/);
  assert.doesNotMatch(markup, />(?:UNCONFIRMED|PLAYED|SKIPPED|TIMEOUT)</);
});

test("BPL は選曲の残り時間とプレイヤーの結果名を表示する", (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-24T12:00:00.000Z"));
  const markup = renderScenario("bpl-playing", (snapshot) => {
    const currentRound = snapshot.current_round;
    assert.ok(currentRound);
    return {
      ...snapshot,
      current_round: { ...currentRound, round_started_at: new Date(Date.now() - 39_000).toISOString() },
      settings: { ...snapshot.settings, win_metric: "MISSCOUNT" },
    };
  });
  assert.match(markup, /MUSIC SELECT.*>6<.*>sec<.*開始まであと少し/);
  assert.match(markup, />確定済み<.*>BP<.*>結果待ち</);
  assert.doesNotMatch(markup, /TIME SYNC BEEP|>(?:UNCONFIRMED|PLAYED|MISS COUNT)</);
});

for (const [id, heading] of [["arena-result", "MATCH FINALIZED"], ["bpl-final", "FINAL RESULT"]] as const) {
  test(`${id} の最終結果ヘッダーは終了理由を日本語で表示する`, () => {
    const cases = [[null, "全ラウンドが完了しました"], ["HOST_ABORTED", "ホストが対戦を中断しました"]] as const;
    for (const [close_reason, label] of cases) {
      const markup = renderScenario(id, (snapshot) => ({ ...snapshot, close_reason }), false);
      assert.ok(markup.includes(label), "最終結果に終了理由がある");
      assert.ok(markup.includes(`>${heading}<`));
      assert.doesNotMatch(markup, /ALL_ROUNDS_COMPLETED|HOST_ABORTED/);
    }
  });
}
