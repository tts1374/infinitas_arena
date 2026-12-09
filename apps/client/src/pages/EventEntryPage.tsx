import { ArrowRight, CalendarClock, DoorOpen, Plus, Trophy, TriangleAlert } from "lucide-react";

export function EventEntryPage({ available, creationAvailable, hasEvent, normalActive, onJoin, onCreate, onReturn, onHistory }: {
  available: boolean;
  creationAvailable: boolean;
  hasEvent: boolean;
  normalActive: boolean;
  onJoin: () => void;
  onCreate: () => void;
  onReturn: () => void;
  onHistory: () => void;
}) {
  const actions = [
    { label: "開催へ参加", description: "Hostから届いた開催IDと参加コードで入室します。", icon: DoorOpen, disabled: !available || normalActive, onClick: onJoin },
    { label: "待機室を作成", description: "招待制の合同プレー・大会を主催します。", icon: Plus, disabled: !available || !creationAvailable || normalActive, onClick: onCreate },
  ];
  const warning = normalActive
    ? "通常対戦から退出すると、待機室の作成や開催への参加ができます。"
    : !available
      ? "接続先の開催対応バージョンが一致しません。更新が必要なため、開催の作成・参加を受け付けていません。通常対戦の受付状況は通常対戦画面で確認できます。"
      : !creationAvailable
        ? "新しい待機室の作成は受け付けていません。招待済みの開催には参加できます。"
        : null;

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-4 text-white">
      <header className="rounded-2xl border border-cyan-400/20 bg-[#1a1a1e] p-5 sm:p-7">
        <div className="flex items-center gap-3">
          <Trophy size={27} aria-hidden="true" className="shrink-0 text-cyan-300" />
          <h1 className="text-2xl font-black sm:text-3xl">合同・大会</h1>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-gray-400">Hostと曲や開始のタイミングを共有してプレーします。</p>
      </header>
      {hasEvent ? (
        <button type="button" onClick={onReturn} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-cyan-400/40 bg-cyan-400/10 p-4 text-left font-bold text-cyan-100 transition-colors hover:bg-cyan-400/20">
          <DoorOpen size={21} aria-hidden="true" className="shrink-0 text-cyan-300" />
          <span className="flex-1">現在の開催へ戻る</span>
          <ArrowRight size={18} aria-hidden="true" className="shrink-0" />
        </button>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {actions.map(({ label, description, icon: Icon, disabled, onClick }) => (
              <button key={label} type="button" disabled={disabled} onClick={onClick} className="group min-w-0 rounded-2xl border border-white/10 bg-[#252526] p-5 text-left transition-colors enabled:hover:border-cyan-400/50 enabled:hover:bg-[#1a1a1e] disabled:cursor-not-allowed disabled:opacity-50 sm:p-6">
                <span className="flex items-center justify-between gap-3">
                  <span className="rounded-lg bg-cyan-400/10 p-2 text-cyan-300"><Icon size={24} aria-hidden="true" /></span>
                  <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-gray-400 group-hover:text-cyan-300" />
                </span>
                <span className="mt-4 block text-lg font-black">{label}</span>
                <span className="mt-1 block text-sm leading-relaxed text-gray-400">{description}</span>
              </button>
            ))}
          </div>
          {warning ? (
            <p role="status" className="flex items-start gap-3 rounded-xl border border-amber-400/25 bg-amber-400/10 p-4 text-sm leading-relaxed text-amber-100">
              <TriangleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-300" />
              {warning}
            </p>
          ) : null}
        </>
      )}
      <button type="button" onClick={onHistory} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-white/10 bg-[#1a1a1e] p-4 text-left text-sm font-bold text-gray-200 transition-colors hover:border-cyan-400/40 hover:text-white">
        <CalendarClock size={20} aria-hidden="true" className="shrink-0 text-gray-400" />
        <span className="flex-1">この端末の開催履歴</span>
        <ArrowRight size={17} aria-hidden="true" className="shrink-0 text-gray-400" />
      </button>
    </div>
  );
}
