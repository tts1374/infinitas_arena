import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../i18n/LocaleProvider";
import { localeStorageKey } from "../i18n/locale";
import { WEB_LINKS, WEB_RUNTIME } from "../lib/config";
import { attemptOpenDeepLink, buildJoinDeepLink } from "../lib/deeplink";
import { JoinPage } from "./Join";

vi.mock("../lib/deeplink", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/deeplink")>(),
  attemptOpenDeepLink: vi.fn(),
}));
vi.mock("../lib/share-analytics", () => ({ logWebShareAnalytics: vi.fn() }));

const roomRef = "test room";
const downloadUrl = "https://example.com/download";
const fetchMock = vi.fn<typeof fetch>();
const launch = vi.mocked(attemptOpenDeepLink);

beforeEach(() => {
  localStorage.setItem(localeStorageKey, "ja");
  window.history.replaceState({}, "", `/join/?r=${encodeURIComponent(roomRef)}`);
  window.sessionStorage.setItem(`join:auto-attempted:${roomRef}`, "1");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  localStorage.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function renderJoin() {
  return render(<LocaleProvider page="join"><JoinPage /></LocaleProvider>);
}

function respondWithStatus(status: string) {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    room_name: "テストルーム",
    recruitment_status: status,
    shareable: false,
    download_url: downloadUrl,
  })));
}

it.each([
  ["recruiting", "募集中", null],
  ["full", "満員", "空きが出たら、もう一度お試しください。"],
  ["closed", "募集終了", "主催者に次の募集をご確認ください。"],
])("%s では募集状態を一度だけ示し、開く導線を一つ表示する", async (status, label, guidance) => {
  respondWithStatus(status);
  renderJoin();

  expect(await screen.findByText("テストルーム")).toBeTruthy();
  expect(screen.getAllByText(label)).toHaveLength(1);
  expect(screen.queryByText(/募集状態:|共有可否|共有停止中/)).toBeNull();
  if (guidance) expect(screen.getByText(new RegExp(guidance))).toBeTruthy();
  expect(within(screen.getByRole("main")).getAllByRole("button")).toEqual([screen.getByRole("button", { name: "アプリで開く" })]);
  expect(screen.getByRole("link", { name: "ダウンロード" }).getAttribute("href")).toBe(downloadUrl);
  expect(screen.getByRole("link", { name: "トップページへ戻る" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "サポート・お問い合わせ" }).getAttribute("href")).toBe(WEB_LINKS.support);
});

it("接続できないときは再読み込みを案内し、アプリへの導線を表示する", async () => {
  fetchMock.mockRejectedValueOnce(new Error("Fixture connection error"));
  renderJoin();

  expect(await screen.findByText("接続できません")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(/インターネット接続を確認し、このページを再読み込み/);
  expect(screen.queryByText(/wrangler dev|VITE_JOIN_API_ENDPOINT|Fixture connection error/)).toBeNull();
  expect(screen.getByRole("button", { name: "アプリで開く" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "ダウンロード" })).toBeTruthy();
});

it("無効な招待リンクでは新しいリンクを案内する", async () => {
  respondWithStatus("expired");
  renderJoin();

  expect(await screen.findByText("無効リンク")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(/新しい招待リンク/);
  expect(screen.queryByText("テストルーム")).toBeNull();
});

it("招待リンクに参照先がなければ新しいリンクを案内する", () => {
  window.history.replaceState({}, "", "/join/");
  renderJoin();

  expect(screen.getByRole("alert").textContent).toMatch(/新しい招待リンク/);
  expect(within(screen.getByRole("main")).queryByRole("button")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
});

it("起動できなかったときは同じボタンで招待リンクを開き直す", async () => {
  respondWithStatus("recruiting");
  launch.mockResolvedValueOnce("fallback").mockResolvedValueOnce("launched");
  renderJoin();

  fireEvent.click(screen.getByRole("button", { name: "アプリで開く" }));
  const retry = await screen.findByRole("button", { name: "アプリの起動を再試行" });
  expect(within(screen.getByRole("main")).getAllByRole("button")).toEqual([retry]);
  expect(within(screen.getByRole("status")).getByText(/アプリの起動を確認できませんでした/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "ダウンロード" })).toBeTruthy();

  fireEvent.click(retry);
  expect(await screen.findByText("アプリで参加画面をご確認ください。")).toBeTruthy();
  expect(launch.mock.calls).toEqual([[buildJoinDeepLink(roomRef)], [buildJoinDeepLink(roomRef)]]);
});

it("同じ招待リンクではセッション内で一度だけ自動起動を試す", async () => {
  window.sessionStorage.clear();
  respondWithStatus("recruiting");
  respondWithStatus("recruiting");
  launch.mockResolvedValueOnce("launched");

  const firstVisit = renderJoin();
  expect(await screen.findByText("アプリで参加画面をご確認ください。")).toBeTruthy();
  firstVisit.unmount();
  renderJoin();

  expect(await screen.findByText("テストルーム")).toBeTruthy();
  expect(launch.mock.calls).toEqual([[buildJoinDeepLink(roomRef)]]);
});

it("中断された初回リクエストが遅れて解決しても最新結果を上書きしない", async () => {
  let rejectFirstRequest: ((reason?: unknown) => void) | undefined;
  let firstSignal: AbortSignal | null | undefined;
  fetchMock
    .mockImplementationOnce((_input, init) => {
      firstSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        rejectFirstRequest = reject;
      });
    })
    .mockResolvedValueOnce(new Response(JSON.stringify({
      room_name: "テストルーム",
      recruitment_status: "recruiting",
      shareable: false,
      download_url: downloadUrl,
    })));

  render(
    <StrictMode>
      <LocaleProvider page="join"><JoinPage /></LocaleProvider>
    </StrictMode>,
  );

  expect(await screen.findByText("テストルーム")).toBeTruthy();
  expect(firstSignal?.aborted).toBe(true);
  expect(rejectFirstRequest).toBeDefined();

  await act(async () => {
    rejectFirstRequest?.(new DOMException("Aborted", "AbortError"));
    await Promise.resolve();
  });

  expect(screen.getByText("テストルーム")).toBeTruthy();
  expect(screen.queryByText("接続できません")).toBeNull();
});

