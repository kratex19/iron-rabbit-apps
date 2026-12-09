import { runMigrationStartupCoordinator } from "./migrationStartupCoordinator";

describe("migration startup coordinator", () => {
  const allowed = { outcome: "ALLOW_NORMAL_STARTUP" };

  test("loads normal application data only after the gate allows startup", async () => {
    const events = [];
    const inspectGate = jest.fn(async () => {
      events.push("gate");
      return allowed;
    });
    const loadApplicationData = jest.fn(async () => {
      events.push("load");
      return { notes: [{ id: "note-1" }] };
    });

    const result = await runMigrationStartupCoordinator({
      inspectGate,
      loadApplicationData,
    });

    expect(events).toEqual(["gate", "load"]);
    expect(result).toEqual({
      status: "READY",
      gateResult: allowed,
      data: { notes: [{ id: "note-1" }] },
    });
    expect(inspectGate).toHaveBeenCalledTimes(1);
    expect(loadApplicationData).toHaveBeenCalledTimes(1);
  });

  test.each([
    "PREPARED_REQUIRES_CANCELLATION",
    "RECOVERY_REQUIRED",
    "RECOVERY_CONFLICT",
    "MIGRATION_BLOCKED",
    "INVALID_SNAPSHOT",
    "INVALID_JOURNAL",
    "STORAGE_UNAVAILABLE",
    "TRANSACTION_ABORTED",
  ])("blocks normal loading for gate outcome %s", async (outcome) => {
    const gateResult = { outcome, message: "Startup must remain held." };
    const loadApplicationData = jest.fn();

    const result = await runMigrationStartupCoordinator({
      inspectGate: async () => gateResult,
      loadApplicationData,
    });

    expect(result).toEqual({ status: "BLOCKED", gateResult });
    expect(loadApplicationData).not.toHaveBeenCalled();
  });

  test("fails closed when gate inspection throws", async () => {
    const loadApplicationData = jest.fn();

    const result = await runMigrationStartupCoordinator({
      inspectGate: async () => {
        throw new Error("IndexedDB unavailable");
      },
      loadApplicationData,
    });

    expect(result).toEqual({
      status: "BLOCKED",
      gateResult: {
        outcome: "STORAGE_UNAVAILABLE",
        message: "IndexedDB unavailable",
      },
    });
    expect(loadApplicationData).not.toHaveBeenCalled();
  });

  test("does not disguise an application data-loading failure as a gate block", async () => {
    const loadError = new Error("Application data read failed");

    await expect(runMigrationStartupCoordinator({
      inspectGate: async () => allowed,
      loadApplicationData: async () => {
        throw loadError;
      },
    })).rejects.toBe(loadError);
  });

  test("rejects missing coordinator dependencies", async () => {
    await expect(runMigrationStartupCoordinator({})).rejects.toThrow(
      "Migration startup coordinator requires gate inspection and application loading functions."
    );
  });
});
