import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import MigrationGatedNotesApp from "./MigrationGatedNotesApp";

jest.mock("./components/GlobalFocusChip", () => function MockGlobalFocusChip() {\n  return <div data-testid="global-focus-chip" />;\n});\n\njest.mock("./NotesApp", () => function MockNotesApp() {
  return <div data-testid="notes-app">Notes application</div>;
});

describe("MigrationGatedNotesApp startup boundary", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test("does not mount NotesApp until the read-only gate allows startup", async () => {
    let resolveGate;
    const inspectGate = jest.fn(() => new Promise(resolve => {
      resolveGate = resolve;
    }));

    act(() => root.render(
      <MigrationGatedNotesApp inspectGate={inspectGate} />
    ));

    expect(container.querySelector('[data-testid="startup-checking"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="notes-app"]')).toBeNull();
    expect(inspectGate).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveGate({ outcome: "ALLOW_NORMAL_STARTUP" });
    });

    expect(container.querySelector('[data-testid="notes-app"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="startup-blocked"]')).toBeNull();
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
  ])("keeps NotesApp unmounted for %s", async outcome => {
    const inspectGate = jest.fn(async () => ({
      outcome,
      message: "Startup inspection requires attention.",
    }));

    await act(async () => {
      root.render(<MigrationGatedNotesApp inspectGate={inspectGate} />);
    });

    expect(container.querySelector('[data-testid="startup-blocked"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="notes-app"]')).toBeNull();
    expect(container.textContent).toContain("Startup inspection requires attention.");
  });

  test("fails closed if the gate dependency rejects", async () => {
    await act(async () => {
      root.render(
        <MigrationGatedNotesApp
          inspectGate={async () => { throw new Error("Storage unavailable"); }}
        />
      );
    });

    expect(container.querySelector('[data-testid="startup-blocked"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="notes-app"]')).toBeNull();
  });
});
