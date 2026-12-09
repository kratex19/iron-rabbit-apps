import React, { useEffect, useState } from "react";
import NotesApp from "./NotesApp";
import GlobalFocusChip from "./components/GlobalFocusChip";
import { StorageService } from "./storage/storageService";
import { runMigrationStartupCoordinator } from "./storage/migrationStartupCoordinator";

const inspectStoredMigrationGate = () => StorageService.inspectMigrationStartupGate();

function getBlockedMessage(gateResult) {
  if (gateResult?.message) return gateResult.message;

  switch (gateResult?.outcome) {
    case "PREPARED_REQUIRES_CANCELLATION":
      return "A previously prepared migration must be safely cancelled before normal startup can continue.";
    case "RECOVERY_REQUIRED":
      return "A previous migration needs recovery before normal startup can continue.";
    case "RECOVERY_CONFLICT":
      return "A migration recovery conflict was detected. Your notes are being protected from further changes.";
    case "INVALID_SNAPSHOT":
      return "The saved migration snapshot could not be verified.";
    case "INVALID_JOURNAL":
      return "The migration history could not be verified.";
    case "STORAGE_UNAVAILABLE":
      return "The required local storage is unavailable.";
    case "TRANSACTION_ABORTED":
      return "The migration status check did not complete safely.";
    default:
      return "The migration status requires attention before normal startup can continue.";
  }
}

/**
 * App-level boundary: NotesApp (and its startup migrations/effects) is not
 * mounted until the read-only migration gate explicitly allows normal startup.
 * This boundary does not attempt cancellation or recovery.
 */
export default function MigrationGatedNotesApp({
  inspectGate = inspectStoredMigrationGate,
}) {
  const [startup, setStartup] = useState({ status: "CHECKING" });

  useEffect(() => {
    let mounted = true;

    runMigrationStartupCoordinator({
      inspectGate,
      // The coordinator's load phase is an explicit boundary marker. NotesApp
      // performs its existing data loading only after this component mounts.
      loadApplicationData: async () => true,
    }).then(result => {
      if (mounted) setStartup(result);
    }).catch(error => {
      if (mounted) {
        setStartup({
          status: "BLOCKED",
          gateResult: {
            outcome: "STORAGE_UNAVAILABLE",
            message: error?.message || "Startup inspection failed.",
          },
        });
      }
    });

    return () => {
      mounted = false;
    };
  }, [inspectGate]);

  if (startup.status === "CHECKING") {
    return (
      <main
        data-testid="startup-checking"
        role="status"
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#020617",
          color: "#cbd5e1",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        Checking local data safety…
      </main>
    );
  }

  if (startup.status !== "READY") {
    const gateResult = startup.gateResult;
    return (
      <main
        data-testid="startup-blocked"
        role="alert"
        style={{
          minHeight: "100vh",
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "2rem",
          background: "#020617",
          color: "#e2e8f0",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <section style={{ width: "100%", maxWidth: "38rem" }}>
          <h1 style={{ fontSize: "1.5rem", marginBottom: "1rem" }}>
            Iron Rabbit startup is paused
          </h1>
          <p style={{ lineHeight: 1.6, marginBottom: "1rem" }}>
            {getBlockedMessage(gateResult)}
          </p>
          <p style={{ color: "#94a3b8", lineHeight: 1.6 }}>
            The startup safety check is read-only. It has not changed your stored notes.
            Keep this data intact; do not clear app storage or reinstall while startup is paused.
          </p>
          <p style={{ color: "#64748b", fontSize: "0.8rem", marginTop: "1.5rem" }}>
            Status: {gateResult?.outcome || "INVALID_JOURNAL"}
          </p>
        </section>
      </main>
    );
  }

  return (
    <>
      <GlobalFocusChip />
      <NotesApp />
    </>
  );
}
