import { useEffect, useState } from "react";
import { useText } from "../i18n";
import { useRoomStore } from "../stores/room-store";

export function RoomReconnectBanner() {
  const t = useText();
  const reconnecting = useRoomStore((state) => state.reconnecting);
  const deadline = reconnecting?.deadlineAtMs;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (deadline === undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  if (!reconnecting) return null;
  const seconds = Math.max(0, Math.ceil((reconnecting.deadlineAtMs - now) / 1000));
  return (
    <p role="status" className="relative z-[130] ml-4 mr-56 mt-3 shrink-0 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm font-bold text-amber-100">
      {t("roomNotice.RECONNECTING", { seconds, attempt: reconnecting.attempt })}
    </p>
  );
}
