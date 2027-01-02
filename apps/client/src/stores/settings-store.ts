import { SOURCE_OPTIONS } from "@infinitas/shared";
import { normalizeGamepadSettings, type GamepadSettingsValues } from "../features/gamepad/gamepad-settings-model";
import type { OverlayLayout } from "../features/overlay/overlay-layout";
import { normalizeLocalePreference, type LocalePreference } from "../i18n/locale";
import { runtimeConfig } from "../runtime/runtime-config";
import { readJsonResult, writeJson, type JsonWriteResult } from "../services/local-storage";
import { createExternalStore, useExternalStore } from "./create-store";

const SETTINGS_STORAGE_KEY = "infinitas.client.settings.v1";
const DEFAULT_API_BASE_URL = "http://127.0.0.1:8787";
const DEFAULT_VOICE_VOLUME = 80;
export const SOURCE_PORT_MIN = 1;
export const SOURCE_PORT_MAX = 65535;
export const DAKEN_COUNTER_V3_DEFAULT_PORT = 8769;
const LEGACY_DAKEN_COUNTER_V3_DEFAULT_PORT = 8767;
const [ACTIVE_SOURCE] = SOURCE_OPTIONS;

export interface ClientSettings extends GamepadSettingsValues {
  locale?: LocalePreference;
  apiBaseUrl: string;
  playerId: string;
  displayName: string;
  source: typeof ACTIVE_SOURCE;
  dakenCounterV3Port: number;
  voiceEnabled: boolean;
  voiceVolume: number;
  voiceMuted: boolean;
  enablePresentationSe: boolean;
  bitUnlockEnabled: boolean;
  djpUnlockEnabled: boolean;
  allowLeggendaria: boolean;
  ownedPackIds: number[];
  obsOverlayEnabled?: boolean;
  obsOverlayLayout?: OverlayLayout;
  obsOverlayLite?: boolean;
}

export interface SettingsStoreState {
  draft: ClientSettings;
  saved: ClientSettings;
  lastSavedAt: string | null;
  statusMessage: string | null;
}

type UnsavedSettingsInput = Partial<Pick<ClientSettings, "displayName" | "dakenCounterV3Port">>;

interface PartialClientSettings extends Partial<Record<keyof GamepadSettingsValues, unknown>> {
  locale?: unknown;
  apiBaseUrl?: string;
  playerId?: string;
  displayName?: string;
  dakenCounterV3Port?: number;
  dakenCounterV3ApiPortMigrated?: boolean;
  voiceEnabled?: boolean;
  voiceVolume?: number;
  voiceMuted?: boolean;
  enablePresentationSe?: boolean;
  bitUnlockEnabled?: boolean;
  djpUnlockEnabled?: boolean;
  allowLeggendaria?: boolean;
  ownedPackIds?: number[];
  obsOverlayEnabled?: boolean;
  obsOverlayLayout?: OverlayLayout;
  obsOverlayLite?: boolean;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isValidPortNumber(value: number): boolean {
  return Number.isInteger(value) && value >= SOURCE_PORT_MIN && value <= SOURCE_PORT_MAX;
}

export function normalizeDakenCounterV3Port(value: unknown): number {
  if (!isFiniteNumber(value)) {
    return DAKEN_COUNTER_V3_DEFAULT_PORT;
  }

  const normalized = Math.trunc(value);
  return isValidPortNumber(normalized) ? normalized : DAKEN_COUNTER_V3_DEFAULT_PORT;
}

function normalizeBaseUrl(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return (trimmed.length === 0 ? DEFAULT_API_BASE_URL : trimmed).replace(/\/+$/, "");
}

function resolveApiBaseUrl(rawSettings: PartialClientSettings | null, defaultValue: string): string {
  const injectedApiBaseUrl = runtimeConfig.settingsDefaults.apiBaseUrl?.trim();
  if (injectedApiBaseUrl && injectedApiBaseUrl.length > 0) {
    return normalizeBaseUrl(injectedApiBaseUrl);
  }

  return normalizeBaseUrl(rawSettings?.apiBaseUrl ?? defaultValue);
}

function normalizeVoiceVolume(value: number | undefined): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return DEFAULT_VOICE_VOLUME;
  }

  return Math.min(100, Math.max(0, Math.round(value)));
}

function normalizeVoiceSettings(rawSettings: PartialClientSettings | null): Pick<ClientSettings, "voiceEnabled" | "voiceMuted" | "voiceVolume"> {
  const voiceVolume = normalizeVoiceVolume(rawSettings?.voiceVolume);
  const voiceMuted = rawSettings?.voiceMuted ?? rawSettings?.voiceEnabled === false;

  return {
    voiceVolume,
    voiceMuted,
    voiceEnabled: !voiceMuted && voiceVolume > 0,
  };
}

