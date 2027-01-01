import { translate, useText } from "../i18n";
import {
  AUTO_REMATCH_RESULT_SECONDS,
  BPL4_ROUNDS,
  BPL_ROUNDS,
  JOIN_CODE_CHARSET,
  JOIN_CODE_LENGTH,
  LEVEL_FILTERS,
  MAX_PLAYERS_OPTIONS,
  MODES,
  PLAY_STYLES,
  ROOM_COMMENT_MAX_LENGTH,
  VISIBILITIES,
  WIN_METRICS,
  type LobbyRoomSummary,
  type RoomSettings,
} from "@infinitas/shared";
import { AlertCircle, ArrowRight, Eye, EyeOff, Key, Lock, MessageSquare, Package, Plus, RefreshCcw, Search, Trophy, Users, X, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isLocalSongUnlockUnset, summarizeSongPacks } from "../features/room/song-unlock-summary";
import { useSongPackCatalog } from "../services/song-pack-catalog";
import { createRoom } from "../services/worker-api-client";
import { lobbyRequestError, lobbyStore, useLobbyStore, type LobbyRequestError } from "../stores/lobby-store";
import { roomStore } from "../stores/room-store";
import { isRoomEntryReady, useSettingsStore } from "../stores/settings-store";


const defaultCreateDraft: RoomSettings = {
  visibility: "PUBLIC",
  join_code: null,
  auto_rematch: false,
  mode: "ARENA",
  win_metric: "SCORE",
  play_style: "SP",
  level_filter: "ANY",
  room_comment: "",
  max_players: 2,
};

const levelLabels: Record<RoomSettings["level_filter"], string> = {
  ANY: "",
  LV8_10: "Lv8～10",
  LV10: "Lv10",
  LV11: "Lv11",
  LV12: "Lv12",
};

const modeLabels: Record<RoomSettings["mode"], string> = {
  ARENA: "ARENA",
  BPL: `BPL (${BPL_ROUNDS} STAGE)`,
  BPL4: `BPL (${BPL4_ROUNDS} STAGE)`,
};

function isBplMode(mode: RoomSettings["mode"]): boolean {
  return mode === "BPL" || mode === "BPL4";
}

const winMetricLabels: Record<RoomSettings["win_metric"], string> = {
  SCORE: "EX SCORE",
  MISSCOUNT: "BP",
};

function normalizeJoinCodeInput(value: string): string {
  return value.toUpperCase().replace(/\s+/g, "");
}

function validateJoinCode(value: string): string | null {
  if (value.length === 0) {
    return null;
  }
  if (value.length !== JOIN_CODE_LENGTH) {
    return translate("lobby.codeLength", { length: JOIN_CODE_LENGTH });
  }
  for (const character of value) {
    if (!JOIN_CODE_CHARSET.includes(character)) {
      return translate("lobby.codeCharacters");
    }
  }
  return null;
}

type CreateRoomErrorField = "join_code";
type CreateRoomValidationError = {
  field: CreateRoomErrorField;
  message: string;
};

function scrollFieldIntoContainer(container: HTMLElement, target: HTMLElement): void {
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const topOffset = 16;
  const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - topOffset;
  container.scrollTo({
    top: Math.max(0, nextTop),
    behavior: "smooth",
  });
}

function roomTitle(room: LobbyRoomSummary): string {
  const name = room.roomName.trim();
  return name.length > 0 ? name : `${modeLabels[room.mode]} ${room.playStyle}`;
}

function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") {
    return null;
  }
  return createPortal(children, document.body);
}

function LobbyErrorNotice({ error }: { error: LobbyRequestError }) {
  const t = useText();
  return (
    <div className="min-w-0">
      <p role="alert">{error.message}</p>
      {error.detail ? (
        <details className="mt-1 text-xs font-medium">
          <summary className="cursor-pointer">{t("glossary.technicalDetails")}</summary>
          <p className="mt-1 wrap-break-word">{error.detail}</p>
        </details>
      ) : null}
    </div>
  );
}

interface LobbyPageProps {
  pendingJoinRoomId?: string | null;
  pendingRecoveryJoin?: { roomId: string; joinCode: string } | null;
  onConsumePendingJoinRoomId?: () => void;
  onConsumePendingRecoveryJoin?: () => void;
  onNavigateToAutoMatch?: () => void;
  onOpenSettings: () => void;
  onOpenSongUnlockSettings: () => void;
}

