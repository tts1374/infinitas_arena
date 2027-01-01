import { useText, type MessageKey } from "../i18n";
import { LOBBY_POLL_INTERVAL_MS, PING_INTERVAL_SECONDS, type EventRoomSettings } from "@infinitas/shared";
import { startTransition, useEffect, useRef, useState } from "react";
import { startOverlayPublisher } from "../features/overlay/overlay-publisher";
import { AppSidebar, type AppView } from "../components/AppSidebar";
import { captureElementAsPng } from "../dev/visual-capture";
import { getVisualScenario } from "../dev/visual-scenarios";
import { getEventVisualScenario } from "../dev/event-visual-scenarios";
import { ErrorDialog } from "../components/ErrorDialog";
import { SourceUnresolvedDialog } from "../components/SourceUnresolvedDialog";
import type { EventFormError } from "../features/event/EventForm";
import { isLocalSongUnlockUnset } from "../features/room/song-unlock-summary";
import { LobbyPage } from "../pages/LobbyPage";
import { RoomPage } from "../pages/RoomPage";
import { SettingsPage } from "../pages/SettingsPage";
import { useGamepadConfiguration } from "../features/gamepad/gamepad-bridge";
import { StatsPage } from "../pages/StatsPage";
import { EventHistoryPage } from "../pages/EventHistoryPage";
import { EventRoomPage } from "../pages/EventRoomPage";
import { EventEntryPage } from "../pages/EventEntryPage";
import { EventCreatePage, INITIAL_EVENT_DRAFT } from "../pages/EventCreatePage";
import { EventJoinPage, type EventJoinDraft } from "../pages/EventJoinPage";
import { AutoMatchPage } from "../pages/AutoMatchPage";
import { localResultArchiveService } from "../services/result-archive";
import { matchHistoryOverlayService } from "../services/match-history-overlay";
import { initializeE2EObservability } from "../services/e2e-observability";
import { startE2EScenarioRunner } from "../services/e2e-scenario-runner";
import { runtimeConfig } from "../runtime/runtime-config";
import { statsArchiveService } from "../services/stats-archive";
import { logClientShareAnalytics } from "../services/share-analytics";
import { getCurrentDeepLinkUrls, listenToDeepLinkUrls, showMatchHistoryWindow } from "../services/tauri-bridge";
import { voiceAnnouncerService } from "../services/voice-announcer";
import { lobbyStore } from "../stores/lobby-store";
import { roomStore, useRoomStore } from "../stores/room-store";
import { sourceStore, useSourceStore } from "../stores/source-store";
import { isRoomEntryReady, settingsStore, useSettingsStore } from "../stores/settings-store";
import { eventRoomStore, useEventRoomStore } from "../stores/event-room-store";
import { resolveEventJoinParticipantEquipment } from "../services/event-join-policy";
import { getActiveParticipationMode, resolveParticipationView } from "../services/participation-mode";
import { createEventRoom, getCapabilities, HostEventCapabilitiesTracker } from "../services/worker-api-client";

function parseJoinRoomRefFromDeepLink(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "infinitas-arena:") {
      return null;
    }
    if (parsed.hostname !== "join" && parsed.pathname !== "/join") {
      return null;
    }

    const roomRef = parsed.searchParams.get("r")?.trim();
    return roomRef && roomRef.length > 0 ? roomRef : null;
  } catch {
    return null;
  }
}

function pickRoomRefFromDeepLinkUrls(urls: string[]): string | null {
  for (const url of urls) {
    const roomRef = parseJoinRoomRefFromDeepLink(url);
    if (roomRef !== null) {
      return roomRef;
    }
  }

  return null;
}

