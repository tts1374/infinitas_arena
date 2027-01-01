import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChartSearchEntry } from "@infinitas/shared";
import { DakenCursorCard, type DakenCursorCardProps } from "./DakenCursorCard";
import { SongSearchModalView, type SongSearchModalViewProps } from "./SongSearchModalView";
import { DEFAULT_GAMEPAD_BINDINGS } from "../features/gamepad/gamepad-settings-model";

const chart = {
  title: "MENDES", title_search_key: "MENDES", title_qualifier: "", play_style: "SP",
  difficulty: "ANOTHER", level: 12, chart_key: "mendes", artist: "Humanoid", genre: "TECHNO",
} satisfies ChartSearchEntry;
const noop = () => undefined;
const props = {
  card: { kind: "READY_TO_PICK", chart }, rules: { playStyle: "SP", levelFilter: "LV12" },
  selectedCandidate: 0, onDecide: noop, onCancel: noop, onRefresh: noop,
} satisfies DakenCursorCardProps;

test("連携カードはゲームパッド設定のキー表記と各状態の操作案内を出し分ける", () => {
  const render = (card: DakenCursorCardProps["card"], withPad = false) => renderToStaticMarkup(
    <DakenCursorCard {...props} card={card} gamepadBindings={withPad ? {
      ...DEFAULT_GAMEPAD_BINDINGS, confirm: { code: "west", label: "□ ボタン" },
    } : undefined} />,
  );
  assert.match(render(props.card), /この曲を仮セット/);
  assert.doesNotMatch(render(props.card), /<kbd/);
  assert.match(render(props.card, true), /<kbd[^>]*>□<\/kbd>/);
  const pending = render({ kind: "CONFIRM_PENDING", chart, submitting: false }, true);
  assert.match(pending, /追従を一時停止中.*戻る.*この曲で確定/);
  assert.doesNotMatch(pending, /再取得/);
  assert.match(render({ kind: "RULE_VIOLATION", chart, violation: "DUPLICATE" }), /既出曲.*disabled.*決定できません/);
  assert.match(render({ kind: "NO_SELECTION" }), /再取得.*カーソルを合わせてください/);
  const rescue = render({
    kind: "UNMATCHED_MASTER", observation: { title: "Mend", playStyle: "SP", difficulty: "ANOTHER", level: null, notes: null },
    candidates: [chart, { ...chart, chart_key: "alt", title: "MENDES Alt" }],
  }, true);
  assert.match(rescue, /候補から選択（2件）.*aria-current="true".*MENDES Alt/);
  assert.doesNotMatch(rescue, /UNMATCHED_MASTER/);
});

test("未接続でも手動検索はカード直下で使え、レベルが横1列に並ぶ", () => {
  const modal = {
    isOpen: true, search: "", selectedDiff: null, selectedLevel: null, selectedVersion: null, timeLeft: 84,
    displayedSongs: [{ title: "MENDES", artist: "Humanoid", level: 12, difficulty: "A" }], totalSongs: 1,
    onSearchChange: noop, onToggleDiff: noop, onToggleLevel: noop, onToggleVersion: noop, onSelect: noop,
    highlightManualSearch: true,
    dakenCursorCard: <DakenCursorCard {...props} card={{ kind: "COUNTER_OFFLINE" }} />,
    selectionProgressLabel: "PICK 2 / 2", selectionProgressIsSecond: true,
  } satisfies SongSearchModalViewProps;
  const markup = renderToStaticMarkup(<SongSearchModalView {...modal} />);
  assert.match(markup, /PICK 2 \/ 2.*<\/header>.*打鍵カウンタv3 未接続.*手動検索・絞り込み.*マウス操作でそのまま選曲できます.*<input.*grid-cols-12.*MENDES/);
});
