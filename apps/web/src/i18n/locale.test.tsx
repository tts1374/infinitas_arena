import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { glossary } from "../../../client/src/i18n/glossary";
import { SiteHeader } from "../components/SiteHeader";
import { LocaleProvider, useLocale } from "./LocaleProvider";
import { detectLocale, localeStorageKey, messages, readLocale } from "./locale";
import type { MessageKey } from "./ja";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  document.documentElement.lang = "";
  document.title = "";
  document.head.querySelectorAll("meta[data-locale-test]").forEach((tag) => tag.remove());
});

function placeholders(message: string) {
  return Array.from(message.matchAll(/{{(\w+)}}/g), ([, name]) => name).sort();
}

it.each(["ja", "en", "ko"] as const)("%s の辞書はキーと変数が日本語の正本と一致する", (locale) => {
  const reference = Object.keys(messages.ja).sort() as MessageKey[];
  expect(Object.keys(messages[locale]).sort()).toEqual(reference);
  for (const key of reference) {
    const text = messages[locale][key];
    expect(text.trim(), key).not.toBe("");
    expect(placeholders(text), key).toEqual(placeholders(messages.ja[key]));
    expect(text.replace(/{{\w+}}/g, ""), key).not.toMatch(/[{}]/);
    if (locale !== "ja") expect(text, key).not.toMatch(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u);
    if (locale === "ko") expect(text, key).not.toMatch(/}}\s*(?:님\s*)?(?:으로|로|은|는|이|가|을|를)/);
  }

  expect(messages[locale]["common.scoreTracker"]).toBe(glossary[locale].scoreTracker);
  expect(messages[locale]["common.dakenCounter"]).toBe(glossary[locale].dakenCounter);
  for (const term of ["ARENA", "BPL", "INFINITAS", "EX SCORE", "BP"]) {
    expect(Object.values(messages[locale]).join(" ")).toContain(term);
  }
});

it.each([
  ["ja", "ja"], ["ja-JP", "ja"], ["JA-jp", "ja"],
  ["ko", "ko"], ["ko-KR", "ko"], ["en-US", "en"], ["fr-FR", "en"], ["", "en"],
] as const)("%s の優先言語は %s になる", (language, locale) => {
  expect(detectLocale(language)).toBe(locale);
});

it("ブラウザ言語より保存済み設定を優先し、無効な保存値は無視する", () => {
  vi.stubGlobal("navigator", { languages: ["ko-KR", "ja-JP"], language: "ja-JP" });
  expect(readLocale()).toBe("ko");
  localStorage.setItem(localeStorageKey, "ja");
  expect(readLocale()).toBe("ja");
  localStorage.setItem(localeStorageKey, "unknown");
  expect(readLocale()).toBe("ko");

  vi.stubGlobal("navigator", { languages: [], language: "ja-JP" });
  expect(readLocale()).toBe("ja");
});

function PageContent({ page }: { page: "landing" | "join" }) {
  const { t } = useLocale();
  return <><SiteHeader /><h1>{t(`${page}.title`)}</h1></>;
}

it("切替で UI、html lang、ページごとのメタ情報が更新され、別ページでも選択を保持する", () => {
  vi.stubGlobal("navigator", { languages: ["ja-JP"], language: "ja-JP" });
  const tags = ([
    ["name", "description"],
    ["property", "og:title"],
    ["property", "og:description"],
  ] as const).map(([attribute, value]) => {
    const tag = document.createElement("meta");
    tag.setAttribute(attribute, value);
    tag.dataset.localeTest = "";
    document.head.append(tag);
    return tag;
  });

  function expectPage(page: "landing" | "join", locale: "ja" | "en" | "ko") {
    const title = messages[locale][`${page}.title`];
    const description = messages[locale][`${page}.description`];
    expect(document.documentElement.lang).toBe(locale);
    expect(document.title).toBe(title);
    expect(screen.getByRole("heading").textContent).toBe(title);
    expect(tags.map((tag) => tag.content)).toEqual([description, title, description]);
  }

  const landing = render(<LocaleProvider page="landing"><PageContent page="landing" /></LocaleProvider>);
  expectPage("landing", "ja");
  expect(localStorage.getItem(localeStorageKey)).toBeNull();
  const english = screen.getByRole("button", { name: "English" });
  fireEvent.click(english);
  expect(english.getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem(localeStorageKey)).toBe("en");
  expectPage("landing", "en");

  landing.unmount();
  render(<LocaleProvider page="join"><PageContent page="join" /></LocaleProvider>);
  expectPage("join", "en");
  fireEvent.click(screen.getByRole("button", { name: "한국어" }));
  expect(localStorage.getItem(localeStorageKey)).toBe("ko");
  expectPage("join", "ko");
});
