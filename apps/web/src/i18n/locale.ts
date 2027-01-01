import { en } from "./en";
import { ja, type Messages } from "./ja";
import { ko } from "./ko";

export const messages = { ja, en, ko } satisfies Record<string, Messages>;
export type Locale = keyof typeof messages;

export const dateLocales = { ja: "ja-JP", en: "en-US", ko: "ko-KR" } satisfies Record<Locale, string>;
export const localeStorageKey = "infinitas-arena:web-locale";

export function detectLocale(language: string): Locale {
  const primary = language.toLowerCase().split("-")[0];
  if (primary === "ja" || primary === "ko") return primary;
  return "en";
}

export function readLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(localeStorageKey);
    if (saved === "ja" || saved === "en" || saved === "ko") return saved;
  } catch {
    // Browsers can block storage. Language selection still works for this visit.
  }

  return detectLocale(navigator.languages?.[0] || navigator.language);
}
