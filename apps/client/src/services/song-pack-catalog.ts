import type { SongPack } from "@infinitas/shared";
import { useEffect, useState } from "react";
import { listSongPacks } from "./worker-api-client";

const CATALOG_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { promise: Promise<SongPack[]>; expiresAt: number }>();

function getCatalog(baseUrl: string): Promise<SongPack[]> {
  const cached = cache.get(baseUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  const promise = listSongPacks(baseUrl)
    .then(({ song_packs }) => {
      const packs = [...song_packs].sort(
        (left, right) => right.display_order - left.display_order || left.inf_pack_id - right.inf_pack_id,
      );
      cache.set(baseUrl, { promise, expiresAt: Date.now() + CATALOG_TTL_MS });
      return packs;
    })
    .catch((error: unknown) => {
      cache.delete(baseUrl);
      throw error;
    });
  cache.set(baseUrl, { promise, expiresAt: Infinity });
  return promise;
}

type CatalogResult = { status: "ready"; packs: SongPack[] } | { status: "error"; error: unknown };

export function useSongPackCatalog(apiBaseUrl: string, enabled = true) {
  const baseUrl = apiBaseUrl.trim().replace(/\/+$/, "");
  const [state, setState] = useState<{ baseUrl: string; result: CatalogResult } | null>(null);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    void getCatalog(baseUrl).then(
      (packs) => {
        if (!cancelled) setState({ baseUrl, result: { status: "ready", packs } });
      },
      (error: unknown) => {
        if (!cancelled) setState({ baseUrl, result: { status: "error", error } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [baseUrl, enabled]);

  return enabled && state?.baseUrl === baseUrl ? state.result : { status: "loading" as const };
}
