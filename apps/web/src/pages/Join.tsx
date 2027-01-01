import { AppWindow, Download, LoaderCircle, TriangleAlert } from "lucide-react";
import type { FC } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SiteHeader } from "../components/SiteHeader";
import { useLocale } from "../i18n/LocaleProvider";
import { dateLocales } from "../i18n/locale";
import { attemptOpenDeepLink, buildJoinDeepLink } from "../lib/deeplink";
import { WEB_LINKS, WEB_RUNTIME } from "../lib/config";
import { fetchJoinRoomSummary, type JoinRoomSummary, type RecruitmentStatus } from "../lib/join-room";
import { logWebShareAnalytics } from "../lib/share-analytics";

type DeepLinkUiState = "idle" | "trying" | "launched" | "fallback";

const statusBadgeClasses: Record<RecruitmentStatus, string> = {
  recruiting: "bg-emerald-500/20 text-emerald-300 border-emerald-400/30",
  full: "bg-amber-500/20 text-amber-300 border-amber-400/30",
  closed: "bg-slate-500/30 text-slate-200 border-slate-300/30",
  expired: "bg-rose-500/20 text-rose-300 border-rose-400/30",
  unavailable: "bg-orange-500/20 text-orange-200 border-orange-400/30",
};

const readRoomRef = (): string => {
  const raw = new URLSearchParams(window.location.search).get("r");
  return raw?.trim() ?? "";
};

const fallbackSummary: JoinRoomSummary = {
  roomName: "",
  status: "expired",
  isShareable: false,
  downloadUrl: WEB_LINKS.download,
};

export const JoinPage: FC = () => {
  const { locale, t } = useLocale();
  const roomRef = useMemo(readRoomRef, []);
  const [summary, setSummary] = useState<JoinRoomSummary>(fallbackSummary);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(roomRef));
  const [deepLinkState, setDeepLinkState] = useState<DeepLinkUiState>("idle");
  const statusGuidance = summary.status === "recruiting" ? null : t(`join.guidance.${summary.status}`);
  const showRoomWarning = summary.status === "expired" || summary.status === "unavailable";

  const openInApp = useCallback(async (trigger: "auto" | "manual"): Promise<void> => {
    if (!roomRef) {
      setDeepLinkState("fallback");
      return;
    }

    logWebShareAnalytics("deep_link_attempted", {
      roomRef,
      trigger,
      phase: "start",
    });
    setDeepLinkState("trying");
    const result = await attemptOpenDeepLink(buildJoinDeepLink(roomRef));
    logWebShareAnalytics("deep_link_attempted", {
      roomRef,
      trigger,
      phase: "end",
      result,
    });
    setDeepLinkState(result);
  }, [roomRef]);

  useEffect(() => {
    if (!roomRef) {
      setSummary(fallbackSummary);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);

    void fetchJoinRoomSummary(roomRef, controller.signal).then((nextSummary) => {
      if (controller.signal.aborted) {
        return;
      }
      setSummary(nextSummary);
      setIsLoading(false);
    });

    return () => {
      controller.abort();
    };
  }, [roomRef]);

  useEffect(() => {
    logWebShareAnalytics("join_page_viewed", {
      roomRef,
      pathname: window.location.pathname,
    });
  }, [roomRef]);

  useEffect(() => {
    if (!roomRef) {
      return;
    }

    const sessionKey = `join:auto-attempted:${roomRef}`;
    if (window.sessionStorage.getItem(sessionKey) === "1") {
      return;
    }

    window.sessionStorage.setItem(sessionKey, "1");
    void openInApp("auto");
  }, [openInApp, roomRef]);

  const deepLinkMessage = deepLinkState === "idle" ? null : t(`join.launch.${deepLinkState}`);

  const formattedUpdatedAt = useMemo(() => {
    if (!summary.updatedAtIso) {
      return "";
    }

    const date = new Date(summary.updatedAtIso);
    if (Number.isNaN(date.getTime())) {
      return "";
    }

    return new Intl.DateTimeFormat(dateLocales[locale], {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  }, [locale, summary.updatedAtIso]);

  return (
    <div className="min-h-screen bg-[#111116] text-white selection:bg-cyan-500/30">
      <SiteHeader />
      <main className="mx-auto max-w-4xl space-y-8 px-6 py-10">
        <header className="rounded-3xl border border-white/10 bg-[#15151A] p-8 shadow-[0_20px_40px_rgba(0,0,0,0.35)]">
          <h1 className="mb-4 text-3xl font-black md:text-4xl">{t("join.heading")}</h1>
          <p className="text-sm/relaxed text-gray-300 md:text-base">{t("join.intro")}</p>
        </header>

        <section className="rounded-3xl border border-cyan-500/20 bg-[#101018] p-8 shadow-[0_0_35px_rgba(6,182,212,0.12)]">
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <h2 className="text-2xl font-bold">{t("join.details")}</h2>
            {!isLoading ? (
              <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusBadgeClasses[summary.status]}`}>
                {t(`join.status.${summary.status}`)}
              </span>
            ) : null}
          </div>

          {isLoading ? (
            <p className="inline-flex items-center gap-2 text-sm text-gray-300">
              <LoaderCircle size={16} className="animate-spin" />
              {t("join.loading")}
            </p>
          ) : showRoomWarning ? (
            <p role="alert" className="inline-flex items-start gap-2 text-sm text-gray-300">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" />
              {statusGuidance}
            </p>
          ) : (
            <div className="space-y-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-gray-400">{t("join.roomName")}</p>
                <p className="wrap-break-word text-xl font-bold">{summary.roomName || t("join.defaultRoomName")}</p>
              </div>
              {statusGuidance ? <p className="text-sm text-gray-300">{statusGuidance}</p> : null}
              {formattedUpdatedAt ? <p className="text-xs text-gray-500">{t("join.updatedAt", { date: formattedUpdatedAt })}</p> : null}
            </div>
          )}

          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            {roomRef ? (
              <button
                type="button"
                onClick={() => {
                  void openInApp("manual");
                }}
                disabled={deepLinkState === "trying"}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-6 py-3 font-bold text-black transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-cyan-700/50 disabled:text-gray-300"
              >
                {deepLinkState === "trying" ? <LoaderCircle size={18} className="shrink-0 animate-spin" /> : <AppWindow size={18} className="shrink-0" />}
                {t(deepLinkState === "fallback" ? "join.retry" : "join.openApp")}
              </button>
            ) : null}

            <a
              href={summary.downloadUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/5 px-6 py-3 font-semibold transition-colors hover:bg-white/10"
            >
              <Download size={18} className="shrink-0" />
              {t("join.download")}
            </a>
          </div>

          <p role="status" className={deepLinkMessage ? "mt-4 text-sm text-gray-300" : "sr-only"}>
            {deepLinkMessage}
          </p>
        </section>

        <footer className="text-center text-sm text-gray-500">
          <a href={WEB_RUNTIME.basePath} className="hover:text-cyan-300">
            {t("join.home")}
          </a>
          <span className="mx-3">|</span>
          <a href={WEB_LINKS.support} target="_blank" rel="noreferrer" className="hover:text-cyan-300">
            {t("common.support")}
          </a>
        </footer>
      </main>
    </div>
  );
};
