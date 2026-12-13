// Exercise the real localforage API with its localStorage driver provided by the Jest browser environment. This keeps
// the tests isolated from browser storage while testing the actual service.
import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
  getHierarchyDisplayLabel,
} from "../hierarchy/hierarchyModel";

const localforage = jest.requireActual("localforage");
let StorageService;

beforeAll(async () => {
  await localforage.setDriver(localforage.LOCALSTORAGE);
  StorageService = require("./storageService").default;
});

beforeEach(async () => {
  await StorageService.clearAllData();
});

describe("atomic category-scoped note lifecycle storage", () => {
  test("moves to Uncategorized atomically or fails closed without changing fallback storage", async () => {
    const note = {
      id: "note-uncategorize-scope",
      title: "Preserve note data",
      content: "Preserve note content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      ui_brightness: { text: 0.6, bg: 0.2 },
    };
    await StorageService.saveNote(note);

    await expect(StorageService.moveNoteToUncategorizedIfCategoryMatches(
      note.id,
      ["Home", "School"],
      "2026-12-02T12:00:00.000Z",
    )).rejects.toMatchObject({ code: "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE" });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
  });

  test("atomic settings updates fail closed on the configured fallback driver", async () => {
    const original = {
      theme: "dark",
      pinned_categories: ["Home"],
      custom_packs: ["Camping"],
    };
    await StorageService.saveSettings(original);

    await expect(StorageService.updateSettingsAtomically((current) => ({
      ...current,
      pinned_categories: [],
    }))).rejects.toMatchObject({ code: "ATOMIC_SETTINGS_UNAVAILABLE" });

    await expect(StorageService.getSettings()).resolves.toMatchObject(original);
  });

  test("atomic lifecycle Undo fails closed on the configured fallback driver", async () => {
    const note = {
      id: "note-lifecycle-undo-fallback",
      title: "Keep this note",
      archived_at: "archive-time",
      deleted_at: null,
    };
    await StorageService.saveNote(note);
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: { archived_at: "archive-time", deleted_at: null },
    };

    await expect(StorageService.restoreNoteLifecycleIfUnchanged(
      note.id,
      previous,
    )).rejects.toMatchObject({ code: "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE" });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
  });

  test("atomic category Undo fails closed on the configured fallback driver", async () => {
    const note = {
      id: "note-undo-fallback",
      title: "Do not change this note",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "after-move",
    };
    await StorageService.saveNote(note);

    await expect(StorageService.restoreNoteCategoryForUndo(
      note.id,
      { category: "Home", subcategory: "School", category_path: ["Home", "School"] },
      "undo-time",
    )).rejects.toMatchObject({ code: "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE" });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
  });

  test("conditional category rollback fails closed on the configured fallback driver", async () => {
    const note = {
      id: "note-rollback-fallback",
      title: "Do not change this note",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "operation-time",
    };
    await StorageService.saveNote(note);

    await expect(StorageService.restoreNoteCategoryIfUnchanged(
      note.id,
      { category: "Home", subcategory: "School", category_path: ["Home", "School"] },
      { hadUpdatedAt: true, updatedAt: "before-operation" },
      "operation-time",
    )).rejects.toMatchObject({ code: "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE" });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
  });

  test("transitions in IndexedDB or fails closed without changing fallback storage", async () => {
    const note = {
      id: "note-category-scope",
      title: "Preserve note data",
      content: "Preserve note content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      archived_at: null,
      deleted_at: null,
      ui_brightness: { text: 0.8, bg: 0.3 },
    };
    await StorageService.saveNote(note);

    await expect(StorageService.transitionNoteLifecycleIfCategoryMatches(
      note.id,
      ["Home", "School"],
      "archive",
    )).rejects.toMatchObject({ code: "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE" });

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
  });
});

function makeValidHierarchyRecord(name, id) {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name,
    id,
  });
  return { version: 1, hierarchy, trash: [] };
}

