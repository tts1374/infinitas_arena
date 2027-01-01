import { translate, useText } from "../i18n";
import React from "react";
import { Check, LockKeyhole, MousePointer2, RefreshCw, TriangleAlert, Undo2, Unplug } from "lucide-react";
import type { PlayStyle } from "@infinitas/shared";
import type { GamepadBindings } from "../features/gamepad/gamepad-settings-model";
import { LEVEL_FILTER_LABELS, type DakenCursorCardState, type DakenCursorRules } from "../features/room/daken-cursor-pick";
import { resolveDifficultyPresentation } from "../features/room/presentation-shared";
import { PadBadge, padFocusClass, useRoomPad } from "../features/room/RoomGamepad";

export interface DakenCursorCardProps {
  card: DakenCursorCardState;
  rules: DakenCursorRules;
  selectedCandidate: number;
  gamepadBindings?: GamepadBindings | undefined;
  refreshing?: boolean;
  refreshFailed?: boolean;
  submitFailed?: boolean;
  canSubmit?: boolean;
  firstPickAlreadyChosen?: boolean;
  onDecide: (candidateIndex?: number) => void;
  onCancel: () => void;
  onRefresh: () => void;
}

const themes = {
  READY_TO_PICK: ["ready", "cursor.canPick"],
  CONFIRM_PENDING: ["confirm", "cursor.pinned"],
  NO_SELECTION: ["waiting", "cursor.waiting"],
  RULE_VIOLATION: ["violation", "cursor.ineligible"],
  UNMATCHED_MASTER: ["unmatched", "cursor.chooseCandidate"],
  COUNTER_OFFLINE: ["offline", "cursor.trackerOffline"],
} as const satisfies Record<DakenCursorCardState["kind"], readonly [string, string]>;

function ChartTags({ style, difficulty, level }: { style?: PlayStyle; difficulty: string; level?: number }) {
  const diff = resolveDifficultyPresentation(difficulty);
  return <>
    {style ? <span className="daken-chart-style">{style}</span> : null}
    {diff ? <span className={`daken-chart-diff ${diff.colorClass}`}>{diff.shortLabel}</span> : null}
    {level === undefined ? null : <span className="daken-chart-level">Lv{level}</span>}
  </>;
}

function getViolationCopy(card: Extract<DakenCursorCardState, { kind: "RULE_VIOLATION" }>, rules: DakenCursorRules, firstPickAlreadyChosen: boolean) {
  switch (card.violation) {
    case "STYLE": return [translate("cursor.styleMismatch", { style: rules.playStyle }), translate("cursor.changeStyle", { style: rules.playStyle })];
    case "LEVEL": return [translate("cursor.levelMismatch", { level: card.chart.level, filter: LEVEL_FILTER_LABELS[rules.levelFilter] }), translate("cursor.chooseMatching")];
    case "UNLOCK": return [translate("cursor.unlockMismatch"), translate("cursor.chooseCommon")];
    case "DUPLICATE": return firstPickAlreadyChosen
      ? [translate("cursor.alreadyFirst"), translate("cursor.pickDifferentSecond")]
      : [translate("cursor.alreadyPicked"), translate("cursor.chooseOtherSong")];
  }
}

