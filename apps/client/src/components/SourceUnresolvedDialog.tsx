import { translate, useText } from "../i18n";
import type { SourceUnresolvedDialog } from "../stores/source-store";

interface SourceUnresolvedDialogProps {
  dialog: SourceUnresolvedDialog;
  onClose: () => void;
  eventRoom?: boolean;
}

function SourceTroubleDetails({ dialog }: { dialog: SourceUnresolvedDialog }) {
  const t = useText();
  return (
    <details className="border-t border-white/10 px-6 py-4 text-xs text-gray-400">
      <summary className="cursor-pointer">{t("glossary.technicalDetails")}</summary>
      <div className="mt-2 space-y-1 [overflow-wrap:anywhere]">
        <p>{t("source.unresolvedCode")}</p>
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
        <dt className="text-gray-400">{translate("source.song")}</dt>
        <dd className="wrap-break-word font-semibold">{chart.title}</dd>
        <dt className="text-gray-400">{translate("lobby.playStyle")}</dt>
        <dd className="font-semibold">{chart.playStyle}</dd>
        <dt className="text-gray-400">{translate("source.difficulty")}</dt>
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
  const t = useText();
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
          <p className="mb-3 text-[10px] font-black tracking-[0.15em] text-amber-300">{t("glossary.dakenCounter")}</p>
          <h2 id="source-unresolved-title" className="text-2xl font-black tracking-tight text-white">
            {expectedChart ? t("source.differentChart") : t("source.unknownChart")}
          </h2>
          {!expectedChart && <p className="mt-3 text-sm text-gray-300">{t("source.unknownChartHelp")}</p>}
          <p className="mt-3 text-sm text-gray-300">
            {expectedChart && t("source.replayChart")}
            {eventRoom ? t("source.skipEventChart")
              : expectedChart ? t("source.chooseSkip")
                : t("source.skipMatchChart")}
          </p>
        </div>

        <div className="space-y-3 px-6 pb-4">
          {expectedChart && renderChartInfoBlock(t("source.assignedSong"), expectedChart)}
          {renderChartInfoBlock(expectedChart ? t("source.receivedSong") : t("source.receivedDetails"), dialog.chart)}
        </div>

        <div className="px-6 pb-6">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="w-full rounded-2xl bg-amber-300 py-4 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-amber-200"
          >
            {t("common.close")}
          </button>
        </div>
        {!expectedChart && <SourceTroubleDetails dialog={dialog} />}
      </div>
    </div>
  );
}
