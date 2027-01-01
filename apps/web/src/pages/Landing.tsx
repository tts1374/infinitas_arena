import type { FC } from "react";
import { FeatureSection } from "../components/sections/FeatureSection";
import { FaqSection } from "../components/sections/FaqSection";
import { HeroSection } from "../components/sections/HeroSection";
import { HowToSection } from "../components/sections/HowToSection";
import { IntegrationSection } from "../components/sections/IntegrationSection";
import { NotesSection } from "../components/sections/NotesSection";
import { SiteHeader } from "../components/SiteHeader";
import { useLocale } from "../i18n/LocaleProvider";
import { WEB_LINKS } from "../lib/config";

export const LandingPage: FC = () => {
  const { t } = useLocale();

  return (
    <div id="top" className="min-h-screen bg-[#111116] text-white selection:bg-cyan-500/30">
      <SiteHeader landing />
      <main>
        <HeroSection />
        <FeatureSection />
        <IntegrationSection />
        <HowToSection />
        <NotesSection />
        <FaqSection />
      </main>

      <footer className="border-t border-white/5 bg-[#09090C] px-6 py-12 text-center text-sm text-gray-500">
        <p className="mb-2">{t("footer.disclaimer")}</p>
        <p className="mb-4">{t("footer.copyright")}</p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <a href={WEB_LINKS.releaseNotes} target="_blank" rel="noreferrer" className="hover:text-cyan-300">
            {t("footer.releaseNotes")}
          </a>
          <a href={WEB_LINKS.support} target="_blank" rel="noreferrer" className="hover:text-cyan-300">
            {t("footer.support")}
          </a>
          <a href={WEB_LINKS.knownIssues} target="_blank" rel="noreferrer" className="hover:text-cyan-300">
            {t("footer.knownIssues")}
          </a>
        </div>
      </footer>
    </div>
  );
};
