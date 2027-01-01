import { Activity, Download, FileText, MonitorPlay } from "lucide-react";
import type { FC } from "react";
import { useLocale } from "../../i18n/LocaleProvider";
import { assetPath, WEB_LINKS } from "../../lib/config";
import { Screenshot } from "../Screenshot";

export const HeroSection: FC = () => {
  const { t, rich } = useLocale();
  return (
    <section className="relative mx-auto flex max-w-7xl flex-col items-center justify-between gap-12 overflow-hidden px-6 pb-32 pt-24 lg:flex-row">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,#164e6333,#111116,#111116)]"></div>
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[800px] w-[800px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-500/5 blur-[120px]"></div>

      <div className="relative z-10 flex w-full min-w-0 flex-1 flex-col items-start text-left lg:w-1/2">
        <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-sm font-bold uppercase tracking-wide text-cyan-400 backdrop-blur-sm md:tracking-widest">
          <Activity size={16} className="shrink-0 text-cyan-400" />
          <span className="text-xs">{t("hero.badge")}</span>
        </div>

        <h1 className="mb-6 text-4xl/tight font-black text-balance tracking-tighter drop-shadow-[0_0_15px_rgba(6,182,212,0.5)] md:text-6xl xl:text-7xl">
          {rich("hero.title", {
            highlight: <span className="bg-linear-to-r/srgb from-cyan-300 to-blue-400 bg-clip-text text-transparent drop-shadow-xs">
              {t("hero.highlight")}
            </span>,
          })}
        </h1>

        <p className="mb-12 max-w-2xl text-lg font-medium text-gray-300 drop-shadow-md md:text-xl">
          {t("hero.intro")}
          <br />
          {t("hero.body")}
        </p>

        <div className="relative z-10 flex w-full flex-col gap-4 sm:flex-row sm:flex-wrap">
          <a
            href={WEB_LINKS.download}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-8 py-4 text-lg font-black text-black shadow-[0_0_30px_rgba(6,182,212,0.3)] transition-all hover:-translate-y-1 hover:bg-cyan-400 hover:shadow-[0_0_40px_rgba(6,182,212,0.5)]"
          >
            <Download size={24} className="shrink-0" />
            {t("hero.download")}
          </a>
          <a
            href="#how-to-use"
            className="flex items-center justify-center gap-2 rounded-xl border border-white/5 bg-white/10 px-8 py-4 text-lg font-bold text-white transition-all hover:bg-white/20"
          >
            <MonitorPlay size={24} className="shrink-0" />
            {t("hero.howTo")}
          </a>
        </div>

        <div className="mt-6 flex flex-wrap gap-4 text-sm text-gray-300">
          <a href={WEB_LINKS.releaseNotes} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 hover:text-cyan-300">
            <FileText size={16} />
            {t("hero.releaseNotes")}
          </a>
          <a href={WEB_LINKS.support} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 hover:text-cyan-300">
            {t("common.support")}
          </a>
        </div>
      </div>

      <div className="hero-perspective relative z-10 hidden w-full flex-1 md:block lg:w-1/2">
        <div className="hero-visual-stack relative">
          <Screenshot
            src={assetPath("assets/lp/hero-arena.png")}
            alt={t("image.arena")}
            width={800}
            height={500}
            className="h-auto w-full rounded-xl border border-white/10 bg-[#252526] shadow-[0_30px_60px_rgba(0,0,0,0.8)]"
          />
          <Screenshot
            src={assetPath("assets/lp/hero-bpl-result.png")}
            alt={t("image.bpl")}
            width={600}
            height={400}
            className="hero-floating-shot absolute -bottom-16 -right-16 h-auto w-3/4 rounded-xl border border-white/10 bg-[#252526] shadow-[0_30px_60px_rgba(0,0,0,0.9)]"
          />
        </div>
      </div>
    </section>
  );
};
