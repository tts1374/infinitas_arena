import { useText } from "../../i18n";
import { Gamepad2, Info, LockKeyhole, RefreshCw, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { isTauriRuntime } from "../../services/tauri-bridge";
import {
  listGamepads, listenToGamepadDevices, listenToGamepadInput,
  type GamepadInput, type GamepadSnapshot,
} from "./gamepad-bridge";
import {
  assignGamepadButton, DEFAULT_GAMEPAD_BINDINGS, FACE_CODES,
  type GamepadAction, type GamepadSettingsValues,
} from "./gamepad-settings-model";

const ACTION_ROWS = [
  { action: "move", title: "pad.move", help: "pad.moveHint" },
  { action: "confirm", title: "pad.confirm", help: "pad.confirmHint" },
  { action: "cancel", title: "common.back", help: "pad.backHint" },
  { action: "refresh", title: "pad.refresh", help: "pad.refreshHint" },
  { action: "skip", title: "pad.skip", help: "pad.skipHint" },
] as const;
type RowAction = typeof ACTION_ROWS[number]["action"];
type Capture = { action: GamepadAction; rejected: boolean };
type Lamp = { action: RowAction; label: string };
const columns = "min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @xs:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @[32rem]:grid-cols-[minmax(0,1fr)_minmax(0,10.5rem)_5rem]";
const buttonClass = "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-xs font-bold text-slate-200 enabled:hover:border-cyan-300/50 disabled:opacity-45";

function useDeviceList(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<GamepadSnapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const desktop = isTauriRuntime();

  function accept(next: GamepadSnapshot) {
    setSnapshot(current => current === null || current.revision <= next.revision ? next : current);
    setUnavailable(false);
  }

  async function refresh() {
    if (!desktop) return;
    setRefreshing(true);
    try {
      accept(await listGamepads());
    } catch {
      setUnavailable(true);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (!enabled || !desktop) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        unlisten = await listenToGamepadDevices(next => { if (!stopped) accept(next); });
        if (stopped) {
          unlisten();
          return;
        }
        const initial = await listGamepads();
        if (!stopped) accept(initial);
      } catch {
        if (!stopped) setUnavailable(true);
      }
    })();
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, [desktop, enabled]);

  return { snapshot, desktop, unavailable, refreshing, refresh };
}

interface Props {
  settings: GamepadSettingsValues;
  onChange: (update: Partial<GamepadSettingsValues>) => void;
}

