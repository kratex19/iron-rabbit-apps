import { MIGRATION_STARTUP_GATE_OUTCOMES } from "./migrationStartupGate";

const BLOCKED_OUTCOMES = new Set(
  Object.values(MIGRATION_STARTUP_GATE_OUTCOMES).filter(
    outcome => outcome !== MIGRATION_STARTUP_GATE_OUTCOMES.ALLOW_NORMAL_STARTUP
  )
);

/**
 * Enforces the ordering boundary between migration-journal inspection and
 * normal application data loading. This is deliberately framework-agnostic:
 * the app shell owns rendering the blocked state and deciding when it is safe
 * to mount the normal application.
 *
 * This coordinator is read-only. It never cancels, recovers, or mutates data.
 */
export async function runMigrationStartupCoordinator({
  inspectGate,
  loadApplicationData,
}) {
  if (typeof inspectGate !== "function" || typeof loadApplicationData !== "function") {
    throw new Error(
      "Migration startup coordinator requires gate inspection and application loading functions."
    );
  }

  let gateResult;
  try {
    gateResult = await inspectGate();
  } catch (error) {
    gateResult = {
      outcome: MIGRATION_STARTUP_GATE_OUTCOMES.STORAGE_UNAVAILABLE,
      message: error?.message || "Migration startup inspection failed.",
    };
  }

  if (
    !gateResult ||
    gateResult.outcome !== MIGRATION_STARTUP_GATE_OUTCOMES.ALLOW_NORMAL_STARTUP ||
    BLOCKED_OUTCOMES.has(gateResult.outcome)
  ) {
    return {
      status: "BLOCKED",
      gateResult: gateResult || {
        outcome: MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
        message: "Migration startup inspection returned no valid result.",
      },
    };
  }

  const data = await loadApplicationData();
  return {
    status: "READY",
    gateResult,
    data,
  };
}

export default runMigrationStartupCoordinator;
