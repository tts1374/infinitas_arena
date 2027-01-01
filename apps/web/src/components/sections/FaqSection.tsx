import { HelpCircle, Sparkles } from "lucide-react";
import type { FC } from "react";
import { useLocale } from "../../i18n/LocaleProvider";

const topics = ["price", "account", "mobile", "obs"] as const;

export const FaqSection: FC = () => {
  const { t, rich } = useLocale();
  return (
    <section id="faq" className="scroll-mt-14 border-t border-white/5 bg-[#15151A] px-6 py-24">
      <div className="mx-auto max-w-4xl">
        <div className="mb-16 text-center">
          <h2 className="mb-4 text-3xl font-black uppercase tracking-wider text-cyan-400 md:text-4xl">{t("faq.title")}</h2>
        </div>

        <div className="space-y-4">
          {topics.map((topic) => (
            <article key={topic} className="rounded-2xl border border-white/5 bg-[#1C1C22] p-6">
              <h3 className="mb-2 flex items-center gap-2 text-lg font-bold text-white">
                <HelpCircle size={20} className="shrink-0 text-cyan-500" />
                {t(`faq.${topic}Question`)}
              </h3>
              <p className="ml-7 text-sm leading-relaxed text-gray-400">{t(`faq.${topic}Answer`)}</p>
            </article>
          ))}
        </div>

        <article className="mt-10 rounded-2xl border border-cyan-400/10 bg-[#1C1C22] p-6 text-center">
          <h3 className="mb-3 flex items-center justify-center gap-2 text-lg font-bold text-white">
            <Sparkles size={20} className="shrink-0 text-cyan-400" />
            {t("faq.credits")}
          </h3>
          <p className="text-sm leading-relaxed text-gray-400">
            {rich("faq.artist", {
              artist: <a href="https://x.com/LotusRoad_" target="_blank" rel="noreferrer" className="font-semibold text-cyan-300 hover:text-cyan-200">
                {t("faq.artistName")}
              </a>,
            })}
          </p>
        </article>
      </div>
    </section>
  );
};
