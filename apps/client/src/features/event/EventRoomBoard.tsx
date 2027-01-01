import { translate, useText } from "../../i18n";
import type { EventOverallResultEntry, EventRoundResult, WinMetric } from "@infinitas/shared";
import type { ReactNode } from "react";
import { liveBpCeiling } from "../room/live-score-stage";
import { BoardGrid, BoardPointsRow, BoardRank, BoardWideBar } from "./EventBoard";
import { eventLiveGap, eventLiveStatusLabel, eventLiveTime, type EventLiveCardScore } from "./event-live-score-stage";
import { eventAbsenceReasonLabel } from "./event-presentation";

type ScoreStatus = EventLiveCardScore["state"];
type RenderAction = (id: string) => ReactNode;

export function eventTrackHeading(metric: string, meta: string) {
  return <p className="event-board-column-heading" aria-hidden="true"><span>{translate("event.rankAndName")}</span><span>{metric}  {translate("event.leaderGap")} {meta}</span></p>;
}

function Name({ name, self }: { name: string; self: boolean }) {
  const t = useText();
  return <>
    <span className="truncate" title={name}>{name}</span>
    {self && <span className="event-board-you" aria-label={t("event.self")}>{t("event.self")}</span>}
  </>;
}

function EventBoardStatus({ status, detail }: { status: ScoreStatus; detail?: string }) {
  const t = useText();
  return <span className="event-board-status" data-status={status} title={detail}>
    {detail === t("event.missedDeadline") ? t("event.notSubmitted") : detail === t("event.notPresentAtStart") ? t("event.notPresentShort") : status === "live" || status === "skipped" ? eventLiveStatusLabel[status] : t(eventLiveStatusLabel[status])}
  </span>;
}

export function EventRoomTrackRow({ name, self, score, bp, action, meta, statusDetail }: {
  name: string;
  self: boolean;
  score: EventLiveCardScore;
  bp: boolean;
  action?: ReactNode;
  meta?: ReactNode;
  statusDetail?: string;
}) {
  const t = useText();
  const { rank, state, gap, fill, elapsedMs, scoreConfirmed } = score;
  const metaText = scoreConfirmed ? t("event.confirmed") : elapsedMs !== null ? eventLiveTime(elapsedMs) : "—";
  return <article className="board-event-card" data-rank={rank} data-live-state={state} data-self={self}>
    <div className="event-board-track-top" data-action={Boolean(action)}>
      <BoardRank rank={rank} label={rank === null ? t("event.unranked") : t("event.rank", { rank })} />
      <h3 className="board-event-name"><Name name={name} self={self} /></h3>
      <EventBoardStatus status={state} {...(statusDetail ? { detail: statusDetail } : {})} />
      <span className="event-board-value mono" data-missing={score.score === null}>
        {score.score === null ? "—" : <>{score.score.toLocaleString("en-US")}{bp && <small> BP</small>}</>}
      </span>
      <span className="event-board-gap mono" data-top={rank === 1} data-zero={gap === null || gap === 0}>
        {gap === null ? "—" : eventLiveGap(gap, rank ?? undefined)}
      </span>
      {action}
    </div>
    <div className="event-board-track-bottom">
      <BoardWideBar fill={fill} />
      <span className="event-board-time mono" data-confirmed={scoreConfirmed}>{meta ?? metaText}</span>
    </div>
  </article>;
}

export function EventRoundBoard({ result, overall, selfId, metric, renderAction }: {
  result: EventRoundResult | null;
  overall: readonly EventOverallResultEntry[] | undefined;
  selfId: string | null;
  metric: WinMetric;
  renderAction: RenderAction;
}) {
  const t = useText();
  if (!result?.results.length) return <p className="text-sm text-zinc-400">{t("event.noConfirmedSongs")}</p>;
  const pointsById = overall ? new Map(overall.map(entry => [entry.player_id, entry.total_points])) : null;
  const values = result.results.flatMap(entry => entry.status === "SUBMITTED" ? [entry.metric_value] : []);
  const bp = metric === "MISSCOUNT";
  const leader = values.length ? (bp ? Math.min(...values) : Math.max(...values)) : 0;
  const ceiling = bp ? liveBpCeiling(Math.max(0, ...values)) : Math.max(1, leader);
  return <div className="event-board-app" aria-label={t("event.scoresAndPoints")}>
    <BoardGrid entries={result.results} columnHeading={eventTrackHeading(bp ? "BP" : "EX SCORE", overall ? "TOTAL PT" : t("event.submission"))} renderRow={entry => {
      const confirmed = entry.status === "SUBMITTED";
      return <EventRoomTrackRow key={entry.player_id} name={entry.display_name} self={entry.player_id === selfId}
        bp={bp} action={renderAction(entry.player_id)}
        meta={pointsById && <span className="board-point-chip">TOT {pointsById.get(entry.player_id) ?? 0}pt</span>}
        {...(entry.absence_reason ? { statusDetail: eventAbsenceReasonLabel(entry.absence_reason) } : {})}
        score={{
          state: confirmed ? "confirmed" : entry.absence_reason === "SKIP" ? "skipped" : entry.absence_reason === "KICKED" ? "kicked" : "absent",
          rank: entry.rank,
          score: confirmed ? entry.metric_value : null,
          gap: confirmed ? entry.metric_value - leader : null,
          fill: confirmed ? bp ? 1 - entry.metric_value / ceiling : entry.metric_value / ceiling : null,
          elapsedMs: null, scoreConfirmed: confirmed,
        }} />;
    }} />
  </div>;
}

export function EventTotalBoard({ entries, selfId, highlight, renderAction, statusFor }: {
  entries: readonly EventOverallResultEntry[];
  selfId: string | null;
  highlight?: boolean;
  renderAction: RenderAction;
  statusFor: (id: string) => ScoreStatus | undefined;
}) {
  const t = useText();
  if (!entries.length) return <p className="text-sm text-zinc-400">{t("event.noOverallResults")}</p>;
  return <div className="event-board-app space-y-2" aria-label={t("event.standingsTotal")}>
    {highlight && <div className="event-board-highlights" aria-label={t("event.topStandings")}>
      {entries.slice(0, 3).map(entry => <BoardPointsRow key={entry.player_id} rank={entry.rank}
        name={<Name name={entry.display_name} self={entry.player_id === selfId} />} points={entry.total_points} />)}
    </div>}
    <BoardGrid entries={entries} columnHeading={<p className="event-board-column-heading" aria-hidden="true"><span>{t("event.rankAndName")}</span><span>TOTAL PT</span></p>} renderRow={entry => {
      const status = statusFor(entry.player_id);
      return <BoardPointsRow key={entry.player_id} rank={entry.rank}
        name={<Name name={entry.display_name} self={entry.player_id === selfId} />}
        self={entry.player_id === selfId} points={entry.total_points}
        status={status ? <EventBoardStatus status={status} /> : undefined} action={renderAction(entry.player_id)} />;
    }} />
  </div>;
}
