import type { EventOverallResultEntry, EventRoundResult, EventRoundResultEntry } from "@infinitas/shared";
import { ListOrdered, Trophy } from "lucide-react";
import { useState } from "react";
import { clientRankingRows, eventAbsenceReasonLabel, eventChartLabel } from "./event-presentation";

interface Standing {
  playerId: string;
  name: string;
  rank: number | null;
  metric?: string;
  points?: number;
  absence?: string;
}

const rankLabel = (rank: number | null) => rank === null ? "欠場" : `${rank}位`;

function rankColor(rank: number | null) {
  if (rank === 1) return "text-amber-300";
  if (rank === 2) return "text-zinc-200";
  if (rank === 3) return "text-orange-300";
  return "text-zinc-400";
}

function ResultName({ entry, selfPlayerId }: { entry: Standing; selfPlayerId: string | null }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <b className="min-w-0 break-words [overflow-wrap:anywhere]">{entry.name}</b>
      {entry.playerId === selfPlayerId ? <span className="text-xs font-bold text-cyan-300">あなた</span> : null}
      {entry.absence ? <span className="rounded bg-amber-400/10 px-1.5 py-0.5 text-xs text-amber-200">{entry.absence}</span> : null}
    </span>
  );
}

function ResultHighlights({ entries, selfPlayerId }: { entries: Standing[]; selfPlayerId: string | null }) {
  const highlights = entries.filter((entry) => (entry.rank !== null && entry.rank <= 3) || entry.playerId === selfPlayerId);
  if (highlights.length === 0) return null;

  return (
    <div className="mb-4 grid grid-cols-2 gap-2 xl:grid-cols-4" aria-label="注目順位">
      {highlights.map((entry) => (
        <article key={entry.playerId} className={`min-w-0 space-y-1.5 rounded-xl border px-3 py-2.5 ${entry.rank === 1 ? "event-rank-winner border-amber-400/35 bg-amber-400/[0.08]" : "border-white/10 bg-[#1a1a1e]"}`}>
          <strong className={`flex items-center gap-1.5 text-lg font-black tabular-nums ${rankColor(entry.rank)}`}>
            {entry.rank === 1 ? <Trophy size={16} aria-hidden="true" /> : null}{rankLabel(entry.rank)}
          </strong>
          <ResultName entry={entry} selfPlayerId={selfPlayerId} />
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm tabular-nums text-zinc-300">
            {entry.metric ? <span>{entry.metric}</span> : null}
            {entry.points !== undefined ? <span className="font-black text-cyan-200">{entry.points}pt</span> : null}
          </div>
        </article>
      ))}
    </div>
  );
}

function ResultRows({ entries, selfPlayerId, metricLabel, showPoints }: { entries: Standing[]; selfPlayerId: string | null; metricLabel?: string; showPoints: boolean }) {
  const columns = metricLabel && showPoints ? "sm:grid-cols-[60px_minmax(0,1fr)_150px_80px]"
    : metricLabel ? "sm:grid-cols-[60px_minmax(0,1fr)_150px]"
    : "sm:grid-cols-[60px_minmax(0,1fr)_80px]";
  const rowClass = `grid min-w-0 grid-cols-[52px_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1 px-3 py-2 ${columns}`;
  return (
    <div className="event-result-table" role="table" aria-label="順位表">
      <div className={`${rowClass} rounded-t-lg bg-white/[0.06] text-xs font-bold text-zinc-400`} role="row">
        <span role="columnheader">順位</span><span role="columnheader">DJ NAME</span>
        {metricLabel ? <span role="columnheader" className="sr-only sm:not-sr-only sm:text-right">{metricLabel}</span> : null}
        {showPoints ? <span role="columnheader" className="sr-only sm:not-sr-only sm:text-right">ポイント</span> : null}
      </div>
      {entries.map((entry) => (
        <div key={entry.playerId} className={`event-result-row ${rowClass} border-b border-white/10 text-sm tabular-nums ${entry.rank === 1 ? "bg-amber-400/[0.06]" : entry.playerId === selfPlayerId ? "bg-cyan-400/10" : "bg-[#1a1a1e]"}`} role="row">
          <strong role="cell" className={rankColor(entry.rank)}>{rankLabel(entry.rank)}</strong>
          <span role="cell" className="min-w-0"><ResultName entry={entry} selfPlayerId={selfPlayerId} /></span>
          {metricLabel ? <span role="cell" className="col-start-2 text-xs text-zinc-300 sm:col-start-auto sm:text-right sm:text-sm">{entry.metric}</span> : null}
          {showPoints ? <span role="cell" className="col-start-2 font-bold text-cyan-200 sm:col-start-auto sm:text-right">{entry.points}pt</span> : null}
        </div>
      ))}
    </div>
  );
}

