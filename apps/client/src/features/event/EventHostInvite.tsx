import { useRef, useState } from "react";
import type { EventRoomPhase } from "@infinitas/shared";
import { Check, Copy, UserPlus } from "lucide-react";
import { buildEventInviteText } from "./event-presentation";

export function shouldShowEventHostInvite(isHost: boolean, phase: EventRoomPhase): boolean {
  return isHost && (phase === "LOBBY" || phase === "PICKING");
}

export function EventHostInvite({ eventName, roomId, joinCode }: { eventName: string; roomId: string; joinCode: string }) {
  const [feedback, setFeedback] = useState<{ kind: "SUCCESS" | "ERROR"; message: string } | null>(null);
  const copyPendingRef = useRef(false);

  async function copy(label: string, value: string): Promise<void> {
    if (copyPendingRef.current) return;
    copyPendingRef.current = true;
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("Clipboard API is unavailable.");
      await navigator.clipboard.writeText(value);
      setFeedback({ kind: "SUCCESS", message: `${label}をコピーしました。` });
    } catch {
      setFeedback({ kind: "ERROR", message: `${label}をコピーできませんでした。` });
    } finally {
      copyPendingRef.current = false;
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-cyan-400/25 bg-[#252526] p-4">
      <h2 className="flex items-center gap-2 text-sm font-black"><UserPlus size={17} aria-hidden="true" className="text-cyan-300" />参加者の招待</h2>
      <dl className="space-y-2">
        {([["開催ID", roomId], ["参加コード", joinCode]] as const).map(([label, value]) => (
          <div key={label} className="relative rounded-lg border border-white/10 bg-[#1a1a1e] py-2 pl-3 pr-14">
            <dt className="text-xs font-bold text-zinc-400">{label}</dt>
            <dd>
              <span className="break-all font-mono text-sm font-bold tracking-wide text-white">{value}</span>
              <button type="button" title={`${label}をコピー`} aria-label={`${label}をコピー`} onClick={() => void copy(label, value)} className="absolute right-3 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg border border-white/10 text-cyan-300 hover:bg-white/10">
                <Copy size={16} aria-hidden="true" />
              </button>
            </dd>
          </div>
        ))}
      </dl>
      <button type="button" onClick={() => void copy("招待情報", buildEventInviteText(eventName, roomId, joinCode))} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 text-sm font-bold text-cyan-100 hover:bg-cyan-400/20">
        <Copy size={15} aria-hidden="true" />招待情報をコピー
      </button>
      {feedback ? (
        <p role={feedback.kind === "ERROR" ? "alert" : "status"} className={`flex items-center gap-1.5 text-xs ${feedback.kind === "ERROR" ? "text-red-300" : "text-emerald-300"}`}>
          {feedback.kind === "SUCCESS" ? <Check size={14} aria-hidden="true" /> : null}{feedback.message}
        </p>
      ) : null}
    </section>
  );
}
