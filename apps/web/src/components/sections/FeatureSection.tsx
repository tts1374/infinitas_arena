import { BarChart2, Flag, Globe, Trophy, Users, Zap } from "lucide-react";
import type { FC } from "react";
import { useLocale } from "../../i18n/LocaleProvider";
import { assetPath } from "../../lib/config";
import { Screenshot } from "../Screenshot";

const cards = [
  {
    icon: <Trophy size={28} className="text-cyan-400" />,
    iconClassName: "bg-cyan-500/10",
    title: "features.modesTitle",
    body: "features.modesBody",
    imageSrc: assetPath("assets/lp/feature-lobby.png"),
    imageAlt: "image.lobby",
  },
  {
    icon: <BarChart2 size={28} className="text-amber-400" />,
    iconClassName: "bg-amber-500/10",
    title: "features.statsTitle",
    body: "features.statsBody",
    imageSrc: assetPath("assets/lp/feature-stats.png"),
    imageAlt: "image.stats",
  },
  {
    icon: <Users size={28} className="text-emerald-400" />,
    iconClassName: "bg-emerald-500/10",
    title: "features.roomsTitle",
    body: "features.roomsBody",
  },
  {
    icon: <Zap size={28} className="text-fuchsia-400" />,
    iconClassName: "bg-fuchsia-500/10",
    title: "features.flowTitle",
    body: "features.flowBody",
  },
  {
    icon: <Globe size={28} className="text-sky-400" />,
    iconClassName: "bg-sky-500/10",
    title: "features.scoresTitle",
    body: "features.scoresBody",
  },
  {
    icon: <Flag size={28} className="text-purple-400" />,
    iconClassName: "bg-purple-500/10",
    title: "features.eventsTitle",
    body: "features.eventsBody",
  },
] as const;

export const FeatureSection: FC = () => {
  const { t } = useLocale();
  return (
    <section id="features" className="scroll-mt-14 border-y border-white/5 bg-[#15151A] px-6 py-24">
      <div className="mx-auto max-w-6xl">
        <div className="mb-16 text-center">
          <h2 className="mb-4 text-3xl font-black uppercase tracking-wider text-cyan-400 md:text-4xl">{t("nav.features")}</h2>
        </div>

        <div className="grid gap-8 md:grid-cols-2">
          {cards.map((card) => (
            <article
              key={card.title}
              className="flex flex-col gap-6 rounded-3xl border border-white/5 bg-[#1C1C22] p-8 transition-colors hover:border-cyan-500/30"
            >
              <div>
                <div className={`mb-6 flex h-14 w-14 items-center justify-center rounded-2xl ${card.iconClassName}`}>{card.icon}</div>
                <h3 className="mb-3 text-xl font-bold">{t(card.title)}</h3>
                <p className="text-sm leading-relaxed text-gray-400">{t(card.body)}</p>
              </div>

              {"imageSrc" in card ? (
                <Screenshot
                  src={card.imageSrc}
                  alt={t(card.imageAlt)}
                  width={600}
                  height={200}
                  className="mt-auto w-full rounded-xl border border-white/10 bg-[#252526] object-cover shadow-lg"
                />
              ) : null}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};
