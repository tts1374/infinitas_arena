import { useText } from "../../i18n";
import { ChevronRight } from "lucide-react";
import { openExternalUrl } from "../../services/tauri-bridge";
import { SettingsBadge } from "./SettingsNavigation";

export function InitialSettingsGuide({ nameNeeded, toolsNeedCheck, songsUnset, onOpenTools }: {
  nameNeeded: boolean;
  toolsNeedCheck: boolean;
  songsUnset: boolean;
  onOpenTools: () => void;
}) {
  const t = useText();
  if (!nameNeeded && !toolsNeedCheck && !songsUnset) return null;

  const steps = [
    { title: t("guide.player"), needed: nameNeeded, status: nameNeeded ? t("settings.required") : t("settings.configured") },
    { title: t("guide.tracker"), needed: toolsNeedCheck, status: toolsNeedCheck ? t("settings.checkRequired") : t("settings.connected") },
    { title: t("guide.packs"), needed: songsUnset, status: songsUnset ? t("settings.notConfigured") : t("settings.configured") },
  ];

  return (
    <section aria-labelledby="initial-settings-title" className="space-y-3 rounded-xl border border-amber-400/30 bg-amber-400/[0.08] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="initial-settings-title" className="text-sm font-bold text-amber-200">
          {t("guide.title")}
        </h3>
        <button
          type="button"
          onClick={onOpenTools}
          className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-xs font-bold text-cyan-200 hover:bg-cyan-400/20"
        >
          {t("guide.next")} <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
      <ol className="grid gap-2 text-xs font-bold @min-[36rem]:grid-cols-3">
        {steps.map(({ title, needed, status }, index) => (
          <li
            key={title}
            className={`flex flex-wrap items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-gray-100 ${index === 0 && needed ? "border-amber-400/35 bg-amber-400/10" : "border-white/10 bg-[#1b1b1f]"}`}
          >
            <span>{index + 1}. {title}</span>
            <SettingsBadge label={status} tone={needed ? "warning" : "success"} />
            {index === 1 && toolsNeedCheck ? <TrackerReleaseLink /> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

const trackerReleaseUrl = "https://github.com/dj-kata/inf_daken_counter_obsw/releases";

export function TrackerReleaseLink() {
  const t = useText();
  return (
    <a href={trackerReleaseUrl} className="text-xs font-semibold text-cyan-300 underline" onClick={event => {
      event.preventDefault();
      void openExternalUrl(trackerReleaseUrl);
    }}>
      {t("settings.trackerGitHub")}
    </a>
  );
}