describe("ID-based hierarchy storage", () => {
  test("stores active hierarchy and Trash together as one record", async () => {
    const record = {
      version: 1,
      hierarchy: { version: 1, root_ids: ["m-1"], nodes: { "m-1": { id: "m-1" } } },
      trash: [{ root_id: "m-2", nodes: { "m-2": { id: "m-2" } } }],
    };

    await expect(StorageService.saveHierarchyData(record)).resolves.toBe(record);
    await expect(StorageService.getHierarchyData()).resolves.toEqual(record);
  });

  test("creates a Main Category through the serialized hierarchy storage API", async () => {
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy: createEmptyHierarchy(),
      trash: [],
      retainedMetadata: { source: "create-test" },
    });

    const result = await StorageService.createSavedHierarchyNode({
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });

    expect(result).toMatchObject({
      nodeId: "main-school",
      parentId: null,
      position: 0,
    });
    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.root_ids).toEqual(["main-school"]);
    expect(saved.hierarchy.nodes["main-school"]).toMatchObject({
      id: "main-school",
      type: T.MAIN,
      name: "School Supplies",
      accordion_open: false,
    });
    expect(saved.retainedMetadata).toEqual({ source: "create-test" });
  });

  test("inserts an empty Subcategory beneath a Level and preserves reviewed target paths", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main-school",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "writing",
      id: "pencils",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      retainedMetadata: { source: "subcategory-insertion-test" },
      note_associations: {
        version: 1,
        by_note_id: {
          "note-pencils": {
            hierarchy_node_id: "pencils",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-pencils",
            reviewed_path: ["School Supplies", "Writing", "Pencils"],
            reviewed_target_path: ["School Supplies", "Writing", "Pencils"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(record);

    const result = await StorageService.createSavedHierarchyNode({
      type: T.SUBCATEGORY,
      name: "Writing Tools",
      parentId: "writing",
      id: "writing-tools",
    }, JSON.stringify(hierarchy));

    expect(result).toMatchObject({
      nodeId: "writing-tools",
      parentId: "writing",
      position: 0,
    });
    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.writing.children_ids).toEqual(["writing-tools", "pencils"]);
    expect(saved.hierarchy.nodes["writing-tools"].children_ids).toEqual([]);
    expect(saved.hierarchy.nodes.pencils.parent_id).toBe("writing");
    expect(saved.note_associations.by_note_id["note-pencils"].reviewed_path)
      .toEqual(["School Supplies", "Writing", "Pencils"]);
    expect(saved.note_associations.by_note_id["note-pencils"].reviewed_target_path)
      .toEqual(["School Supplies", "Writing", "Pencils"]);
    expect(saved.retainedMetadata).toEqual(record.retainedMetadata);
    expect(saved.trash).toEqual([]);
  });

  test("inserts a Subcategory through storage without changing an existing L1-L5 descendant chain", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main-school",
      id: "level-1",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "level-1",
      id: "level-2",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "#2 Lead",
      parentId: "level-2",
      id: "level-3",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Yellow",
      parentId: "level-3",
      id: "level-4",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Ticonderoga",
      parentId: "level-4",
      id: "level-5",
    });

    const originalNodeIds = Object.keys(hierarchy.nodes).sort();
    const originalDescendants = {
      level3: hierarchy.nodes["level-3"],
      level4: hierarchy.nodes["level-4"],
      level5: hierarchy.nodes["level-5"],
    };
    const record = {
      version: 1,
      hierarchy,
      trash: [{
        root_id: "trashed-branch",
        original_parent_id: "level-2",
        original_position: 1,
        trashed_at: "2026-12-13T15:00:00.000Z",
        nodes: {
          "trashed-branch": {
            id: "trashed-branch",
            type: T.BRANCH,
            name: "Archived Branch",
            parent_id: "level-2",
            children_ids: [],
          },
        },
      }],
      retainedMetadata: {
        source: "deep-subcategory-storage-regression",
        preserved: ["keep", "all", "metadata"],
      },
      note_associations: {
        version: 1,
        by_note_id: {
          "note-level-3": {
            hierarchy_node_id: "level-3",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-level-3",
            reviewed_path: ["School Supplies", "Writing", "Pencils", "#2 Lead"],
            reviewed_target_path: ["School Supplies", "Writing", "Pencils", "#2 Lead"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(record);

    const result = await StorageService.createSavedHierarchyNode({
      type: T.SUBCATEGORY,
      name: "Standard Pencils",
      parentId: "level-2",
      id: "subcategory-standard-pencils",
    }, JSON.stringify(hierarchy));

    expect(result).toMatchObject({
      nodeId: "subcategory-standard-pencils",
      parentId: "level-2",
      position: 0,
    });

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes["level-2"].children_ids).toEqual([
      "subcategory-standard-pencils",
      "level-3",
    ]);
    expect(saved.hierarchy.nodes["subcategory-standard-pencils"]).toMatchObject({
      id: "subcategory-standard-pencils",
      type: T.SUBCATEGORY,
      parent_id: "level-2",
      children_ids: [],
    });

    expect(saved.hierarchy.nodes["level-3"]).toEqual({
      ...originalDescendants.level3,
      position: 1,
    });
    expect(saved.hierarchy.nodes["level-4"]).toEqual(originalDescendants.level4);
    expect(saved.hierarchy.nodes["level-5"]).toEqual(originalDescendants.level5);
    expect(saved.hierarchy.nodes["level-3"].parent_id).toBe("level-2");
    expect(saved.hierarchy.nodes["level-4"].parent_id).toBe("level-3");
    expect(saved.hierarchy.nodes["level-5"].parent_id).toBe("level-4");

    expect(getHierarchyDisplayLabel(saved.hierarchy, "level-3")).toBe("L3");
    expect(getHierarchyDisplayLabel(saved.hierarchy, "level-4")).toBe("L4");
    expect(getHierarchyDisplayLabel(saved.hierarchy, "level-5")).toBe("L5");
    expect(Object.keys(saved.hierarchy.nodes).sort()).toEqual(
      [...originalNodeIds, "subcategory-standard-pencils"].sort()
    );

    expect(saved.note_associations).toEqual(record.note_associations);
    expect(saved.retainedMetadata).toEqual(record.retainedMetadata);
    expect(saved.trash).toEqual(record.trash);
  });

  test("renames a permanent-ID node and refreshes reviewed target paths without changing provenance", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main-school",
      id: "writing",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "writing",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-writing",
            reviewed_path: ["School Supplies", "Writing"],
            reviewed_target_path: ["School Supplies", "Writing"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(record);

    const result = await StorageService.renameSavedHierarchyNode(
      "main-school",
      "School & Office Supplies",
      JSON.stringify(hierarchy)
    );

    expect(result).toMatchObject({
      nodeId: "main-school",
      name: "School & Office Supplies",
    });
    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes["main-school"].id).toBe("main-school");
    expect(saved.hierarchy.nodes["main-school"].name).toBe("School & Office Supplies");
    expect(saved.note_associations.by_note_id["note-writing"].reviewed_path)
      .toEqual(["School Supplies", "Writing"]);
    expect(saved.note_associations.by_note_id["note-writing"].reviewed_target_path)
      .toEqual(["School & Office Supplies", "Writing"]);
  });

  test("rejects stale create and rename snapshots without writing or notifying", async () => {
    const record = makeValidHierarchyRecord("Current", "main-current");
    await StorageService.saveHierarchyData(record);
    const before = await StorageService.getHierarchyData();
    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      await expect(StorageService.createSavedHierarchyNode({
        type: T.MAIN,
        name: "Stale Create",
        id: "stale-create",
      }, JSON.stringify({ root_ids: [] }))).rejects.toMatchObject({
        code: "STALE_HIERARCHY_SNAPSHOT",
      });
      await expect(StorageService.renameSavedHierarchyNode(
        "main-current",
        "Stale Rename",
        JSON.stringify({ root_ids: [] })
      )).rejects.toMatchObject({
        code: "STALE_HIERARCHY_SNAPSHOT",
      });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }
    await expect(StorageService.getHierarchyData()).resolves.toEqual(before);
  });

  test("reviewed association save fails closed without IndexedDB and leaves storage unchanged", async () => {
    const hierarchy = createEmptyHierarchy();
    const withMain = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });
    const record = {
      version: 1,
      hierarchy: withMain,
      trash: [],
      retainedMetadata: { source: "storage-test" },
      note_associations: {
        version: 1,
        by_note_id: {},
      },
    };
    await StorageService.saveHierarchyData(record);
    const before = await StorageService.getHierarchyData();

    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{
        note_id: "note-school",
        path: ["School Supplies"],
        note_updated_at: null,
        archived: false,
        trashed: false,
        legacy_node_id: "legacy-school",
        proposed_hierarchy_node_id: "main-school",
        approved_type: T.MAIN,
        reviewed_target_path: ["School Supplies"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      await expect(
        StorageService.saveReviewedNoteHierarchyAssociations(proposal)
      ).rejects.toMatchObject({ code: "ATOMIC_ASSOCIATION_SAVE_UNAVAILABLE" });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }

    await expect(StorageService.getHierarchyData()).resolves.toEqual(before);
    expect(record.note_associations.by_note_id).toEqual({});
    expect(proposal.storage_written).toBe(false);
  });

  test("permanent-ID note reassignment fails closed on fallback storage", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Work",
      id: "node-work",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "node-personal",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-reassign-fallback": {
            hierarchy_node_id: "node-work",
            approved_type: T.MAIN,
            legacy_node_id: "legacy-work",
            reviewed_path: ["Work"],
            reviewed_target_path: ["Work"],
            reviewed: true,
          },
        },
      },
    };
    const note = {
      id: "note-reassign-fallback",
      title: "Do not alter legacy fields",
      category: "Work",
      subcategory: "",
      category_path: ["Work"],
      updated_at: "2026-12-02T10:00:00.000Z",
    };
    await StorageService.saveHierarchyData(record);
    await StorageService.saveNote(note);
    const beforeHierarchy = await StorageService.getHierarchyData();

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      await expect(StorageService.reassignNoteToSavedHierarchyNode({
        noteId: note.id,
        targetNodeId: "node-personal",
        expectedCurrentNodeId: "node-work",
        expectedNoteUpdatedAt: note.updated_at,
      })).rejects.toMatchObject({
        code: "ATOMIC_NOTE_REASSIGNMENT_UNAVAILABLE",
      });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }

    await expect(StorageService.getNote(note.id)).resolves.toEqual(note);
    await expect(StorageService.getHierarchyData()).resolves.toEqual(beforeHierarchy);
  });

  test("invalid reviewed association proposal leaves persisted hierarchy data unchanged", async () => {
    const record = makeValidHierarchyRecord("School Supplies", "main-school");
    await StorageService.saveHierarchyData(record);
    const before = await StorageService.getHierarchyData();

    await expect(StorageService.saveReviewedNoteHierarchyAssociations({
      read_only: true,
      notes_modified: false,
      storage_written: true,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [],
    })).rejects.toMatchObject({ code: "INVALID_ASSOCIATION_REVIEW_PROPOSAL" });

    await expect(StorageService.getHierarchyData()).resolves.toEqual(before);
  });

  test("does not notify or persist when the hierarchy Trash write fails, and the mutation queue recovers", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
    };
    await StorageService.saveHierarchyData(record);

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    const originalSetItem = Storage.prototype.setItem;
    const failedWrite = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
      if (String(key).endsWith("/hierarchy/hierarchy_data")) {
        throw new Error("Simulated hierarchy persistence failure");
      }
      return originalSetItem.call(this, key, value);
    });

    try {
      await expect(StorageService.trashSavedHierarchyNode("writing"))
        .rejects.toThrow("Simulated hierarchy persistence failure");
      expect(failedWrite).toHaveBeenCalledTimes(1);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      failedWrite.mockRestore();
    }

    try {
      await expect(StorageService.getHierarchyData()).resolves.toEqual(record);
      await expect(StorageService.setSavedHierarchyPinnedState("writing", true))
        .resolves.toMatchObject({ nodeId: "writing", pinned: true });
      expect(listener).toHaveBeenCalledTimes(1);
      await expect(StorageService.getHierarchyData()).resolves.toMatchObject({
        hierarchy: {
          nodes: {
            writing: { pinned: true },
          },
        },
        trash: [],
      });
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }
  });

  test("Trash and Undo persist the complete permanent-ID record and notify readers once", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "writing",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-writing",
            reviewed_path: ["School Supplies", "Writing"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(record);

    const trashListener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", trashListener);
    let trashed;
    try {
      trashed = await StorageService.trashSavedHierarchyNode("writing");
      expect(trashListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", trashListener);
    }

    const afterTrash = await StorageService.getHierarchyData();
    expect(afterTrash.hierarchy.nodes.writing).toBeUndefined();
    expect(afterTrash.trash).toHaveLength(1);
    expect(afterTrash.trash[0].note_associations.by_note_id["note-writing"])
      .toEqual(record.note_associations.by_note_id["note-writing"]);
    expect(afterTrash.note_associations.by_note_id).toEqual({});
    expect(trashed.removedNoteIds).toEqual(["note-writing"]);

    const undoListener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", undoListener);
    try {
      const restored = await StorageService.restoreSavedHierarchyTrashEntry(0);
      expect(undoListener).toHaveBeenCalledTimes(1);
      expect(restored.restoredRootId).toBe("writing");
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", undoListener);
    }

    await expect(StorageService.getHierarchyData()).resolves.toEqual(record);
  });

  test("does not restore or notify when the hierarchy Undo write fails, and the mutation queue recovers", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });
    await StorageService.trashSavedHierarchyNode("writing");
    const trashedRecord = await StorageService.getHierarchyData();

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    const originalSetItem = Storage.prototype.setItem;
    const failedWrite = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
      if (String(key).endsWith("/hierarchy/hierarchy_data")) {
        throw new Error("Simulated hierarchy Undo persistence failure");
      }
      return originalSetItem.call(this, key, value);
    });

    try {
      await expect(StorageService.restoreSavedHierarchyTrashEntry(0))
        .rejects.toThrow("Simulated hierarchy Undo persistence failure");
      expect(failedWrite).toHaveBeenCalledTimes(1);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      failedWrite.mockRestore();
    }

    try {
      await expect(StorageService.getHierarchyData()).resolves.toEqual(trashedRecord);
      await expect(StorageService.setSavedHierarchyPinnedState("main", true))
        .resolves.toMatchObject({ nodeId: "main", pinned: true });
      expect(listener).toHaveBeenCalledTimes(1);
      await expect(StorageService.getHierarchyData()).resolves.toMatchObject({
        hierarchy: {
          nodes: {
            main: { pinned: true },
          },
        },
        trash: trashedRecord.trash,
      });
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }
  });

  test("an association conflict prevents the storage Undo write", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "writing",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-writing",
            reviewed_path: ["School Supplies", "Writing"],
            reviewed: true,
          },
        },
      },
    });

    await StorageService.trashSavedHierarchyNode("writing");
    const trashedRecord = await StorageService.getHierarchyData();
    const changedRecord = {
      ...trashedRecord,
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "personal",
            approved_type: T.MAIN,
            legacy_node_id: "legacy-personal",
            reviewed_path: ["Personal"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(changedRecord);

    const beforeUndo = await StorageService.getHierarchyData();
    await expect(StorageService.restoreSavedHierarchyTrashEntry(0))
      .rejects.toMatchObject({ code: "NOTE_ASSOCIATION_RESTORE_CONFLICT" });
    await expect(StorageService.getHierarchyData()).resolves.toEqual(beforeUndo);
  });

  test("persists accordion state for a permanent-ID Main Category", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      const result = await StorageService.setSavedHierarchyAccordionState("main", true);
      expect(result).toMatchObject({ nodeId: "main", accordion_open: true });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.main.accordion_open).toBe(true);
    expect(saved.hierarchy.nodes.writing.accordion_open).toBe(false);

    await expect(StorageService.setSavedHierarchyAccordionState("writing", true))
      .rejects.toMatchObject({ code: "HIERARCHY_NODE_NOT_ACCORDION" });
  });

  test("persists pin and unpin state by permanent ID and notifies hierarchy readers", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      const pinned = await StorageService.setSavedHierarchyPinnedState("writing", true);
      expect(pinned).toMatchObject({ nodeId: "writing", pinned: true });
      expect(listener).toHaveBeenCalledTimes(1);

      const unpinned = await StorageService.setSavedHierarchyPinnedState("writing", false);
      expect(unpinned).toMatchObject({ nodeId: "writing", pinned: false });
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.writing.pinned).toBe(false);
    expect(saved.hierarchy.nodes.main.children_ids).toEqual(["writing"]);
    await expect(StorageService.setSavedHierarchyPinnedState("missing", true))
      .rejects.toMatchObject({ code: "HIERARCHY_NODE_NOT_FOUND" });
  });

  test("persists permanent-ID subtree moves and refreshes reviewed target paths", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "writing",
      id: "pencils",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Erasers",
      parentId: "pencils",
      id: "erasers",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "writing",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-writing",
            reviewed_path: ["School Supplies", "Writing"],
            reviewed: true,
          },
          "note-pencils": {
            hierarchy_node_id: "pencils",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-pencils",
            reviewed_path: ["School Supplies", "Writing", "Pencils"],
            reviewed: true,
          },
          "note-erasers": {
            hierarchy_node_id: "erasers",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-erasers",
            reviewed_path: ["School Supplies", "Writing", "Pencils", "Erasers"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(record);

    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      const result = await StorageService.moveSavedHierarchyNode(
        "writing",
        "personal",
        0
      );
      expect(result).toMatchObject({
        nodeId: "writing",
        parentId: "personal",
        position: 0,
      });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.writing.parent_id).toBe("personal");
    expect(saved.hierarchy.nodes.pencils.parent_id).toBe("writing");
    expect(saved.hierarchy.nodes.erasers.parent_id).toBe("pencils");
    expect(saved.hierarchy.nodes.main.children_ids).toEqual([]);
    expect(saved.hierarchy.nodes.personal.children_ids).toEqual(["writing"]);
    expect(saved.note_associations.by_note_id["note-writing"].reviewed_path)
      .toEqual(["School Supplies", "Writing"]);
    expect(saved.note_associations.by_note_id["note-writing"].reviewed_target_path)
      .toEqual(["Personal", "Writing"]);
    expect(saved.note_associations.by_note_id["note-pencils"].reviewed_target_path)
      .toEqual(["Personal", "Writing", "Pencils"]);
    expect(saved.note_associations.by_note_id["note-erasers"].reviewed_path)
      .toEqual(["School Supplies", "Writing", "Pencils", "Erasers"]);
    expect(saved.note_associations.by_note_id["note-erasers"].reviewed_target_path)
      .toEqual(["Personal", "Writing", "Pencils", "Erasers"]);

    const beforeInvalidMove = saved;
    await expect(StorageService.moveSavedHierarchyNode("writing", "pencils"))
      .rejects.toMatchObject({ code: "HIERARCHY_CYCLE" });
    await expect(StorageService.getHierarchyData()).resolves.toEqual(beforeInvalidMove);
  });

  test("serializes simultaneous moves from the same snapshot and rejects the stale second move", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Work",
      id: "work",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    const selectedSnapshot = JSON.stringify(hierarchy);
    const firstMove = StorageService.moveSavedHierarchyNode(
      "writing",
      "personal",
      0,
      selectedSnapshot
    );
    const secondMove = StorageService.moveSavedHierarchyNode(
      "writing",
      "work",
      0,
      selectedSnapshot
    );

    await expect(firstMove).resolves.toMatchObject({
      nodeId: "writing",
      parentId: "personal",
      position: 0,
    });
    await expect(secondMove).rejects.toMatchObject({
      code: "STALE_HIERARCHY_SNAPSHOT",
    });

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.writing.parent_id).toBe("personal");
    expect(saved.hierarchy.nodes.personal.children_ids).toEqual(["writing"]);
    expect(saved.hierarchy.nodes.work.children_ids).toEqual([]);
  });

  test("rejects a move when its hierarchy snapshot became stale", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    const selectedSnapshot = JSON.stringify(hierarchy);
    await StorageService.setSavedHierarchyPinnedState("writing", true);
    const beforeStaleMove = await StorageService.getHierarchyData();

    await expect(
      StorageService.moveSavedHierarchyNode(
        "writing",
        "personal",
        0,
        selectedSnapshot
      )
    ).rejects.toThrow("The hierarchy changed before this move could be saved.");

    const afterStaleMove = await StorageService.getHierarchyData();
    expect(afterStaleMove).toEqual(beforeStaleMove);
    expect(afterStaleMove.hierarchy.nodes.writing.parent_id).toBe("main");
    expect(afterStaleMove.hierarchy.nodes.writing.pinned).toBe(true);
  });

  test("continues accepting hierarchy mutations after a rejected move", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    await expect(
      StorageService.moveSavedHierarchyNode("writing", "missing-parent", 0)
    ).rejects.toBeDefined();

    await expect(
      StorageService.setSavedHierarchyPinnedState("writing", true)
    ).resolves.toMatchObject({ nodeId: "writing", pinned: true });

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.writing.parent_id).toBe("main");
    expect(saved.hierarchy.nodes.writing.pinned).toBe(true);
  });

  test("serializes simultaneous accordion updates without losing either change", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "main-personal",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    const results = await Promise.all([
      StorageService.setSavedHierarchyAccordionState("main-school", true),
      StorageService.setSavedHierarchyAccordionState("main-personal", true),
    ]);

    expect(results).toHaveLength(2);
    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes["main-school"].accordion_open).toBe(true);
    expect(saved.hierarchy.nodes["main-personal"].accordion_open).toBe(true);
  });

  test("serializes a subtree move and a separate pin update without losing either change", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main-school",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main-school",
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "main-personal",
    });
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    const [moveResult, pinResult] = await Promise.all([
      StorageService.moveSavedHierarchyNode("writing", "main-personal", 0),
      StorageService.setSavedHierarchyPinnedState("main-school", true),
    ]);

    expect(moveResult).toMatchObject({
      nodeId: "writing",
      parentId: "main-personal",
      position: 0,
    });
    expect(pinResult).toMatchObject({
      nodeId: "main-school",
      pinned: true,
    });

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes.writing.parent_id).toBe("main-personal");
    expect(saved.hierarchy.nodes["main-personal"].children_ids).toEqual(["writing"]);
    expect(saved.hierarchy.nodes["main-school"].pinned).toBe(true);
    expect(saved.hierarchy.nodes["main-school"].children_ids).toEqual([]);
  });

  test("broadcasts successful hierarchy saves to mounted readers", async () => {
    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      await StorageService.saveHierarchyData({
        version: 1,
        hierarchy: { root_ids: ["main-1"] },
        trash: [],
      });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }
  });

  test("serializes backup replacement with a concurrent hierarchy mutation", async () => {
    const originalRecord = makeValidHierarchyRecord("Original Main", "original-main");
    await StorageService.saveHierarchyData(originalRecord);

    const backupRecord = makeValidHierarchyRecord("Restored Main", "restored-main");
    const backupData = {
      app: "Iron Rabbit",
      data: {
        notes: [],
        templates: [],
        files: {},
        hierarchy_data: backupRecord,
      },
    };

    const importPromise = StorageService.importAllData(backupData, "replace");
    const pinPromise = StorageService.setSavedHierarchyPinnedState("original-main", true);

    const [importResult] = await Promise.all([
      importPromise,
      expect(pinPromise).rejects.toMatchObject({
        code: "HIERARCHY_NODE_NOT_FOUND",
      }),
    ]);

    expect(importResult).toMatchObject({
      notesRestored: 0,
      templatesRestored: 0,
      filesRestored: 0,
    });

    const saved = await StorageService.getHierarchyData();
    // Calls are serialized in submission order: the replacement runs first,
    // then the queued pin sees the restored hierarchy and safely rejects.
    expect(saved).toEqual(backupRecord);
  });

  test("broadcasts hierarchy replacement after backup restore", async () => {
    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      await StorageService.importAllData({
        app: "Iron Rabbit",
        data: {
          notes: [],
          templates: [],
          files: {},
          hierarchy_data: makeValidHierarchyRecord("Restored Main", "restored-main"),
        },
      }, "replace");
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }
  });

  test("broadcasts when Clear All Data removes the hierarchy", async () => {
    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);
    try {
      await StorageService.clearAllData();
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
    }
  });

  test("preserves reviewed note associations inside the hierarchy record", async () => {
    const record = {
      version: 1,
      hierarchy: { version: 1, root_ids: [], nodes: {} },
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-1": {
            hierarchy_node_id: "main-1",
            approved_type: "M",
            reviewed: true,
          },
        },
      },
    };

    await StorageService.saveHierarchyData(record);

    await expect(StorageService.getHierarchyData()).resolves.toEqual(record);
  });

  test("rejects invalid hierarchy storage payloads without writing", async () => {
    await expect(StorageService.saveHierarchyData(null)).rejects.toThrow(
      "Hierarchy data must be an object."
    );
    await expect(StorageService.saveHierarchyData([])).rejects.toThrow(
      "Hierarchy data must be an object."
    );
    await expect(StorageService.getHierarchyData()).resolves.toBeNull();
  });

  test("includes hierarchy data in full backups when present", async () => {
    const record = { version: 1, hierarchy: { root_ids: [] }, trash: [] };
    await StorageService.saveHierarchyData(record);

    const backup = await StorageService.exportAllData();

    expect(backup.data.hierarchy_data).toEqual(record);
  });

  test("omits hierarchy_data from backups before the new hierarchy exists", async () => {
    const backup = await StorageService.exportAllData();

    expect(Object.prototype.hasOwnProperty.call(backup.data, "hierarchy_data")).toBe(false);
  });

  test("replace import restores hierarchy data from a backup", async () => {
    const existing = makeValidHierarchyRecord("Old Category", "old");
    const incoming = makeValidHierarchyRecord("New Category", "new");
    await StorageService.saveHierarchyData(existing);

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {}, hierarchy_data: incoming },
    }, "replace");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(incoming);
  });

  test("rejects an invalid replacement hierarchy before clearing the existing saved hierarchy", async () => {
    let existingHierarchy = createEmptyHierarchy();
    existingHierarchy = addHierarchyNode(existingHierarchy, {
      type: T.MAIN,
      name: "Protected Local Category",
      id: "protected-local",
    });
    const existing = {
      version: 1,
      hierarchy: existingHierarchy,
      trash: [],
    };
    await StorageService.saveHierarchyData(existing);

    const invalidIncoming = {
      ...existing,
      hierarchy: null,
      trash: [null],
    };

    await expect(StorageService.importAllData({
      app: "Iron Rabbit",
      data: {
        notes: [],
        templates: [],
        files: {},
        hierarchy_data: invalidIncoming,
      },
    }, "replace")).rejects.toThrow(/invalid hierarchy/i);

    await expect(StorageService.getHierarchyData()).resolves.toEqual(existing);
  });

  test("backup and replace restore preserve reviewed note associations", async () => {
    const record = {
      version: 1,
      ...makeValidHierarchyRecord("School Supplies", "main-1"),
      note_associations: {
        version: 1,
        by_note_id: {
          "note-1": {
            hierarchy_node_id: "main-1",
            approved_type: "M",
            legacy_node_id: "legacy-school",
            reviewed_path: ["School Supplies"],
            reviewed: true,
          },
        },
      },
    };
    await StorageService.saveHierarchyData(record);

    const backup = await StorageService.exportAllData();
    await StorageService.clearAllData();
    await StorageService.importAllData(backup, "replace");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(record);
  });

  test("older replace backups without hierarchy_data preserve newer local hierarchy", async () => {
    const existing = makeValidHierarchyRecord("Keep Category", "keep");
    await StorageService.saveHierarchyData(existing);

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {} },
    }, "replace");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(existing);
  });

  test("merge import does not overwrite an existing local hierarchy", async () => {
    const existing = makeValidHierarchyRecord("Local Category", "local");
    const incoming = makeValidHierarchyRecord("Backup Category", "backup");
    await StorageService.saveHierarchyData(existing);

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {}, hierarchy_data: incoming },
    }, "merge");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(existing);
  });

  test("merge import restores hierarchy when no local hierarchy exists", async () => {
    const incoming = makeValidHierarchyRecord("Backup Category", "backup");

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {}, hierarchy_data: incoming },
    }, "merge");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(incoming);
  });

  test("serializes Clear All Data after an in-flight hierarchy pin update", async () => {
    const record = makeValidHierarchyRecord("School Supplies", "main-school");
    await StorageService.saveHierarchyData(record);

    const [pinResult, clearResult] = await Promise.all([
      StorageService.setSavedHierarchyPinnedState("main-school", true),
      StorageService.clearAllData(),
    ]);

    expect(pinResult).toMatchObject({
      nodeId: "main-school",
      pinned: true,
    });
    expect(clearResult).toBe(true);
    await expect(StorageService.getHierarchyData()).resolves.toBeNull();
  });

  test("Clear All Data stops and does not notify when a later store clear fails", async () => {
    const note = { id: "clear-failure-note", title: "Earlier store" };
    const settings = { theme: "dark", marker: "settings-survives-failure" };
    const hierarchy = makeValidHierarchyRecord("School Supplies", "main-school");
    await StorageService.saveNote(note);
    await StorageService.saveSettings(settings);
    await StorageService.saveHierarchyData(hierarchy);

    const originalRemoveItem = Storage.prototype.removeItem;
    const removeItemSpy = jest.spyOn(Storage.prototype, "removeItem").mockImplementation(function (key) {
      if (String(key).toLowerCase().includes("ironrabbit/settings/")) {
        throw new Error("Simulated settings-store clear failure");
      }
      return originalRemoveItem.call(this, key);
    });
    const listener = jest.fn();
    window.addEventListener("ir:hierarchy-data-changed", listener);

    try {
      await expect(StorageService.clearAllData()).rejects.toThrow(
        "Simulated settings-store clear failure"
      );

      // The notes store was cleared before the settings-store failure.
      await expect(StorageService.getNote(note.id)).resolves.toBeNull();
      // Later stores were not reached, and readers were not told the clear completed.
      await expect(StorageService.getSettings()).resolves.toMatchObject(settings);
      await expect(StorageService.getHierarchyData()).resolves.toEqual(hierarchy);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("ir:hierarchy-data-changed", listener);
      removeItemSpy.mockRestore();
    }
  });

  test("Clear All Data clears the dedicated hierarchy store", async () => {
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy: { root_ids: ["m-1"] },
      trash: [],
    });

    await StorageService.clearAllData();

    await expect(StorageService.getHierarchyData()).resolves.toBeNull();
  });
});


