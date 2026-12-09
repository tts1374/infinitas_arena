import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SongSearchModalView, type SongSearchModalViewProps } from "./SongSearchModalView";

const picker = {
  isOpen: true,
  search: "",
  selectedDiff: null,
  selectedLevel: null,
  selectedVersion: null,
  timeLeft: 61,
  displayedSongs: [{ id: "chart-1", title: "Stargaze", artist: "fixture", difficulty: "A", level: 12 }],
  totalSongs: 1,
  hasMore: true,
  onSearchChange: () => undefined,
  onToggleDiff: () => undefined,
  onToggleLevel: () => undefined,
  onToggleVersion: () => undefined,
  onSelect: () => undefined,
  onClose: () => undefined,
} satisfies SongSearchModalViewProps;

function renderPicker(overrides: Partial<SongSearchModalViewProps> = {}): string {
  return renderToStaticMarkup(<SongSearchModalView {...picker} {...overrides} />);
}

test("通常の選曲で既定の案内、タイマーと追加読込の文言を表示する", () => {
  const markup = renderPicker();
  assert.match(markup, /Pick Music/);
  assert.match(markup, /曲を選択してください/);
  assert.match(markup, /placeholder="曲名・アーティストで検索"/);
  assert.match(markup, /aria-label="曲選択を閉じる"/);
  assert.match(markup, /残り時間.*1:01/);
  assert.match(markup, />すべて<\/span>/);
  assert.match(markup, />1<\/span>件を表示中/);
  assert.match(markup, /曲をクリックして選択/);
  assert.match(markup, /スクロールで追加読込/);
  assert.match(markup, /スクロールしてさらに読み込む/);
  assert.match(renderPicker({ isLoadingMore: true }), /読み込み中\.\.\./);
});

test("検索に一致する曲がない場合は空表示を出す", () => {
  const markup = renderPicker({ search: "no-match", displayedSongs: [], totalSongs: 0, hasMore: false });
  assert.match(markup, /一致する曲が見つかりません/);
  assert.match(markup, />0<\/span>件を表示中/);
  assert.doesNotMatch(markup, /スクロールで追加読込/);
});

test("呼び出し側の案内を優先し、タイマーを非表示にできる", () => {
  const markup = renderPicker({
    hideTimer: true,
    searchPlaceholder: "譜面を検索",
    subtitle: "全員が遊べる譜面から選択",
    footerLabel: "選択後に譜面を確認・確定します",
  });
  assert.match(markup, /placeholder="譜面を検索"/);
  assert.match(markup, /全員が遊べる譜面から選択/);
  assert.match(markup, /選択後に譜面を確認・確定します/);
  assert.doesNotMatch(markup, /残り時間|曲を選択してください|曲をクリックして選択/);
});
