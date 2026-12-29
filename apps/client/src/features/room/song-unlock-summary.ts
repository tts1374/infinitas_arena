import type { MatchSongUnlockFilter, SongPack, SongUnlockSettings } from "@infinitas/shared";
import type { ClientSettings } from "../../stores/settings-store";

export function isSongUnlockUnset(unlocks: SongUnlockSettings | undefined): boolean {
  return (
    !unlocks?.owned_pack_ids.length &&
    !unlocks?.bit_unlocked &&
    !unlocks?.djp_unlocked &&
    !unlocks?.allow_leggendaria
  );
}

export function isLocalSongUnlockUnset(settings: ClientSettings): boolean {
  return isSongUnlockUnset({
    owned_pack_ids: settings.ownedPackIds,
    bit_unlocked: settings.bitUnlockEnabled,
    djp_unlocked: settings.djpUnlockEnabled,
    allow_leggendaria: settings.allowLeggendaria,
  });
}

export function previewSongUnlockFilter(
  settings: readonly (SongUnlockSettings | undefined)[],
): MatchSongUnlockFilter {
  const ownedPackSets = settings.map((unlocks) => new Set(
    unlocks?.owned_pack_ids.filter((id) => Number.isInteger(id) && id > 0),
  ));
  const commonIds = [...(ownedPackSets[0] ?? [])]
    .filter((id) => ownedPackSets.every((packIds) => packIds.has(id)))
    .sort((left, right) => left - right);

  return {
    include_bit: settings.length > 0 && settings.every((unlocks) => unlocks?.bit_unlocked === true),
    include_djp: settings.length > 0 && settings.every((unlocks) => unlocks?.djp_unlocked === true),
    include_leggendaria: settings.length > 0 && settings.every((unlocks) => unlocks?.allow_leggendaria === true),
    common_pack_ids: commonIds,
  };
}

export function summarizeSongPacks(packIds: readonly number[], catalog: readonly SongPack[] | null) {
  const ids = new Set(packIds);
  const packs = [...new Map(catalog?.map((pack) => [pack.inf_pack_id, pack])).values()];
  const common = packs.filter((pack) => ids.has(pack.inf_pack_id));
  if (catalog === null || common.length !== ids.size) {
    return { count: ids.size, total: null, lists: null };
  }
  return {
    count: ids.size,
    total: packs.length,
    lists: { common, excluded: packs.filter((pack) => !ids.has(pack.inf_pack_id)) },
  };
}
