import { useText } from "../../i18n";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft, MessageSquare, Package, Plug, Settings, User } from "lucide-react";

export const settingsCategories = {
  basic: { label: "settings.basic", icon: User },
  songs: { label: "settings.songs", icon: Package },
  tools: { label: "glossary.toolsCategory", icon: Plug },
  advanced: { label: "settings.advanced", icon: Settings },
  other: { label: "settings.other", icon: MessageSquare },
} as const;

export type SettingsCategory = keyof typeof settingsCategories;
const categories = Object.keys(settingsCategories) as SettingsCategory[];
const desktopQuery = "(min-width: 1024px)";

export interface SettingsBadgeProps {
  label: string;
  tone: "warning" | "success" | "neutral";
}

const badgeTones = {
  warning: "border-amber-400/35 bg-amber-400/10 text-amber-200",
  success: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  neutral: "border-white/10 bg-white/5 text-slate-300",
};

export function SettingsBadge({ label, tone }: SettingsBadgeProps) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px] leading-none font-bold whitespace-nowrap ${badgeTones[tone]}`}>
      {label}
    </span>
  );
}

interface SettingsNavigationProps {
  active: SettingsCategory;
  status: Record<SettingsCategory, { summary: string; badge?: SettingsBadgeProps | undefined }>;
  onSelect: (category: SettingsCategory) => void;
  onBack: () => void;
}

export function SettingsNavigation({ active, status, onSelect, onBack }: SettingsNavigationProps) {
  const t = useText();
  const [vertical, setVertical] = useState(() =>
    typeof window !== "undefined" && (window.matchMedia?.(desktopQuery).matches ?? false),
  );

  useEffect(() => {
    const query = window.matchMedia?.(desktopQuery);
    if (!query) return;
    const update = () => setVertical(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = categories.indexOf(active);
    const previous = vertical ? "ArrowUp" : "ArrowLeft";
    const next = vertical ? "ArrowDown" : "ArrowRight";
    let target: SettingsCategory;
    switch (event.key) {
      case previous:
        target = categories[(index - 1 + categories.length) % categories.length]!;
        break;
      case next:
        target = categories[(index + 1) % categories.length]!;
        break;
      case "Home":
        target = "basic";
        break;
      case "End":
        target = "other";
        break;
      default:
        return;
    }
    event.preventDefault();
    onSelect(target);
    event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${target}`)?.focus();
  }

  return (
    <aside className="shrink-0 border-b border-white/10 bg-[#17181d] px-3 pt-3 pb-3 sm:px-4 lg:flex lg:w-[244px] lg:flex-col lg:overflow-y-auto lg:border-r lg:border-b-0 lg:p-3.5 lg:pt-5">
      <header className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 lg:mb-3 lg:block lg:border-b lg:border-white/10 lg:px-1.5 lg:pb-3.5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs font-bold text-gray-400 hover:text-white lg:mb-2.5"
        >
          <ChevronLeft size={15} aria-hidden="true" />  {t("common.back")}
        </button>
        <h1 className="flex items-center gap-2 text-sm font-black italic tracking-tight text-white uppercase lg:text-lg">
          <Settings size={18} className="text-cyan-400" aria-hidden="true" /> {t("settings.title")}
        </h1>
      </header>
      <div
        role="tablist"
        aria-label={t("settings.categories")}
        aria-orientation={vertical ? "vertical" : "horizontal"}
        onKeyDown={handleKeyDown}
        className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1"
      >
        {categories.map(category => {
          const { label, icon: Icon } = settingsCategories[category];
          const { summary, badge } = status[category];
          const selected = active === category;
          const tabId = `settings-tab-${category}`;
          return (
            <button
              key={category}
              type="button"
              role="tab"
              id={tabId}
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              aria-controls={`settings-panel-${category}`}
              aria-labelledby={`${tabId}-label`}
              aria-describedby={`${tabId}-status`}
              onClick={() => onSelect(category)}
              className={`relative flex items-center gap-1.5 rounded-full border px-2 py-1.5 text-left text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-cyan-300 sm:px-2.5 lg:items-start lg:gap-2.5 lg:rounded-xl lg:px-3 lg:py-2.5 lg:text-[13px] ${selected
                ? "border-cyan-400/35 bg-cyan-500/[0.13] text-white lg:before:absolute lg:before:inset-y-2 lg:before:left-0 lg:before:w-[3px] lg:before:rounded-r-full lg:before:bg-cyan-400"
                : "border-white/10 bg-white/[0.03] text-gray-300 hover:bg-white/10 lg:border-transparent lg:bg-transparent"}`}
            >
              <Icon size={16} className={`shrink-0 lg:mt-0.5 ${selected ? "text-cyan-400" : "text-gray-400"}`} aria-hidden="true" />
              <span className="contents lg:block lg:min-w-0 lg:flex-1">
                <span className="contents lg:flex lg:items-center lg:justify-between lg:gap-1">
                  <span id={`${tabId}-label`}>{t(label)}</span>
                  {badge ? (
                    <>
                      <span className="sr-only lg:not-sr-only" aria-hidden="true"><SettingsBadge {...badge} /></span>
                      {badge.tone !== "neutral" ? (
                        <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full lg:hidden ${badge.tone === "warning" ? "bg-amber-400" : "bg-emerald-400"}`} />
                      ) : null}
                    </>
                  ) : null}
                </span>
                <span aria-hidden="true" className="hidden lg:mt-0.5 lg:block lg:text-[11px] lg:leading-snug lg:font-medium lg:text-gray-400">
                  {summary}
                </span>
                <span id={`${tabId}-status`} hidden>{[badge?.label, summary].filter(Boolean).join("。")}</span>
              </span>
            </button>
          );
        })}
      </div>
      <footer className="mt-auto hidden pt-4 text-[11px] font-medium text-gray-400 lg:block">
        <p className="border-t border-white/10 px-1.5 pt-2.5">{t("settings.changesAutosave")}</p>
      </footer>
    </aside>
  );
}

export function SettingsCategoryPanel({ category, active, children }: {
  category: SettingsCategory;
  active: SettingsCategory;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`settings-panel-${category}`}
      aria-labelledby={`settings-tab-${category}`}
      tabIndex={0}
      hidden={category !== active}
      className="space-y-5 focus-visible:outline-2 focus-visible:outline-cyan-300"
    >
      {category === active ? children : null}
    </div>
  );
}
