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
  focus: boolean;
  onEnabled: (enabled: boolean) => void;
  onLayout: (layout: OverlayLayout) => void;
}

export function OverlaySettings({ enabled, layout, focus, onEnabled, onLayout }: SettingsProps) {
  const status = useOverlayStatus();
  const [highlighted, setHighlighted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { feedback, copy } = useOverlayClipboard();
  const desktop = isTauriRuntime();
  const url = enabled && status.port !== null ? buildOverlayUrl(status.port, layout) : null;
  const error = enabled && (!desktop || status.error !== null);
  const badge = !enabled ? "オフ" : error ? "起動エラー"
    : !url ? "起動中" : status.fallback ? "自動ポート切替" : "配信準備完了";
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
            <h2 id="settings-obs-overlay" ref={heading} tabIndex={-1} className="scroll-mt-20 text-base font-bold">OBS オーバーレイ連携</h2>
            <span role="status" className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${badgeTone}`}>{badge}</span>
          </div>
          <p className="mt-2 text-sm text-slate-300">レイアウトを選び、URL を OBS のブラウザソースに追加してください。</p>
        </div>
        <button
          type="button" role="switch" aria-label="OBS オーバーレイ連携を有効化" aria-checked={enabled}
          onClick={() => onEnabled(!enabled)}
          className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-2 text-xs font-bold ${enabled ? "border-cyan-400/50 bg-cyan-400/15 text-cyan-100" : "border-white/15 bg-white/5 text-slate-300"}`}
        >
          {enabled ? "ON" : "OFF"}<span aria-hidden="true" className={`size-3 rounded-full ${enabled ? "bg-cyan-300" : "bg-slate-500"}`} />
        </button>
      </div>
      {error ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-100">
          <p role="alert">{desktop ? "配信を開始できませんでした。再試行してください。" : "デスクトップアプリの設定画面で有効にしてください。"}</p>
          {desktop ? <button type="button" className="rounded border border-red-300/50 px-2 py-1 font-bold hover:bg-red-300/15" onClick={retryOverlayStartup}>再試行</button> : null}
        </div>
      ) : null}
      {url && status.fallback ? <p className="mt-3 text-sm text-amber-200">すでに OBS に追加している場合は、下の URL をコピーして貼り替えてください。</p> : null}
      <fieldset disabled={!enabled} className="mt-4 grid gap-2 disabled:opacity-60 sm:grid-cols-2">
        <legend className="mb-2 text-xs font-bold text-slate-300">レイアウト</legend>
        {OVERLAY_LAYOUTS.map(option => (
          <label key={option.id} className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 ${layout === option.id ? "border-cyan-400/60 bg-cyan-400/10" : "border-white/10 bg-white/5"} ${enabled ? "cursor-pointer hover:border-cyan-400/60" : ""}`}>
            <input type="radio" name="overlay-layout" value={option.id} checked={layout === option.id} onChange={() => onLayout(option.id)} className="mt-1 accent-cyan-400" />
            {option.id === "panel" ? <PanelsTopLeft size={17} className="mt-0.5 text-cyan-300" aria-hidden="true" /> : <Monitor size={17} className="mt-0.5 text-cyan-300" aria-hidden="true" />}
            <span className="min-w-0">
              <strong className="block text-sm">{option.label}</strong>
              <span className="mt-1 block text-xs text-slate-300">{option.use} · {option.size}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="mt-4">
        <label htmlFor="overlay-url" className="text-xs font-bold text-slate-300">ブラウザソース用 URL</label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <input id="overlay-url" type="text" readOnly disabled={!url} value={url ?? ""}
            placeholder={enabled ? "配信準備ができると表示されます" : "連携を ON にすると表示されます"}
            onFocus={event => event.currentTarget.select()}
            className="min-w-0 flex-[1_1_13rem] rounded-lg border border-white/10 bg-slate-950 px-3 py-2 font-mono text-xs text-sky-100 disabled:text-slate-400" />
          <button type="button" disabled={!url} onClick={() => { if (url) void copy(url); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-2 text-xs font-bold text-cyan-100 enabled:hover:bg-cyan-400/20 disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-400">
            {feedback === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} URL をコピー
          </button>
        </div>
        {url && feedback ? <p role="status" className="mt-1 text-xs text-slate-300">{feedback === "copied" ? "URL をコピーしました。" : "コピーできませんでした。URL を選択してコピーしてください。"}</p> : null}
      </div>
      <div className="mt-3 space-y-2 text-xs text-slate-300">
        <details className="rounded-lg border border-white/10 px-3 py-2">
          <summary className="cursor-pointer font-bold">OBS への追加手順（3ステップ）</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>OBS の「ソース」で「ブラウザ」を追加します。</li>
            <li>コピーした URL を貼り付けます。</li>
            <li>幅と高さを、選んだレイアウトの推奨サイズに設定します。</li>
          </ol>
          <p className="mt-2">ルーム未参加時は透明になります。一度開いたソースは接続が切れても自動でつなぎ直します。</p>
        </details>
        <details className="rounded-lg border border-white/10 px-3 py-2 [overflow-wrap:anywhere]">
          <summary className="cursor-pointer font-bold">詳細 / トラブルシューティング</summary>
          <div className="mt-2 space-y-1">
            <p>接続先 <code>127.0.0.1</code>（この端末のみ）</p>
            <p>実ポート <code>{status.port ?? "—"}</code>（既定 <code>18181</code>）</p>
            {status.error ? <p>エラー詳細 <code>{status.error}</code></p> : null}
            <p>アプリ起動前に OBS でソースを追加した場合は、配信準備完了後にソースを再読み込みしてください。</p>
          </div>
        </details>
      </div>
    </section>
  );
}

export function OverlayLobbyShortcut({ layout, onOpenSettings }: { layout: OverlayLayout; onOpenSettings: () => void }) {
  const status = useOverlayStatus();
  const enabled = useSettingsStore(state => state.saved.obsOverlayEnabled === true);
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
    void copy(buildOverlayUrl(port, target));
  }

  return (
    <div className="relative shrink-0"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => { if (event.key === "Escape" && open) { setOpen(false); trigger.current?.focus(); } }}>
      <div className={`inline-flex rounded-lg border ${port === null ? "border-white/15 bg-slate-900 text-slate-200" : "border-emerald-400/40 bg-emerald-400/10 text-emerald-100"}`}>
        <button type="button" className={`rounded-l-lg ${button}`} onClick={() => { setOpen(false); copyLayout(layout); }}
          title={port === null ? "OBS の設定を開く" : "OBS 用 URL をコピー"} aria-label={port === null ? "OBS の設定を開く" : "OBS 用 URL をコピー"}>
          <Radio size={14} aria-hidden="true" /> OBS {feedback === "copied" ? <Check size={13} aria-hidden="true" /> : null}
        </button>
        {port !== null ? <button ref={trigger} type="button" className={`rounded-r-lg border-l border-emerald-400/30 ${button}`}
          onClick={() => setOpen(current => !current)} aria-label="OBS のその他の操作" aria-expanded={open}>
          <ChevronDown size={13} aria-hidden="true" />
        </button> : null}
      </div>
      {open && port !== null ? (
        <div className="absolute right-0 top-full z-30 mt-1 w-max max-w-[min(16rem,85vw)] rounded-xl border border-slate-600 bg-slate-900 p-1 text-left text-xs text-slate-100 shadow-lg">
          {OVERLAY_LAYOUTS.map(option => (
            <button key={option.id} type="button" onClick={() => { setOpen(false); trigger.current?.focus(); copyLayout(option.id); }}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800">{option.label} の URL をコピー</button>
          ))}
          <button type="button" onClick={onOpenSettings} className="block w-full rounded-lg border-t border-white/10 px-3 py-2 text-left hover:bg-slate-800">OBS の設定を開く</button>
        </div>
      ) : null}
      {feedback ? (
        <span role="status" className={feedback === "copied" ? "sr-only" : "absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-slate-600 bg-slate-900 p-2 text-xs text-slate-100"}>
          {feedback === "copied" ? "OBS 用 URL をコピーしました。" : "コピーできませんでした。OBS の設定で URL を確認してください。"}
        </span>
      ) : null}
    </div>
  );
}
