import {
  isServerMessageType,
  type ResultReadyPayload,
  type ResultReadyPlayer,
  type RoomStateSnapshot,
  type ServerMessage,
  type ServerMessagePayloadMap,
} from "@infinitas/shared";
import { Eye, Loader2, LogOut, Radio, RefreshCcw, ShieldAlert, Trophy } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applySpectatorSnapshotTransition,
  applySpectatorRoundConfirmation,
  buildSpectatorJoinMessage,
  buildSpectatorStateGetMessage,
  buildSpectatorWebSocketUrl,
  type FinalResultHistoryItem,
  getSpectatorConfirmationLabel,
  getSpectatorRoundDisplay,
  rankCurrentPlayers,
  rankFinalPlayers,
  resetSpectatorSnapshotState,
  type SpectatorConnectionState,
  upsertFinalResultHistory,
} from "../services/spectator-client";
import { useSettingsStore } from "../stores/settings-store";

const MAX_RESULT_HISTORY = 20;

interface SpectatorPageProps {
  roomId: string;
  initialJoinCode: string | null;
  onReturnToLobby: () => void;
}

export interface SpectatorConnectionNotice {
  state: SpectatorConnectionState;
  message: string;
  detail?: string;
}

function formatDateTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) {
    return iso;
  }

  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(parsed));
}

function stateLabel(state: RoomStateSnapshot["room_state"] | null): string {
  switch (state) {
    case "LOBBY":
      return "待機中";
    case "PICKING":
      return "選曲中";
    case "PLAYING":
      return "対戦中";
    case "RESULT":
      return "結果表示";
    case "CLOSED":
      return "終了";
    default:
      return "状態未取得";
  }
}

function stateBadgeClass(state: RoomStateSnapshot["room_state"] | null): string {
  switch (state) {
    case "PLAYING":
      return "border-emerald-400/30 bg-emerald-500/15 text-emerald-200";
    case "PICKING":
      return "border-cyan-400/30 bg-cyan-500/15 text-cyan-200";
    case "RESULT":
      return "border-amber-400/30 bg-amber-500/15 text-amber-200";
    case "CLOSED":
      return "border-red-400/30 bg-red-500/15 text-red-200";
    case "LOBBY":
      return "border-white/15 bg-white/10 text-gray-200";
    default:
      return "border-white/10 bg-white/5 text-gray-400";
  }
}

function connectionLabel(state: SpectatorConnectionState): string {
  switch (state) {
    case "connecting":
      return "接続中";
    case "joined":
      return "接続済み";
    case "error":
      return "接続エラー";
    case "closed":
      return "切断済み";
    default:
      return "未接続";
  }
}

function joinRejectionMessage(reason: string): string {
  if (reason === "CLIENT_VERSION_UNSUPPORTED" || reason.startsWith("CLIENT_VERSION_UNSUPPORTED:")) {
    return "このアプリのバージョンでは接続できません。最新版へ更新してください。";
  }

  switch (reason) {
    case "JOIN_CODE_INVALID":
      return "合言葉が一致しません。入力し直して再接続してください。";
    case "ROOM_CLOSED":
      return "ルームはすでに終了しています。ロビー一覧に戻って選び直してください。";
    case "ROOM_NOT_FOUND":
      return "ルームが見つかりません。ロビー一覧に戻って選び直してください。";
    case "ROOM_STATE_LOST":
      return "ルームの状態を復元できませんでした。ロビー一覧に戻って選び直してください。";
    default:
      return "観戦できませんでした。再接続するか、ロビー一覧で別のルームを選んでください。";
  }
}

export const spectatorConnectionNotices = {
  joinRejected({ reason }: ServerMessagePayloadMap["ROOM_JOIN_REJECTED"]): SpectatorConnectionNotice {
    return {
      state: "error",
      message: joinRejectionMessage(reason),
      detail: `拒否理由: ${reason}`,
    };
  },
  serverError({ code, message }: ServerMessagePayloadMap["ERROR"]): SpectatorConnectionNotice {
    return {
      state: "error",
      message: "ルーム状態を取得できませんでした。再接続してください。",
      detail: `エラーコード: ${code}\n${message}`,
    };
  },
  invalidUrl(error: unknown): SpectatorConnectionNotice {
    return {
      state: "error",
      message: "観戦の接続先を設定できませんでした。ロビー一覧へ戻ってください。",
      ...(error instanceof Error ? { detail: error.message } : {}),
    };
  },
  roomClosed(): SpectatorConnectionNotice {
    return {
      state: "closed",
      message: "ルームが終了しました。ロビー一覧に戻って別のルームを選んでください。",
    };
  },
  socketError(current: SpectatorConnectionNotice): SpectatorConnectionNotice {
    if (current.state === "error" || current.state === "closed") {
      return current;
    }
    return {
      state: "error",
      message: "ルームへ接続できませんでした。通信環境を確認して再接続してください。",
    };
  },
  socketClosed(current: SpectatorConnectionNotice, event: Pick<CloseEvent, "code" | "reason">): SpectatorConnectionNotice {
    if (current.state === "closed" || (current.state === "error" && current.detail !== undefined)) {
      return current;
    }
    const detail = [`切断コード: ${event.code}`, event.reason].filter(Boolean).join("\n");
    if (current.state === "error") {
      return { ...current, detail };
    }
    return {
      state: "closed",
      message: "観戦接続が切断されました。再接続してください。",
      detail,
    };
  },
};

