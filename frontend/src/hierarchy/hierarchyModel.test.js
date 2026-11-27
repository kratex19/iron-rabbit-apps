
import {
  HIERARCHY_TYPES as T,
  HierarchyError,
  createEmptyHierarchy,
  addHierarchyNode,
  moveHierarchyNode,
  insertSubcategoryAfter,
  getHierarchyDisplayLabel,
  validateHierarchy,
} from "./hierarchyModel";

const add = (state, type, name, parentId = null, id = name) =>
  addHierarchyNode(state, { type, name, parentId, id });

const makeBasicHierarchy = () => {
  let state = createEmptyHierarchy();

  state = add(state, T.MAIN, "Main", null, "main");
  state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
  state = add(state, T.LEVEL, "Level 1", "sc", "l1");
  state = add(state, T.LEVEL, "Level 2", "l1", "l2");

  return state;
};

describe("Iron Rabbit hierarchy model — SC insertion requirements", () => {
  test("SC insertion reparents the existing Level sequence and preserves IDs", () => {
    let state = createEmptyHierarchy();

    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.LEVEL, "Writing", "main", "l1");
    state = add(state, T.LEVEL, "Pencils", "l1", "l2");
    state = add(state, T.LEVEL, "#2 Lead", "l2", "l3");
    state = add(state, T.LEVEL, "Yellow", "l3", "l4");
    state = add(state, T.LEVEL, "Ticonderoga", "l4", "l5");

    const originalIds = Object.keys(state.nodes).sort();

    state = insertSubcategoryAfter(state, "l2", {
      id: "standard-pencils",
      name: "Standard Pencils",
    });

    expect(state.nodes["standard-pencils"].parent_id).toBe("l2");
    expect(state.nodes.l3.parent_id).toBe("standard-pencils");
    expect(state.nodes.l4.parent_id).toBe("l3");
    expect(state.nodes.l5.parent_id).toBe("l4");

    expect(getHierarchyDisplayLabel(state, "l3")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "l4")).toBe("L2");
    expect(getHierarchyDisplayLabel(state, "l5")).toBe("L3");

    expect(Object.keys(state.nodes).sort()).toEqual(
      [...originalIds, "standard-pencils"].sort()
    );

    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("SC insertion preserves independent Branches and existing Subcategories", () => {
    let state = createEmptyHierarchy();

    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Level 1", "main", "l1");
    state = add(state, T.LEVEL, "Level 2", "l1", "l2");
    state = add(state, T.BRANCH, "Independent Branch", "l2", "branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "l2", "existing-sc");

    state = insertSubcategoryAfter(state, "l2", {
      id: "new-sc",
      name: "New SC",
    });

    expect(state.nodes.branch.parent_id).toBe("l2");
    expect(state.nodes["existing-sc"].parent_id).toBe("l2");
    expect(state.nodes["new-sc"].parent_id).toBe("l2");

    expect(state.nodes.l2.children_ids).toEqual([
      "branch",
      "existing-sc",
      "new-sc",
    ]);

    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("SC insertion works when the selected Level has no descendants", () => {
    let state = createEmptyHierarchy();

    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Level 1", "main", "l1");

    state = insertSubcategoryAfter(state, "l1", {
      id: "new-sc",
      name: "New SC",
    });

    expect(state.nodes["new-sc"].parent_id).toBe("l1");
    expect(state.nodes.l1.children_ids).toEqual(["new-sc"]);
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("failed SC insertion leaves the original hierarchy unchanged", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");

    const originalSnapshot = JSON.stringify(state);

    expect(() =>
      insertSubcategoryAfter(state, "missing-level", {
        id: "new-sc",
        name: "New SC",
      })
    ).toThrow(HierarchyError);

    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — Branch requirements", () => {
  test("a Branch can be created beneath a Main Category", () => {
    let state = add(
      createEmptyHierarchy(),
      T.MAIN,
      "Main",
      null,
      "main"
    );

    state = add(state, T.BRANCH, "Branch", "main", "branch");

    expect(state.nodes.branch.parent_id).toBe("main");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can be created beneath a Subcategory", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.BRANCH, "Branch", "sc", "branch");

    expect(state.nodes.branch.parent_id).toBe("sc");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can be created beneath a Level", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.BRANCH, "Branch", "l1", "branch");

    expect(state.nodes.branch.parent_id).toBe("l1");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can be created beneath a Sublevel", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.SUBLEVEL, "Sublevel", "l2", "sl");
    state = add(state, T.BRANCH, "Branch", "sl", "branch");

    expect(state.nodes.branch.parent_id).toBe("sl");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can contain a Main Category", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "Branch", "l1", "branch");

    state = add(state, T.MAIN, "Branch Main", "branch", "branch-main");

    expect(state.nodes["branch-main"].parent_id).toBe("branch");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can contain a Subcategory", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "Branch", "l1", "branch");

    state = add(
      state,
      T.SUBCATEGORY,
      "Branch Subcategory",
      "branch",
      "branch-sc"
    );

    expect(state.nodes["branch-sc"].parent_id).toBe("branch");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can contain Levels and Sublevels", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "Branch", "l1", "branch");

    state = add(state, T.LEVEL, "Branch Level", "branch", "branch-l1");
    state = add(
      state,
      T.SUBLEVEL,
      "Branch Sublevel",
      "branch-l1",
      "branch-sl1"
    );

    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can contain another Branch", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "Branch", "l1", "branch");

    state = add(
      state,
      T.BRANCH,
      "Nested Branch",
      "branch",
      "nested-branch"
    );

    expect(state.nodes["nested-branch"].parent_id).toBe("branch");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Branch can hold a complete independent hierarchy", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.BRANCH, "Branch", "l1", "branch");
    state = add(state, T.MAIN, "Branch Main", "branch", "branch-main");
    state = add(
      state,
      T.SUBCATEGORY,
      "Branch Subcategory",
      "branch-main",
      "branch-sc"
    );
    state = add(
      state,
      T.LEVEL,
      "Branch Level 1",
      "branch-sc",
      "branch-l1"
    );
    state = add(
      state,
      T.LEVEL,
      "Branch Level 2",
      "branch-l1",
      "branch-l2"
    );

    expect(validateHierarchy(state).valid).toBe(true);
    expect(state.nodes["branch-l2"].parent_id).toBe("branch-l1");
  });

  test("nested Branches can each contain their own hierarchy", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.BRANCH, "Branch", "l1", "branch");
    state = add(
      state,
      T.BRANCH,
      "Nested Branch",
      "branch",
      "nested-branch"
    );
    state = add(
      state,
      T.MAIN,
      "Nested Main",
      "nested-branch",
      "nested-main"
    );
    state = add(
      state,
      T.SUBCATEGORY,
      "Nested Subcategory",
      "nested-main",
      "nested-sc"
    );
    state = add(
      state,
      T.LEVEL,
      "Nested Level",
      "nested-sc",
      "nested-l1"
    );

    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("moving a Branch preserves its descendants", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.BRANCH, "Branch", "l1", "branch");
    state = add(state, T.MAIN, "Branch Main", "branch", "branch-main");
    state = add(
      state,
      T.SUBCATEGORY,
      "Branch Subcategory",
      "branch-main",
      "branch-sc"
    );

    state = moveHierarchyNode(state, "branch", "sc");

    expect(state.nodes.branch.parent_id).toBe("sc");
    expect(state.nodes["branch-main"].parent_id).toBe("branch");
    expect(state.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(validateHierarchy(state).valid).toBe(true);
  });
});

describe("Iron Rabbit hierarchy model — Legacy compatibility", () => {
  test("a Main Category accepts its legacy Level sequence", () => {
    let state = add(
      createEmptyHierarchy(),
      T.MAIN,
      "Main",
      null,
      "main"
    );

    state = add(state, T.LEVEL, "Level 1", "main", "l1");
    state = add(state, T.LEVEL, "Level 2", "l1", "l2");

    expect(state.nodes.l1.parent_id).toBe("main");
    expect(state.nodes.l2.parent_id).toBe("l1");
    expect(getHierarchyDisplayLabel(state, "l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "l2")).toBe("L2");
    expect(validateHierarchy(state).valid).toBe(true);

    expect(() =>
      add(state, T.SUBLEVEL, "Invalid direct Sublevel", "main", "bad-level")
    ).toThrow(HierarchyError);
  });

  test("only Main Categories can be placed at the root", () => {
    expect(() =>
      add(createEmptyHierarchy(), T.BRANCH, "Root Branch", null, "branch")
    ).toThrow(HierarchyError);
  });

  test("Level numbering starts again inside an independent Branch hierarchy", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.BRANCH, "Branch", "l1", "branch");
    state = add(state, T.MAIN, "Branch Main", "branch", "branch-main");
    state = add(
      state,
      T.SUBCATEGORY,
      "Branch Subcategory",
      "branch-main",
      "branch-sc"
    );
    state = add(
      state,
      T.LEVEL,
      "Branch Level 1",
      "branch-sc",
      "branch-l1"
    );

    expect(getHierarchyDisplayLabel(state, "branch-l1")).toBe("L1");
  });

  test("failed additions do not change the original hierarchy", () => {
    const original = makeBasicHierarchy();
    const originalNodeCount = Object.keys(original.nodes).length;

    expect(() =>
      add(original, T.SUBLEVEL, "Invalid", "main", "invalid")
    ).toThrow(HierarchyError);

    expect(Object.keys(original.nodes)).toHaveLength(originalNodeCount);
    expect(original.nodes.main.children_ids).toEqual(["sc"]);
  });
});
