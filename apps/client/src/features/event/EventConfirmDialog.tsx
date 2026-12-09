import { CircleHelp, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef } from "react";

export interface EventConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
  tone: "primary" | "warning" | "danger";
}

export function EventConfirmDialog({ title, description, confirmLabel, tone, disabled, onCancel, onConfirm }: EventConfirmation & {
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const committedRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const Icon = tone === "primary" ? CircleHelp : TriangleAlert;
  const iconClass = tone === "primary" ? "bg-cyan-400/10 text-cyan-300"
    : tone === "warning" ? "bg-amber-400/10 text-amber-300" : "bg-red-400/10 text-red-300";
  const confirmClass = tone === "primary" ? "bg-cyan-400 text-slate-950 hover:bg-cyan-300"
    : tone === "warning" ? "bg-amber-400 text-slate-950 hover:bg-amber-300" : "bg-red-400 text-slate-950 hover:bg-red-300";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="m-auto w-[min(28rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-white/15 bg-[#252526] p-0 text-white shadow-2xl backdrop:bg-black/70"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="flex items-start gap-3 p-5 sm:p-6">
        <span className={`rounded-xl p-2.5 ${iconClass}`}><Icon size={22} aria-hidden="true" /></span>
        <div className="min-w-0 space-y-2 break-words">
          <h2 id={titleId} className="text-lg font-black">{title}</h2>
          <p id={descriptionId} className="text-sm leading-relaxed text-zinc-300">{description}</p>
          {disabled ? <p role="status" className="text-sm text-amber-300">状況が変わりました。閉じて開催の状態を確認してください。</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 bg-[#1a1a1e] p-4">
        <button ref={cancelRef} type="button" className="min-h-11 rounded-lg border border-white/15 px-4 text-sm font-bold hover:bg-white/10" onClick={onCancel}>キャンセル</button>
        <button
          type="button"
          disabled={disabled}
          className={`min-h-11 rounded-lg px-4 text-sm font-black disabled:cursor-not-allowed disabled:opacity-40 ${confirmClass}`}
          onClick={() => {
            if (disabled || committedRef.current) return;
            committedRef.current = true;
            onConfirm();
          }}
        >{confirmLabel}</button>
      </div>
    </dialog>
  );
}
