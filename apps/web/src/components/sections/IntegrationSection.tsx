import { Cable, ExternalLink } from "lucide-react";
import type { FC } from "react";
import { useLocale } from "../../i18n/LocaleProvider";
import { WEB_LINKS } from "../../lib/config";

export const IntegrationSection: FC = () => {
  const { t } = useLocale();
  return (
    <section id="score-tracker" className="scroll-mt-14 border-y border-white/5 bg-[#111116] px-6 py-20">
      <div className="mx-auto max-w-6xl">
        <h2 className="mb-10 text-center text-3xl font-black tracking-wider text-cyan-400 md:text-4xl">
          {t("common.scoreTracker")}
        </h2>
        <article className="mx-auto max-w-2xl rounded-2xl border border-white/5 bg-[#1C1C22] p-6">
          <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/10">
            <Cable size={22} className="text-cyan-400" />
          </div>
          <h3 className="mb-2 text-lg font-bold">{t("common.dakenCounter")}</h3>
          <p className="mb-4 text-sm leading-relaxed text-gray-400">
            {t("integration.body")}
          </p>
          <a
            href={WEB_LINKS.dakenCounterRelease}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-300 hover:text-cyan-200"
          >
            {t("integration.release")}
            <ExternalLink size={14} className="shrink-0" />
          </a>
        </article>
      </div>
    </section>
  );
};
