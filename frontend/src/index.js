import React from "react";
import ReactDOM from "react-dom/client";
import "@/index.css";
import "@/i18n";
import App from "@/App";
import AppErrorBoundary from "@/AppErrorBoundary";

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);

// Register Service Worker for PWA/offline support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .then((registration) => {
        console.log('SW registered:', registration.scope);

        // Force an update check on every page load, not just when the
        // browser's own 24-hour timer says it's due. Combined with the
        // network-first HTML strategy in the SW, this means a fresh
        // deploy propagates within one reload — even if the PWA tab
        // has been sitting idle for hours.
        try { registration.update(); } catch { /* offline is fine */ }

        // When a new worker is found, ask it to skip waiting so it activates immediately.
        registration.addEventListener('updatefound', () => {
          const nw = registration.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              // A new SW is waiting — activate it now
              nw.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });

        // Only check for updates on initial load and periodically, NOT on every visibility change
        // This prevents the app from reloading every time the user switches back to it
        // Update check happens:
        // 1. On page load (already done via registration.update() above)
        // 2. Every 2 hours while app is open (reduced from 30 min)
        setInterval(() => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => { /* offline is fine */ });
          }
        }, 2 * 60 * 60 * 1000); // Check every 2 hours instead of every 30 minutes
      })
      .catch((error) => {
        console.log('SW registration failed:', error);
      });

    // DISABLED: Auto-reload on service worker update was causing the app to close
    // when users switched between apps. Updates will now require manual refresh.
    // navigator.serviceWorker.addEventListener('controllerchange', () => {
    //   try {
    //     if (sessionStorage.getItem('sw-reloaded') === '1') return;
    //     sessionStorage.setItem('sw-reloaded', '1');
    //   } catch { /* sessionStorage disabled — skip auto-reload rather than risk loop */
    //     return;
    //   }
    //   window.location.reload();
    // });
  });
}


// Development-only entry point for the isolated native IndexedDB snapshot tests.
// This route is absent from production builds and does not initialize migration.
if (
  process.env.NODE_ENV === "development" &&
  new URLSearchParams(window.location.search).get("migrationSnapshotCaptureTest") === "1"
) {
  import("./storage/migrationSnapshotCaptureBrowserHarness").catch(error => {
    window.__IRON_RABBIT_MIGRATION_SNAPSHOT_BROWSER_TEST_ERROR__ = error?.message || String(error);
  });
}


// Development-only entry point for isolated native IndexedDB migration journal tests.
// This route is absent from production builds and does not initialize migration.
if (
  process.env.NODE_ENV === "development" &&
  new URLSearchParams(window.location.search).get("migrationOperationJournalTest") === "1"
) {
  import("./storage/migrationOperationJournalBrowserHarness").catch(error => {
    window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST_ERROR__ =
      error?.message || String(error);
  });
}


// Development-only entry point for the StorageService migration guard integration test.
// The browser test runs in a fresh Playwright context with its own IndexedDB partition.
// This route is absent from production builds and does not initialize migration.
if (
  process.env.NODE_ENV === "development" &&
  new URLSearchParams(window.location.search).get("migrationOperationJournalTest") === "1"
) {
  import("./storage/migrationStorageServiceGuardBrowserHarness").catch(error => {
    window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST_ERROR__ =
      error?.message || String(error);
  });
}
