import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventParticipantState, EventRoomSnapshot, EventRoundResult } from "@infinitas/shared";
import { getEventVisualScenario } from "../dev/event-visual-scenarios";
import { EventRoundsReview } from "../features/event/EventFinalReview";
import { EventConfirmDialog } from "../features/event/EventConfirmDialog";
import { EventRoomPage } from "./EventRoomPage";
import { eventRoomStore, type EventRoomStoreState } from "../stores/event-room-store";
import { roomStore } from "../stores/room-store";

const chart = {
  chart_key: "visual:stargaze:spa",
  expected_key: { play_style: "SP", difficulty: "ANOTHER", title_search_key: "Stargaze" },
  display: { title: "Stargaze", level: 12 },
} as const;

const participant = (index: number, overrides: Partial<EventParticipantState> = {}): EventParticipantState => ({
  player_id: `player-${index}`,
  display_name: `PLAYER_${String(index).padStart(2, "0")}`,
  connection_state: "CONNECTED",
  pending_next: false,
  round_status: null,
  ...overrides,
});

const baseSnapshot: EventRoomSnapshot = {
  schema_version: 2,
  room_kind: "HOST_EVENT",
  room_id: "VISUAL01",
  generation: 1,
  event_id: "visual-event",
  settings: { event_name: "Issue 188 visual", event_type: "CASUAL", host_plays: false, play_style: "SP", win_metric: "SCORE", visibility: "PRIVATE", join_code: "VISUAL88" },
  phase: "PICKING",
  round_phase: null,
  revision: 4,
  selection_revision: 1,
  host: { player_id: "host", display_name: "HOST", connected: true, plays: false },
  participants: [],
  fixed_roster_player_ids: [],
  scoring_size_n: null,
  selected_chart: chart,
  current_eligible_player_ids: ["player-1"],
  current_round_id: "round-1",
  current_playing_player_ids: [],
  host_disconnect_deadline: null,
  latest_result: null,
  started_at: "2026-09-11T00:00:00.000Z",
  ended_at: null,
  end_reason: null,
};

function render(snapshot: EventRoomSnapshot, state: Partial<EventRoomStoreState> = {}): string {
  eventRoomStore.hydrateVisualState({
    connectionStatus: "CONNECTED",
    connectionDetail: "Connected.",
    roomId: snapshot.room_id,
    playerId: "player-1",
    sessionRole: "PLAYER",
    snapshot,
    resultRounds: [],
    resultsPublicRevision: null,
    resultsNextCursor: null,
    resultsSyncComplete: true,
    pendingMutationRequestIds: [],
    leavePending: false,
    sourceUnavailableMessage: null,
    errorMessage: null,
    ...state,
  });
  return renderToStaticMarkup(<EventRoomPage onReturnToEntry={() => undefined} />);
}

test("participant waits for Host without Ready or unready exclusion", () => {
  const markup = render({ ...baseSnapshot, participants: [participant(1)] });
  assert.doesNotMatch(markup, /準備完了|準備解除|未準備|プレー対象外/);
  assert.match(markup, /ゲーム内で準備して、Hostの開始を待っています/);
  assert.doesNotMatch(markup, /この曲のプレーを開始|開催を終了|PLAYER_01の管理/);
});

test("Host LOBBY with zero participants shows invite and keeps start disabled", () => {
  const markup = render({ ...baseSnapshot, phase: "LOBBY", event_id: null, selected_chart: null, current_round_id: null }, { playerId: "host", sessionRole: "HOST" });
  assert.match(markup, /開催ID/);
  assert.match(markup, /VISUAL01/);
  assert.match(markup, /参加者はいません。Hostは待機または終了できます。/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>開催開始/);
  assert.match(markup, /参加者が1人以上そろうと開始できます/);
});

test("Host uses the shared music picker without a countdown; guests and disconnected Hosts cannot pick", () => {
  const picking = { ...baseSnapshot, selected_chart: null, current_round_id: null } satisfies EventRoomSnapshot;
  const host = render(picking, { playerId: "host", sessionRole: "HOST" });
  assert.match(host, /Pick Music/);
  assert.match(host, /曲名・アーティストで検索/);
  assert.match(host, /全員が遊べる譜面を確認しています/);
  assert.match(host, /曲選択を閉じる/);
  assert.doesNotMatch(host, /Time Left/);
  assert.match(host, /<button[^>]*disabled=""[^>]*>この譜面を確定/);
  const guest = render(picking);
  assert.doesNotMatch(guest, /Pick Music|曲名・アーティストで検索|この譜面を確定/);
  const disconnected = render({ ...picking, host: { ...picking.host, connected: false } }, { playerId: "host", sessionRole: "HOST" });
  assert.doesNotMatch(disconnected, /Pick Music/);
  assert.match(disconnected, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*曲を選ぶ<\/button>/);
});