export function DakenCursorCard({
  card, rules, selectedCandidate, gamepadBindings: assignedBindings, refreshing = false, refreshFailed = false,
  submitFailed = false, canSubmit = true, firstPickAlreadyChosen = false, onDecide, onCancel, onRefresh,
}: DakenCursorCardProps) {
  const t = useText();
  const pad = useRoomPad();
  const gamepadBindings = pad?.pickerFocused === false ? undefined : assignedBindings;
  const [theme, statusKey] = themes[card.kind];
  const defaultStatus = t(statusKey);
  const confirm = card.kind === "CONFIRM_PENDING";
  const offline = card.kind === "COUNTER_OFFLINE";
  const waiting = card.kind === "NO_SELECTION";
  const unresolved = card.kind === "UNMATCHED_MASTER";
  const violation = card.kind === "RULE_VIOLATION";
  const cardFocused = pad?.pickerFocused === true && (!unresolved || card.candidates.length === 0);
  const violationCopy = violation ? getViolationCopy(card, rules, firstPickAlreadyChosen) : undefined;
  const keycap = (action: "confirm" | "cancel" | "refresh") => gamepadBindings
    ? <kbd className="daken-keycap">{gamepadBindings[action].label.replace(/ ボタン$/, "")}</kbd>
    : null;
  const status = unresolved
    ? (card.candidates.length > 0 ? t("cursor.candidateCount", { status: defaultStatus, count: card.candidates.length }) : t("cursor.songNotIdentified"))
    : waiting && card.lookup === "loading" ? t("cursor.matching") : defaultStatus;

  return (
    <section className={`daken-cursor-card daken-cursor-${theme} ${padFocusClass(cardFocused)}`} aria-label={t("cursor.title")}>
      {cardFocused && <PadBadge />}
      <div className="daken-cursor-top">
        <div className="daken-cursor-top-label">
          <span className="daken-cursor-source"><i aria-hidden="true" />{t("cursor.title")}</span>
          <span className="daken-cursor-status" role="status">
            {confirm ? <LockKeyhole size={11} /> : violation ? <TriangleAlert size={11} /> : null}
            {status}
          </span>
        </div>
        {confirm ? <span className="daken-cursor-lock"><LockKeyhole size={12} />{t("cursor.followPaused")}</span> : (
          <button type="button" className={`daken-cursor-button ${offline || waiting ? "daken-refresh-emphasis" : ""}`}
            onClick={onRefresh} disabled={refreshing}>
            <RefreshCw size={13} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
            {refreshing ? t("cursor.refreshing") : t("pad.refresh")}{keycap("refresh")}
          </button>
        )}
      </div>

      {"chart" in card ? <>
        <div className="daken-cursor-body">
          <div className="daken-chart-info">
            <div className="daken-chart-tags">
              <ChartTags style={card.chart.play_style} difficulty={card.chart.difficulty} level={card.chart.level} />
              {violationCopy ? <span className="daken-violation-label"><TriangleAlert size={12} />{violationCopy[0]}</span> : null}
            </div>
            <p className="daken-chart-title">{card.chart.title}</p>
            <span className={confirm ? "daken-cursor-fixed" : "daken-chart-artist"}>
              {confirm ? t("cursor.pinnedHint") : card.chart.artist}
            </span>
          </div>
          <div className="daken-cursor-actions">
            {confirm ? <>
              <button type="button" className="daken-cursor-button" onClick={onCancel} disabled={card.submitting}>
                <Undo2 size={14} />{t("common.back")}{keycap("cancel")}
              </button>
              <button type="button" className="daken-cursor-button daken-cta" onClick={() => onDecide()}
                disabled={!canSubmit || card.submitting}>
                <Check size={14} />{card.submitting ? t("cursor.confirming") : t("cursor.confirmSong")}{keycap("confirm")}
              </button>
            </> : violation ? (
              <button type="button" className="daken-cursor-button daken-violation-label" disabled>{t("cursor.cannotConfirm")}</button>
            ) : (
              <button type="button" className="daken-cursor-button daken-cta" onClick={() => onDecide()} disabled={!canSubmit}>
                {t("cursor.pinSong")}{keycap("confirm")}
              </button>
            )}
          </div>
        </div>
        <p className="daken-cursor-hint">
          {violationCopy?.[1] ?? (confirm
            ? t("cursor.confirmHint", { confirm: t(gamepadBindings ? "cursor.secondConfirm" : "cursor.confirmSong"), back: t("common.back") })
            : gamepadBindings ? t("cursor.padPinHint")
              : <>{t("cursor.pinThenConfirm")}</>)}
        </p>
      </> : unresolved ? <>
        <div className="daken-read-row">
          <span className="daken-read-title">{t("cursor.detectedTitle")} <strong>「{card.observation.title}」</strong>
            <ChartTags style={card.observation.playStyle} difficulty={card.observation.difficulty} />
          </span>
          {card.candidates.length > 0 ? <span>{t("cursor.approximateMatches")}</span> : null}
        </div>
        {card.candidates.length > 0 ? (
          <div className="daken-candidate-list">
            {card.candidates.map((chart, index) => (
              <button type="button" key={chart.chart_key}
                className={`daken-candidate ${padFocusClass(pad?.pickerFocused === true && index === selectedCandidate)}`}
                aria-current={index === selectedCandidate ? "true" : undefined}
                disabled={!canSubmit} onClick={() => onDecide(index)}>
                <span className="daken-candidate-info">
                  <span className="daken-candidate-pointer" aria-hidden="true">{index === selectedCandidate ? "▸" : ""}</span>
                  <ChartTags difficulty={chart.difficulty} level={chart.level} />
                  <span className="daken-candidate-title">{chart.title}</span>
                  <span className="daken-chart-artist">{chart.artist}</span>
                </span>
                <span className="daken-candidate-action">
                  {gamepadBindings && index === selectedCandidate ? t("cursor.confirmToPin") : t("pad.select")}
                </span>
                {pad?.pickerFocused && index === selectedCandidate && <PadBadge />}
              </button>
            ))}
          </div>
        ) : null}
        <p className="daken-cursor-hint">
          {card.candidates.length === 0 ? t("cursor.pickFromList")
            : gamepadBindings ? t("cursor.padCandidateHint")
              : t("cursor.clickToPin")}
        </p>
      </> : (
        <div className="daken-cursor-notice">
          <span className="daken-cursor-notice-icon" aria-hidden="true">{offline ? <Unplug size={17} /> : <MousePointer2 size={17} />}</span>
          <div>
            <strong>{offline ? t("cursor.connectFailed")
              : card.lookup === "failed" ? t("cursor.lookupFailed")
                : card.lookup === "loading" ? t("cursor.lookupInProgress")
                  : t("cursor.moveInGame")}</strong>
            <p>{offline ? t("cursor.startTrackerOrSearch")
              : t("cursor.refreshOrSearch")}</p>
          </div>
        </div>
      )}
      {refreshFailed && !confirm ? <p className="daken-cursor-hint" role="alert">{t("cursor.refreshFailed")}</p> : null}
      {submitFailed && confirm ? <p className="daken-cursor-hint" role="alert">{t("cursor.submitFailed")}</p> : null}
    </section>
  );
}
