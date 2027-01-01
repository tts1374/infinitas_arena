import { translate, useText } from "../../i18n";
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

const rankLabel = (rank: number | null) => rank === null ? translate("event.absent") : translate("event.rank", { rank });

function rankColor(rank: number | null) {
  if (rank === 1) return "text-amber-400";
  if (rank === 2) return "text-slate-200";
  if (rank === 3) return "text-orange-400";
  return "text-[#a1a9b8]";
}

function ResultName({ entry, selfPlayerId, highlight = false }: { entry: Standing; selfPlayerId: string | null; highlight?: boolean }) {
  const t = useText();
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
      <b className={`min-w-0 [overflow-wrap:anywhere] ${highlight ? "basis-full text-sm font-black italic" : "font-extrabold"}`}>{entry.name}</b>
      {entry.playerId === selfPlayerId ? <span className="rounded-sm bg-cyan-400/[0.16] px-1.5 py-px text-[10px] font-black text-cyan-300">{t("event.self")}</span> : null}
      {entry.absence ? <span className="rounded-sm bg-amber-400/[0.16] px-1.5 py-px text-[10px] font-bold text-amber-200">{entry.absence}</span> : null}
    </span>
  );
}

function ResultHighlights({ entries, selfPlayerId }: { entries: Standing[]; selfPlayerId: string | null }) {
  const t = useText();
  const highlights = entries.filter((entry) => (entry.rank !== null && entry.rank <= 3) || entry.playerId === selfPlayerId);
  if (highlights.length === 0) return null;
  const sharedWin = highlights.filter((entry) => entry.rank === 1).length > 1;

  return (
    <div className="mb-3.5 grid grid-cols-2 gap-2.5 xl:grid-cols-4" aria-label={t("event.highlightRanks")}>
      {highlights.map((entry) => {
        const self = entry.playerId === selfPlayerId;
        const surface = entry.rank === 1 ? "event-rank-winner border-amber-400/[0.42]"
          : self ? "border-cyan-400/[0.36] bg-[linear-gradient(155deg,#22d3ee26,#1c1f26_65%)]"
          : entry.rank === 2 ? "border-slate-300/[0.26] bg-[linear-gradient(155deg,#cbd5e11a,#1c1f26_60%)]"
          : entry.rank === 3 ? "border-orange-400/30 bg-[linear-gradient(155deg,#fb923c1f,#1c1f26_60%)]"
          : "border-white/[0.07] bg-[#1c1f26]";
        return (
          <article key={entry.playerId} className={`flex min-w-0 flex-col gap-1.5 rounded-[13px] border px-2.5 py-3 sm:px-3.5 ${surface}`}>
            <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono tabular-nums">
              <strong className={`flex items-center gap-1 text-lg/none font-black italic sm:text-xl ${rankColor(entry.rank)}`}>
                {entry.rank === 1 ? <Trophy size={14} aria-hidden="true" className="hidden sm:block" /> : null}{rankLabel(entry.rank)}
              </strong>
              {entry.points !== undefined ? <span className={`rounded-[5px] px-1.5 py-0.5 text-[11px] font-black leading-tight ${entry.rank === 1 ? "bg-amber-400/20 text-amber-200" : "bg-cyan-400/[0.14] text-cyan-300"}`}>{entry.metric !== undefined && entry.points > 0 ? "+" : ""}{entry.points}pt</span> : null}
            </div>
            <ResultName entry={entry} selfPlayerId={selfPlayerId} highlight />
            {entry.metric ? <p className="mt-auto pt-1 font-mono text-[13px] font-extrabold tabular-nums text-[#a1a9b8]">{entry.metric}</p>
              : entry.rank === 1 && sharedWin ? <p className="text-[13px] font-extrabold text-[#a1a9b8]">{t("event.tiedWinners")}</p> : null}
          </article>
        );
      })}
    </div>
  );
}

