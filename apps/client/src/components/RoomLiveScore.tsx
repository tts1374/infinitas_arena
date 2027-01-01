import { useText } from "../i18n";
import { skipReasonKey } from "../i18n/notices";
import type { CSSProperties } from "react";
import type { RoomPlayerSnapshot } from "@infinitas/shared";
import { buildLiveScoreStage } from "../features/room/live-score-stage";
import { getActiveParticipationMode } from "../services/participation-mode";
import { useRoomStore } from "../stores/room-store";
import { RoomSkipButton } from "./RoomSkipButton";

const rankLabels = ["1ST", "2ND", "3RD", "4TH"];
const colors = ["blue", "red", "yellow", "green"];
const djLevelRulers = [
  { offset: 0, label: "MAX" },
  { offset: 1 / 9, label: "AAA" },
  { offset: 2 / 9, label: "AA" },
  { offset: 3 / 9, label: "A" },
  { offset: 1, label: null },
];

function formatDelta(value: number, isBp: boolean): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : ""}${rounded}${isBp ? " BP" : ""}`;
}

interface RoomLiveScoreProps {
  players: readonly RoomPlayerSnapshot[];
  selfId: string | null;
  isBpl: boolean;
  chartNotes: number | null;
  onSkip: () => void;
}

export function RoomLiveScore({ players, selfId, isBpl, chartNotes, onSkip }: RoomLiveScoreProps) {
  const state = useRoomStore((current) => current);
  const round = state.snapshot?.current_round;
  if (!round || state.snapshot?.room_state !== "PLAYING" || getActiveParticipationMode() === "HOST_EVENT") return null;
  const connectedPlayers = state.connectionStatus === "CONNECTED" ? players
    : players.map((player) => ({ ...player, connected: false }));
  const stage = buildLiveScoreStage(connectedPlayers, [...round.confirmed, ...(state.roundConfirmations[round.round_index] ?? [])],
    state.liveScoreTimelines, selfId, state.snapshot.settings.win_metric, chartNotes, performance.now());
  return <RoomLiveScoreGraph stage={stage} isBpl={isBpl} onSkip={onSkip} />;
}

export function RoomLiveScoreGraph({ stage, isBpl, onSkip }: {
  stage: ReturnType<typeof buildLiveScoreStage>;
  isBpl: boolean;
  onSkip: () => void;
}) {
  const t = useText();
  const { columns, isBp, ceiling, hasTheoreticalMaximum } = stage;
  const showVersus = isBpl && columns.length === 2;
  const self = columns.find((column) => column.isSelf);
  const opponent = showVersus ? columns.find((column) => !column.isSelf) : undefined;
  const centerDiff = opponent?.comparison;
  const metricLabel = isBp ? "BP" : "EX SCORE";
  const formatScore = (score: number | null) => score?.toLocaleString("ja-JP") ?? "----";
  const rulers = hasTheoreticalMaximum ? djLevelRulers : [0, 1, 2, 3].map((line) => ({
    offset: line / 3,
    label: isBp ? `${Math.round(line * ceiling / 3)} BP`
      : line === 0 ? metricLabel
        : line === 3 ? null : Math.round((3 - line) * ceiling / 3).toLocaleString("ja-JP"),
  }));

  return (
    <section className={`room-live-score${showVersus ? " room-live-score--versus" : ""}`}
      aria-label={t("liveScore.title", { metric: metricLabel })} style={{ "--live-lanes": columns.length } as CSSProperties}>
      {showVersus && (
        <div className="room-live-versus" aria-hidden="true">
          <div className="room-live-versus-side" data-color="blue">
            <span>1P</span><strong>{columns[0]?.name}</strong><b>{formatScore(columns[0]?.score ?? null)}</b>
          </div>
          <span className="room-live-versus-mark">VS</span>
          <div className="room-live-versus-side" data-color="red">
            <span>2P</span><strong>{columns[1]?.name}</strong><b>{formatScore(columns[1]?.score ?? null)}</b>
          </div>
        </div>
      )}
      <div className={`room-live-plot${hasTheoreticalMaximum ? " room-live-plot--dj-levels" : ""}`}>
        <div className="room-live-rulers" aria-hidden="true">
          {rulers.map(({ offset, label }) => (
            <div className="room-live-ruler" key={offset} style={{ top: `${offset * 100}%` }}>
              <span>{label}</span>
            </div>
          ))}
        </div>
        <div className="room-live-lanes">
          {columns.map((column) => {
            const { id, index, name, isSelf, state: status, score } = column;
            const delayMs = column.comparison?.delayMs ?? 0;
            const showDelay = status === "live" && self?.state === "live" && Math.abs(delayMs) >= 1500;
            const allowSkip = isSelf && status !== "confirmed" && status !== "skipped" && status !== "timed-out";
            const hideBar = score === null && (status === "live" || status === "finished-pending" || status === "confirmed");
            const badge = status === "confirmed" ? t("liveScore.confirmed")
              : status === "finished-pending" || status === "waiting-for-result" ? t("liveScore.pending")
                : status === "waiting-for-start" ? t("liveScore.waiting")
                  : status === "skipped" ? t("match.skipped") : status === "timed-out" ? t("match.timedOut")
                    : hideBar ? t("liveScore.playing") : null;
            return (
              <div className="room-live-lane" data-color={colors[index]} data-score-state={status}
                data-player-id={id} key={id}
                style={{ "--live-height": `${score === null && !hideBar ? 27 : column.height * 100}%` } as CSSProperties}>
                <div className="room-live-track">
                  <div className="room-live-readout">
                    {column.rank && <span className="room-live-rank" data-rank={column.rank}>{rankLabels[column.rank - 1]}</span>}
                    {column.comparison && !showVersus && (
                      <span className="room-live-delta" data-direction={Math.sign(column.comparison.advantageDelta)}>
                        {formatDelta(column.comparison.delta, isBp)}
                      </span>
                    )}
                    <span className="room-live-value">{formatScore(score)}{isBp && score !== null && <small> BP</small>}</span>
                  </div>
                  <div className="room-live-bar" aria-hidden="true" hidden={hideBar} />
                  {badge && (
                    <span className="room-live-status" title={column.skipReason ? t(skipReasonKey(column.skipReason)) : undefined}>
                      {badge}
                    </span>
                  )}
                </div>
                <div className="room-live-pedestal">
                  <div className="room-live-nameplate" title={name}>
                    <span>{name}</span>{isSelf && <b>{t("event.self")}</b>}
                  </div>
                  <div className="room-live-actions">
                    {allowSkip && <RoomSkipButton onSkip={onSkip} />}
                    {showDelay && <span className="room-live-delay">{t(delayMs > 0 ? "liveScore.behind" : "liveScore.ahead", { seconds: Math.round(Math.abs(delayMs) / 1_000) })}</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {centerDiff && (
          <div className="room-live-center">
            <span className="room-live-delta" data-direction={Math.sign(centerDiff.advantageDelta)}>
              {formatDelta(centerDiff.delta, isBp)}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
