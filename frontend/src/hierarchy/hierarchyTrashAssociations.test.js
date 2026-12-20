import {
  detachAssociationsForHierarchyTrash,
  restoreAssociationsFromHierarchyTrash,
} from "./hierarchyTrashAssociations";

const workAssociation = {
  hierarchy_node_id: "work",
  approved_type: "M",
  legacy_node_id: "legacy-work",
  reviewed_path: ["Work"],
  reviewed: true,
};
const projectAssociation = {
  hierarchy_node_id: "projects",
  approved_type: "SC",
  legacy_node_id: "legacy-projects",
  reviewed_path: ["Work", "Projects"],
  reviewed: true,
};
const unrelatedAssociation = {
  hierarchy_node_id: "personal",
  approved_type: "M",
  legacy_node_id: "legacy-personal",
  reviewed_path: ["Personal"],
  reviewed: true,
};

function makeAssociations() {
  return {
    version: 1,
    by_note_id: {
      "note-work": workAssociation,
      "note-project": projectAssociation,
      "note-personal": unrelatedAssociation,
    },
  };
}

function makeTrashEntry() {
  return {
    root_id: "work",
    original_parent_id: null,
    original_position: 0,
    nodes: {
      work: { id: "work", type: "M", name: "Work", children_ids: ["projects"] },
      projects: { id: "projects", type: "SC", name: "Projects", parent_id: "work", children_ids: [] },
    },
    trashed_at: "2026-12-01T12:00:00.000Z",
  };
}