function roundStandings(entries: EventRoundResultEntry[], metricLabel: string, isTournament: boolean): Standing[] {
  return entries.map((entry) => ({
    playerId: entry.player_id,
    name: entry.display_name,
    rank: entry.rank,
    metric: `${metricLabel} ${entry.metric_value}`,
    ...(isTournament ? { points: entry.tournament_points ?? 0 } : {}),
    ...(entry.absence_reason ? { absence: eventAbsenceReasonLabel(entry.absence_reason) } : {}),
  }));
}

export function EventRoundResults({ entries, metricLabel, isTournament, selfPlayerId, showAllInitially = false, showHighlights = true }: {
  entries: EventRoundResultEntry[];
  metricLabel: string;
  isTournament: boolean;
  selfPlayerId: string | null;
  showAllInitially?: boolean;
  showHighlights?: boolean;
}) {
  const [showAll, setShowAll] = useState(showAllInitially);
  const nearby = selfPlayerId && !showAllInitially ? clientRankingRows(entries, selfPlayerId) : entries;
  if (entries.length === 0) return <p className="text-sm text-zinc-400">確定した曲はありません。</p>;
  return (
    <div>
      {showHighlights ? <ResultHighlights entries={roundStandings(entries, metricLabel, isTournament)} selfPlayerId={selfPlayerId} /> : null}
      <ResultRows entries={roundStandings(showAll ? entries : nearby, metricLabel, isTournament)} selfPlayerId={selfPlayerId} metricLabel={metricLabel} showPoints={isTournament} />
      {nearby.length < entries.length ? (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 px-3 text-sm font-bold text-cyan-200 hover:bg-white/5">
          <ListOrdered size={16} aria-hidden="true" />{showAll ? "自分の周辺に戻す" : "全順位を見る"}
        </button>
      ) : null}
    </div>
  );
}

export function EventRoundsReview({ rounds, metricLabel, isTournament, selfPlayerId, showHighlights = false, showAllInitially = true }: {
  rounds: EventRoundResult[];
  metricLabel: string;
  isTournament: boolean;
  selfPlayerId: string | null;
  showHighlights?: boolean;
  showAllInitially?: boolean;
}) {
  if (rounds.length === 0) return <p className="text-sm text-zinc-400">確定した曲はありません。</p>;
  return (
    <div className="space-y-4">
      {rounds.map((round, index) => (
        <section key={round.round_id} className="min-w-0 rounded-xl border border-white/10 px-3 py-3">
          <h3 className="mb-3 break-words font-black">
            第{index + 1}曲 {eventChartLabel(round.chart)}
            {round.invalidated_at ? <span className="ml-2 inline-block rounded bg-amber-400/10 px-1.5 py-0.5 text-xs text-amber-200">無効</span> : null}
          </h3>
          <EventRoundResults entries={round.results} metricLabel={metricLabel} isTournament={isTournament} selfPlayerId={selfPlayerId} showAllInitially={showAllInitially} showHighlights={showHighlights} />
        </section>
      ))}
    </div>
  );
}

export function EventOverallResults({ entries, selfPlayerId, showHighlights = false }: { entries: EventOverallResultEntry[]; selfPlayerId: string | null; showHighlights?: boolean }) {
  if (entries.length === 0) return <p className="text-sm text-zinc-400">確定済み曲の総合結果はありません。</p>;
  const standings = entries.map((entry) => ({ playerId: entry.player_id, name: entry.display_name, rank: entry.rank, points: entry.total_points }));
  return (
    <>
      {showHighlights ? <ResultHighlights entries={standings} selfPlayerId={selfPlayerId} /> : null}
      <ResultRows entries={standings} selfPlayerId={selfPlayerId} showPoints />
    </>
  );
}
