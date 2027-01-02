import { useText } from "../../i18n";
import { Check, ChevronDown, Copy, Monitor, PanelsTopLeft, Radio, Tv } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isTauriRuntime } from "../../services/tauri-bridge";
import { useSettingsStore } from "../../stores/settings-store";
import { buildOverlayUrl, OVERLAY_LAYOUTS, type OverlayLayout } from "./overlay-layout";
import { retryOverlayStartup, useOverlayStatus } from "./overlay-publisher";

function useOverlayClipboard() {
  const [feedback, setFeedback] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), feedback === "failed" ? 5_000 : 2_000);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return {
    feedback,
    async copy(url: string) {
      try {
        await navigator.clipboard.writeText(url);
        setFeedback("copied");
      } catch {
        setFeedback("failed");
      }
    },
  };
}

interface SettingsProps {
  enabled: boolean;
  layout: OverlayLayout;
  lite: boolean;
  focus: boolean;
  onEnabled: (enabled: boolean) => void;
  onLayout: (layout: OverlayLayout) => void;
  onLite: (lite: boolean) => void;
}

export function OverlaySettings({ enabled, layout, lite, focus, onEnabled, onLayout, onLite }: SettingsProps) {
  const t = useText();
  const status = useOverlayStatus();
  const [highlighted, setHighlighted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { feedback, copy } = useOverlayClipboard();
  const desktop = isTauriRuntime();
  const url = enabled && status.port !== null ? buildOverlayUrl(status.port, layout, { lite }) : null;
  const error = enabled && (!desktop || status.error !== null);
  const badge = !enabled ? t("common.off") : error ? t("obs.startFailed")
    : !url ? t("obs.starting") : status.fallback ? t("obs.fallbackPort") : t("obs.ready");
  const badgeTone = !enabled ? "border-slate-500/40 text-slate-300"
    : error ? "border-red-400/40 bg-red-400/10 text-red-200"
    : url && !status.fallback ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
    : "border-amber-400/40 bg-amber-400/10 text-amber-200";

  useEffect(() => {
    if (!focus) {
      setHighlighted(false);
      return;
    }
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
    setHighlighted(true);
    const timer = window.setTimeout(() => setHighlighted(false), 2_600);
    return () => window.clearTimeout(timer);
  }, [focus]);

  return (
    <section aria-labelledby="settings-obs-overlay" className={`rounded-2xl border bg-slate-950/35 p-4 text-slate-100 transition-colors sm:p-5 ${highlighted ? "border-cyan-400 ring-2 ring-cyan-400/30" : "border-sky-400/30"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Tv size={19} className="text-cyan-300" aria-hidden="true" />
            <h2 id="settings-obs-overlay" ref={heading} tabIndex={-1} className="scroll-mt-20 text-base font-bold">{t("obs.integration")}</h2>
            <span role="status" className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${badgeTone}`}>{badge}</span>
          </div>
          <p className="mt-2 text-sm text-slate-300">{t("obs.description")}</p>
        </div>
        <button
          type="button" role="switch" aria-label={t("obs.enable")} aria-checked={enabled}
          onClick={() => onEnabled(!enabled)}
          className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-2 text-xs font-bold ${enabled ? "border-cyan-400/50 bg-cyan-400/15 text-cyan-100" : "border-white/15 bg-white/5 text-slate-300"}`}
        >
          {enabled ? "ON" : "OFF"}<span aria-hidden="true" className={`size-3 rounded-full ${enabled ? "bg-cyan-300" : "bg-slate-500"}`} />
        </button>
      </div>
      {error ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-100">
          <p role="alert">{desktop ? t("obs.tryAgain") : t("obs.desktopOnly")}</p>
          {desktop ? <button type="button" className="rounded border border-red-300/50 px-2 py-1 font-bold hover:bg-red-300/15" onClick={retryOverlayStartup}>{t("common.retry")}</button> : null}
        </div>
      ) : null}
      {url && status.fallback ? <p className="mt-3 text-sm text-amber-200">{t("obs.replaceUrl")}</p> : null}
      <fieldset disabled={!enabled} className="mt-4 grid gap-2 disabled:opacity-60 sm:grid-cols-2">
        <legend className="mb-2 text-xs font-bold text-slate-300">{t("obs.layout")}</legend>
        {OVERLAY_LAYOUTS.map(option => (
          <label key={option.id} className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 ${layout === option.id ? "border-cyan-400/60 bg-cyan-400/10" : "border-white/10 bg-white/5"} ${enabled ? "cursor-pointer hover:border-cyan-400/60" : ""}`}>
            <input type="radio" name="overlay-layout" value={option.id} checked={layout === option.id} onChange={() => onLayout(option.id)} className="mt-1 accent-cyan-400" />
            {option.id === "panel" ? <PanelsTopLeft size={17} className="mt-0.5 text-cyan-300" aria-hidden="true" /> : <Monitor size={17} className="mt-0.5 text-cyan-300" aria-hidden="true" />}
            <span className="min-w-0">
              <strong className="block text-sm">{t(option.label)}</strong>
              <span className="mt-1 block text-xs text-slate-300">{t(option.use)} · {option.size}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="mt-3 flex w-fit items-center gap-2 text-sm font-bold text-slate-300 has-disabled:opacity-60">
        <input type="checkbox" role="switch" checked={lite} disabled={!enabled} onChange={event => onLite(event.currentTarget.checked)}
          className="size-4 accent-cyan-400" />
        {t("obs.liteMode")}
      </label>
      <div className="mt-4">
        <label htmlFor="overlay-url" className="text-xs font-bold text-slate-300">{t("obs.browserSourceUrl")}</label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <input id="overlay-url" type="text" readOnly disabled={!url} value={url ?? ""}
            placeholder={enabled ? t("obs.urlWhenReady") : t("obs.urlWhenEnabled")}
            onFocus={event => event.currentTarget.select()}
            className="min-w-0 flex-[1_1_13rem] rounded-lg border border-white/10 bg-slate-950 px-3 py-2 font-mono text-xs text-sky-100 disabled:text-slate-400" />
          <button type="button" disabled={!url} onClick={() => { if (url) void copy(url); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-2 text-xs font-bold text-cyan-100 enabled:hover:bg-cyan-400/20 disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-400">
            {feedback === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}  {t("obs.copyUrl")}
          </button>
        </div>
        {url && feedback ? <p role="status" className="mt-1 text-xs text-slate-300">{feedback === "copied" ? t("obs.urlCopied") : t("obs.copyManually")}</p> : null}
      </div>
      <div className="mt-3 space-y-2 text-xs text-slate-300">
        <details className="rounded-lg border border-white/10 px-3 py-2">
          <summary className="cursor-pointer font-bold">{t("obs.setup")}</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>{t("obs.addBrowser")}</li>
            <li>{t("obs.pasteUrl")}</li>
            <li>{t("obs.setSize")}</li>
          </ol>
          <p className="mt-2">{t("obs.setFrameRate")}</p>
          <p className="mt-2">{t("obs.transparentAndReconnect")}</p>
        </details>
        <details className="rounded-lg border border-white/10 px-3 py-2 [overflow-wrap:anywhere]">
          <summary className="cursor-pointer font-bold">{t("glossary.technicalDetails")}</summary>
          <div className="mt-2 space-y-1">
            <p>{t("obs.address")} <code>127.0.0.1</code>{t("obs.localOnly")}</p>
            <p>{t("obs.actualPort")} <code>{status.port ?? "—"}</code>{t("obs.defaultPortPrefix")} <code>18181</code>）</p>
            {status.error ? <p>{t("obs.errorDetails")} <code>{status.error}</code></p> : null}
            <p>{t("obs.reloadSource")}</p>
          </div>
        </details>
      </div>
    </section>
  );
}

export function OverlayLobbyShortcut({ layout, onOpenSettings }: { layout: OverlayLayout; onOpenSettings: () => void }) {
  const t = useText();
  const status = useOverlayStatus();
  const enabled = useSettingsStore(state => state.saved.obsOverlayEnabled === true);
  const lite = useSettingsStore(state => state.saved.obsOverlayLite === true);
  const port = enabled ? status.port : null;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { feedback, copy } = useOverlayClipboard();
  const button = "inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-bold hover:bg-white/10 focus-visible:outline-offset-[-2px]";

  function copyLayout(target: OverlayLayout) {
    if (port === null) {
      onOpenSettings();
      return;
    }
    void copy(buildOverlayUrl(port, target, { lite }));
  }

  return (
    <div className="relative shrink-0"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => { if (event.key === "Escape" && open) { setOpen(false); trigger.current?.focus(); } }}>
      <div className={`inline-flex rounded-lg border ${port === null ? "border-white/15 bg-slate-900 text-slate-200" : "border-emerald-400/40 bg-emerald-400/10 text-emerald-100"}`}>
        <button type="button" className={`rounded-l-lg ${button}`} onClick={() => { setOpen(false); copyLayout(layout); }}
          title={port === null ? t("obs.openSettings") : t("obs.copyObsUrl")} aria-label={port === null ? t("obs.openSettings") : t("obs.copyObsUrl")}>
          <Radio size={14} aria-hidden="true" /> OBS {feedback === "copied" ? <Check size={13} aria-hidden="true" /> : null}
        </button>
        {port !== null ? <button ref={trigger} type="button" className={`rounded-r-lg border-l border-emerald-400/30 ${button}`}
          onClick={() => setOpen(current => !current)} aria-label={t("obs.moreActions")} aria-expanded={open}>
          <ChevronDown size={13} aria-hidden="true" />
        </button> : null}
      </div>
      {open && port !== null ? (
        <div className="absolute right-0 top-full z-30 mt-1 w-max max-w-[min(16rem,85vw)] rounded-xl border border-slate-600 bg-slate-900 p-1 text-left text-xs text-slate-100 shadow-lg">
          {OVERLAY_LAYOUTS.map(option => (
            <button key={option.id} type="button" onClick={() => { setOpen(false); trigger.current?.focus(); copyLayout(option.id); }}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800">{t("obs.copyLayout", { layout: t(option.label) })}</button>
          ))}
          <button type="button" onClick={onOpenSettings} className="block w-full rounded-lg border-t border-white/10 px-3 py-2 text-left hover:bg-slate-800">{t("obs.openSettings")}</button>
        </div>
      ) : null}
      {feedback ? (
        <span role="status" className={feedback === "copied" ? "sr-only" : "absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-slate-600 bg-slate-900 p-2 text-xs text-slate-100"}>
          {feedback === "copied" ? t("obs.obsUrlCopied") : t("obs.checkUrl")}
        </span>
      ) : null}
    </div>
  );
}
