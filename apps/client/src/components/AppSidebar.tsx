import { useText } from "../i18n";
import type { ReactNode } from "react";
import { BarChart2, CalendarClock, Gamepad2, History, Home, Loader2, Settings, Trophy } from "lucide-react";

export type AppView = "lobby" | "settings" | "room" | "stats" | "automatch" | "event-entry" | "event-create" | "event-join" | "event-room" | "event-history";

interface AppSidebarProps {
  activeView: AppView;
  hasRoom: boolean;
  hasEventRoom: boolean;
  isOpeningMatchHistory: boolean;
  songUnlockUnset?: boolean;
  onNavigate: (view: AppView) => void;
  onOpenMatchHistory: () => void;
}

export function AppSidebar({
  activeView,
  hasRoom,
  hasEventRoom,
  isOpeningMatchHistory,
  songUnlockUnset,
  onNavigate,
  onOpenMatchHistory,
}: AppSidebarProps) {
  const t = useText();
  return (
    <nav className="flex w-[60px] shrink-0 flex-col items-center border-r border-white/5 bg-[#252526] py-6 min-[481px]:w-[100px]">
      <div className="flex flex-1 flex-col gap-2">
        {!hasEventRoom ? <SidebarButton
          active={activeView === "lobby"}
          label={t("nav.match")}
          onClick={() => onNavigate("lobby")}
        >
          <Home size={24} />
        </SidebarButton> : null}
        {!hasRoom && !hasEventRoom ? <SidebarButton active={["event-entry", "event-create", "event-join"].includes(activeView)} label={t("nav.events")} onClick={() => onNavigate("event-entry")}><Trophy size={24} /></SidebarButton> : null}
        <SidebarButton
          active={activeView === "stats"}
          label={t("nav.stats")}
          onClick={() => onNavigate("stats")}
        >
          <BarChart2 size={24} />
        </SidebarButton>
        <SidebarButton
          active={activeView === "event-history"}
          label={t("nav.eventLog")}
          onClick={() => onNavigate("event-history")}
        >
          <CalendarClock size={24} />
        </SidebarButton>
        <SidebarButton
          active={false}
          disabled={isOpeningMatchHistory}
          label={t("nav.history")}
          onClick={onOpenMatchHistory}
        >
          {isOpeningMatchHistory ? <Loader2 size={24} className="animate-spin" /> : <History size={24} />}
        </SidebarButton>
        {hasRoom ? (
          <SidebarButton
            active={activeView === "room"}
            label={t("nav.returnToMatch")}
            onClick={() => onNavigate("room")}
          >
            <Gamepad2 size={24} />
          </SidebarButton>
        ) : null}
        {hasEventRoom ? (
          <SidebarButton
            active={activeView === "event-room"}
            label={t("nav.returnToEvent")}
            onClick={() => onNavigate("event-room")}
          >
            <Gamepad2 size={24} />
          </SidebarButton>
        ) : null}
      </div>

      <SidebarButton
        active={activeView === "settings"}
        label={t("nav.settings")}
        onClick={() => onNavigate("settings")}
      >
        <span className="relative">
          <Settings size={24} />
          {songUnlockUnset ? <span className="absolute -right-2 -top-0.5 size-2 rounded-full bg-amber-400" aria-hidden="true" /> : null}
        </span>
      </SidebarButton>
    </nav>
  );
}

interface SidebarButtonProps {
  active: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}

function SidebarButton({ active, disabled = false, label, onClick, children }: SidebarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      title={label}
      className={`flex w-12 flex-col items-center gap-1 rounded-xl px-0.5 py-2 transition-all min-[481px]:w-[84px] min-[481px]:px-1 min-[481px]:py-2.5 ${
        active
          ? "border border-cyan-500/30 bg-cyan-500/20 text-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.2)]"
          : "text-gray-500 hover:bg-white/5"
      } disabled:cursor-not-allowed disabled:text-gray-700 disabled:hover:bg-transparent`}
    >
      {children}<span className="text-[9px] min-[481px]:text-[10px]">{label}</span>
    </button>
  );
}
