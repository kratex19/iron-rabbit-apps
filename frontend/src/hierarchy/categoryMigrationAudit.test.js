
import { runCategoryMigrationAudit } from "./categoryMigrationAudit";

describe("runCategoryMigrationAudit", () => {
  const makeLogger = () => ({
    info: jest.fn(),
    warn: jest.fn(),
  });

  test("uses the side-effect-free category-tree read and returns a clean summary", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([
        {
          id: "note-1",
          title: "Pencils",
          category_path: ["School Supplies", "Writing"],
        },
      ]),
      getCategoryTreeForAudit: jest.fn().mockResolvedValue({
        "School Supplies": {
          id: "main-1",
          name: "School Supplies",
          children: {
            Writing: {
              id: "level-1",
              name: "Writing",
              children: {},
            },
          },
        },
      }),
      // The old method is deliberately present so the test can prove
      // that the audit runner does not call it.
      getCategoryTree: jest.fn(),
      saveNote: jest.fn(),
      saveSettings: jest.fn(),
      saveCategoryTree: jest.fn(),
    };
    const logger = makeLogger();

    const result = await runCategoryMigrationAudit({ storage, logger });

    expect(storage.getAllNotes).toHaveBeenCalledTimes(1);
    expect(storage.getCategoryTreeForAudit).toHaveBeenCalledTimes(1);
    expect(storage.getCategoryTree).not.toHaveBeenCalled();
    expect(result.summary.readOnly).toBe(true);
    expect(result.summary.safeToProceed).toBe(true);
    expect(result.summary.notes.total).toBe(1);
    expect(result.summary.notes.withCategoryPath).toBe(1);
    expect(result.summary.notes.malformedCategoryPaths).toBe(0);
    expect(result.summary.tree.totalNodes).toBe(2);
    expect(result.summary.issues).toEqual([]);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();

    // No storage write method may be called by this audit runner.
    expect(storage.saveNote).not.toHaveBeenCalled();
    expect(storage.saveSettings).not.toHaveBeenCalled();
    expect(storage.saveCategoryTree).not.toHaveBeenCalled();
  });

  test("reports orphaned paths without attempting to repair them", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([
        {
          id: "note-orphan",
          title: "Unfiled record",
          category_path: ["Missing Category"],
        },
      ]),
      getCategoryTreeForAudit: jest.fn().mockResolvedValue({}),
      getCategoryTree: jest.fn(),
      saveNote: jest.fn(),
      saveSettings: jest.fn(),
      saveCategoryTree: jest.fn(),
    };
    const logger = makeLogger();

    const result = await runCategoryMigrationAudit({ storage, logger });

    expect(storage.getAllNotes).toHaveBeenCalledTimes(1);
    expect(storage.getCategoryTreeForAudit).toHaveBeenCalledTimes(1);
    expect(storage.getCategoryTree).not.toHaveBeenCalled();
    expect(result.summary.safeToProceed).toBe(false);
    expect(result.summary.notes.orphanedPaths).toBe(1);
    expect(result.summary.issues).toContain(
      "Some note category paths do not exist in the category tree."
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(storage.saveNote).not.toHaveBeenCalled();
    expect(storage.saveSettings).not.toHaveBeenCalled();
    expect(storage.saveCategoryTree).not.toHaveBeenCalled();
  });

  test("summarizes malformed modern paths as unresolved without legacy fallback", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([{
        id: "malformed-note",
        category: "Home",
        subcategory: "Garden",
        category_path: null,
      }]),
      getCategoryTreeForAudit: jest.fn().mockResolvedValue({
        Home: {
          id: "home",
          children: {
            Garden: { id: "garden", children: {} },
          },
        },
      }),
      saveNote: jest.fn(),
      saveSettings: jest.fn(),
      saveCategoryTree: jest.fn(),
    };
    const logger = makeLogger();

    const result = await runCategoryMigrationAudit({ storage, logger });

    expect(result.summary.safeToProceed).toBe(false);
    expect(result.summary.notes.withLegacyOnly).toBe(0);
    expect(result.summary.notes.withoutCategory).toBe(0);
    expect(result.summary.notes.malformedCategoryPaths).toBe(1);
    expect(result.summary.issues).toContain(
      "Some notes have malformed category_path values."
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(storage.saveNote).not.toHaveBeenCalled();
    expect(storage.saveSettings).not.toHaveBeenCalled();
    expect(storage.saveCategoryTree).not.toHaveBeenCalled();
  });

  test("rejects a storage adapter missing either required read method", async () => {
    await expect(
      runCategoryMigrationAudit({ storage: { getAllNotes: jest.fn() } })
    ).rejects.toThrow(
      "Category audit requires getAllNotes() and getCategoryTreeForAudit() read methods."
    );
  });

  test("propagates storage read errors without hiding them", async () => {
    const storage = {
      getAllNotes: jest.fn().mockRejectedValue(new Error("IndexedDB unavailable")),
      getCategoryTreeForAudit: jest.fn().mockResolvedValue({}),
      getCategoryTree: jest.fn(),
    };

    await expect(
      runCategoryMigrationAudit({
        storage,
        logger: makeLogger(),
      })
    ).rejects.toThrow("IndexedDB unavailable");
  });
});
