import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LocaleProvider } from "../i18n/LocaleProvider";
import { localeStorageKey } from "../i18n/locale";
import { WEB_LINKS } from "../lib/config";
import { LandingPage } from "./Landing";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderLanding(locale: "ja" | "en" | "ko" = "ja") {
  localStorage.setItem(localeStorageKey, locale);
  return render(<LocaleProvider page="landing"><LandingPage /></LocaleProvider>);
}

it("導入前の注意事項からサポートページへ移動できる", () => {
  renderLanding();

  expect(screen.getByRole("link", { name: "サポートページ" }).getAttribute("href")).toBe(WEB_LINKS.knownIssues);
  expect(screen.getByRole("link", { name: "サポート・お問い合わせ" }).getAttribute("href")).toBe(WEB_LINKS.support);
});

it("合同プレー・大会と打鍵カウンタv3 のスコア連携を案内する", () => {
  renderLanding();

  expect(screen.getByRole("heading", { name: "合同プレー・大会モード対応" })).toBeTruthy();
  expect(screen.getByText(/最大20人.*招待制.*約2秒ごとに暫定スコア/)).toBeTruthy();
  expect(screen.getByText(/打鍵カウンタv3 のローカル API.*自己責任/)).toBeTruthy();
});

it("画像を読み込めないときは画面名を代替画像に表示する", () => {
  renderLanding();

  const images = [
    [screen.getByRole("img", { name: "ARENA 対戦画面" }), "ARENA 対戦画面"],
    [screen.getByRole("img", { name: "BPL リザルト画面" }), "BPL リザルト画面"],
    ...screen.getAllByRole("img", { name: "ロビー画面" }).map((image) => [image, "ロビー画面"] as const),
    [screen.getByRole("img", { name: "成績画面" }), "成績画面"],
    [screen.getByRole("img", { name: /設定画面の打鍵カウンタv3/ }), "打鍵カウンタv3 の接続設定"],
  ] as const;

  expect(images).toHaveLength(6);
  function fallbackText(image: HTMLElement) {
    const src = image.getAttribute("src") ?? "";
    const prefix = "data:image/svg+xml;utf8,";
    expect(src.startsWith(prefix)).toBe(true);
    const svg = new DOMParser().parseFromString(decodeURIComponent(src.slice(prefix.length)), "image/svg+xml");
    return svg.querySelector("text")?.textContent;
  }

  for (const [image, label] of images) {
    fireEvent.error(image);
    expect(fallbackText(image)).toBe(label);
  }

  fireEvent.click(screen.getByRole("button", { name: "한국어" }));
  const arena = screen.getByRole("img", { name: "ARENA 대전 화면" });
  expect(fallbackText(arena)).toBe("ARENA 대전 화면");
});

it.each([
  ["ja", "主な機能", "打鍵カウンタv3", "使い方", "導入前の注意事項", "よくあるご質問", "Windows版をダウンロード"],
  ["en", "Features", "INFINITAS Daken Counter", "How to use", "Before you install", "Frequently asked questions", "Download for Windows"],
  ["ko", "주요 기능", "INFINITAS Daken Counter", "사용법", "설치 전 확인 사항", "자주 묻는 질문", "Windows 버전 다운로드"],
] as const)("%s で全セクションとリンクを表示する", (locale, features, tracker, howTo, notes, faq, download) => {
  const { container } = renderLanding(locale);
  for (const name of [features, tracker, howTo, notes, faq]) {
    expect(screen.getByRole("heading", { name })).toBeTruthy();
  }
  expect(screen.getByRole("link", { name: download }).getAttribute("href")).toBe(WEB_LINKS.download);
  const integration = container.querySelector("#score-tracker") as HTMLElement;
  expect(within(integration).getByRole("link").getAttribute("href")).toBe(WEB_LINKS.dakenCounterRelease);
  expect(container.textContent).not.toMatch(/{{\w+}}/);

  const anchors = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'));
  expect(anchors.map((link) => link.hash)).toEqual(["#top", "#features", "#score-tracker", "#how-to-use", "#faq", "#how-to-use"]);
  for (const link of anchors) expect(container.querySelector(link.hash)).toBeTruthy();
  const external = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]'));
  expect(new Set(external.map((link) => link.getAttribute("href")))).toEqual(new Set([
    WEB_LINKS.download, WEB_LINKS.releaseNotes, WEB_LINKS.support, WEB_LINKS.knownIssues, WEB_LINKS.dakenCounterRelease,
    "https://x.com/LotusRoad_",
  ]));
  for (const link of external) expect(link.relList.contains("noreferrer")).toBe(true);
});
