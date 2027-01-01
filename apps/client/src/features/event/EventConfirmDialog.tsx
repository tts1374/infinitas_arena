import { useText } from "../../i18n";
import { CircleHelp, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef } from "react";

export interface EventConfirmation {
  title: string;
  description: string;
  impact?: string;
  confirmLabel: string;
  tone: "primary" | "warning" | "danger";
}

const toneStyles = {
  primary: {
    line: "from-cyan-500 to-cyan-300",
    icon: "border-cyan-400/[0.34] bg-cyan-400/[0.14] text-cyan-300",
    impact: "border-cyan-400/[0.22] bg-cyan-400/[0.08] text-cyan-100",
    confirm: "from-cyan-300 to-cyan-500 text-slate-950",
  },
  warning: {
    line: "from-amber-500 to-amber-300",
    icon: "border-amber-400/[0.34] bg-amber-400/[0.14] text-amber-300",
    impact: "border-amber-400/[0.22] bg-amber-400/[0.08] text-amber-100",
    confirm: "from-amber-300 to-amber-500 text-slate-950",
  },
  danger: {
    line: "from-red-500 to-red-400",
    icon: "border-red-400/[0.34] bg-red-500/[0.14] text-red-400",
    impact: "border-red-400/[0.22] bg-red-500/[0.08] text-red-200",
    confirm: "from-red-500 to-red-700 text-white",
  },
} as const;

export function EventConfirmDialog({ title, description, impact, confirmLabel, tone, disabled, onCancel, onConfirm }: EventConfirmation & {
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useText();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const committedRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const Icon = tone === "primary" ? CircleHelp : TriangleAlert;
  const colors = toneStyles[tone];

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
      className="m-auto w-[calc(100%-2rem)] max-w-[440px] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#1f232c] p-0 text-white shadow-[0_24px_64px_#000a] backdrop:bg-[#07090d]/75 backdrop:backdrop-blur-[5px]"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div aria-hidden="true" className={`h-[3px] bg-linear-to-r/srgb ${colors.line}`} />
      <div className="flex items-start gap-3.5 px-4 pb-[18px] pt-4 sm:px-[22px] sm:pt-[17px]">
        <span className={`grid size-[42px] shrink-0 place-items-center rounded-[11px] border ${colors.icon}`}><Icon size={21} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h2 id={titleId} className="text-base font-black">{title}</h2>
          <div id={descriptionId} className="mt-1.5 space-y-2.5">
            {description && impact ? <p className="text-[13px] leading-relaxed text-[#a1a9b8]">{description}</p> : null}
            <p className={`rounded-[9px] border px-[11px] py-2 text-[11.5px] font-bold leading-relaxed ${colors.impact}`}>{impact ?? description}</p>
          </div>
          {disabled ? <p role="status" className="text-sm text-amber-300">{t("event.changedDuringConfirm")}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-white/[0.07] bg-[#16181f] px-4 py-3 sm:px-5">
        <button ref={cancelRef} type="button" className="min-h-10 rounded-[9px] border border-white/[0.16] bg-white/[0.04] px-4 text-xs font-bold hover:bg-white/10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cyan-300" onClick={onCancel}>{t("common.cancel")}</button>
        <button
          type="button"
          disabled={disabled}
          className={`min-h-10 rounded-[9px] bg-linear-to-br/srgb px-[18px] text-xs font-black hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 ${colors.confirm}`}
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