export function SpectatorConnectionBanner({ connection }: { connection: SpectatorConnectionNotice }) {
  return (
    <div className={`mb-6 rounded-xl border px-4 py-3 text-sm font-bold ${
      connection.state === "error" ? "border-red-500/25 bg-red-500/10 text-red-200" : "border-white/5 bg-white/[0.03] text-gray-300"
    }`}>
      <p role={connection.state === "error" ? "alert" : "status"}>{connection.message}</p>
      {connection.detail ? (
        <details className="mt-2 text-xs font-medium">
          <summary className="cursor-pointer">トラブルの詳細</summary>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{connection.detail}</p>
        </details>
      ) : null}
    </div>
  );
}

export function SpectatorRoundHeading({ isShowingPreviousRoundResult }: { isShowingPreviousRoundResult: boolean }) {
  return (
    <p className="mb-2 text-[10px] font-black tracking-[0.25em] text-cyan-300">
      {isShowingPreviousRoundResult ? "直前ラウンドの結果を表示中" : "現在のラウンド"}
    </p>
  );
}

function latestResultTitle(result: ResultReadyPayload | null): string {
  if (result === null) {
    return "まだ最終結果を受信していません";
  }
  if (result.summary.is_draw) {
    return "引き分け";
  }
  return result.summary.winner_player_ids.length > 0 ? "勝敗確定" : "結果確定";
}

function finalPlayerSummary(player: ResultReadyPlayer): string {
  if ("total_points" in player) {
    return `合計 ${player.total_points} pt / EX SCORE ${player.total_ex_score ?? "-"}`;
  }
  return `ラウンド勝利 ${player.round_wins}`;
}

