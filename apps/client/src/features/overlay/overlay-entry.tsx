import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { subscribeToOverlay } from "./overlay-feed";
import { OverlayView } from "./overlay-panel";
import type { OverlaySnapshot } from "./overlay-snapshot";
import "../event/event-board.css";
import "./overlay-panel.css";
import "./overlay-board.css";

const params = new URLSearchParams(window.location.search);

function Overlay() {
  const [snapshot, setSnapshot] = useState<OverlaySnapshot | null>(null);
  useEffect(() => {
    let connected = false;
    return subscribeToOverlay(snapshot => {
      if (snapshot && !connected) cacheOverlayShell();
      connected = snapshot !== null;
      setSnapshot(snapshot);
    });
  }, []);
  return <OverlayView snapshot={snapshot} options={params} />;
}

createRoot(document.getElementById("overlay")!).render(<Overlay />);

// Loopback is a secure context. A cached page can open before the local listener
// returns, and the EventSource will reconnect independently of this registration.
function cacheOverlayShell() {
  void navigator.serviceWorker?.register("/overlay-worker.js", {
    scope: "/overlay",
    updateViaCache: "none",
  }).then(registration => registration.update()).catch(() => undefined);
}
