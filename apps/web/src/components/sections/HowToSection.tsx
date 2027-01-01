import { Download } from "lucide-react";
import type { FC } from "react";
import { useLocale } from "../../i18n/LocaleProvider";
import { assetPath } from "../../lib/config";
import { Screenshot } from "../Screenshot";

export const HowToSection: FC = () => {
  const { t } = useLocale();
  return (
    <section id="how-to-use" className="scroll-mt-14 bg-[#111116] px-6 py-24">
      <div className="mx-auto max-w-6xl">
        <div className="mb-16 text-center">
          <h2 className="mb-4 text-3xl font-black uppercase tracking-wider text-cyan-400 md:text-4xl">{t("nav.howTo")}</h2>
          <p className="text-gray-400">{t("howTo.subtitle")}</p>
        </div>

        <div className="space-y-12">
          <article className="flex flex-col items-center gap-8 rounded-3xl border border-white/5 bg-[#1C1C22] p-8 md:flex-row">
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/20 text-xl font-black text-cyan-400">
                1
              </div>
              <h3 className="text-2xl font-bold">{t("howTo.installTitle")}</h3>
              <p className="text-gray-400">
                {t("howTo.installBody")}
              </p>
            </div>
            <div className="flex w-full flex-1 items-center justify-center">
              <Download size={64} className="text-gray-700" />
            </div>
          </article>

          <article className="flex flex-col items-center gap-8 rounded-3xl border border-white/5 bg-[#1C1C22] p-8 md:flex-row-reverse">
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/20 text-xl font-black text-cyan-400">
                2
              </div>
              <h3 className="text-2xl font-bold">{t("howTo.connectTitle")}</h3>
              <p className="text-gray-400">
                {t("howTo.connectBody")}
              </p>
            </div>
            <div className="min-w-0 flex-1 w-full">
              <Screenshot
                src={assetPath("assets/lp/howto-settings.png")}
                alt={t("image.settings")}
                fallbackLabel={t("image.settingsFallback")}
                width={500}
                height={250}
                className="w-full rounded-xl border border-white/10 shadow-lg"
              />
            </div>
          </article>

          <article className="flex flex-col items-center gap-8 rounded-3xl border border-cyan-500/20 bg-[#1C1C22] p-8 shadow-[0_0_50px_rgba(6,182,212,0.1)] md:flex-row">
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-cyan-500 text-xl font-black text-black shadow-[0_0_20px_rgba(6,182,212,0.4)]">
                3
              </div>
              <h3 className="text-2xl font-bold">{t("howTo.playTitle")}</h3>
              <p className="text-gray-400">
                {t("howTo.playBody")}
              </p>
            </div>
            <div className="min-w-0 flex-1 w-full">
              <Screenshot
                src={assetPath("assets/lp/feature-lobby.png")}
                alt={t("image.lobby")}
                width={500}
                height={250}
                className="w-full rounded-xl border border-cyan-500/20 shadow-lg"
              />
            </div>
          </article>
        </div>
      </div>
    </section>
  );
};
