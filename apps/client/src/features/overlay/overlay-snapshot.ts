import {
  ARENA_POINT_RANK_1, ARENA_POINT_RANK_2, BPL4_ROUNDS, BPL_ROUNDS,
  type EventRoomPhase, type Mode, type RoomState, type WinMetric,
  type ExpectedKey, type FrozenRoundDisplay,
} from "@infinitas/shared";
import type { EventRoomStoreState } from "../../stores/event-room-store";
import type { RoomStoreState } from "../../stores/room-store";
import type { Locale } from "../../i18n/locale";
import { buildEventLiveScoreStage } from "../event/event-live-score-stage";
import { buildLiveScoreStage } from "../room/live-score-stage";
import { getDifficultyShortLabel } from "../room/presentation-shared";

export type OverlayRoomMode = Mode | "HOST_EVENT";
export type OverlayRule = "EX_SCORE" | "MISS_COUNT";
export type OverlayPhase = "IDLE" | "LOBBY" | "SELECTING" | "PLAYING" | "RESULT" | "FINAL";

export interface OverlayPlayer {
  id: string;
  name: string;
  isSelf: boolean;
  totalRank: number;
  totalPoints: number;
  trackRank: number | null;
  trackMetricValue: number | null;
  trackMetricDiff: number | null;
  trackProgressRatio: number;
}

export interface OverlaySnapshot {
  version: 1;
  updatedAt: number;
  locale?: Locale;
  active: boolean;
  roomMode: OverlayRoomMode;
  rule: OverlayRule;
  phase: OverlayPhase;
  round: { current: number | null; total: number | null; label?: string };
  track: { title: string; difficulty: string; level: number; pickedByPlayerId?: string; pickedByName?: string } | null;
  live: { enabled: boolean; spoilerProtected: boolean; shutterHeld: boolean; referencePlayerId?: string };
  players: OverlayPlayer[];
}

type OverlayBody = Omit<OverlaySnapshot, "version" | "updatedAt">;
type OverlayMember = Pick<OverlayPlayer, "id" | "name">;
type Score = number | null;
type TrackScore = { value: Score; ratio?: number; selfDiff?: number };
type NormalRoom = Pick<RoomStoreState, "snapshot" | "connectionPlayerId" | "connectionStatus" |
  "resultReady" | "endedRoundIndices" | "roundConfirmations" | "liveScoreTimelines">;
type EventRoom = Pick<EventRoomStoreState, "snapshot" | "connectionStatus" | "playerId" |
  "resultRounds" | "resultsSyncComplete" | "liveScores">;
export type OverlayRoom =
  | { kind: "normal"; state: NormalRoom }
  | { kind: "event"; state: EventRoom }
  | null;

const phases = {
  LOBBY: "LOBBY",
  PICKING: "SELECTING",
  PLAYING: "PLAYING",
  RESULT: "RESULT",
  CLOSED: "FINAL",
} as const satisfies Record<RoomState | EventRoomPhase, OverlayPhase>;

const noLive = { enabled: false, spoilerProtected: false, shutterHeld: false };

function ruleOf(metric: WinMetric): OverlayRule {
  return metric === "SCORE" ? "EX_SCORE" : "MISS_COUNT";
}

function ranking(values: ReadonlyMap<string, number>, ascending = false): Map<string, number> {
  const ordered = [...values].sort(([, left], [, right]) => ascending ? left - right : right - left);
  const ranks = new Map<string, number>();
  let lastScore: number | undefined;
  let rank = 0;
  ordered.forEach(([id, score], index) => {
    if (lastScore !== score) rank = index + 1;
    lastScore = score;
    ranks.set(id, rank);
  });
  return ranks;
}

function trackOf(display: FrozenRoundDisplay, key: ExpectedKey, picker?: OverlayMember): OverlaySnapshot["track"] {
  const short = getDifficultyShortLabel(key.difficulty);
  if (display.level === null || short === "-") return null;
  return {
    title: display.title,
    difficulty: `${key.play_style}${short}`,
    level: display.level,
    ...(picker ? { pickedByPlayerId: picker.id, pickedByName: picker.name } : {}),
  };
}