export function App() {
  const t = useText();
  const savedSettings = useSettingsStore((state) => state.saved);
  const { apiBaseUrl, dakenCounterV3Port } = savedSettings;
  const roomSnapshot = useRoomStore((state) => state.snapshot);
  const roomConnectionStatus = useRoomStore((state) => state.connectionStatus);
  const connectionPlayerId = useRoomStore((state) => state.connectionPlayerId);
  const roomJoinCode = useRoomStore((state) => state.joinCode);
  const dialog = useRoomStore((state) => state.errorDialog);
  const sourceUnresolvedDialog = useSourceStore((state) => state.activeUnresolvedDialog);
  const eventSnapshot = useEventRoomStore((state) => state.snapshot);
  const eventConnectionStatus = useEventRoomStore((state) => state.connectionStatus);
  const eventRoomId = useEventRoomStore((state) => state.roomId);
  const eventRoomError = useEventRoomStore((state) => state.errorMessage);
  const [eventCreateDraft, setEventCreateDraft] = useState<EventRoomSettings>(INITIAL_EVENT_DRAFT);
  const [eventJoinDraft, setEventJoinDraft] = useState<EventJoinDraft>({ roomId: "", joinCode: "" });
  const [eventCreateError, setEventCreateError] = useState<EventFormError | null>(null);
  const [eventJoinError, setEventJoinError] = useState<EventFormError | null>(null);
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [joiningEvent, setJoiningEvent] = useState(false);
  const creatingEventRef = useRef(false);
  const e2eEventViewOpenedRef = useRef(false);
  const [activeView, setActiveView] = useState<AppView>("lobby");
  useGamepadConfiguration(activeView === "settings");
  const [focusSongUnlocks, setFocusSongUnlocks] = useState(false);
  const [focusObsOverlay, setFocusObsOverlay] = useState(false);
  const activeViewRef = useRef<AppView>(activeView);
  const roomSnapshotRef = useRef(roomSnapshot);
  const roomConnectionStatusRef = useRef(roomConnectionStatus);
  const pendingDeepLinkRoomIdRef = useRef<string | null>(null);
  const [pendingDeepLinkRoomId, setPendingDeepLinkRoomId] = useState<string | null>(null);
  const [pendingRecoveryJoin, setPendingRecoveryJoin] = useState<{ roomId: string; joinCode: string } | null>(null);
  const [toastMessage, setToastMessage] = useState<MessageKey | null>(null);
  const [isOpeningMatchHistory, setIsOpeningMatchHistory] = useState(false);
  const [hostEventsAvailable, setHostEventsAvailable] = useState(false);
  const [hostEventCreationAvailable, setHostEventCreationAvailable] = useState(false);
  const hostEventCapabilitiesTrackerRef = useRef(new HostEventCapabilitiesTracker());
  const [mockScenario] = useState(() =>
    runtimeConfig.mockScenarioId ? getVisualScenario(runtimeConfig.mockScenarioId) : null,
  );
  const [eventMockScenario] = useState(() =>
    runtimeConfig.mockScenarioId ? getEventVisualScenario(runtimeConfig.mockScenarioId) : null,
  );
  const handledAutoMatchCloseRef = useRef<string | null>(null);
  const shouldSendHostHeartbeat =
    roomConnectionStatus === "CONNECTED" &&
    roomSnapshot !== null &&
    connectionPlayerId !== null &&
    roomSnapshot.host_player_id === connectionPlayerId &&
    (roomSnapshot.room_state === "PICKING" || roomSnapshot.room_state === "PLAYING");
  const canRecreateFromDialog =
    dialog?.code === "ROOM_EXPIRED" &&
    roomSnapshot !== null &&
    roomSnapshot.room_state === "CLOSED" &&
    roomSnapshot.settings.auto_match !== true &&
    connectionPlayerId !== null &&
    roomSnapshot.host_player_id === connectionPlayerId;

  const mockScenarioRequested = runtimeConfig.mockScenarioId !== null;

  useEffect(startOverlayPublisher, []);

  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);

  useEffect(() => {
    roomSnapshotRef.current = roomSnapshot;
    roomConnectionStatusRef.current = roomConnectionStatus;
  }, [roomConnectionStatus, roomSnapshot]);

  useEffect(() => {
    const preparingObs = activeView === "settings" && focusObsOverlay && roomSnapshot?.room_state === "LOBBY";
    if (roomSnapshot !== null && activeView !== "room" && !preparingObs) {
      startTransition(() => {
        setActiveView("room");
      });
    }
  }, [activeView, focusObsOverlay, roomSnapshot]);

  useEffect(() => {
    if (eventRoomId !== null) {
      const view = resolveParticipationView(activeView, "HOST_EVENT");
      if (view !== activeView) startTransition(() => setActiveView(view));
    }
  }, [activeView, eventRoomId]);

  useEffect(() => {
    if (runtimeConfig.e2e.enabled && runtimeConfig.e2e.roomKind === "HOST_EVENT" && eventSnapshot !== null && !e2eEventViewOpenedRef.current) {
      e2eEventViewOpenedRef.current = true;
      setActiveView("event-room");
    }
  }, [eventSnapshot]);

  useEffect(() => {
    if (!runtimeConfig.e2e.enabled || runtimeConfig.e2e.roomKind !== "HOST_EVENT") return;
    const navigate = (event: Event) => {
      const view = (event as CustomEvent<unknown>).detail;
      if (view === "lobby" || view === "event-room") setActiveView(view);
    };
    window.addEventListener("inf-arena-e2e-event-view", navigate);
    return () => window.removeEventListener("inf-arena-e2e-event-view", navigate);
  }, []);

  useEffect(() => {
    if (!joiningEvent) return;
    if (eventSnapshot !== null) {
      setJoiningEvent(false);
      if (activeView === "event-join") setActiveView("event-room");
    } else if (eventRoomError !== null) {
      setJoiningEvent(false);
      setEventJoinError({
        message: eventConnectionStatus === "ERROR" || eventConnectionStatus === "DISCONNECTED"
          ? t("app.eventConnectFailed")
          : t("app.eventJoinFailed"),
        detail: eventRoomError,
      });
      eventRoomStore.disconnect();
      if (activeView === "event-room") setActiveView("event-join");
    }
  }, [activeView, eventConnectionStatus, eventRoomError, eventSnapshot, joiningEvent]);

  useEffect(() => {
    if (
      eventSnapshot === null &&
      !joiningEvent &&
      activeView === "event-room" &&
      (eventConnectionStatus === "DISCONNECTED" || eventConnectionStatus === "IDLE")
    ) {
      startTransition(() => setActiveView("event-entry"));
    }
  }, [activeView, eventConnectionStatus, eventSnapshot, joiningEvent]);

  useEffect(() => {
    const request = hostEventCapabilitiesTrackerRef.current.start();
    const controller = new AbortController();
    setHostEventsAvailable(request.availability.hostEventsAvailable);
    setHostEventCreationAvailable(request.availability.hostEventCreationAvailable);
    void getCapabilities(savedSettings.apiBaseUrl, controller.signal)
      .then((capabilities) => {
        const availability = hostEventCapabilitiesTrackerRef.current.resolve(request.generation, capabilities);
        if (!availability) return;
        setHostEventsAvailable(availability.hostEventsAvailable);
        setHostEventCreationAvailable(availability.hostEventCreationAvailable);
      })
      .catch(() => {
        const availability = hostEventCapabilitiesTrackerRef.current.resolve(request.generation, {});
        if (!availability) return;
        setHostEventsAvailable(availability.hostEventsAvailable);
        setHostEventCreationAvailable(availability.hostEventCreationAvailable);
      });
    return () => {
      controller.abort();
      hostEventCapabilitiesTrackerRef.current.cancel(request.generation);
    };
  }, [savedSettings.apiBaseUrl]);

  useEffect(() => {
    if (roomSnapshot === null && activeView === "room" && roomConnectionStatus === "DISCONNECTED") {
      startTransition(() => {
        setActiveView("lobby");
      });
    }
  }, [activeView, roomConnectionStatus, roomSnapshot]);

  useEffect(() => {
    if (
      roomSnapshot === null ||
      roomSnapshot.room_state !== "CLOSED" ||
      roomSnapshot.settings.auto_match !== true ||
      roomSnapshot.close_reason !== "ALL_ROUNDS_COMPLETED"
    ) {
      return;
    }

    const closeKey = `${roomSnapshot.room_id}:${roomSnapshot.closed_at ?? ""}:${roomSnapshot.close_reason}`;
    if (handledAutoMatchCloseRef.current === closeKey) {
      return;
    }
    handledAutoMatchCloseRef.current = closeKey;

    setToastMessage("app.roomDisbanded");
    roomStore.leaveRoom();
    startTransition(() => {
      setActiveView("lobby");
    });
  }, [roomSnapshot]);

  useEffect(() => {
    if (toastMessage === null) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setToastMessage(null);
    }, 2400);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [toastMessage]);

  useEffect(() => {
    if (activeView !== "lobby") {
      return;
    }

    void lobbyStore.refresh(savedSettings.apiBaseUrl);
    const intervalId = window.setInterval(() => {
      void lobbyStore.refresh(savedSettings.apiBaseUrl);
    }, LOBBY_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [activeView, savedSettings.apiBaseUrl]);

  useEffect(() => {
    if (!shouldSendHostHeartbeat || mockScenarioRequested) {
      return;
    }

    roomStore.sendHeartbeatPing();
    const intervalId = window.setInterval(() => {
      roomStore.sendHeartbeatPing();
    }, PING_INTERVAL_SECONDS * 1_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [mockScenarioRequested, shouldSendHostHeartbeat]);

  useEffect(() => {
    if (mockScenarioRequested) {
      if (eventMockScenario !== null) {
        eventRoomStore.hydrateVisualState(eventMockScenario.state);
        document.body.dataset.visualScenario = eventMockScenario.id;
        document.body.dataset.visualRole = eventMockScenario.state.sessionRole ?? "NONE";
        document.body.dataset.visualPhase = eventMockScenario.state.snapshot?.phase ?? "NONE";
        document.body.dataset.visualParticipantCount = String(eventMockScenario.state.snapshot?.participants.length ?? 0);
        document.body.dataset.visualReady = "true";
        startTransition(() => {
          setActiveView("event-room");
        });
      } else if (mockScenario !== null) {
        settingsStore.replaceAll({ ...mockScenario.settings, locale: settingsStore.getState().saved.locale ?? "auto" }, {
          persist: false,
          statusMessage: `Loaded visual scenario: ${mockScenario.label}.`,
        });
        roomStore.hydrateMockScenario({
          scenarioId: mockScenario.id,
          ...mockScenario.room,
        });
        document.body.dataset.visualScenario = mockScenario.id;
        document.body.dataset.visualReady = "true";
        startTransition(() => {
          setActiveView("room");
        });
      } else {
        document.body.dataset.visualReady = "error";
      }

      return () => {
        delete document.body.dataset.visualScenario;
        delete document.body.dataset.visualRole;
        delete document.body.dataset.visualPhase;
        delete document.body.dataset.visualParticipantCount;
        delete document.body.dataset.visualReady;
      };
    }

    localResultArchiveService.start();
    matchHistoryOverlayService.start();
    statsArchiveService.start();
    voiceAnnouncerService.start();

    return () => {
      voiceAnnouncerService.stop();
      statsArchiveService.stop();
      matchHistoryOverlayService.stop();
      localResultArchiveService.stop();
      sourceStore.detach();
    };
  }, [eventMockScenario, mockScenario, mockScenarioRequested]);

  useEffect(() => {
    if (eventMockScenario === null) return;
    let frameId = 0;
    const recordVisualLayout = () => {
      frameId = window.requestAnimationFrame(() => {
        const root = document.getElementById("visual-capture-root");
        if (root === null) return;
        document.body.dataset.visualClientWidth = String(root.clientWidth);
        document.body.dataset.visualScrollWidth = String(root.scrollWidth);
        document.body.dataset.visualOverflow = String(root.scrollWidth > root.clientWidth);
      });
    };
    recordVisualLayout();
    window.addEventListener("resize", recordVisualLayout);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", recordVisualLayout);
      delete document.body.dataset.visualClientWidth;
      delete document.body.dataset.visualScrollWidth;
      delete document.body.dataset.visualOverflow;
    };
  }, [activeView, eventMockScenario]);

  useEffect(() => {
    if (!mockScenarioRequested) sourceStore.setSettingsVisible(activeView === "settings");
  }, [activeView, mockScenarioRequested]);

  useEffect(() => {
    if (mockScenarioRequested) {
      return;
    }

    void sourceStore.start({ apiBaseUrl, dakenCounterV3Port });
  }, [mockScenarioRequested, apiBaseUrl, dakenCounterV3Port]);

  useEffect(() => {
    if (mockScenarioRequested) {
      return;
    }

    sourceStore.syncRoomSnapshot(roomSnapshot);
  }, [
    mockScenarioRequested,
    roomSnapshot,
    savedSettings.dakenCounterV3Port,
  ]);

  useEffect(() => {
    if (!mockScenarioRequested) sourceStore.syncEventRoomSnapshot(eventSnapshot);
  }, [eventSnapshot, mockScenarioRequested]);

  useEffect(() => {
    if (mockScenarioRequested) {
      return;
    }

    let disposed = false;
    let stopListening: (() => void) | null = null;

    const handleDeepLinkUrls = (urls: string[], trigger: "startup" | "runtime"): void => {
      const roomRef = pickRoomRefFromDeepLinkUrls(urls);
      if (roomRef === null) {
        return;
      }

      const hasActiveRoom =
        getActiveParticipationMode() === "HOST_EVENT" ||
        roomSnapshotRef.current !== null ||
        roomConnectionStatusRef.current === "CONNECTING" ||
        roomConnectionStatusRef.current === "JOINING" ||
        roomConnectionStatusRef.current === "CONNECTED";
      if (hasActiveRoom) {
        logClientShareAnalytics("join_page_deep_link_ignored", {
          trigger,
          roomId: roomRef,
          reason: "active_room",
          roomState: roomSnapshotRef.current?.room_state ?? null,
          connectionStatus: roomConnectionStatusRef.current,
        });
        return;
      }

      pendingDeepLinkRoomIdRef.current = roomRef;
      setPendingDeepLinkRoomId(roomRef);
      logClientShareAnalytics("join_page_deep_link_received", {
        trigger,
        roomId: roomRef,
      });
      startTransition(() => {
        setActiveView("lobby");
      });
    };

    void (async () => {
      try {
        const startUrls = await getCurrentDeepLinkUrls();
        handleDeepLinkUrls(startUrls, "startup");
        stopListening = await listenToDeepLinkUrls((urls) => {
          handleDeepLinkUrls(urls, "runtime");
        });
        if (disposed && stopListening !== null) {
          stopListening();
          stopListening = null;
        }
      } catch {
        // no-op: deep-link plugin may be unavailable in non-desktop contexts.
      }
    })();

    return () => {
      disposed = true;
      if (stopListening !== null) {
        stopListening();
        stopListening = null;
      }
    };
  }, [mockScenarioRequested]);

  useEffect(() => {
    if (roomSnapshot === null || roomConnectionStatus !== "CONNECTED") {
      return;
    }

    if (pendingDeepLinkRoomIdRef.current !== roomSnapshot.room_id) {
      return;
    }

    logClientShareAnalytics("join_page_join_succeeded", {
      roomId: roomSnapshot.room_id,
      roomState: roomSnapshot.room_state,
    });
    pendingDeepLinkRoomIdRef.current = null;
    setPendingDeepLinkRoomId(null);
  }, [roomConnectionStatus, roomSnapshot]);

  useEffect(() => {
    void initializeE2EObservability();
    const stopRunner = startE2EScenarioRunner(() => activeViewRef.current);
    return () => {
      stopRunner();
    };
  }, []);

  useEffect(() => {
    if (import.meta.env?.MODE !== "dev-control") return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void import("../dev-control/adapter").then(async ({ startDevControlAdapter }) => {
      const cleanup = await startDevControlAdapter();
      if (disposed) cleanup(); else stop = cleanup;
    }).catch((error: unknown) => { roomStore.noteLocalEvent(error instanceof Error ? error.message : "Development adapter unavailable."); });
    return () => { disposed = true; stop?.(); };
  }, []);

  function navigate(view: AppView, focusUnlocks = false, focusOverlay = false): void {
    startTransition(() => {
      setFocusSongUnlocks(focusUnlocks);
      setFocusObsOverlay(focusOverlay);
      setActiveView(resolveParticipationView(view, getActiveParticipationMode()));
    });
  }

  function openObsSettings(): void {
    navigate("settings", false, true);
  }

  function connectToHostEvent({ roomId, joinCode }: EventJoinDraft): boolean {
    if (eventRoomStore.getState().roomId !== null) return false;
    const equipment = resolveEventJoinParticipantEquipment(savedSettings, isRoomEntryReady(savedSettings));
    return eventRoomStore.connect({ apiBaseUrl: savedSettings.apiBaseUrl, roomId: roomId.trim(), joinCode, playerId: savedSettings.playerId, displayName: savedSettings.displayName, ...(equipment ?? {}) });
  }

  function joinHostEvent(): void {
    if (joiningEvent) return;
    if (creatingEventRef.current) {
      setEventJoinError({ message: t("app.eventBeingCreated") });
      return;
    }
    setEventJoinError(null);
    if (connectToHostEvent(eventJoinDraft)) setJoiningEvent(true);
    else setEventJoinError({ message: t("app.alreadyInRoom") });
  }

  function returnFromEventJoin(): void {
    if (joiningEvent && eventRoomStore.getState().snapshot === null) {
      setJoiningEvent(false);
      eventRoomStore.disconnect();
    }
    navigate("event-entry");
  }

  async function createHostEvent(): Promise<void> {
    if (creatingEventRef.current || !hostEventCreationAvailable || roomConnectionStatus !== "DISCONNECTED" || eventRoomId !== null) return;
    creatingEventRef.current = true;
    setCreatingEvent(true);
    setEventCreateError(null);
    try {
      const response = await createEventRoom(savedSettings.apiBaseUrl, { host_player_id: savedSettings.playerId, host_display_name: savedSettings.displayName, settings: eventCreateDraft });
      if (connectToHostEvent({ roomId: response.room_id, joinCode: response.join_code })) navigate("event-room");
      else setEventCreateError({ message: t("app.createdButNotJoined") });
    } catch (error) {
      setEventCreateError({
        message: t("app.eventCreateFailed"),
        ...(error instanceof Error && error.message ? { detail: error.message } : {}),
      });
    } finally {
      creatingEventRef.current = false;
      setCreatingEvent(false);
    }
  }

  function rememberPrivateRecoveryJoinHint(): void {
    if (roomSnapshot === null || roomSnapshot.settings.visibility !== "PRIVATE") {
      return;
    }
    if (roomJoinCode === null || roomJoinCode.trim().length === 0) {
      return;
    }
    if (dialog?.code !== "ROOM_EXPIRED" && dialog?.code !== "ROOM_STATE_CHANGED") {
      return;
    }

    setPendingRecoveryJoin({
      roomId: roomSnapshot.room_id,
      joinCode: roomJoinCode.trim(),
    });
  }

  function dismissDialog(): void {
    if (dialog?.code === "ROOM_STATE_CHANGED") {
      rememberPrivateRecoveryJoinHint();
      roomStore.leaveRoom();
      navigate("lobby");
      return;
    }

    if (dialog?.blocking && roomSnapshot?.room_state === "CLOSED") {
      rememberPrivateRecoveryJoinHint();
      roomStore.leaveRoom();
      navigate("lobby");
      return;
    }

    roomStore.clearError();
  }

  function retryReconnectFromDialog(): void {
    const started = roomStore.retryReconnect();
    if (!started) {
      roomStore.clearError();
    }
  }

  function backToLobbyFromDialog(): void {
    rememberPrivateRecoveryJoinHint();
    roomStore.leaveRoom();
    navigate("lobby");
  }

  async function recreateRoomFromDialog(): Promise<void> {
    const recreated = await roomStore.recreateClosedRoom({
      apiBaseUrl: savedSettings.apiBaseUrl,
      playerId: savedSettings.playerId,
      displayName: savedSettings.displayName,
      source: savedSettings.source,
      bitUnlockEnabled: savedSettings.bitUnlockEnabled,
      djpUnlockEnabled: savedSettings.djpUnlockEnabled,
      allowLeggendaria: savedSettings.allowLeggendaria,
      ownedPackIds: savedSettings.ownedPackIds,
    });
    if (recreated) {
      roomStore.clearError();
      navigate("room");
    }
  }


  async function handleOpenMatchHistory(): Promise<void> {
    setIsOpeningMatchHistory(true);
    try {
      await showMatchHistoryWindow();
    } catch {
      setToastMessage("app.historyOpenFailed");
    } finally {
      setIsOpeningMatchHistory(false);
    }
  }

  async function handleCapture(): Promise<void> {
    const captureRoot = document.getElementById("visual-capture-root");
    if (!(captureRoot instanceof HTMLElement)) {
      return;
    }

    const fileName = `${eventMockScenario?.id ?? mockScenario?.id ?? runtimeConfig.mockScenarioId ?? "visual-scenario"}.png`;
    await captureElementAsPng(captureRoot, fileName);
  }

  useEffect(() => {
    const activeMockScenario = eventMockScenario ?? mockScenario;
    const expectedView = eventMockScenario === null ? "room" : "event-room";
    if (!runtimeConfig.autoCapture || activeMockScenario === null || activeView !== expectedView) {
      return;
    }

    let cancelled = false;
    const captureDelayMs = "captureDelayMs" in activeMockScenario
      ? (activeMockScenario.captureDelayMs ?? runtimeConfig.captureDelayMs)
      : runtimeConfig.captureDelayMs;

    void (async () => {
      if ("fonts" in document) {
        await document.fonts.ready;
      }
      await new Promise((resolve) => window.setTimeout(resolve, captureDelayMs));
      if (cancelled) {
        return;
      }
      await handleCapture();
    })();

    return () => {
      cancelled = true;
    };
  }, [activeView, eventMockScenario, mockScenario]);

  const showingEventJoin = activeView === "event-join" || (activeView === "event-room" && joiningEvent);

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-[#1e1e1e]">
      {activeView !== "room" && activeView !== "automatch" ? (
        <AppSidebar
          activeView={activeView}
          hasRoom={roomSnapshot !== null || roomConnectionStatus !== "DISCONNECTED"}
          hasEventRoom={eventRoomId !== null || eventSnapshot !== null}
          isOpeningMatchHistory={isOpeningMatchHistory}
          songUnlockUnset={isLocalSongUnlockUnset(savedSettings)}
          onNavigate={navigate}
          onOpenMatchHistory={() => {
            void handleOpenMatchHistory();
          }}
        />
      ) : null}

      <section className={activeView === "room" || (activeView === "event-room" && !showingEventJoin) || activeView === "automatch" || activeView === "settings" ? "relative min-w-0 flex-1 overflow-hidden" : "custom-scrollbar relative min-w-0 flex-1 overflow-y-auto p-3 sm:p-8"}>
        {activeView === "lobby" ? (
          <LobbyPage
            onOpenSettings={() => navigate("settings")}
            onOpenSongUnlockSettings={() => navigate("settings", true)}
            pendingJoinRoomId={pendingDeepLinkRoomId}
            pendingRecoveryJoin={pendingRecoveryJoin}
            onConsumePendingJoinRoomId={() => {
              setPendingDeepLinkRoomId(null);
            }}
            onConsumePendingRecoveryJoin={() => {
              setPendingRecoveryJoin(null);
            }}
            onNavigateToAutoMatch={() => {
              navigate("automatch");
            }}
          />
        ) : null}
        {activeView === "settings" ? (
          <SettingsPage
            focusSongUnlocks={focusSongUnlocks}
            focusObsOverlay={focusObsOverlay}
            roomJoined={roomSnapshot !== null || eventSnapshot !== null}
            onNavigateToLobby={() => {
              navigate("lobby");
            }}
          />
        ) : null}
        {activeView === "room" ? <RoomPage onOpenObsSettings={openObsSettings} /> : null}
        {activeView === "event-entry" ? <EventEntryPage available={hostEventsAvailable} creationAvailable={hostEventCreationAvailable} hasEvent={eventSnapshot !== null || eventConnectionStatus === "CONNECTING" || eventConnectionStatus === "JOINING"} normalActive={roomConnectionStatus !== "DISCONNECTED"} onJoin={() => navigate("event-join")} onCreate={() => navigate("event-create")} onReturn={() => navigate("event-room")} onHistory={() => navigate("event-history")} /> : null}
        {activeView === "event-create" ? <EventCreatePage draft={eventCreateDraft} onChange={setEventCreateDraft} busy={creatingEvent} error={eventCreateError} identityReady={savedSettings.playerId.length > 0 && savedSettings.displayName.length > 0} sourceReady={isRoomEntryReady(savedSettings)} onBack={() => navigate("event-entry")} onSubmit={() => { void createHostEvent(); }} /> : null}
        {showingEventJoin ? <EventJoinPage draft={eventJoinDraft} onChange={setEventJoinDraft} available={hostEventsAvailable} identityReady={savedSettings.playerId.length > 0 && savedSettings.displayName.length > 0} busy={joiningEvent} error={eventJoinError} onBack={returnFromEventJoin} onJoin={joinHostEvent} /> : null}
        {activeView === "event-room" && !joiningEvent ? <EventRoomPage onReturnToEntry={() => navigate("event-entry")} onOpenObsSettings={openObsSettings} /> : null}
        {activeView === "event-history" ? <EventHistoryPage onNavigateToEntry={() => navigate("event-entry")} /> : null}
        {activeView === "automatch" ? (
          <AutoMatchPage
            onNavigate={(view) => {
              navigate(view);
            }}
          />
        ) : null}
        {activeView === "stats" ? (
          <StatsPage
            onNavigateToLobby={() => {
              navigate("lobby");
            }}
          />
        ) : null}
      </section>

      {sourceUnresolvedDialog ? (
        <SourceUnresolvedDialog
          dialog={sourceUnresolvedDialog}
          eventRoom={eventSnapshot !== null}
          onClose={sourceStore.closeUnresolvedDialog}
        />
      ) : null}
      {dialog ? (
        <ErrorDialog
          dialog={dialog}
          onClose={dismissDialog}
          onRetryReconnect={retryReconnectFromDialog}
          onReturnToLobby={backToLobbyFromDialog}
          {...(canRecreateFromDialog ? { onRecreateRoom: recreateRoomFromDialog } : {})}
        />
      ) : null}
      {toastMessage ? (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-[2900] w-full max-w-[min(560px,calc(100%-2rem))] -translate-x-1/2 px-4">
          <div className="rounded-2xl border border-cyan-500/30 bg-[#0f1820]/95 px-5 py-3 text-sm font-bold text-cyan-100 shadow-[0_18px_44px_rgba(0,0,0,0.45)] backdrop-blur-sm">
            {t(toastMessage)}
          </div>
        </div>
      ) : null}

      {mockScenarioRequested && !eventMockScenario ? (
        <div className="fixed bottom-2 right-2 z-[400] flex items-center gap-3 rounded-2xl border border-white/10 bg-black/80 px-4 py-3 shadow-2xl backdrop-blur-xl">
          <div className="flex flex-col">
            <span className="text-[9px] font-black uppercase tracking-[0.3em] text-gray-500">Visual Scenario</span>
            <span className="text-sm font-black italic tracking-tight text-white">
              {mockScenario?.label ?? `Unknown: ${runtimeConfig.mockScenarioId}`}
            </span>
          </div>
          {eventMockScenario || mockScenario ? (
            <button
              type="button"
              onClick={() => {
                void handleCapture();
              }}
              className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-black transition-all hover:bg-cyan-400"
            >
              Capture PNG
            </button>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