export function LobbyPage({
  pendingJoinRoomId = null,
  pendingRecoveryJoin = null,
  onConsumePendingJoinRoomId,
  onConsumePendingRecoveryJoin,
  onNavigateToAutoMatch,
  onOpenSettings,
  onOpenSongUnlockSettings,
}: LobbyPageProps) {
  const t = useText();
  const roomEntryRequiredMessage = t("lobby.setupNeeded");
  const savedSettings = useSettingsStore((state) => state.saved);
  const packCatalog = useSongPackCatalog(savedSettings.apiBaseUrl);
  const songUnlockUnset = isLocalSongUnlockUnset(savedSettings);
  const ownedPacks = summarizeSongPacks(savedSettings.ownedPackIds, packCatalog.status === "ready" ? packCatalog.packs : null);
  const rooms = useLobbyStore((state) => state.rooms);
  const loading = useLobbyStore((state) => state.loading);
  const lobbyError = useLobbyStore((state) => state.error);

  const [createDraft, setCreateDraft] = useState<RoomSettings>(defaultCreateDraft);
  const [manualRoomId, setManualRoomId] = useState("");
  const [manualJoinCode, setManualJoinCode] = useState("");
  const [busyAction, setBusyAction] = useState<"create" | "join" | null>(null);
  const [createError, setCreateError] = useState<LobbyRequestError | null>(null);
  const [showManualJoin, setShowManualJoin] = useState(false);
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [showManualJoinCode, setShowManualJoinCode] = useState(false);
  const [showCreateJoinCode, setShowCreateJoinCode] = useState(false);
  const [createValidationSummary, setCreateValidationSummary] = useState<string | null>(null);
  const [createValidationFocusField, setCreateValidationFocusField] = useState<CreateRoomErrorField | null>(null);
  const [selectedRoomForJoin, setSelectedRoomForJoin] = useState<LobbyRoomSummary | null>(null);
  const [showRoomJoinCode, setShowRoomJoinCode] = useState(false);
  const [joinModalCode, setJoinModalCode] = useState("");
  const [joinModalError, setJoinModalError] = useState<string | null>(null);
  const [modeFilter, setModeFilter] = useState<(typeof MODES)[number] | "">("");
  const [playStyleFilter, setPlayStyleFilter] = useState<(typeof PLAY_STYLES)[number] | "">("");
  const [levelFilter, setLevelFilter] = useState<(typeof LEVEL_FILTERS)[number] | "">("");
  const [searchDraft, setSearchDraft] = useState("");
  const createRoomInFlightRef = useRef(false);
  const createFormBodyRef = useRef<HTMLDivElement | null>(null);
  const createJoinCodeInputRef = useRef<HTMLInputElement | null>(null);
  const roomEntryReady = isRoomEntryReady(savedSettings);

  const manualJoinCodeError = validateJoinCode(manualJoinCode);
  const createJoinCodeError = validateJoinCode(createDraft.join_code ?? "");
  const createBusy = busyAction === "create";

  useEffect(() => {
    const trimmedRoomId = pendingJoinRoomId?.trim() ?? "";
    if (trimmedRoomId.length === 0) {
      return;
    }

    setShowManualJoinCode(false);
    setShowManualJoin(true);
    setManualRoomId(trimmedRoomId);
    setManualJoinCode("");
    setCreateError(null);
    onConsumePendingJoinRoomId?.();
  }, [onConsumePendingJoinRoomId, pendingJoinRoomId]);

  useEffect(() => {
    const roomId = pendingRecoveryJoin?.roomId.trim() ?? "";
    const joinCode = pendingRecoveryJoin?.joinCode.trim() ?? "";
    if (roomId.length === 0 || joinCode.length === 0) {
      return;
    }

    setShowManualJoinCode(false);
    setShowManualJoin(true);
    setManualRoomId(roomId);
    setManualJoinCode(normalizeJoinCodeInput(joinCode));
    setCreateError(null);
    onConsumePendingRecoveryJoin?.();
  }, [onConsumePendingRecoveryJoin, pendingRecoveryJoin]);

  function closeManualJoinModal(): void {
    setShowManualJoinCode(false);
    setShowManualJoin(false);
    setManualRoomId("");
    setManualJoinCode("");
  }

  function closeCreateRoomModal(): void {
    setShowCreateJoinCode(false);
    setShowCreateRoom(false);
    setCreateDraft({ ...defaultCreateDraft });
    setCreateValidationSummary(null);
    setCreateValidationFocusField(null);
    setCreateError(null);
  }

  async function enterRoom(roomId: string, joinCode?: string | null): Promise<void> {
    roomStore.connect(
      joinCode === undefined ? { roomId } : { roomId, joinCode },
      {
        apiBaseUrl: savedSettings.apiBaseUrl,
        playerId: savedSettings.playerId,
        displayName: savedSettings.displayName,
        source: savedSettings.source,
        bitUnlockEnabled: savedSettings.bitUnlockEnabled,
        djpUnlockEnabled: savedSettings.djpUnlockEnabled,
        allowLeggendaria: savedSettings.allowLeggendaria,
        ownedPackIds: savedSettings.ownedPackIds,
      },
    );
  }

  const visibleRooms = useMemo(() => {
    const keyword = searchDraft.trim().toLowerCase();
    return rooms.filter((room) => {
      if (modeFilter !== "" && room.mode !== modeFilter) {
        return false;
      }
      if (playStyleFilter !== "" && room.playStyle !== playStyleFilter) {
        return false;
      }
      if (levelFilter !== "" && room.levelFilter !== levelFilter) {
        return false;
      }
      if (keyword.length === 0) {
        return true;
      }

      const title = roomTitle(room).toLowerCase();
      const owner = room.ownerDisplayName.toLowerCase();
      const roomId = room.roomId.toLowerCase();
      return title.includes(keyword) || owner.includes(keyword) || roomId.includes(keyword);
    });
  }, [rooms, modeFilter, playStyleFilter, levelFilter, searchDraft]);

  async function joinRoomFromList(room: LobbyRoomSummary, joinCode?: string | null): Promise<void> {
    setBusyAction("join");
    try {
      await enterRoom(room.roomId, joinCode);
    } finally {
      setBusyAction(null);
    }
  }

  function updateSelectFilter(key: "mode" | "playStyle" | "levelFilter", value: string): void {
    switch (key) {
      case "mode":
        setModeFilter(value as (typeof MODES)[number] | "");
        break;
      case "playStyle":
        setPlayStyleFilter(value as (typeof PLAY_STYLES)[number] | "");
        break;
      case "levelFilter":
        setLevelFilter(value as (typeof LEVEL_FILTERS)[number] | "");
        break;
    }
  }

  function requestJoin(room: LobbyRoomSummary): void {
    if (!roomEntryReady) {
      return;
    }

    if (room.hasJoinCode) {
      setSelectedRoomForJoin(room);
      setJoinModalCode("");
      setJoinModalError(null);
      setShowRoomJoinCode(false);
      return;
    }

    void joinRoomFromList(room);
  }

  function collectCreateRoomValidationErrors(): CreateRoomValidationError[] {
    const errors: CreateRoomValidationError[] = [];
    if (createJoinCodeError !== null) {
      errors.push({
        field: "join_code",
        message: createJoinCodeError,
      });
    }
    return errors;
  }

  function focusFirstCreateRoomError(errors: CreateRoomValidationError[]): void {
    const firstError = errors[0];
    if (!firstError) {
      return;
    }

    setCreateValidationFocusField(firstError.field);
    if (firstError.field === "join_code" && createJoinCodeInputRef.current) {
      const targetInput = createJoinCodeInputRef.current;
      targetInput.focus({ preventScroll: true });
      if (createFormBodyRef.current) {
        scrollFieldIntoContainer(createFormBodyRef.current, targetInput);
      } else {
        targetInput.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }

  return (
    <section className="relative flex min-h-full flex-col text-white">
      <header className="mb-10 flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div>
          <h1 className="bg-linear-to-r/srgb from-white to-gray-400 bg-clip-text text-3xl font-bold tracking-tight text-transparent">
            {t("lobby.title")}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="font-medium text-gray-500">{t("lobby.roomsActive", { count: visibleRooms.length })}</p>
            <button
              type="button"
              onClick={onOpenSongUnlockSettings}
              title={t("lobby.openPacks")}
              className={`inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${songUnlockUnset
                ? "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                : "border-white/10 bg-[#252526] text-gray-300 hover:bg-white/10"}`}
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Package size={13} aria-hidden="true" />
                {t("lobby.songPacks")} {ownedPacks.count}{ownedPacks.total !== null ? ` / ${ownedPacks.total}` : ""}
              </span>
              {([
                ["BIT", savedSettings.bitUnlockEnabled],
                ["DJP", savedSettings.djpUnlockEnabled],
                ["LEGGENDARIA", savedSettings.allowLeggendaria],
              ] as const).map(([label, enabled]) => (
                <span
                  key={label}
                  className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] leading-none ${enabled
                    ? label === "LEGGENDARIA"
                      ? "border-purple-400/30 bg-purple-400/10 text-purple-200"
                      : "border-cyan-400/30 bg-cyan-400/10 text-cyan-200"
                    : "border-white/10 bg-black/25 text-gray-400"}`}
                >
                  {label} <span className="sr-only">{enabled ? "ON" : "OFF"}</span>
                </span>
              ))}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-4">
          <button
            type="button"
            className="px-6 py-2.5 bg-linear-to-r/srgb from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-black rounded-lg flex items-center gap-2 transition-all active:scale-95 border border-indigo-400/30 shadow-[0_0_20px_rgba(99,102,241,0.4)]"
            onClick={onNavigateToAutoMatch}
          >
            <Zap className="text-yellow-400" size={20} />
            <span>{t("lobby.autoMatch")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowManualJoinCode(false);
              setShowManualJoin(true);
            }}
            className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#2d2d30] px-5 py-2.5 text-sm font-bold transition-all hover:bg-[#353538] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Key size={18} className="text-gray-400" />  {t("lobby.enterId")}
          </button>
          <button
            type="button"
            disabled={!roomEntryReady}
            onClick={() => setShowCreateRoom(true)}
            className="flex items-center gap-2 rounded-lg bg-cyan-500 px-6 py-2.5 font-black text-black shadow-[0_0_20px_rgba(6,182,212,0.4)] transition-all hover:bg-cyan-400 active:scale-95 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400 disabled:shadow-none"
          >
            <Plus size={22} />  {t("lobby.createRoom")}
          </button>
        </div>
      </header>

      <section className="mb-8 flex flex-col gap-4 rounded-xl border border-white/5 bg-[#252526] p-4 shadow-2xl xl:flex-row xl:items-center xl:gap-6">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">{t("lobby.filters")}</span>
          <select
            value={modeFilter}
            className="lobby-native-select cursor-pointer rounded-md border border-white/10 bg-[#1e1e1e] px-3 py-1.5 text-xs font-bold text-white outline-hidden transition-colors focus:border-cyan-500/50"
            onChange={(event) => updateSelectFilter("mode", event.currentTarget.value)}
          >
            <option value="">{t("lobby.allModes")}</option>
            {MODES.map((mode) => (
              <option key={mode} value={mode}>
                {modeLabels[mode]}
              </option>
            ))}
          </select>
          <select
            value={playStyleFilter}
            className="lobby-native-select cursor-pointer rounded-md border border-white/10 bg-[#1e1e1e] px-3 py-1.5 text-xs font-bold text-white outline-hidden transition-colors focus:border-cyan-500/50"
            onChange={(event) => updateSelectFilter("playStyle", event.currentTarget.value)}
          >
            <option value="">{t("lobby.allStyles")}</option>
            {PLAY_STYLES.map((playStyle) => (
              <option key={playStyle} value={playStyle}>
                {playStyle}
              </option>
            ))}
          </select>
          <select
            value={levelFilter}
            className="lobby-native-select cursor-pointer rounded-md border border-white/10 bg-[#1e1e1e] px-3 py-1.5 text-xs font-bold text-white outline-hidden transition-colors focus:border-cyan-500/50"
            onChange={(event) => updateSelectFilter("levelFilter", event.currentTarget.value)}
          >
            <option value="">{t("lobby.allLevels")}</option>
            {LEVEL_FILTERS.map((levelFilter) => (
              <option key={levelFilter} value={levelFilter}>
                {levelFilter === "ANY" ? t("lobby.noLimit") : levelLabels[levelFilter]}
              </option>
            ))}
          </select>
        </div>
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
          <input
            type="text"
            value={searchDraft}
            placeholder={t("lobby.search")}
            className="w-full rounded-lg border border-white/10 bg-[#1e1e1e] py-2 pl-10 pr-4 text-sm outline-hidden transition-all placeholder:text-gray-700 focus:border-cyan-500/50"
            onChange={(event) => setSearchDraft(event.currentTarget.value)}
          />
        </div>
        <button
          type="button"
          disabled={loading}
          title={t("lobby.refresh")}
          onClick={() => {
            void lobbyStore.refresh(savedSettings.apiBaseUrl);
          }}
          className="group/refresh shrink-0 rounded-lg border border-white/10 bg-[#1e1e1e] px-4 py-2 text-[10px] font-black tracking-widest text-gray-400 transition-all hover:bg-[#2d2d30] hover:text-cyan-400 active:scale-95 disabled:opacity-50"
        >
          <span className="flex items-center gap-2">
            <RefreshCcw
              size={14}
              className={`text-cyan-500/50 transition-colors group-hover/refresh:text-cyan-400 ${loading ? "animate-spin text-cyan-400" : ""}`}
            />
            {t("lobby.reload")}
          </span>
        </button>
      </section>

      {!roomEntryReady ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-200">
          <div className="flex min-w-0 items-start gap-3">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p className="text-sm font-bold">{roomEntryRequiredMessage}</p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-black transition-colors hover:bg-amber-400"
          >
            {t("common.openBasicSettings")} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {songUnlockUnset ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 border-l-4 border-l-amber-500 bg-amber-500/10 px-4 py-3 text-amber-200">
          <div className="flex min-w-0 items-start gap-3">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold">{t("lobby.packsUnset")}</p>
              <p className="mt-1 text-xs leading-relaxed">{t("lobby.packsHint")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSongUnlockSettings}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-black transition-colors hover:bg-amber-400"
          >
            {t("common.openSettings")} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {lobbyError ? (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-300">
          <AlertCircle size={16} />
          <LobbyErrorNotice error={{ ...lobbyError, message: t("lobby.unavailable") }} />
        </div>
      ) : null}

      <div className="flex-1">
        <div className="mb-8 grid gap-4">
          {visibleRooms.length === 0 ? (
            <div className="rounded-xl border border-white/5 bg-[#2d2d30] p-8 text-center text-sm font-medium text-gray-500">
              {loading ? t("lobby.loading") : t("lobby.noRooms")}
            </div>
          ) : (
            visibleRooms.map((room) => (
              <div
                key={room.roomId}
                className="group relative flex items-center justify-between overflow-hidden rounded-xl border border-white/5 bg-[#2d2d30] p-5 transition-all hover:translate-x-1 hover:border-cyan-500/40 hover:bg-[#353538]"
              >
                <div className="absolute -bottom-4 right-24 select-none text-7xl font-black italic uppercase tracking-tighter text-white/[0.02]">
                  {modeLabels[room.mode]}
                </div>
                <div className="relative z-10 flex flex-col gap-2">
                  <div className="flex items-center gap-3">
                    <h3 className="text-lg font-bold transition-colors group-hover:text-cyan-400">{roomTitle(room)}</h3>
                    <span className="rounded-sm border border-cyan-500/20 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-black text-cyan-400">
                      {modeLabels[room.mode]}
                    </span>
                    {room.hasJoinCode ? <Lock size={14} className="text-amber-500/70" /> : null}
                  </div>
                  <div className="flex flex-wrap gap-5 font-mono text-xs text-gray-500">
                    <span className="flex items-center gap-1.5">
                      <span className="h-1 w-1 rounded-full bg-cyan-500" />
                      {room.playStyle}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-1 w-1 rounded-full bg-cyan-500" />
                      {room.levelFilter === "ANY" ? t("lobby.noLimit") : levelLabels[room.levelFilter]}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-1 w-1 rounded-full bg-cyan-500" />
                      {winMetricLabels[room.winMetric]}
                    </span>
                  </div>
                </div>
                <div className="relative z-10 flex items-center gap-6">
                  <div className="text-right">
                    <div className="text-2xl font-black italic tracking-tighter text-white">
                      {room.currentPlayers}{" "}
                      <span className="text-sm not-italic text-gray-500">/ {room.maxPlayers}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null || !roomEntryReady}
                      onClick={() => requestJoin(room)}
                      className="rounded-lg border border-white/10 bg-white/5 px-6 py-2.5 font-bold transition-all hover:border-cyan-400 hover:bg-cyan-500 hover:text-black disabled:cursor-not-allowed disabled:border-white/5 disabled:bg-transparent disabled:text-gray-600"
                    >
                      {t("common.join")}
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {showManualJoin ? (
        <ModalPortal>
          <div className="fixed inset-0 z-[1000]">
            <div className="absolute inset-0 bg-black/85 backdrop-blur-[2px]" />
            <div className="relative flex min-h-full items-center justify-center p-4">
              <div className="w-full max-w-[520px] overflow-hidden rounded-2xl border border-white/10 bg-[#252526] shadow-[0_20px_60px_rgba(0,0,0,0.6)]">
                <div className="flex items-center justify-between border-b border-white/5 bg-white/[0.02] px-8 py-6">
                  <h2 className="flex items-center gap-3 text-xl font-bold text-white">
                    <Key size={22} className="text-cyan-400" />
                    {t("lobby.enterRoomId")}
                  </h2>
                  <button
                    type="button"
                    onClick={closeManualJoinModal}
                    className="rounded-full p-1 text-gray-500 transition-all hover:bg-white/5 hover:text-white"
                  >
                    <X size={24} />
                  </button>
                </div>
                <div className="flex flex-col gap-8 bg-[#252526] p-10">
                  <div className="space-y-3">
                    <label htmlFor="manual-room-id" className="text-[10px] font-black tracking-[0.2em] text-gray-300">{t("match.roomId")}</label>
                    <input
                      id="manual-room-id"
                      type="text"
                      value={manualRoomId}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      className="w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-4 font-mono text-sm text-white outline-hidden transition-all placeholder:text-gray-600 focus:border-cyan-500"
                      onChange={(event) => {
                        setManualRoomId(event.currentTarget.value);
                      }}
                    />
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-end justify-between">
                      <label className="text-[10px] font-black tracking-[0.2em] text-gray-300">{t("lobby.passcode")}</label>
                      {manualJoinCodeError ? <span className="text-[10px] font-bold text-red-500">{manualJoinCodeError}</span> : null}
                    </div>
                    <div className="relative">
                      <input
                        type={showManualJoinCode ? "text" : "password"}
                        value={manualJoinCode}
                        maxLength={JOIN_CODE_LENGTH}
                        placeholder={t("lobby.codeExample")}
                        className={`w-full rounded-xl border bg-[#1e1e1e] p-4 pr-12 text-center font-mono text-lg tracking-[0.3em] uppercase text-white outline-hidden transition-all placeholder:text-gray-700 ${
                          manualJoinCodeError ? "border-red-500" : "border-white/10 focus:border-cyan-500"
                        }`}
                        onChange={(event) => {
                          setManualJoinCode(normalizeJoinCodeInput(event.currentTarget.value));
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowManualJoinCode((current) => !current)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 transition-colors hover:text-white"
                        aria-label={showManualJoinCode ? t("lobby.hidePasscode") : t("lobby.showPasscode")}
                      >
                        {showManualJoinCode ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={closeManualJoinModal}
                      className="flex-1 rounded-xl bg-white/5 py-4 font-bold text-white transition-all hover:bg-white/10"
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      disabled={!roomEntryReady || busyAction !== null || manualRoomId.trim().length === 0 || manualJoinCodeError !== null}
                      className={`flex-1 rounded-xl py-4 font-black transition-all shadow-[0_10px_20px_rgba(6,182,212,0.2)] ${
                        !roomEntryReady || busyAction !== null || manualRoomId.trim().length === 0 || manualJoinCodeError !== null
                          ? "cursor-not-allowed bg-gray-800 text-gray-600"
                          : "bg-cyan-500 text-white hover:bg-cyan-400"
                      }`}
                      onClick={() => {
                        setBusyAction("join");
                        void enterRoom(manualRoomId.trim(), manualJoinCode.trim() || null).finally(() => {
                          setBusyAction(null);
                        });
                      }}
                    >
                      {t("lobby.confirmJoin")}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      ) : null}

      {showCreateRoom ? (
        <ModalPortal>
          <div className="fixed inset-0 z-[1001]">
            <div className="absolute inset-0 bg-black/85 backdrop-blur-[2px]" />
            <div className="relative flex min-h-full items-center justify-center p-4">
              <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-[580px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#252526] shadow-[0_25px_70px_rgba(0,0,0,0.8)]">
            <div className="flex items-center justify-between border-b border-white/5 bg-cyan-500/5 px-8 py-6">
              <h2 className="flex items-center gap-3 text-xl font-bold text-cyan-400">
                <Plus size={24} />
                {t("lobby.newRoom")}
              </h2>
              <button
                type="button"
                onClick={closeCreateRoomModal}
                className="rounded-full p-1 text-gray-500 transition-all hover:bg-white/5 hover:text-white"
              >
                <X size={24} />
              </button>
            </div>
            <div ref={createFormBodyRef} className="custom-scrollbar flex-1 space-y-8 overflow-y-auto bg-[#252526] px-8 py-6">
              <section className="space-y-4">
                <h3 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-gray-500">
                  <Trophy size={14} />
                  {t("lobby.rules")}
                </h3>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="text-xs font-bold text-gray-400">{t("lobby.mode")}</label>
                    <select
                      value={createDraft.mode}
                      className="lobby-native-select mt-2 w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-3 text-sm text-white outline-hidden transition-all focus:border-cyan-500"
                      onChange={(event) => {
                        const nextMode = event.currentTarget.value as (typeof MODES)[number];
                        setCreateDraft((current) => ({
                          ...current,
                          mode: nextMode,
                          max_players: isBplMode(nextMode) ? 2 : current.max_players,
                        }));
                      }}
                    >
                      {MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {modeLabels[mode]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-gray-400">{t("lobby.winMetric")}</label>
                    <select
                      value={createDraft.win_metric}
                      className="lobby-native-select mt-2 w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-3 text-sm text-white outline-hidden transition-all focus:border-cyan-500"
                      onChange={(event) => {
                        const nextWinMetric = event.currentTarget.value as (typeof WIN_METRICS)[number];
                        setCreateDraft((current) => ({
                          ...current,
                          win_metric: nextWinMetric,
                        }));
                      }}
                    >
                      {WIN_METRICS.map((metric) => (
                        <option key={metric} value={metric}>
                          {winMetricLabels[metric]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-400">{t("lobby.playStyle")}</label>
                  <div className="mt-2 flex gap-2">
                    {PLAY_STYLES.map((playStyle) => (
                      <button
                        key={playStyle}
                        type="button"
                        onClick={() => {
                          setCreateDraft((current) => ({
                            ...current,
                            play_style: playStyle,
                          }));
                        }}
                        className={`flex-1 rounded-lg border py-2 text-xs font-bold transition-all ${
                          createDraft.play_style === playStyle
                            ? "border-cyan-500 bg-cyan-500/20 text-cyan-400"
                            : "border-white/5 bg-[#1e1e1e] text-gray-500 hover:border-white/20"
                        }`}
                      >
                        {playStyle}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-400">{t("lobby.levelGuide")}</label>
                  <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {LEVEL_FILTERS.map((levelFilter) => (
                      <button
                        key={levelFilter}
                        type="button"
                        onClick={() => {
                          setCreateDraft((current) => ({
                            ...current,
                            level_filter: levelFilter,
                          }));
                        }}
                        className={`rounded-lg border px-2 py-2 text-xs font-bold transition-all ${
                          createDraft.level_filter === levelFilter
                            ? "border-cyan-500 bg-cyan-500/20 text-cyan-400"
                            : "border-white/5 bg-[#1e1e1e] text-gray-500 hover:border-white/20"
                        }`}
                      >
                        {levelFilter === "ANY" ? t("lobby.noLimit") : levelLabels[levelFilter]}
                      </button>
                    ))}
                  </div>
                </div>
                {isBplMode(createDraft.mode) ? (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs font-bold text-gray-400">
                      <Users size={14} />
                      {t("lobby.maxPlayers")}
                    </label>
                    <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/10 px-4 py-3 text-xs font-bold text-cyan-400">
                      {t("lobby.bplTwoPlayers")}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs font-bold text-gray-400">
                      <Users size={14} />
                      {t("lobby.maxPlayers")}
                    </label>
                    <div className="flex gap-2">
                      {MAX_PLAYERS_OPTIONS.map((maxPlayers) => (
                        <button
                          key={maxPlayers}
                          type="button"
                          onClick={() => {
                            setCreateDraft((current) => ({
                              ...current,
                              max_players: maxPlayers,
                            }));
                          }}
                          className={`flex-1 rounded-lg border py-2 text-xs font-bold transition-all ${
                            createDraft.max_players === maxPlayers
                              ? "border-cyan-500 bg-cyan-500/20 text-cyan-400"
                              : "border-white/5 bg-[#1e1e1e] text-gray-500 hover:border-white/20"
                          }`}
                        >
                          {maxPlayers}P
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
              <section className="space-y-4">
                <h3 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-gray-500">
                  <Eye size={14} />
                  {t("lobby.visibility")}
                </h3>
                <div className="flex gap-1 rounded-xl bg-[#1e1e1e] p-1">
                  {VISIBILITIES.map((visibility) => (
                    <button
                      key={visibility}
                      type="button"
                      onClick={() => {
                        setCreateDraft((current) => ({
                          ...current,
                          visibility,
                          auto_rematch: visibility === "PRIVATE" ? current.auto_rematch === true : false,
                        }));
                      }}
                      className={`flex-1 rounded-lg py-2 text-[10px] font-black transition-all ${
                        createDraft.visibility === visibility
                          ? "border border-cyan-500/20 bg-[#2d2d30] text-cyan-400 shadow-lg"
                          : "text-gray-600 hover:text-gray-400"
                      }`}
                    >
                      {visibility}
                    </button>
                  ))}
                </div>
                {createDraft.visibility === "PRIVATE" ? (
                  <div className="space-y-2 rounded-xl border border-cyan-500/20 bg-cyan-500/10 p-3">
                    <label className="flex cursor-pointer items-center justify-between gap-3 text-xs font-bold text-cyan-100">
                      <span>{t("lobby.autoRematch")}</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={createDraft.auto_rematch === true}
                        onClick={() => {
                          setCreateDraft((current) => ({
                            ...current,
                            auto_rematch: current.auto_rematch !== true,
                          }));
                        }}
                        className={`rounded-lg border px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] transition-all ${
                          createDraft.auto_rematch === true
                            ? "border-cyan-400 bg-cyan-400/20 text-cyan-100"
                            : "border-white/10 bg-black/20 text-gray-400 hover:border-white/25"
                        }`}
                      >
                        {createDraft.auto_rematch === true ? "ON" : "OFF"}
                      </button>
                    </label>
                    <p className="text-[11px] font-medium text-cyan-200/80">
                      {t("lobby.rematchDelay", { seconds: AUTO_REMATCH_RESULT_SECONDS })}
                    </p>
                  </div>
                ) : null}
                <div>
                  <label htmlFor="create-room-join-code" className="text-xs font-bold text-gray-400">
                    {t("lobby.passcode")}
                  </label>
                  <div className="relative mt-2">
                    <input
                      id="create-room-join-code"
                      ref={createJoinCodeInputRef}
                      type={showCreateJoinCode ? "text" : "password"}
                      value={createDraft.join_code ?? ""}
                      maxLength={JOIN_CODE_LENGTH}
                      aria-invalid={createJoinCodeError !== null}
                      aria-describedby={createJoinCodeError ? "create-room-join-code-error" : undefined}
                      placeholder={createDraft.visibility === "PUBLIC" ? t("lobby.optionalPasscode") : t("lobby.generatePasscode")}
                      className={`w-full rounded-xl border bg-[#1e1e1e] p-3 pr-12 font-mono text-sm uppercase text-white outline-hidden transition-all placeholder:text-gray-700 ${
                        createJoinCodeError
                          ? createValidationFocusField === "join_code"
                            ? "border-red-500 ring-2 ring-red-500/50"
                            : "border-red-500"
                          : "border-white/10 focus:border-cyan-500"
                      }`}
                      onChange={(event) => {
                        const nextJoinCode = normalizeJoinCodeInput(event.currentTarget.value);
                        setCreateValidationSummary(null);
                        if (createValidationFocusField === "join_code") {
                          setCreateValidationFocusField(null);
                        }
                        setCreateDraft((current) => ({
                          ...current,
                          join_code: nextJoinCode.length > 0 ? nextJoinCode : null,
                        }));
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreateJoinCode((current) => !current)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 transition-colors hover:text-white"
                      aria-label={showCreateJoinCode ? t("lobby.hidePasscode") : t("lobby.showPasscode")}
                    >
                      {showCreateJoinCode ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {createJoinCodeError ? (
                    <p id="create-room-join-code-error" className="mt-2 text-[11px] font-bold text-red-400">
                      {createJoinCodeError}
                    </p>
                  ) : null}
                </div>
              </section>
              <section className="space-y-2">
                <label className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-gray-500">
                  <MessageSquare size={14} />
                  {t("lobby.roomComment")}
                </label>
                  <input
                    type="text"
                    maxLength={ROOM_COMMENT_MAX_LENGTH}
                    value={createDraft.room_comment}
                    placeholder={t("lobby.roomNameExample")}
                    className="w-full rounded-xl border border-white/10 bg-[#1e1e1e] p-3 text-sm text-white outline-hidden transition-all placeholder:text-gray-700 focus:border-cyan-500"
                    onChange={(event) => {
                      const nextRoomComment = event.currentTarget.value;
                      setCreateDraft((current) => ({
                      ...current,
                      room_comment: nextRoomComment,
                    }));
                  }}
                />
              </section>
            </div>
            <div className="shrink-0 border-t border-white/5 bg-[#252526] px-8 py-6">
              {createValidationSummary ? (
                <p className="mb-3 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm font-bold text-red-300" role="alert">
                  {createValidationSummary}
                </p>
              ) : null}
              {createError ? (
                <div className="text-sm font-medium text-red-400">
                  <LobbyErrorNotice error={createError} />
                </div>
              ) : null}
              <div className="mt-3 flex gap-4">
                <button
                  type="button"
                  onClick={closeCreateRoomModal}
                  className="flex-1 rounded-xl bg-white/5 py-4 font-bold text-white transition-all hover:bg-white/10"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  disabled={!roomEntryReady || busyAction !== null}
                  className={`flex-1 rounded-xl py-4 font-black transition-all shadow-[0_10px_30px_rgba(6,182,212,0.3)] ${
                    !roomEntryReady || busyAction !== null
                      ? "cursor-not-allowed bg-gray-800 text-gray-600"
                      : "bg-cyan-500 text-black hover:bg-cyan-400"
                  }`}
                  onClick={() => {
                    if (createRoomInFlightRef.current) {
                      return;
                    }
                    if (!roomEntryReady) {
                      setCreateError({ message: roomEntryRequiredMessage });
                      return;
                    }
                    const validationErrors = collectCreateRoomValidationErrors();
                    if (validationErrors.length > 0) {
                      const summaryPrefix = t("lobby.invalidFields");
                      const summaryWithCount =
                        validationErrors.length > 1 ? t("lobby.validationSummary", { summary: summaryPrefix, count: validationErrors.length }) : summaryPrefix;
                      setCreateValidationSummary(summaryWithCount);
                      setCreateError(null);
                      focusFirstCreateRoomError(validationErrors);
                      return;
                    }

                    createRoomInFlightRef.current = true;
                    setBusyAction("create");
                    setCreateValidationSummary(null);
                    setCreateValidationFocusField(null);
                    setCreateError(null);
                    void createRoom(savedSettings.apiBaseUrl, createDraft)
                      .then(async (response) => {
                        await enterRoom(
                          response.room_id,
                          response.settings.visibility === "PRIVATE" ? response.settings.join_code : null,
                        );
                      })
                      .catch((error) => {
                        setCreateError(lobbyRequestError(t("lobby.createFailed"), error));
                      })
                      .finally(() => {
                        createRoomInFlightRef.current = false;
                        setBusyAction(null);
                      });
                  }}
                >
                  <span className="flex items-center justify-center gap-2">
                    {createBusy ? (
                      <RefreshCcw size={16} className="animate-spin" />
                    ) : (
                      <Plus size={18} />
                    )}
                    {createBusy ? t("lobby.creating") : t("lobby.submitCreate")}
                  </span>
                </button>
              </div>
            </div>
          </div>
            </div>
          </div>
        </ModalPortal>
      ) : null}

      {selectedRoomForJoin ? (
        <ModalPortal>
          <div className="fixed inset-0 z-[2000]">
            <div className="absolute inset-0 bg-black/90 backdrop-blur-md" />
            <div className="relative flex min-h-full items-center justify-center p-4">
              <div className="w-full max-w-[440px] overflow-hidden rounded-3xl border border-white/10 bg-[#1a1a1c] shadow-[0_30px_90px_rgba(0,0,0,0.9)]">
            <div className="relative p-8 pb-4 text-center">
              <div className="absolute right-6 top-6">
                <button
                  type="button"
                  onClick={() => {
                    setShowRoomJoinCode(false);
                    setSelectedRoomForJoin(null);
                  }}
                  className="rounded-full p-2 text-gray-500 transition-all hover:bg-white/5 hover:text-white"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="mb-6 inline-flex rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 text-amber-500">
                <Lock size={32} strokeWidth={2.5} />
              </div>
              <h2 className="mb-2 text-2xl font-black tracking-tight text-white">{t("lobby.codeRequired")}</h2>
              <p className="px-8 text-sm text-gray-500">
                {t("lobby.passcodeForRoom", { room: roomTitle(selectedRoomForJoin) })}
              </p>
            </div>
            <div className="flex flex-col gap-8 p-8 pt-4">
              <div className="space-y-4">
                <div className="flex items-end justify-between px-1">
                  <label className="text-[10px] font-black tracking-[0.2em] text-gray-500">{t("lobby.enterPasscode")}</label>
                  {joinModalError ? <span className="text-[10px] font-bold text-red-500">{joinModalError}</span> : null}
                </div>
                <div className="group relative">
                  <input
                    type={showRoomJoinCode ? "text" : "password"}
                    value={joinModalCode}
                    maxLength={JOIN_CODE_LENGTH}
                    autoFocus
                    placeholder="••••••••"
                    className={`w-full rounded-2xl border-2 bg-white/[0.03] p-6 pr-14 text-center font-mono text-3xl tracking-[0.5em] text-white outline-hidden transition-all placeholder:text-white/5 ${
                      joinModalError ? "border-red-500/50" : "border-white/5 group-hover:border-white/10 focus:border-cyan-500/50"
                    }`}
                    onChange={(event) => {
                      const nextJoinCode = normalizeJoinCodeInput(event.currentTarget.value);
                      setJoinModalCode(nextJoinCode);
                      setJoinModalError(validateJoinCode(nextJoinCode));
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowRoomJoinCode((current) => !current)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-500 transition-colors hover:text-white"
                    aria-label={showRoomJoinCode ? t("lobby.hidePasscode") : t("lobby.showPasscode")}
                  >
                    {showRoomJoinCode ? <EyeOff size={20} /> : <Eye size={20} />}
                  </button>
                  <div
                    className={`absolute -bottom-1 left-1/2 h-1 w-[60%] -translate-x-1/2 rounded-full bg-cyan-500 shadow-[0_0_15px_rgba(6,182,212,0.8)] transition-all duration-500 ${
                      joinModalCode.length === JOIN_CODE_LENGTH && joinModalError === null ? "opacity-100" : "scale-x-0 opacity-0"
                    }`}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowRoomJoinCode(false);
                    setSelectedRoomForJoin(null);
                  }}
                  className="rounded-2xl bg-white/5 py-4 font-bold text-gray-400 transition-all hover:bg-white/10"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  disabled={
                    !roomEntryReady ||
                    busyAction !== null ||
                    joinModalError !== null ||
                    joinModalCode.length !== JOIN_CODE_LENGTH
                  }
                  onClick={() => {
                    if (!roomEntryReady) {
                      setJoinModalError(roomEntryRequiredMessage);
                      return;
                    }

                    const normalizedCode = normalizeJoinCodeInput(joinModalCode);
                    const validationError = validateJoinCode(normalizedCode);
                    setJoinModalCode(normalizedCode);
                    setJoinModalError(validationError);
                    if (validationError !== null) {
                      return;
                    }
                    void joinRoomFromList(selectedRoomForJoin, normalizedCode).then(() => {
                      setShowRoomJoinCode(false);
                      setSelectedRoomForJoin(null);
                    });
                  }}
                  className={`rounded-2xl py-4 font-black transition-all ${
                    !roomEntryReady ||
                    busyAction !== null ||
                    joinModalError !== null ||
                    joinModalCode.length !== JOIN_CODE_LENGTH
                      ? "cursor-not-allowed bg-gray-800 text-gray-600 opacity-50"
                      : "bg-cyan-500 text-black shadow-[0_10px_30px_rgba(6,182,212,0.3)] hover:bg-cyan-400"
                  }`}
                >
                  {t("lobby.submitJoin")}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center gap-2 border-t border-white/5 bg-white/[0.02] px-8 py-5 text-[10px] font-black uppercase tracking-widest text-gray-600">
              <Search size={12} />
              {t("lobby.checkPasscode")}
            </div>
          </div>
            </div>
          </div>
        </ModalPortal>
      ) : null}
    </section>
  );
}
