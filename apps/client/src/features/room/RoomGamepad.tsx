import { translate, useText } from "../../i18n";
import React, { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import { listGamepads, listenToGamepadDevices, listenToGamepadInput, type GamepadInput, type GamepadSnapshot } from "../gamepad/gamepad-bridge";
import type { GamepadBindings } from "../gamepad/gamepad-settings-model";
import { isTauriRuntime } from "../../services/tauri-bridge";
import { playRoomPadFeedback } from "../../services/voice-announcer";
import { roomStore } from "../../stores/room-store";
import { sourceStore, useSourceStore } from "../../stores/source-store";
import type { DakenCursorCardState } from "./daken-cursor-pick";
import { INITIAL_CHAT_PAD_GUIDE, type ChatPadGuideState } from "./quick-chat-pad";
import {
  advanceSkipHold, getChatPadGuide, getPickerPadGuide, isRoomPadLocked, moveRoomPadTarget, roomPadTargets,
  type PadFeedback, type RoomPadGuideCopy, type RoomPadPhase, type RoomPadTarget, type SkipHold,
} from "./room-gamepad-model";

export interface RoomPadView {
  target: RoomPadTarget | null;
  pickerFocused: boolean;
  chatFocused: boolean;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  setChatGuide: (guide: ChatPadGuideState | null) => void;
  inlineChat: boolean;
  bindings: GamepadBindings;
  skipPercent: number;
  skipComplete: boolean;
}

const RoomPadContext = createContext<RoomPadView | null>(null);

export function useRoomPad(): RoomPadView | null {
  return useContext(RoomPadContext);
}

export function PadBadge() {
  return <span className="gp-pad-badge" aria-hidden="true">PAD</span>;
}

export function padFocusClass(focused: boolean) {
  return focused ? "relative gp-focused" : "";
}

export function RoomPadButton({ target, className, children, ...props }: ComponentPropsWithoutRef<"button"> & { target: RoomPadTarget }) {
  const focused = useRoomPad()?.target === target;
  return <button {...props} className={focused ? `${className ?? ""} ${padFocusClass(true)}` : className}>
    {children}{focused && <PadBadge />}
  </button>;
}

export function padButtonLabel(binding: GamepadBindings[keyof GamepadBindings]) {
  return binding.label.replace(/ ボタン$/, "");
}

type PadCommand = (input: GamepadInput) => PadFeedback | void;

interface RoomGamepadProps {
  children: ReactNode;
  bindings: GamepadBindings;
  requestedDeviceId: string | null;
  roomScope: string;
  playing: boolean;
  phase: RoomPadPhase;
  dialog: boolean;
  blocked: boolean;
  canRematch: boolean;
  isHost: boolean;
  primaryDisabled: boolean;
  skipRound: number | null;
  picker: { card: DakenCursorCardState; selectedCandidate: number; refreshing: boolean; canSubmit: boolean };
  onPickInput: PadCommand;
  onChatInput: PadCommand;
  onTarget: (target: RoomPadTarget) => PadFeedback;
  onSkip: () => boolean;
}

export function RoomGamepad({
  children, bindings, requestedDeviceId, roomScope, playing, phase, dialog, blocked, canRematch,
  isHost, primaryDisabled, skipRound, picker, onPickInput, onChatInput, onTarget, onSkip,
}: RoomGamepadProps) {
  const screenMode = useSourceStore(state => state.dakenScreenMode);
  const counterConnected = useSourceStore(state => state.connectionStatus === "RUNNING");
  const locked = isRoomPadLocked(playing ? "PLAYING" : undefined, screenMode);
  const skipScope = !locked || skipRound === null || blocked ? null : JSON.stringify([roomScope, skipRound, bindings.skip]);
  const [device, setDevice] = useState<GamepadSnapshot | null>(null);
  const deviceRef = useRef<GamepadSnapshot | null>(null);
  const [hold, setHold] = useState<SkipHold | null>(null);
  const holdRef = useRef<SkipHold | null>(null);
  const navScope = JSON.stringify([roomScope, phase]);
  const initialNav = { scope: navScope, target: null as RoomPadTarget | null, chatOpen: phase === "submitted" };
  const [nav, setNav] = useState(initialNav);
  const [chatGuide, setChatGuide] = useState<ChatPadGuideState | null>(null);
  const [dialogTarget, setDialogTarget] = useState<RoomPadTarget>("stay");
  if (nav.scope !== navScope) setNav(initialNav);
  if (!dialog && dialogTarget !== "stay") setDialogTarget("stay");
  const currentNav = nav.scope === navScope ? nav : initialNav;
  const targets = roomPadTargets(phase, dialog, canRematch);
  const storedTarget = dialog ? dialogTarget : currentNav.target;
  const target = storedTarget !== null && targets.includes(storedTarget) ? storedTarget : targets[0] ?? null;
  const chatOpen = currentNav.chatOpen && (phase === "lobby" || phase === "submitted");
  const chatFocused = chatOpen && !dialog && !locked && !blocked;
  const focusedTarget = locked || blocked || chatFocused ? null : target;

  function setChatOpen(open: boolean) {
    setNav({ ...currentNav, chatOpen: open, target: "chat" });
  }

  function updateHold(next: SkipHold | null) {
    if (next === holdRef.current) return;
    holdRef.current = next;
    setHold(next);
  }

  useEffect(() => {
    updateHold(null);
  }, [skipScope, requestedDeviceId]);

  const receive = useEffectEvent((input: GamepadInput) => {
    const selected = deviceRef.current;
    if (selected?.failed || selected?.requestedDeviceId !== requestedDeviceId ||
      selected.selectedDeviceId !== input.deviceId) return;
    if (input.kind === "skipProgress" || input.kind === "skipCancelled" || input.kind === "skipCompleted") {
      const previous = holdRef.current;
      const next = advanceSkipHold(previous, skipScope, input);
      updateHold(next);
      if (next?.complete && next !== previous) {
        const sent = onSkip();
        if (!sent) updateHold(null);
        void playRoomPadFeedback(sent ? "confirm" : "error");
      }
      return;
    }
    // Read the current stores as well as the rendered state, before dispatching into the picker.
    if (blocked || locked || isRoomPadLocked(roomStore.getState().snapshot?.room_state, sourceStore.getState().dakenScreenMode)) return;
    if (input.kind === "raw") return;
    let feedback: PadFeedback | void = undefined;
    if (dialog) {
      if (input.kind === "move" && (input.direction === "left" || input.direction === "right")) {
        setDialogTarget(moveRoomPadTarget(targets, target, input.direction) ?? "stay");
      } else if (input.kind === "press" && input.action === "cancel") {
        feedback = onTarget("stay");
      } else if (input.kind === "press" && input.action === "confirm" && target !== null) {
        feedback = onTarget(target);
      }
    } else if (phase === "picker") {
      feedback = onPickInput(input);
    } else if (chatOpen) {
      feedback = onChatInput(input);
    } else if (input.kind === "move") {
      setNav({ ...currentNav, target: moveRoomPadTarget(targets, target, input.direction) });
    } else if (input.action === "confirm" && target !== null) {
      if (target === "chat") {
        setChatOpen(true);
        feedback = "confirm";
      } else {
        feedback = onTarget(target);
      }
    }
    if (feedback) void playRoomPadFeedback(feedback);
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const stops: (() => void)[] = [];
    function accept(next: GamepadSnapshot) {
      if (disposed || (deviceRef.current?.revision ?? -1) > next.revision) return;
      if (next.failed || deviceRef.current?.selectedDeviceId !== next.selectedDeviceId) updateHold(null);
      deviceRef.current = next;
      setDevice(next);
    }
    async function subscribe() {
      const stopDevices = await listenToGamepadDevices(accept);
      if (disposed) return stopDevices();
      stops.push(stopDevices);
      try {
        accept(await listGamepads());
      } catch (error) {
        if (!disposed) console.warn("現在のゲームパッド接続を確認できませんでした。", error);
      }
      if (disposed) return;
      const stopInput = await listenToGamepadInput(input => { if (!disposed) receive(input); });
      if (disposed) stopInput();
      else stops.push(stopInput);
    }
    void subscribe().catch(error => console.warn("ルームのゲームパッド入力を受け取れませんでした。", error));
    return () => {
      disposed = true;
      stops.forEach(stop => stop());
    };
  }, []);

  const selectedPad = device && !device.failed && device.requestedDeviceId === requestedDeviceId
    ? device.devices.find(entry => entry.id === device.selectedDeviceId) : undefined;
  const visibleHold = skipScope !== null && hold?.scope === skipScope ? hold : null;
  const view: RoomPadView = {
    target: focusedTarget, pickerFocused: phase === "picker" && !dialog && !blocked && !locked,
    chatFocused, chatOpen, setChatOpen, setChatGuide, inlineChat: phase === "lobby", bindings,
    skipPercent: visibleHold?.percent ?? 0, skipComplete: visibleHold?.complete ?? false,
  };

  return (
    <RoomPadContext.Provider value={view}>
      <div className="gp-room-surface">{children}</div>
      <RoomPadGuide bindings={bindings} locked={locked} skipAvailable={skipScope !== null}
        deviceName={selectedPad?.name} counterConnected={counterConnected} phase={phase}
        target={target} dialog={dialog} blocked={blocked} chat={chatOpen ? chatGuide ?? INITIAL_CHAT_PAD_GUIDE : null}
        isHost={isHost} primaryDisabled={primaryDisabled} canRematch={canRematch} picker={picker} />
    </RoomPadContext.Provider>
  );
}

interface RoomPadGuideProps {
  bindings: GamepadBindings;
  locked: boolean;
  skipAvailable: boolean;
  deviceName?: string | undefined;
  counterConnected: boolean;
  phase: RoomPadPhase;
  target: RoomPadTarget | null;
  dialog: boolean;
  blocked: boolean;
  chat: ChatPadGuideState | null;
  isHost: boolean;
  primaryDisabled: boolean;
  canRematch: boolean;
  picker: RoomGamepadProps["picker"];
}

function guideCopy(props: RoomPadGuideProps): RoomPadGuideCopy {
  const { phase, target, dialog, blocked, chat, isHost, primaryDisabled, canRematch, picker } = props;
  if (blocked) return { phase: translate("pad.room"), hint: translate("pad.checkScreen") };
  if (dialog) return { phase: translate("pad.leaveConfirm"), move: translate("pad.select"), moveKey: "← →", confirm: target === "confirm-leave" ? translate("match.leaveRoom") : translate("common.cancel"), cancel: translate("common.close") };
  if (chat) return getChatPadGuide(chat, phase);
  if (phase === "picker") {
    const copy = getPickerPadGuide(picker.card, picker.selectedCandidate);
    return { ...copy, moveKey: "↑ ↓", confirm: picker.canSubmit ? copy.confirm : undefined, refresh: picker.refreshing ? undefined : copy.refresh };
  }
  if (phase === "lobby") return {
    phase: translate("pad.lobby"), move: translate("pad.moveFocus"),
    confirm: target === "chat" ? translate("pad.openChat") : target === "leave" ? translate("match.leave") : primaryDisabled ? undefined : isHost ? translate("pad.startMatch") : translate("pad.toggleReady"),
  };
  if (phase === "submitted") return { phase: translate("pad.submittedWaiting"), confirm: translate("pad.openChat") };
  if (phase === "closed") return { phase: translate("pad.finalResult"), move: canRematch ? translate("pad.switchButton") : undefined, moveKey: "← →", confirm: target === "rematch" ? translate("match.rematch") : translate("match.backToRoomList") };
  return { phase: translate("pad.room") };
}

export function RoomPadGuide(props: RoomPadGuideProps) {
  const t = useText();
  const { locked, skipAvailable, bindings, deviceName, counterConnected } = props;
  const copy = guideCopy(props);
  const key = (action: keyof GamepadBindings, label: string | undefined, suffix = "") => label && (
    <span className="gp-guide-action"><kbd>{padButtonLabel(bindings[action])}{suffix}</kbd>{label}</span>
  );
  return (
    <aside className={`gp-guide-bar${locked ? " gp-guide-locked" : ""}`} aria-label={t("pad.guide")}>
      <span className="gp-guide-phase">{locked ? <><LockKeyhole size={13} />{t("pad.lockedPlaying")}</> : copy.phase}</span>
      <div className="gp-guide-actions">
        {locked ? <>
          <span>{t("pad.inputsLocked")}</span>
          {skipAvailable
            ? <span className="gp-guide-action"><kbd>{padButtonLabel(bindings.skip)}  {t("pad.hold")}</kbd>{t("match.skipNow")}</span>
            : <span>{t("pad.skipUnavailable")}</span>}
        </> : <>
          {copy.move && <span className="gp-guide-action"><kbd>{copy.moveKey ?? t("pad.dpadShort")}</kbd>{copy.move}</span>}
          {key("confirm", copy.confirm, copy.confirmKeySuffix)}
          {key("cancel", copy.cancel)}
          {copy.hint && <span>{copy.hint}</span>}
          {key("refresh", copy.refresh)}
        </>}
      </div>
      <div className="gp-guide-status">
        <span className="gp-status-pill" data-status={deviceName ? "connected" : "offline"} title={deviceName}>
          PAD: {deviceName ?? t("match.disconnected")}
        </span>
        <span className="gp-status-pill" data-status={!counterConnected ? "offline" : locked ? "playing" : "counter"}>
          {t("pad.tracker")} {!counterConnected ? t("match.disconnected") : locked ? t("pad.playing") : t("match.connected")}
        </span>
      </div>
    </aside>
  );
}
