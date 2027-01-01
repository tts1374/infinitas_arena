export const locales = ["ja", "en", "ko"] as const;
export type Locale = (typeof locales)[number];
export type LocalePreference = "auto" | Locale;

export function isLocale(value: unknown): value is Locale {
  return locales.some(locale => locale === value);
}

export function normalizeLocalePreference(value: unknown): LocalePreference {
  return isLocale(value) ? value : "auto";
}

export function resolveLocale(preference: LocalePreference = "auto", language?: string): Locale {
  if (preference !== "auto") return preference;
  const normalized = language?.toLowerCase() ?? "";
  if (normalized.startsWith("ja")) return "ja";
  if (normalized.startsWith("ko")) return "ko";
  return "en";
}

export function browserLanguage(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.languages?.[0] || navigator.language;
}
