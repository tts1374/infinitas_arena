import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { ChartSearchEntry } from "@infinitas/shared";
import { sourceStore, useSourceStore } from "../../stores/source-store";
import { listenToGamepadInput, type GamepadInput } from "../gamepad/gamepad-bridge";
import {
  createDakenCursorLookup, getDakenCursorCardState, resolveDakenCursor, stageDakenCursorPick,
  type DakenCursorConfirmation, type DakenCursorMatch, type DakenCursorRules,
} from "./daken-cursor-pick";

interface DakenCursorPickerOptions {
  apiBaseUrl: string;
  roomId: string | null;
  roomGeneration: number | undefined;
  unlockFilterKey: string;
  scope: string;
  rules: DakenCursorRules;
  usedKeys: ReadonlySet<string>;
  gamepadEnabled: boolean;
  canSubmit: boolean;
  submitPick: (chart: ChartSearchEntry) => boolean;
}

export function useDakenCursorPicker(options: DakenCursorPickerOptions) {
  const {
    apiBaseUrl, roomId, roomGeneration, unlockFilterKey, scope, rules: { playStyle, levelFilter },
    usedKeys, gamepadEnabled, canSubmit, submitPick,
  } = options;
  const status = useSourceStore(state => state.connectionStatus);
  const select = useSourceStore(state => state.dakenSelect);
  const screenMode = useSourceStore(state => state.dakenScreenMode);
  const [confirmation, setConfirmation] = useState<DakenCursorConfirmation | null>(null);
  const [candidate, setCandidate] = useState<{ key: string; index: number } | null>(null);
  const [refresh, setRefresh] = useState<"idle" | "fetching" | "failed">("idle");
  const [lookupVersion, setLookupVersion] = useState(0);
  const [submitFailed, setSubmitFailed] = useState(false);
  const submittedScope = useRef<string | null>(null);
  const refreshRunning = useRef(false);
  const lookup = useMemo(() => {
    const catalogPartitions = new Map<string, ChartSearchEntry[]>();
    return createDakenCursorLookup((observation, signal) => {
      if (roomId === null) throw new Error("No picking room");
      return resolveDakenCursor(apiBaseUrl, roomId, { playStyle, levelFilter }, observation, signal, catalogPartitions);
    });
  }, [apiBaseUrl, roomId, roomGeneration, unlockFilterKey, playStyle, levelFilter]);
  const connected = status === "RUNNING";
  const observation = roomId !== null && connected && (screenMode === null || screenMode === "select") ? select : null;
  const query = useMemo(() => observation === null ? null : { lookup, observation, lookupVersion }, [lookup, observation, lookupVersion]);
  const [result, setResult] = useState<{ query: NonNullable<typeof query>; match: DakenCursorMatch | "failed" } | null>(null);
  const appliedLookupVersion = useRef(0);

  useEffect(() => {
    if (query === null) return;
    const reload = appliedLookupVersion.current !== query.lookupVersion;
    appliedLookupVersion.current = query.lookupVersion;
    void query.lookup.read(query.observation, match => setResult({ query, match }), reload);
    return query.lookup.cancel;
  }, [query]);

  useEffect(() => {
    if (!canSubmit) {
      submittedScope.current = null;
      setConfirmation(current => current?.submitting ? { ...current, submitting: false } : current);
    }
  }, [canSubmit]);

  const card = getDakenCursorCardState({
    connected, observation, usedKeys, confirmation, scope,
    match: result?.query === query ? result.match : null,
  });
  const candidateKey = card.kind === "UNMATCHED_MASTER"
    ? JSON.stringify([card.observation.title, card.candidates.map(chart => chart.chart_key)]) : "";
  const selectedCandidate = candidate?.key === candidateKey ? candidate.index : 0;

  function sendPick(chart: ChartSearchEntry) {
    if (!canSubmit || submittedScope.current === scope) return false;
    if (!submitPick(chart)) {
      setSubmitFailed(true);
      return false;
    }
    submittedScope.current = scope;
    setSubmitFailed(false);
    return true;
  }

  function decide(index = selectedCandidate) {
    if (roomId === null || !canSubmit || submittedScope.current === scope) return;
    if (card.kind === "CONFIRM_PENDING") {
      if (sendPick(card.chart)) setConfirmation({ scope, chart: card.chart, submitting: true });
      return;
    }
    const staged = stageDakenCursorPick(card, scope, index);
    if (staged) {
      setConfirmation(staged);
      setCandidate(null);
      setSubmitFailed(false);
    }
  }

  function cancel() {
    if (card.kind !== "CONFIRM_PENDING" || submittedScope.current === scope) return;
    setConfirmation(null);
    setSubmitFailed(false);
  }

  async function refetch() {
    if (roomId === null || card.kind === "CONFIRM_PENDING" || refreshRunning.current) return;
    refreshRunning.current = true;
    setRefresh("fetching");
    const ok = await sourceStore.refreshDakenApiState();
    setRefresh(ok ? "idle" : "failed");
    setLookupVersion(version => version + 1);
    refreshRunning.current = false;
  }

  const onGamepad = useEffectEvent((input: GamepadInput) => {
    if (roomId === null || !gamepadEnabled) return;
    if (input.kind === "press") {
      if (input.action === "confirm") decide();
      if (input.action === "cancel") cancel();
      if (input.action === "refresh") void refetch();
    }
    if (input.kind === "move" && card.kind === "UNMATCHED_MASTER" &&
      (input.direction === "up" || input.direction === "down") && card.candidates.length > 0) {
      const delta = input.direction === "up" ? -1 : 1;
      const count = card.candidates.length;
      setCandidate(current => ({
        key: candidateKey,
        index: ((current?.key === candidateKey ? current.index : 0) + delta + count) % count,
      }));
    }
  });

  useEffect(() => {
    if (roomId === null || !gamepadEnabled) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenToGamepadInput(input => { if (!disposed) onGamepad(input); }).then(stop => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(error => console.warn("選曲画面のゲームパッド入力を受け取れませんでした。", error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [roomId, gamepadEnabled]);

  return {
    card,
    selectedCandidate,
    refreshing: refresh === "fetching",
    refreshFailed: refresh === "failed" && card.kind !== "READY_TO_PICK",
    submitFailed: submitFailed && card.kind === "CONFIRM_PENDING",
    decide,
    cancel,
    refetch,
    submitManual(chart: ChartSearchEntry) {
      if (sendPick(chart)) setConfirmation(null);
    },
  };
}
