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

test("Worker の該当総数を表示し、省略された場合は表示中の件数だけを示す", () => {
  assert.match(renderPicker({ totalSongs: 50, matchedSongCount: 546 }), />50 \/ 546<\/span>件を表示中/);
  assert.match(renderPicker({ totalSongs: 0, matchedSongCount: 0 }), />0 \/ 0<\/span>件を表示中/);
  assert.match(renderPicker({ totalSongs: 50 }), />50<\/span>件を表示中/);
});

test("初回または追加読込に失敗すると再試行を案内し、取得済みの候補と総数は残す", () => {
  const retry = { hasMore: false, onRetry: () => undefined };
  const first = renderPicker({ ...retry, displayedSongs: [], totalSongs: 0 });
  assert.match(first, /role="alert".*選曲候補を読み込めませんでした。.*もう一度読み込む/);
  assert.doesNotMatch(first, /一致する曲が見つかりません/);
  const more = renderPicker({ ...retry, matchedSongCount: 3 });
  assert.match(more, />Stargaze<.*role="alert".*選曲候補の続きを読み込めませんでした。.*もう一度読み込む/);
  assert.match(more, />1 \/ 3<\/span>件を表示中/);
  assert.doesNotMatch(more, /スクロールで追加読込/);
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
