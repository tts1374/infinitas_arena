import { ChevronRight } from "lucide-react";
import { SettingsBadge } from "./SettingsNavigation";

export function InitialSettingsGuide({ nameNeeded, toolsNeedCheck, songsUnset, onOpenTools }: {
  nameNeeded: boolean;
  toolsNeedCheck: boolean;
  songsUnset: boolean;
  onOpenTools: () => void;
}) {
  if (!nameNeeded && !toolsNeedCheck && !songsUnset) return null;

  const steps = [
    { title: "基本設定：DJ NAME", needed: nameNeeded, status: nameNeeded ? "要設定" : "設定済み" },
    { title: "連携ツール：打鍵カウンタv3", needed: toolsNeedCheck, status: toolsNeedCheck ? "要確認" : "接続済み" },
    { title: "楽曲パック・解禁曲", needed: songsUnset, status: songsUnset ? "未設定" : "設定済み" },
  ];

  return (
    <section aria-labelledby="initial-settings-title" className="space-y-3 rounded-xl border border-amber-400/30 bg-amber-400/[0.08] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="initial-settings-title" className="text-sm font-bold text-amber-200">
          初回セットアップ（対戦参加前に確認してください）
        </h3>
        <button
          type="button"
          onClick={onOpenTools}
          className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-xs font-bold text-cyan-200 hover:bg-cyan-400/20"
        >
          次へ：連携ツールを確認 <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
      <ol className="grid gap-2 text-xs font-bold @min-[36rem]:grid-cols-3">
        {steps.map(({ title, needed, status }, index) => (
          <li
            key={title}
            className={`flex flex-wrap items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-gray-100 ${index === 0 && needed ? "border-amber-400/35 bg-amber-400/10" : "border-white/10 bg-[#1b1b1f]"}`}
          >
            <span>{index + 1}. {title}</span>
            <SettingsBadge label={status} tone={needed ? "warning" : "success"} />
          </li>
        ))}
      </ol>
    </section>
  );
}
