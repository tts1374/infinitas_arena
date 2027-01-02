import { useText, type MessageKey } from "../i18n";
import { httpFailure } from "../i18n/notices";
import { LanguageSettingsSection } from "../features/settings/LanguageSettingsSection";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OverlaySettings } from "../features/overlay/OverlayControls";
import { GamepadSettings } from "../features/gamepad/GamepadSettings";
import { isLocalSongUnlockUnset, summarizeSongPacks } from "../features/room/song-unlock-summary";
import { InitialSettingsGuide, TrackerReleaseLink } from "../features/settings/InitialSettingsGuide";
import {
  SettingsBadge,
  SettingsCategoryPanel,
  SettingsNavigation,
  settingsCategories,
  type SettingsCategory,
} from "../features/settings/SettingsNavigation";
import {
  AlertTriangle,
  Database,
  MessageSquare,
  Save,
  CheckSquare,
  CheckCircle2,
  Square,
  Check,
  Loader2,
  User,
  Volume2,
  VolumeX,
} from "lucide-react";
import { matchHistoryOverlayService } from "../services/match-history-overlay";
import { useSongPackCatalog } from "../services/song-pack-catalog";
import { sendFeedback, type FeedbackRequest } from "../services/worker-api-client";
import {
  DAKEN_COUNTER_V3_DEFAULT_PORT,
  getVoicePlaybackVolume,
  isValidPortNumber,
  isVoicePlaybackEnabled,
  SOURCE_PORT_MAX,
  SOURCE_PORT_MIN,
  settingsStore,
  type ClientSettings,
  useSettingsStore,
} from "../stores/settings-store";
import { useSourceStore } from "../stores/source-store";
import clientPackageJson from "../../package.json";

interface SettingsPageProps {
  roomJoined: boolean;
  focusSongUnlocks?: boolean;
  focusObsOverlay?: boolean;
  onNavigateToLobby: () => void;
}

