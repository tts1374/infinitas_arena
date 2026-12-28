import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WEB_LINKS } from "../lib/config";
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
  window.history.replaceState({}, "", `/join/?r=${encodeURIComponent(roomRef)}`);
  window.sessionStorage.setItem(`join:auto-attempted:${roomRef}`, "1");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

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
  render(<JoinPage />);

  expect(await screen.findByText("テストルーム")).toBeTruthy();
  expect(screen.getAllByText(label)).toHaveLength(1);
  expect(screen.queryByText(/募集状態:|共有可否|共有停止中/)).toBeNull();
  if (guidance) expect(screen.getByText(new RegExp(guidance))).toBeTruthy();
  expect(screen.getAllByRole("button")).toEqual([screen.getByRole("button", { name: "アプリで開く" })]);
  expect(screen.getByRole("link", { name: "ダウンロード" }).getAttribute("href")).toBe(downloadUrl);
  expect(screen.getByRole("link", { name: "トップページへ戻る" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "サポート・お問い合わせ" }).getAttribute("href")).toBe(WEB_LINKS.support);
});

it("接続できないときは再読み込みを案内し、アプリへの導線を表示する", async () => {
  fetchMock.mockRejectedValueOnce(new Error("Fixture connection error"));
  render(<JoinPage />);

  expect(await screen.findByText("接続できません")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(/インターネット接続を確認し、このページを再読み込み/);
  expect(screen.queryByText(/wrangler dev|VITE_JOIN_API_ENDPOINT|Fixture connection error/)).toBeNull();
  expect(screen.getByRole("button", { name: "アプリで開く" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "ダウンロード" })).toBeTruthy();
});

it("無効な招待リンクでは新しいリンクを案内する", async () => {
  respondWithStatus("expired");
  render(<JoinPage />);

  expect(await screen.findByText("無効リンク")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(/新しい招待リンク/);
  expect(screen.queryByText("テストルーム")).toBeNull();
});

it("招待リンクに参照先がなければ新しいリンクを案内する", () => {
  window.history.replaceState({}, "", "/join/");
  render(<JoinPage />);

  expect(screen.getByRole("alert").textContent).toMatch(/新しい招待リンク/);
  expect(screen.queryByRole("button")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
});

it("起動できなかったときは同じボタンで招待リンクを開き直す", async () => {
  respondWithStatus("recruiting");
  launch.mockResolvedValueOnce("fallback").mockResolvedValueOnce("launched");
  render(<JoinPage />);

  fireEvent.click(screen.getByRole("button", { name: "アプリで開く" }));
  const retry = await screen.findByRole("button", { name: "アプリの起動を再試行" });
  expect(screen.getAllByRole("button")).toEqual([retry]);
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

  const firstVisit = render(<JoinPage />);
  expect(await screen.findByText("アプリで参加画面をご確認ください。")).toBeTruthy();
  firstVisit.unmount();
  render(<JoinPage />);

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
      <JoinPage />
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
