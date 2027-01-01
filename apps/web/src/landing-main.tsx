import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LocaleProvider } from "./i18n/LocaleProvider";
import { LandingPage } from "./pages/Landing";
import "./styles.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root container not found.");
}

createRoot(container).render(
  <StrictMode>
    <LocaleProvider page="landing">
      <LandingPage />
    </LocaleProvider>
  </StrictMode>,
);