function axes(
  members: OverlayMember[],
  selfId: string | null,
  rule: OverlayRule,
  totals: ReadonlyMap<string, number>,
  scores: ReadonlyMap<string, TrackScore>,
) {
  const overallRanks = ranking(new Map(members.map(({ id }) => [id, totals.get(id) ?? 0])));
  const values = new Map([...scores].flatMap(([id, { value }]) => value === null ? [] : [[id, value] as const]));
  const trackRanks = ranking(values, rule === "MISS_COUNT");
  const reference = selfId !== null && values.has(selfId) ? selfId : [...trackRanks.keys()][0];
  const referenceValue = reference === undefined ? undefined : values.get(reference);
  const max = Math.max(1, ...values.values());
  return {
    reference,
    players: members.map(({ id, name }): OverlayPlayer => {
      const score = scores.get(id);
      const value = score?.value ?? null;
      const ratio = value === null ? 0 : score?.ratio ?? (rule === "EX_SCORE" ? value / max : 1 - value / (max * 1.15));
      return {
        id, name, isSelf: id === selfId,
        totalRank: overallRanks.get(id) ?? 1,
        totalPoints: totals.get(id) ?? 0,
        trackRank: trackRanks.get(id) ?? null,
        trackMetricValue: value,
        trackMetricDiff: value === null || referenceValue === undefined ? null
          : (reference === selfId ? score?.selfDiff : undefined) ?? value - referenceValue,
        trackProgressRatio: Math.max(0, Math.min(1, ratio)),
      };
    }),
  };
}

function normalSnapshot(state: NormalRoom, now: number): OverlayBody | null {
  const { snapshot } = state;
  if (!snapshot || (state.connectionStatus !== "CONNECTED" &&
      !(state.connectionStatus === "CLOSED" && snapshot.room_state === "CLOSED"))) return null;
  const { mode, win_metric: metric } = snapshot.settings;
  const rule = ruleOf(metric);
  const round = snapshot.current_round;
  const index = round?.round_index;
  const matchingResult = state.resultReady &&
    (snapshot.current_match_id === state.resultReady.summary.match_id ||
      (snapshot.current_match_id === undefined && (snapshot.room_state === "RESULT" || snapshot.room_state === "CLOSED")))
    ? state.resultReady : null;
  const ended = index !== undefined && state.endedRoundIndices.includes(index);
  const phase = snapshot.room_state === "RESULT" && (matchingResult || snapshot.result_ready) ? "FINAL"
    : snapshot.room_state === "PLAYING" && ended ? "RESULT" : phases[snapshot.room_state];
  const members = snapshot.players.map(({ player_id: id, display_name: name }) => ({ id, name }));
  const total = matchingResult?.summary.total_rounds || snapshot.frozen_rounds.length ||
    (mode === "ARENA" ? snapshot.players.length : mode === "BPL4" ? BPL4_ROUNDS : BPL_ROUNDS);
  const current = index === undefined ? phase === "FINAL" ? matchingResult?.summary.completed_rounds ?? 0 : 0 : index + 1;
  const chart = phase === "PLAYING" || phase === "RESULT"
    ? snapshot.frozen_rounds.find(item => item.round_index === index) : undefined;
  const picks = [...snapshot.picks].sort((left, right) =>
    Date.parse(left.accepted_at) - Date.parse(right.accepted_at));
  const pickerId = index === undefined ? undefined : picks[index]?.player_id;
  const totals = new Map<string, number>();
  if (matchingResult) {
    // BPL's display awards a point to both players for a tied stage. The final
    // summary counts wins, so the completed ties are added separately.
    const tiedStages = mode === "ARENA" ? 0 : matchingResult.per_round.rounds.filter(({ results }) =>
      results.length === 2 && results[0]?.metric_value != null && results[0].metric_value === results[1]?.metric_value).length;
    for (const player of matchingResult.per_player.players) {
      totals.set(player.player_id, "total_points" in player ? player.total_points : player.round_wins + tiedStages);
      if (!members.some(({ id }) => id === player.player_id)) {
        members.push({ id: player.player_id, name: player.display_name });
      }
    }
  } else if (phase !== "LOBBY" && phase !== "SELECTING") {
    // Until the authoritative summary arrives, only completed rounds contribute to the total.
    for (const finished of new Set(state.endedRoundIndices)) {
      const confirmations = finished === index ? round?.confirmed ?? [] : [];
      const results = new Map([...confirmations, ...state.roundConfirmations[finished] ?? []]
        .map(({ player_id, metric_value }) => [player_id, metric_value]));
      const ranks = ranking(results, rule === "MISS_COUNT");
      for (const [id, rank] of ranks) {
        const points = mode === "ARENA" ? rank === 1 ? ARENA_POINT_RANK_1 : rank === 2 ? ARENA_POINT_RANK_2 : 0
          : ranks.size === 2 && rank === 1 ? 1 : 0;
        totals.set(id, (totals.get(id) ?? 0) + points);
      }
    }
  }

  const scores = new Map<string, TrackScore>();
  let shutterHeld = false;
  if (round && (phase === "PLAYING" || phase === "RESULT")) {
    const confirmations = [...new Map([...round.confirmed, ...state.roundConfirmations[round.round_index] ?? []]
      .map(entry => [entry.player_id, entry])).values()];
    const stage = buildLiveScoreStage(snapshot.players, confirmations,
      phase === "PLAYING" ? state.liveScoreTimelines : new Map(), phase === "PLAYING" ? state.connectionPlayerId : null,
      metric, null, now);
    for (const column of stage.columns) {
      scores.set(column.id, {
        value: column.score, ratio: column.height,
        ...(column.comparison ? { selfDiff: -column.comparison.delta } : {}),
      });
    }
    shutterHeld = stage.columns.some(column => column.score !== null && column.state === "finished-pending");
  }
  const { players, reference } = axes(members, state.connectionPlayerId, rule, totals, scores);
  return {
    active: true, roomMode: mode, rule, phase,
    round: { current, total, ...(current > 0 ? { label: `${mode === "ARENA" ? "ROUND" : "STAGE"} ${current} / ${total}` } : {}) },
    track: chart ? trackOf(chart.display, chart.expected_key, members.find(member => member.id === pickerId)) : null,
    live: { enabled: phase === "PLAYING", spoilerProtected: false, shutterHeld, ...(reference ? { referencePlayerId: reference } : {}) },
    players,
  };
}

