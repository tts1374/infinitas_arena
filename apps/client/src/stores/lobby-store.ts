import type { LobbyRoomSummary } from "@infinitas/shared";
import { listLobby, WorkerApiError } from "../services/worker-api-client";
import { createExternalStore, useExternalStore } from "./create-store";

export interface LobbyRequestError {
  message: string;
  detail?: string;
}

export function lobbyRequestError(message: string, error: unknown): LobbyRequestError {
  if (error instanceof WorkerApiError && error.status > 0) {
    return { message, detail: error.code ? `HTTP ${error.status} / ${error.code}` : `HTTP ${error.status}` };
  }
  return { message };
}

export interface LobbyStoreState {
  rooms: LobbyRoomSummary[];
  loading: boolean;
  error: LobbyRequestError | null;
  lastLoadedAt: string | null;
  serverTime: number | null;
}

const internalStore = createExternalStore<LobbyStoreState>({
  rooms: [],
  loading: false,
  error: null,
  lastLoadedAt: null,
  serverTime: null,
});

export const lobbyStore = {
  ...internalStore,
  upsertOptimistic(room: LobbyRoomSummary): void {
    internalStore.setState((state) => {
      const nextRooms = [...state.rooms];
      const existingIndex = nextRooms.findIndex((entry) => entry.roomId === room.roomId);
      if (existingIndex >= 0) {
        nextRooms[existingIndex] = room;
      } else {
        nextRooms.unshift(room);
      }

      return {
        ...state,
        rooms: nextRooms,
      };
    });
  },
  async refresh(baseUrl: string): Promise<void> {
    internalStore.setState((state) => ({
      ...state,
      loading: true,
      error: null,
    }));

    try {
      const response = await listLobby(baseUrl);
      internalStore.setState((state) => ({
        ...state,
        rooms: response.rooms,
        loading: false,
        error: null,
        serverTime: response.serverTime,
        lastLoadedAt: new Date().toISOString(),
      }));
    } catch (error) {
      internalStore.setState((state) => ({
        ...state,
        loading: false,
        error: lobbyRequestError("ロビー一覧を取得できませんでした。時間をおいて再読み込みしてください。", error),
      }));
    }
  },
};

export function useLobbyStore<TSelected>(selector: (state: LobbyStoreState) => TSelected): TSelected {
  return useExternalStore(internalStore, selector);
}
