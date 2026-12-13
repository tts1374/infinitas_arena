import { useState } from "react";
import { ArrowLeft, ArrowRight, CalendarClock, TriangleAlert } from "lucide-react";
import { displayEventName } from "../features/event/event-name";
import { eventEndReasonLabel, eventMetricLabel } from "../features/event/event-presentation";
import { EventOverallResults, EventRoundsReview } from "../features/event/EventFinalReview";
import { eventHistoryService, isReadableEventHistory, type EventHistoryDocument } from "../services/event-history";

const historyCardClass = "min-w-0 rounded-2xl border border-white/10 bg-[#252526] p-4 sm:p-5";

function eventSummary(history: EventHistoryDocument): string {
  const kind = history.settings.event_type === "TOURNAMENT"
    ? `大会${history.scoring_size_n === null ? "" : `・${history.scoring_size_n}人`}`
    : "合同プレー";
  return `${kind}・${history.synced_round_count}曲`;
}

function HistoryTime({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString("ja-JP")}</time>;
}

export function EventHistoryDetail({ history, onBack }: { history: EventHistoryDocument; onBack: () => void }) {
  const tournament = history.settings.event_type === "TOURNAMENT";

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-4 text-white">
      <button type="button" onClick={onBack} className="inline-flex min-h-10 items-center gap-2 text-sm font-bold text-cyan-300 hover:text-cyan-100">
        <ArrowLeft size={17} aria-hidden="true" /> 開催履歴一覧へ
      </button>
      <header className={historyCardClass}>
        <h1 className="wrap-break-word text-2xl font-black sm:text-3xl">{displayEventName(history.settings)}</h1>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-300">
          <span>{eventSummary(history)}</span>
          <span>{history.started_at ? <HistoryTime value={history.started_at} /> : "開始前"}</span>
        </p>
        <p className="mt-1 text-sm text-gray-400">終了理由：{eventEndReasonLabel(history.end_reason)}</p>
      </header>
      {history.completeness !== "COMPLETE" ? (
        <section className="flex items-start gap-3 rounded-xl border border-amber-400/25 bg-amber-400/10 p-4 text-sm leading-relaxed text-amber-100">
          <TriangleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-300" />
          <div>
            <h2 className="font-bold">一部の結果のみ</h2>
            <p>{history.results_sync_complete ? "最終結果を確認できていません。" : "この端末に届いた範囲の結果を表示しています。未受信の曲の結果は含まれていません。"}</p>
            <p className="mt-1">最終受信時刻 <HistoryTime value={history.last_received_at} /></p>
          </div>
        </section>
      ) : null}
      {tournament ? (
        <section className={historyCardClass}>
          <h2 className="mb-3 text-lg font-black">総合結果</h2>
          {history.results_sync_complete && history.rounds.every((round) => round.invalidated_at !== null)
            ? <p className="text-sm text-gray-400">有効な確定曲はありません。優勝者はありません。</p>
            : <EventOverallResults entries={history.overall_results ?? []} selfPlayerId={null} />}
        </section>
      ) : null}
      <section className={historyCardClass}>
        <h2 className="mb-3 text-lg font-black">曲別結果</h2>
        <EventRoundsReview rounds={history.rounds} metricLabel={eventMetricLabel(history.settings.win_metric)} isTournament={tournament} selfPlayerId={null} />
      </section>
    </div>
  );
}

export function EventHistoryPage({ onNavigateToEntry }: { onNavigateToEntry: () => void }) {
  const [selected, setSelected] = useState<EventHistoryDocument | null>(null);
  const histories = eventHistoryService.list();

  if (selected) {
    return <EventHistoryDetail history={selected} onBack={() => setSelected(null)} />;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-4 text-white">
      <header>
        <div className="flex items-center gap-3">
          <CalendarClock size={27} aria-hidden="true" className="shrink-0 text-cyan-300" />
          <h1 className="text-2xl font-black sm:text-3xl">開催履歴</h1>
        </div>
        <p className="mt-2 text-sm text-gray-400">この端末に保存された開催結果</p>
      </header>
      {histories.length === 0 ? (
        <section className={historyCardClass}>
          <h2 className="font-bold">開催履歴はありません</h2>
          <p className="mt-2 text-sm leading-relaxed text-gray-400">合同・大会画面から待機室を作成するか、招待された開催へ参加できます。</p>
          <button type="button" onClick={onNavigateToEntry} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-2 text-sm font-bold text-cyan-100 hover:bg-cyan-400/20">
            合同・大会へ <ArrowRight size={17} aria-hidden="true" />
          </button>
        </section>
      ) : (
        <ul className="space-y-3">
          {histories.map((history) => isReadableEventHistory(history) ? (
            <li key={history.event_id}>
              <button
                type="button"
                onClick={() => setSelected(history)}
                className={`${historyCardClass} group flex w-full items-center gap-3 text-left transition-colors hover:border-cyan-400/50`}
              >
                <div className="min-w-0 flex-1">
                  <span className="block wrap-break-word font-black">{displayEventName(history.settings)}</span>
                  <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-400">
                    <span>{eventSummary(history)}</span>
                    <span>{history.started_at ? <HistoryTime value={history.started_at} /> : "開始前"}</span>
                    {history.completeness !== "COMPLETE" ? <span className="rounded-full bg-amber-400/10 px-2 py-1 text-xs font-bold text-amber-200">一部の結果のみ</span> : null}
                  </span>
                </div>
                <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-gray-400 group-hover:text-cyan-300" />
              </button>
            </li>
          ) : (
            <li key={history.storage_key} className={historyCardClass}>
              <div className="flex items-start gap-3">
                <TriangleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-300" />
                <div>
                  <h2 className="font-bold text-amber-200">未対応バージョンの開催履歴</h2>
                  <p className="mt-1 text-sm leading-relaxed text-gray-300">このバージョンでは開けません。元の履歴データはこの端末に保持されています。</p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
