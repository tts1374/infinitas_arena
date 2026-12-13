import type { SourceUnresolvedDialog } from "../stores/source-store";

interface SourceUnresolvedDialogProps {
  dialog: SourceUnresolvedDialog;
  onAction: (action: "accept" | "skip" | "close") => void;
}

const SOURCE_TOOL_NAMES = {
  inf_daken_counter: "INFINITAS 打鍵カウンタ",
  daken_counter_v3: "打鍵カウンタv3",
  "inf-notebook": "inf-notebook",
  reflux: "Reflux",
} satisfies Record<SourceUnresolvedDialog["source"], string>;

function SourceTroubleDetails({ dialog }: { dialog: SourceUnresolvedDialog }) {
  return (
    <details className="border-t border-white/10 px-6 py-4 text-xs text-gray-400">
      <summary className="cursor-pointer">トラブルの詳細</summary>
      <div className="mt-2 space-y-1 [overflow-wrap:anywhere]">
        {"errorCode" in dialog ? <p>エラーコード: {dialog.errorCode}</p> : null}
        <p>source: {dialog.source}</p>
        {dialog.originLabel !== dialog.source ? <p>originLabel: {dialog.originLabel}</p> : null}
        {dialog.kind === "unresolved_alias" ? (
          <p>{dialog.mismatchReason}</p>
        ) : dialog.chart.titleSearchKey ? (
          <p>title_search_key: {dialog.chart.titleSearchKey}</p>
        ) : null}
      </div>
    </details>
  );
}

function renderChartInfoBlock(
  label: string,
  chart: {
    title: string;
    playStyle: string;
    difficulty: string;
    metricLabel: string;
    metricValue: number | null;
  },
) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-left">
      <p className="mb-3 text-[10px] font-black uppercase tracking-[0.3em] text-cyan-300">{label}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm text-gray-200">
        <dt className="text-gray-400">曲名</dt>
        <dd className="wrap-break-word font-semibold">{chart.title}</dd>
        <dt className="text-gray-400">プレイスタイル</dt>
        <dd className="font-semibold">{chart.playStyle}</dd>
        <dt className="text-gray-400">難易度</dt>
        <dd className="font-semibold">{chart.difficulty}</dd>
        <dt className="text-gray-400">{chart.metricLabel}</dt>
        <dd className="font-semibold">{chart.metricValue === null ? "不明" : chart.metricValue}</dd>
      </dl>
    </div>
  );
}

