import {
  HIERARCHY_TYPES as T,
  HierarchyError,
  createEmptyHierarchy,
  addHierarchyNode,
  moveHierarchyNode,
  getHierarchyDisplayLabel,
  getAllowedHierarchyChildTypes,
  getDefaultHierarchyChildType,
  validateHierarchy,
} from "./hierarchyModel";
import { buildHierarchyRenderTree } from "./hierarchyTreeView";

const add = (state, type, name, parentId, id) =>
  addHierarchyNode(state, { type, name, parentId, id });

describe("revised six-type hierarchy", () => {
  test("enforces the centralized parent-child matrix", () => {
    expect(getAllowedHierarchyChildTypes(null)).toEqual([T.MAIN]);
    expect(getAllowedHierarchyChildTypes(T.MAIN)).toEqual([T.SUBCATEGORY]);
    expect(getAllowedHierarchyChildTypes(T.SUBCATEGORY)).toEqual([
      T.LEVEL, T.NESTED_SUBCATEGORY, T.BRANCH,
    ]);
    expect(getAllowedHierarchyChildTypes(T.NESTED_SUBCATEGORY)).toEqual([
      T.LEVEL, T.NESTED_SUBCATEGORY, T.BRANCH,
    ]);
    expect(getAllowedHierarchyChildTypes(T.LEVEL)).toEqual([
      T.LEVEL, T.SUBLEVEL, T.BRANCH,
    ]);
    expect(getAllowedHierarchyChildTypes(T.SUBLEVEL)).toEqual([
      T.SUBLEVEL, T.LEVEL, T.BRANCH,
    ]);
    expect(getAllowedHierarchyChildTypes(T.BRANCH)).toEqual([
      T.SUBCATEGORY, T.NESTED_SUBCATEGORY, T.LEVEL, T.SUBLEVEL, T.BRANCH,
    ]);

    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    expect(() => add(state, T.LEVEL, "Invalid", "main", "invalid")).toThrow(HierarchyError);
  });

  test("keeps SC and Sc distinct and appends nested children", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "SC", "main", "sc");
    state = add(state, T.NESTED_SUBCATEGORY, "Sc", "sc", "nested");
    state = add(state, T.LEVEL, "L1", "nested", "l1");
    state = add(state, T.LEVEL, "L2", "nested", "l2");

    expect(state.nodes.sc.children_ids).toEqual(["nested"]);
    expect(state.nodes.nested.children_ids).toEqual(["l1", "l2"]);
    expect(getHierarchyDisplayLabel(state, "l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "l2")).toBe("L2");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("creates fresh L1 under Sublevels and continues nested Levels", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "SC", "main", "sc");
    state = add(state, T.LEVEL, "L1", "sc", "l1");
    state = add(state, T.SUBLEVEL, "SL1", "l1", "sl1");
    state = add(state, T.LEVEL, "Fresh L1", "sl1", "fresh-l1");
    state = add(state, T.LEVEL, "Nested L2", "fresh-l1", "nested-l2");

    expect(getHierarchyDisplayLabel(state, "fresh-l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "nested-l2")).toBe("L2");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("continues direct nested Sublevel depth without changing independent chains", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "School Supplies", null, "main");
    state = add(state, T.SUBCATEGORY, "High School Supplies", "main", "sc");
    state = add(state, T.LEVEL, "Writing Supplies", "sc", "writing");
    state = add(state, T.SUBLEVEL, "Pencils", "writing", "pencils");
    state = add(state, T.LEVEL, "Pencil Sizes", "pencils", "sizes");
    state = add(state, T.SUBLEVEL, "No. 2 Pencils", "sizes", "no2");
    state = add(state, T.SUBLEVEL, "Wooden Pencils", "no2", "wooden");
    state = add(state, T.SUBLEVEL, "Another Wooden Type", "no2", "another");
    state = add(state, T.SUBLEVEL, "Details", "wooden", "details");
    state = add(state, T.LEVEL, "Independent Level", "details", "fresh-l");
    state = add(state, T.SUBLEVEL, "Independent Sublevel", "fresh-l", "fresh-sl");

    const expected = {
      writing: "L1", pencils: "SL1", sizes: "L1", no2: "SL1",
      wooden: "SL2", another: "SL2", details: "SL3",
      "fresh-l": "L1", "fresh-sl": "SL1",
    };
    const before = JSON.stringify(state);
    for (const [id, label] of Object.entries(expected)) {
      expect(getHierarchyDisplayLabel(state, id)).toBe(label);
    }
    expect(JSON.stringify(state)).toBe(before);
    expect(validateHierarchy(state).valid).toBe(true);
    expect(state.nodes.no2.children_ids).toEqual(["wooden", "another"]);
  });

  test("remembers last successful green-plus choice for a parent", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "SC", "main", "sc");

    expect(getDefaultHierarchyChildType(T.SUBCATEGORY, null)).toBe(T.LEVEL);
    state = add(state, T.NESTED_SUBCATEGORY, "Sc", "sc", "nested");
    expect(getDefaultHierarchyChildType(
      T.SUBCATEGORY,
      state.nodes.sc.green_plus_last_child_type
    )).toBe(T.NESTED_SUBCATEGORY);

    expect(getDefaultHierarchyChildType(T.MAIN)).toBe(T.SUBCATEGORY);
    expect(getDefaultHierarchyChildType(T.BRANCH)).toBeNull();
  });

  test("restores independent remembered quick-add types from the saved hierarchy into Home rows", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "SC", "main", "sc");
    state = add(state, T.LEVEL, "Writing", "sc", "writing");
    state = add(state, T.SUBLEVEL, "Pencils", "writing", "pencils");
    state = add(state, T.LEVEL, "Fresh level", "pencils", "fresh");
    state = add(state, T.BRANCH, "Branch", "writing", "branch");
    state = add(state, T.NESTED_SUBCATEGORY, "Nested SC", "sc", "nested");

    // Simulate a saved record being reloaded. Home must pass through each
    // parent's own remembered choice without deriving it from siblings.
    const [main] = buildHierarchyRenderTree(JSON.parse(JSON.stringify(state)));
    const [sc] = main.children;
    const [writing, nested] = sc.children;
    const [pencils, branch] = writing.children;
    const [fresh] = pencils.children;

    expect(main.green_plus_last_child_type).toBe(T.SUBCATEGORY);
    expect(sc.green_plus_last_child_type).toBe(T.NESTED_SUBCATEGORY);
    expect(writing.green_plus_last_child_type).toBe(T.BRANCH);
    expect(pencils.green_plus_last_child_type).toBe(T.LEVEL);
    expect(fresh.green_plus_last_child_type).toBeNull();
    expect(nested.green_plus_last_child_type).toBeNull();
    expect(branch.green_plus_last_child_type).toBeNull();

    expect(getDefaultHierarchyChildType(writing.type, writing.green_plus_last_child_type)).toBe(T.BRANCH);
    expect(getDefaultHierarchyChildType(pencils.type, pencils.green_plus_last_child_type)).toBe(T.LEVEL);
    expect(getDefaultHierarchyChildType(fresh.type, fresh.green_plus_last_child_type)).toBe(T.SUBLEVEL);
    expect(getDefaultHierarchyChildType(nested.type, nested.green_plus_last_child_type)).toBe(T.LEVEL);
    expect(getDefaultHierarchyChildType(branch.type, T.LEVEL)).toBeNull();
  });

  test("remembers only permitted choices and otherwise uses the approved initial defaults", () => {
    const defaults = { M: "SC", SC: "L", Sc: "L", L: "SL", SL: "SL" };
    const choices = [...Object.values(T), null, "unknown"];
    for (const [parentType, fallback] of Object.entries(defaults)) {
      for (const choice of choices) {
        const expected = getAllowedHierarchyChildTypes(parentType).includes(choice)
          ? choice
          : fallback;
        expect(getDefaultHierarchyChildType(parentType, choice)).toBe(expected);
      }
    }
    for (const choice of choices) {
      expect(getDefaultHierarchyChildType("BR", choice)).toBeNull();
    }
  });

  test("movement never renumbers permanent IDs or names", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source", "main", "source");
    state = add(state, T.SUBCATEGORY, "Target", "main", "target");
    state = add(state, T.LEVEL, "Keep Name", "source", "level");

    const moved = moveHierarchyNode(state, "level", "target", 0);
    expect(moved.nodes.level.id).toBe("level");
    expect(moved.nodes.level.name).toBe("Keep Name");
    expect(moved.nodes.level.parent_id).toBe("target");
    expect(validateHierarchy(moved).valid).toBe(true);
  });
});
