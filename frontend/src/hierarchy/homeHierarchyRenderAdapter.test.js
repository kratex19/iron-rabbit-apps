import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import { buildHierarchyRenderTree } from "./hierarchyTreeView";
import { buildHomeHierarchyRenderData } from "./homeHierarchyRenderAdapter";
import { trashHierarchyDataNode } from "./hierarchyDataTransactions";

function makeFixture() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "Work",
    id: "id-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.SUBCATEGORY,
    name: "Projects",
    parentId: "id-work",
    id: "id-projects",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.LEVEL,
    name: "Current",
    parentId: "id-projects",
    id: "id-current",
  });

  const hierarchyData = {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: {
      version: 1,
      by_note_id: {
        "note-work": {
          hierarchy_node_id: "id-work",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
        "note-project": {
          hierarchy_node_id: "id-projects",
          approved_type: T.SUBCATEGORY,
          legacy_node_id: "legacy-projects",
          reviewed_path: ["Work", "Projects"],
          reviewed_target_path: ["Work", "Projects"],
          reviewed: true,
        },
        "note-current": {
          hierarchy_node_id: "id-current",
          approved_type: T.LEVEL,
          legacy_node_id: "legacy-current",
          reviewed_path: ["Work", "Projects", "Current"],
          reviewed_target_path: ["Work", "Projects", "Current"],
          reviewed: true,
        },
        "note-pinned": {
          hierarchy_node_id: "id-work",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
      },
    },
  };

  return {
    hierarchyData,
    renderTree: buildHierarchyRenderTree(hierarchy),
  };
}

describe("read-only Home hierarchy render adapter", () => {
  test("attaches existing notes to the exact permanent-ID nodes recursively", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const work = { id: "note-work", category_path: ["Work"] };
    const project = {
      id: "note-project",
      category_path: ["Work", "Projects"],
    };
    const current = {
      id: "note-current",
      category_path: ["Work", "Projects", "Current"],
    };

    const result = buildHomeHierarchyRenderData(
      renderTree,
      [work, project, current],
      hierarchyData
    );

    expect(result.tree[0].notes).toEqual([work]);
    expect(result.tree[0].children[0].notes).toEqual([project]);
    expect(result.tree[0].children[0].children[0].notes).toEqual([current]);
    expect(result.resolved_note_ids).toEqual([
      "note-work",
      "note-project",
      "note-current",
    ]);
    expect(result.unresolved_notes).toEqual([]);
  });

  test("places a user-selected note under its permanent node even without a legacy category path", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const note = {
      id: "new-user-selected-note",
      title: "Independent title",
    };
    hierarchyData.note_associations.by_note_id[note.id] = {
      hierarchy_node_id: "id-projects",
      node_type: T.SUBCATEGORY,
      provenance: "user_selected",
      target_path: ["Work", "Projects"],
    };

    const result = buildHomeHierarchyRenderData(
      renderTree,
      [note],
      hierarchyData
    );

    expect(result.tree[0].children[0].notes).toEqual([note]);
    expect(result.uncategorized_notes).toEqual([]);
    expect(result.unresolved_notes).toEqual([]);
    expect(result.resolved_note_ids).toEqual([note.id]);
  });

  test("retains empty hierarchy nodes and preserves the supplied note subset", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const visible = { id: "note-work", category_path: ["Work"] };
    const filteredOut = {
      id: "note-project",
      category_path: ["Work", "Projects"],
    };

    const result = buildHomeHierarchyRenderData(
      renderTree,
      [visible],
      hierarchyData
    );

    expect(result.tree).toHaveLength(1);
    expect(result.tree[0].notes).toEqual([visible]);
    expect(result.tree[0].children).toHaveLength(1);
    expect(result.tree[0].children[0].notes).toEqual([]);
    expect(result.tree[0].children[0].children[0].notes).toEqual([]);
    expect(result.resolved_note_ids).toEqual(["note-work"]);
    expect(result.unresolved_notes).toEqual([]);
    expect(result.tree.some(node => node.notes.includes(filteredOut))).toBe(false);
  });

  test("returns pinned notes separately and does not attach them to category nodes", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const pinned = {
      id: "note-pinned",
      category_path: ["Work"],
      pinned: true,
    };

    const result = buildHomeHierarchyRenderData(
      renderTree,
      [pinned],
      hierarchyData
    );

    expect(result.pinned_notes).toEqual([pinned]);
    expect(result.tree[0].notes).toEqual([]);
    expect(result.unresolved_notes).toEqual([]);
    expect(result.resolved_note_ids).toEqual([]);
  });

  test("separates truly Uncategorized notes from Needs Review notes", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const noPath = { id: "note-no-path", title: "No category fields" };
    const emptyPath = {
      id: "note-empty-path",
      title: "Empty category path",
      category: "",
      subcategory: "",
      category_path: ["", "  "],
    };
    const pinnedUncategorized = {
      id: "note-pinned-uncategorized",
      title: "Pinned loose note",
      category_path: [],
      pinned: true,
    };
    const malformedPath = {
      id: "note-malformed-path",
      title: "Malformed path needs review",
      category: "",
      subcategory: "",
      category_path: null,
    };

    const result = buildHomeHierarchyRenderData(
      renderTree,
      [noPath, emptyPath, pinnedUncategorized, malformedPath],
      hierarchyData
    );

    expect(result.uncategorized_notes).toEqual([noPath, emptyPath]);
    expect(result.pinned_notes).toEqual([pinnedUncategorized]);
    expect(result.unresolved_notes).toEqual([malformedPath]);
    expect(result.resolved_note_ids).toEqual([]);
  });

  test("keeps unreviewed or stale-path notes explicit and unresolved", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const stale = {
      id: "note-work",
      category_path: ["Work", "Renamed"],
    };
    const unreviewed = {
      id: "not-reviewed",
      category_path: ["Work"],
    };

    const result = buildHomeHierarchyRenderData(
      renderTree,
      [stale, unreviewed],
      hierarchyData
    );

    expect(result.tree[0].notes).toEqual([]);
    expect(result.unresolved_notes).toEqual([stale, unreviewed]);
    expect(result.resolved_note_ids).toEqual([]);
  });

  test("keeps notes from a trashed hierarchy subtree unresolved and available", () => {
    const { hierarchyData } = makeFixture();
    const note = {
      id: "note-project",
      category_path: ["Work", "Projects"],
      title: "Keep this note available",
    };
    const descendantNote = {
      id: "note-current",
      category_path: ["Work", "Projects", "Current"],
      title: "Keep descendant note available",
    };

    const trashed = trashHierarchyDataNode(hierarchyData, "id-projects");
    const renderTree = buildHierarchyRenderTree(trashed.hierarchyData.hierarchy);
    const result = buildHomeHierarchyRenderData(
      renderTree,
      [note, descendantNote],
      trashed.hierarchyData
    );

    expect(trashed.removedNoteIds.sort()).toEqual(["note-current", "note-project"]);
    expect(result.tree[0].notes).toEqual([]);
    expect(result.unresolved_notes).toEqual([note, descendantNote]);
    expect(result.unresolved_notes[0]).toBe(note);
    expect(result.unresolved_notes[1]).toBe(descendantNote);
    expect(note.category_path).toEqual(["Work", "Projects"]);
    expect(note.title).toBe("Keep this note available");
    expect(descendantNote.category_path).toEqual(["Work", "Projects", "Current"]);
    expect(descendantNote.title).toBe("Keep descendant note available");
  });

  test("does not mutate the render tree, notes, or hierarchy data", () => {
    const { hierarchyData, renderTree } = makeFixture();
    const note = {
      id: "note-project",
      category_path: ["Work", "Projects"],
      details: { unchanged: true },
    };
    const originalTree = JSON.parse(JSON.stringify(renderTree));
    const originalNote = JSON.parse(JSON.stringify(note));
    const originalHierarchy = JSON.parse(JSON.stringify(hierarchyData));

    buildHomeHierarchyRenderData(renderTree, [note], hierarchyData);

    expect(renderTree).toEqual(originalTree);
    expect(note).toEqual(originalNote);
    expect(hierarchyData).toEqual(originalHierarchy);
  });

  test("rejects invalid tree and note collection inputs", () => {
    const { hierarchyData, renderTree } = makeFixture();

    expect(() =>
      buildHomeHierarchyRenderData(null, [], hierarchyData)
    ).toThrow("Hierarchy render tree must be provided as an array.");
    expect(() =>
      buildHomeHierarchyRenderData(renderTree, null, hierarchyData)
    ).toThrow("Eligible Home notes must be provided as an array.");
  });
});
