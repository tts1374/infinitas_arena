import type { ResultReadyPayload, RoomStateSnapshot } from "@infinitas/shared";
import { createExternalStore, useExternalStore } from "../stores/create-store";
import { roomStore } from "../stores/room-store";
import { readJsonResult, writeJson, type JsonStorageFailure } from "./local-storage";
import { isTauriRuntime, saveLocalResultJson } from "./tauri-bridge";

const ROOM_RESULT_ARCHIVE_STORAGE_KEY = "infinitas.client.room-results.v1";
const LOCAL_RESULT_ARCHIVE_SCHEMA_VERSION = 1;
const LOCAL_RESULT_ARCHIVE_SUPPORTED_SCHEMA_VERSIONS = [LOCAL_RESULT_ARCHIVE_SCHEMA_VERSION] as const;
type LocalResultArchiveSchemaVersion = (typeof LOCAL_RESULT_ARCHIVE_SUPPORTED_SCHEMA_VERSIONS)[number];

export type LocalResultArchiveStatus = "IDLE" | "SAVING" | "READY" | "ERROR";
export type LocalResultArchiveStorage = "NONE" | "TAURI_FILE" | "LOCAL_STORAGE";

export interface LocalResultArchiveEntry {
  saved_at: string;
  room_state_snapshot: RoomStateSnapshot;
  result_ready: ResultReadyPayload | null;
}

export interface LocalResultArchive {
  schema_version: LocalResultArchiveSchemaVersion;
  room_id: string;
  created_at: string | null;
  updated_at: string;
  latest_snapshot: RoomStateSnapshot;
  result_ready: ResultReadyPayload | null;
  entries: LocalResultArchiveEntry[];
}

export interface LocalResultArchiveState {
  status: LocalResultArchiveStatus;
  storage: LocalResultArchiveStorage;
  roomId: string | null;
  filePath: string | null;
  storageKey: string | null;
  lastSavedAt: string | null;
  saveCount: number;
  lastError: string | null;
  latestArchive: LocalResultArchive | null;
}

const internalStore = createExternalStore<LocalResultArchiveState>({
  status: "IDLE",
  storage: "NONE",
  roomId: null,
  filePath: null,
  storageKey: null,
  lastSavedAt: null,
  saveCount: 0,
  lastError: null,
  latestArchive: null,
});

interface RoomArchive {
  archive: LocalResultArchive;
  initialReadFailure: JsonStorageFailure | null;
}

const archivesByRoom = new Map<string, RoomArchive>();

let unsubscribeRoomStore: (() => void) | null = null;
let persistSequence: Promise<unknown> = Promise.resolve();
let lastRoomId: string | null = null;
let lastFingerprint: string | null = null;

function buildFallbackKey(roomId: string): string {
  return `${ROOM_RESULT_ARCHIVE_STORAGE_KEY}:${roomId}`;
}

function isCompatibleLocalResultArchive(value: unknown): value is LocalResultArchive {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const record = value as Record<string, unknown>;
  if (!LOCAL_RESULT_ARCHIVE_SUPPORTED_SCHEMA_VERSIONS.includes(record.schema_version as LocalResultArchiveSchemaVersion)) {
    return false;
  }

  return (
    typeof record.room_id === "string" &&
    Array.isArray(record.entries) &&
    typeof record.updated_at === "string"
  );
}

function buildArchive(
  snapshot: RoomStateSnapshot,
  resultReady: ResultReadyPayload | null,
): RoomArchive {
  const cached = archivesByRoom.get(snapshot.room_id);
  let existingArchive = cached?.archive;
  let initialReadFailure = cached?.initialReadFailure ?? null;
  if (cached === undefined) {
    const result = readJsonResult<unknown>(buildFallbackKey(snapshot.room_id));
    if (result.status === "value" && isCompatibleLocalResultArchive(result.value)) {
      existingArchive = result.value;
    } else if (result.status === "malformed" || result.status === "error") {
      initialReadFailure = result;
    }
  }
  const savedAt = new Date().toISOString();

  const nextArchive: LocalResultArchive = {
    schema_version: LOCAL_RESULT_ARCHIVE_SCHEMA_VERSION,
    room_id: snapshot.room_id,
    created_at: snapshot.created_at ?? existingArchive?.created_at ?? null,
    updated_at: savedAt,
    latest_snapshot: snapshot,
    result_ready: resultReady,
    entries: [
      ...(existingArchive?.entries ?? []),
      {
        saved_at: savedAt,
        room_state_snapshot: snapshot,
        result_ready: resultReady,
      },
    ],
  };

  const next = { archive: nextArchive, initialReadFailure };
  archivesByRoom.set(snapshot.room_id, next);
  return next;
}

