import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createEmptyStatsArchive, type MatchRecord, type StatsArchive } from "../features/stats/models";
import { statsArchiveService } from "../services/stats-archive";
import { StatsPage } from "./StatsPage";

const recentMatch = {
  match_id: "arena-recent",
  started_at: "2026-05-30T09:00:00.000Z",
  ended_at: "2026-05-30T09:15:00.000Z",
  battle_type: "ARENA",
  play_mode: "SP",
  opponent_count: 3,
  opponent_id: null,
  opponent_name: null,
  is_rated: true,
  is_complete: true,
  match_result: "WIN",
  match_point_total: 17,
  rating_score: 1,
  rating_before: 1500,
  rating_after: 1512,
  rating_delta: 12,
  invalid_reason: null,
  final_rank: 1,
  participant_count: 4,
} satisfies MatchRecord;

function renderStats(archive: StatsArchive) {
  const initial = statsArchiveService.getState();
  statsArchiveService.setState({ ...initial, archive });
  try {
    return renderToStaticMarkup(<StatsPage onNavigateToLobby={() => {}} />);
  } finally {
    statsArchiveService.setState(initial);
  }
}

test("成績の空状態で履歴案内、ロビーへのボタン、安定性の不足状態を表示する", () => {
  const markup = renderStats(createEmptyStatsArchive());

  assert.match(markup, />Battle Statistics<\/h1>/);
  assert.match(markup, />Match History<\/h2>/);
  assert.match(markup, />Stability Analysis<\/h2>/);
  assert.match(markup, />直近10戦を表示</);
  assert.match(markup, />対戦履歴がありません<\/h3>/);
  assert.match(markup, /まだ対戦履歴がありません。ARENA または BPL の対戦を完了すると、ここに表示されます。/);
  assert.match(markup, /<button[^>]*>ロビー一覧へ<\/button>/);
  assert.match(markup, /データなし/);
});

test("対戦記録があればレーティング推移、レート変動、安定性指標を表示する", () => {
  const archive = {
    ...createEmptyStatsArchive(),
    matches: [
      recentMatch,
      {
        ...recentMatch,
        match_id: "arena-previous",
        started_at: "2026-05-30T08:45:00.000Z",
        ended_at: recentMatch.started_at,
        rating_before: 1488,
        rating_after: 1500,
      },
    ],
    play_results: [{
      play_result_id: "play-1",
      played_at: recentMatch.ended_at,
      battle_type: "ARENA",
      play_mode: "SP",
      chart_id: "chart-1",
      chart_title: "Stargaze",
      chart_difficulty: "ANOTHER",
      chart_level: 10,
      my_ex_score: 1800,
      my_bp: 15,
      source_match_id: recentMatch.match_id,
    }],
    personal_bests: [{
      chart_id: "chart-1",
      play_mode: "SP",
      chart_title: "Stargaze",
      chart_difficulty: "ANOTHER",
      chart_level: 10,
      best_ex_score: 2000,
      best_bp: 10,
      best_played_at: recentMatch.started_at,
      source_play_result_id: null,
    }],
  } satisfies StatsArchive;
  const markup = renderStats(archive);

  assert.match(markup, />レーティング推移（直近2戦）</);
  assert.match(markup, /RATING/);
  assert.match(markup, />レート変動</);
  assert.match(markup, />スコア安定度</);
  assert.match(markup, />自己ベスト比（直近20曲平均）</);
  assert.match(markup, />ミス安定度</);
  assert.match(markup, />自己ベストBPとの差（直近平均）</);
  assert.match(markup, />集計対象</);
  assert.match(markup, />1 \/ 1曲</);
  assert.doesNotMatch(markup, /ロビー一覧へ|データなし/);
});
