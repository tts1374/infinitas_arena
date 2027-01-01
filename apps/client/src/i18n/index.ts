import { createInstance } from "i18next";
import { useCallback } from "react";
import { initReactI18next, useTranslation } from "react-i18next";
import { ja } from "./ja";
import { en } from "./en";
import { ko } from "./ko";
import { isLocale, locales, type Locale } from "./locale";

export const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources: {
    ja: { translation: ja },
    en: { translation: en },
    ko: { translation: ko },
  },
  lng: "ja",
  fallbackLng: "ja",
  supportedLngs: locales,
  keySeparator: false,
  initAsync: false,
  interpolation: { escapeValue: false },
});

export type MessageKey = keyof typeof ja;
export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(ja, key);
}

type MessageValues = Record<string, string | number>;

export function translate(key: MessageKey, values?: MessageValues): string {
  return i18n.t(key, { replace: values });
}

export function useText() {
  const { t } = useTranslation();
  return useCallback((key: MessageKey, values?: MessageValues): string => t(key, { replace: values }), [t]);
}

export function currentLocale(): Locale {
  return isLocale(i18n.language) ? i18n.language : "ja";
}

export function applyLocale(locale: Locale): void {
  document.documentElement.lang = locale;
  if (i18n.language !== locale) void i18n.changeLanguage(locale);
}
