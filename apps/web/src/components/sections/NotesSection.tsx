import { AlertTriangle, ShieldAlert } from "lucide-react";
import type { FC } from "react";
import { useLocale } from "../../i18n/LocaleProvider";
import { WEB_LINKS } from "../../lib/config";

const notes = ["notes.windows", "notes.tracker", "notes.unofficial"] as const;

export const NotesSection: FC = () => {
  const { t, rich } = useLocale();
  return (
    <section className="bg-[#15151A] px-6 py-20">
      <div className="mx-auto max-w-4xl">
        <div className="mb-10 text-center">
          <h2 className="mb-4 text-3xl font-black uppercase tracking-wider text-cyan-400 md:text-4xl">{t("notes.title")}</h2>
        </div>

        <article className="rounded-3xl border border-white/5 bg-[#1C1C22] p-8">
          <ShieldAlert aria-hidden="true" size={22} className="mb-5 text-cyan-400" />
          <ul className="space-y-3 text-sm leading-relaxed text-gray-300">
            {notes.map((note) => (
              <li key={note} className="flex items-start gap-3">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-300" />
                <span>{t(note)}</span>
              </li>
            ))}
            <li className="flex items-start gap-3">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-300" />
              <span>
                {rich("notes.knownIssues", {
                  supportPage: <a
                    href={WEB_LINKS.knownIssues}
                    target="_blank"
                    rel="noreferrer"
                    className="text-cyan-300 underline hover:text-cyan-200"
                  >
                    {t("notes.supportPage")}
                  </a>,
                })}
              </span>
            </li>
          </ul>
        </article>
      </div>
    </section>
  );
};
