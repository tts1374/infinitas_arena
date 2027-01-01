import { useText, type MessageKey } from "../../i18n";
import { noticeValues } from "../../i18n/notices";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Eye, EyeOff, TriangleAlert } from "lucide-react";
import { JOIN_CODE_LENGTH } from "@infinitas/shared";

export const eventFieldLabelClass = "grid min-w-0 gap-2 text-sm font-bold text-gray-200";
export const eventInputClass = "min-h-11 w-full min-w-0 rounded-lg border border-white/10 bg-[#1a1a1e] px-3 py-2 text-sm font-medium text-white outline-hidden [color-scheme:dark] placeholder:text-gray-500 focus:border-cyan-400 disabled:opacity-50";

export interface EventFormError {
  messageKey: MessageKey;
  detail?: string;
}

export function EventForm({ title, intro, submitLabel, canSubmit, onSubmit, onBack, children }: {
  title: string;
  intro: string;
  submitLabel: string;
  canSubmit: boolean;
  onSubmit: () => void;
  onBack: () => void;
  children: ReactNode;
}) {
  const t = useText();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSubmit) onSubmit();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-4 text-white">
      <button type="button" onClick={onBack} className="inline-flex min-h-10 items-center gap-2 text-sm font-bold text-cyan-300 hover:text-cyan-100">
        <ArrowLeft size={17} aria-hidden="true" />  {t("event.backToEntry")}
      </button>
      <header>
        <h1 className="text-2xl font-black sm:text-3xl">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-400">{intro}</p>
      </header>
      <form onSubmit={submit} className="overflow-hidden rounded-2xl border border-white/10 bg-[#252526] shadow-xl">
        <div className="grid gap-5 p-4 sm:gap-4 sm:p-5">{children}</div>
        <div className="border-t border-white/10 bg-[#1a1a1e] p-3 sm:flex sm:justify-end sm:px-5">
          <button type="submit" disabled={!canSubmit} className="min-h-11 w-full rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-black text-[#071014] transition-colors enabled:hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export function EventJoinCodeField({ value, onChange, hint, optional = false, disabled = false }: {
  value: string;
  onChange: (value: string) => void;
  hint: string;
  optional?: boolean;
  disabled?: boolean;
}) {
  const t = useText();
  const [showCode, setShowCode] = useState(false);
  const id = useId();
  const VisibilityIcon = showCode ? EyeOff : Eye;
  const toggleLabel = showCode ? t("event.hideCode") : t("event.showCode");

  return (
    <div className="min-w-0">
      <label htmlFor={id} className={eventFieldLabelClass}>
        {optional ? t("event.optionalPasscode") : t("event.passcode")}
      </label>
      <div className="relative mt-2">
        <input
          id={id}
          aria-describedby={`${id}-hint`}
          className={`${eventInputClass} pr-12 font-mono tracking-wider`}
          type={showCode ? "text" : "password"}
          value={value}
          maxLength={JOIN_CODE_LENGTH}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value.toUpperCase().replace(/\s+/g, ""))}
        />
        <button
          type="button"
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => setShowCode((visible) => !visible)}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-gray-400 hover:bg-white/5 hover:text-white"
        >
          <VisibilityIcon size={18} aria-hidden="true" />
        </button>
      </div>
      <p id={`${id}-hint`} className="mt-2 text-xs leading-relaxed text-gray-400">{hint}</p>
    </div>
  );
}

export function EventFormNotice(props: (EventFormError | { message: string; detail?: string }) & { urgent?: boolean }) {
  const t = useText();
  const { detail, urgent = false } = props;
  const message = "messageKey" in props ? t(props.messageKey, noticeValues(t)) : props.message;
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-xl border border-amber-400/25 bg-amber-400/10 p-3 text-sm leading-relaxed text-amber-100">
      <TriangleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-300" />
      <div className="min-w-0">
        <p role={urgent ? "alert" : undefined}>{message}</p>
        {detail ? (
          <details key={detail} className="mt-2 text-xs">
            <summary className="cursor-pointer underline decoration-amber-200/50 underline-offset-4">{t("glossary.technicalDetails")}</summary>
            <p className="mt-2 whitespace-pre-wrap wrap-break-word">{detail}</p>
          </details>
        ) : null}
      </div>
    </div>
  );
}
