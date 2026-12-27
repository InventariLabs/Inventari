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

// This build registers no service worker (the manifest alone makes it
// installable), so any registration here is left from an earlier build.
// Removing it drops that build's precache and navigation fallback; the next
// open fetches the current document.
if ("serviceWorker" in navigator) {
  unregisterLeftoverServiceWorkers(navigator.serviceWorker);
}

initWebVitals();

// A deploy renames every hashed chunk; a tab holding the old names reloads once
// instead of showing a TypeError.
installStaleChunkRecovery();

// An error stays on screen as long as it takes to read it, whichever call site
// shows it.
installToastDefaults();

// Follows `prefers-color-scheme` while the theme is "system", the default.
watchSystemTheme();

// Rendering before the translations land would show raw keys. A `.then`,
// because not every supported browser has top-level await.
void initI18n().then((i18n) => {
  const root = document.getElementById("root")!;
  // Without a catalog the application would show keys, so the boot screen says
  // what happened and offers a reload.
  if (!catalogArrived()) {
    showCatalogUnavailable(root, i18n.language);
    return;
  }

  dismissToastsOnLanguageChange();

  // The page's one root. This module must declare no component (the tree is
  // `Root`): the dev server would then run it again in place and create a
  // second root.
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>,
  );
});
