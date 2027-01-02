import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { applyLocale } from "../../i18n";
import { browserLanguage, isLocale, resolveLocale } from "../../i18n/locale";
import { subscribeToOverlay } from "./overlay-feed";
import { isOverlayLite } from "./overlay-layout";
import { OverlayView } from "./overlay-panel";
import type { OverlaySnapshot } from "./overlay-snapshot";
import "../event/event-board.css";
import "./overlay-panel.css";
import "./overlay-board.css";
import "../../i18n/typography.css";

const params = new URLSearchParams(window.location.search);
const lite = isOverlayLite(params);

function Overlay() {
  const [snapshot, setSnapshot] = useState<OverlaySnapshot | null>(null);
  useEffect(() => {
    let connected = false;
    return subscribeToOverlay(snapshot => {
      if (isLocale(snapshot?.locale)) applyLocale(snapshot.locale);
      if (snapshot && !connected) cacheOverlayShell();
      connected = snapshot !== null;
      setSnapshot(snapshot);
    }, { lite });
  }, []);
  return <OverlayView snapshot={snapshot} options={params} />;
}

applyLocale(resolveLocale("auto", browserLanguage()));
const root = document.getElementById("overlay")!;
if (lite) root.dataset.lite = "true";
createRoot(root).render(<Overlay />);

// Loopback is a secure context. A cached page can open before the local listener
// returns, and the EventSource will reconnect independently of this registration.
function cacheOverlayShell() {
  void navigator.serviceWorker?.register("/overlay-worker.js", {
    scope: "/overlay",
    updateViaCache: "none",
  }).then(registration => registration.update()).catch(() => undefined);
}
