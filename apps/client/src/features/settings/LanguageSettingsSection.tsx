import { Globe } from "lucide-react";
import { useId, useRef, useState } from "react";
import { currentLocale, useText } from "../../i18n";
import { languageNames } from "../../i18n/glossary";
import { locales, type LocalePreference } from "../../i18n/locale";
import { settingsStore, useSettingsStore } from "../../stores/settings-store";

const preferences = ["auto", ...locales] as const;
const languageDescriptions = {
  ja: "language.nameJa",
  en: "language.nameEn",
  ko: "language.nameKo",
} as const;

export function LanguageSettingsSection() {
  const t = useText();
  const groupId = useId();
  const preference = useSettingsStore(state => state.saved.locale ?? "auto");
  const [saveFailed, setSaveFailed] = useState(false);
  const locale = currentLocale();

  function select(next: LocalePreference) {
    setSaveFailed(settingsStore.saveLocale(next).status !== "saved");
  }

  return (
    <section className="space-y-3 rounded-2xl border border-cyan-400/30 bg-[#1b1b1f] p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-3">
        <Globe size={18} className="shrink-0 text-cyan-400" aria-hidden="true" />
        <h3 id={groupId} className="text-sm font-bold text-white">{t("language.title")}</h3>
        <span className="ml-auto rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-200">{t("language.immediate")}</span>
      </div>
      <fieldset aria-labelledby={groupId} className="grid min-w-0 grid-cols-2 gap-2 @min-[34rem]:grid-cols-4">
        {preferences.map(option => (
          <label key={option} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 has-checked:border-cyan-400/55 has-checked:bg-cyan-400/10 has-focus-visible:ring-2 has-focus-visible:ring-cyan-300">
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-white" lang={option === "auto" ? undefined : option}>{option === "auto" ? t("language.auto") : languageNames[option]}</span>
              <span className="mt-1 block text-[10px] text-slate-400">{option === "auto" ? t("language.system") : t(languageDescriptions[option])}</span>
            </span>
            <input
              type="radio"
              name={groupId}
              value={option}
              checked={preference === option}
              onChange={() => select(option)}
              className="mt-0.5 size-3 shrink-0 accent-cyan-400"
            />
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.025] px-2.5 py-2 text-xs text-slate-300">
        <p>{t("language.note")}</p>
        <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-bold text-emerald-200" role="status">
          {t("language.active", { language: languageNames[locale] })}
        </span>
      </div>
      {saveFailed ? <p className="text-xs text-red-300" role="alert">{t("language.saveFailed")}</p> : null}
    </section>
  );
}

export function RoomLanguageSettings() {
  const t = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" title={t("language.title")} aria-label={t("language.title")} onClick={() => dialog.current?.showModal()}
        className="inline-flex shrink-0 items-center justify-center rounded-lg border border-white/15 bg-[#1b1b1f] p-2 text-cyan-200 hover:border-cyan-400/60">
        <Globe size={16} aria-hidden="true" />
      </button>
      <dialog ref={dialog} aria-label={t("language.title")} className="fixed inset-0 m-auto w-[min(36rem,92vw)] max-w-none rounded-2xl bg-[#1b1b1f] p-3 text-white backdrop:bg-black/65">
        <div className="@container">
          <LanguageSettingsSection />
          <form method="dialog" className="mt-3 flex justify-end">
            <button className="rounded-lg border border-white/15 px-3 py-1.5 text-sm font-bold">{t("common.close")}</button>
          </form>
        </div>
      </dialog>
    </>
  );
}
