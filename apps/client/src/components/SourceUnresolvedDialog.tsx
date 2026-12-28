import type { SourceUnresolvedDialog } from "../stores/source-store";

interface SourceUnresolvedDialogProps {
  dialog: SourceUnresolvedDialog;
  onClose: () => void;
  eventRoom?: boolean;
}

function SourceTroubleDetails({ dialog }: { dialog: SourceUnresolvedDialog }) {
  return (
    <details className="border-t border-white/10 px-6 py-4 text-xs text-gray-400">
      <summary className="cursor-pointer">トラブルの詳細</summary>
      <div className="mt-2 space-y-1 [overflow-wrap:anywhere]">
        <p>エラーコード: DAKEN-CHART-UNRESOLVED</p>
        <p>title_search_key: {dialog.chart.titleSearchKey}</p>
      </div>
    </details>
  );
}

function renderChartInfoBlock(label: string, chart: SourceUnresolvedDialog["chart"] | NonNullable<SourceUnresolvedDialog["expectedChart"]>) {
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
        {"metricLabel" in chart && <>
          <dt className="text-gray-400">{chart.metricLabel}</dt>
          <dd className="font-semibold">{chart.metricValue}</dd>
        </>}
      </dl>
    </div>
  );
}

export function SourceUnresolvedDialog({ dialog, onClose, eventRoom = false }: SourceUnresolvedDialogProps) {
  const { expectedChart } = dialog;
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
          <p className="mb-3 text-[10px] font-black tracking-[0.15em] text-amber-300">打鍵カウンタv3</p>
          <h2 id="source-unresolved-title" className="text-2xl font-black tracking-tight text-white">
            {expectedChart ? "現在の課題曲とは異なる曲の結果を受信しました" : "譜面を特定できませんでした"}
          </h2>
          {!expectedChart && <p className="mt-3 text-sm text-gray-300">受信した曲情報から登録対象の譜面を特定できませんでした。</p>}
          <p className="mt-3 text-sm text-gray-300">
            {expectedChart && "課題曲をプレーし直してください。"}
            {eventRoom ? "開催画面に「この曲をスキップする」が表示されていれば、その曲をスキップできます。"
              : expectedChart ? "スキップする場合は対戦画面の「SKIP」を押してください。"
                : "対戦画面の「SKIP」からこの曲をスキップできます。"}
          </p>
        </div>

        <div className="space-y-3 px-6 pb-4">
          {expectedChart && renderChartInfoBlock("課題曲", expectedChart)}
          {renderChartInfoBlock(expectedChart ? "受信曲" : "受信内容", dialog.chart)}
        </div>

        <div className="px-6 pb-6">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="w-full rounded-2xl bg-amber-300 py-4 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-amber-200"
          >
            閉じる
          </button>
        </div>
        {!expectedChart && <SourceTroubleDetails dialog={dialog} />}
      </div>
    </div>
  );
}
