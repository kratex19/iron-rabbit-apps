import localforage from "localforage";

let StorageService;

beforeAll(async () => {
  await localforage.setDriver(localforage.LOCALSTORAGE);
  StorageService = require("./storageService").default;
});

beforeEach(async () => {
  jest.spyOn(StorageService, "inspectMigrationStartupGate").mockResolvedValue({
    outcome: "ALLOW_NORMAL_STARTUP",
  });
  await StorageService.clearAllData();
});

afterEach(() => {
  jest.restoreAllMocks();
});

function activeJournalMarker() {
  return {
    schema: "test-active-migration-marker",
    operation_id: "migration-operation-in-progress",
    state: "RECOVERY_REQUIRED",
  };
}

describe("migration gate protects destructive storage operations", () => {
  test("Clear All Data refuses before clearing any store when migration recovery is required", async () => {
    const note = {
      id: "protected-clear-note",
      title: "Keep this note",
      content: "Do not clear while migration recovery is pending.",
    };
    const settings = { theme: "dark", marker: "keep-settings" };
    const hierarchy = {
      version: 1,
      hierarchy: { version: 1, root_ids: [] },
      trash: [],
    };
    const journal = activeJournalMarker();

    await StorageService.saveNote(note);
    await StorageService.saveSettings(settings);
    await StorageService.saveHierarchyData(hierarchy);
    await StorageService.setMetadata("migration_operation:active", journal);

    StorageService.inspectMigrationStartupGate.mockResolvedValue({
      outcome: "RECOVERY_REQUIRED",
      message: "A migration operation requires recovery.",
    });

    await expect(StorageService.clearAllData()).rejects.toMatchObject({
      code: "MIGRATION_STARTUP_BLOCKED",
      outcome: "RECOVERY_REQUIRED",
    });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
    await expect(StorageService.getSettings()).resolves.toMatchObject(settings);
    await expect(StorageService.getHierarchyData()).resolves.toEqual(hierarchy);
    await expect(StorageService.getMetadata("migration_operation:active")).resolves.toEqual(journal);
  });

  test("replace backup import refuses before clearing or restoring any records", async () => {
    const existingNote = {
      id: "protected-replace-note",
      title: "Existing local note",
      content: "This must survive a blocked restore.",
    };
    const journal = activeJournalMarker();
    await StorageService.saveNote(existingNote);
    await StorageService.setMetadata("migration_operation:active", journal);

    StorageService.inspectMigrationStartupGate.mockResolvedValue({
      outcome: "PREPARED_REQUIRES_CANCELLATION",
      message: "A prepared migration must be cancelled first.",
    });

    const incoming = {
      app: "Iron Rabbit",
      data: {
        notes: [{ id: "incoming-replace-note", title: "Backup note" }],
        templates: [],
        files: {},
        settings: { marker: "incoming-settings" },
      },
    };

    await expect(StorageService.importAllData(incoming, "replace")).rejects.toMatchObject({
      code: "MIGRATION_STARTUP_BLOCKED",
      outcome: "PREPARED_REQUIRES_CANCELLATION",
    });

    await expect(StorageService.getNote(existingNote.id)).resolves.toEqual(existingNote);
    await expect(StorageService.getNote("incoming-replace-note")).resolves.toBeNull();
    await expect(StorageService.getMetadata("migration_operation:active")).resolves.toEqual(journal);
  });

  test("merge backup import refuses before writing incoming records", async () => {
    const journal = activeJournalMarker();
    await StorageService.setMetadata("migration_operation:active", journal);

    StorageService.inspectMigrationStartupGate.mockResolvedValue({
      outcome: "MIGRATION_BLOCKED",
      message: "Migration is blocked.",
    });

    const incoming = {
      app: "Iron Rabbit",
      data: {
        notes: [{ id: "incoming-merge-note", title: "Backup note" }],
        templates: [],
        files: {},
        settings: { marker: "incoming-settings" },
      },
    };

    await expect(StorageService.importAllData(incoming, "merge")).rejects.toMatchObject({
      code: "MIGRATION_STARTUP_BLOCKED",
      outcome: "MIGRATION_BLOCKED",
    });

    await expect(StorageService.getNote("incoming-merge-note")).resolves.toBeNull();
    await expect(StorageService.getSettings()).resolves.not.toMatchObject({
      marker: "incoming-settings",
    });
    await expect(StorageService.getMetadata("migration_operation:active")).resolves.toEqual(journal);
  });

  test("fails closed when the migration gate cannot inspect storage", async () => {
    const note = { id: "gate-unavailable-note", title: "Keep this note" };
    await StorageService.saveNote(note);

    StorageService.inspectMigrationStartupGate.mockResolvedValue({
      outcome: "STORAGE_UNAVAILABLE",
      message: "IndexedDB is unavailable.",
    });

    await expect(StorageService.clearAllData()).rejects.toMatchObject({
      code: "MIGRATION_STARTUP_BLOCKED",
      outcome: "STORAGE_UNAVAILABLE",
    });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
  });

  test("fails closed when migration gate inspection rejects unexpectedly", async () => {
    const note = { id: "gate-rejected-note", title: "Keep this note" };
    await StorageService.saveNote(note);

    StorageService.inspectMigrationStartupGate.mockRejectedValue(
      new Error("Unexpected IndexedDB inspection failure.")
    );

    await expect(StorageService.importAllData({
      app: "Iron Rabbit",
      data: {
        notes: [{ id: "rejected-gate-incoming-note", title: "Do not import" }],
        templates: [],
        files: {},
      },
    }, "replace")).rejects.toMatchObject({
      code: "MIGRATION_STARTUP_BLOCKED",
      outcome: "STORAGE_UNAVAILABLE",
    });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
    await expect(StorageService.getNote("rejected-gate-incoming-note")).resolves.toBeNull();
  });
});
