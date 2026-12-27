import { createEmptyHierarchy, addHierarchyNode, HIERARCHY_TYPES as T } from "./hierarchyModel";
import { buildHierarchyGlitchContext } from "./hierarchyGlitchContext";

const add = (state, type, name, parentId, id) =>
  addHierarchyNode(state, { type, name, parentId, id });

describe("buildHierarchyGlitchContext", () => {
  test("returns the selected item and full ancestor path using permanent IDs", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = add(hierarchy, T.MAIN, "School Supplies", null, "main-1");
    hierarchy = add(hierarchy, T.SUBCATEGORY, "Writing", "main-1", "sc-1");
    hierarchy = add(hierarchy, T.LEVEL, "Pencils", "sc-1", "level-1");

    const original = JSON.stringify(hierarchy);
    const context = buildHierarchyGlitchContext(hierarchy, "level-1");

    expect(context).toEqual({
      item_id: "level-1",
      element_id: "hierarchy-report-glitch-level-1",
      item_name: "Pencils",
      item_type: T.LEVEL,
      parent_id: "sc-1",
      path: [
        { id: "main-1", name: "School Supplies", type: T.MAIN, display_label: "M", parent_id: null },
        { id: "sc-1", name: "Writing", type: T.SUBCATEGORY, display_label: "SC", parent_id: "main-1" },
        { id: "level-1", name: "Pencils", type: T.LEVEL, display_label: "L1", parent_id: "sc-1" },
      ],
      readable_path: "School Supplies > Writing > Pencils",
    });
    expect(JSON.stringify(hierarchy)).toBe(original);
  });

  test("returns null for a missing item or missing ancestor", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = add(hierarchy, T.MAIN, "Main", null, "main-1");
    expect(buildHierarchyGlitchContext(hierarchy, "missing")).toBeNull();

    hierarchy.nodes["main-1"].parent_id = "missing-parent";
    expect(buildHierarchyGlitchContext(hierarchy, "main-1")).toBeNull();
  });

  test("accepts the saved record shape passed by the live Home integration", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = add(hierarchy, T.MAIN, "Home", null, "main-home");
    const context = buildHierarchyGlitchContext({
      version: 1, hierarchy, trash: [],
    }, "main-home");
    expect(context).toMatchObject({
      item_id: "main-home",
      element_id: "hierarchy-report-glitch-main-home",
      readable_path: "Home",
    });
  });

  test("returns null when a node's stored ID does not match its nodes key", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = add(hierarchy, T.MAIN, "Main", null, "main-1");
    hierarchy = add(hierarchy, T.SUBCATEGORY, "Writing", "main-1", "sc-1");

    hierarchy.nodes["sc-1"].id = "different-selected-id";
    expect(buildHierarchyGlitchContext(hierarchy, "sc-1")).toBeNull();

    hierarchy.nodes["sc-1"].id = "sc-1";
    hierarchy.nodes["main-1"].id = "different-parent-id";
    expect(buildHierarchyGlitchContext(hierarchy, "sc-1")).toBeNull();
  });

  test("returns null for invalid parent pointers and malformed ancestor records", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = add(hierarchy, T.MAIN, "Main", null, "main-1");
    hierarchy = add(hierarchy, T.SUBCATEGORY, "Writing", "main-1", "sc-1");

    hierarchy.nodes["sc-1"].parent_id = 42;
    expect(buildHierarchyGlitchContext(hierarchy, "sc-1")).toBeNull();

    hierarchy.nodes["sc-1"].parent_id = "main-1";
    hierarchy.nodes["main-1"] = { name: "Malformed ancestor", parent_id: null };
    expect(buildHierarchyGlitchContext(hierarchy, "sc-1")).toBeNull();

    hierarchy.nodes["main-1"] = "not-a-node";
    expect(buildHierarchyGlitchContext(hierarchy, "sc-1")).toBeNull();
  });

  test("returns null for malformed input and circular ancestry", () => {
    expect(buildHierarchyGlitchContext(null, "node")).toBeNull();
    expect(buildHierarchyGlitchContext({ nodes: [] }, "node")).toBeNull();
    expect(buildHierarchyGlitchContext({ nodes: {} }, "")).toBeNull();

    let hierarchy = createEmptyHierarchy();
    hierarchy = add(hierarchy, T.MAIN, "Main", null, "main-1");
    hierarchy = add(hierarchy, T.BRANCH, "Branch", "main-1", "branch-1");
    hierarchy.nodes["main-1"].parent_id = "branch-1";
    expect(buildHierarchyGlitchContext(hierarchy, "branch-1")).toBeNull();
  });
});
