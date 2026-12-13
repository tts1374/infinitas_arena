import { handleGetCharts } from "./routes/charts";
import { handleGetCapabilities } from "./routes/capabilities";
import { handlePostEventRooms } from "./routes/event-rooms";
import { handleGetChartAliasResolve } from "./routes/chart-aliases";
import { handlePostFeedback } from "./routes/feedback";
import { handleGetJoin } from "./routes/join";
import { handleGetLobby } from "./routes/lobby";
import {
  handleDeleteMatchmakingQueueTicket,
  handleGetMatchmakingWaitingCount,
  handleGetMatchmakingQueueTicket,
  handlePostMatchmakingQueue,
  matchMatchmakingQueueTicketPath,
} from "./routes/matchmaking";
import { handleGetRoomCharts, handlePostRooms, handleRoomWebSocket, matchRoomChartsPath, matchRoomWebSocketPath } from "./routes/rooms";
import { handleGetSongPacks } from "./routes/song-packs";
import { LobbyDirectoryDO } from "./durable/lobby-directory-object";
import { MatchmakingDurableObject } from "./durable/matchmaking-object";
import { RoomDurableObject } from "./durable/room-object";
import type { WorkerEnv } from "./types/env";
import { methodNotAllowed, noContent, notFound, withCors } from "./utils/http";

const CHARTS_ALLOWED_METHODS = ["GET"];
const CHART_ALIAS_RESOLVE_ALLOWED_METHODS = ["GET"];
const ROOMS_ALLOWED_METHODS = ["POST"];
const EVENT_ROOMS_ALLOWED_METHODS = ["POST"];
const CAPABILITIES_ALLOWED_METHODS = ["GET"];
const JOIN_ALLOWED_METHODS = ["GET"];
const LOBBY_ALLOWED_METHODS = ["GET"];
const FEEDBACK_ALLOWED_METHODS = ["POST"];
const SONG_PACKS_ALLOWED_METHODS = ["GET"];
const ROOM_CHARTS_ALLOWED_METHODS = ["GET"];
const MATCHMAKING_WAITING_COUNT_ALLOWED_METHODS = ["GET"];
const MATCHMAKING_QUEUE_ALLOWED_METHODS = ["POST"];
const MATCHMAKING_QUEUE_TICKET_ALLOWED_METHODS = ["GET", "DELETE"];

