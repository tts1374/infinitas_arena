import { settingsStore } from "../stores/settings-store";
import { buildScopedStorageKey } from "../runtime/runtime-config";
import { applyLocale } from "./index";
import { browserLanguage, resolveLocale } from "./locale";

export function watchSettingsLocale(): void {
  let preference = settingsStore.getState().saved.locale;
  function sync() {
    applyLocale(resolveLocale(preference, browserLanguage()));
  }

  sync();
  settingsStore.subscribe(() => {
    preference = settingsStore.getState().saved.locale;
    sync();
  });
  window.addEventListener("languagechange", sync);
  window.addEventListener("storage", event => {
    if (event.key === buildScopedStorageKey(settingsStore.localeStorageKey)) {
      preference = settingsStore.readLocalePreference();
      sync();
    }
  });
}
