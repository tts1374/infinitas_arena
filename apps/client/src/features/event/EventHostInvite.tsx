import { useText } from "../../i18n";
import { useRef, useState } from "react";
import type { EventRoomPhase } from "@infinitas/shared";
import { Check, Copy, UserPlus } from "lucide-react";
import { buildEventInviteText } from "./event-presentation";

export function shouldShowEventHostInvite(isHost: boolean, phase: EventRoomPhase): boolean {
  return isHost && (phase === "LOBBY" || phase === "PICKING");
}

export function EventHostInvite({ eventName, roomId, joinCode }: { eventName: string; roomId: string; joinCode: string }) {
  const t = useText();
  const [feedback, setFeedback] = useState<{ kind: "SUCCESS" | "ERROR"; message: string } | null>(null);
  const copyPendingRef = useRef(false);

  async function copy(label: string, value: string): Promise<void> {
    if (copyPendingRef.current) return;
    copyPendingRef.current = true;
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("Clipboard API is unavailable.");
      await navigator.clipboard.writeText(value);
      setFeedback({ kind: "SUCCESS", message: t("event.copied", { label }) });
    } catch {
      setFeedback({ kind: "ERROR", message: t("event.copyFailed", { label }) });
    } finally {
      copyPendingRef.current = false;
    }
  }

  return (
    <section className="space-y-[7px] rounded-xl border border-cyan-400/[0.28] bg-[linear-gradient(160deg,#06b6d41f,#1c1f26_58%)] px-[13px] py-3">
      <h2 className="mb-2.5 flex items-center gap-[7px] text-[11px] font-black tracking-[0.07em] text-[#a1a9b8]"><UserPlus size={13} aria-hidden="true" className="text-cyan-300" />{t("event.invitePlayers")}</h2>
      <dl className="space-y-[7px]">
        {([[t("event.id"), roomId], [t("event.passcode"), joinCode]] as const).map(([label, value]) => (
          <div key={label} className="relative rounded-lg border border-white/[0.07] bg-[#13151a] py-[7px] pl-[9px] pr-12">
            <dt className="text-[10px] font-bold text-[#8490a1]">{label}</dt>
            <dd className="leading-tight">
              <span className="break-all font-mono text-[13px] font-black tracking-wider text-white">{value}</span>
              <button type="button" title={t("event.copy", { label })} aria-label={t("event.copy", { label })} onClick={() => void copy(label, value)} className="absolute right-[9px] top-1/2 grid size-[30px] -translate-y-1/2 place-items-center rounded-[7px] border border-white/[0.12] bg-white/[0.04] text-cyan-300 hover:border-cyan-400/30 hover:bg-cyan-400/10">
                <Copy size={13} aria-hidden="true" />
              </button>
            </dd>
          </div>
        ))}
      </dl>
      <button type="button" onClick={() => void copy(t("event.inviteInfo"), buildEventInviteText(eventName, roomId, joinCode))} className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 text-xs font-extrabold text-cyan-100 hover:bg-cyan-400/20">
        <Copy size={13} aria-hidden="true" />{t("event.copyInvite")}
      </button>
      {feedback ? (
        <p role={feedback.kind === "ERROR" ? "alert" : "status"} className={`flex items-center gap-1.5 text-[11px] font-bold ${feedback.kind === "ERROR" ? "text-red-300" : "text-emerald-300"}`}>
          {feedback.kind === "SUCCESS" ? <Check size={14} aria-hidden="true" /> : null}{feedback.message}
        </p>
      ) : null}
    </section>
  );
}