const DJ_NAME_PATTERN = /^[a-zA-Z0-9.\-*&!?#$]*$/;
const DJ_NAME_MAX_LENGTH = 6;
const CONNECTION_MESSAGES = {
  IDLE: { title: "settings.checkingConnection", help: null },
  CONNECTING: { title: "settings.checkingConnection", help: null },
  RUNNING: { title: "settings.connected", help: null },
  ERROR: { title: "settings.disconnected", help: "settings.trackerTroubleshooting" },
  UNAVAILABLE: { title: "settings.connectionUnknown", help: "settings.checkInDesktop" },
} as const;

const VOLUME_PREVIEW_SE_URL = "/se/count_beep.mp3";
const FEEDBACK_TITLE_MAX_LENGTH = 100;
const FEEDBACK_SUMMARY_MAX_LENGTH = 2000;
const FEEDBACK_STEPS_MAX_LENGTH = 2000;
const FEEDBACK_SUPPLEMENT_MAX_LENGTH = 2000;
const FEEDBACK_PROBLEM_MAX_LENGTH = 2000;
const FEEDBACK_PROPOSAL_MAX_LENGTH = 2000;
const FEEDBACK_CONTENT_MAX_LENGTH = 3000;
const FEEDBACK_SCREEN = "SettingsScreen";
const APP_VERSION = typeof clientPackageJson.version === "string" ? clientPackageJson.version : "unknown";

type FeedbackCategory = "bug" | "feature" | "other";
type SettingsErrorField = "display_name" | "source_port";
type UnlockSetting = "bitUnlockEnabled" | "djpUnlockEnabled" | "allowLeggendaria";

interface FeedbackDraft {
  category: FeedbackCategory;
  title: string;
  summary: string;
  steps: string;
  supplement: string;
  problem: string;
  proposal: string;
  content: string;
}

type SaveStatus = "idle" | "saving" | "saved" | "save_error" | "validation_error";

type SettingsProblem = ({ text: string } | { messageKey: MessageKey }) & { detail?: string };

const AUTOSAVE_DEBOUNCE_MS = 500;
const AUTOSAVE_SAVED_MESSAGE_DURATION_MS = 2_000;

function saveValidSettings() {
  const { draft, saved } = settingsStore.getState();
  const displayNameError = validateDisplayName(draft.displayName);
  const portInvalid = !isValidPortNumber(draft.dakenCounterV3Port);
  const nextSettings = {
    ...draft,
    displayName: displayNameError === null ? draft.displayName : saved.displayName,
    dakenCounterV3Port: portInvalid ? saved.dakenCounterV3Port : draft.dakenCounterV3Port,
  };
  const hasChanges = (Object.keys(nextSettings) as Array<keyof ClientSettings>)
    .some((key) => nextSettings[key] !== saved[key]);
  const unsavedInput = displayNameError !== null || portInvalid
    ? {
        ...(displayNameError !== null ? { displayName: draft.displayName } : {}),
        ...(portInvalid ? { dakenCounterV3Port: draft.dakenCounterV3Port } : {}),
      }
    : undefined;
  const result = hasChanges ? settingsStore.save(nextSettings, unsavedInput) : null;
  if (result?.status === "saved") {
    settingsStore.setStatusMessage(null);
  }
  return { displayNameError, portInvalid, result };
}

export function SettingsProblemNotice({ problem }: { problem: SettingsProblem }) {
  const t = useText();
  return (
    <div className="space-y-2 [overflow-wrap:anywhere]">
      <p role="alert" className="text-sm font-semibold text-red-300">
        {"messageKey" in problem ? t(problem.messageKey) : problem.text}
      </p>
      {problem.detail ? (
        <details key={problem.detail} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-300">
          <summary className="cursor-pointer">{t("glossary.technicalDetails")}</summary>
          <p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap">{problem.detail}</p>
        </details>
      ) : null}
    </div>
  );
}

function RoomSettingsLock() {
  const t = useText();
  return (
    <span className="rounded-full bg-amber-500/20 px-3 py-1 text-xs font-bold text-amber-300">
      {t("settings.roomLocked")}
    </span>
  );
}

export function SongPackErrorDialog({ error, onClose }: { error: unknown; onClose: () => void }) {
  const t = useText();
  const problem = httpFailure(error, "settings.checkConnectionAndReopen");
  return (
    <div className="fixed inset-0 z-[1250]">
      <div className="absolute inset-0 bg-black/80 backdrop-blur-[2px]" />
      <div className="relative flex min-h-full items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="song-pack-error-title"
          className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-amber-500/25 bg-[#252526] p-7 shadow-[0_25px_70px_rgba(0,0,0,0.8)]"
        >
          <h2 id="song-pack-error-title" className="text-xl font-black text-white">{t("settings.packsLoadFailed")}</h2>
          <div className="mt-4">
            <SettingsProblemNotice problem={problem} />
          </div>
          <div className="mt-6 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-cyan-500 px-6 py-3 text-sm font-black text-black transition-all hover:bg-cyan-400"
            >
              {t("common.close")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const categoryDescriptions = {
  basic: "settings.basicDescription",
  songs: "settings.songsDescription",
  tools: "settings.toolsDescription",
  advanced: "settings.advancedDescription",
  other: "settings.otherDescription",
} as const;

export function SettingsPage({ roomJoined, focusSongUnlocks = false, focusObsOverlay = false, onNavigateToLobby }: SettingsPageProps) {
  const t = useText();
  const draft = useSettingsStore((state) => state.draft);
  const saved = useSettingsStore((state) => state.saved);
  const savedConnectionState = useSourceStore((state) => state.connectionStatus);
  const connectionState = draft.dakenCounterV3Port === saved.dakenCounterV3Port ? savedConnectionState : null;
  const connectionMessage = connectionState !== null
    ? CONNECTION_MESSAGES[connectionState]
    : { title: "settings.portUnsaved", help: "settings.portCheckAfterSave" } as const;
  const savedApiBaseUrl = saved.apiBaseUrl;
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const autosaveDebounceTimerRef = useRef<number | null>(null);
  const autosaveSavedTimerRef = useRef<number | null>(null);
  const [displayNameError, setDisplayNameError] = useState<MessageKey | null>(null);
  const [validationProblem, setValidationProblem] = useState<SettingsProblem | null>(null);
  const [saveProblem, setSaveProblem] = useState<SettingsProblem | null>(null);
  const [focusedErrorField, setFocusedErrorField] = useState<SettingsErrorField | null>(null);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState<FeedbackDraft>(() => createInitialFeedbackDraft());
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [feedbackProblem, setFeedbackProblem] = useState<SettingsProblem | null>(null);
  const [isFeedbackSubmitting, setIsFeedbackSubmitting] = useState(false);
  const packCatalog = useSongPackCatalog(draft.apiBaseUrl);
  const songPacks = packCatalog.status === "ready" ? packCatalog.packs : [];
  const isSongPackLoading = packCatalog.status === "loading";
  const [dismissedPackFailure, setDismissedPackFailure] = useState<typeof packCatalog | null>(null);
  const songUnlockHeadingRef = useRef<HTMLHeadingElement>(null);
  const contentPaneRef = useRef<HTMLDivElement>(null);
  const [isResettingMatchHistory, setIsResettingMatchHistory] = useState(false);
  const [matchHistoryReset, setMatchHistoryReset] = useState<"success" | SettingsProblem | null>(null);


  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const saveStatusLabel =
    saveStatus === "saving"
      ? t("settings.saving")
      : saveStatus === "saved"
        ? t("settings.saved")
        : saveStatus === "save_error"
          ? t("settings.saveFailed")
          : saveStatus === "validation_error"
            ? t("settings.notSavedInvalid")
            : null;
  const saveStatusToneClass =
    saveStatus === "saving"
      ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-300"
      : saveStatus === "saved"
        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
        : saveStatus === "save_error"
          ? "border-red-500/40 bg-red-500/10 text-red-300"
          : saveStatus === "validation_error"
            ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
            : "border-white/15 bg-black/35 text-gray-400";
  const requestedCategory = focusObsOverlay ? "tools" : focusSongUnlocks ? "songs" : null;
  const [category, setCategory] = useState<SettingsCategory>(requestedCategory ?? "basic");
  const [focusedCategory, setFocusedCategory] = useState<SettingsCategory | null>(requestedCategory);
  const { label: categoryKey, icon: CategoryIcon } = settingsCategories[category];
  const nameNeeded = validateDisplayName(saved.displayName) !== null;
  const songsUnset = isLocalSongUnlockUnset(saved);
  const toolsNeedCheck = !isValidPortNumber(saved.dakenCounterV3Port) || connectionState !== "RUNNING";
  const { count: packCount, total: packTotal } = summarizeSongPacks(
    saved.ownedPackIds,
    packCatalog.status === "ready" ? packCatalog.packs : null,
  );
  const packCountLabel = packTotal === null ? String(packCount) : `${packCount}/${packTotal}`;
  const inputWarning = { label: t("settings.checkInput"), tone: "warning" } as const;

  const togglePack = (packId: number) => {
    const currentOwnedPackIds = settingsStore.getState().draft.ownedPackIds;
    const nextOwnedPackIds = currentOwnedPackIds.includes(packId)
      ? currentOwnedPackIds.filter((currentPackId) => currentPackId !== packId)
      : [...currentOwnedPackIds, packId].sort((left, right) => left - right);
    updateSongSettings("ownedPackIds", nextOwnedPackIds);
  };

  useEffect(() => {
    settingsStore.restoreDraftFromSaved();
    setDisplayNameError(null);
    setValidationProblem(null);
  }, []);

  useEffect(() => {
    return () => {
      flushPendingAutosave(false);
      clearAutosaveSavedTimer();
    };
  }, []);

  useLayoutEffect(() => {
    if (requestedCategory !== null) {
      selectCategory(requestedCategory);
    }
    setFocusedCategory(requestedCategory);
  }, [requestedCategory]);

  useLayoutEffect(() => {
    if (category === "songs" && focusedCategory === "songs") {
      songUnlockHeadingRef.current?.scrollIntoView({ block: "start" });
      songUnlockHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [category, focusedCategory]);

  useEffect(() => {
    return () => {
      if (previewAudioRef.current !== null) {
        previewAudioRef.current.pause();
        previewAudioRef.current.currentTime = 0;
        previewAudioRef.current = null;
      }
    };
  }, []);

  function stopVolumePreviewAudio(): void {
    if (previewAudioRef.current === null) {
      return;
    }

    previewAudioRef.current.pause();
    previewAudioRef.current.currentTime = 0;
    previewAudioRef.current = null;
  }

  function playVolumePreviewOnRelease(): void {
    const currentDraft = settingsStore.getState().draft;
    if (!isVoicePlaybackEnabled(currentDraft)) {
      stopVolumePreviewAudio();
      return;
    }

    stopVolumePreviewAudio();
    const audio = new Audio(VOLUME_PREVIEW_SE_URL);
    audio.volume = getVoicePlaybackVolume(currentDraft);
    previewAudioRef.current = audio;

    const cleanup = () => {
      if (previewAudioRef.current === audio) {
        previewAudioRef.current = null;
      }
    };

    audio.addEventListener("ended", cleanup, { once: true });
    audio.addEventListener("pause", cleanup, { once: true });
    void audio.play().catch(() => {
      cleanup();
    });
  }

  function clearAutosaveDebounceTimer(): boolean {
    if (autosaveDebounceTimerRef.current === null) {
      return false;
    }
    window.clearTimeout(autosaveDebounceTimerRef.current);
    autosaveDebounceTimerRef.current = null;
    return true;
  }

  function flushPendingAutosave(showStatus = true): void {
    if (clearAutosaveDebounceTimer()) {
      if (showStatus) performAutosave();
      else saveValidSettings();
    }
  }

  function selectCategory(nextCategory: SettingsCategory): void {
    if (category === nextCategory) return;
    flushPendingAutosave();
    stopVolumePreviewAudio();
    if (contentPaneRef.current) contentPaneRef.current.scrollTop = 0;
    setCategory(nextCategory);
    setFocusedCategory(null);
  }

  function clearAutosaveSavedTimer(): void {
    if (autosaveSavedTimerRef.current === null) {
      return;
    }
    window.clearTimeout(autosaveSavedTimerRef.current);
    autosaveSavedTimerRef.current = null;
  }

  function performAutosave(): void {
    clearAutosaveDebounceTimer();
    clearAutosaveSavedTimer();
    setSaveStatus("saving");
    const { displayNameError: nameError, portInvalid, result } = saveValidSettings();
    setDisplayNameError(nameError);
    setValidationProblem(portInvalid
      ? { text: t("settings.invalidPort", { min: SOURCE_PORT_MIN, max: SOURCE_PORT_MAX }) }
      : null);
    setFocusedErrorField(nameError !== null ? "display_name" : portInvalid ? "source_port" : null);

    if (result !== null && result.status !== "saved") {
      setSaveProblem(createSettingsProblem(
        result.status === "malformed"
          ? t("settings.readFailed")
          : t("settings.writeFailed"),
        result.status === "error" ? result.reason : null,
      ));
      setSaveStatus("save_error");
      return;
    }

    setSaveProblem(null);
    if (nameError !== null || portInvalid) {
      setSaveStatus("validation_error");
      return;
    }
    if (result === null) {
      setSaveStatus("idle");
      return;
    }

    setSaveStatus("saved");
    autosaveSavedTimerRef.current = window.setTimeout(() => {
      setSaveStatus("idle");
      autosaveSavedTimerRef.current = null;
    }, AUTOSAVE_SAVED_MESSAGE_DURATION_MS);
  }

  function queueAutosave(): void {
    clearAutosaveDebounceTimer();
    clearAutosaveSavedTimer();
    setSaveStatus((current) => (current === "saved" ? "idle" : current));
    autosaveDebounceTimerRef.current = window.setTimeout(performAutosave, AUTOSAVE_DEBOUNCE_MS);
  }

  function updateSongSettings<K extends UnlockSetting | "ownedPackIds">(key: K, value: ClientSettings[K]): void {
    if (roomJoined) {
      return;
    }
    settingsStore.update(key, value);
    performAutosave();
  }

  function toggleUnlockSetting(key: UnlockSetting): void {
    updateSongSettings(key, !settingsStore.getState().draft[key]);
  }

  async function handleSubmitFeedback(): Promise<void> {
    const validationError = validateFeedbackDraft(feedbackDraft);
    if (validationError !== null) {
      setFeedbackProblem({ messageKey: validationError });
      return;
    }

    setFeedbackProblem(null);
    setIsFeedbackSubmitting(true);
    try {
      await sendFeedback(savedApiBaseUrl, buildFeedbackRequest(feedbackDraft));
      setFeedbackDraft(createInitialFeedbackDraft());
      setIsFeedbackModalOpen(false);
      setFeedbackSent(true);
    } catch (error) {
      setFeedbackProblem(httpFailure(error, "settings.feedbackFailed", "httpNotice.feedbackValidation"));
    } finally {
      setIsFeedbackSubmitting(false);
    }
  }

  async function handleResetMatchHistory(): Promise<void> {
    setIsResettingMatchHistory(true);
    setMatchHistoryReset(null);
    try {
      const result = await matchHistoryOverlayService.resetHistory();
      setMatchHistoryReset(result.status === "saved" ? "success" : createSettingsProblem(
        result.status === "malformed"
          ? t("settings.historyReadFailed")
          : t("settings.historyResetFailed"),
        result.status === "error" ? result.reason : null,
      ));
    } finally {
      setIsResettingMatchHistory(false);
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-col lg:flex-row">
      <SettingsNavigation
        active={category}
        status={{
          basic: {
            summary: t("settings.playerSummary"),
            badge: displayNameError ? inputWarning : nameNeeded ? { label: t("settings.required"), tone: "warning" } : undefined,
          },
          songs: {
            summary: songsUnset ? t("settings.baseSongs") : t("settings.ownedPacksCount", { count: packCountLabel }),
            badge: roomJoined ? { label: t("settings.locked"), tone: "warning" }
              : songsUnset ? { label: t("settings.notConfigured"), tone: "warning" }
              : { label: packCountLabel, tone: "neutral" },
          },
          tools: {
            summary: t("settings.padObsSummary", { gamepad: draft.gamepadEnabled ? "ON" : "OFF", obs: draft.obsOverlayEnabled ? "ON" : "OFF" }),
            badge: validationProblem ? inputWarning
              : toolsNeedCheck ? { label: t("settings.checkRequired"), tone: "warning" } : { label: t("settings.connectedShort"), tone: "success" },
          },
          advanced: { summary: t("settings.advancedSummary") },
          other: { summary: t("settings.feedback") },
        }}
        onSelect={selectCategory}
        onBack={() => {
          flushPendingAutosave(false);
          onNavigateToLobby();
        }}
      />

      <div ref={contentPaneRef} className="custom-scrollbar min-w-0 flex-1 overflow-y-auto">
        <div className="@container mx-auto max-w-[968px] space-y-5 px-3 py-5 sm:px-4 lg:px-6 lg:py-6">
          <header className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <CategoryIcon size={19} className="shrink-0 text-cyan-400" aria-hidden="true" />
                <h2
                  id={category === "songs" ? "settings-song-unlocks" : undefined}
                  ref={category === "songs" ? songUnlockHeadingRef : undefined}
                  tabIndex={category === "songs" ? -1 : undefined}
                  className="text-xl font-black text-white"
                >
                  {t(categoryKey)}
                </h2>
                {category === "songs" ? (
                  roomJoined ? <RoomSettingsLock /> : songsUnset ? <SettingsBadge label={t("settings.noPacksSet")} tone="warning" /> : null
                ) : null}
              </div>
              <p className="text-xs leading-relaxed text-gray-300">{t(categoryDescriptions[category])}</p>
            </div>
            <div className="shrink-0" aria-live="polite" aria-atomic="true">
              <div className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${saveStatusToneClass}`}>
                {saveStatus === "saving" ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : saveStatus === "saved" ? (
                  <CheckCircle2 size={14} aria-hidden="true" />
                ) : saveStatus === "save_error" || saveStatus === "validation_error" ? (
                  <AlertTriangle size={14} aria-hidden="true" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                {saveStatusLabel ?? t("settings.autosave")}
              </div>
            </div>
          </header>

          <SettingsCategoryPanel category="basic" active={category}>
            <InitialSettingsGuide
              nameNeeded={nameNeeded}
              toolsNeedCheck={toolsNeedCheck}
              songsUnset={songsUnset}
              onOpenTools={() => {
                selectCategory("tools");
                document.getElementById("settings-tab-tools")?.focus();
              }}
            />
            <section className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1b1f] p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-3">
                <User size={18} className="text-cyan-400" aria-hidden="true" />
                <h3 className="text-sm font-bold text-white">{t("settings.player")}</h3>
                <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-200">{t("settings.requiredForMatch")}</span>
              </div>

              <div className="max-w-[25rem]">
                <label htmlFor="settings-dj-name" className="text-[10px] font-black uppercase text-gray-400">DJ NAME</label>
                <input
                  id="settings-dj-name"
                  type="text"
                  value={draft.displayName}
                  maxLength={DJ_NAME_MAX_LENGTH}
                  onChange={(event) => {
                    const nextValue = event.currentTarget.value;
                    settingsStore.update("displayName", nextValue);
                    queueAutosave();
                    if (focusedErrorField === "display_name") {
                      setFocusedErrorField(null);
                    }
                    setDisplayNameError(validateDisplayName(nextValue));
                  }}
                  aria-invalid={displayNameError !== null}
                  aria-describedby={displayNameError ? "settings-dj-name-hint settings-dj-name-error" : "settings-dj-name-hint"}
                  placeholder="DJNAME"
                  className={`mt-2 w-full scroll-mt-20 rounded-xl border bg-[#252526] px-3 py-2.5 font-bold text-white outline-hidden transition-all placeholder:text-gray-600 ${
                    displayNameError
                      ? focusedErrorField === "display_name"
                        ? "border-red-500 ring-2 ring-red-500/30"
                        : "border-red-500"
                    : nameNeeded ? "border-amber-400/40 focus:border-cyan-500" : "border-white/10 focus:border-cyan-500"
                  }`}
                />
                <p id="settings-dj-name-hint" className="mt-2 text-xs text-gray-400">
                  {t("settings.nameHint")}
                </p>
                {displayNameError ? (
                  <p id="settings-dj-name-error" className="mt-2 text-sm font-semibold text-red-400">{t(displayNameError)}</p>
                ) : null}
              </div>
            </section>
            <LanguageSettingsSection />
          </SettingsCategoryPanel>

          <SettingsCategoryPanel category="songs" active={category}>
            <section aria-label={t("settings.unlocksAndPacks")} className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1b1f] p-4 sm:p-5">
              <div className="grid gap-2.5 border-b border-white/10 pb-4 @min-[34rem]:grid-cols-3">
                <button
                  type="button"
                  disabled={roomJoined}
                  aria-pressed={draft.bitUnlockEnabled}
                  onClick={() => toggleUnlockSetting("bitUnlockEnabled")}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition-all ${
                    draft.bitUnlockEnabled
                      ? "border-cyan-500 bg-cyan-500/10 text-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.15)]"
                      : "border-white/5 bg-[#1e1e1e] text-gray-400 hover:border-white/20"
                  } ${roomJoined ? "cursor-not-allowed opacity-70" : ""}`}
                >
                  <span className="font-bold">{t("settings.bitUnlocks")}</span>
                  {draft.bitUnlockEnabled ? <CheckSquare size={20} /> : <Square size={20} />}
                </button>
                <button
                  type="button"
                  disabled={roomJoined}
                  aria-pressed={draft.djpUnlockEnabled}
                  onClick={() => toggleUnlockSetting("djpUnlockEnabled")}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition-all ${
                    draft.djpUnlockEnabled
                      ? "border-cyan-500 bg-cyan-500/10 text-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.15)]"
                      : "border-white/5 bg-[#1e1e1e] text-gray-400 hover:border-white/20"
                  } ${roomJoined ? "cursor-not-allowed opacity-70" : ""}`}
                >
                  <span className="font-bold">{t("settings.djpUnlocks")}</span>
                  {draft.djpUnlockEnabled ? <CheckSquare size={20} /> : <Square size={20} />}
                </button>
                <button
                  type="button"
                  disabled={roomJoined}
                  aria-pressed={draft.allowLeggendaria}
                  onClick={() => toggleUnlockSetting("allowLeggendaria")}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition-all ${
                    draft.allowLeggendaria
                      ? "border-cyan-500 bg-cyan-500/10 text-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.15)]"
                      : "border-white/5 bg-[#1e1e1e] text-gray-400 hover:border-white/20"
                  } ${roomJoined ? "cursor-not-allowed opacity-70" : ""}`}
                >
                  <span className="font-bold">{t("settings.leggendaria")}</span>
                  {draft.allowLeggendaria ? <CheckSquare size={20} /> : <Square size={20} />}
                </button>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-gray-300">{t("settings.ownedPacks")} <span className="ml-1 text-gray-400">{packCountLabel}</span></h3>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    <button
                      type="button"
                      disabled={roomJoined || songPacks.length === 0}
                      onClick={() => {
                        const allPackIds = Array.from(new Set(songPacks.map((pack) => pack.inf_pack_id))).sort(
                          (left, right) => left - right,
                        );
                        updateSongSettings("ownedPackIds", allPackIds);
                      }}
                      className="text-xs font-bold text-cyan-400 hover:underline disabled:cursor-not-allowed disabled:text-gray-600 disabled:no-underline"
                    >
                      {t("settings.selectAll")}
                    </button>
                    <button
                      type="button"
                      disabled={roomJoined || draft.ownedPackIds.length === 0}
                      onClick={() => updateSongSettings("ownedPackIds", [])}
                      className="text-xs font-bold text-gray-500 hover:underline disabled:cursor-not-allowed disabled:text-gray-600 disabled:no-underline"
                    >
                      {t("settings.clearAll")}
                    </button>
                  </div>
                </div>

                {isSongPackLoading ? (
                  <p className="text-xs font-semibold text-cyan-300">{t("settings.loadingPacks")}</p>
                ) : null}

                <div className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto pr-2 custom-scrollbar @min-[34rem]:grid-cols-2">
                  {songPacks.map((pack) => {
                    const isOwned = draft.ownedPackIds.includes(pack.inf_pack_id);
                    return (
                      <button
                        key={pack.inf_pack_id}
                        type="button"
                        disabled={roomJoined}
                        aria-pressed={isOwned}
                        onClick={() => {
                          togglePack(pack.inf_pack_id);
                        }}
                        className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-all ${
                          isOwned
                            ? "border-cyan-500/50 bg-cyan-500/10 text-white"
                            : "border-white/5 bg-[#1e1e1e] text-gray-400 hover:border-white/20"
                        } ${roomJoined ? "cursor-not-allowed opacity-70" : ""}`}
                      >
                        <div
                          className={`h-5 w-5 shrink-0 rounded-sm border flex items-center justify-center transition-colors ${
                            isOwned
                              ? "border-cyan-500 bg-cyan-500 text-black"
                              : "border-white/20 bg-black/50"
                          }`}
                        >
                          {isOwned ? <Check size={14} strokeWidth={4} /> : null}
                        </div>
                        <span className="min-w-0 text-sm font-bold leading-snug [overflow-wrap:anywhere]">{pack.pack_name}</span>
                      </button>
                    );
                  })}
                </div>
                {!isSongPackLoading && songPacks.length === 0 ? (
                  <p className="text-xs font-semibold text-gray-500">{t("settings.noPacksLoaded")}</p>
                ) : null}
              </div>
            </section>
          </SettingsCategoryPanel>

          <SettingsCategoryPanel category="tools" active={category}>
            <section aria-labelledby="settings-daken-heading" className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1b1f] p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-3">
                <Database size={18} className="text-cyan-400" aria-hidden="true" />
                <h3 id="settings-daken-heading" className="text-sm font-bold text-white">{t("glossary.dakenCounter")}</h3>
                <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-200">{t("settings.requiredForMatch")}</span>
                {roomJoined ? <RoomSettingsLock /> : null}
              </div>
              <div className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-5">
                <div className="space-y-3">
                  <ol id="settings-source-hint" className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-gray-300">
                    <li>{t("settings.launchTracker")}</li>
                    <li>{t("settings.enableLocalApi")}</li>
                    <li>{t("settings.enterShownPort")}</li>
                  </ol>
                  <TrackerReleaseLink />
                  <div role="status" className="rounded-xl border border-white/10 bg-[#252526] px-3 py-2.5">
                    <p className={`text-sm font-bold ${connectionState === "RUNNING" ? "text-emerald-300" : connectionState === "ERROR" ? "text-amber-300" : "text-gray-200"}`}>
                      {t(connectionMessage.title)}
                    </p>
                    {connectionMessage.help ? <p className="mt-1 text-xs leading-relaxed text-gray-300">{t(connectionMessage.help)}</p> : null}
                  </div>
                </div>
                <div className="min-w-0 space-y-2">
                  <label htmlFor="settings-source-input" className="mb-2 block text-xs font-bold text-gray-300">
                    {t("settings.port")}
                  </label>
                  <input
                    id="settings-source-input"
                    type="number"
                    inputMode="numeric"
                    min={SOURCE_PORT_MIN}
                    max={SOURCE_PORT_MAX}
                    step={1}
                    value={draft.dakenCounterV3Port}
                    disabled={roomJoined}
                    onChange={(event) => {
                      const parsed = event.currentTarget.valueAsNumber;
                      settingsStore.update("dakenCounterV3Port", Number.isFinite(parsed) ? parsed : 0);
                      queueAutosave();
                      if (focusedErrorField === "source_port") setFocusedErrorField(null);
                      setValidationProblem(null);
                    }}
                    aria-invalid={validationProblem !== null}
                    aria-describedby={validationProblem ? "settings-source-hint settings-source-error" : "settings-source-hint"}
                    placeholder={String(DAKEN_COUNTER_V3_DEFAULT_PORT)}
                    className={`w-full scroll-mt-20 rounded-xl border bg-[#151515] px-3 py-2.5 text-sm font-mono text-gray-300 outline-hidden placeholder:text-gray-600 disabled:cursor-not-allowed disabled:opacity-70 ${
                      validationProblem
                        ? focusedErrorField === "source_port"
                          ? "border-red-500 ring-2 ring-red-500/30"
                          : "border-red-500"
                        : "border-white/5 focus:border-cyan-500"
                    }`}
                  />
                  {validationProblem ? (
                    <div id="settings-source-error"><SettingsProblemNotice problem={validationProblem} /></div>
                  ) : null}
                  <details className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-300 [overflow-wrap:anywhere]">
                    <summary className="cursor-pointer">{t("settings.connectionDetails")}</summary>
                    <div className="mt-2 space-y-1">
                      <p>{t("settings.localApi")} <code>ws://127.0.0.1:{saved.dakenCounterV3Port}/api/v1</code></p>
                      <p>{t("settings.defaultPort")} <code>{DAKEN_COUNTER_V3_DEFAULT_PORT}</code></p>
                    </div>
                  </details>
                </div>
              </div>
            </section>

            <section aria-labelledby="settings-optional-tools-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="settings-optional-tools-heading" className="text-xs font-bold text-gray-300">{t("settings.controlAndStreaming")}</h3>
                {roomJoined ? <p className="text-xs font-semibold text-emerald-300">{t("settings.changeDuringMatch")}</p> : null}
              </div>
              <GamepadSettings settings={draft} onChange={update => {
                settingsStore.updateGamepad(update);
                performAutosave();
              }} />
              <OverlaySettings
                enabled={draft.obsOverlayEnabled === true}
                layout={draft.obsOverlayLayout ?? "panel"}
                lite={draft.obsOverlayLite === true}
                focus={focusedCategory === "tools"}
                onEnabled={enabled => {
                  settingsStore.update("obsOverlayEnabled", enabled);
                  performAutosave();
                }}
                onLayout={layout => {
                  settingsStore.update("obsOverlayLayout", layout);
                  performAutosave();
                }}
                onLite={lite => {
                  settingsStore.update("obsOverlayLite", lite);
                  performAutosave();
                }}
              />
            </section>
          </SettingsCategoryPanel>

          <SettingsCategoryPanel category="advanced" active={category}>
            <section className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1b1f] p-4 sm:p-5">
              <div className="flex items-center gap-3 border-b border-white/5 pb-4">
                <Volume2 size={20} className="text-cyan-400" />
                <h3 className="text-sm font-bold text-white">{t("settings.voice")}</h3>
              </div>

              <div className="max-w-md space-y-4">
                <div className="flex items-end justify-between gap-4">
                  <div className="space-y-1">
                    <label htmlFor="settings-voice-volume" className="text-xs font-bold text-gray-400">{t("settings.volume")}</label>
                    <div className="text-3xl font-black italic text-white">
                      {draft.voiceMuted ? "MUTE" : draft.voiceVolume}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={draft.voiceMuted ? t("settings.unmute") : t("settings.mute")}
                    onClick={() => {
                      settingsStore.updateVoiceMuted(!settingsStore.getState().draft.voiceMuted);
                      queueAutosave();
                    }}
                    className={`rounded-xl p-3 transition-all ${
                      draft.voiceMuted
                        ? "border border-red-500/30 bg-red-500/20 text-red-400"
                        : "bg-white/5 text-gray-400 hover:text-white"
                    }`}
                  >
                    {draft.voiceMuted ? <VolumeX size={24} /> : <Volume2 size={24} />}
                  </button>
                </div>

                <input
                  id="settings-voice-volume"
                  type="range"
                  min="0"
                  max="100"
                  value={draft.voiceVolume}
                  disabled={draft.voiceMuted}
                  onChange={(event) => {
                    settingsStore.updateVoiceVolume(Number(event.currentTarget.value));
                    queueAutosave();
                  }}
                  onPointerUp={playVolumePreviewOnRelease}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[#1e1e1e] accent-cyan-500 disabled:cursor-not-allowed"
                />

                <div className="flex justify-between text-[10px] font-black uppercase tracking-tighter text-gray-600">
                  <span>{t("settings.min")}</span>
                  <span>{t("settings.max")}</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    settingsStore.update("enablePresentationSe", !settingsStore.getState().draft.enablePresentationSe);
                    queueAutosave();
                  }}
                  className={`flex w-full items-center justify-between rounded-xl border p-4 text-left transition-all ${
                    draft.enablePresentationSe
                      ? "border-cyan-500/50 bg-cyan-500/10 text-cyan-300 shadow-[0_0_15px_rgba(6,182,212,0.15)]"
                      : "border-white/5 bg-[#1e1e1e] text-gray-400 hover:border-white/20"
                  }`}
                >
                  <div className="space-y-1">
                    <p className="text-sm font-bold">{t("settings.soundEffects")}</p>
                    <p className="text-[11px] font-semibold text-gray-500">
                      {t("settings.soundEffectsDefault")}
                    </p>
                  </div>
                  {draft.enablePresentationSe ? <CheckSquare size={20} /> : <Square size={20} />}
                </button>
              </div>
            </section>

            <section className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1b1f] p-4 sm:p-5">
              <div className="flex items-center gap-3 border-b border-white/5 pb-4">
                <Database size={20} className="text-cyan-400" />
                <h3 className="text-sm font-bold text-white">{t("settings.matchHistory")}</h3>
              </div>

              <div className="max-w-md space-y-4">
                <p className="text-sm font-semibold leading-relaxed text-gray-300">
                  {t("settings.clearHistoryHint")}
                </p>
                <button
                  type="button"
                  disabled={isResettingMatchHistory}
                  onClick={() => {
                    void handleResetMatchHistory();
                  }}
                  className={`w-full rounded-xl px-4 py-3 text-sm font-black transition-all ${
                    isResettingMatchHistory
                      ? "cursor-not-allowed bg-gray-700 text-gray-400"
                      : "bg-red-500/90 text-white hover:bg-red-400"
                  }`}
                >
                  {isResettingMatchHistory ? t("settings.resettingHistory") : t("settings.resetHistory")}
                </button>
                {matchHistoryReset === "success" ? (
                  <p role="status" className="text-sm font-semibold text-emerald-300">{t("settings.resetHistoryDone")}</p>
                ) : matchHistoryReset ? <SettingsProblemNotice problem={matchHistoryReset} /> : null}
              </div>
            </section>
          </SettingsCategoryPanel>

          <SettingsCategoryPanel category="other" active={category}>
            <section className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1b1f] p-4 sm:p-5">
              <div className="flex items-center gap-2.5 border-b border-white/10 pb-3">
                <MessageSquare size={18} className="text-cyan-400" aria-hidden="true" />
                <h3 className="text-sm font-bold text-white">{t("settings.feedback")}</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFeedbackProblem(null);
                  setFeedbackSent(false);
                  setIsFeedbackModalOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-500/20 px-4 py-2 text-sm font-black text-cyan-200 transition-all hover:bg-cyan-500/30"
              >
                <MessageSquare size={16} />
                {t("settings.sendFeedback")}
              </button>
              {feedbackSent ? (
                <p role="status" className="mt-3 text-xs font-bold text-emerald-300">{t("settings.feedbackSent")}</p>
              ) : null}
            </section>
          </SettingsCategoryPanel>

          {saveProblem ? (
            <footer><SettingsProblemNotice problem={saveProblem} /></footer>
          ) : null}
        </div>
      </div>

      {isFeedbackModalOpen ? (
        <div className="fixed inset-0 z-[1200]">
          <div className="absolute inset-0 bg-black/85 backdrop-blur-[2px]" />
          <div className="relative flex min-h-full items-center justify-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="settings-feedback-title"
              className="flex max-h-[90vh] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#252526] shadow-[0_25px_70px_rgba(0,0,0,0.8)]"
            >
              <div className="flex items-center justify-between border-b border-white/5 bg-white/[0.02] px-8 py-6">
                <h2 id="settings-feedback-title" className="text-xl font-black text-white">{t("settings.feedback")}</h2>
              </div>
              <div className="flex flex-col gap-5 overflow-y-auto p-8">
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-100">
                  <p>{t("settings.feedbackPublic")}</p>
                  <p>{t("settings.feedbackPrivacy")}</p>
                </div>

                <div className="space-y-2">
                  <label htmlFor="settings-feedback-category" className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-300">{t("settings.feedbackType")}</label>
                  <select
                    id="settings-feedback-category"
                    value={feedbackDraft.category}
                    onChange={(event) => {
                      const nextCategory = event.currentTarget.value as FeedbackCategory;
                      setFeedbackDraft((current) => ({ ...current, category: nextCategory }));
                      setFeedbackProblem(null);
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-3 text-sm font-bold text-white outline-hidden transition-all focus:border-cyan-500"
                  >
                    <option value="bug">{t("settings.feedbackBug")}</option>
                    <option value="feature">{t("settings.feedbackSuggestion")}</option>
                    <option value="other">{t("settings.feedbackOther")}</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label htmlFor="settings-feedback-subject" className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-300">{t("settings.feedbackSubject")}</label>
                  <input
                    id="settings-feedback-subject"
                    type="text"
                    value={feedbackDraft.title}
                    maxLength={FEEDBACK_TITLE_MAX_LENGTH}
                    onChange={(event) => {
                      const nextTitle = event.currentTarget.value;
                      setFeedbackDraft((current) => ({ ...current, title: nextTitle }));
                      setFeedbackProblem(null);
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-4 text-sm font-bold text-white outline-hidden transition-all placeholder:text-gray-600 focus:border-cyan-500"
                  />
                </div>

                {feedbackDraft.category === "bug" ? (
                  <>
                    <FeedbackTextarea
                      label={t("settings.feedbackWhatHappened")}
                      value={feedbackDraft.summary}
                      maxLength={FEEDBACK_SUMMARY_MAX_LENGTH}
                      onChange={(value) => {
                        setFeedbackDraft((current) => ({ ...current, summary: value }));
                        setFeedbackProblem(null);
                      }}
                    />
                    <FeedbackTextarea
                      label={t("settings.feedbackBefore")}
                      value={feedbackDraft.steps}
                      maxLength={FEEDBACK_STEPS_MAX_LENGTH}
                      onChange={(value) => {
                        setFeedbackDraft((current) => ({ ...current, steps: value }));
                        setFeedbackProblem(null);
                      }}
                    />
                    <FeedbackTextarea
                      label={t("settings.feedbackExtra")}
                      value={feedbackDraft.supplement}
                      maxLength={FEEDBACK_SUPPLEMENT_MAX_LENGTH}
                      onChange={(value) => {
                        setFeedbackDraft((current) => ({ ...current, supplement: value }));
                        setFeedbackProblem(null);
                      }}
                    />
                  </>
                ) : null}

                {feedbackDraft.category === "feature" ? (
                  <>
                    <FeedbackTextarea
                      label={t("settings.feedbackProblem")}
                      value={feedbackDraft.problem}
                      maxLength={FEEDBACK_PROBLEM_MAX_LENGTH}
                      onChange={(value) => {
                        setFeedbackDraft((current) => ({ ...current, problem: value }));
                        setFeedbackProblem(null);
                      }}
                    />
                    <FeedbackTextarea
                      label={t("settings.feedbackProposal")}
                      value={feedbackDraft.proposal}
                      maxLength={FEEDBACK_PROPOSAL_MAX_LENGTH}
                      onChange={(value) => {
                        setFeedbackDraft((current) => ({ ...current, proposal: value }));
                        setFeedbackProblem(null);
                      }}
                    />
                  </>
                ) : null}

                {feedbackDraft.category === "other" ? (
                  <FeedbackTextarea
                    label={t("settings.feedbackContent")}
                    value={feedbackDraft.content}
                    maxLength={FEEDBACK_CONTENT_MAX_LENGTH}
                    onChange={(value) => {
                      setFeedbackDraft((current) => ({ ...current, content: value }));
                      setFeedbackProblem(null);
                    }}
                  />
                ) : null}
              </div>

              <div className="shrink-0 border-t border-white/5 bg-[#252526] px-8 py-5">
                {feedbackProblem ? <SettingsProblemNotice problem={feedbackProblem} /> : null}

                <div className={`flex gap-3 ${feedbackProblem ? "pt-3" : ""}`}>
                  <button
                    type="button"
                    disabled={isFeedbackSubmitting}
                    onClick={() => {
                      setIsFeedbackModalOpen(false);
                    }}
                    className="flex-1 rounded-xl bg-white/5 py-4 font-bold text-white transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={isFeedbackSubmitting}
                    onClick={() => {
                      void handleSubmitFeedback();
                    }}
                    className={`flex-1 rounded-xl py-4 font-black transition-all ${
                      isFeedbackSubmitting
                        ? "cursor-not-allowed bg-gray-700 text-gray-400"
                        : "bg-cyan-500 text-black shadow-[0_10px_20px_rgba(6,182,212,0.2)] hover:bg-cyan-400"
                    }`}
                  >
                    {isFeedbackSubmitting ? t("settings.sending") : t("settings.send")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {packCatalog.status === "error" && packCatalog !== dismissedPackFailure ? (
        <SongPackErrorDialog error={packCatalog.error} onClose={() => setDismissedPackFailure(packCatalog)} />
      ) : null}
    </div>
  );
}

function createSettingsProblem(text: string, error: unknown): SettingsProblem {
  const detail = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return detail.trim().length > 0 ? { text, detail } : { text };
}

function validateDisplayName(value: string): MessageKey | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return "settings.nameRequired";
  }

  if (Array.from(trimmed).length > DJ_NAME_MAX_LENGTH) {
    return "settings.nameTooLong";
  }

  if (!DJ_NAME_PATTERN.test(trimmed)) {
    return "settings.nameInvalid";
  }

  return null;
}

function createInitialFeedbackDraft(): FeedbackDraft {
  return {
    category: "bug",
    title: "",
    summary: "",
    steps: "",
    supplement: "",
    problem: "",
    proposal: "",
    content: "",
  };
}

function validateFeedbackDraft(draft: FeedbackDraft): MessageKey | null {
  const title = draft.title.trim();
  if (title.length === 0) {
    return "settings.feedbackSubjectRequired";
  }
  if (Array.from(title).length > FEEDBACK_TITLE_MAX_LENGTH) {
    return "settings.feedbackSubjectTooLong";
  }

  if (draft.category === "bug") {
    if (draft.summary.trim().length === 0) {
      return "settings.feedbackWhatRequired";
    }
    if (Array.from(draft.summary.trim()).length > FEEDBACK_SUMMARY_MAX_LENGTH) {
      return "settings.feedbackWhatTooLong";
    }
    if (Array.from(draft.steps.trim()).length > FEEDBACK_STEPS_MAX_LENGTH) {
      return "settings.feedbackBeforeTooLong";
    }
    if (Array.from(draft.supplement.trim()).length > FEEDBACK_SUPPLEMENT_MAX_LENGTH) {
      return "settings.feedbackExtraTooLong";
    }
    return null;
  }

  if (draft.category === "feature") {
    if (draft.problem.trim().length === 0) {
      return "settings.feedbackProblemRequired";
    }
    if (draft.proposal.trim().length === 0) {
      return "settings.feedbackProposalRequired";
    }
    if (Array.from(draft.problem.trim()).length > FEEDBACK_PROBLEM_MAX_LENGTH) {
      return "settings.feedbackProblemTooLong";
    }
    if (Array.from(draft.proposal.trim()).length > FEEDBACK_PROPOSAL_MAX_LENGTH) {
      return "settings.feedbackProposalTooLong";
    }
    return null;
  }

  if (draft.content.trim().length === 0) {
    return "settings.feedbackContentRequired";
  }
  if (Array.from(draft.content.trim()).length > FEEDBACK_CONTENT_MAX_LENGTH) {
    return "settings.feedbackContentTooLong";
  }

  return null;
}

function buildFeedbackRequest(draft: FeedbackDraft): FeedbackRequest {
  const client = {
    appVersion: APP_VERSION,
    platform: detectClientPlatform(),
    screen: FEEDBACK_SCREEN,
    sentAt: new Date().toISOString(),
  };

  if (draft.category === "bug") {
    const steps = draft.steps.trim();
    const supplement = draft.supplement.trim();
    return {
      category: "bug",
      title: draft.title.trim(),
      body: {
        summary: draft.summary.trim(),
        ...(steps.length > 0 ? { steps } : {}),
        ...(supplement.length > 0 ? { supplement } : {}),
      },
      client,
    };
  }

  if (draft.category === "feature") {
    return {
      category: "feature",
      title: draft.title.trim(),
      body: {
        problem: draft.problem.trim(),
        proposal: draft.proposal.trim(),
      },
      client,
    };
  }

  return {
    category: "other",
    title: draft.title.trim(),
    body: {
      content: draft.content.trim(),
    },
    client,
  };
}

function detectClientPlatform(): string {
  const userAgent = navigator.userAgent.toLowerCase();
  if (userAgent.includes("windows")) {
    return "windows";
  }
  if (userAgent.includes("mac")) {
    return "macos";
  }
  if (userAgent.includes("linux")) {
    return "linux";
  }

  return "unknown";
}

function FeedbackTextarea({
  label,
  value,
  maxLength,
  onChange,
}: {
  label: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <label className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-300">{label}</label>
      <textarea
        value={value}
        maxLength={maxLength}
        rows={4}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
        className="w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-4 text-sm text-white outline-hidden transition-all placeholder:text-gray-600 focus:border-cyan-500"
      />
    </div>
  );
}