describe("legacy category migration isolation", () => {
  test("migrates legacy note paths into settings without changing ID-based hierarchy data", async () => {
    const hierarchyRecord = {
      version: 1,
      hierarchy: {
        version: 1,
        root_ids: ["new-main"],
        nodes: { "new-main": { id: "new-main", type: "M", children_ids: [] } },
      },
      trash: [],
    };

    await StorageService.saveNote({
      id: "legacy-note-1",
      title: "Pencils",
      category_path: ["School Supplies", "Writing", "Pencils"],
    });
    await StorageService.saveNote({
      id: "legacy-note-2",
      title: "Pens",
      category_path: ["School Supplies", "Writing", "Pens"],
    });
    await StorageService.saveHierarchyData(hierarchyRecord);

    await StorageService.migrateCategoryTree();

    const legacyTree = await StorageService.getCategoryTree();
    expect(legacyTree["School Supplies"].children.Writing.children).toHaveProperty("Pencils");
    expect(legacyTree["School Supplies"].children.Writing.children).toHaveProperty("Pens");
    await expect(StorageService.getHierarchyData()).resolves.toEqual(hierarchyRecord);
  });

  test("startup migration sequence preserves the ID-based hierarchy", async () => {
    const hierarchyRecord = {
      version: 1,
      hierarchy: {
        version: 1,
        root_ids: ["startup-main"],
        nodes: {
          "startup-main": {
            id: "startup-main",
            type: "M",
            children_ids: [],
          },
        },
      },
      trash: [],
    };

    await StorageService.saveHierarchyData(hierarchyRecord);

    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (url) => {
      if (String(url).endsWith("/api/notes")) {
        return { ok: true, json: async () => [] };
      }
      if (String(url).endsWith("/api/settings")) {
        return { ok: true, json: async () => ({}) };
      }
      if (String(url).endsWith("/api/templates")) {
        return { ok: true, json: async () => [] };
      }
      return { ok: false, json: async () => [] };
    });

    try {
      // Match NotesApp.fetchData startup order.
      await StorageService.migrateFromBackend("https://startup-test.invalid");
      await StorageService.migrateCategoryTree();

      // Match the data reads immediately following the migrations.
      await Promise.all([
        StorageService.getAllNotes(),
        StorageService.getSettings(),
        StorageService.getTemplates(),
      ]);

      await expect(StorageService.getHierarchyData()).resolves.toEqual(hierarchyRecord);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("does not overwrite an existing legacy category tree or ID-based hierarchy", async () => {
    const existingLegacyTree = {
      Home: { id: "legacy-home", name: "Home", children: {} },
    };
    const hierarchyRecord = {
      version: 1,
      hierarchy: { version: 1, root_ids: ["main-1"], nodes: {} },
      trash: [],
    };

    await StorageService.saveSettings({ category_tree: existingLegacyTree });
    await StorageService.saveHierarchyData(hierarchyRecord);
    await StorageService.saveNote({
      id: "legacy-note",
      title: "Work item",
      category_path: ["Work"],
    });

    await StorageService.migrateCategoryTree();

    await expect(StorageService.getCategoryTree()).resolves.toEqual(existingLegacyTree);
    await expect(StorageService.getHierarchyData()).resolves.toEqual(hierarchyRecord);
  });
});


describe("Tile Pack and hierarchy data isolation", () => {
  test("saving ID-based hierarchy preserves custom packs and pinned shortcuts", async () => {
    const customPacks = [{
      id: "custom-camping",
      name: "Camping",
      accent: "#10b981",
      custom: true,
      notes: [{ title: "Camp checklist" }],
    }];
    const pinnedPaths = [["Personal", "Camping"]];
    await StorageService.saveSettings({
      custom_packs: customPacks,
      pack_pins: ["custom-camping"],
      pinned_subcategory_paths: pinnedPaths,
    });

    const hierarchyRecord = {
      version: 1,
      hierarchy: {
        version: 1,
        root_ids: ["main-work"],
        nodes: {
          "main-work": { id: "main-work", type: "M", children_ids: [] },
        },
      },
      trash: [],
    };
    await StorageService.saveHierarchyData(hierarchyRecord);

    const settings = await StorageService.getSettings();
    expect(settings.custom_packs).toEqual(customPacks);
    expect(settings.pack_pins).toEqual(["custom-camping"]);
    expect(settings.pinned_subcategory_paths).toEqual(pinnedPaths);
    await expect(StorageService.getHierarchyData()).resolves.toEqual(hierarchyRecord);
  });

  test("removing a custom pack setting does not delete tiles already applied as notes", async () => {
    const appliedTile = {
      id: "applied-camp-note",
      title: "Camp checklist",
      pack_id: "custom-camping",
      pack_name: "Camping",
      pack_accent: "#10b981",
    };
    await StorageService.saveSettings({
      custom_packs: [{
        id: "custom-camping",
        name: "Camping",
        accent: "#10b981",
        custom: true,
        notes: [{ title: "Camp checklist" }],
      }],
    });
    await StorageService.saveNote(appliedTile);

    await StorageService.saveSettings({ custom_packs: [] });

    await expect(StorageService.getNote(appliedTile.id)).resolves.toEqual(appliedTile);
  });
});