describe("reversible note associations for hierarchy Trash", () => {
  test("detaches only associations targeting the trashed subtree", () => {
    const result = detachAssociationsForHierarchyTrash(
      makeAssociations(),
      makeTrashEntry()
    );

    expect(result.removedNoteIds.sort()).toEqual(["note-project", "note-work"]);
    expect(result.associations).toEqual({
      version: 1,
      by_note_id: { "note-personal": unrelatedAssociation },
    });
    expect(result.trashEntry.note_associations.by_note_id).toEqual({
      "note-work": workAssociation,
      "note-project": projectAssociation,
    });
  });

  test("preserves exact association metadata for Undo", () => {
    const result = detachAssociationsForHierarchyTrash(
      makeAssociations(),
      makeTrashEntry()
    );

    expect(result.trashEntry.note_associations).toEqual({
      version: 1,
      by_note_id: {
        "note-work": workAssociation,
        "note-project": projectAssociation,
      },
    });
  });

  test("restores the saved associations without changing unrelated links", () => {
    const detached = detachAssociationsForHierarchyTrash(
      makeAssociations(),
      makeTrashEntry()
    );
    const restored = restoreAssociationsFromHierarchyTrash(
      detached.associations,
      detached.trashEntry
    );

    expect(restored.associations).toEqual(makeAssociations());
    expect(restored.restoredNoteIds.sort()).toEqual(["note-project", "note-work"]);
    expect(restored.conflicts).toEqual([]);
  });

  test("does not overwrite a current association when restoring", () => {
    const detached = detachAssociationsForHierarchyTrash(
      makeAssociations(),
      makeTrashEntry()
    );
    const current = {
      version: 1,
      by_note_id: {
        ...detached.associations.by_note_id,
        "note-work": {
          ...unrelatedAssociation,
          hierarchy_node_id: "personal",
        },
      },
    };

    const restored = restoreAssociationsFromHierarchyTrash(
      current,
      detached.trashEntry
    );

    expect(restored.conflicts).toEqual(["note-work"]);
    expect(restored.restoredNoteIds).toEqual(["note-project"]);
    expect(restored.associations.by_note_id["note-work"]).toEqual({
      ...unrelatedAssociation,
      hierarchy_node_id: "personal",
    });
    expect(restored.associations.by_note_id["note-project"]).toEqual(projectAssociation);
  });

  test("supports special note IDs without prototype-key collisions", () => {
    const associations = {
      version: 1,
      by_note_id: {},
    };
    Object.defineProperty(associations.by_note_id, "__proto__", {
      value: workAssociation,
      enumerable: true,
      configurable: true,
      writable: true,
    });

    const detached = detachAssociationsForHierarchyTrash(
      associations,
      makeTrashEntry()
    );
    const restored = restoreAssociationsFromHierarchyTrash(
      detached.associations,
      detached.trashEntry
    );

    expect(Object.prototype.hasOwnProperty.call(
      restored.associations.by_note_id,
      "__proto__"
    )).toBe(true);
    expect(restored.associations.by_note_id["__proto__"]).toEqual(workAssociation);
  });

  test("does not mutate the association record or Trash entry", () => {
    const associations = makeAssociations();
    const trashEntry = makeTrashEntry();
    const originalAssociations = JSON.parse(JSON.stringify(associations));
    const originalTrashEntry = JSON.parse(JSON.stringify(trashEntry));

    detachAssociationsForHierarchyTrash(associations, trashEntry);

    expect(associations).toEqual(originalAssociations);
    expect(trashEntry).toEqual(originalTrashEntry);
  });

  test("rejects malformed association records and missing Trash node maps", () => {
    expect(() => detachAssociationsForHierarchyTrash(
      { version: 2, by_note_id: {} },
      makeTrashEntry()
    )).toThrow("Note associations must be a version 1 by_note_id record.");

    expect(() => detachAssociationsForHierarchyTrash(
      makeAssociations(),
      { root_id: "work" }
    )).toThrow("A hierarchy Trash entry with nodes is required.");
  });

  test("rejects a missing or malformed association snapshot during restore", () => {
    expect(() => restoreAssociationsFromHierarchyTrash(
      makeAssociations(),
      makeTrashEntry()
    )).toThrow("Hierarchy Trash entry has no valid association snapshot.");
  });

  test("preserves distinct legacy and permanent target paths through Trash and Undo", () => {
    const careerAssociation = {
      hierarchy_node_id: "career",
      approved_type: "M",
      legacy_node_id: "legacy-work",
      reviewed_path: ["Work"],
      reviewed_target_path: ["Career"],
      reviewed: true,
    };
    const associations = {
      version: 1,
      by_note_id: { "note-work": careerAssociation },
    };
    const trashEntry = {
      root_id: "career",
      original_parent_id: null,
      original_position: 0,
      nodes: {
        career: { id: "career", type: "M", name: "Career", children_ids: [] },
      },
      trashed_at: "2026-12-02T12:00:00.000Z",
    };

    const detached = detachAssociationsForHierarchyTrash(associations, trashEntry);
    expect(detached.trashEntry.note_associations.by_note_id["note-work"])
      .toEqual(careerAssociation);
    expect(detached.associations.by_note_id).toEqual({});

    const restored = restoreAssociationsFromHierarchyTrash(
      detached.associations,
      detached.trashEntry
    );
    expect(restored.associations.by_note_id["note-work"]).toEqual(careerAssociation);
    expect(restored.restoredNoteIds).toEqual(["note-work"]);
    expect(restored.conflicts).toEqual([]);
  });

  test("detaches and restores user-selected associations without legacy review fields", () => {
    const userSelectedAssociation = {
      hierarchy_node_id: "work",
      node_type: "M",
      provenance: "user_selected",
      target_path: ["Work"],
    };
    const associations = {
      version: 1,
      by_note_id: {
        "new-note": userSelectedAssociation,
        "note-personal": unrelatedAssociation,
      },
    };

    const detached = detachAssociationsForHierarchyTrash(
      associations,
      makeTrashEntry()
    );
    expect(detached.associations.by_note_id).toEqual({
      "note-personal": unrelatedAssociation,
    });
    expect(detached.trashEntry.note_associations.by_note_id["new-note"])
      .toEqual(userSelectedAssociation);

    const restored = restoreAssociationsFromHierarchyTrash(
      detached.associations,
      detached.trashEntry
    );
    expect(restored.associations.by_note_id["new-note"])
      .toEqual(userSelectedAssociation);
    expect(restored.restoredNoteIds).toEqual(["new-note"]);
    expect(restored.conflicts).toEqual([]);
  });

  test("rejects empty legacy paths and blank legacy node IDs before Trash detaches links", () => {
    const emptyPath = makeAssociations();
    emptyPath.by_note_id["note-work"] = {
      ...workAssociation,
      reviewed_path: [],
    };
    expect(() => detachAssociationsForHierarchyTrash(
      emptyPath,
      makeTrashEntry()
    )).toThrow("Invalid reviewed note association: note-work");

    const blankLegacyId = makeAssociations();
    blankLegacyId.by_note_id["note-work"] = {
      ...workAssociation,
      legacy_node_id: "   ",
    };
    expect(() => detachAssociationsForHierarchyTrash(
      blankLegacyId,
      makeTrashEntry()
    )).toThrow("Invalid reviewed note association: note-work");
  });
});
