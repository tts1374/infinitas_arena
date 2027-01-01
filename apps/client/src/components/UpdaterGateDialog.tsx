import { translate, useText } from "../i18n";
import { AlertTriangle, Download, LoaderCircle, ShieldAlert } from "lucide-react";
import type { AppUpdaterState } from "../stores/updater-store";

interface UpdaterGateDialogProps {
  snapshot: AppUpdaterState;
  onStartUpdate: () => void;
}

function formatByteCount(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return "--";
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

function createPhaseCopy(snapshot: AppUpdaterState): {
  title: string;
  statusText: string | null;
  bodyLines: string[];
  Icon: typeof LoaderCircle;
  iconClass: string;
  buttonLabel: string | null;
} {
  switch (snapshot.phase) {
    case "update-available":
      return {
        title: translate("update.required"),
        statusText: translate("update.available"),
        bodyLines: [
          translate("update.locked"),
          translate("update.restart"),
        ],
        Icon: Download,
        iconClass: "border-cyan-500/20 bg-cyan-500/10 text-cyan-300",
        buttonLabel: translate("update.action"),
      };
    case "downloading":
      return {
        title: translate("update.inProgress"),
        statusText: translate("update.downloading"),
        bodyLines: [translate("update.locked"), translate("update.restart")],
        Icon: LoaderCircle,
        iconClass: "border-cyan-500/20 bg-cyan-500/10 text-cyan-300",
        buttonLabel: null,
      };
    case "installing":
      return {
        title: translate("update.inProgress"),
        statusText: translate("update.installing"),
        bodyLines: [translate("update.locked"), translate("update.restart")],
        Icon: LoaderCircle,
        iconClass: "border-cyan-500/20 bg-cyan-500/10 text-cyan-300",
        buttonLabel: null,
      };
    case "failed":
      if (snapshot.failure?.stage === "check") {
        return {
          title: translate("update.starting"),
          statusText: translate("update.checkFailed"),
          bodyLines: [translate("update.currentVersionFallback")],
          Icon: LoaderCircle,
          iconClass: "border-cyan-500/20 bg-cyan-500/10 text-cyan-300",
          buttonLabel: null,
        };
      }

      return {
        title: snapshot.failure?.message ?? translate("update.failed"),
        statusText: null,
        bodyLines: [translate("update.currentVersionFallback")],
        Icon: AlertTriangle,
        iconClass: "border-amber-500/20 bg-amber-500/10 text-amber-300",
        buttonLabel: null,
      };
    case "idle":
    case "checking":
    default:
      return {
        title: translate("update.starting"),
        statusText: translate("update.checking"),
        bodyLines: [],
        Icon: LoaderCircle,
        iconClass: "border-cyan-500/20 bg-cyan-500/10 text-cyan-300",
        buttonLabel: null,
      };
  }
}

export function UpdaterGateDialog({ snapshot, onStartUpdate }: UpdaterGateDialogProps) {
  const t = useText();
  const copy = createPhaseCopy(snapshot);
  const failureDetail = snapshot.phase === "failed" ? snapshot.failure?.detail : undefined;
  const shouldAnimateIcon =
    snapshot.phase === "checking" ||
    snapshot.phase === "downloading" ||
    snapshot.phase === "installing" ||
    (snapshot.phase === "failed" && snapshot.failure?.stage === "check");
  const progressPercent = snapshot.progress.percent;
  const showProgress = snapshot.phase === "downloading" || snapshot.phase === "installing";
  const showVersionMeta = snapshot.currentVersion !== null || snapshot.nextVersion !== null;
  const progressWidth =
    progressPercent !== null && Number.isFinite(progressPercent)
      ? `${Math.max(8, Math.min(100, progressPercent))}%`
      : snapshot.phase === "installing"
        ? "100%"
        : "30%";

  return (
    <main className="flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#101114] px-4 py-8 text-white">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(34,211,238,0.16),transparent_38%),linear-gradient(180deg,#111214_0%,#09090b_100%)]" />

      <div
        className="relative z-10 w-full max-w-[460px] overflow-hidden rounded-[32px] border border-white/10 bg-[#16171a]/95 shadow-[0_40px_120px_rgba(0,0,0,0.45)] backdrop-blur-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="updater-gate-title"
      >
        <div className="p-8 text-center">
          <div className={`mb-6 inline-flex rounded-full border p-4 ${copy.iconClass}`}>
            <copy.Icon
              size={42}
              strokeWidth={2.5}
              className={shouldAnimateIcon ? "animate-spin" : undefined}
            />
          </div>

          <h1 id="updater-gate-title" className="text-balance text-2xl font-black tracking-tight text-white sm:text-3xl">
            {copy.title}
          </h1>
          {copy.statusText ? <p className="mt-3 text-sm font-semibold text-gray-200">{copy.statusText}</p> : null}

          {copy.bodyLines.length > 0 ? (
            <div className="mt-5 space-y-2 text-sm leading-relaxed text-gray-400">
              {copy.bodyLines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null}
          {failureDetail?.trim() ? (
            <details className="mt-4 rounded-xl border border-white/10 px-4 py-3 text-left text-xs text-gray-300">
              <summary className="cursor-pointer">{t("glossary.technicalDetails")}</summary>
              <p className="mt-2 whitespace-pre-wrap wrap-break-word">{failureDetail}</p>
            </details>
          ) : null}
        </div>

        {showVersionMeta ? (
          <div className="mx-8 rounded-2xl border border-white/5 bg-black/25 p-5 text-left">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <span className="block text-xs font-bold text-gray-400">
                  {t("update.currentVersion")}
                </span>
                <strong className="mt-1 block text-sm font-black text-white">
                  {snapshot.currentVersion ?? "--"}
                </strong>
              </div>
              <div>
                <span className="block text-xs font-bold text-gray-400">
                  {t("update.newVersion")}
                </span>
                <strong className="mt-1 block text-sm font-black text-white">
                  {snapshot.nextVersion ?? "--"}
                </strong>
              </div>
            </div>
          </div>
        ) : null}

        {showProgress ? (
          <div className="mx-8 mt-6 rounded-2xl border border-white/5 bg-black/25 p-5 text-left">
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-bold text-gray-400">
                {t("update.progress")}
              </span>
              {progressPercent !== null ? <span className="text-xs font-black text-cyan-300">{progressPercent}%</span> : null}
            </div>

            <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full bg-linear-to-r/srgb from-cyan-400 via-cyan-300 to-white ${progressPercent === null ? "animate-pulse" : ""}`}
                style={{ width: progressWidth }}
              />
            </div>

            <p className="mt-4 text-xs text-gray-400">
              {formatByteCount(snapshot.progress.downloadedBytes)}
              {snapshot.progress.totalBytes !== null
                ? ` / ${formatByteCount(snapshot.progress.totalBytes)}`
                : ""}
            </p>
          </div>
        ) : null}

        <div className="px-8 py-8">
          {copy.buttonLabel ? (
            <button
              type="button"
              onClick={onStartUpdate}
              className="w-full rounded-2xl bg-cyan-400 py-4 text-sm font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-cyan-300"
            >
              {copy.buttonLabel}
            </button>
          ) : (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/5 bg-white/[0.02] px-4 py-4 text-[11px] font-black uppercase tracking-[0.24em] text-gray-500">
              <ShieldAlert size={14} />
              {t("update.wait")}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
