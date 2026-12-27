import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EVENT_LIVE_SCORE_EXPIRY_MS, type EventLiveScoreSnapshotPayload, type EventParticipantState, type EventRoomSnapshot, type EventRoundResult } from "@infinitas/shared";
import { getEventVisualScenario } from "../dev/event-visual-scenarios";
import { EventRoundsReview } from "../features/event/EventFinalReview";
import { EventConfirmDialog } from "../features/event/EventConfirmDialog";
import { buildEventLiveScoreStage } from "../features/event/event-live-score-stage";
import { applyEventLiveScores } from "../services/event-live-score";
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
    liveScores: new Map(),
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
  assert.doesNotMatch(host, /残り時間/);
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

test("Plan A renders a sorted 16-player tournament and a 20-player BP Host view with Kick", () => {
  const tournament = getEventVisualScenario("event-live-tournament-ex")!.state;
  const tournamentMarkup = render(tournament.snapshot!, tournament);
  for (const text of ["LIVE・2秒更新", "あなたの提出状況", "1,842", "-26", "確定待ち", "✓ 確定", "取得停止", "切断中", "----", "SKIP"]) {
    assert.ok(tournamentMarkup.includes(text), text);
  }
  assert.match(tournamentMarkup, /KAZU[\s\S]+RYO-TA[\s\S]+NAOKI[\s\S]+SORA/);
  assert.equal((tournamentMarkup.match(/data-live-state=/g) ?? []).length, 16);
  assert.doesNotMatch(tournamentMarkup, /KAZUの管理/);

  const bp = getEventVisualScenario("event-live-casual-bp")!.state;
  const bpMarkup = render(bp.snapshot!, bp);
  assert.match(bpMarkup, /TAKUMI[\s\S]+SAYA[\s\S]+\+3[\s\S]+KAZUKI/);
  assert.match(bpMarkup, /TAKUMIの管理/);
  assert.match(bpMarkup, /次曲から参加/);
  assert.equal((bpMarkup.match(/data-live-state=/g) ?? []).length, 20);
  assert.doesNotMatch(bpMarkup, /あなたの提出状況|この曲をスキップする/);
  const ranks = buildEventLiveScoreStage(bp.snapshot!.participants, bp.liveScores, bp.playerId, "MISSCOUNT", performance.now());
  assert.ok(ranks[0]!.live.fill > ranks[1]!.live.fill && ranks[1]!.live.fill > ranks[2]!.live.fill);
});

test("live comparison uses the shorter elapsed time, preserves received sample age and exempts finished and confirmed", () => {
  const participants = [participant(1, { round_status: "PENDING" }), participant(2, { round_status: "PENDING" }),
    participant(3, { round_status: "PENDING" }), participant(4, { round_status: "SUBMITTED" })];
  const active = { ...baseSnapshot, phase: "PLAYING", round_phase: "ACTIVE", participants,
    current_eligible_player_ids: participants.map(player => player.player_id),
    current_playing_player_ids: participants.map(player => player.player_id),
  } satisfies EventRoomSnapshot;
  type Entry = Parameters<typeof applyEventLiveScores>[2]["entries"][number];
  const score = (player_id: string, elapsed_ms: number, ex_score: number, updated_at_ms: number, fields: Partial<Entry> = {}): Entry =>
    ({ player_id, elapsed_ms, ex_score, bp: 2, updated_at_ms, ...fields });
  const first = score("player-2", 1_000, 80, 10_000);
  const finished = score("player-3", 2_000, 75, 10_000, { active: false, valid: true });
  const confirmed = score("player-4", 2_000, 70, 10_000, { confirmed: true });
  const snapshot = { round_id: "round-1", generation: 1 };
  const previous = applyEventLiveScores(active, new Map(), { ...snapshot, server_time_ms: 10_000, entries: [first, finished, confirmed] }, 300);
  const self = score("player-1", 2_000, 100, 12_000);
  const opponent = score("player-2", 3_000, 160, 12_000);
  const entries = [self, opponent, finished, confirmed];
  const latest = applyEventLiveScores(active, previous, { ...snapshot, server_time_ms: 12_000, entries }, 2_300);
  const playerView = buildEventLiveScoreStage(participants, latest, "player-1", "SCORE", 2_300);
  assert.deepEqual(playerView.slice(0, 2).map(({ live }) => [live.score, live.gap]), [[160, 0], [100, -20]]);
  const hostView = buildEventLiveScoreStage(participants, latest, "host", "SCORE", 2_300);
  assert.equal(hostView[1]?.live.gap, -60);
  const later = applyEventLiveScores(active, latest, { ...snapshot, server_time_ms: 19_999, entries }, 10_299);
  assert.equal(buildEventLiveScoreStage(participants, later, "player-1", "SCORE", 10_299)[0]?.live.state, "live");
  const expired = buildEventLiveScoreStage(participants, later, "player-1", "SCORE", 10_300);
  assert.deepEqual(expired.map(({ live }) => [live.state, live.score]), [
    ["finished-pending", 75], ["confirmed", 70], ["stale", null], ["stale", null],
  ]);
});

