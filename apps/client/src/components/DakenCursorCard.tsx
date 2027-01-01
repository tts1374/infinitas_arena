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
  READY_TO_PICK: ["ready", "選曲可能"],
  CONFIRM_PENDING: ["confirm", "仮セット中・曲固定"],
  NO_SELECTION: ["waiting", "カーソル待機中"],
  RULE_VIOLATION: ["violation", "この曲は選べません"],
  UNMATCHED_MASTER: ["unmatched", "候補から選択"],
  COUNTER_OFFLINE: ["offline", "打鍵カウンタv3 未接続"],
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
    case "STYLE": return [`SP/DP 不一致（${rules.playStyle} ルーム）`, `${rules.playStyle} 譜面へ切り替えるか、下の一覧から選んでください`];
    case "LEVEL": return [`Lv${card.chart.level} 対象外（${LEVEL_FILTER_LABELS[rules.levelFilter]} 限定）`, "条件に合う別の曲へカーソルを移動してください"];
    case "UNLOCK": return ["所持・解禁条件の対象外", "共通でプレーできる曲を下の一覧から選べます"];
    case "DUPLICATE": return firstPickAlreadyChosen
      ? ["既出曲（1曲目で選択済み）", "1曲目と同じ曲は選べません。2曲目の曲へカーソルを移動してください"]
      : ["既出曲", "別の曲へカーソルを移動するか、下の一覧から選んでください"];
  }
}

export function DakenCursorCard({
  card, rules, selectedCandidate, gamepadBindings: assignedBindings, refreshing = false, refreshFailed = false,
  submitFailed = false, canSubmit = true, firstPickAlreadyChosen = false, onDecide, onCancel, onRefresh,
}: DakenCursorCardProps) {
  const pad = useRoomPad();
  const gamepadBindings = pad?.pickerFocused === false ? undefined : assignedBindings;
  const [theme, defaultStatus] = themes[card.kind];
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
    ? (card.candidates.length > 0 ? `${defaultStatus}（${card.candidates.length}件）` : "曲を特定できません")
    : waiting && card.lookup === "loading" ? "照合中" : defaultStatus;

  return (
    <section className={`daken-cursor-card daken-cursor-${theme} ${padFocusClass(cardFocused)}`} aria-label="INFINITAS 選曲カーソル連動">
      {cardFocused && <PadBadge />}
      <div className="daken-cursor-top">
        <div className="daken-cursor-top-label">
          <span className="daken-cursor-source"><i aria-hidden="true" />INFINITAS 選曲カーソル連動</span>
          <span className="daken-cursor-status" role="status">
            {confirm ? <LockKeyhole size={11} /> : violation ? <TriangleAlert size={11} /> : null}
            {status}
          </span>
        </div>
        {confirm ? <span className="daken-cursor-lock"><LockKeyhole size={12} />追従を一時停止中</span> : (
          <button type="button" className={`daken-cursor-button ${offline || waiting ? "daken-refresh-emphasis" : ""}`}
            onClick={onRefresh} disabled={refreshing}>
            <RefreshCw size={13} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
            {refreshing ? "取得中…" : "再取得"}{keycap("refresh")}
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
              {confirm ? "カーソルを動かしても、この曲のまま固定されます" : card.chart.artist}
            </span>
          </div>
          <div className="daken-cursor-actions">
            {confirm ? <>
              <button type="button" className="daken-cursor-button" onClick={onCancel} disabled={card.submitting}>
                <Undo2 size={14} />戻る{keycap("cancel")}
              </button>
              <button type="button" className="daken-cursor-button daken-cta" onClick={() => onDecide()}
                disabled={!canSubmit || card.submitting}>
                <Check size={14} />{card.submitting ? "確定を確認中…" : "この曲で確定"}{keycap("confirm")}
              </button>
            </> : violation ? (
              <button type="button" className="daken-cursor-button daken-violation-label" disabled>決定できません</button>
            ) : (
              <button type="button" className="daken-cursor-button daken-cta" onClick={() => onDecide()} disabled={!canSubmit}>
                この曲を仮セット{keycap("confirm")}
              </button>
            )}
          </div>
        </div>
        <p className="daken-cursor-hint">
          {violationCopy?.[1] ?? (confirm
            ? <><strong>{gamepadBindings ? "決定（2回目）" : "この曲で確定"}</strong>で確定 ／ <strong>戻る</strong>でカーソル追従を再開</>
            : gamepadBindings ? <><strong>決定（1回目）</strong>で仮セット → <strong>2回目</strong>で確定します</>
              : <>まず曲を仮セットし、次の操作で確定します</>)}
        </p>
      </> : unresolved ? <>
        <div className="daken-read-row">
          <span className="daken-read-title">読み取り <strong>「{card.observation.title}」</strong>
            <ChartTags style={card.observation.playStyle} difficulty={card.observation.difficulty} />
          </span>
          {card.candidates.length > 0 ? <span>完全一致しなかったため近い候補を表示中</span> : null}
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
                  {gamepadBindings && index === selectedCandidate ? "決定で仮セット" : "選択"}
                </span>
                {pad?.pickerFocused && index === selectedCandidate && <PadBadge />}
              </button>
            ))}
          </div>
        ) : null}
        <p className="daken-cursor-hint">
          {card.candidates.length === 0 ? "下の検索・一覧から曲を選んでください"
            : gamepadBindings ? <>上下キーで候補を選び <strong>決定</strong>で仮セット ／ クリックでも選択できます</>
              : "候補をクリックして仮セットできます"}
        </p>
      </> : (
        <div className="daken-cursor-notice">
          <span className="daken-cursor-notice-icon" aria-hidden="true">{offline ? <Unplug size={17} /> : <MousePointer2 size={17} />}</span>
          <div>
            <strong>{offline ? "打鍵カウンタv3 に接続できていません"
              : card.lookup === "failed" ? "曲を照合できませんでした"
                : card.lookup === "loading" ? "読み取った曲を確認しています"
                  : "INFINITAS の選曲画面で曲にカーソルを合わせてください"}</strong>
            <p>{offline ? "打鍵カウンタv3 を起動して右上の「再取得」を押すか、下の検索・一覧からマウスで選曲してください。"
              : "認識されない場合は「再取得」を押すか、下の検索・一覧から選曲してください。"}</p>
          </div>
        </div>
      )}
      {refreshFailed && !confirm ? <p className="daken-cursor-hint" role="alert">再取得できませんでした。もう一度押すか、下の検索から選曲してください。</p> : null}
      {submitFailed && confirm ? <p className="daken-cursor-hint" role="alert">選曲を送れませんでした。接続を確認してもう一度お試しください。</p> : null}
    </section>
  );
}
