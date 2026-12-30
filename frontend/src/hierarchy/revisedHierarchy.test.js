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