export function SpectatorPage({ roomId, initialJoinCode, onReturnToLobby }: SpectatorPageProps) {
  const apiBaseUrl = useSettingsStore((state) => state.saved.apiBaseUrl);
  const [joinCodeInput, setJoinCodeInput] = useState(initialJoinCode ?? "");
  const [connection, setConnection] = useState<SpectatorConnectionNotice>({
    state: "idle",
    message: "観戦接続を準備しています。",
  });
  const [snapshot, setSnapshot] = useState<RoomStateSnapshot | null>(null);
  const [retainedSnapshot, setRetainedSnapshot] = useState<RoomStateSnapshot | null>(null);
  const [finalResults, setFinalResults] = useState<FinalResultHistoryItem[]>([]);
  const socketRef = useRef<WebSocket | null>(null);
  const snapshotRef = useRef<RoomStateSnapshot | null>(null);
  const retainedSnapshotRef = useRef<RoomStateSnapshot | null>(null);
  const joinCodeRef = useRef(initialJoinCode ?? "");
  const spectatorId = useMemo(() => `spectator-${crypto.randomUUID()}`, []);
  const isConnecting = connection.state === "connecting";
  const isJoined = connection.state === "joined";
  const displaySnapshot = retainedSnapshot ?? snapshot;
  const currentRound = displaySnapshot?.current_round ?? null;
  const currentRoundDisplay = useMemo(
    () => (displaySnapshot === null ? null : getSpectatorRoundDisplay(displaySnapshot)),
    [displaySnapshot],
  );
  const rankedPlayers = useMemo(
    () => (displaySnapshot === null || snapshot === null ? [] : rankCurrentPlayers(displaySnapshot, snapshot)),
    [displaySnapshot, snapshot],
  );
  const isShowingPreviousRoundResult =
    retainedSnapshot !== null &&
    snapshot !== null &&
    retainedSnapshot.current_round?.round_index !== snapshot.current_round?.round_index;
  const latestResult = finalResults[0]?.payload ?? null;

  const closeSocket = useCallback((code: number, reason: string): void => {
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket !== null && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) {
      socket.close(code, reason);
    }
  }, []);

  const applySnapshot = useCallback((nextSnapshot: RoomStateSnapshot): void => {
    const nextState = applySpectatorSnapshotTransition(
      {
        snapshot: snapshotRef.current,
        retainedSnapshot: retainedSnapshotRef.current,
      },
      nextSnapshot,
    );
    retainedSnapshotRef.current = nextState.retainedSnapshot;
    setRetainedSnapshot(nextState.retainedSnapshot);
    snapshotRef.current = nextState.snapshot;
    setSnapshot(nextState.snapshot);
  }, []);

  const connect = useCallback((): void => {
    closeSocket(1000, "Reconnect requested.");
    const resetState = resetSpectatorSnapshotState();
    snapshotRef.current = resetState.snapshot;
    retainedSnapshotRef.current = resetState.retainedSnapshot;
    setSnapshot(resetState.snapshot);
    setRetainedSnapshot(resetState.retainedSnapshot);
    setConnection({ state: "connecting", message: "観戦接続中…" });

    let wsUrl: string;
    try {
      wsUrl = buildSpectatorWebSocketUrl(apiBaseUrl, roomId);
    } catch (error) {
      setConnection(spectatorConnectionNotices.invalidUrl(error));
      return;
    }

    const socket = new WebSocket(wsUrl);
    socketRef.current = socket;
    const isStaleSocketEvent = (): boolean => socketRef.current !== socket;

    socket.addEventListener("open", () => {
      if (isStaleSocketEvent()) {
        return;
      }
      setConnection({ state: "connecting", message: "観戦できるか確認中…" });
      socket.send(JSON.stringify(buildSpectatorJoinMessage({
        roomId,
        spectatorId,
        joinCode: joinCodeRef.current,
      })));
    });

    socket.addEventListener("message", (messageEvent) => {
      if (isStaleSocketEvent() || typeof messageEvent.data !== "string") {
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(messageEvent.data);
      } catch {
        setConnection({ state: "error", message: "受信データを読み取れませんでした。再接続してください。" });
        return;
      }

      if (
        typeof parsed !== "object" ||
        parsed === null ||
        typeof (parsed as { type?: unknown }).type !== "string" ||
        !isServerMessageType((parsed as { type: string }).type)
      ) {
        return;
      }

      const message = parsed as ServerMessage;
      switch (message.type) {
        case "ROOM_JOIN_ACCEPTED": {
          const payload = message.payload as ServerMessagePayloadMap["ROOM_JOIN_ACCEPTED"];
          applySnapshot(payload.room_state_snapshot);
          setConnection({ state: "joined", message: "観戦を開始しました。" });
          return;
        }
        case "ROOM_UPDATED":
        case "STATE_SNAPSHOT": {
          const payload = message.payload as ServerMessagePayloadMap["ROOM_UPDATED"] | ServerMessagePayloadMap["STATE_SNAPSHOT"];
          applySnapshot(payload.room_state_snapshot);
          setConnection((current) => {
            if (current.state === "error" || current.state === "closed") {
              return current;
            }
            return { ...current, message: "ルーム状態を更新しました。" };
          });
          return;
        }
        case "PLAYER_ROUND_CONFIRMED": {
          const current = snapshotRef.current;
          if (current !== null) {
            applySnapshot(applySpectatorRoundConfirmation(current, message.payload as ServerMessagePayloadMap["PLAYER_ROUND_CONFIRMED"]));
          }
          return;
        }
        case "RESULT_READY":
          setFinalResults((previous) =>
            upsertFinalResultHistory(previous, message.payload as ServerMessagePayloadMap["RESULT_READY"], new Date().toISOString(), MAX_RESULT_HISTORY),
          );
          return;
        case "ROOM_JOIN_REJECTED": {
          const payload = message.payload as ServerMessagePayloadMap["ROOM_JOIN_REJECTED"];
          setConnection(spectatorConnectionNotices.joinRejected(payload));
          return;
        }
        case "ERROR": {
          const payload = message.payload as ServerMessagePayloadMap["ERROR"];
          setConnection(spectatorConnectionNotices.serverError(payload));
          return;
        }
        case "ROOM_CLOSED":
          setConnection(spectatorConnectionNotices.roomClosed());
          return;
        default:
          return;
      }
    });

    socket.addEventListener("error", () => {
      if (!isStaleSocketEvent()) {
        setConnection(spectatorConnectionNotices.socketError);
      }
    });

    socket.addEventListener("close", (closeEvent) => {
      if (isStaleSocketEvent()) {
        return;
      }
      socketRef.current = null;
      setConnection((current) => spectatorConnectionNotices.socketClosed(current, closeEvent));
    });
  }, [apiBaseUrl, applySnapshot, closeSocket, roomId, spectatorId]);

  const refreshState = useCallback((): void => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN || !isJoined) {
      return;
    }
    socket.send(JSON.stringify(buildSpectatorStateGetMessage({ roomId, spectatorId })));
    setConnection((current) => ({ ...current, message: "最新状態を取得中…" }));
  }, [isJoined, roomId, spectatorId]);

  useEffect(() => {
    connect();
    return () => {
      closeSocket(1000, "Spectator page unmounted.");
    };
  }, [closeSocket, connect]);

  return (
    <section className="relative flex min-h-full flex-col text-white">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-white/5 pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-black ${
            isJoined ? "border-red-400/30 bg-red-500/15 text-red-200" : "border-white/10 bg-white/5 text-gray-400"
          }`}>
            <Radio size={13} className={isJoined ? "animate-pulse" : ""} />
            LIVE
          </span>
          <span className="text-sm font-bold text-gray-300">{connectionLabel(connection.state)}</span>
          <span className="font-mono text-xs text-gray-500">Room ID: {roomId}</span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!isJoined}
            onClick={refreshState}
            className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/25 bg-cyan-500/10 px-4 py-2 text-sm font-bold text-cyan-100 transition-all hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCcw size={16} />
            状態を更新
          </button>
          {isJoined || isConnecting ? (
            <button
              type="button"
              onClick={onReturnToLobby}
              className="inline-flex items-center gap-2 rounded-lg border border-red-400/25 bg-red-500/10 px-4 py-2 text-sm font-bold text-red-100 transition-all hover:bg-red-500/20"
            >
              <LogOut size={16} />
              切断
            </button>
          ) : null}
        </div>
      </header>

      <SpectatorConnectionBanner connection={connection} />

      {!isJoined ? (
        <div className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-white/5 bg-[#252526] p-5">
          <label className="min-w-[220px] flex-1 space-y-2">
            <span className="text-xs font-bold text-gray-400">合言葉</span>
            <input
              type="password"
              value={joinCodeInput}
              onChange={(event) => {
                const nextJoinCode = event.currentTarget.value.toUpperCase();
                joinCodeRef.current = nextJoinCode;
                setJoinCodeInput(nextJoinCode);
              }}
              className="w-full rounded-lg border border-white/10 bg-[#1e1e1e] px-3 py-2.5 font-mono text-sm uppercase tracking-[0.25em] text-white outline-hidden transition-all focus:border-cyan-500/50"
              placeholder="必要な場合のみ入力"
              disabled={isConnecting}
            />
          </label>
          <button
            type="button"
            disabled={isConnecting}
            onClick={connect}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-500 px-6 py-3 font-black text-black transition-all hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-cyan-800/60 disabled:text-gray-300"
          >
            {isConnecting ? <Loader2 size={18} className="animate-spin" /> : <Eye size={18} />}
            {isConnecting ? "接続中…" : "再接続"}
          </button>
          <button
            type="button"
            onClick={onReturnToLobby}
            className="rounded-lg border border-white/10 bg-white/5 px-5 py-3 font-bold text-gray-300 transition-all hover:bg-white/10"
          >
            ロビー一覧へ戻る
          </button>
        </div>
      ) : null}

      {snapshot === null ? (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#252526]/60 p-10 text-center">
          <div>
            <ShieldAlert className="mx-auto mb-4 text-gray-600" size={36} />
            <p className="text-sm font-bold text-gray-500">
              {isConnecting ? "ルーム状態を待っています。" : "ルーム状態は未取得です。"}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-5 xl:grid-cols-[minmax(0,1fr)_390px]">
          <section className="min-w-0 rounded-xl border border-white/5 bg-[#252526] p-5 shadow-2xl">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-black tracking-[0.25em] text-gray-500">閲覧専用</p>
                <h1 className="mt-1 text-2xl font-black text-white">観戦モード</h1>
              </div>
              <span className={`rounded-full border px-3 py-1 text-xs font-black ${stateBadgeClass(snapshot.room_state)}`}>
                {stateLabel(snapshot.room_state)}
              </span>
            </div>

            <div className="mb-6 grid gap-3 sm:grid-cols-4">
              <InfoTile label="対戦形式" value={snapshot.settings.mode} />
              <InfoTile label="勝敗基準" value={snapshot.settings.win_metric === "MISSCOUNT" ? "BP" : "EX SCORE"} />
              <InfoTile label="プレイスタイル" value={snapshot.settings.play_style} />
              <InfoTile label="参加人数" value={`${snapshot.players.length}/${snapshot.settings.max_players}`} />
            </div>

            <div className="mb-6 border-l-4 border-cyan-400 bg-black/20 p-5">
              <SpectatorRoundHeading isShowingPreviousRoundResult={isShowingPreviousRoundResult} />
              {currentRound === null ? (
                <p className="text-sm font-bold text-gray-400">現在進行中のラウンドはありません。</p>
              ) : (
                <div>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="rounded-sm bg-cyan-500 px-2 py-0.5 text-[10px] font-black text-black">{currentRound.expected_key.play_style}</span>
                    <span className="rounded-sm border border-red-400/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-black text-red-300">
                      {currentRound.expected_key.difficulty}
                    </span>
                    <span className="text-[10px] font-bold text-gray-400">
                      {currentRoundDisplay?.level === null || currentRoundDisplay === null ? "-" : `☆${currentRoundDisplay.level}`}
                    </span>
                    <span className="font-mono text-xs text-gray-500">第 {currentRound.round_index + 1} ラウンド</span>
                  </div>
                  <p className="text-2xl font-black tracking-tight">{currentRoundDisplay?.title ?? currentRound.expected_key.title_search_key}</p>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <p className="text-[10px] font-black tracking-[0.25em] text-gray-500">順位と進行状況</p>
              {rankedPlayers.map(({ player, confirmed, rank }) => (
                <div key={player.player_id} className="grid grid-cols-[52px_minmax(0,1fr)_100px_110px] items-center gap-3 rounded-lg border border-white/5 bg-black/20 p-3">
                  <span className="font-mono text-xl font-black text-amber-200">{rank === null ? "-" : `${rank}位`}</span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-white">{player.display_name}</p>
                    <p className="text-[10px] font-bold text-gray-600">{player.connected ? "接続中" : "切断中"}</p>
                  </div>
                  <span className="text-xs font-bold text-gray-400">
                    {getSpectatorConfirmationLabel(confirmed)}
                  </span>
                  <div className="text-right">
                    <p className="text-[10px] font-black text-gray-500">{displaySnapshot?.settings.win_metric === "MISSCOUNT" ? "BP" : "EX SCORE"}</p>
                    <p className="font-mono text-lg font-black text-cyan-200">
                      {confirmed?.status === "PLAYED" ? confirmed.metric_value : "-"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <aside className="min-h-0 rounded-xl border border-white/5 bg-[#252526] p-5 shadow-2xl">
            <div className="mb-4 flex items-center gap-2">
              <Trophy size={17} className="text-amber-300" />
              <h2 className="text-sm font-black tracking-[0.2em] text-gray-300">対戦結果履歴</h2>
            </div>
            <div className="mb-4 rounded-lg border border-white/5 bg-black/20 p-4">
              <p className="text-xs font-bold text-gray-500">最新結果</p>
              <p className="mt-1 text-lg font-black text-white">{latestResultTitle(latestResult)}</p>
            </div>
            <div className="flex max-h-[520px] flex-col gap-3 overflow-y-auto pr-1">
              {finalResults.length === 0 ? (
                <p className="rounded-lg border border-white/5 bg-black/20 p-3 text-sm font-bold text-gray-500">
                  対戦終了後、順位とスコアがここに追加されます。
                </p>
              ) : (
                finalResults.map((item) => (
                  <div key={item.payload.summary.match_id} className="rounded-lg border border-white/5 bg-black/20 p-3">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <p className="text-sm font-black text-white">{latestResultTitle(item.payload)}</p>
                      <p className="text-[11px] text-gray-600">{formatDateTime(item.receivedAtIso)}</p>
                    </div>
                    <div className="space-y-2">
                      {rankFinalPlayers(item.payload.per_player.players).map(({ player, rank }) => (
                        <div key={player.player_id} className="flex items-center gap-3 border-t border-white/5 pt-2">
                          <span className="w-8 font-mono text-sm font-black text-amber-200">{rank}位</span>
                          <span className="min-w-0 flex-1 truncate text-xs font-bold text-gray-200">{player.display_name}</span>
                          <span className="text-right text-[11px] font-bold text-cyan-200">{finalPlayerSummary(player)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/5 bg-black/20 p-3">
      <p className="text-[10px] font-black text-gray-600">{label}</p>
      <p className="mt-1 truncate text-sm font-black text-gray-200">{value}</p>
    </div>
  );
}