function eventSnapshot(state: EventRoom, now: number): OverlayBody | null {
  const { snapshot } = state;
  if (!snapshot || state.connectionStatus !== "CONNECTED") return null;
  const metric = snapshot.settings.win_metric;
  const rule = ruleOf(metric);
  const phase = snapshot.phase === "RESULT" ? "FINAL"
    : snapshot.phase === "PLAYING" && snapshot.round_phase === "RESULT" ? "RESULT" : phases[snapshot.phase];
  const participants = snapshot.participants.filter(player => snapshot.host.plays || player.player_id !== snapshot.host.player_id);
  const members = participants.map(({ player_id: id, display_name: name }) => ({ id, name }));
  const totals = new Map((snapshot.overall_results ?? []).map(entry => [entry.player_id, entry.total_points]));
  for (const { player_id: id, display_name: name } of snapshot.overall_results ?? []) {
    if (!members.some(member => member.id === id)) members.push({ id, name });
  }
  const finalized = snapshot.latest_result && snapshot.latest_result.invalidated_at === null ? snapshot.latest_result : null;
  // The latest result can arrive before the history it belongs to.
  const completedRounds = state.resultsSyncComplete ? state.resultRounds.length : null;
  let current: number | null = null;
  if (phase === "LOBBY") current = 0;
  else if (completedRounds !== null) {
    current = completedRounds + (phase === "RESULT" || phase === "FINAL" ? 0 : 1);
  }
  const total = phase === "FINAL" ? completedRounds : null;
  const selfId = state.playerId !== null && snapshot.current_playing_player_ids.includes(state.playerId) ? state.playerId : null;
  const enabled = phase === "PLAYING" && snapshot.round_phase === "ACTIVE";
  const stage = enabled ? buildEventLiveScoreStage(participants, state.liveScores, selfId, metric, now) : [];
  const spoilerProtected = stage.some(({ player, live }) =>
    player.player_id === selfId && player.round_status === "PENDING" && live.state === "waiting");
  const shutterHeld = stage.some(({ live }) => live.score !== null && live.state === "finished-pending");
  const scores = new Map<string, TrackScore>();
  for (const { player, live } of stage) scores.set(player.player_id, { value: live.score, ratio: live.fill ?? 0 });
  if (phase === "RESULT" && finalized) {
    for (const entry of finalized.results) {
      if (entry.status === "SUBMITTED") scores.set(entry.player_id, { value: entry.metric_value });
    }
  }
  const { players, reference } = axes(members, state.playerId, rule, totals, scores);
  const chart = phase === "RESULT" ? finalized?.chart : phase === "PLAYING" ? snapshot.selected_chart : null;
  return {
    active: true, roomMode: "HOST_EVENT", rule, phase,
    round: {
      current, total,
      ...(current !== null && current > 0 ? { label: `TRACK ${current}${total === null ? "" : ` / ${total}`}` } : {}),
    },
    track: chart ? trackOf(chart.display, chart.expected_key) : null,
    live: { enabled, spoilerProtected, shutterHeld, ...(reference ? { referencePlayerId: reference } : {}) },
    players,
  };
}

export function selectOverlaySnapshot(room: OverlayRoom, updatedAt: number, liveNow: number): OverlaySnapshot {
  const current = room?.kind === "normal" ? normalSnapshot(room.state, liveNow)
    : room?.kind === "event" ? eventSnapshot(room.state, liveNow) : null;
  return {
    version: 1, updatedAt,
    ...(current ?? {
      active: false, roomMode: "ARENA", rule: "EX_SCORE", phase: "IDLE",
      round: { current: 0, total: 0 }, track: null, live: { ...noLive }, players: [],
    }),
  };
}
