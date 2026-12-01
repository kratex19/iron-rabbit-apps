import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import {
  trashHierarchyDataNode,
  restoreHierarchyDataTrashEntry,
  setHierarchyDataAccordionState,
  HierarchyDataTransactionError,
} from "./hierarchyDataTransactions";
import { loadHierarchyRenderData } from "./hierarchyDataLoader";

function makeRecord({ withAssociations = true } = {}) {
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
    type: T.MAIN,
    name: "Personal",
    id: "personal",
  });

  const record = {
    version: 1,
    hierarchy,
    trash: [],
    retainedMetadata: { source: "test" },
  };

  if (withAssociations) {
    record.note_associations = {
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
        "note-personal": {
          hierarchy_node_id: "personal",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-personal",
          reviewed_path: ["Personal"],
          reviewed: true,
        },
      },
    };
  }

  return record;
}

describe("atomic permanent-ID hierarchy data transactions", () => {
  test("updates accordion state by permanent ID only for Main Categories and Subcategories", () => {
    let record = makeRecord();
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.SUBCATEGORY,
      name: "Writing Group",
      parentId: "main",
      id: "writing-subcategory",
    });

    const openedMain = setHierarchyDataAccordionState(record, "main", true);
    expect(openedMain.hierarchyData.hierarchy.nodes.main.accordion_open).toBe(true);
    expect(record.hierarchy.nodes.main.accordion_open).toBe(false);

    const openedSubcategory = setHierarchyDataAccordionState(
      openedMain.hierarchyData,
      "writing-subcategory",
      true
    );
    expect(openedSubcategory.hierarchyData.hierarchy.nodes["writing-subcategory"].accordion_open)
      .toBe(true);

    expect(() => setHierarchyDataAccordionState(record, "writing", true))
      .toThrow(HierarchyDataTransactionError);
    expect(() => setHierarchyDataAccordionState(record, "missing", true))
      .toThrow(HierarchyDataTransactionError);
    expect(() => setHierarchyDataAccordionState(record, "main", "open"))
      .toThrow(HierarchyDataTransactionError);
  });

  test("Trash updates hierarchy, Trash, and associations in one returned record", async () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));

    const result = trashHierarchyDataNode(record, "writing");
    const next = result.hierarchyData;

    expect(next.hierarchy.nodes.writing).toBeUndefined();
    expect(next.hierarchy.nodes.pencils).toBeUndefined();
    expect(next.trash).toHaveLength(1);
    expect(next.trash[0].root_id).toBe("writing");
    expect(next.trash[0].nodes.pencils.parent_id).toBe("writing");
    expect(next.trash[0].note_associations.by_note_id).toEqual({
      "note-writing": original.note_associations.by_note_id["note-writing"],
      "note-pencils": original.note_associations.by_note_id["note-pencils"],
    });
    expect(next.note_associations.by_note_id).toEqual({
      "note-personal": original.note_associations.by_note_id["note-personal"],
    });
    expect(result.removedNoteIds.sort()).toEqual(["note-pencils", "note-writing"]);
    expect(next.retainedMetadata).toEqual(record.retainedMetadata);
    expect(record).toEqual(original);

    const storage = { getHierarchyData: jest.fn().mockResolvedValue(next) };
    await expect(loadHierarchyRenderData(storage)).resolves.toMatchObject({
      hierarchyData: next,
      trash: next.trash,
    });
  });

  test("Trash targets the exact permanent ID when different branches contain the same name", () => {
    let record = makeRecord();
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "personal",
      id: "personal-writing",
    });

    const result = trashHierarchyDataNode(record, "writing");

    expect(result.hierarchyData.hierarchy.nodes.writing).toBeUndefined();
    expect(result.hierarchyData.hierarchy.nodes["personal-writing"]).toMatchObject({
      id: "personal-writing",
      name: "Writing",
      parent_id: "personal",
    });
    expect(result.hierarchyData.hierarchy.nodes.personal.children_ids)
      .toContain("personal-writing");
    expect(result.trashEntry.root_id).toBe("writing");
    expect(result.removedNoteIds.sort()).toEqual(["note-pencils", "note-writing"]);
  });

  test("Undo restores the subtree and its exact associations and removes the Trash entry", async () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "writing");
    const undone = restoreHierarchyDataTrashEntry(trashed.hierarchyData, 0);
    const next = undone.hierarchyData;

    expect(next.hierarchy.nodes.writing.name).toBe("Writing");
    expect(next.hierarchy.nodes.pencils.parent_id).toBe("writing");
    expect(next.hierarchy.nodes.main.children_ids).toEqual(["writing"]);
    expect(next.trash).toEqual([]);
    expect(next.note_associations).toEqual(makeRecord().note_associations);
    expect(undone.restoredRootId).toBe("writing");
    expect(undone.restoredNoteIds.sort()).toEqual(["note-pencils", "note-writing"]);
    expect(undone.conflicts).toEqual([]);

    const storage = { getHierarchyData: jest.fn().mockResolvedValue(next) };
    await expect(loadHierarchyRenderData(storage)).resolves.toMatchObject({
      hierarchyData: next,
      trash: [],
    });
  });

  test("association conflicts abort the entire Undo without overwriting the current link", () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "writing");
    const recordWithNewLink = {
      ...trashed.hierarchyData,
      note_associations: {
        version: 1,
        by_note_id: {
          ...trashed.hierarchyData.note_associations.by_note_id,
          "note-writing": {
            hierarchy_node_id: "personal",
            approved_type: T.MAIN,
            legacy_node_id: "legacy-personal-new",
            reviewed_path: ["Personal"],
            reviewed: true,
          },
        },
      },
    };
    const original = JSON.parse(JSON.stringify(recordWithNewLink));

    expect(() => restoreHierarchyDataTrashEntry(recordWithNewLink, 0))
      .toThrow(HierarchyDataTransactionError);

    try {
      restoreHierarchyDataTrashEntry(recordWithNewLink, 0);
    } catch (error) {
      expect(error.code).toBe("NOTE_ASSOCIATION_RESTORE_CONFLICT");
      expect(error.conflicts).toEqual(["note-writing"]);
    }

    expect(recordWithNewLink).toEqual(original);
    expect(recordWithNewLink.hierarchy.nodes.writing).toBeUndefined();
    expect(recordWithNewLink.trash).toHaveLength(1);
    expect(recordWithNewLink.note_associations.by_note_id["note-writing"].hierarchy_node_id)
      .toBe("personal");
  });


  test("refuses Undo when a renamed ancestor makes the saved reviewed path stale", () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "writing");
    const changedRecord = {
      ...trashed.hierarchyData,
      hierarchy: {
        ...trashed.hierarchyData.hierarchy,
        nodes: {
          ...trashed.hierarchyData.hierarchy.nodes,
          main: {
            ...trashed.hierarchyData.hierarchy.nodes.main,
            name: "School Materials",
          },
        },
      },
    };

    try {
      restoreHierarchyDataTrashEntry(changedRecord, 0);
      throw new Error("Expected stale reviewed path validation to fail.");
    } catch (error) {
      expect(error.code).toBe("NOTE_ASSOCIATION_RESTORE_INVALID");
      expect(error.errors.join(" ")).toContain("reviewed path does not match");
    }

    expect(changedRecord.hierarchy.nodes.writing).toBeUndefined();
    expect(changedRecord.trash).toHaveLength(1);
  });

  test("restores legacy Trash entries without association snapshots", () => {
    const record = makeRecord({ withAssociations: false });
    const trashed = trashHierarchyDataNode(record, "writing");
    const legacyEntry = { ...trashed.trashEntry };
    delete legacyEntry.note_associations;
    const legacyRecord = {
      ...trashed.hierarchyData,
      trash: [legacyEntry],
    };
    delete legacyRecord.note_associations;

    const undone = restoreHierarchyDataTrashEntry(legacyRecord, 0);

    expect(undone.hierarchyData.hierarchy.nodes.writing.name).toBe("Writing");
    expect(undone.hierarchyData.trash).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(
      undone.hierarchyData,
      "note_associations"
    )).toBe(false);
  });

  test("rejects an invalid Trash index without changing the saved record", () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));

    expect(() => restoreHierarchyDataTrashEntry(record, 0))
      .toThrow("The selected hierarchy Trash entry does not exist.");
    expect(record).toEqual(original);
  });

  test("rejects malformed records before performing a transaction", () => {
    expect(() => trashHierarchyDataNode({ version: 1 }, "missing"))
      .toThrow("Saved hierarchy record does not contain a valid hierarchy.");
  });
});
