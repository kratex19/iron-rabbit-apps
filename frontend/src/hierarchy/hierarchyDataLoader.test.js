import { createEmptyHierarchy, addHierarchyNode, trashHierarchyNode, HIERARCHY_TYPES as T } from "./hierarchyModel";
import { loadHierarchyRenderData, validateSavedHierarchyDataRecord } from "./hierarchyDataLoader";

const makeRecord = () => {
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
    id: "level",
  });

  return {
    version: 1,
    hierarchy,
    trash: [],
  };
};

describe("saved hierarchy render data loader", () => {
  test("exposes complete read-only record validation for transaction callers", () => {
    const validRecord = makeRecord();
    expect(validateSavedHierarchyDataRecord(validRecord)).toEqual({
      valid: true,
      error: null,
    });

    const invalidRecord = {
      ...validRecord,
      trash: [null],
    };
    expect(validateSavedHierarchyDataRecord(invalidRecord)).toEqual({
      valid: false,
      error: "Saved hierarchy record does not contain valid Trash entries.",
    });
    expect(invalidRecord.trash).toEqual([null]);
  });

  test("loads the saved active hierarchy and builds its render tree", async () => {
    const record = makeRecord();
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(result.hierarchyData).toEqual(record);
    expect(result.renderTree).toHaveLength(1);
    expect(result.renderTree[0]).toMatchObject({
      id: "main",
      name: "School Supplies",
      label: "M",
    });
    expect(result.renderTree[0].children[0]).toMatchObject({
      id: "level",
      name: "Writing",
      label: "L1",
    });
    expect(result.trash).toEqual(record.trash);
  });

  test("accepts and exposes valid reviewed note associations", async () => {
    const record = makeRecord();
    record.note_associations = {
      version: 1,
      by_note_id: {
        "note-main": {
          hierarchy_node_id: "main",
          approved_type: "M",
          legacy_node_id: "legacy-main",
          reviewed_path: ["School Supplies"],
          reviewed: true,
        },
      },
    };
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.noteAssociations).toEqual(record.note_associations);
    expect(result.hierarchyData.note_associations).toEqual(record.note_associations);
  });

  test("accepts and exposes a valid user-selected permanent-ID association", async () => {
    const record = makeRecord();
    record.note_associations = {
      version: 1,
      by_note_id: {
        "new-note": {
          hierarchy_node_id: "level",
          node_type: T.LEVEL,
          provenance: "user_selected",
          target_path: ["School Supplies", "Writing"],
        },
      },
    };
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.noteAssociations).toEqual(record.note_associations);
    expect(result.hierarchyData.note_associations.by_note_id["new-note"])
      .toEqual(record.note_associations.by_note_id["new-note"]);
  });

  test("continues to load older hierarchy records without note associations", async () => {
    const record = makeRecord();
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.noteAssociations).toBeNull();
    expect(result.hierarchyData).toEqual(record);
  });

  test("rejects saved note associations that do not match the permanent hierarchy", async () => {
    const record = makeRecord();
    record.note_associations = {
      version: 1,
      by_note_id: {
        "note-main": {
          hierarchy_node_id: "missing-node",
          approved_type: "M",
          legacy_node_id: "legacy-main",
          reviewed_path: ["School Supplies"],
          reviewed: true,
        },
      },
    };
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record contains invalid note associations.");
  });

  test("returns an empty render tree when no hierarchy has been saved", async () => {
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(null),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.hierarchyData).toBeNull();
    expect(result.renderTree).toEqual([]);
    expect(result.trash).toEqual([]);
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
  });

  test("rejects a saved record without a valid active hierarchy", async () => {
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue({
        version: 1,
        hierarchy: null,
        trash: [],
      }),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain a valid hierarchy.");
  });

  test("accepts and preserves a Trash entry produced by the hierarchy model", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    record.trash = [trashed.trashEntry];
    const originalTrashEntry = JSON.parse(JSON.stringify(trashed.trashEntry));
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.trash).toEqual([originalTrashEntry]);
    expect(result.hierarchyData.trash[0]).toBe(trashed.trashEntry);
    expect(result.renderTree[0].children).toEqual([]);
  });

  test("preserves every node and field in a multi-node Trash subtree", async () => {
    const record = makeRecord();
    let hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "level",
      id: "nested-level",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Yellow Pencils",
      parentId: "nested-level",
      id: "deep-level",
    });
    const trashed = trashHierarchyNode(hierarchy, "level");
    record.hierarchy = trashed.state;
    record.trash = [trashed.trashEntry];
    const expectedEntry = JSON.parse(JSON.stringify(trashed.trashEntry));
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.trash[0]).toEqual(expectedEntry);
    expect(Object.keys(result.trash[0].nodes).sort()).toEqual([
      "deep-level",
      "level",
      "nested-level",
    ]);
  });

  test("accepts a valid multi-level archived subtree and preserves its relationships", async () => {
    const record = makeRecord();
    const hierarchyWithChild = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "level",
      id: "nested-level",
    });
    const trashed = trashHierarchyNode(hierarchyWithChild, "level");
    record.hierarchy = trashed.state;
    record.trash = [trashed.trashEntry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.trash).toHaveLength(1);
    expect(result.trash[0].nodes.level.children_ids).toEqual(["nested-level"]);
    expect(result.trash[0].nodes["nested-level"].parent_id).toBe("level");
    expect(result.trash[0].nodes["nested-level"].id).toBe("nested-level");
  });

  test("rejects the same permanent ID appearing in multiple Trash entries", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    record.trash = [
      trashed.trashEntry,
      JSON.parse(JSON.stringify(trashed.trashEntry)),
    ];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a permanent ID appearing in both the active hierarchy and Trash", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = addHierarchyNode(trashed.state, {
      type: T.LEVEL,
      name: "Replacement",
      parentId: "main",
      id: "level",
    });
    record.trash = [trashed.trashEntry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a saved record containing a malformed Trash entry", async () => {
    const record = makeRecord();
    record.trash = [null];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a Trash node whose child reference is missing from the archived subtree", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes.level.children_ids = ["missing-child"];
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects an archived Trash node with an unknown hierarchy type", async () => {
    const record = makeRecord();
    const hierarchyWithChild = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "level",
      id: "nested-level",
    });
    const trashed = trashHierarchyNode(hierarchyWithChild, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes["nested-level"].type = "UNKNOWN";
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects an archived Trash parent-child type combination that is not allowed", async () => {
    const record = makeRecord();
    const hierarchyWithChild = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "level",
      id: "nested-level",
    });
    const trashed = trashHierarchyNode(hierarchyWithChild, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes["nested-level"].type = T.MAIN;
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects duplicate child references inside an archived Trash node", async () => {
    const record = makeRecord();
    const hierarchyWithChild = addHierarchyNode(record.hierarchy, {
      type: T.LEVEL,
      name: "Pencils",
      parentId: "level",
      id: "nested-level",
    });
    const trashed = trashHierarchyNode(hierarchyWithChild, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes.level.children_ids = ["nested-level", "nested-level"];
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects an archived Trash node that is disconnected from the archived root", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes.orphan = {
      id: "orphan",
      parent_id: "missing-parent",
      children_ids: [],
      name: "Disconnected node",
    };
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a Trash root node whose ID differs from the entry root_id", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes[entry.root_id].id = "different-root-id";
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a Trash entry when its recorded root node is missing", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    delete entry.nodes[entry.root_id];
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a Trash root whose parent metadata does not match the archived node", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.original_parent_id = "different-parent";
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a non-Main Trash root with no original parent", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "main");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes.main.type = T.SUBCATEGORY;
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a Trash root whose original parent is inside its subtree", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "main");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.original_parent_id = "level";
    entry.nodes.main.parent_id = "level";
    entry.nodes.level.children_ids = ["main"];
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("rejects a Trash node whose map key does not match its permanent ID", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    const entry = JSON.parse(JSON.stringify(trashed.trashEntry));
    entry.nodes["wrong-key"] = { ...entry.nodes.level, id: "different-id" };
    record.trash = [entry];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

  test("does not modify the saved hierarchy record while building render data", async () => {
    const record = makeRecord();
    const original = JSON.parse(JSON.stringify(record));
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await loadHierarchyRenderData(storage);

    expect(record).toEqual(original);
    expect(storage).toEqual({
      getHierarchyData: expect.any(Function),
    });
  });

  test("does not create or save hierarchy data during a read", async () => {
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(null),
      saveHierarchyData: jest.fn(),
    };

    await loadHierarchyRenderData(storage);

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(storage.saveHierarchyData).not.toHaveBeenCalled();
  });

  test("accepts a valid note-association snapshot attached to a Trash entry", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    record.trash = [{
      ...trashed.trashEntry,
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "level",
            approved_type: T.LEVEL,
            legacy_node_id: "legacy-writing",
            reviewed_path: ["School Supplies", "Writing"],
            reviewed: true,
          },
        },
      },
    }];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    const result = await loadHierarchyRenderData(storage);

    expect(result.trash[0].note_associations).toEqual(
      record.trash[0].note_associations
    );
  });

  test("rejects a Trash association snapshot that points outside its subtree", async () => {
    const record = makeRecord();
    const trashed = trashHierarchyNode(record.hierarchy, "level");
    record.hierarchy = trashed.state;
    record.trash = [{
      ...trashed.trashEntry,
      note_associations: {
        version: 1,
        by_note_id: {
          "note-writing": {
            hierarchy_node_id: "main",
            approved_type: T.MAIN,
            legacy_node_id: "legacy-main",
            reviewed_path: ["School Supplies"],
            reviewed: true,
          },
        },
      },
    }];
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
    };

    await expect(loadHierarchyRenderData(storage))
      .rejects.toThrow("Saved hierarchy record does not contain valid Trash entries.");
  });

});
