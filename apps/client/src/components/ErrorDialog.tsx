import { useText } from "../i18n";
import { noticeValues } from "../i18n/notices";
import type { RoomDialogState } from "../stores/room-store";
import { useLocalResultArchiveStore } from "../services/result-archive";
import { formatDateTime } from "../utils/format";
import { AlertCircle, AlertTriangle, Database, ShieldAlert, Users } from "lucide-react";

interface ErrorDialogProps {
  dialog: RoomDialogState;
  onClose: () => void;
  onRetryReconnect?: () => void;
  onReturnToLobby?: () => void;
  onRecreateRoom?: () => void;
}

const ARCHIVE_STATUS_LABELS = {
  IDLE: "error.notSaved",
  SAVING: "error.saving",
  READY: "error.saved",
  ERROR: "error.saveFailed",
} as const;

export function ErrorDialog({ dialog, onClose, onRetryReconnect, onReturnToLobby, onRecreateRoom }: ErrorDialogProps) {
  const t = useText();
  const archiveStatus = useLocalResultArchiveStore((state) => state.status);
  const archiveStorage = useLocalResultArchiveStore((state) => state.storage);
  const archivePath = useLocalResultArchiveStore((state) => state.filePath);
  const archiveStorageKey = useLocalResultArchiveStore((state) => state.storageKey);
  const archiveLastSavedAt = useLocalResultArchiveStore((state) => state.lastSavedAt);
  const archiveSaveCount = useLocalResultArchiveStore((state) => state.saveCount);
  const archiveLocation = archivePath ?? archiveStorageKey;
  const showArchive = dialog.code === "ROOM_STATE_LOST" && dialog.blocking;
  const archiveFormat = archiveStorage === "TAURI_FILE" ? t("error.json") : t("error.browserStorage");
  const variant =
    dialog.code === "ROOM_FULL"
      ? {
          Icon: Users,
          accentClass: "text-red-500",
          iconClass: "border-red-500/20 bg-red-500/10 text-red-500",
          cardClass: "border-red-500/20 shadow-[0_30px_90px_rgba(239,68,68,0.2)]",
          buttonClass: "bg-red-500 text-black hover:bg-red-400 shadow-[0_10px_30px_rgba(239,68,68,0.3)]",
          footerLabel: t("error.roomFull"),
        }
      : dialog.code === "ROOM_EXPIRED"
        ? {
            Icon: ShieldAlert,
            accentClass: "text-amber-400",
            iconClass: "border-amber-500/20 bg-amber-500/10 text-amber-400",
            cardClass: "border-amber-500/20 shadow-[0_30px_90px_rgba(245,158,11,0.2)]",
            buttonClass: "bg-amber-500 text-black hover:bg-amber-400 shadow-[0_10px_30px_rgba(245,158,11,0.25)]",
            footerLabel: t("error.expired"),
          }
      : dialog.code === "ROOM_CLOSED"
        ? {
            Icon: ShieldAlert,
            accentClass: "text-red-500",
            iconClass: "border-red-500/20 bg-red-500/10 text-red-500",
            cardClass: "border-red-500/20 shadow-[0_30px_90px_rgba(239,68,68,0.2)]",
            buttonClass: "bg-red-500 text-black hover:bg-red-400 shadow-[0_10px_30px_rgba(239,68,68,0.3)]",
            footerLabel: t("error.roomClosed"),
          }
        : dialog.code === "ROOM_STATE_LOST"
          ? {
              Icon: Database,
              accentClass: "text-amber-400",
              iconClass: "border-amber-500/20 bg-amber-500/10 text-amber-400",
              cardClass: "border-amber-500/20 shadow-[0_30px_90px_rgba(245,158,11,0.2)]",
              buttonClass: "bg-amber-500 text-black hover:bg-amber-400 shadow-[0_10px_30px_rgba(245,158,11,0.25)]",
              footerLabel: t("error.roomRestoreFailed"),
            }
          : {
              Icon: AlertTriangle,
              accentClass: "text-red-500",
              iconClass: "border-red-500/20 bg-red-500/10 text-red-500",
              cardClass: "border-red-500/20 shadow-[0_30px_90px_rgba(239,68,68,0.2)]",
              buttonClass: "bg-red-500 text-black hover:bg-red-400 shadow-[0_10px_30px_rgba(239,68,68,0.3)]",
              footerLabel: dialog.blocking ? t("error.critical") : t("error.connection"),
            };
  const headingLabel =
    dialog.code === "ROOM_CLOSED" ? t("error.notice") : dialog.blocking ? t("error.important") : t("error.room");
  const showReconnectActions =
    dialog.code === "RECONNECT_TIMEOUT" &&
    typeof onRetryReconnect === "function" &&
    typeof onReturnToLobby === "function";
  const showRecreateActions =
    dialog.code === "ROOM_EXPIRED" &&
    typeof onRecreateRoom === "function" &&
    typeof onReturnToLobby === "function";
  const returnToLobby = dialog.descriptionKey === "roomNotice.ROOM_EXPIRED" ||
    dialog.descriptionKey === "roomNotice.ROOM_NOT_FOUND" || dialog.code === "ROOM_FULL" || dialog.code === "RECREATE_FAILED"
    ? onReturnToLobby
    : undefined;

  return (
    <div
      className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md animate-in fade-in duration-300"
      role="presentation"
    >
      <div
        className={`max-h-[calc(100dvh-2rem)] w-full max-w-[420px] overflow-y-auto rounded-3xl border bg-[#1a1a1c] animate-in zoom-in-95 duration-300 ${variant.cardClass}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="error-dialog-title"
      >
        <div className="p-6 text-center">
          <div className={`mb-6 inline-flex rounded-full border p-4 ${variant.iconClass}`}>
            <variant.Icon size={40} strokeWidth={2.5} />
          </div>
          <p className={`mb-3 text-[10px] font-black uppercase tracking-[0.45em] ${variant.accentClass}`}>
            {headingLabel}
          </p>
          <h2 id="error-dialog-title" className="text-2xl font-black tracking-tight text-white">
            {t(dialog.titleKey)}
          </h2>
          <p className="mt-3 px-2 text-sm leading-relaxed text-gray-400">
            {t(dialog.descriptionKey, { ...noticeValues(t), ...dialog.values })}
          </p>
        </div>

        {showArchive ? (
          <div className="mx-8 mb-8 rounded-2xl border border-white/5 bg-white/[0.03] p-5 text-left">
            <span className="block text-[10px] font-black uppercase tracking-[0.28em] text-amber-400">
              {t("error.records")}
            </span>
            <strong className="mt-2 block text-sm font-black text-white">{t(ARCHIVE_STATUS_LABELS[archiveStatus])}</strong>
            <span className="mt-2 block text-xs text-gray-400">
              {archiveStorage === "NONE"
                ? t("error.noRecords")
                : t("error.recordsSaved")}
            </span>
            <span className="mt-2 block text-xs text-gray-400">{t("error.recordsCount", { count: archiveSaveCount })}</span>
            <span className="mt-1 block text-xs text-gray-400">{t("error.lastSaved")} {formatDateTime(archiveLastSavedAt)}</span>
          </div>
        ) : null}

        {showReconnectActions ? (
          <div className="grid grid-cols-2 gap-4 px-8 pb-8">
            <button
              type="button"
              onClick={onReturnToLobby}
              className="w-full rounded-2xl border border-white/15 bg-white/5 py-4 text-xs font-black uppercase tracking-widest text-gray-200 transition-all hover:bg-white/10"
            >
              {t("match.backToRoomList")}
            </button>
            <button
              type="button"
              onClick={onRetryReconnect}
              className={`w-full rounded-2xl py-4 text-xs font-black uppercase tracking-widest transition-all ${variant.buttonClass}`}
            >
              {t("common.retry")}
            </button>
          </div>
        ) : showRecreateActions ? (
          <div className="grid grid-cols-2 gap-4 px-8 pb-8">
            <button
              type="button"
              onClick={onReturnToLobby}
              className="w-full rounded-2xl border border-white/15 bg-white/5 py-4 text-xs font-black uppercase tracking-widest text-gray-200 transition-all hover:bg-white/10"
            >
              {t("match.backToRoomList")}
            </button>
            <button
              type="button"
              onClick={onRecreateRoom}
              className={`w-full rounded-2xl py-4 text-xs font-black uppercase tracking-widest transition-all ${variant.buttonClass}`}
            >
              {t("error.recreateRoom")}
            </button>
          </div>
        ) : (
          <div className="px-8 pb-8">
            <button
              type="button"
              onClick={returnToLobby ?? onClose}
              className={`w-full rounded-2xl py-4 text-xs font-black uppercase tracking-widest transition-all ${variant.buttonClass}`}
            >
              {returnToLobby ? t("match.backToRoomList") : t("common.close")}
            </button>
          </div>
        )}

        <div className="space-y-2 border-t border-white/5 bg-white/[0.02] px-8 py-4 text-center text-xs text-gray-400">
          <p className="flex items-center justify-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-600">
            <AlertCircle size={12} />
            {variant.footerLabel}
          </p>
          {dialog.code || dialog.technicalDetail ? (
            <details>
              <summary className="cursor-pointer">{t("glossary.technicalDetails")}</summary>
              {dialog.code ? <p className="mt-2 wrap-break-word">{t("error.errorCode")} {dialog.code}</p> : null}
              {dialog.technicalDetail ? (
                <p className="mt-2 whitespace-pre-wrap wrap-break-word text-left font-mono!">{dialog.technicalDetail}</p>
              ) : null}
              {showArchive && archiveStorage !== "NONE" ? <p className="mt-2">{t("error.format")} {archiveFormat}</p> : null}
              {showArchive && archiveLocation ? (
                <code className="mt-2 block break-all text-left font-mono!">{t("error.path")} {archiveLocation}</code>
              ) : null}
            </details>
          ) : null}
        </div>
      </div>
    </div>
  );
}