export { RoomDurableObject, LobbyDirectoryDO, MatchmakingDurableObject };

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const webSocketRoomId = matchRoomWebSocketPath(url.pathname);
    const chartRoomId = matchRoomChartsPath(url.pathname);
    const matchmakingQueueTicketId = matchMatchmakingQueueTicketPath(url.pathname);

    if (webSocketRoomId !== null) {
      return handleRoomWebSocket(request, env, webSocketRoomId);
    }

    const cors = (response: Response, allowedMethods: string[]) =>
      withCors(response, request, allowedMethods, env.CORS_ADDITIONAL_ORIGINS);

    if (chartRoomId !== null) {
      if (request.method === "OPTIONS") {
        return cors(noContent(), ROOM_CHARTS_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetRoomCharts(request, env, chartRoomId), ROOM_CHARTS_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...ROOM_CHARTS_ALLOWED_METHODS, "OPTIONS"]), ROOM_CHARTS_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/matchmaking/queue") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), MATCHMAKING_QUEUE_ALLOWED_METHODS);
      }
      if (request.method === "POST") {
        return cors(await handlePostMatchmakingQueue(request, env), MATCHMAKING_QUEUE_ALLOWED_METHODS);
      }

      return cors(
        methodNotAllowed([...MATCHMAKING_QUEUE_ALLOWED_METHODS, "OPTIONS"]),
        MATCHMAKING_QUEUE_ALLOWED_METHODS,
      );
    }

    if (url.pathname === "/api/matchmaking/waiting-count") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), MATCHMAKING_WAITING_COUNT_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetMatchmakingWaitingCount(request, env), MATCHMAKING_WAITING_COUNT_ALLOWED_METHODS);
      }

      return cors(
        methodNotAllowed([...MATCHMAKING_WAITING_COUNT_ALLOWED_METHODS, "OPTIONS"]),
        MATCHMAKING_WAITING_COUNT_ALLOWED_METHODS,
      );
    }

    if (matchmakingQueueTicketId !== null) {
      if (request.method === "OPTIONS") {
        return cors(noContent(), MATCHMAKING_QUEUE_TICKET_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(
          await handleGetMatchmakingQueueTicket(request, env, matchmakingQueueTicketId),
          MATCHMAKING_QUEUE_TICKET_ALLOWED_METHODS,
        );
      }
      if (request.method === "DELETE") {
        return cors(
          await handleDeleteMatchmakingQueueTicket(request, env, matchmakingQueueTicketId),
          MATCHMAKING_QUEUE_TICKET_ALLOWED_METHODS,
        );
      }

      return cors(
        methodNotAllowed([...MATCHMAKING_QUEUE_TICKET_ALLOWED_METHODS, "OPTIONS"]),
        MATCHMAKING_QUEUE_TICKET_ALLOWED_METHODS,
      );
    }

    if (url.pathname === "/api/rooms") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), ROOMS_ALLOWED_METHODS);
      }
      if (request.method === "POST") {
        return cors(await handlePostRooms(request, env), ROOMS_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...ROOMS_ALLOWED_METHODS, "OPTIONS"]), ROOMS_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/event-rooms") {
      if (request.method === "OPTIONS") return cors(noContent(), EVENT_ROOMS_ALLOWED_METHODS);
      if (request.method === "POST") return cors(await handlePostEventRooms(request, env), EVENT_ROOMS_ALLOWED_METHODS);
      return cors(methodNotAllowed([...EVENT_ROOMS_ALLOWED_METHODS, "OPTIONS"]), EVENT_ROOMS_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/capabilities") {
      if (request.method === "OPTIONS") return cors(noContent(), CAPABILITIES_ALLOWED_METHODS);
      if (request.method === "GET") return cors(handleGetCapabilities(env), CAPABILITIES_ALLOWED_METHODS);
      return cors(methodNotAllowed([...CAPABILITIES_ALLOWED_METHODS, "OPTIONS"]), CAPABILITIES_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/join") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), JOIN_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetJoin(request, env), JOIN_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...JOIN_ALLOWED_METHODS, "OPTIONS"]), JOIN_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/lobby") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), LOBBY_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetLobby(request, env), LOBBY_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...LOBBY_ALLOWED_METHODS, "OPTIONS"]), LOBBY_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/charts") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), CHARTS_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetCharts(request), CHARTS_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...CHARTS_ALLOWED_METHODS, "OPTIONS"]), CHARTS_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/chart-aliases/resolve") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), CHART_ALIAS_RESOLVE_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetChartAliasResolve(request), CHART_ALIAS_RESOLVE_ALLOWED_METHODS);
      }

      return cors(
        methodNotAllowed([...CHART_ALIAS_RESOLVE_ALLOWED_METHODS, "OPTIONS"]),
        CHART_ALIAS_RESOLVE_ALLOWED_METHODS,
      );
    }

    if (url.pathname === "/api/song-packs") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), SONG_PACKS_ALLOWED_METHODS);
      }
      if (request.method === "GET") {
        return cors(await handleGetSongPacks(request), SONG_PACKS_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...SONG_PACKS_ALLOWED_METHODS, "OPTIONS"]), SONG_PACKS_ALLOWED_METHODS);
    }

    if (url.pathname === "/api/feedback") {
      if (request.method === "OPTIONS") {
        return cors(noContent(), FEEDBACK_ALLOWED_METHODS);
      }
      if (request.method === "POST") {
        return cors(await handlePostFeedback(request, env), FEEDBACK_ALLOWED_METHODS);
      }

      return cors(methodNotAllowed([...FEEDBACK_ALLOWED_METHODS, "OPTIONS"]), FEEDBACK_ALLOWED_METHODS);
    }

    return notFound();
  },
};