for (const active of [false, true]) {
  test(`a submitted player keeps their ${active ? "live" : "finished-pending"} score and rank until the confirmed aggregate arrives`, () => {
    const participants = [participant(1, { round_status: "PENDING" }), participant(2, { round_status: "PENDING" }),
      participant(3, { round_status: "SUBMITTED" })];
    const playing = {
      ...baseSnapshot, phase: "PLAYING", round_phase: "ACTIVE", participants,
      current_eligible_player_ids: participants.map(player => player.player_id),
      current_playing_player_ids: participants.map(player => player.player_id),
    } satisfies EventRoomSnapshot;
    const lastReading = { player_id: "player-1", elapsed_ms: 2_000, ex_score: 140, bp: 2, active, valid: true, updated_at_ms: 10_000 };
    const rival = { ...lastReading, player_id: "player-2", ex_score: 120, active: false };
    const aggregate = {
      round_id: "round-1", generation: 1, server_time_ms: 10_000, entries: [lastReading, rival],
    } satisfies EventLiveScoreSnapshotPayload;
    const readings = applyEventLiveScores(playing, new Map(), aggregate, 300);
    const before = buildEventLiveScoreStage(participants, readings, "host", "SCORE", 300);
    assert.equal(before[0]?.player.player_id, "player-1");
    assert.equal(before[0]?.live.state, active ? "live" : "finished-pending");
    assert.equal(before[0]?.live.rank, 1);

    const submitted = { ...playing, participants: [participant(1, { round_status: "SUBMITTED" }), ...participants.slice(1)] } satisfies EventRoomSnapshot;
    const pending = buildEventLiveScoreStage(submitted.participants, readings, "host", "SCORE", 301);
    assert.equal(pending[0]?.player.player_id, "player-1");
    assert.deepEqual([pending[0]?.live.state, pending[0]?.live.score, pending[0]?.live.rank], ["confirmed", 140, 1]);
    const missing = pending.find(({ player }) => player.player_id === "player-3")?.live;
    assert.deepEqual([missing?.score, missing?.rank], [null, null]);

    const afterExpiry = buildEventLiveScoreStage(submitted.participants, readings, "host", "SCORE", 300 + EVENT_LIVE_SCORE_EXPIRY_MS);
    assert.equal(afterExpiry.find(({ player }) => player.player_id === "player-1")?.live.score, active ? null : 140);

    const confirmed = applyEventLiveScores(submitted, readings, {
      ...aggregate, server_time_ms: 12_000,
      entries: [{ ...lastReading, ex_score: 95, active: false, confirmed: true, updated_at_ms: 12_000 }, rival],
    }, 2_300);
    const final = buildEventLiveScoreStage(submitted.participants, confirmed, "host", "SCORE", 2_300);
    assert.equal(final[1]?.player.player_id, "player-1");
    assert.deepEqual([final[1]?.live.state, final[1]?.live.score, final[1]?.live.rank], ["confirmed", 95, 2]);
  });
}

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
