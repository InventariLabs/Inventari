import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { catalogArrived, initI18n } from "./i18n/config";
import { showCatalogUnavailable } from "./i18n/catalogUnavailable";
import { dismissToastsOnLanguageChange } from "./i18n/dismissStaleToasts";
import Root from "./Root";
import { initWebVitals } from "./utils/webVitals";
import { watchSystemTheme } from "./store/themeStore";
import { installToastDefaults } from "./lib/toastDefaults";
import { unregisterLeftoverServiceWorkers } from "./lib/serviceWorkerCleanup";
import { installStaleChunkRecovery } from "./lib/staleChunk";
import { keepIosFromZoomingFields } from "./lib/iosFieldZoom";

// Installability comes from the manifest alone, so this build registers no
// service worker and keeps no cache. Any registration at this origin is a
// leftover from an earlier build; removing it drops that build's precache
// and navigation fallback, and the next open fetches the current document.
if ("serviceWorker" in navigator) {
  unregisterLeftoverServiceWorkers(navigator.serviceWorker);
}

initWebVitals();
keepIosFromZoomingFields();

// A deploy renames every hashed chunk; a tab that still holds the old names
// reloads once instead of showing the reader a TypeError.
installStaleChunkRecovery();

// An error stays on screen as long as it takes to read it. Installed here
// rather than at every call site, because it is a rule about the kind of
// message, not about any one of them.
installToastDefaults();

// Keeps the interface in step with `prefers-color-scheme` while the theme is
// left on "system" — the default.
watchSystemTheme();

// The translations arrive as chunks of their own now — one language instead
// of five — so the first render waits for them: rendering before they land is
// a screen of raw keys. A `.then` rather than a top-level await, which the
// browsers this builds for do not all have.
void initI18n().then((i18n) => {
  const root = document.getElementById("root")!;
  // No catalog at all: the application would speak in keys. The boot screen
  // says what happened instead and offers the reload that fetches them again.
  if (!catalogArrived()) {
    showCatalogUnavailable(root, i18n.language);
    return;
  }

  dismissToastsOnLanguageChange();

  // The page's one root. This module declares no component — the tree is
  // `Root` — so the dev server never runs it again in place: a hot update
  // that reaches it reloads the page instead.
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>,
  );
});
