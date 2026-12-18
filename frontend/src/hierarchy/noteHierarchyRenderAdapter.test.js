import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import { buildNoteHierarchyRenderData } from "./noteHierarchyRenderAdapter";

function makeHierarchyData() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "Work",
    id: "node-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.SUBCATEGORY,
    name: "Projects",
    parentId: "node-work",
    id: "node-projects",
  });

  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: {
      version: 1,
      by_note_id: {
        "note-one": {
          hierarchy_node_id: "node-work",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: true,
        },
        "note-two": {
          hierarchy_node_id: "node-work",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: true,
        },
        "note-project": {
          hierarchy_node_id: "node-projects",
          approved_type: T.SUBCATEGORY,
          legacy_node_id: "legacy-projects",
          reviewed_path: ["Work", "Projects"],
          reviewed: true,
        },
      },
    },
  };
}

describe("read-only note hierarchy render adapter", () => {
  test("groups notes by reviewed permanent hierarchy ID", () => {
    const hierarchyData = makeHierarchyData();
    const first = { id: "note-one", category_path: ["Work"], title: "First" };
    const second = { id: "note-two", category_path: ["Work"], title: "Second" };
    const project = {
      id: "note-project",
      category_path: ["Work", "Projects"],
      title: "Project",
    };

    const result = buildNoteHierarchyRenderData(
      [first, second, project],
      hierarchyData
    );

    expect(result.by_hierarchy_node_id["node-work"]).toEqual([first, second]);
    expect(result.by_hierarchy_node_id["node-projects"]).toEqual([project]);
    expect(result.resolved_note_ids).toEqual([
      "note-one",
      "note-two",
      "note-project",
    ]);
    expect(result.unresolved_notes).toEqual([]);
  });

  test("groups user-selected notes by permanent ID without requiring a legacy category path", () => {
    const hierarchyData = makeHierarchyData();
    const selected = {
      id: "new-selected-note",
      title: "Independent title",
    };
    hierarchyData.note_associations.by_note_id[selected.id] = {
      hierarchy_node_id: "node-projects",
      node_type: T.SUBCATEGORY,
      provenance: "user_selected",
      target_path: ["Work", "Projects"],
    };

    const result = buildNoteHierarchyRenderData([selected], hierarchyData);

    expect(result.by_hierarchy_node_id["node-projects"]).toEqual([selected]);
    expect(result.resolved_note_ids).toEqual([selected.id]);
    expect(result.unresolved_notes).toEqual([]);
  });

  test("leaves changed-path and unreviewed notes unresolved", () => {
    const hierarchyData = makeHierarchyData();
    const changed = {
      id: "note-project",
      category_path: ["Work", "Renamed Projects"],
    };
    const unreviewed = {
      id: "not-reviewed",
      category_path: ["Work"],
    };

    const result = buildNoteHierarchyRenderData(
      [changed, unreviewed],
      hierarchyData
    );

    expect(result.by_hierarchy_node_id).toEqual({});
    expect(result.resolved_note_ids).toEqual([]);
    expect(result.unresolved_notes).toEqual([changed, unreviewed]);
  });

  test("does not resolve duplicate note IDs because identity is ambiguous", () => {
    const hierarchyData = makeHierarchyData();
    const first = { id: "note-one", category_path: ["Work"] };
    const duplicate = { id: "note-one", category_path: ["Work"] };

    const result = buildNoteHierarchyRenderData(
      [first, duplicate],
      hierarchyData
    );

    expect(result.by_hierarchy_node_id).toEqual({});
    expect(result.resolved_note_ids).toEqual([]);
    expect(result.unresolved_notes).toEqual([first, duplicate]);
  });

  test("leaves every note unresolved when no saved hierarchy associations exist", () => {
    const first = { id: "note-one", category_path: ["Work"] };
    const second = { id: "note-two", category_path: ["Other"] };

    const result = buildNoteHierarchyRenderData(
      [first, second],
      { version: 1, hierarchy: makeHierarchyData().hierarchy, trash: [] }
    );

    expect(result).toEqual({
      by_hierarchy_node_id: {},
      unresolved_notes: [first, second],
      resolved_note_ids: [],
    });
  });

  test("does not mutate notes or saved hierarchy data", () => {
    const hierarchyData = makeHierarchyData();
    const notes = [
      { id: "note-one", category_path: ["Work"], metadata: { keep: true } },
      { id: "note-project", category_path: ["Work", "Projects"] },
    ];
    const originalNotes = JSON.parse(JSON.stringify(notes));
    const originalHierarchyData = JSON.parse(JSON.stringify(hierarchyData));

    buildNoteHierarchyRenderData(notes, hierarchyData);

    expect(notes).toEqual(originalNotes);
    expect(hierarchyData).toEqual(originalHierarchyData);
  });

  test("supports special-character note and hierarchy IDs safely", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Work",
      id: "node-proto",
    });
    const hierarchyData = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {},
      },
    };
    Object.defineProperty(hierarchyData.note_associations.by_note_id, "__proto__", {
      value: {
        hierarchy_node_id: "node-proto",
        approved_type: T.MAIN,
        legacy_node_id: "legacy-work",
        reviewed_path: ["Work"],
        reviewed: true,
      },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const note = { id: "__proto__", category_path: ["Work"] };

    const result = buildNoteHierarchyRenderData([note], hierarchyData);

    expect(result.by_hierarchy_node_id["node-proto"]).toEqual([note]);
    expect(result.resolved_note_ids).toEqual(["__proto__"]);
    expect(result.unresolved_notes).toEqual([]);
  });

  test("requires notes to be an array", () => {
    expect(() => buildNoteHierarchyRenderData(null, makeHierarchyData()))
      .toThrow("Notes must be provided as an array.");
  });
});
