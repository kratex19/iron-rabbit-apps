import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import {
  createHierarchyDataNode,
  trashHierarchyDataNode,
  restoreHierarchyDataTrashEntry,
  setHierarchyDataAccordionState,
  setHierarchyDataPinnedState,
  moveHierarchyDataNode,
  renameHierarchyDataNode,
  reassignNoteHierarchyDataNode,
  saveReviewedNoteHierarchyAssociations,
  HierarchyDataTransactionError,
} from "./hierarchyDataTransactions";
import { loadHierarchyRenderData, validateSavedHierarchyDataRecord } from "./hierarchyDataLoader";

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
  test("creates an empty SC beneath a Level and preserves existing permanent-ID descendants and note associations", () => {
    let record = makeRecord();
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Erasers",
      parentId: "pencils",
      id: "erasers",
    });
    record.note_associations.by_note_id["note-erasers"] = {
      hierarchy_node_id: "erasers",
      approved_type: T.LEVEL,
      legacy_node_id: "legacy-erasers",
      reviewed_path: ["School Supplies", "Writing", "Pencils", "Erasers"],
      reviewed: true,
    };
    const original = JSON.parse(JSON.stringify(record));

    const result = createHierarchyDataNode(record, {
      type: "SC",
      name: "Writing Tools",
      parentId: "writing",
      id: "writing-tools",
    });
    const next = result.hierarchyData;

    expect(result).toMatchObject({
      nodeId: "writing-tools",
      parentId: "writing",
      position: 0,
    });
    expect(next.hierarchy.nodes["writing-tools"]).toMatchObject({
      id: "writing-tools",
      type: "SC",
      name: "Writing Tools",
      parent_id: "writing",
      children_ids: [],
    });
    expect(next.hierarchy.nodes.writing.children_ids).toEqual(["writing-tools", "pencils"]);
    expect(next.hierarchy.nodes.pencils).toMatchObject({
      id: "pencils",
      parent_id: "writing",
      children_ids: ["erasers"],
    });
    expect(next.hierarchy.nodes.erasers).toMatchObject({
      id: "erasers",
      parent_id: "pencils",
    });

    const associations = next.note_associations.by_note_id;
    expect(associations["note-writing"])
      .toEqual(original.note_associations.by_note_id["note-writing"]);
    expect(associations["note-pencils"])
      .toEqual(original.note_associations.by_note_id["note-pencils"]);
    expect(associations["note-erasers"])
      .toEqual(original.note_associations.by_note_id["note-erasers"]);
    expect(associations["note-personal"])
      .toEqual(original.note_associations.by_note_id["note-personal"]);

    expect(validateSavedHierarchyDataRecord(next).valid).toBe(true);
    expect(record).toEqual(original);
  });


  test("Trash and Undo keep legacy note paths separate from renamed permanent targets", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Career",
      id: "career",
    });
    const association = {
      hierarchy_node_id: "career",
      approved_type: T.MAIN,
      legacy_node_id: "legacy-work",
      reviewed_path: ["Work"],
      reviewed_target_path: ["Career"],
      reviewed: true,
    };
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: { "legacy-work-note": association },
      },
    };

    const trashed = trashHierarchyDataNode(record, "career");
    expect(trashed.trashEntry.note_associations.by_note_id["legacy-work-note"])
      .toEqual(association);
    expect(trashed.hierarchyData.note_associations.by_note_id).toEqual({});

    const restored = restoreHierarchyDataTrashEntry(trashed.hierarchyData, 0);
    expect(restored.hierarchyData.note_associations.by_note_id["legacy-work-note"])
      .toEqual(association);
    expect(restored.hierarchyData.trash).toEqual([]);
    expect(restored.hierarchyData.hierarchy.nodes.career.name).toBe("Career");
    expect(restored.restoredNoteIds).toEqual(["legacy-work-note"]);
  });

  test("Undo refreshes trashed note target paths when the original parent moved", () => {
    let record = makeRecord();

    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Projects",
      parentId: "personal",
      id: "projects",
    });
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.SUBLEVEL,
      name: "Nested",
      parentId: "projects",
      id: "nested",
    });

    const trashed = trashHierarchyDataNode(record, "writing");
    const movedParent = moveHierarchyDataNode(
      trashed.hierarchyData,
      "main",
      "nested",
      0
    );

    const restored = restoreHierarchyDataTrashEntry(
      movedParent.hierarchyData,
      0
    );
    const association =
      restored.hierarchyData.note_associations.by_note_id["note-writing"];

    expect(restored.hierarchyData.hierarchy.nodes.writing.parent_id).toBe("main");
    expect(restored.hierarchyData.hierarchy.nodes.main.parent_id).toBe("nested");
    expect(association).toMatchObject({
      hierarchy_node_id: "writing",
      reviewed_path: ["School Supplies", "Writing"],
      reviewed_target_path: [
        "Personal",
        "Projects",
        "Nested",
        "School Supplies",
        "Writing",
      ],
    });
    expect(restored.hierarchyData.trash).toEqual([]);
  });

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

  test("pins and unpins hierarchy nodes by permanent ID without moving them", () => {
    const record = makeRecord();
    const originalParentIds = [...record.hierarchy.nodes.main.children_ids];

    const pinned = setHierarchyDataPinnedState(record, "writing", true);
    expect(pinned.hierarchyData.hierarchy.nodes.writing.pinned).toBe(true);
    expect(pinned.nodeId).toBe("writing");
    expect(pinned.pinned).toBe(true);
    expect(pinned.hierarchyData.hierarchy.nodes.main.children_ids).toEqual(originalParentIds);
    expect(record.hierarchy.nodes.writing.pinned).toBe(false);

    const unpinned = setHierarchyDataPinnedState(pinned.hierarchyData, "writing", false);
    expect(unpinned.hierarchyData.hierarchy.nodes.writing.pinned).toBe(false);
    expect(unpinned.hierarchyData.hierarchy.nodes.main.children_ids).toEqual(originalParentIds);
    expect(() => setHierarchyDataPinnedState(record, "missing", true))
      .toThrow(HierarchyDataTransactionError);
    expect(() => setHierarchyDataPinnedState(record, "writing", "yes"))
      .toThrow(HierarchyDataTransactionError);
  });

  test("reassigns one active note by permanent ID while preserving its legacy mapping", () => {
    const record = makeRecord();
    const note = {
      id: "note-writing",
      category_path: ["School Supplies", "Writing"],
      category: "School Supplies",
      subcategory: "Writing",
      title: "Keep this note unchanged",
    };
    const originalRecord = JSON.parse(JSON.stringify(record));
    const originalNote = JSON.parse(JSON.stringify(note));

    const result = reassignNoteHierarchyDataNode(
      record,
      note,
      "personal",
      "writing"
    );

    expect(result).toMatchObject({
      noteId: "note-writing",
      previousNodeId: "writing",
      nodeId: "personal",
      targetPath: ["Personal"],
      changed: true,
    });
    expect(result.hierarchyData.note_associations.by_note_id["note-writing"])
      .toMatchObject({
        hierarchy_node_id: "personal",
        approved_type: T.MAIN,
        legacy_node_id: "legacy-writing",
        reviewed_path: ["School Supplies", "Writing"],
        reviewed_target_path: ["Personal"],
        reviewed: true,
        manually_reassigned: true,
      });
    expect(validateSavedHierarchyDataRecord(result.hierarchyData).valid).toBe(true);
    expect(note).toEqual(originalNote);
    expect(record).toEqual(originalRecord);
  });

  test("reassigns a user-selected association without converting it to legacy reviewed shape", () => {
    const record = makeRecord();
    record.note_associations.by_note_id["note-writing"] = {
      hierarchy_node_id: "writing",
      node_type: T.LEVEL,
      provenance: "user_selected",
      target_path: ["School Supplies", "Writing"],
    };
    const note = { id: "note-writing" };

    const result = reassignNoteHierarchyDataNode(
      record,
      note,
      "personal",
      "writing"
    );
    const association = result.hierarchyData.note_associations.by_note_id["note-writing"];

    expect(association).toEqual({
      hierarchy_node_id: "personal",
      node_type: T.MAIN,
      provenance: "user_selected",
      target_path: ["Personal"],
    });
    expect(validateSavedHierarchyDataRecord(result.hierarchyData).valid).toBe(true);
  });

  test("rejects a stale expected source association and leaves the record unchanged", () => {
    const record = makeRecord();
    const note = {
      id: "note-writing",
      category_path: ["School Supplies", "Writing"],
    };
    const original = JSON.parse(JSON.stringify(record));

    expect(() => reassignNoteHierarchyDataNode(
      record,
      note,
      "personal",
      "personal"
    )).toThrow(expect.objectContaining({
      code: "STALE_NOTE_HIERARCHY_ASSOCIATION",
    }));
    expect(record).toEqual(original);
  });

  test("rejects notes whose reviewed legacy path is no longer current", () => {
    const record = makeRecord();
    const changedNote = {
      id: "note-writing",
      category_path: ["School Supplies", "Renamed"],
    };

    expect(() => reassignNoteHierarchyDataNode(
      record,
      changedNote,
      "personal",
      "writing"
    )).toThrow(expect.objectContaining({
      code: "NOTE_HIERARCHY_ASSOCIATION_UNRESOLVED",
    }));
  });

  test("rejects archived, trashed, and missing destination notes safely", () => {
    const record = makeRecord();
    const note = {
      id: "note-writing",
      category_path: ["School Supplies", "Writing"],
    };

    expect(() => reassignNoteHierarchyDataNode(
      record,
      { ...note, archived_at: "2026-12-01" },
      "personal",
      "writing"
    )).toThrow(expect.objectContaining({ code: "NOTE_NOT_ACTIVE" }));
    expect(() => reassignNoteHierarchyDataNode(
      record,
      { ...note, deleted_at: "2026-12-01" },
      "personal",
      "writing"
    )).toThrow(expect.objectContaining({ code: "NOTE_NOT_ACTIVE" }));
    expect(() => reassignNoteHierarchyDataNode(
      record,
      note,
      "missing",
      "writing"
    )).toThrow(expect.objectContaining({
      code: "TARGET_HIERARCHY_NODE_NOT_FOUND",
    }));
  });

  test("returns an unchanged result when the note is already at the requested node", () => {
    const record = makeRecord();
    const note = {
      id: "note-writing",
      category_path: ["School Supplies", "Writing"],
    };
    const result = reassignNoteHierarchyDataNode(
      record,
      note,
      "writing",
      "writing"
    );

    expect(result.changed).toBe(false);
    expect(result.hierarchyData).toBe(record);
    expect(result.previousNodeId).toBe("writing");
    expect(record.note_associations.by_note_id["note-writing"].manually_reassigned)
      .toBeUndefined();
  });

  test("moves a permanent-ID subtree and refreshes only its reviewed target paths", async () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));

    const result = moveHierarchyDataNode(record, "writing", "personal", 0);
    const next = result.hierarchyData;

    expect(result).toMatchObject({
      nodeId: "writing",
      parentId: "personal",
      position: 0,
    });
    expect(next.hierarchy.nodes.writing).toMatchObject({
      id: "writing",
      parent_id: "personal",
      pinned: false,
    });
    expect(next.hierarchy.nodes.pencils).toMatchObject({
      id: "pencils",
      parent_id: "writing",
    });
    expect(next.hierarchy.nodes.main.children_ids).toEqual([]);
    expect(next.hierarchy.nodes.personal.children_ids).toEqual(["writing"]);
    expect(next.hierarchy.nodes.writing.children_ids).toEqual(["pencils"]);

    expect(next.note_associations.by_note_id["note-writing"]).toMatchObject({
      hierarchy_node_id: "writing",
      reviewed_path: ["School Supplies", "Writing"],
      reviewed_target_path: ["Personal", "Writing"],
    });
    expect(next.note_associations.by_note_id["note-pencils"]).toMatchObject({
      hierarchy_node_id: "pencils",
      reviewed_path: ["School Supplies", "Writing", "Pencils"],
      reviewed_target_path: ["Personal", "Writing", "Pencils"],
    });
    expect(next.note_associations.by_note_id["note-personal"])
      .toEqual(original.note_associations.by_note_id["note-personal"]);

    expect(next.retainedMetadata).toEqual(original.retainedMetadata);
    expect(record).toEqual(original);
    await expect(loadHierarchyRenderData({
      getHierarchyData: jest.fn().mockResolvedValue(next),
    })).resolves.toMatchObject({ hierarchyData: next });
  });

  test("refreshes user-selected target paths after hierarchy rename and move", () => {
    const record = makeRecord();
    record.note_associations.by_note_id["new-note"] = {
      hierarchy_node_id: "writing",
      node_type: T.LEVEL,
      provenance: "user_selected",
      target_path: ["School Supplies", "Writing"],
    };

    const renamed = renameHierarchyDataNode(
      record,
      "main",
      "School Materials"
    ).hierarchyData;
    expect(renamed.note_associations.by_note_id["new-note"]).toEqual({
      hierarchy_node_id: "writing",
      node_type: T.LEVEL,
      provenance: "user_selected",
      target_path: ["School Materials", "Writing"],
    });

    const moved = moveHierarchyDataNode(
      renamed,
      "writing",
      "personal",
      0
    ).hierarchyData;
    expect(moved.note_associations.by_note_id["new-note"]).toEqual({
      hierarchy_node_id: "writing",
      node_type: T.LEVEL,
      provenance: "user_selected",
      target_path: ["Personal", "Writing"],
    });
    expect(validateSavedHierarchyDataRecord(moved).valid).toBe(true);
  });

  test("refreshes reviewed target paths for every associated depth in a moved subtree", () => {
    const record = makeRecord();
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Erasers",
      parentId: "pencils",
      id: "erasers",
    });
    record.note_associations.by_note_id["note-erasers"] = {
      hierarchy_node_id: "erasers",
      approved_type: T.LEVEL,
      legacy_node_id: "legacy-erasers",
      reviewed_path: ["School Supplies", "Writing", "Pencils", "Erasers"],
      reviewed: true,
    };
    const original = JSON.parse(JSON.stringify(record));

    const result = moveHierarchyDataNode(record, "writing", "personal", 0);
    const next = result.hierarchyData;
    const associations = next.note_associations.by_note_id;

    expect(next.hierarchy.nodes.writing.id).toBe("writing");
    expect(next.hierarchy.nodes.pencils.parent_id).toBe("writing");
    expect(next.hierarchy.nodes.erasers.parent_id).toBe("pencils");

    expect(associations["note-writing"]).toMatchObject({
      hierarchy_node_id: "writing",
      reviewed_path: ["School Supplies", "Writing"],
      reviewed_target_path: ["Personal", "Writing"],
    });
    expect(associations["note-pencils"]).toMatchObject({
      hierarchy_node_id: "pencils",
      reviewed_path: ["School Supplies", "Writing", "Pencils"],
      reviewed_target_path: ["Personal", "Writing", "Pencils"],
    });
    expect(associations["note-erasers"]).toMatchObject({
      hierarchy_node_id: "erasers",
      reviewed_path: ["School Supplies", "Writing", "Pencils", "Erasers"],
      reviewed_target_path: ["Personal", "Writing", "Pencils", "Erasers"],
    });
    expect(associations["note-personal"])
      .toEqual(original.note_associations.by_note_id["note-personal"]);
    expect(record).toEqual(original);
  });

  test("moving a descendant refreshes only that node's reviewed association", () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));

    const result = moveHierarchyDataNode(record, "pencils", "personal", 0);
    const associations = result.hierarchyData.note_associations.by_note_id;

    expect(result.hierarchyData.hierarchy.nodes.pencils).toMatchObject({
      id: "pencils",
      parent_id: "personal",
    });
    expect(result.hierarchyData.hierarchy.nodes.writing.children_ids).toEqual([]);
    expect(result.hierarchyData.hierarchy.nodes.personal.children_ids)
      .toEqual(["pencils"]);

    // The moved node keeps its permanent association while its target path updates.
    expect(associations["note-pencils"]).toMatchObject({
      hierarchy_node_id: "pencils",
      reviewed_path: ["School Supplies", "Writing", "Pencils"],
      reviewed_target_path: ["Personal", "Pencils"],
      legacy_node_id: "legacy-pencils",
      reviewed: true,
    });

    // The former parent and unrelated node retain their exact associations.
    expect(associations["note-writing"])
      .toEqual(original.note_associations.by_note_id["note-writing"]);
    expect(associations["note-personal"])
      .toEqual(original.note_associations.by_note_id["note-personal"]);
    expect(record).toEqual(original);
  });

  test("preserves pinned, favorite, icon, and appearance metadata across a move", () => {
    const record = makeRecord();
    record.hierarchy.nodes.writing.pinned = true;
    record.hierarchy.nodes.writing.favorite = true;
    record.hierarchy.nodes.writing.icon = "pencil";
    record.hierarchy.nodes.writing.appearance = {
      accent: "blue",
      background: "gradient-a",
    };
    // Metadata on a deeper descendant must travel with the subtree too.
    record.hierarchy.nodes.pencils.pinned = true;
    record.hierarchy.nodes.pencils.favorite = true;
    record.hierarchy.nodes.pencils.icon = "pencil-tip";
    record.hierarchy.nodes.pencils.appearance = {
      accent: "green",
      background: "solid",
      custom: { contrast: "high" },
    };
    const original = JSON.parse(JSON.stringify(record));

    const result = moveHierarchyDataNode(record, "writing", "personal", 0);
    const moved = result.hierarchyData.hierarchy.nodes.writing;
    const movedDescendant = result.hierarchyData.hierarchy.nodes.pencils;

    expect(moved).toMatchObject({
      id: "writing",
      parent_id: "personal",
      pinned: true,
      favorite: true,
      icon: "pencil",
      appearance: {
        accent: "blue",
        background: "gradient-a",
      },
    });
    expect(movedDescendant).toMatchObject({
      id: "pencils",
      parent_id: "writing",
      pinned: true,
      favorite: true,
      icon: "pencil-tip",
      appearance: {
        accent: "green",
        background: "solid",
        custom: { contrast: "high" },
      },
    });
    expect(record).toEqual(original);
  });

  test("reorders siblings by permanent ID without changing their parent", () => {
    let record = makeRecord();
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Pens",
      parentId: "main",
      id: "pens",
    });

    const result = moveHierarchyDataNode(record, "pens", "main", 0);
    expect(result.hierarchyData.hierarchy.nodes.main.children_ids)
      .toEqual(["pens", "writing"]);
    expect(result.hierarchyData.hierarchy.nodes.pens.parent_id).toBe("main");
    expect(result.hierarchyData.hierarchy.nodes.writing.parent_id).toBe("main");
    expect(result.position).toBe(0);
    expect(record.hierarchy.nodes.main.children_ids).toEqual(["writing", "pens"]);
  });

  test("moves nodes without creating note associations when none exist", () => {
    const record = makeRecord({ withAssociations: false });
    const result = moveHierarchyDataNode(record, "writing", "personal");

    expect(result.hierarchyData.hierarchy.nodes.writing.parent_id).toBe("personal");
    expect(result.hierarchyData.note_associations).toBeUndefined();
    expect(record.hierarchy.nodes.writing.parent_id).toBe("main");
  });

  test("rejects invalid moves without changing the saved record", () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));

    expect(() => moveHierarchyDataNode(record, "writing", "pencils"))
      .toThrow();
    expect(() => moveHierarchyDataNode(record, "writing", "missing-parent"))
      .toThrow();
    expect(() => moveHierarchyDataNode(record, "missing-node", "personal"))
      .toThrow(HierarchyDataTransactionError);
    expect(record).toEqual(original);
  });

  test("rejects invalid explicit insertion positions without changing the record", () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));

    [-1, 1, 0.5, "0"].forEach(position => {
      expect(() =>
        moveHierarchyDataNode(record, "writing", "personal", position)
      ).toThrow(
        expect.objectContaining({
          code: "INVALID_MOVE_POSITION",
        })
      );
    });

    expect(record).toEqual(original);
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

  test("Undo refreshes user-selected target paths after their parent is renamed in Trash", () => {
    const record = makeRecord();
    record.note_associations.by_note_id["new-note"] = {
      hierarchy_node_id: "writing",
      node_type: T.LEVEL,
      provenance: "user_selected",
      target_path: ["School Supplies", "Writing"],
    };

    const trashed = trashHierarchyDataNode(record, "writing");
    const renamedParent = {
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
    const restored = restoreHierarchyDataTrashEntry(renamedParent, 0);
    expect(restored.hierarchyData.note_associations.by_note_id["new-note"])
      .toEqual({
        hierarchy_node_id: "writing",
        node_type: T.LEVEL,
        provenance: "user_selected",
        target_path: ["School Materials", "Writing"],
      });
    expect(validateSavedHierarchyDataRecord(restored.hierarchyData).valid).toBe(true);
  });

  test("association conflicts abort the entire Undo without overwriting the current link", () => {
    const baseRecord = makeRecord();
    baseRecord.hierarchy = addHierarchyNode(baseRecord.hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "personal",
      id: "personal-writing",
    });
    const trashed = trashHierarchyDataNode(baseRecord, "writing");
    const recordWithNewLink = {
      ...trashed.hierarchyData,
      note_associations: {
        version: 1,
        by_note_id: {
          ...trashed.hierarchyData.note_associations.by_note_id,
          "note-writing": {
            hierarchy_node_id: "personal-writing",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-personal-new",
            reviewed_path: ["School Supplies", "Writing"],
            reviewed_target_path: ["Personal", "Writing"],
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
      .toBe("personal-writing");
  });


  test("refreshes reviewed target paths when an ancestor is renamed before Undo", () => {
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

    const restored = restoreHierarchyDataTrashEntry(changedRecord, 0);
    const associations = restored.hierarchyData.note_associations.by_note_id;

    expect(restored.hierarchyData.hierarchy.nodes.writing).toBeDefined();
    expect(restored.hierarchyData.trash).toHaveLength(0);
    expect(associations["note-writing"]).toMatchObject({
      reviewed_path: ["School Supplies", "Writing"],
      reviewed_target_path: ["School Materials", "Writing"],
    });
    expect(associations["note-pencils"]).toMatchObject({
      reviewed_path: ["School Supplies", "Writing", "Pencils"],
      reviewed_target_path: ["School Materials", "Writing", "Pencils"],
    });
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

  test("restores the selected Trash entry by stable identity after the list order changes", () => {
    const firstTrash = trashHierarchyDataNode(makeRecord(), "writing");
    const secondTrash = trashHierarchyDataNode(
      firstTrash.hierarchyData,
      "personal"
    );
    const reorderedRecord = {
      ...secondTrash.hierarchyData,
      trash: [...secondTrash.hierarchyData.trash].reverse(),
    };
    const selectedEntry = {
      root_id: firstTrash.trashEntry.root_id,
      trashed_at: firstTrash.trashEntry.trashed_at,
    };

    const restored = restoreHierarchyDataTrashEntry(
      reorderedRecord,
      selectedEntry
    );

    expect(restored.restoredRootId).toBe("writing");
    expect(restored.hierarchyData.hierarchy.nodes.writing.name).toBe("Writing");
    expect(restored.hierarchyData.hierarchy.nodes.personal).toBeUndefined();
    expect(restored.hierarchyData.trash).toHaveLength(1);
    expect(restored.hierarchyData.trash[0].root_id).toBe("personal");
    expect(reorderedRecord.hierarchy.nodes.writing).toBeUndefined();
    expect(reorderedRecord.trash.map(entry => entry.root_id)).toEqual([
      "personal",
      "writing",
    ]);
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

  test("saves explicitly reviewed note associations while preserving existing links and record metadata", () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{
        note_id: "new-note",
        path: ["Personal"],
        legacy_node_id: "legacy-personal",
        proposed_hierarchy_node_id: "personal",
        approved_type: T.MAIN,
        reviewed_target_path: ["Personal"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };

    const result = saveReviewedNoteHierarchyAssociations(record, proposal);

    expect(result.savedNoteIds).toEqual(["new-note"]);
    expect(result.associationCount).toBe(4);
    expect(result.hierarchyData.note_associations.by_note_id["new-note"]).toEqual({
      hierarchy_node_id: "personal",
      approved_type: T.MAIN,
      legacy_node_id: "legacy-personal",
      reviewed_path: ["Personal"],
      reviewed_target_path: ["Personal"],
      reviewed: true,
    });
    expect(result.hierarchyData.note_associations.by_note_id["note-writing"])
      .toEqual(original.note_associations.by_note_id["note-writing"]);
    expect(result.hierarchyData.retainedMetadata).toEqual(record.retainedMetadata);
    expect(record).toEqual(original);
    expect(proposal.storage_written).toBe(false);
  });

  test("does not replace a user-selected association during migration review", () => {
    const record = makeRecord();
    record.note_associations.by_note_id["new-note"] = {
      hierarchy_node_id: "personal",
      node_type: T.MAIN,
      provenance: "user_selected",
      target_path: ["Personal"],
    };
    const original = JSON.parse(JSON.stringify(record));
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{
        note_id: "new-note",
        path: ["Personal"],
        legacy_node_id: "legacy-personal",
        proposed_hierarchy_node_id: "personal",
        approved_type: T.MAIN,
        reviewed_target_path: ["Personal"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };

    expect(() => saveReviewedNoteHierarchyAssociations(record, proposal))
      .toThrow(HierarchyDataTransactionError);
    expect(record).toEqual(original);
  });

  test("rejects proposals that are not explicitly marked read-only and reviewed", () => {
    const record = makeRecord();
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [],
    };

    try {
      saveReviewedNoteHierarchyAssociations(record, {
        ...proposal,
        storage_written: true,
      });
      throw new Error("Expected invalid proposal to be rejected.");
    } catch (error) {
      expect(error.code).toBe("INVALID_ASSOCIATION_REVIEW_PROPOSAL");
    }
  });

  test("rejects reviewed associations that target a missing or mismatched node", () => {
    const record = makeRecord();
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{
        note_id: "bad-note",
        path: ["Personal"],
        legacy_node_id: "legacy-personal",
        proposed_hierarchy_node_id: "missing-node",
        approved_type: T.MAIN,
        reviewed_target_path: ["Personal"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };

    expect(() => saveReviewedNoteHierarchyAssociations(record, proposal))
      .toThrow(HierarchyDataTransactionError);
    expect(record.note_associations.by_note_id["note-personal"]).toBeDefined();
  });

  test("refuses to save a new legacy category against a target already owned by another category", () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{
        note_id: "new-legacy-note",
        path: ["Different Legacy Category"],
        legacy_node_id: "legacy-different",
        proposed_hierarchy_node_id: "personal",
        approved_type: T.MAIN,
        reviewed_target_path: ["Personal"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };

    expect(() => saveReviewedNoteHierarchyAssociations(record, proposal))
      .toThrow(HierarchyDataTransactionError);
    expect(record).toEqual(original);
  });

  test("does not erase existing associations when a proposal has no approved links", () => {
    const record = makeRecord();
    const originalAssociations = JSON.parse(JSON.stringify(record.note_associations));
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{
        note_id: "unresolved-note",
        path: ["Unknown"],
        association_status: "NOTE_PATH_UNRESOLVED",
      }],
    };

    const result = saveReviewedNoteHierarchyAssociations(record, proposal);

    expect(result.savedNoteIds).toEqual([]);
    expect(result.hierarchyData.note_associations).toEqual(originalAssociations);
  });


  test("supports repeated Trash and Undo cycles without duplicating permanent IDs", () => {
    const firstTrash = trashHierarchyDataNode(makeRecord(), "writing");
    expect(validateSavedHierarchyDataRecord(firstTrash.hierarchyData).valid).toBe(true);

    const firstUndo = restoreHierarchyDataTrashEntry(firstTrash.hierarchyData, 0);
    expect(firstUndo.hierarchyData.hierarchy.nodes.writing.id).toBe("writing");
    expect(firstUndo.hierarchyData.trash).toEqual([]);

    const secondTrash = trashHierarchyDataNode(firstUndo.hierarchyData, "writing");
    expect(secondTrash.hierarchyData.trash).toHaveLength(1);
    expect(Object.keys(secondTrash.hierarchyData.trash[0].nodes).sort())
      .toEqual(["pencils", "writing"]);
    expect(validateSavedHierarchyDataRecord(secondTrash.hierarchyData).valid)
      .toBe(true);

    const secondUndo = restoreHierarchyDataTrashEntry(secondTrash.hierarchyData, 0);
    expect(secondUndo.hierarchyData.hierarchy.nodes.writing.id).toBe("writing");
    expect(secondUndo.hierarchyData.hierarchy.nodes.pencils.parent_id).toBe("writing");
    expect(secondUndo.hierarchyData.trash).toEqual([]);
    expect(validateSavedHierarchyDataRecord(secondUndo.hierarchyData).valid)
      .toBe(true);
  });

  test("rejects an active node reusing an ID still held by a Trash entry", () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "writing");
    const reusedHierarchy = addHierarchyNode(trashed.hierarchyData.hierarchy, {
      type: T.LEVEL,
      name: "Replacement",
      parentId: "main",
      id: "writing",
    });
    const conflictingRecord = {
      ...trashed.hierarchyData,
      hierarchy: reusedHierarchy,
    };

    expect(validateSavedHierarchyDataRecord(conflictingRecord).valid).toBe(false);
    expect(() => trashHierarchyDataNode(conflictingRecord, "personal"))
      .toThrow(HierarchyDataTransactionError);
    expect(conflictingRecord.hierarchy.nodes.writing.name).toBe("Replacement");
    expect(conflictingRecord.trash).toHaveLength(1);
  });

  test("rejects overlapping permanent IDs across separate Trash entries", () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "writing");
    const overlappingRecord = {
      ...trashed.hierarchyData,
      trash: [
        ...trashed.hierarchyData.trash,
        {
          ...trashed.hierarchyData.trash[0],
          trashed_at: "2026-12-02T00:00:00.000Z",
        },
      ],
    };

    expect(validateSavedHierarchyDataRecord(overlappingRecord).valid).toBe(false);
    expect(() => restoreHierarchyDataTrashEntry(overlappingRecord, 0))
      .toThrow(HierarchyDataTransactionError);
    expect(overlappingRecord.trash).toHaveLength(2);
  });

});
