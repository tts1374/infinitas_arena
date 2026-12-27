import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { WEB_LINKS } from "../lib/config";
import { LandingPage } from "./Landing";

afterEach(cleanup);

it("導入前の注意事項からサポートページへ移動できる", () => {
  render(<LandingPage />);

  expect(screen.getByRole("link", { name: "サポートページ" }).getAttribute("href")).toBe(WEB_LINKS.knownIssues);
  expect(screen.getByRole("link", { name: "サポート・お問い合わせ" }).getAttribute("href")).toBe(WEB_LINKS.support);
});

it("合同プレー・大会と打鍵カウンタv3 のスコア連携を案内する", () => {
  render(<LandingPage />);

  expect(screen.getByRole("heading", { name: "合同プレー・大会モード対応" })).toBeTruthy();
  expect(screen.getByText(/最大20人.*招待制.*約2秒ごとに暫定スコア/)).toBeTruthy();
  expect(screen.getByText(/打鍵カウンタv3 のローカル API.*自己責任/)).toBeTruthy();
});

it("画像を読み込めないときは画面名を代替画像に表示する", () => {
  render(<LandingPage />);

  const images = [
    [screen.getByRole("img", { name: "ARENA 対戦画面" }), "ARENA 対戦画面"],
    [screen.getByRole("img", { name: "BPL リザルト画面" }), "BPL リザルト画面"],
    ...screen.getAllByRole("img", { name: "ロビー画面" }).map((image) => [image, "ロビー画面"] as const),
    [screen.getByRole("img", { name: "成績画面" }), "成績画面"],
    [screen.getByRole("img", { name: /設定画面の打鍵カウンタv3/ }), "打鍵カウンタv3 の接続設定"],
  ] as const;

  expect(images).toHaveLength(6);
  for (const [image, label] of images) {
    fireEvent.error(image);
    const src = image.getAttribute("src") ?? "";
    const prefix = "data:image/svg+xml;utf8,";
    expect(src.startsWith(prefix)).toBe(true);
    const svg = new DOMParser().parseFromString(decodeURIComponent(src.slice(prefix.length)), "image/svg+xml");
    expect(svg.querySelector("text")?.textContent).toBe(label);
  }
});