function ResultRows({ entries, selfPlayerId, metricLabel, showPoints }: { entries: Standing[]; selfPlayerId: string | null; metricLabel?: string; showPoints: boolean }) {
  const t = useText();
  const columns = metricLabel && showPoints ? "sm:grid-cols-[60px_minmax(0,1fr)_150px_80px]"
    : metricLabel ? "sm:grid-cols-[60px_minmax(0,1fr)_150px]"
    : "sm:grid-cols-[60px_minmax(0,1fr)_80px]";
  const rowClass = `grid min-w-0 grid-cols-[52px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1 px-3.5 py-2 ${columns}`;
  return (
    <div className="event-result-table" role="table" aria-label={t("event.ranking")}>
      <div className={`${rowClass} border-b border-white/[0.07] bg-white/[0.04] text-[10.5px] font-extrabold tracking-[0.06em] text-[#a1a9b8]`} role="row">
        <span role="columnheader">{t("event.rankLabel")}</span><span role="columnheader">DJ NAME</span>
        {metricLabel ? <span role="columnheader" className="sr-only sm:not-sr-only sm:text-right">{metricLabel}</span> : null}
        {showPoints ? <span role="columnheader" className="sr-only sm:not-sr-only sm:text-right">{metricLabel ? t("event.points") : t("event.totalPoints")}</span> : null}
      </div>
      {entries.map((entry) => (
        <div key={entry.playerId} className={`event-result-row ${rowClass} border-b border-white/[0.045] text-[13px] tabular-nums last:border-b-0 ${entry.rank === 1 ? "bg-amber-400/[0.07]" : entry.playerId === selfPlayerId ? "bg-cyan-400/[0.11]" : ""} ${entry.playerId === selfPlayerId ? "shadow-[inset_3px_0_0_#22d3ee]" : ""}`} role="row">
          <strong role="cell" className={`font-mono font-black ${entry.rank === null ? "" : "italic"} ${rankColor(entry.rank)}`}>{rankLabel(entry.rank)}</strong>
          <span role="cell" className="min-w-0"><ResultName entry={entry} selfPlayerId={selfPlayerId} /></span>
          {metricLabel ? <span role="cell" className="col-start-2 font-mono font-bold text-[#a1a9b8] sm:col-start-auto sm:text-right">{entry.metric}</span> : null}
          {showPoints ? <span role="cell" className={`col-start-2 font-mono font-black sm:col-start-auto sm:text-right ${entry.rank === 1 ? "text-amber-200" : "text-cyan-300"}`}>{entry.points}pt</span> : null}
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
  const t = useText();
  const [showAll, setShowAll] = useState(showAllInitially);
  const nearby = selfPlayerId && !showAllInitially ? clientRankingRows(entries, selfPlayerId) : entries;
  if (entries.length === 0) return <p className="text-sm text-zinc-400">{t("event.noConfirmedSongs")}</p>;
  return (
    <div>
      {showHighlights ? <ResultHighlights entries={roundStandings(entries, metricLabel, isTournament)} selfPlayerId={selfPlayerId} /> : null}
      <ResultRows entries={roundStandings(showAll ? entries : nearby, metricLabel, isTournament)} selfPlayerId={selfPlayerId} metricLabel={metricLabel} showPoints={isTournament} />
      {nearby.length < entries.length ? (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)} className="mt-3.5 inline-flex min-h-9 items-center gap-1.5 rounded-[9px] border border-white/[0.12] bg-white/[0.045] px-3.5 text-xs font-extrabold text-zinc-200 hover:bg-white/10">
          <ListOrdered size={16} aria-hidden="true" />{showAll ? t("event.nearMyRank") : t("event.showAllRanks")}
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
  const t = useText();
  if (rounds.length === 0) return <p className="text-sm text-zinc-400">{t("event.noConfirmedSongs")}</p>;
  return (
    <div className="space-y-4">
      {rounds.map((round, index) => (
        <section key={round.round_id} className="min-w-0 rounded-xl border border-white/[0.07] bg-[#1c1f26] p-3">
          <h3 className="mb-3 font-black [overflow-wrap:anywhere]">
            {t("event.songNumber", { song: index + 1 })} {eventChartLabel(round.chart)}
            {round.invalidated_at ? <span className="ml-2 inline-block rounded-sm bg-amber-400/10 px-1.5 py-0.5 text-xs text-amber-200">{t("event.invalidated")}</span> : null}
          </h3>
          <EventRoundResults entries={round.results} metricLabel={metricLabel} isTournament={isTournament} selfPlayerId={selfPlayerId} showAllInitially={showAllInitially} showHighlights={showHighlights} />
        </section>
      ))}
    </div>
  );
}

export function EventOverallResults({ entries, selfPlayerId, showHighlights = false }: { entries: EventOverallResultEntry[]; selfPlayerId: string | null; showHighlights?: boolean }) {
  const t = useText();
  if (entries.length === 0) return <p className="text-sm text-zinc-400">{t("event.noOverallResults")}</p>;
  const standings = entries.map((entry) => ({ playerId: entry.player_id, name: entry.display_name, rank: entry.rank, points: entry.total_points }));
  return (
    <>
      {showHighlights ? <ResultHighlights entries={standings} selfPlayerId={selfPlayerId} /> : null}
      <ResultRows entries={standings} selfPlayerId={selfPlayerId} showPoints />
    </>
  );
}
