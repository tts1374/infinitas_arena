import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import type { MessageKey } from "./ja";
import { localeStorageKey, messages, readLocale, type Locale } from "./locale";

type Page = "landing" | "join";
type TextValues = Record<string, string>;

interface LocaleContextValue {
  locale: Locale;
  selectLocale: (locale: Locale) => void;
  t: (key: MessageKey, values?: TextValues) => string;
  rich: (key: MessageKey, values: Record<string, ReactNode>) => ReactNode;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ page, children }: { page: Page; children: ReactNode }) {
  const [locale, setLocale] = useState(readLocale);
  const dictionary = messages[locale];
  const terms: TextValues = {
    scoreTracker: dictionary["common.scoreTracker"],
    dakenCounter: dictionary["common.dakenCounter"],
  };

  function selectLocale(nextLocale: Locale) {
    setLocale(nextLocale);
    try {
      window.localStorage.setItem(localeStorageKey, nextLocale);
    } catch {
      // Keep the active language even when storage is unavailable.
    }
  }

  useEffect(() => {
    const title = dictionary[`${page}.title`];
    const description = dictionary[`${page}.description`];
    document.documentElement.lang = locale;
    document.title = title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:title"]')?.setAttribute("content", title);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
  }, [locale, page, dictionary]);

  const value: LocaleContextValue = {
    locale,
    selectLocale,
    t: (key, values) => dictionary[key].replace(/{{(\w+)}}/g, (match, name: string) => values?.[name] ?? terms[name] ?? match),
    rich: (key, values) => dictionary[key].split(/{{(\w+)}}/g).map((part, index) =>
      index % 2 === 0 ? part : <Fragment key={index}>{values[part] ?? terms[part]}</Fragment>,
    ),
  };

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const value = useContext(LocaleContext);
  if (!value) throw new Error("LocaleProvider is required.");
  return value;
}