function normalizeOwnedPackIds(rawOwnedPackIds: number[] | undefined): number[] {
  if (!Array.isArray(rawOwnedPackIds)) {
    return [];
  }

  const deduped = new Set<number>();
  for (const value of rawOwnedPackIds) {
    if (!Number.isInteger(value) || value <= 0) {
      continue;
    }
    deduped.add(value);
  }

  return Array.from(deduped).sort((left, right) => left - right);
}

function createDefaultSettings(): ClientSettings {
  return {
    apiBaseUrl: normalizeBaseUrl(runtimeConfig.settingsDefaults.apiBaseUrl),
    playerId: runtimeConfig.settingsDefaults.playerId?.trim() || crypto.randomUUID(),
    displayName: runtimeConfig.settingsDefaults.displayName?.trim() ?? "",
    source: ACTIVE_SOURCE,
    dakenCounterV3Port: normalizeDakenCounterV3Port(runtimeConfig.settingsDefaults.dakenCounterV3Port),
    voiceEnabled: true,
    voiceVolume: DEFAULT_VOICE_VOLUME,
    voiceMuted: false,
    enablePresentationSe: true,
    bitUnlockEnabled: false,
    djpUnlockEnabled: false,
    allowLeggendaria: false,
    ownedPackIds: [],
    ...normalizeGamepadSettings(null),
  };
}

function normalizeSettings(rawSettings: PartialClientSettings | null): ClientSettings {
  const defaults = createDefaultSettings();
  const voiceSettings = normalizeVoiceSettings(rawSettings);
  const ownedPackIds = normalizeOwnedPackIds(rawSettings?.ownedPackIds);

  return {
    locale: normalizeLocalePreference(rawSettings?.locale),
    apiBaseUrl: resolveApiBaseUrl(rawSettings, defaults.apiBaseUrl),
    playerId: rawSettings?.playerId?.trim() || defaults.playerId,
    displayName: rawSettings?.displayName?.trim() ?? defaults.displayName,
    source: ACTIVE_SOURCE,
    dakenCounterV3Port: normalizeDakenCounterV3Port(rawSettings?.dakenCounterV3Port ?? defaults.dakenCounterV3Port),
    ...voiceSettings,
    enablePresentationSe: rawSettings?.enablePresentationSe ?? defaults.enablePresentationSe,
    bitUnlockEnabled: rawSettings?.bitUnlockEnabled === true,
    djpUnlockEnabled: rawSettings?.djpUnlockEnabled === true,
    allowLeggendaria: rawSettings?.allowLeggendaria === true,
    ownedPackIds,
    obsOverlayEnabled: rawSettings?.obsOverlayEnabled === true,
    obsOverlayLayout: rawSettings?.obsOverlayLayout === "board" ? "board" : "panel",
    obsOverlayLite: rawSettings?.obsOverlayLite === true,
    ...normalizeGamepadSettings(rawSettings),
  };
}

function syncVoiceDraft(draft: ClientSettings): ClientSettings {
  const voiceEnabled = !draft.voiceMuted && draft.voiceVolume > 0;
  return {
    ...draft,
    voiceEnabled,
  };
}

export function isRoomEntryReady(settings: Pick<ClientSettings, "displayName" | "dakenCounterV3Port">): boolean {
  return settings.displayName.trim().length > 0 && isValidPortNumber(settings.dakenCounterV3Port);
}

export function isVoicePlaybackEnabled(
  settings: Pick<ClientSettings, "voiceEnabled" | "voiceMuted" | "voiceVolume">,
): boolean {
  return settings.voiceEnabled && !settings.voiceMuted && settings.voiceVolume > 0;
}

export function getVoicePlaybackVolume(settings: Pick<ClientSettings, "voiceMuted" | "voiceVolume">): number {
  if (settings.voiceMuted) {
    return 0;
  }

  return normalizeVoiceVolume(settings.voiceVolume) / 100;
}

function readSettings() {
  const stored = readJsonResult<PartialClientSettings | null>(SETTINGS_STORAGE_KEY);
  if (stored.status !== "value" || stored.value?.dakenCounterV3ApiPortMigrated ||
    stored.value?.dakenCounterV3Port !== LEGACY_DAKEN_COUNTER_V3_DEFAULT_PORT) {
    return stored;
  }

  const value = {
    ...stored.value,
    dakenCounterV3Port: DAKEN_COUNTER_V3_DEFAULT_PORT,
    dakenCounterV3ApiPortMigrated: true,
  };
  writeJson(SETTINGS_STORAGE_KEY, value);
  return { ...stored, value };
}

