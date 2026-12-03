import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import { buildHomeHierarchyRenderData } from "./homeHierarchyRenderAdapter";
import { shouldUsePermanentHomeHierarchy } from "./homeHierarchyRendererSelection";

function makeSavedHierarchy() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "Work",
    id: "node-work",
  });

  return {
    hierarchyData: {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {
          "note-work": {
            hierarchy_node_id: "node-work",
            approved_type: T.MAIN,
            legacy_node_id: "legacy-work",
            reviewed_path: ["Work"],
            reviewed: true,
          },
        },
      },
    },
    renderTree: [{
      id: "node-work",
      type: T.MAIN,
      name: "Work",
      depth: 0,
      accordion_open: false,
      children: [],
    }],
  };
}

describe("Home permanent hierarchy projection and renderer selection", () => {
  const baseSelection = {
    groupByCategory: true,
    viewMode: "list",
    filterBy: "all",
  };

  test("selects the permanent renderer only when the Home projection has a saved tree", () => {
    const { renderTree, hierarchyData } = makeSavedHierarchy();
    const projection = buildHomeHierarchyRenderData(
      renderTree,
      [{ id: "note-work", category_path: ["Work"] }],
      hierarchyData
    );

    expect(shouldUsePermanentHomeHierarchy({
      ...baseSelection,
      tree: projection.tree,
    })).toBe(true);

    expect(shouldUsePermanentHomeHierarchy({
      ...baseSelection,
      tree: [],
    })).toBe(false);
  });

  test("prepares the exact Home payload for resolved, pinned, uncategorized, and unresolved notes", () => {
    const { renderTree, hierarchyData } = makeSavedHierarchy();
    const resolved = { id: "note-work", title: "Work note", category_path: ["Work"] };
    const pinned = { id: "note-pinned", title: "Pinned note", pinned: true };
    const uncategorized = { id: "note-loose", title: "Loose note", category: "", subcategory: "" };
    const unresolved = { id: "note-review", title: "Review note", category_path: ["Missing"] };

    const projection = buildHomeHierarchyRenderData(
      renderTree,
      [resolved, pinned, uncategorized, unresolved],
      hierarchyData
    );

    expect(projection.tree[0].id).toBe("node-work");
    expect(projection.tree[0].notes).toEqual([resolved]);
    expect(projection.pinned_notes).toEqual([pinned]);
    expect(projection.uncategorized_notes).toEqual([uncategorized]);
    expect(projection.unresolved_notes).toEqual([unresolved]);
    expect(projection.resolved_note_ids).toEqual(["note-work"]);
  });

  test.each(["archived", "trash"])(
    "does not select the permanent Home renderer for the %s filter",
    (filterBy) => {
      const { renderTree, hierarchyData } = makeSavedHierarchy();
      const projection = buildHomeHierarchyRenderData(renderTree, [], hierarchyData);

      expect(shouldUsePermanentHomeHierarchy({
        ...baseSelection,
        filterBy,
        tree: projection.tree,
      })).toBe(false);
    }
  );

  test.each([
    ["grouping is off", { groupByCategory: false }],
    ["view is not List View", { viewMode: "icon" }],
  ])("retains the legacy renderer when %s", (_description, overrides) => {
    const { renderTree, hierarchyData } = makeSavedHierarchy();
    const projection = buildHomeHierarchyRenderData(renderTree, [], hierarchyData);

    expect(shouldUsePermanentHomeHierarchy({
      ...baseSelection,
      ...overrides,
      tree: projection.tree,
    })).toBe(false);
  });
});
