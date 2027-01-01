import { currentLocale, useText } from "../i18n";
import type { MatchSongUnlockFilter, SongPack } from "@infinitas/shared";
import { AlertTriangle, ChevronDown, LockKeyhole, Music2 } from "lucide-react";
import { summarizeSongPacks } from "../features/room/song-unlock-summary";

interface SongUnlockSummaryProps {
  filter: MatchSongUnlockFilter;
  catalog: readonly SongPack[] | null;
  catalogLoading: boolean;
  phase: "lobby" | "picking";
  unsetCount?: number;
  ownUnlockUnset?: boolean;
}

export function SongUnlockSummary({
  filter, catalog, catalogLoading, phase, unsetCount = 0, ownUnlockUnset = false,
}: SongUnlockSummaryProps) {
  const t = useText();
  const { count, total, lists } = summarizeSongPacks(filter.common_pack_ids, catalog);
  const picking = phase === "picking";
  const hasDisabledUnlock = !filter.include_bit || !filter.include_djp || !filter.include_leggendaria;
  const warning = count === 0 || (picking ? hasDisabledUnlock : unsetCount > 0);
  const initialSongsOnly = count === 0 && !filter.include_bit && !filter.include_djp && !filter.include_leggendaria;
  const Icon = warning ? AlertTriangle : picking ? LockKeyhole : Music2;
  const heading = picking ? t("unlocks.locked") : t("unlocks.title");
  let guidance: string | undefined;
  if (warning) {
    if (picking) {
      const excluded = [
        (total === null || count < total) && t("unlocks.packSongs"),
        !filter.include_bit && t("settings.bitUnlocks"),
        !filter.include_djp && t("settings.djpUnlocks"),
        !filter.include_leggendaria && t("settings.leggendaria"),
      ].filter(Boolean).join(currentLocale() === "ja" ? "・" : ", ");
      guidance = excluded
        ? t("unlocks.excluded", { items: excluded })
        : t("unlocks.noSharedPacks");
    } else if (ownUnlockUnset) {
      guidance = t("unlocks.yourSetupMissing");
    } else if (unsetCount > 0) {
      guidance = t("unlocks.otherSetupMissing", { count: unsetCount });
    } else {
      guidance = t("unlocks.noPacksHint");
    }
  }

  return (
    <details
      className={`group/unlocks relative z-10 min-w-0 shrink-0 rounded-lg border ${warning
        ? "border-amber-500/40 bg-[#332918] text-amber-100"
        : "border-white/10 bg-[#252526] text-gray-100"}`}
    >
      <summary className={`block cursor-pointer list-none rounded-lg px-3 ${picking ? "py-1.5" : "py-2.5"} focus-visible:outline-2 focus-visible:outline-cyan-400 [&::-webkit-details-marker]:hidden`}>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            <Icon size={14} className={warning ? "text-amber-400" : "text-cyan-400"} aria-hidden="true" />
            {heading}
            {!picking && initialSongsOnly ? <span className="rounded-full bg-amber-400/15 px-1.5 text-[11px]">{t("settings.baseSongs")}</span> : null}
          </span>
          <span className="flex flex-wrap items-center gap-1 text-[11px] font-bold">
            <UnlockChip label="BIT" enabled={filter.include_bit} />
            <UnlockChip label="DJP" enabled={filter.include_djp} />
            <UnlockChip label="LEGGENDARIA" enabled={filter.include_leggendaria} />
            <span className={`rounded border px-1.5 py-0.5 ${count === 0 ? "border-amber-500/30 bg-amber-400/10" : "border-white/10 bg-white/5"}`}>
              {t("unlocks.sharedPacks")} {count}{total !== null ? ` / ${total}` : ""}
            </span>
          </span>
          <span className="ml-auto flex items-center gap-1 text-[11px] font-bold">
            {t("unlocks.details")} <ChevronDown size={14} className="transition-transform group-open/unlocks:rotate-180" aria-hidden="true" />
          </span>
        </span>
        {guidance ? <span className="mt-1 block text-xs leading-relaxed">{guidance}</span> : null}
      </summary>
      <div
        role="region"
        aria-label={t("unlocks.packList")}
        tabIndex={lists ? 0 : undefined}
        className="absolute inset-x-0 top-full mt-1 max-h-[min(15rem,30vh)] overflow-auto overscroll-contain rounded-lg border border-white/15 bg-[#252526] p-3 text-gray-100 shadow-xl custom-scrollbar"
      >
        {lists ? (
          <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
            <PackList label={t("unlocks.sharedList")} packs={lists.common} />
            <PackList label={t("unlocks.excludedList")} packs={lists.excluded} />
          </div>
        ) : (
          <p className="text-xs text-gray-300">{catalogLoading ? t("unlocks.packListLoading") : t("unlocks.packListUnavailable")}</p>
        )}
      </div>
    </details>
  );
}

function UnlockChip({ label, enabled }: { label: string; enabled: boolean }) {
  const onTone = label === "LEGGENDARIA" ? "border-purple-400/30 bg-purple-400/10 text-purple-200" : "border-cyan-400/30 bg-cyan-400/10 text-cyan-200";
  return (
    <span className={`whitespace-nowrap rounded border px-1.5 py-0.5 ${enabled ? onTone : "border-white/10 bg-black/20 text-gray-400"}`}>
      {label} {enabled ? "ON" : "OFF"}
    </span>
  );
}

function PackList({ label, packs }: { label: string; packs: readonly SongPack[] }) {
  const t = useText();
  return (
    <section className="min-w-0">
      <h3 className="text-xs font-bold">{t("unlocks.packCount", { label, count: packs.length })}</h3>
      {packs.length > 0 ? (
        <ul className="mt-1 divide-y divide-white/10 text-xs leading-relaxed text-gray-300">
          {packs.map((pack) => <li key={pack.inf_pack_id} className="py-1 wrap-anywhere">{pack.pack_name}</li>)}
        </ul>
      ) : <p className="mt-1 text-xs text-gray-400">{t("unlocks.noPacks")}</p>}
    </section>
  );
}

export function SongUnlockUnsetBadge() {
  const t = useText();
  return <span className="mt-0.5 inline-flex rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-200">{t("unlocks.unset")}</span>;
}