const initialRead = readSettings();
const initialReadFailure = initialRead.status === "malformed" || initialRead.status === "error" ? initialRead : null;
const initialSettings = normalizeSettings(initialRead.status === "value" ? initialRead.value : null);

const internalStore = createExternalStore<SettingsStoreState>({
  draft: initialSettings,
  saved: initialSettings,
  lastSavedAt: null,
  statusMessage: null,
});

function applySettings(
  settings: ClientSettings,
  statusMessage: string | null,
  persisted: boolean,
  unsavedInput?: UnsavedSettingsInput,
): void {
  internalStore.setState((state) => ({
    draft: unsavedInput === undefined ? settings : { ...settings, ...unsavedInput },
    saved: settings,
    lastSavedAt: persisted ? new Date().toISOString() : state.lastSavedAt,
    statusMessage,
  }));
}

function persistSettings(
  settings: ClientSettings,
  statusMessage: string | null,
  unsavedInput?: UnsavedSettingsInput,
): JsonWriteResult {
  const result = writeJson(SETTINGS_STORAGE_KEY, { ...settings, dakenCounterV3ApiPortMigrated: true }, initialReadFailure);
  if (result.status === "saved") {
    applySettings(settings, statusMessage, true, unsavedInput);
  }
  return result;
}

export const settingsStore = {
  ...internalStore,
  localeStorageKey: SETTINGS_STORAGE_KEY,
  readLocalePreference(): LocalePreference {
    const stored = readJsonResult<PartialClientSettings | null>(SETTINGS_STORAGE_KEY);
    return normalizeLocalePreference(stored.status === "value" ? stored.value?.locale : undefined);
  },
  saveLocale(locale: LocalePreference): JsonWriteResult {
    const { saved } = internalStore.getState();
    const result = writeJson(SETTINGS_STORAGE_KEY, { ...saved, locale, dakenCounterV3ApiPortMigrated: true }, initialReadFailure);
    if (result.status === "saved") {
      internalStore.setState(state => ({
        ...state,
        saved: { ...state.saved, locale },
        draft: { ...state.draft, locale },
      }));
    }
    return result;
  },
  replaceAll(
    nextSettings: ClientSettings,
    options: { persist?: boolean; statusMessage?: string | null } = {},
  ): JsonWriteResult | null {
    const normalized = normalizeSettings(nextSettings);
    const statusMessage = options.statusMessage ?? null;
    if (options.persist) {
      return persistSettings(normalized, statusMessage);
    }

    applySettings(normalized, statusMessage, false);
    return null;
  },
  update<K extends keyof ClientSettings>(key: K, value: ClientSettings[K]): void {
    internalStore.setState((state) => ({
      ...state,
      draft: syncVoiceDraft({
        ...state.draft,
        [key]: value,
      }),
      statusMessage: null,
    }));
  },
  updateGamepad(update: Partial<GamepadSettingsValues>): void {
    internalStore.setState((state) => ({
      ...state,
      draft: { ...state.draft, ...update },
      statusMessage: null,
    }));
  },
  updateVoiceVolume(value: number): void {
    internalStore.setState((state) => ({
      ...state,
      draft: syncVoiceDraft({
        ...state.draft,
        voiceVolume: normalizeVoiceVolume(value),
      }),
      statusMessage: null,
    }));
  },
  updateVoiceMuted(value: boolean): void {
    internalStore.setState((state) => ({
      ...state,
      draft: syncVoiceDraft({
        ...state.draft,
        voiceMuted: value,
      }),
      statusMessage: null,
    }));
  },
  save(nextSettings: ClientSettings = internalStore.getState().draft, unsavedInput?: UnsavedSettingsInput): JsonWriteResult {
    return persistSettings(normalizeSettings(nextSettings), "Saved local settings.", unsavedInput);
  },
  restoreDraftFromSaved(): void {
    internalStore.setState((state) => ({
      ...state,
      draft: state.saved,
      statusMessage: null,
    }));
  },
  resetDraft(): void {
    internalStore.setState((state) => ({
      ...state,
      draft: state.saved,
      statusMessage: "Reverted draft to saved values.",
    }));
  },
  setStatusMessage(message: string | null): void {
    internalStore.setState((state) => ({
      ...state,
      statusMessage: message,
    }));
  },
};

export function useSettingsStore<TSelected>(
  selector: (state: SettingsStoreState) => TSelected,
): TSelected {
  return useExternalStore(internalStore, selector);
}