function queuePersist(roomArchive: RoomArchive): void {
  persistSequence = persistSequence
    .catch(() => undefined)
    .then(async () => {
      await persistArchive(roomArchive);
    });
}

function reportSaveFailure(roomId: string, message: string): void {
  roomStore.noteLocalEvent(`Local result save failed: ${message}`);
  internalStore.setState((state) => ({ ...state, status: "ERROR", roomId, lastError: message }));
}

async function persistArchive({ archive, initialReadFailure }: RoomArchive): Promise<void> {
  internalStore.setState((state) => ({
    ...state,
    ...(state.roomId === archive.room_id ? {} : {
      storage: "NONE",
      filePath: null,
      storageKey: null,
      lastSavedAt: null,
      saveCount: 0,
    }),
    status: "SAVING",
    roomId: archive.room_id,
    lastError: null,
    latestArchive: archive,
  }));

  try {
    if (isTauriRuntime()) {
      const response = await saveLocalResultJson({
        roomId: archive.room_id,
        createdAt: archive.created_at,
        jsonText: JSON.stringify(archive, null, 2),
      });

      internalStore.setState((state) => ({
        ...state,
        status: "READY",
        storage: "TAURI_FILE",
        roomId: archive.room_id,
        filePath: response.filePath,
        storageKey: null,
        lastSavedAt: archive.updated_at,
        saveCount: archive.entries.length,
        lastError: null,
        latestArchive: archive,
      }));
      return;
    }

    const storageKey = buildFallbackKey(archive.room_id);
    const result = writeJson(storageKey, archive, initialReadFailure);
    if (result.status !== "saved") {
      reportSaveFailure(archive.room_id, result.status === "malformed"
        ? "ローカルリザルトを読み込めないため、元のデータを保持しました。"
        : "ローカルリザルトを保存できませんでした。");
      return;
    }

    internalStore.setState((state) => ({
      ...state,
      status: "READY",
      storage: "LOCAL_STORAGE",
      roomId: archive.room_id,
      filePath: null,
      storageKey,
      lastSavedAt: archive.updated_at,
      saveCount: archive.entries.length,
      lastError: null,
      latestArchive: archive,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save local result archive.";
    reportSaveFailure(archive.room_id, message);
  }
}

function syncFromRoomStore(): void {
  const { snapshot, resultReady } = roomStore.getState();

  if (snapshot === null) {
    lastRoomId = null;
    lastFingerprint = null;
    return;
  }

  if (snapshot.room_id !== lastRoomId) {
    lastRoomId = snapshot.room_id;
    lastFingerprint = null;
  }

  const fingerprint = JSON.stringify({
    snapshot,
    resultReady,
  });
  if (fingerprint === lastFingerprint) {
    return;
  }

  lastFingerprint = fingerprint;
  queuePersist(buildArchive(snapshot, resultReady));
}

export const localResultArchiveService = {
  ...internalStore,
  start(): void {
    if (unsubscribeRoomStore !== null) {
      return;
    }

    unsubscribeRoomStore = roomStore.subscribe(syncFromRoomStore);
    syncFromRoomStore();
  },
  stop(): void {
    unsubscribeRoomStore?.();
    unsubscribeRoomStore = null;
  },
};

export function useLocalResultArchiveStore<TSelected>(
  selector: (state: LocalResultArchiveState) => TSelected,
): TSelected {
  return useExternalStore(internalStore, selector);
}