export function GamepadSettings({ settings, onChange }: Props) {
  const t = useText();
  const { gamepadEnabled: enabled, gamepadDeviceId: savedId, gamepadDeviceName: savedName, gamepadBindings: bindings } = settings;
  const { snapshot, desktop, unavailable, refreshing, refresh } = useDeviceList(enabled);
  const [capture, setCapture] = useState<Capture | null>(null);
  const captureRef = useRef<Capture | null>(null);
  const [lamp, setLamp] = useState<Lamp | null>(null);
  const [inputUnavailable, setInputUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const lampTimer = useRef<number | null>(null);
  const devices = snapshot?.devices ?? [];
  const candidateCount = devices.filter(device => device.iidxCandidate).length;
  const matchesSelection = snapshot !== null && snapshot.requestedDeviceId === savedId;
  const selectedId = enabled && matchesSelection && !unavailable ? snapshot.selectedDeviceId : null;
  const selected = devices.find(device => device.id === selectedId);
  const selectValue = selectedId ?? savedId ?? "";
  const disconnected = savedId !== null && matchesSelection && !unavailable &&
    !snapshot.failed && selected === undefined;
  const savedOption = savedId !== null && !devices.some(device => device.id === selectValue);
  const failed = unavailable || inputUnavailable || snapshot?.failed === true;
  const canTest = !!selected && !failed;

  function updateCapture(next: Capture | null) {
    captureRef.current = next;
    setCapture(next);
  }

  function clearLamp() {
    if (lampTimer.current !== null) window.clearTimeout(lampTimer.current);
    lampTimer.current = null;
    setLamp(null);
  }

  function changeDevice(id: string) {
    const device = devices.find(candidate => candidate.id === id);
    updateCapture(null);
    clearLamp();
    onChange({ gamepadDeviceId: device?.id ?? null, gamepadDeviceName: device?.name ?? null });
  }

  const receive = useEffectEvent((input: GamepadInput) => {
    if (!canTest || input.kind !== "raw" || input.deviceId !== selectedId) return;
    const { button } = input;
    const waiting = captureRef.current;
    if (waiting !== null) {
      const next = assignGamepadButton(bindings, waiting.action, button);
      if (next !== null) {
        updateCapture(null);
        onChange({ gamepadBindings: next });
      } else if (button.direction !== null) {
        updateCapture({ ...waiting, rejected: true });
      }
      return;
    }
    const row = button.direction !== null ? ACTION_ROWS[0] : ACTION_ROWS.find(
      item => item.action !== "move" && bindings[item.action].code === button.code,
    );
    if (!row) return;
    clearLamp();
    setLamp({ action: row.action, label: button.label });
    lampTimer.current = window.setTimeout(() => { setLamp(null); lampTimer.current = null; }, 1_500);
  });

  useEffect(() => {
    captureRef.current = null;
    setCapture(null);
    setLamp(null);
    setInputUnavailable(false);
    if (!selectedId || !desktop) return;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void listenToGamepadInput(event => { if (!stopped) receive(event); })
      .then(dispose => { if (stopped) dispose(); else unlisten = dispose; })
      .catch(() => { if (!stopped) setInputUnavailable(true); });
    return () => {
      stopped = true;
      unlisten?.();
      if (lampTimer.current !== null) window.clearTimeout(lampTimer.current);
      lampTimer.current = null;
    };
  }, [desktop, selectedId, retry]);

  const badge = !enabled ? [t("common.off"), "border-slate-500/40 text-slate-300"]
    : !desktop || failed ? [t("pad.unavailable"), "border-amber-400/40 text-amber-200"]
    : capture ? [t("pad.waitingForBinding"), "border-cyan-400/40 bg-cyan-400/10 text-cyan-200"]
    : canTest ? [t("pad.connected"), "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"]
    : disconnected ? [t("pad.reconnecting"), "border-amber-400/40 bg-amber-400/10 text-amber-200"]
    : !matchesSelection ? [t("pad.checking"), "border-slate-500/40 text-slate-300"]
    : [t("pad.noController"), "border-amber-400/40 text-amber-200"];

  const litRow = lamp !== null ? ACTION_ROWS.find(row => row.action === lamp.action) : null;
  const testMessage = lamp && litRow ? t("pad.inputDetectedRow", { action: t(litRow.title), button: lamp.label })
    : capture ? t("pad.pressButton")
    : canTest ? t("pad.testInput")
    : disconnected ? t("pad.reconnectForTest")
    : t("pad.selectForTest");

  return (
    <section aria-labelledby="settings-gamepad-heading" className={`@container rounded-2xl border bg-slate-950/35 p-4 text-slate-100 sm:p-5 ${enabled ? "border-sky-400/30" : "border-white/10"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <Gamepad2 size={19} className="mt-0.5 shrink-0 text-cyan-300" aria-hidden="true" />
              <h2 id="settings-gamepad-heading" className="text-pretty text-sm font-bold @xs:text-base">{t("pad.title")}</h2>
            </div>
            <span role="status" className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${badge[1]}`}>{badge[0]}</span>
          </div>
        </div>
        <button type="button" role="switch" aria-label={t("pad.enable")} aria-checked={enabled}
          onClick={() => {
            updateCapture(null);
            clearLamp();
            onChange({ gamepadEnabled: !enabled });
          }}
          className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-2 text-xs font-bold ${enabled ? "border-cyan-400/50 bg-cyan-400/15 text-cyan-100" : "border-white/15 bg-white/5 text-slate-300"}`}
        >
          {enabled ? "ON" : "OFF"}<span aria-hidden="true" className={`size-3 rounded-full ${enabled ? "bg-cyan-300" : "bg-slate-500"}`} />
        </button>
      </div>
      <p className="mt-2 text-sm text-slate-300">{t("pad.description")}</p>
      {enabled && (
        <div className="mt-4 space-y-4 border-t border-white/10 pt-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <label htmlFor="settings-gamepad-device" className="font-bold">{t("pad.selectTitle")}</label>
              {snapshot !== null && !unavailable && <span className="text-slate-400">
                {t("pad.detected", { count: devices.length })}{candidateCount > 0 && t("pad.arcadeControllerCount", { count: candidateCount })}
              </span>}
            </div>
            <div className="flex flex-wrap gap-2">
              <select id="settings-gamepad-device" value={selectValue} onChange={event => changeDevice(event.target.value)}
                aria-describedby="settings-gamepad-warning" disabled={!desktop || unavailable}
                title={selected?.name ?? savedName ?? undefined}
                className={`h-9 w-full min-w-0 rounded-lg border bg-slate-950 px-2 text-xs text-slate-100 disabled:opacity-60 @xs:flex-1 @xs:text-sm ${disconnected ? "border-amber-400/50" : "border-white/15"}`}
              >
                <option value="">{t("pad.selectController")}</option>
                {savedOption && <option value={savedId}>{savedName ?? t("pad.previousController")}（{disconnected ? t("pad.previousDisconnected") : t("pad.previous")}）</option>}
                {devices.map(device => {
                  const sameName = devices.filter(other => other.name === device.name);
                  const number = sameName.length > 1 ? ` #${sameName.indexOf(device) + 1}` : "";
                  return (
                    <option key={device.id} value={device.id}>
                      {device.name}{number}{device.iidxCandidate ? t("pad.arcadeControllerWarning") : ""}
                    </option>
                  );
                })}
              </select>
              <button type="button" className={`${buttonClass} ml-auto`} disabled={!desktop || refreshing}
                onClick={() => {
                  if (inputUnavailable) setRetry(attempt => attempt + 1);
                  void refresh();
                }}>
                <RefreshCw size={14} aria-hidden="true" />  {t("pad.reload")}
              </button>
            </div>
            <p id="settings-gamepad-warning" className="flex items-start gap-1.5 text-xs font-semibold text-amber-200">
              <TriangleAlert size={14} className="shrink-0" aria-hidden="true" />
              {t("pad.noArcadeController")}
            </p>
            {disconnected && (
              <div role="status" className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-100 [overflow-wrap:anywhere]">
                <p className="font-bold">{t("pad.previousUnavailable", { controller: savedName ?? t("pad.controller") })}</p>
                <p>{t("pad.reconnectHelp")}</p>
              </div>
            )}
            {(!desktop || failed) && (
              <p role="status" className="text-xs text-amber-100">
                {!desktop ? t("pad.desktopOnly")
                  : t("pad.connectAndReload")}
              </p>
            )}
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">{t("pad.bindings")}</h3>
              <button type="button" className={buttonClass} onClick={() => {
                updateCapture(null);
                clearLamp();
                onChange({ gamepadBindings: DEFAULT_GAMEPAD_BINDINGS });
              }}>
                <RotateCcw size={13} aria-hidden="true" />  {t("pad.reset")}
              </button>
            </div>
            <div className="overflow-hidden rounded-xl border border-white/10 bg-slate-900/55 text-xs">
              <div className={`${columns} hidden bg-slate-800/60 px-3 py-2 text-[11px] font-bold text-slate-300 @xs:grid`}>
                <span>{t("pad.action")}</span><span>{t("pad.binding")}</span><span className="text-right">{t("pad.setting")}</span>
              </div>
              {ACTION_ROWS.map(({ action, title: titleKey, help: helpKey }) => {
                const title = t(titleKey);
                const help = t(helpKey);
                const fixed = action === "move";
                const waiting = capture?.action === action && canTest;
                const rejected = waiting && capture.rejected;
                const lit = lamp?.action === action && canTest && capture === null;
                const binding = fixed ? null : bindings[action];
                const faceIndex = FACE_CODES.findIndex(code => code === binding?.code);
                const label = (faceIndex >= 0 ? selected?.faceLabels[faceIndex] : null) ?? binding?.label ?? t("pad.dpad");
                const rowTone = rejected ? "border-l-rose-400 bg-rose-400/10" : waiting ? "border-l-cyan-400 bg-cyan-400/10"
                  : lit ? "border-l-emerald-400 bg-emerald-400/10" : "border-l-transparent";
                const capTone = waiting ? "border-cyan-400/60 bg-cyan-400/15 text-cyan-100"
                  : lit ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-100" : "border-white/10 bg-slate-950 text-slate-200";
                return (
                  <div key={action} className={`border-t border-white/5 border-l-2 ${rowTone}`}>
                    <div className={`${columns} grid px-2 py-2.5 @xs:px-3`}>
                      <div className="col-span-2 min-w-0 @xs:col-span-1">
                        <p className="font-bold text-slate-100">{title}</p>
                        <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{help}</p>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-1">
                        <span className={`inline-flex min-w-0 items-center gap-1.5 rounded-md border px-1.5 py-1 text-[11px] font-bold ${capTone}`}>
                          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${lit ? "bg-emerald-300 shadow-[0_0_8px_#34d399]" : waiting ? "bg-cyan-300" : "bg-slate-600"}`} />
                          <span className="[overflow-wrap:anywhere]">{waiting ? t("pad.waitingInput") : label}</span>
                        </span>
                        {lit && <span className="rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">{t("pad.inputDetected")}</span>}
                      </div>
                      {fixed ? (
                        <span className="inline-flex items-center justify-self-end gap-1 rounded-md bg-white/5 px-1.5 py-1.5 text-[10px] text-slate-300">
                          <LockKeyhole size={11} aria-hidden="true" />  {t("pad.fixedBinding")}
                        </span>
                      ) : (
                        <button type="button" className={`${buttonClass} justify-self-end ${waiting ? "border-cyan-400/50 bg-cyan-400/15" : ""}`}
                          aria-label={waiting ? t("pad.cancelBinding", { action: title }) : t("pad.assignBinding", { action: title })}
                          disabled={!canTest || (capture !== null && !waiting)} onClick={() => {
                            clearLamp();
                            updateCapture(waiting ? null : { action, rejected: false });
                          }}>
                          {waiting ? t("common.cancel") : t("pad.assign")}
                        </button>
                      )}
                    </div>
                    {waiting && (
                      <p role={rejected ? "alert" : "status"} className={`mx-2 mb-2 flex items-start gap-2 rounded-lg border px-2 py-2 @xs:mx-3 ${rejected ? "border-rose-400/30 bg-rose-400/10 text-rose-100" : "border-cyan-400/30 bg-cyan-400/10 text-cyan-100"}`}>
                        {rejected ? <TriangleAlert size={14} className="shrink-0" aria-hidden="true" /> : <Info size={14} className="shrink-0" aria-hidden="true" />}
                        <span>{rejected ? <><strong>{t("pad.dpadReserved")}</strong>  {t("pad.otherButton")}</>
                          : t("pad.chooseButton", { action: title })}</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <div role="status" className={`mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border px-2 py-2 text-[11px] ${lamp ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-100" : "border-white/10 bg-white/5 text-slate-300"}`}>
              <span>{testMessage}</span>
              <span className="text-slate-400">{t("pad.autosave")}</span>
            </div>
          </div>
          <details className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300">
            <summary className="cursor-pointer font-bold">{t("pad.wirelessTips")}</summary>
            <p className="mt-2">{t("pad.wirelessWake")}</p>
          </details>
        </div>
      )}
    </section>
  );
}
