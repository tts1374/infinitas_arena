import { useLocale } from "../i18n/LocaleProvider";
import { WEB_RUNTIME } from "../lib/config";

const languages = [
  { locale: "ja", name: "日本語", desktop: "日本語", compact: "JA" },
  { locale: "en", name: "English", desktop: "EN", compact: "EN" },
  { locale: "ko", name: "한국어", desktop: "한국어", compact: "KO" },
] as const;

const sections = [
  { href: "#features", label: "nav.features" },
  { href: "#score-tracker", label: "common.scoreTracker" },
  { href: "#how-to-use", label: "nav.howTo" },
  { href: "#faq", label: "nav.faq" },
] as const;

export function SiteHeader({ landing = false }: { landing?: boolean }) {
  const { locale, selectLocale, t } = useLocale();

  return (
    <header className="sticky top-0 z-20 border-b border-white/10 bg-[#111116]/95">
      <div className={`mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 ${landing ? "md:grid md:grid-cols-[1fr_auto_1fr]" : ""}`}>
        <a href={landing ? "#top" : WEB_RUNTIME.basePath} className="inline-flex w-fit items-center gap-2 whitespace-nowrap text-sm font-black">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px] bg-linear-to-br from-cyan-400 to-blue-500" />
          {t("common.brand")}
        </a>
        {landing && (
          <nav aria-label={t("nav.sections")} className="hidden items-center gap-4 whitespace-nowrap text-sm font-semibold text-gray-400 md:flex">
            {sections.map(({ href, label }) => (
              <a key={href} href={href} className="hover:text-cyan-300">{t(label)}</a>
            ))}
          </nav>
        )}
        <div role="group" aria-label={t("common.language")} className="flex shrink-0 gap-0.5 justify-self-end rounded-xl border border-white/10 bg-[#1C1C22] p-0.5">
          {languages.map(({ locale: option, name, desktop, compact }) => (
            <button
              key={option}
              type="button"
              lang={option}
              aria-label={name}
              aria-pressed={locale === option}
              onClick={() => selectLocale(option)}
              className={`min-h-8 rounded-lg px-2.5 text-xs font-bold whitespace-nowrap ${locale === option ? "bg-cyan-500 text-black" : "text-gray-300 hover:bg-white/10"}`}
            >
              <span className="md:hidden">{compact}</span>
              <span className="hidden md:inline">{desktop}</span>
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}