test("20-player ACTIVE view preserves responsive layout and source failure skip guidance", () => {
  const participants = Array.from({ length: 20 }, (_, index) => participant(index + 1, {
    round_status: index === 0 ? "PENDING" : index === 19 ? "ABSENT" : "SUBMITTED",
  }));
  const markup = render({
    ...baseSnapshot,
    phase: "PLAYING",
    round_phase: "ACTIVE",
    participants,
    current_playing_player_ids: participants.map((entry) => entry.player_id),
  }, { sourceUnavailableMessage: "監視ファイルを読み取れません" });
  assert.match(markup, /PLAYER_01/);
  assert.match(markup, /PLAYER_20/);
  assert.match(markup, /連携ツールを利用できません/);
  assert.match(markup, /<details[^>]*>[\s\S]*?<summary[^>]*>トラブルの詳細<\/summary>[\s\S]*?監視ファイルを読み取れません<\/p><\/details>/);
  assert.match(markup, /この曲をスキップする/);
  assert.match(markup, /role="progressbar"[^>]*aria-valuemax="20"[^>]*aria-valuenow="19"/);
  assert.doesNotMatch(markup, /結果取得元/);
  assert.match(markup, /event-player-grid/);
  assert.match(markup, /event-main-action/);
});

test("disconnected Host and tournament result expose wait, tie, absence, and end reason", () => {
  const results = [
    { player_id: "player-1", display_name: "PLAYER_01", status: "SUBMITTED", metric_value: 2500, absence_reason: null, rank: 1, tournament_points: 3, confirmed_at: "2026-09-11T00:03:00.000Z" },
    { player_id: "player-2", display_name: "PLAYER_02", status: "SUBMITTED", metric_value: 2500, absence_reason: null, rank: 1, tournament_points: 3, confirmed_at: "2026-09-11T00:03:00.000Z" },
    { player_id: "player-3", display_name: "PLAYER_03", status: "ABSENT", metric_value: 0, absence_reason: "DEADLINE", rank: null, tournament_points: 0, confirmed_at: "2026-09-11T00:03:00.000Z" },
  ] satisfies EventRoundResult["results"];
  const round: EventRoundResult = { round_id: "round-1", chart, playing_player_ids: results.map((entry) => entry.player_id), started_at: "2026-09-11T00:01:00.000Z", confirmed_at: "2026-09-11T00:03:00.000Z", invalidated_at: null, public_revision: 1, results };
  const playingMarkup = render({ ...baseSnapshot, settings: { ...baseSnapshot.settings, event_type: "TOURNAMENT", host_plays: true }, phase: "PLAYING", round_phase: "RESULT", host: { ...baseSnapshot.host, connected: false, plays: true }, participants: [participant(1), participant(2), participant(3)], fixed_roster_player_ids: ["player-1", "player-2", "player-3"], scoring_size_n: 3, latest_result: round, host_disconnect_deadline: new Date(Date.now() + 60_000).toISOString() }, { resultRounds: [round] });
  assert.match(playingMarkup, /Host再接続待ち/);
  assert.match(playingMarkup, /進行・スキップは一時停止中です/);
  assert.equal((playingMarkup.match(/1位/g) ?? []).length, 4);
  assert.match(playingMarkup, /欠場/);
  for (const absence_reason of ["DEADLINE", "NOT_PRESENT"] as const) {
    const absentRound = { ...round, results: [{ ...results[2]!, absence_reason }] } satisfies EventRoundResult;
    const roomMarkup = render({ ...baseSnapshot, phase: "PLAYING", round_phase: "RESULT", latest_result: absentRound }, { resultRounds: [absentRound] });
    const historyMarkup = renderToStaticMarkup(<EventRoundsReview rounds={[absentRound]} metricLabel="SCORE" isTournament={true} selfPlayerId={null} />);
    for (const markup of [roomMarkup, historyMarkup]) {
      assert.ok(markup.includes(absence_reason === "DEADLINE" ? "締切まで未提出" : "開始時に不在"));
      assert.ok(!markup.includes(absence_reason));
    }
    assert.equal(absentRound.results[0]!.absence_reason, absence_reason);
  }

  const finalMarkup = render({ ...baseSnapshot, settings: { ...baseSnapshot.settings, event_type: "TOURNAMENT", host_plays: true }, phase: "RESULT", round_phase: null, participants: [participant(1), participant(2), participant(3)], fixed_roster_player_ids: ["player-1", "player-2", "player-3"], scoring_size_n: 3, latest_result: round, overall_results: [{ player_id: "player-1", display_name: "PLAYER_01", total_points: 3, rank: 1 }], ended_at: "2026-09-11T00:04:00.000Z", end_reason: "HOST_ENDED" }, { resultRounds: [round] });
  assert.match(finalMarkup, /最終結果/);
  assert.match(finalMarkup, /終了理由：Hostが開催を終了しました/);
  assert.match(finalMarkup, /Stargaze\(SPA\)/);
  assert.doesNotMatch(finalMarkup, /固定N|受信範囲|完全記録|通常対戦へ/);
  assert.match(finalMarkup, /合同・大会へ戻る/);
});