const timestamp = "2026-05-18T14:30:00Z";
const workerDefaultRoomName = "期限切れまたは無効な招待URL";
const locales = [
  { locale: "ja", dateLocale: "ja-JP", updatedLabel: "更新時刻", valid: "募集中", expired: "無効リンク", guidance: "新しい招待リンク", offline: "接続できません", home: "トップページへ戻る", support: "サポート・お問い合わせ", download: "ダウンロード" },
  { locale: "en", dateLocale: "en-US", updatedLabel: "Last updated", valid: "Open", expired: "Invalid link", guidance: "new invite link", offline: "Can't connect", home: "Back to homepage", support: "Support & Contact", download: "Download" },
  { locale: "ko", dateLocale: "ko-KR", updatedLabel: "마지막 업데이트", valid: "모집 중", expired: "유효하지 않은 링크", guidance: "새 초대 링크", offline: "연결할 수 없음", home: "홈으로 돌아가기", support: "지원 및 문의", download: "다운로드" },
] as const;

it.each(locales)("$locale で有効なルーム名を保持し、時刻とリンクを表示する", async ({ locale, dateLocale, updatedLabel, valid, home, support, download }) => {
  localStorage.setItem(localeStorageKey, locale);
  const roomName = "테스트 / 東京 / Test";
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    room_name: roomName,
    recruitment_status: "recruiting",
    download_url: downloadUrl,
    updated_at: timestamp,
  })));
  renderJoin();

  expect(await screen.findByText(roomName)).toBeTruthy();
  const formatted = new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(timestamp));
  expect(screen.getByText(`${updatedLabel}: ${formatted}`)).toBeTruthy();
  expect(screen.getByText(valid)).toBeTruthy();
  expect(screen.getByRole("link", { name: home }).getAttribute("href")).toBe(WEB_RUNTIME.basePath);
  expect(screen.getByRole("link", { name: support }).getAttribute("href")).toBe(WEB_LINKS.support);
  expect(screen.getByRole("link", { name: download }).getAttribute("href")).toBe(downloadUrl);
});

describe.each(locales)("$locale の招待エラー", ({ locale, expired, guidance, offline }) => {
  it.each(["expired", "invalid"])("%s は状態から翻訳し、Worker の既定名を表示しない", async (status) => {
    localStorage.setItem(localeStorageKey, locale);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      room_name: workerDefaultRoomName,
      recruitment_status: status,
    })));
    renderJoin();

    expect(await screen.findByText(expired)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(guidance);
    expect(screen.queryByText(workerDefaultRoomName)).toBeNull();
  });

  it("リンクの参照先が空なら新しい招待を案内する", () => {
    localStorage.setItem(localeStorageKey, locale);
    window.history.replaceState({}, "", "/join/?r=%20");
    renderJoin();

    expect(screen.getByRole("alert").textContent).toContain(guidance);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("接続が失敗したら再読み込みを案内する", async () => {
    localStorage.setItem(localeStorageKey, locale);
    fetchMock.mockRejectedValueOnce(new Error("Fixture connection error"));
    renderJoin();

    expect(await screen.findByText(offline)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).not.toContain("Fixture connection error");
  });
});

it("言語切替で取得済みの状態と日時を翻訳し直す", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    room_name: "テストルーム",
    recruitment_status: "full",
    updated_at: timestamp,
  })));
  renderJoin();

  expect(await screen.findByText("満員")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  expect(screen.getByText("Full")).toBeTruthy();
  expect(screen.getByText("Try again when a spot opens up.")).toBeTruthy();
  expect(screen.getByText(/^Last updated:/)).toBeTruthy();
  expect(screen.getByText("テストルーム")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(launch).not.toHaveBeenCalled();
});