export function SourceUnresolvedDialog({ dialog, onAction }: SourceUnresolvedDialogProps) {
  const sourceLabel = `連携ツール: ${SOURCE_TOOL_NAMES[dialog.source]}`;

  if (dialog.kind === "unresolved_alias") {
    return (
      <div
        className="fixed inset-0 z-[2900] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        role="presentation"
      >
        <div
          className="max-h-[calc(100dvh-2rem)] w-full max-w-[720px] overflow-y-auto rounded-3xl border border-amber-500/25 bg-[#18181b] shadow-[0_30px_90px_rgba(0,0,0,0.9)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="source-unresolved-title"
        >
          <div className="border-b border-white/10 p-6 text-center">
            <p className="mb-3 text-[10px] font-black tracking-[0.15em] text-amber-300">{sourceLabel}</p>
            <h2 id="source-unresolved-title" className="text-2xl font-black tracking-tight text-white">
              登録先の譜面が一致しません
            </h2>
            <p className="mt-3 text-sm text-gray-300">受信したリザルトは現在の選曲情報と一致しません。</p>
            <p className="mt-1 text-sm text-gray-300">現在のラウンド譜面に対してこのスコアを登録しますか。</p>
          </div>

          <div className="grid gap-4 p-6 md:grid-cols-2">
            {renderChartInfoBlock("A. 現在の登録先", dialog.expectedTarget)}
            {renderChartInfoBlock("B. 受信リザルトの解釈結果", dialog.parsedResult)}
          </div>

          <div className="px-6 pb-2">
            <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-200">
              C. {dialog.mismatchReason.replace(/\bchart_id\b/g, "譜面識別情報")}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 p-6 pt-4">
            <button
              type="button"
              onClick={() => onAction("accept")}
              className="rounded-2xl bg-amber-500 py-4 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-amber-400"
            >
              登録する
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => onAction("skip")}
              className="rounded-2xl border border-white/20 bg-white/5 py-4 text-xs font-black uppercase tracking-[0.2em] text-white transition-all hover:bg-white/10"
            >
              今回は登録しない
            </button>
          </div>
          <SourceTroubleDetails dialog={dialog} />
        </div>
      </div>
    );
  }

  if (dialog.kind === "resolved_partial") {
    return (
      <div
        className="fixed inset-0 z-[2900] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        role="presentation"
      >
        <div
          className="max-h-[calc(100dvh-2rem)] w-full max-w-[560px] overflow-y-auto rounded-3xl border border-slate-500/20 bg-[#18181b] shadow-[0_30px_90px_rgba(0,0,0,0.9)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="source-unresolved-title"
        >
          <div className="p-6 text-center">
            <p className="mb-3 text-[10px] font-black tracking-[0.15em] text-slate-300">{sourceLabel}</p>
            <h2 id="source-unresolved-title" className="text-2xl font-black tracking-tight text-white">
              スコアを特定できませんでした
            </h2>
            <p className="mt-3 text-sm text-gray-300">曲は特定できましたが、対応する最近のプレー記録を取得できませんでした。</p>
            <p className="mt-1 text-sm text-gray-300">今回の登録は行いません。</p>
            <p className="mt-1 text-sm text-gray-300">再度リザルトを登録してください。</p>
          </div>

          <div className="px-6 pb-4">
            {renderChartInfoBlock("受信内容", dialog.chart)}
          </div>

          <div className="px-6 pb-6">
            <button
              type="button"
              autoFocus
              onClick={() => onAction("close")}
              className="w-full rounded-2xl bg-slate-200 py-4 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-white"
            >
              閉じる
            </button>
          </div>
          <SourceTroubleDetails dialog={dialog} />
        </div>
      </div>
    );
  }

  if (dialog.kind === "unresolved_alias_catalog") {
    return (
      <div
        className="fixed inset-0 z-[2900] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        role="presentation"
      >
        <div
          className="max-h-[calc(100dvh-2rem)] w-full max-w-[560px] overflow-y-auto rounded-3xl border border-amber-500/20 bg-[#18181b] shadow-[0_30px_90px_rgba(0,0,0,0.9)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="source-unresolved-title"
        >
          <div className="p-6 text-center">
            <p className="mb-3 text-[10px] font-black tracking-[0.15em] text-amber-300">{sourceLabel}</p>
            <h2 id="source-unresolved-title" className="text-2xl font-black tracking-tight text-white">
              譜面を特定できませんでした
            </h2>
            <p className="mt-3 text-sm text-gray-300">受信した曲情報から登録対象の譜面を特定できませんでした。</p>
            <p className="mt-1 text-sm text-gray-300">今回の登録は行いません。連携ツール側の曲名表記や設定を確認してください。</p>
          </div>

          <div className="px-6 pb-4">
            {renderChartInfoBlock("受信内容", dialog.chart)}
          </div>

          <div className="px-6 pb-6">
            <button
              type="button"
              autoFocus
              onClick={() => onAction("close")}
              className="w-full rounded-2xl bg-amber-300 py-4 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-amber-200"
            >
              閉じる
            </button>
          </div>
          <SourceTroubleDetails dialog={dialog} />
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[2900] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
      role="presentation"
    >
      <div
        className="max-h-[calc(100dvh-2rem)] w-full max-w-[560px] overflow-y-auto rounded-3xl border border-red-500/20 bg-[#18181b] shadow-[0_30px_90px_rgba(0,0,0,0.9)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-unresolved-title"
      >
        <div className="p-6 text-center">
          <p className="mb-3 text-[10px] font-black tracking-[0.15em] text-red-300">{sourceLabel}</p>
          <h2 id="source-unresolved-title" className="text-2xl font-black tracking-tight text-white">
            スコアを一意に特定できませんでした
          </h2>
          <p className="mt-3 text-sm text-gray-300">
            同じ時刻のプレー記録の候補が複数見つかったため、今回の登録は行いません。
          </p>
          <p className="mt-1 text-sm text-gray-300">
            この問題が続く場合は開発側での確認が必要です。
          </p>
        </div>

        <div className="px-6 pb-4">
          {renderChartInfoBlock("受信内容", dialog.chart)}
          <p className="mt-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-gray-200">
            候補数: <strong>{dialog.candidateCount}</strong>
          </p>
        </div>

        <div className="px-6 pb-6">
          <button
            type="button"
            autoFocus
            onClick={() => onAction("close")}
            className="w-full rounded-2xl bg-slate-200 py-4 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-white"
          >
            閉じる
          </button>
        </div>
        <SourceTroubleDetails dialog={dialog} />
      </div>
    </div>
  );
}