test("submitted Kicked participant retains submission status; participant connection is shown separately", () => {
  const markup = render({ ...baseSnapshot, phase: "PLAYING", round_phase: "ACTIVE", current_playing_player_ids: ["player-1"], participants: [participant(1, { connection_state: "KICKED", round_status: "SUBMITTED" })] });
  assert.match(markup, /Kick済み/);
  assert.match(markup, /提出済み/);
  assert.match(markup, /提出・欠場確定 1\/1人/);
  assert.doesNotMatch(markup, /この曲をスキップする/);
});

test("completed zero-song tournament retains the empty message while incomplete results make no winner assertion", () => {
  const snapshot = { ...baseSnapshot, phase: "RESULT", round_phase: null, settings: { ...baseSnapshot.settings, event_type: "TOURNAMENT" }, ended_at: "2026-09-11T00:04:00.000Z", end_reason: "HOST_ENDED" } satisfies EventRoomSnapshot;
  assert.match(render(snapshot), />確定した曲はありません。優勝者はありません。</);
  assert.doesNotMatch(render(snapshot, { resultsSyncComplete: false }), /優勝者はありません/);
  assert.match(render(snapshot, { resultsSyncComplete: false }), /結果を読み込み中です/);
});

test("final review keeps invalidated song details and only tournaments show the no-winner message", () => {
  const { state } = getEventVisualScenario("event-all-invalid")!;
  for (const event_type of ["CASUAL", "TOURNAMENT"] as const) {
    const snapshot = { ...state.snapshot!, settings: { ...state.snapshot!.settings, event_type } } satisfies EventRoomSnapshot;
    const markup = render(snapshot, { resultRounds: state.resultRounds });
    assert.match(markup, /全1曲/);
    assert.match(markup, event_type === "TOURNAMENT" ? /有効な確定曲はありません。優勝者はありません。</ : /有効な確定曲はありません。</);
    assert.match(markup, /<h3[^>]*>第1曲 E2E Visual Song\(SPA\)<span[^>]*>無効<\/span><\/h3>/);
    assert.match(markup, /role="table" aria-label="順位表"/);
    assert.doesNotMatch(markup, /event-rank-winner/);
    if (event_type === "CASUAL") assert.doesNotMatch(markup, /優勝者はありません/);
  }
});

test("joining an event while a normal room is active explains how to resolve the conflict", () => {
  const original = roomStore.getState();
  eventRoomStore.disconnect();
  roomStore.setState({ ...original, connectionStatus: "JOINING" });
  try {
    assert.equal(eventRoomStore.connect({
      apiBaseUrl: "http://127.0.0.1:1", roomId: "VISUAL01", playerId: "player-1", displayName: "PLAYER_01", joinCode: "VISUAL88",
    }), false);
    const markup = renderToStaticMarkup(<EventRoomPage onReturnToEntry={() => undefined} />);
    assert.match(markup, /role="alert"[^>]*>通常対戦への参加中は開催へ参加できません。通常対戦から退出してからお試しください。<\/p>/);
    assert.match(markup, /トラブルの詳細<\/summary>[\s\S]*?NORMAL_ROOM_ACTIVE\n通常対戦への参加中は開催へ参加できません。<\/p><\/details>/);
  } finally {
    roomStore.setState(original);
    eventRoomStore.disconnect();
  }
});

test("room errors keep diagnostic text collapsed, and dismissing clears its code and message", () => {
  const markup = render(baseSnapshot, { errorCode: "ACTION_REJECTED", errorMessage: "Event action rejected." });
  assert.match(markup, /role="alert"[^>]*>操作を受け付けられませんでした/);
  assert.match(markup, /<details[^>]*>[\s\S]*?<summary[^>]*>トラブルの詳細<\/summary>[\s\S]*?ACTION_REJECTED\nEvent action rejected\.<\/p><\/details>/);
  assert.match(markup, /aria-label="エラーを閉じる"/);
  assert.match(markup, /event-main-action/);

  eventRoomStore.clearError();
  assert.equal(eventRoomStore.getState().errorCode, null);
  assert.equal(eventRoomStore.getState().errorMessage, null);
});

test("disconnected clients keep Japanese recovery guidance and cannot advance a stale snapshot", () => {
  const markup = render(baseSnapshot, {
    playerId: "host", sessionRole: "HOST", connectionStatus: "DISCONNECTED", connectionDetail: "Event socket closed (1006).",
  });
  assert.match(markup, /role="alert"[^>]*>開催との接続が切れました。再接続を待っています/);
  assert.match(markup, /<details[^>]*>[\s\S]*?Event socket closed \(1006\)\./);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>この曲のプレーを開始/);
});

test("event confirmation is named, modal, and disables confirmation when the event state changes", () => {
  const markup = renderToStaticMarkup(
    <EventConfirmDialog title="開催を終了しますか？" description="進行中の曲は無効になります。" confirmLabel="開催を終了"
      tone="danger" disabled onCancel={() => undefined} onConfirm={() => undefined} />,
  );
  assert.match(markup, /<dialog[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="[^"]+"[^>]*aria-describedby="[^"]+"/);
  assert.match(markup, /キャンセル/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>開催を終了<\/button>/);
  assert.match(markup, /状況が変わりました/);
});
