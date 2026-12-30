import {
  HIERARCHY_TYPES as T,
  HierarchyError,
  createEmptyHierarchy,
  addHierarchyNode,
  moveHierarchyNode,
  trashHierarchyNode,
  restoreHierarchyNode,
  insertSubcategoryAfter,
  insertBranchAfter,
  updateHierarchyNode,
  getHierarchyNode,
  getHierarchyChildren,
  getHierarchyDisplayLabel,
  validateHierarchy,
  getAllowedHierarchyChildTypes,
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
  test("SC insertion places the new Subcategory first and preserves the existing Level chain", () => {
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

    expect(state.nodes.l2.children_ids).toEqual(["standard-pencils", "l3"]);
    expect(state.nodes["standard-pencils"].parent_id).toBe("l2");
    expect(state.nodes["standard-pencils"].children_ids).toEqual([]);
    expect(state.nodes.l3.parent_id).toBe("l2");
    expect(state.nodes.l4.parent_id).toBe("l3");
    expect(state.nodes.l5.parent_id).toBe("l4");

    expect(getHierarchyDisplayLabel(state, "l3")).toBe("L3");
    expect(getHierarchyDisplayLabel(state, "l4")).toBe("L4");
    expect(getHierarchyDisplayLabel(state, "l5")).toBe("L5");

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
      "new-sc",
      "branch",
      "existing-sc",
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

  test("sibling Sublevels receive SL1 and SL2 and own independent Level chains", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.SUBLEVEL, "First Sublevel", "l2", "sl1");
    state = add(state, T.SUBLEVEL, "Second Sublevel", "l2", "sl2");

    expect(getHierarchyDisplayLabel(state, "sl1")).toBe("SL1");
    expect(getHierarchyDisplayLabel(state, "sl2")).toBe("SL2");

    state = add(state, T.LEVEL, "First Sublevel Level 1", "sl1", "sl1-l1");
    state = add(state, T.LEVEL, "First Sublevel Level 2", "sl1-l1", "sl1-l2");
    state = add(state, T.LEVEL, "Second Sublevel Level 1", "sl2", "sl2-l1");
    state = add(state, T.LEVEL, "Second Sublevel Level 2", "sl2-l1", "sl2-l2");

    expect(getHierarchyDisplayLabel(state, "sl1-l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "sl1-l2")).toBe("L2");
    expect(getHierarchyDisplayLabel(state, "sl2-l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "sl2-l2")).toBe("L2");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Sublevel can continue an independent hierarchy with nested Sublevels", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.SUBLEVEL, "First Sublevel", "l2", "sl1");
    state = add(state, T.LEVEL, "Sublevel Level 1", "sl1", "sl1-l1");
    state = add(state, T.LEVEL, "Sublevel Level 2", "sl1-l1", "sl1-l2");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "sl1-l2", "nested-sl");
    state = add(state, T.LEVEL, "Nested Level 1", "nested-sl", "nested-l1");

    expect(getHierarchyDisplayLabel(state, "sl1")).toBe("SL1");
    expect(getHierarchyDisplayLabel(state, "nested-sl")).toBe("SL1");
    expect(getHierarchyDisplayLabel(state, "nested-l1")).toBe("L1");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("a Sublevel accepts all five hierarchy types as direct children", () => {
    let state = makeBasicHierarchy();

    state = add(state, T.SUBLEVEL, "Container Sublevel", "l2", "container-sl");
    state = add(state, T.MAIN, "Nested Main", "container-sl", "nested-main");
    state = add(state, T.SUBCATEGORY, "Nested Subcategory", "container-sl", "nested-sc");
    state = add(state, T.LEVEL, "Nested Level", "container-sl", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "container-sl", "nested-sl");
    state = add(state, T.BRANCH, "Nested Branch", "container-sl", "nested-branch");

    expect(state.nodes["nested-main"].parent_id).toBe("container-sl");
    expect(state.nodes["nested-sc"].parent_id).toBe("container-sl");
    expect(state.nodes["nested-level"].parent_id).toBe("container-sl");
    expect(state.nodes["nested-sl"].parent_id).toBe("container-sl");
    expect(state.nodes["nested-branch"].parent_id).toBe("container-sl");
    expect(getHierarchyDisplayLabel(state, "nested-level")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "nested-sl")).toBe("SL1");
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


describe("Iron Rabbit hierarchy model — SC and BR insertion preservation", () => {
  const makeLevelChain = () => {
    let state = createEmptyHierarchy();

    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.LEVEL, "Writing", "main", "l1");
    state = add(state, T.LEVEL, "Pencils", "l1", "l2");
    state = add(state, T.LEVEL, "#2 Lead", "l2", "l3");
    state = add(state, T.LEVEL, "Yellow", "l3", "l4");
    state = add(state, T.LEVEL, "Ticonderoga", "l4", "l5");

    return state;
  };

  test("SC insertion adds the new Subcategory first and leaves the linear Level chain unchanged", () => {
    const original = makeLevelChain();

    const next = insertSubcategoryAfter(original, "l2", {
      id: "new-sc",
      name: "Standard Pencils",
    });

    expect(next.nodes.l2.children_ids).toEqual(["new-sc", "l3"]);
    expect(next.nodes["new-sc"].parent_id).toBe("l2");
    expect(next.nodes["new-sc"].children_ids).toEqual([]);
    expect(next.nodes.l3.parent_id).toBe("l2");
    expect(next.nodes.l4.parent_id).toBe("l3");
    expect(next.nodes.l5.parent_id).toBe("l4");

    expect(getHierarchyDisplayLabel(next, "l3")).toBe("L3");
    expect(getHierarchyDisplayLabel(next, "l4")).toBe("L4");
    expect(getHierarchyDisplayLabel(next, "l5")).toBe("L5");

    expect(Object.keys(next.nodes).sort()).toEqual(
      [...Object.keys(original.nodes), "new-sc"].sort()
    );
    expect(validateHierarchy(next).valid).toBe(true);
  });

  test("SC inserted at L3 leaves the existing L4 and L5 chain attached and numbered", () => {
    const original = makeLevelChain();

    const next = insertSubcategoryAfter(original, "l3", {
      id: "deep-sc",
      name: "Yellow Pencils",
    });

    expect(next.nodes.l3.children_ids).toEqual(["deep-sc", "l4"]);
    expect(next.nodes["deep-sc"].parent_id).toBe("l3");
    expect(next.nodes["deep-sc"].children_ids).toEqual([]);
    expect(next.nodes.l4.parent_id).toBe("l3");
    expect(next.nodes.l5.parent_id).toBe("l4");

    expect(getHierarchyDisplayLabel(next, "l4")).toBe("L4");
    expect(getHierarchyDisplayLabel(next, "l5")).toBe("L5");

    expect(Object.keys(next.nodes).sort()).toEqual(
      [...Object.keys(original.nodes), "deep-sc"].sort()
    );
    expect(validateHierarchy(next).valid).toBe(true);
  });

  test("BR is inserted after L2 without moving original Levels", () => {
    const original = makeLevelChain();

    const next = insertBranchAfter(original, "l2", {
      id: "new-br",
      name: "Pencil Collection",
    });

    expect(next.nodes.l2.children_ids).toEqual(["new-br", "l3"]);
    expect(next.nodes["new-br"].parent_id).toBe("l2");
    expect(next.nodes.l3.parent_id).toBe("l2");
    expect(next.nodes.l4.parent_id).toBe("l3");
    expect(next.nodes.l5.parent_id).toBe("l4");

    expect(getHierarchyDisplayLabel(next, "l3")).toBe("L3");
    expect(getHierarchyDisplayLabel(next, "l4")).toBe("L4");
    expect(getHierarchyDisplayLabel(next, "l5")).toBe("L5");

    expect(validateHierarchy(next).valid).toBe(true);
  });

  test("SC can contain its own independent Level sequence", () => {
    let state = insertSubcategoryAfter(makeLevelChain(), "l2", {
      id: "new-sc",
      name: "Standard Pencils",
    });

    state = add(state, T.LEVEL, "Yellow Pencils", "new-sc", "sc-l1");
    state = add(state, T.LEVEL, "Ticonderoga", "sc-l1", "sc-l2");

    expect(getHierarchyDisplayLabel(state, "sc-l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "sc-l2")).toBe("L2");
    expect(getHierarchyDisplayLabel(state, "l3")).toBe("L3");
    expect(getHierarchyDisplayLabel(state, "l4")).toBe("L4");
    expect(getHierarchyDisplayLabel(state, "l5")).toBe("L5");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("BR can contain its own complete independent hierarchy", () => {
    let state = insertBranchAfter(makeLevelChain(), "l2", {
      id: "new-br",
      name: "Pencil Collection",
    });

    state = add(state, T.MAIN, "Pencil Supplies", "new-br", "br-main");
    state = add(state, T.SUBCATEGORY, "Standard Pencils", "br-main", "br-sc");
    state = add(state, T.LEVEL, "Yellow Pencils", "br-sc", "br-l1");
    state = add(state, T.SUBLEVEL, "Details", "br-l1", "br-sl1");
    state = add(state, T.BRANCH, "Nested Collection", "new-br", "nested-br");

    expect(getHierarchyDisplayLabel(state, "br-l1")).toBe("L1");
    expect(state.nodes["nested-br"].parent_id).toBe("new-br");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("SC insertion preserves existing sibling ownership and order", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "L1", "main", "l1");
    state = add(state, T.LEVEL, "L2", "l1", "l2");
    state = add(state, T.BRANCH, "Existing Branch", "l2", "branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "l2", "existing-sc");

    const next = insertSubcategoryAfter(state, "l2", {
      id: "new-sc",
      name: "New SC",
    });

    expect(next.nodes.l2.children_ids).toEqual([
      "new-sc",
      "branch",
      "existing-sc",
    ]);
    expect(next.nodes.branch.parent_id).toBe("l2");
    expect(next.nodes["existing-sc"].parent_id).toBe("l2");
    expect(validateHierarchy(next).valid).toBe(true);
  });

  test("SC insertion preserves direct Sublevels, Branches, Subcategories, and the existing Level subtree", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "L1", "main", "l1");
    state = add(state, T.LEVEL, "L2", "l1", "l2");
    state = add(state, T.LEVEL, "L3", "l2", "l3");
    state = add(state, T.LEVEL, "L4", "l3", "l4");
    state = add(state, T.SUBLEVEL, "Details", "l2", "sl1");
    state = add(state, T.BRANCH, "Branch", "l2", "branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "l2", "existing-sc");
    state = add(state, T.LEVEL, "Deep Detail", "l4", "l5");

    const originalIds = Object.keys(state.nodes).sort();
    const originalL3 = JSON.stringify(state.nodes.l3);
    const originalL4 = JSON.stringify(state.nodes.l4);
    const originalL5 = JSON.stringify(state.nodes.l5);

    const next = insertSubcategoryAfter(state, "l2", {
      id: "inserted-sc",
      name: "Inserted SC",
    });

    expect(next.nodes.l2.children_ids).toEqual([
      "inserted-sc",
      "l3",
      "sl1",
      "branch",
      "existing-sc",
    ]);
    expect(next.nodes["inserted-sc"].children_ids).toEqual([]);
    expect(next.nodes.l3.parent_id).toBe("l2");
    expect(next.nodes.l4.parent_id).toBe("l3");
    expect(next.nodes.l5.parent_id).toBe("l4");
    expect(next.nodes.sl1.parent_id).toBe("l2");
    expect(next.nodes.branch.parent_id).toBe("l2");
    expect(next.nodes["existing-sc"].parent_id).toBe("l2");

    expect(next.nodes.l3.id).toBe("l3");
    expect(next.nodes.l4.id).toBe("l4");
    expect(next.nodes.l5.id).toBe("l5");
    expect(next.nodes.l3.name).toBe(JSON.parse(originalL3).name);
    expect(next.nodes.l4.name).toBe(JSON.parse(originalL4).name);
    expect(next.nodes.l5.name).toBe(JSON.parse(originalL5).name);
    expect(Object.keys(next.nodes).sort()).toEqual(
      [...originalIds, "inserted-sc"].sort()
    );
    expect(validateHierarchy(next).valid).toBe(true);
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("failed BR insertion leaves the original hierarchy unchanged", () => {
    const original = makeLevelChain();
    const snapshot = JSON.stringify(original);

    expect(() =>
      insertBranchAfter(original, "missing-level", {
        id: "bad-br",
        name: "Invalid Branch",
      })
    ).toThrow(HierarchyError);

    expect(JSON.stringify(original)).toBe(snapshot);
  });
});


describe("Iron Rabbit hierarchy model — accordion defaults", () => {
  test("new Main Categories and Subcategories start collapsed", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.SUBCATEGORY, "Writing Supplies", "main", "sc");

    expect(state.nodes.main.accordion_open).toBe(false);
    expect(state.nodes.sc.accordion_open).toBe(false);
  });

  test("a Subcategory inserted into a Level chain starts collapsed", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.LEVEL, "Writing", "main", "level");

    state = insertSubcategoryAfter(state, "level", {
      id: "inserted-sc",
      name: "Pencils",
    });

    expect(state.nodes["inserted-sc"].accordion_open).toBe(false);
  });
});

describe("Iron Rabbit hierarchy model — validation and ID safeguards", () => {
  const clone = state => JSON.parse(JSON.stringify(state));

  test("validation detects a circular parent relationship", () => {
    const state = makeBasicHierarchy();
    state.nodes.main.parent_id = "l2";
    state.root_ids = [];

    const result = validateHierarchy(state);

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /cycle|circular/i.test(error))).toBe(true);
  });

  test("validation detects duplicate child references", () => {
    const state = makeBasicHierarchy();
    state.nodes.main.children_ids.push("sc");

    const result = validateHierarchy(state);

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /duplicate child/i.test(error))).toBe(true);
  });

  test("validation detects duplicate root references", () => {
    const state = makeBasicHierarchy();
    state.root_ids.push("main");

    const result = validateHierarchy(state);

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /duplicate root/i.test(error))).toBe(true);
  });

  test("validation detects nodes disconnected from every root", () => {
    const state = makeBasicHierarchy();
    state.nodes.detached = {
      id: "detached",
      type: T.LEVEL,
      name: "Detached Level",
      parent_id: null,
      children_ids: [],
    };

    const result = validateHierarchy(state);

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /orphan|unreachable|disconnected/i.test(error))).toBe(true);
  });

  test("validation reports a null child record without throwing", () => {
    const state = clone(makeBasicHierarchy());
    state.nodes.sc = null;

    expect(() => validateHierarchy(state)).not.toThrow();

    const result = validateHierarchy(state);
    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /malformed node|missing child/i.test(error))).toBe(true);
  });

  test("validation reports malformed child collections without throwing", () => {
    const state = clone(makeBasicHierarchy());
    state.nodes.sc.children_ids = null;

    expect(() => validateHierarchy(state)).not.toThrow();

    const result = validateHierarchy(state);
    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /children_ids|child collection|malformed/i.test(error))).toBe(true);
  });

  test("validation detects nodes missing required identity or type fields", () => {
    const state = clone(makeBasicHierarchy());
    delete state.nodes.l2.id;
    delete state.nodes.l2.type;

    const result = validateHierarchy(state);

    expect(result.valid).toBe(false);
    expect(result.errors.some(error => /node id mismatch|missing.*type|invalid.*type/i.test(error))).toBe(true);
  });
});


describe("Iron Rabbit hierarchy model — move integrity safeguards", () => {
  test("moving a Branch preserves every descendant ID and relationship", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "Branch", "l1", "branch");
    state = add(state, T.MAIN, "Branch Main", "branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch L1", "branch-sc", "branch-l1");
    state = add(state, T.BRANCH, "Nested BR", "branch-l1", "nested-br");

    const idsBefore = Object.keys(state.nodes).sort();
    const next = moveHierarchyNode(state, "branch", "sc", 0);

    expect(Object.keys(next.nodes).sort()).toEqual(idsBefore);
    expect(next.nodes.branch.parent_id).toBe("sc");
    expect(next.nodes["branch-main"].parent_id).toBe("branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-l1"].parent_id).toBe("branch-sc");
    expect(next.nodes["nested-br"].parent_id).toBe("branch-l1");
    expect(validateHierarchy(next).valid).toBe(true);
  });

  test("moving within the same parent reorders siblings without loss or duplication", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "First", "main", "first");
    state = add(state, T.SUBCATEGORY, "Second", "main", "second");
    state = add(state, T.SUBCATEGORY, "Third", "main", "third");

    const next = moveHierarchyNode(state, "first", "main", 2);

    expect(next.nodes.main.children_ids).toEqual(["second", "third", "first"]);
    expect(next.nodes.main.children_ids).toHaveLength(3);
    expect(next.nodes.first.position).toBe(2);
    expect(next.nodes.second.position).toBe(0);
    expect(next.nodes.third.position).toBe(1);
    expect(validateHierarchy(next).valid).toBe(true);
  });

  test("moving within the same parent toward the beginning renumbers every sibling", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "First", "main", "first");
    state = add(state, T.SUBCATEGORY, "Second", "main", "second");
    state = add(state, T.SUBCATEGORY, "Third", "main", "third");
    state = add(state, T.SUBCATEGORY, "Fourth", "main", "fourth");

    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "fourth", "main", 1);

    expect(next.nodes.main.children_ids).toEqual([
      "first",
      "fourth",
      "second",
      "third",
    ]);
    expect(next.nodes.first.position).toBe(0);
    expect(next.nodes.fourth.position).toBe(1);
    expect(next.nodes.second.position).toBe(2);
    expect(next.nodes.third.position).toBe(3);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });

  test("moving between parents inserts at the requested destination position", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source", "main", "source");
    state = add(state, T.SUBCATEGORY, "Destination", "main", "destination");
    state = add(state, T.BRANCH, "First Branch", "source", "first-branch");
    state = add(state, T.BRANCH, "Moving Branch", "source", "moving-branch");
    state = add(state, T.BRANCH, "Last Branch", "source", "last-branch");
    state = add(state, T.BRANCH, "Existing One", "destination", "existing-one");
    state = add(state, T.BRANCH, "Existing Two", "destination", "existing-two");

    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-branch", "destination", 1);

    expect(next.nodes.source.children_ids).toEqual([
      "first-branch",
      "last-branch",
    ]);
    expect(next.nodes.destination.children_ids).toEqual([
      "existing-one",
      "moving-branch",
      "existing-two",
    ]);
    expect(next.nodes["first-branch"].position).toBe(0);
    expect(next.nodes["last-branch"].position).toBe(1);
    expect(next.nodes["existing-one"].position).toBe(0);
    expect(next.nodes["moving-branch"].position).toBe(1);
    expect(next.nodes["existing-two"].position).toBe(2);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination");
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });

  test("moving a Subcategory between Main Categories preserves its complete subtree", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "First Main", null, "main-one");
    state = add(state, T.MAIN, "Second Main", null, "main-two");
    state = add(state, T.SUBCATEGORY, "Moving SC", "main-one", "moving-sc");
    state = add(state, T.LEVEL, "Level One", "moving-sc", "sc-l1");
    state = add(state, T.LEVEL, "Level Two", "sc-l1", "sc-l2");
    state = add(state, T.SUBLEVEL, "Sublevel", "sc-l2", "sc-sl1");
    state = add(state, T.BRANCH, "Branch", "sc-l2", "sc-branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "main-two", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "main-two", 0);

    expect(next.nodes["main-one"].children_ids).toEqual([]);
    expect(next.nodes["main-two"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("main-two");
    expect(next.nodes["sc-l1"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-l2"].parent_id).toBe("sc-l1");
    expect(next.nodes["sc-sl1"].parent_id).toBe("sc-l2");
    expect(next.nodes["sc-branch"].parent_id).toBe("sc-l2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });

  test("moving Main Categories within the root reorders roots and positions safely", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "First Main", null, "main-one");
    state = add(state, T.MAIN, "Second Main", null, "main-two");
    state = add(state, T.MAIN, "Third Main", null, "main-three");
    state = add(state, T.SUBCATEGORY, "Nested SC", "main-two", "nested-sc");
    state = add(state, T.LEVEL, "Nested Level", "nested-sc", "nested-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "main-one", null, 2);

    expect(next.root_ids).toEqual(["main-two", "main-three", "main-one"]);
    expect(next.nodes["main-two"].position).toBe(0);
    expect(next.nodes["main-three"].position).toBe(1);
    expect(next.nodes["main-one"].position).toBe(2);
    expect(next.nodes["nested-sc"].parent_id).toBe("main-two");
    expect(next.nodes["nested-level"].parent_id).toBe("nested-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });

  test("moving a Main Category beneath a Branch preserves its hierarchy", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Root Main", null, "root-main");
    state = add(state, T.MAIN, "Moving Main", null, "moving-main");
    state = add(state, T.SUBCATEGORY, "Writing", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Pencils", "moving-sc", "moving-l1");
    state = add(state, T.BRANCH, "Collections", "root-main", "branch");
    state = add(state, T.BRANCH, "Existing Branch", "branch", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-main", "branch", 0);

    expect(next.root_ids).toEqual(["root-main"]);
    expect(next.nodes.branch.children_ids).toEqual([
      "moving-main",
      "existing-branch",
    ]);
    expect(next.nodes["moving-main"].parent_id).toBe("branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-l1"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });

  test("moving rejects a destination that cannot contain the item without changing either branch", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.SUBCATEGORY, "Destination Subcategory", "main", "destination-sc");
    state = add(state, T.MAIN, "Other Main", null, "other-main");
    const originalSnapshot = JSON.stringify(state);

    // Main Categories may only be root items or children of Branch/Sublevel.
    expect(() => moveHierarchyNode(state, "other-main", "destination-sc", 0))
      .toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
    expect(state.root_ids).toContain("other-main");
    expect(state.nodes["destination-sc"].children_ids).toEqual([]);
  });

  test("moving fails safely when the old parent does not reference the item", () => {
    const state = makeBasicHierarchy();
    state.nodes.sc.children_ids = [];
    const snapshot = JSON.stringify(state);

    expect(() => moveHierarchyNode(state, "l1", "main", 0)).toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  test("moving beneath a descendant is rejected without changing the hierarchy", () => {
    const state = makeBasicHierarchy();
    const snapshot = JSON.stringify(state);

    expect(() => moveHierarchyNode(state, "l1", "l2", 0)).toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  test("moving fails safely when the proposed parent chain is malformed", () => {
    const state = makeBasicHierarchy();
    state.nodes.l1.parent_id = "missing-parent";
    const snapshot = JSON.stringify(state);

    expect(() => moveHierarchyNode(state, "l2", "l1", 0)).toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  test("moving fails safely when the old parent references the item more than once", () => {
    const state = makeBasicHierarchy();
    state.nodes.sc.children_ids.push("l1");
    const snapshot = JSON.stringify(state);

    expect(() => moveHierarchyNode(state, "l1", "main", 0)).toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  test("moving fails safely when the proposed ancestry already contains a cycle", () => {
    const state = makeBasicHierarchy();
    state.nodes.main.parent_id = "l1";
    state.nodes.l1.parent_id = "main";
    const snapshot = JSON.stringify(state);

    expect(() => moveHierarchyNode(state, "l2", "l1", 0)).toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});


describe("Iron Rabbit hierarchy model — Trash and restore safeguards", () => {
  test("trashing a parent preserves its complete subtree and every permanent ID", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "Branch", "l1", "branch");
    state = add(state, T.MAIN, "Branch Main", "branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch L1", "branch-sc", "branch-l1");
    const originalSnapshot = JSON.stringify(state);

    const result = trashHierarchyNode(state, "branch");

    expect(JSON.stringify(state)).toBe(originalSnapshot);
    expect(result.state.nodes.branch).toBeUndefined();
    expect(result.state.nodes["branch-main"]).toBeUndefined();
    expect(result.state.nodes["branch-sc"]).toBeUndefined();
    expect(result.state.nodes["branch-l1"]).toBeUndefined();
    expect(result.trashEntry.root_id).toBe("branch");
    expect(Object.keys(result.trashEntry.nodes).sort()).toEqual([
      "branch", "branch-l1", "branch-main", "branch-sc",
    ]);
    expect(result.trashEntry.nodes["branch-main"].parent_id).toBe("branch");
    expect(result.trashEntry.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(result.trashEntry.nodes["branch-l1"].parent_id).toBe("branch-sc");
    expect(validateHierarchy(result.state).valid).toBe(true);
  });

  test("trashing a node removes only that node and preserves sibling order", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "First", "main", "first");
    state = add(state, T.SUBCATEGORY, "Second", "main", "second");
    state = add(state, T.SUBCATEGORY, "Third", "main", "third");

    const result = trashHierarchyNode(state, "second");

    expect(result.state.nodes.main.children_ids).toEqual(["first", "third"]);
    expect(result.state.nodes.first.position).toBe(0);
    expect(result.state.nodes.third.position).toBe(1);
    expect(Object.keys(result.trashEntry.nodes)).toEqual(["second"]);
    expect(validateHierarchy(result.state).valid).toBe(true);
  });

  test("restoring a trashed subtree returns it to its original position", () => {
    let state = makeBasicHierarchy();
    state = add(state, T.BRANCH, "First Branch", "l1", "first-branch");
    state = add(state, T.BRANCH, "Second Branch", "l1", "second-branch");
    state = add(state, T.MAIN, "Branch Main", "first-branch", "branch-main");
    state = add(state, T.LEVEL, "Branch Level", "branch-main", "branch-level");

    const trashed = trashHierarchyNode(state, "first-branch");
    const restored = restoreHierarchyNode(trashed.state, trashed.trashEntry);

    expect(restored.nodes.l1.children_ids).toEqual(["l2", "first-branch", "second-branch"]);
    expect(restored.nodes["first-branch"].parent_id).toBe("l1");
    expect(restored.nodes["branch-main"].parent_id).toBe("first-branch");
    expect(restored.nodes["branch-level"].parent_id).toBe("branch-main");
    expect(validateHierarchy(restored).valid).toBe(true);
  });

  test("restore rejects an ID collision without partially changing the state", () => {
    const state = makeBasicHierarchy();
    const trashed = trashHierarchyNode(
      add(state, T.BRANCH, "Branch", "l1", "branch"),
      "branch"
    );
    const conflicting = add(trashed.state, T.BRANCH, "Replacement", "l1", "branch");
    const snapshot = JSON.stringify(conflicting);

    expect(() => restoreHierarchyNode(conflicting, trashed.trashEntry)).toThrow(HierarchyError);
    expect(JSON.stringify(conflicting)).toBe(snapshot);
  });

  test("restore rejects a missing original parent without partial restoration", () => {
    const state = makeBasicHierarchy();
    const trashed = trashHierarchyNode(
      add(state, T.BRANCH, "Branch", "l1", "branch"),
      "branch"
    );
    const parentTrashed = trashHierarchyNode(trashed.state, "main");
    const snapshot = JSON.stringify(parentTrashed.state);

    expect(() => restoreHierarchyNode(parentTrashed.state, trashed.trashEntry)).toThrow(HierarchyError);
    expect(JSON.stringify(parentTrashed.state)).toBe(snapshot);
  });

  test("trashing refuses an invalid hierarchy and leaves it untouched", () => {
    const state = makeBasicHierarchy();
    state.nodes.sc.children_ids.push("l1");
    const snapshot = JSON.stringify(state);

    expect(() => trashHierarchyNode(state, "sc")).toThrow(HierarchyError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});


describe("Iron Rabbit hierarchy model — deep-copy isolation", () => {
  test("updates do not share nested metadata with the previous state", () => {
    const original = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    const configured = updateHierarchyNode(original, "main", {
      appearance: { theme: { colors: ["red", "blue"] } },
      seo: { keywords: ["school", "supplies"] },
      ecommerce: { attributes: { sizes: ["small", "large"] } },
    });

    const changed = updateHierarchyNode(configured, "main", {
      name: "Renamed Main",
    });
    changed.nodes.main.appearance.theme.colors.push("green");
    changed.nodes.main.seo.keywords.push("pencils");
    changed.nodes.main.ecommerce.attributes.sizes.push("medium");

    expect(configured.nodes.main.appearance.theme.colors).toEqual(["red", "blue"]);
    expect(configured.nodes.main.seo.keywords).toEqual(["school", "supplies"]);
    expect(configured.nodes.main.ecommerce.attributes.sizes).toEqual(["small", "large"]);
    expect(original.nodes.main.name).toBe("Main");
  });

  test("node and child getters return isolated nested data", () => {
    let state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = updateHierarchyNode(state, "main", {
      appearance: { layout: { columns: [1, 2] } },
    });

    const node = getHierarchyNode(state, "main");
    const children = getHierarchyChildren(state);
    node.appearance.layout.columns.push(3);
    children[0].appearance.layout.columns.push(4);

    expect(state.nodes.main.appearance.layout.columns).toEqual([1, 2]);
  });
});

describe("Iron Rabbit hierarchy model — sibling Level numbering", () => {
  test("sibling Levels directly beneath a Subcategory share the same depth label", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.SUBCATEGORY, "Writing Tools", "main", "sc");
    state = add(state, T.LEVEL, "Pencils", "sc", "pencils");
    state = add(state, T.LEVEL, "Pens", "sc", "pens");

    expect(getHierarchyDisplayLabel(state, "pencils")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "pens")).toBe("L1");
    expect(validateHierarchy(state).valid).toBe(true);
  });
});


describe("Iron Rabbit hierarchy model — accordion state changes", () => {
  test("Main Category and Subcategory accordion states can be changed independently", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.SUBCATEGORY, "Writing Supplies", "main", "sc");

    const openedMain = updateHierarchyNode(state, "main", {
      accordion_open: true,
    });

    expect(openedMain.nodes.main.accordion_open).toBe(true);
    expect(openedMain.nodes.sc.accordion_open).toBe(false);
    expect(state.nodes.main.accordion_open).toBe(false);

    const openedSubcategory = updateHierarchyNode(openedMain, "sc", {
      accordion_open: true,
    });

    expect(openedSubcategory.nodes.main.accordion_open).toBe(true);
    expect(openedSubcategory.nodes.sc.accordion_open).toBe(true);
    expect(openedMain.nodes.sc.accordion_open).toBe(false);
    expect(validateHierarchy(openedSubcategory).valid).toBe(true);
  });
});


describe("Iron Rabbit hierarchy model — per-item hierarchy icons", () => {
  test("each hierarchy item stores its own icon independently", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.SUBCATEGORY, "Art Supplies", "main", "sc");
    state = add(state, T.LEVEL, "Paint", "sc", "level");
    state = add(state, T.SUBLEVEL, "Brush Types", "level", "sublevel");
    state = add(state, T.BRANCH, "Special Projects", "level", "branch");

    const configured = updateHierarchyNode(state, "main", { icon: "folder" });
    const withSubcategoryIcon = updateHierarchyNode(configured, "sc", { icon: "palette" });
    const withLevelIcon = updateHierarchyNode(withSubcategoryIcon, "level", { icon: "paintbrush" });
    const withSublevelIcon = updateHierarchyNode(withLevelIcon, "sublevel", { icon: "layers" });
    const withBranchIcon = updateHierarchyNode(withSublevelIcon, "branch", { icon: "git-branch" });

    expect(withBranchIcon.nodes.main.icon).toBe("folder");
    expect(withBranchIcon.nodes.sc.icon).toBe("palette");
    expect(withBranchIcon.nodes.level.icon).toBe("paintbrush");
    expect(withBranchIcon.nodes.sublevel.icon).toBe("layers");
    expect(withBranchIcon.nodes.branch.icon).toBe("git-branch");
    expect(state.nodes.main.icon).toBeNull();
    expect(state.nodes.sc.icon).toBeNull();
    expect(validateHierarchy(withBranchIcon).valid).toBe(true);
  });

  test("changing one hierarchy icon does not change another item's icon", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = updateHierarchyNode(state, "main", { icon: "folder" });
    state = updateHierarchyNode(state, "sc", { icon: "book" });

    const changed = updateHierarchyNode(state, "main", { icon: "briefcase" });

    expect(changed.nodes.main.icon).toBe("briefcase");
    expect(changed.nodes.sc.icon).toBe("book");
    expect(state.nodes.main.icon).toBe("folder");
    expect(state.nodes.sc.icon).toBe("book");
  });
});


describe("Iron Rabbit hierarchy model — permanent ID validation", () => {
  test("rejects blank and non-string permanent node IDs", () => {
    const blankIdState = {
      version: 1,
      root_ids: [""],
      nodes: {
        "": {
          id: "",
          type: T.MAIN,
          parent_id: null,
          children_ids: [],
        },
      },
    };
    const nonStringIdState = {
      version: 1,
      root_ids: ["main"],
      nodes: {
        main: {
          id: 42,
          type: T.MAIN,
          parent_id: null,
          children_ids: [],
        },
      },
    };

    expect(validateHierarchy(blankIdState).valid).toBe(false);
    expect(validateHierarchy(nonStringIdState).valid).toBe(false);
  });


  test("does not treat inherited object properties as hierarchy nodes", () => {
    const state = {
      version: 1,
      root_ids: ["toString"],
      nodes: {},
    };

    expect(validateHierarchy(state).valid).toBe(false);
    expect(validateHierarchy(state).errors).toContain("Missing root: toString");
  });

  test("rejects array values where hierarchy node objects are required", () => {
    const state = {
      version: 1,
      root_ids: ["main"],
      nodes: {
        main: [],
      },
    };

    expect(validateHierarchy(state).valid).toBe(false);
  });
});

describe("Iron Rabbit hierarchy model — moving Main Category back to root", () => {
  test("moving a Main Category out of a Branch restores it as a root item without losing descendants", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Root Main", null, "root-main");
    state = add(state, T.BRANCH, "Branch", "root-main", "branch");
    state = add(state, T.MAIN, "Nested Main", "branch", "nested-main");
    state = add(state, T.SUBCATEGORY, "Writing", "nested-main", "nested-sc");
    state = add(state, T.LEVEL, "Pencils", "nested-sc", "nested-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "nested-main", null, 1);

    expect(next.root_ids).toEqual(["root-main", "nested-main"]);
    expect(next.nodes.branch.children_ids).toEqual([]);
    expect(next.nodes["nested-main"].parent_id).toBeNull();
    expect(next.nodes["nested-main"].position).toBe(1);
    expect(next.nodes["nested-sc"].parent_id).toBe("nested-main");
    expect(next.nodes["nested-level"].parent_id).toBe("nested-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — move position boundaries", () => {
  test("clamps negative and oversized destination positions safely", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "First", "main", "first");
    state = add(state, T.SUBCATEGORY, "Second", "main", "second");
    state = add(state, T.SUBCATEGORY, "Third", "main", "third");

    const atBeginning = moveHierarchyNode(state, "third", "main", -10);
    expect(atBeginning.nodes.main.children_ids).toEqual([
      "third", "first", "second",
    ]);
    expect(validateHierarchy(atBeginning).valid).toBe(true);

    const atEnd = moveHierarchyNode(atBeginning, "third", "main", 999);
    expect(atEnd.nodes.main.children_ids).toEqual([
      "first", "second", "third",
    ]);
    expect(atEnd.nodes.third.position).toBe(2);
    expect(validateHierarchy(atEnd).valid).toBe(true);
    expect(state.nodes.main.children_ids).toEqual([
      "first", "second", "third",
    ]);
  });
});

describe("Iron Rabbit hierarchy model — default move position", () => {
  test("appends the moved item when destination position is omitted or not an integer", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "First", "main", "first");
    state = add(state, T.SUBCATEGORY, "Second", "main", "second");
    state = add(state, T.SUBCATEGORY, "Third", "main", "third");

    const omittedPosition = moveHierarchyNode(state, "first", "main");
    expect(omittedPosition.nodes.main.children_ids).toEqual([
      "second", "third", "first",
    ]);
    expect(validateHierarchy(omittedPosition).valid).toBe(true);

    const nonIntegerPosition = moveHierarchyNode(
      omittedPosition,
      "first",
      "main",
      1.5
    );
    expect(nonIntegerPosition.nodes.main.children_ids).toEqual([
      "second", "third", "first",
    ]);
    expect(nonIntegerPosition.nodes.first.position).toBe(2);
    expect(validateHierarchy(nonIntegerPosition).valid).toBe(true);
    expect(state.nodes.main.children_ids).toEqual([
      "first", "second", "third",
    ]);
  });
});

describe("Iron Rabbit hierarchy model — moving Levels between Branches", () => {
  test("moves a Level subtree between Branches while preserving all descendant IDs", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.LEVEL, "Moving Level", "source-branch", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.SUBCATEGORY, "Existing Subcategory", "destination-branch", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-level",
      "destination-branch",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-level",
      "existing-sc",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-branch");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    // A Level moved beneath a Branch starts a fresh L1 sequence.
    expect(getHierarchyDisplayLabel(next, "moving-level")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Sublevels between Levels", () => {
  test("moves a Sublevel subtree between Levels while preserving descendants and order", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Source Level", "sc", "source-level");
    state = add(state, T.LEVEL, "Destination Level", "sc", "destination-level");
    state = add(state, T.SUBLEVEL, "First Sublevel", "source-level", "first-sl");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-level", "moving-sl");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "moving-sl", "nested-sl");
    state = add(state, T.BRANCH, "Nested Branch", "nested-sl", "nested-branch");
    state = add(state, T.SUBLEVEL, "Existing Sublevel", "destination-level", "existing-sl");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-sl",
      "destination-level",
      0
    );

    expect(next.nodes["source-level"].children_ids).toEqual(["first-sl"]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-sl",
      "existing-sl",
    ]);
    expect(next.nodes["first-sl"].position).toBe(0);
    expect(next.nodes["moving-sl"].parent_id).toBe("destination-level");
    expect(next.nodes["moving-sl"].position).toBe(0);
    expect(next.nodes["nested-sl"].parent_id).toBe("moving-sl");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-sl");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Branch subtrees", () => {
  test("moves a Branch with its complete independent hierarchy to another parent", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source SC", "main", "source-sc");
    state = add(state, T.SUBCATEGORY, "Destination SC", "main", "destination-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-sc", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");
    state = add(state, T.BRANCH, "Nested Branch", "branch-level", "nested-branch");
    state = add(state, T.BRANCH, "Existing Branch", "destination-sc", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sc",
      0
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sc");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(next.nodes["nested-branch"].parent_id).toBe("branch-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Subcategories into Branches", () => {
  test("moves a Subcategory subtree beneath a Branch without losing its hierarchy", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source SC", "main", "source-sc");
    state = add(state, T.SUBCATEGORY, "Moving SC", "main", "moving-sc");
    state = add(state, T.LEVEL, "First Level", "moving-sc", "first-level");
    state = add(state, T.LEVEL, "Second Level", "first-level", "second-level");
    state = add(state, T.SUBLEVEL, "Sublevel", "second-level", "sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "second-level", "nested-branch");
    state = add(state, T.BRANCH, "Destination Branch", "source-sc", "destination-branch");
    state = add(state, T.MAIN, "Branch Main", "destination-branch", "branch-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-sc",
      "destination-branch",
      0
    );

    expect(next.nodes.main.children_ids).toEqual(["source-sc"]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-sc",
      "branch-main",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-branch");
    expect(next.nodes["first-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["second-level"].parent_id).toBe("first-level");
    expect(next.nodes.sublevel.parent_id).toBe("second-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("second-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Subcategories out of Branches", () => {
  test("moves a Subcategory from a Branch back to a Main Category with its subtree intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Branch", "main", "branch");
    state = add(state, T.SUBCATEGORY, "Moving SC", "branch", "moving-sc");
    state = add(state, T.LEVEL, "Level One", "moving-sc", "level-one");
    state = add(state, T.LEVEL, "Level Two", "level-one", "level-two");
    state = add(state, T.SUBLEVEL, "Sublevel", "level-two", "sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "level-two", "nested-branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "main", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "main", 0);

    expect(next.nodes.branch.children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual(["moving-sc", "branch", "existing-sc"]);
    expect(next.nodes["moving-sc"].parent_id).toBe("main");
    expect(next.nodes["level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["level-two"].parent_id).toBe("level-one");
    expect(next.nodes.sublevel.parent_id).toBe("level-two");
    expect(next.nodes["nested-branch"].parent_id).toBe("level-two");
    // Returning the SC to a Main Category must preserve its independent L1 chain.
    expect(getHierarchyDisplayLabel(next, "moving-sc")).toBe("SC");
    expect(getHierarchyDisplayLabel(next, "level-one")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "level-two")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Levels from Branches into Levels", () => {
  test("moves a Level subtree from a Branch beneath another Level with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.LEVEL, "Moving Level", "source-branch", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.LEVEL, "Existing Child Level", "destination-level", "existing-child");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-level", 0);

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-level", "existing-child"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-level");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    // Level labels must follow the new ancestry after reparenting.
    expect(getHierarchyDisplayLabel(next, "destination-level")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "moving-level")).toBe("L2");
    expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L3");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Branches into Main Categories", () => {
  test("moves a Level subtree from a Branch into its Main Category with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.LEVEL, "Moving Level", "source-branch", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Existing Main Level", "main", "existing-main-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "main", 0);

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual(["moving-level", "source-branch", "existing-main-level"]);
    expect(next.nodes["moving-level"].parent_id).toBe("main");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    // Moving directly under a Main Category restarts the Level chain at L1.
    expect(getHierarchyDisplayLabel(next, "moving-level")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels out of Branches", () => {
  test("moves a Level subtree from a Branch beneath a Subcategory intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "main", "destination-sc");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.LEVEL, "Moving Level", "source-branch", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-level",
      "destination-sc",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual(["moving-level"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sc");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Levels into Branches", () => {
  test("moves a Level subtree from a Subcategory into a Branch intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source SC", "main", "source-sc");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.LEVEL, "Moving Level", "source-sc", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-level",
      "destination-branch",
      0
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual(["moving-level"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-branch");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Branches beneath Sublevels", () => {
  test("moves a Branch from a Level beneath a Sublevel with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Level", "sc", "level");
    state = add(state, T.SUBLEVEL, "Sublevel", "level", "sublevel");
    state = add(state, T.BRANCH, "Moving Branch", "level", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "sublevel",
      0
    );

    expect(next.nodes.level.children_ids).toEqual(["sublevel"]);
    expect(next.nodes.sublevel.children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("sublevel");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Branches between Branches", () => {
  test("moves a nested Branch to another Branch without losing its independent hierarchy", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.BRANCH, "Moving Branch", "source-branch", "moving-branch");
    state = add(state, T.MAIN, "Nested Main", "moving-branch", "nested-main");
    state = add(state, T.SUBCATEGORY, "Nested SC", "nested-main", "nested-sc");
    state = add(state, T.LEVEL, "Nested Level", "nested-sc", "nested-level");
    state = add(state, T.BRANCH, "Existing Branch", "destination-branch", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-branch",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-branch");
    expect(next.nodes["nested-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["nested-sc"].parent_id).toBe("nested-main");
    expect(next.nodes["nested-level"].parent_id).toBe("nested-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches out of Sublevels", () => {
  test("moves a Branch from a Sublevel to a Level with its independent hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Source Level", "sc", "source-level");
    state = add(state, T.LEVEL, "Destination Level", "sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.BRANCH, "Moving Branch", "source-sublevel", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-level",
      0
    );

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-level");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches out of Branches", () => {
  test("moves a nested Branch into a Subcategory without losing its independent hierarchy", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "main", "destination-sc");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.BRANCH, "Moving Branch", "source-branch", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");
    state = add(state, T.SUBLEVEL, "Branch Sublevel", "branch-level", "branch-sublevel");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sc",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sc");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(next.nodes["branch-sublevel"].parent_id).toBe("branch-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Sublevels into Branches", () => {
  test("moves a Branch from a Sublevel into another Branch with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Source Level", "sc", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.BRANCH, "Moving Branch", "source-sublevel", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.BRANCH, "Destination Branch", "sc", "destination-branch");
    state = add(state, T.MAIN, "Destination Branch Main", "destination-branch", "destination-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-branch",
      0
    );

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-branch",
      "destination-main",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-branch");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Branches into Sublevels", () => {
  test("moves a nested Branch from a Branch into a Sublevel with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Destination Level", "sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.BRANCH, "Moving Branch", "source-branch", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sublevel",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Branches into Levels", () => {
  test("moves a nested Branch from a Branch into a Level with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Destination Level", "sc", "destination-level");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.BRANCH, "Moving Branch", "source-branch", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-level",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-level");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Branches into Main Categories", () => {
  test("moves a nested Branch from a Branch into a Main Category with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.BRANCH, "Moving Branch", "source-branch", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-main",
      0
    );

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-main"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-main");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches between Main Categories", () => {
  test("moves a Branch from one Main Category to another with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.BRANCH, "Moving Branch", "source-main", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");
    state = add(state, T.SUBLEVEL, "Branch Sublevel", "branch-level", "branch-sublevel");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-main",
      0
    );

    expect(next.nodes["source-main"].children_ids).toEqual([]);
    expect(next.nodes["destination-main"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-main");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(next.nodes["branch-sublevel"].parent_id).toBe("branch-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Main Categories into Subcategories", () => {
  test("moves a Branch from a Main Category into a Subcategory with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "source-main", "destination-sc");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-main", "existing-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-main", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "existing-sc",
      0
    );

    expect(next.nodes["source-main"].children_ids).toEqual(["destination-sc"]);
    expect(next.nodes["existing-sc"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("existing-sc");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Main Categories into Levels", () => {
  test("moves a Branch from a Main Category into a Level with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.BRANCH, "Moving Branch", "source-main", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-level",
      0
    );

    expect(next.nodes["source-main"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-level");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Main Categories into Sublevels", () => {
  test("moves a Branch from a Main Category into a Sublevel with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.BRANCH, "Moving Branch", "source-main", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sublevel",
      0
    );

    expect(next.nodes["source-main"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Main Categories into Branches", () => {
  test("moves a Branch from a Main Category into another Branch with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.BRANCH, "Moving Branch", "source-main", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.BRANCH, "Destination Branch", "destination-main", "destination-branch");
    state = add(state, T.MAIN, "Destination Branch Main", "destination-branch", "destination-branch-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-branch",
      0
    );

    expect(next.nodes["source-main"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-branch",
      "destination-branch-main",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-branch");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Subcategories into Branches", () => {
  test("moves a Branch from a Subcategory into another Branch with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-sc", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.BRANCH, "Destination Branch", "destination-main", "destination-branch");
    state = add(state, T.MAIN, "Destination Branch Main", "destination-branch", "destination-branch-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-branch",
      0
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-branch",
      "destination-branch-main",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-branch");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Subcategories into Main Categories", () => {
  test("moves a Branch from a Subcategory into a Main Category with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-sc", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.SUBLEVEL, "Moving Branch Sublevel", "moving-level", "moving-sublevel");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.LEVEL, "Existing Level", "destination-main", "existing-level");
    state = add(state, T.BRANCH, "Existing Branch", "destination-main", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-main",
      1
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-main"].children_ids).toEqual([
      "existing-level",
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-main");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sublevel"].parent_id).toBe("moving-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Subcategories into Levels", () => {
  test("moves a Branch from a Subcategory into a Level with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-sc", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.SUBLEVEL, "Moving Branch Sublevel", "moving-level", "moving-sublevel");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");
    state = add(state, T.LEVEL, "Existing Child Level", "destination-level", "existing-child-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-level",
      0
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-branch",
      "existing-child-level",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-level");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sublevel"].parent_id).toBe("moving-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Subcategories into Sublevels", () => {
  test("moves a Branch from a Subcategory into a Sublevel with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-sc", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.SUBLEVEL, "Moving Branch Sublevel", "moving-level", "moving-sublevel");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.BRANCH, "Existing Branch", "destination-sublevel", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sublevel",
      0
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sublevel"].parent_id).toBe("moving-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches between Subcategories", () => {
  test("moves a Branch from one Subcategory into another with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.BRANCH, "Moving Branch", "source-sc", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.BRANCH, "Existing Branch", "destination-sc", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sc",
      0
    );

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sc");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Levels into Subcategories", () => {
  test("moves a Branch from a Level into a Subcategory with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.BRANCH, "Moving Branch", "source-level", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.BRANCH, "Existing Branch", "destination-sc", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sc",
      0
    );

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sc");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Levels into Main Categories", () => {
  test("moves a Branch from a Level into a Main Category with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.LEVEL, "Source Level", "source-main", "source-level");
    state = add(state, T.BRANCH, "Moving Branch", "source-level", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.LEVEL, "Existing Level", "destination-main", "existing-level");
    state = add(state, T.BRANCH, "Existing Branch", "destination-main", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-main",
      1
    );

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-main"].children_ids).toEqual([
      "existing-level",
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-main");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Levels into Sublevels", () => {
  test("moves a Branch from a Level into a Sublevel with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.BRANCH, "Moving Branch", "source-level", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.BRANCH, "Existing Branch", "destination-sublevel", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sublevel",
      0
    );

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Levels into Branches", () => {
  test("moves a Branch from a Level into another Branch with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.BRANCH, "Moving Branch", "source-level", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.BRANCH, "Destination Branch", "destination-main", "destination-branch");
    state = add(state, T.MAIN, "Existing Main", "destination-branch", "existing-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-branch",
      0
    );

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-branch",
      "existing-main",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-branch");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches between Levels", () => {
  test("moves a Branch from one Level into another Level with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.BRANCH, "Moving Branch", "source-level", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.LEVEL, "Destination Level", "source-sc", "destination-level");
    state = add(state, T.BRANCH, "Existing Branch", "destination-level", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-level",
      0
    );

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-level");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Sublevels into Main Categories", () => {
  test("moves a Branch from a Sublevel into a Main Category with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.BRANCH, "Moving Branch", "source-sublevel", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.LEVEL, "Existing Level", "destination-main", "existing-level");
    state = add(state, T.BRANCH, "Existing Branch", "destination-main", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-main",
      1
    );

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-main"].children_ids).toEqual([
      "existing-level",
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-main");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches from Sublevels into Subcategories", () => {
  test("moves a Branch from a Sublevel into a Subcategory with its hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.SUBCATEGORY, "Source SC", "source-main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.BRANCH, "Moving Branch", "source-sublevel", "moving-branch");
    state = add(state, T.MAIN, "Moving Branch Main", "moving-branch", "moving-main");
    state = add(state, T.SUBCATEGORY, "Moving Branch SC", "moving-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving Branch Level", "moving-sc", "moving-level");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Destination SC", "destination-main", "destination-sc");
    state = add(state, T.BRANCH, "Existing Branch", "destination-sc", "existing-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sc",
      0
    );

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual([
      "moving-branch",
      "existing-branch",
    ]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sc");
    expect(next.nodes["moving-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["moving-sc"].parent_id).toBe("moving-main");
    expect(next.nodes["moving-level"].parent_id).toBe("moving-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Branches between Sublevels", () => {
  test("moves a Branch from one Sublevel to another with its independent hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Subcategory", "main", "sc");
    state = add(state, T.LEVEL, "Source Level", "sc", "source-level");
    state = add(state, T.LEVEL, "Destination Level", "sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.BRANCH, "Moving Branch", "source-sublevel", "moving-branch");
    state = add(state, T.MAIN, "Branch Main", "moving-branch", "branch-main");
    state = add(state, T.SUBCATEGORY, "Branch SC", "branch-main", "branch-sc");
    state = add(state, T.LEVEL, "Branch Level", "branch-sc", "branch-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-branch",
      "destination-sublevel",
      0
    );

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual(["moving-branch"]);
    expect(next.nodes["moving-branch"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["branch-main"].parent_id).toBe("moving-branch");
    expect(next.nodes["branch-sc"].parent_id).toBe("branch-main");
    expect(next.nodes["branch-level"].parent_id).toBe("branch-sc");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories beneath Levels", () => {
  test("moves a Subcategory beneath a Level with its complete independent hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source SC", "main", "source-sc");
    state = add(state, T.SUBCATEGORY, "Destination SC", "main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");
    state = add(state, T.LEVEL, "Moving SC Level", "source-sc", "moving-sc-level");
    state = add(state, T.SUBLEVEL, "Moving SC Sublevel", "moving-sc-level", "moving-sc-sublevel");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-sublevel", "moving-sc-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "source-sc",
      "destination-level",
      0
    );

    expect(next.nodes.main.children_ids).toEqual(["destination-sc"]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["source-sc"]);
    expect(next.nodes["source-sc"].parent_id).toBe("destination-level");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("source-sc");
    expect(next.nodes["moving-sc-sublevel"].parent_id).toBe("moving-sc-level");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-sublevel");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories beneath Sublevels", () => {
  test("moves a Subcategory beneath a Sublevel with its complete independent hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source SC", "main", "source-sc");
    state = add(state, T.SUBCATEGORY, "Destination SC", "main", "destination-sc");
    state = add(state, T.LEVEL, "Destination Level", "destination-sc", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.LEVEL, "Moving SC Level", "source-sc", "moving-sc-level");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-level", "moving-sc-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "source-sc",
      "destination-sublevel",
      0
    );

    expect(next.nodes.main.children_ids).toEqual(["destination-sc"]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual(["source-sc"]);
    expect(next.nodes["source-sc"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("source-sc");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories between Main Categories", () => {
  test("moves a Subcategory between Main Categories with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.MAIN, "Destination Main", null, "destination-main");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-main", "moving-sc");
    state = add(state, T.LEVEL, "Moving SC Level", "moving-sc", "moving-sc-level");
    state = add(state, T.SUBLEVEL, "Moving SC Sublevel", "moving-sc-level", "moving-sc-sublevel");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-sublevel", "moving-sc-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(
      state,
      "moving-sc",
      "destination-main",
      0
    );

    expect(next.nodes["source-main"].children_ids).toEqual([]);
    expect(next.nodes["destination-main"].children_ids).toEqual(["moving-sc"]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-main");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sc-sublevel"].parent_id).toBe("moving-sc-level");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-sublevel");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories out of Levels", () => {
  test("moves a Subcategory from a Level to a Main Category with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-level", "moving-sc");
    state = add(state, T.LEVEL, "Moving SC Level", "moving-sc", "moving-sc-level");
    state = add(state, T.SUBLEVEL, "Moving SC Sublevel", "moving-sc-level", "moving-sc-sublevel");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-sublevel", "moving-sc-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "main", 0);

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual(["moving-sc", "source-level"]);
    expect(next.nodes["moving-sc"].parent_id).toBe("main");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sc-sublevel"].parent_id).toBe("moving-sc-level");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-sublevel");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Levels into Branches", () => {
  test("moves a Subcategory from a Level into a Branch with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-level", "moving-sc");
    state = add(state, T.LEVEL, "Moving SC Level", "moving-sc", "moving-sc-level");
    state = add(state, T.SUBLEVEL, "Moving SC Sublevel", "moving-sc-level", "moving-sc-sublevel");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-sublevel", "moving-sc-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.MAIN, "Destination Branch Main", "destination-branch", "destination-branch-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-branch", 0);

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-sc",
      "destination-branch-main",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-branch");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sc-sublevel"].parent_id).toBe("moving-sc-level");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-sublevel");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});



describe("Iron Rabbit hierarchy model — moving Subcategories out of Sublevels", () => {
  test("moves a Subcategory from a Sublevel to a Main Category with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-sublevel", "moving-sc");
    state = add(state, T.LEVEL, "Moving SC Level", "moving-sc", "moving-sc-level");
    state = add(state, T.SUBLEVEL, "Moving SC Sublevel", "moving-sc-level", "moving-sc-sublevel");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-sublevel", "moving-sc-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "main", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual(["moving-sc", "source-level"]);
    expect(next.nodes["moving-sc"].parent_id).toBe("main");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sc-sublevel"].parent_id).toBe("moving-sc-level");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-sublevel");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});



describe("Iron Rabbit hierarchy model — moving Subcategories from Sublevels into Levels", () => {
  test("moves a Subcategory from a Sublevel into a different Level with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-sublevel", "moving-sc");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.LEVEL, "Moving SC Level", "moving-sc", "moving-sc-level");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-level", "moving-sc-branch");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-level", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-sc"]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-level");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});



describe("Iron Rabbit hierarchy model — moving Subcategories from Sublevels into Branches", () => {
  test("moves a Subcategory from a Sublevel into a Branch with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-sublevel", "moving-sc");
    state = add(state, T.LEVEL, "Moving SC Level", "moving-sc", "moving-sc-level");
    state = add(state, T.BRANCH, "Moving SC Branch", "moving-sc-level", "moving-sc-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.MAIN, "Destination Branch Main", "destination-branch", "destination-branch-main");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-branch", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-sc",
      "destination-branch-main",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-branch");
    expect(next.nodes["moving-sc-level"].parent_id).toBe("moving-sc");
    expect(next.nodes["moving-sc-branch"].parent_id).toBe("moving-sc-level");
    // A Subcategory moved from a Sublevel into a Branch keeps its independent Level labels.
    expect(getHierarchyDisplayLabel(next, "moving-sc")).toBe("SC");
    expect(getHierarchyDisplayLabel(next, "moving-sc-level")).toBe("L1");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Branches into Levels", () => {
  test("moves a Subcategory from a Branch into a Level with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-branch", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-level", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-level", 0);

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-level");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    // Moving an SC from a Branch into a Level must not merge its own numbering.
    expect(getHierarchyDisplayLabel(next, "moving-sc")).toBe("SC");
    expect(getHierarchyDisplayLabel(next, "sc-level-one")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "sc-level-two")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Branches into Sublevels", () => {
  test("moves a Subcategory from a Branch into a Sublevel with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-branch", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-sublevel", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-sublevel", 0);

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    // Moving an SC from a Branch into a Sublevel must preserve its own L1 chain.
    expect(getHierarchyDisplayLabel(next, "moving-sc")).toBe("SC");
    expect(getHierarchyDisplayLabel(next, "sc-level-one")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "sc-level-two")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories between Branches", () => {
  test("moves a Subcategory from one Branch into another Branch with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-branch", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-branch", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-branch", 0);

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-branch");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Main Categories into Levels", () => {
  test("moves a Subcategory from a Main Category into a Level with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Moving SC", "main", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-level", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-level", 0);

    expect(next.nodes["main"].children_ids).toEqual(["destination-level"]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-level");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Main Categories into Sublevels", () => {
  test("moves a Subcategory from a Main Category into a Sublevel with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Moving SC", "main", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-sublevel", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-sublevel", 0);

    expect(next.nodes["main"].children_ids).toEqual(["destination-level"]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Main Categories into Branches", () => {
  test("moves a Subcategory from a Main Category into a Branch with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Moving SC", "main", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-branch", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-branch", 0);

    expect(next.nodes["main"].children_ids).toEqual(["destination-branch"]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-branch");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    // A Subcategory moved beneath a Branch still owns an independent L1 chain.
    expect(getHierarchyDisplayLabel(next, "moving-sc")).toBe("SC");
    expect(getHierarchyDisplayLabel(next, "sc-level-one")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "sc-level-two")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories from Levels into Sublevels", () => {
  test("moves a Subcategory from a Level into a Sublevel with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-level", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-sublevel", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-sublevel", 0);

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    // The moved SC retains its own independent Level numbering.
    expect(getHierarchyDisplayLabel(next, "moving-sc")).toBe("SC");
    expect(getHierarchyDisplayLabel(next, "sc-level-one")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "sc-level-two")).toBe("L2");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories between Levels", () => {
  test("moves a Subcategory from one Level into another Level with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-level", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Sublevel", "sc-level-two", "sc-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-level", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-level", 0);

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-level");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Subcategories between Sublevels", () => {
  test("moves a Subcategory from one Sublevel into another Sublevel with its complete hierarchy intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBCATEGORY, "Moving SC", "source-sublevel", "moving-sc");
    state = add(state, T.LEVEL, "SC Level One", "moving-sc", "sc-level-one");
    state = add(state, T.LEVEL, "SC Level Two", "sc-level-one", "sc-level-two");
    state = add(state, T.SUBLEVEL, "SC Nested Sublevel", "sc-level-two", "sc-nested-sublevel");
    state = add(state, T.BRANCH, "SC Nested Branch", "sc-level-two", "sc-nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.SUBCATEGORY, "Existing SC", "destination-sublevel", "existing-sc");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sc", "destination-sublevel", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-sc",
      "existing-sc",
    ]);
    expect(next.nodes["moving-sc"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["sc-level-one"].parent_id).toBe("moving-sc");
    expect(next.nodes["sc-level-two"].parent_id).toBe("sc-level-one");
    expect(next.nodes["sc-nested-sublevel"].parent_id).toBe("sc-level-two");
    expect(next.nodes["sc-nested-branch"].parent_id).toBe("sc-level-two");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Sublevels into Subcategories", () => {
  test("moves a Level subtree from a Sublevel into a Subcategory with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.LEVEL, "Moving Level", "source-sublevel", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.SUBCATEGORY, "Destination Subcategory", "main", "destination-sc");
    state = add(state, T.LEVEL, "Existing Level", "destination-sc", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sc", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual(["moving-level", "existing-level"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sc");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Sublevels into Main Categories", () => {
  test("moves a Level subtree from a Sublevel into its Main Category with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.LEVEL, "Moving Level", "source-sublevel", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Existing Level", "main", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "main", 1);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual(["source-level", "moving-level", "existing-level"]);
    expect(next.nodes["moving-level"].parent_id).toBe("main");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels between Sublevels", () => {
  test("moves a Level subtree from one Sublevel into another with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.LEVEL, "Moving Level", "source-sublevel", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.LEVEL, "Existing Level", "destination-sublevel", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sublevel", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual(["moving-level", "existing-level"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Sublevels into Levels", () => {
  test("moves a Level subtree from a Sublevel beneath another Level with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.LEVEL, "Moving Level", "source-sublevel", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.LEVEL, "Existing Child Level", "destination-level", "existing-child");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-level", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-level", "existing-child"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-level");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Sublevels into Branches", () => {
  test("moves a Level subtree from a Sublevel into a Branch with all descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.LEVEL, "Moving Level", "source-sublevel", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.LEVEL, "Existing Level", "destination-branch", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-branch", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-branch");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Main Categories into Subcategories", () => {
  test("moves a Level subtree from a Main Category into a Subcategory with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Moving Level", "main", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.SUBCATEGORY, "Destination Subcategory", "main", "destination-sc");
    state = add(state, T.LEVEL, "Existing Level", "destination-sc", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sc", 0);

    expect(next.nodes.main.children_ids).toEqual(["destination-sc"]);
    expect(next.nodes["destination-sc"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sc");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Main Categories into Sublevels", () => {
  test("moves a Level subtree from a Main Category into a Sublevel with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Moving Level", "main", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.LEVEL, "Existing Level", "destination-sublevel", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sublevel", 0);

    expect(next.nodes.main.children_ids).toEqual(["destination-level"]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Main Categories into Branches", () => {
  test("moves a Level subtree from a Main Category into a Branch with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Moving Level", "main", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.LEVEL, "Existing Level", "destination-branch", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-branch", 0);

    expect(next.nodes.main.children_ids).toEqual(["destination-branch"]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-branch");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Main Categories into Levels", () => {
  test("moves a Level subtree from a Main Category beneath another Level with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Moving Level", "main", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.LEVEL, "Existing Child", "destination-level", "existing-child");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-level", 0);

    expect(next.nodes.main.children_ids).toEqual(["destination-level"]);
    expect(next.nodes["destination-level"].children_ids).toEqual([
      "moving-level",
      "existing-child",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-level");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Levels into Main Categories", () => {
  test("moves a nested Level subtree into its Main Category with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.LEVEL, "Moving Level", "source-level", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Existing Main Level", "main", "existing-main-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "main", 0);

    expect(next.nodes["source-level"].children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual([
      "moving-level",
      "source-level",
      "existing-main-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("main");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Subcategories into Sublevels", () => {
  test("moves a Level subtree from a Subcategory into a Sublevel with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source Subcategory", "main", "source-sc");
    state = add(state, T.LEVEL, "Moving Level", "source-sc", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.LEVEL, "Existing Level", "destination-sublevel", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sublevel", 0);

    expect(next.nodes.main.children_ids).toEqual(["source-sc", "destination-level"]);
    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Subcategories into Levels", () => {
  test("moves a Level subtree from a Subcategory beneath another Level with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source Subcategory", "main", "source-sc");
    state = add(state, T.LEVEL, "Moving Level", "source-sc", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.LEVEL, "Existing Child Level", "destination-level", "existing-child");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-level", 0);

    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes.main.children_ids).toEqual(["source-sc", "destination-level"]);
    expect(next.nodes["destination-level"].children_ids).toEqual(["moving-level", "existing-child"]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-level");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Subcategories into Main Categories", () => {
  test("moves a Level subtree from a Subcategory into its Main Category with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source Subcategory", "main", "source-sc");
    state = add(state, T.LEVEL, "Moving Level", "source-sc", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Existing Level", "main", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "main", 1);

    expect(next.nodes.main.children_ids).toEqual(["source-sc", "moving-level", "existing-level"]);
    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["moving-level"].parent_id).toBe("main");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels between Subcategories", () => {
  test("moves a Level subtree from one Subcategory into another with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source Subcategory", "main", "source-sc");
    state = add(state, T.LEVEL, "Moving Level", "source-sc", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.SUBCATEGORY, "Destination Subcategory", "main", "destination-sc");
    state = add(state, T.LEVEL, "Existing Level", "destination-sc", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sc", 0);

    expect(next.nodes.main.children_ids).toEqual(["source-sc", "destination-sc"]);
    expect(next.nodes["source-sc"].children_ids).toEqual([]);
    expect(next.nodes["destination-sc"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sc");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Branches into Sublevels", () => {
  test("moves a Level subtree from a Branch into a Sublevel with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Source Branch", "main", "source-branch");
    state = add(state, T.LEVEL, "Moving Level", "source-branch", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.LEVEL, "Existing Level", "destination-sublevel", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-level", "destination-sublevel", 0);

    expect(next.nodes["source-branch"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-level",
      "existing-level",
    ]);
    expect(next.nodes["moving-level"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");
    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Levels from Levels into hierarchy containers", () => {
  const makeLevelMoveState = destinationType => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Source Subcategory", "main", "source-sc");
    state = add(state, T.LEVEL, "Source Level", "source-sc", "source-level");
    state = add(state, T.LEVEL, "Moving Level", "source-level", "moving-level");
    state = add(state, T.LEVEL, "Nested Level", "moving-level", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    if (destinationType === T.SUBCATEGORY) {
      state = add(state, T.SUBCATEGORY, "Destination Subcategory", "main", "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    } else if (destinationType === T.SUBLEVEL) {
      state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
      state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    } else if (destinationType === T.BRANCH) {
      state = add(state, T.BRANCH, "Destination Branch", "main", "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    } else if (destinationType === T.LEVEL) {
      state = add(state, T.LEVEL, "Destination Level", "main", "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    }

    return state;
  };

  [
    [T.SUBCATEGORY, "Subcategory"],
    [T.SUBLEVEL, "Sublevel"],
    [T.BRANCH, "Branch"],
    [T.LEVEL, "Level"],
  ].forEach(([destinationType, destinationLabel]) => {
    test(`moves a Level subtree from a Level into a ${destinationLabel} with descendants and IDs intact`, () => {
      const state = makeLevelMoveState(destinationType);
      const originalIds = Object.keys(state.nodes).sort();
      const originalSnapshot = JSON.stringify(state);
      const next = moveHierarchyNode(state, "moving-level", "destination", 0);

      expect(next.nodes["source-level"].children_ids).toEqual([]);
      expect(next.nodes.destination.children_ids).toEqual([
        "moving-level",
        "existing-level",
      ]);
      expect(next.nodes["moving-level"].parent_id).toBe("destination");
      expect(next.nodes["nested-level"].parent_id).toBe("moving-level");
      expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
      expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

      expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
      expect(validateHierarchy(next).valid).toBe(true);
      expect(JSON.stringify(state)).toBe(originalSnapshot);
    });
  });
});


describe("Iron Rabbit hierarchy model — moving Sublevels into Sublevels", () => {
  test("moves a Sublevel subtree beneath another Sublevel with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-sublevel", "moving-sublevel");
    state = add(state, T.LEVEL, "Nested Level", "moving-sublevel", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
    state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination-sublevel");
    state = add(state, T.LEVEL, "Existing Level", "destination-sublevel", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sublevel", "destination-sublevel", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-sublevel"].children_ids).toEqual([
      "moving-sublevel",
      "existing-level",
    ]);
    expect(next.nodes["moving-sublevel"].parent_id).toBe("destination-sublevel");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-sublevel");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

    // Reparenting must preserve the Sublevel and Level labels within the moved tree.
    expect(getHierarchyDisplayLabel(next, "moving-sublevel")).toBe("SL1");
    expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "nested-sublevel")).toBe("SL1");
    expect(getHierarchyDisplayLabel(next, "existing-level")).toBe("L1");

    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});

describe("Iron Rabbit hierarchy model — moving Sublevels into Branches", () => {
  test("moves a Sublevel subtree into a Branch with descendants and IDs intact", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-sublevel", "moving-sublevel");
    state = add(state, T.LEVEL, "Nested Level", "moving-sublevel", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");
    state = add(state, T.BRANCH, "Destination Branch", "main", "destination-branch");
    state = add(state, T.LEVEL, "Existing Level", "destination-branch", "existing-level");

    const originalIds = Object.keys(state.nodes).sort();
    const originalSnapshot = JSON.stringify(state);
    const next = moveHierarchyNode(state, "moving-sublevel", "destination-branch", 0);

    expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
    expect(next.nodes["destination-branch"].children_ids).toEqual([
      "moving-sublevel",
      "existing-level",
    ]);
    expect(next.nodes["moving-sublevel"].parent_id).toBe("destination-branch");
    expect(next.nodes["nested-level"].parent_id).toBe("moving-sublevel");
    expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
    expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

    // Moving the Sublevel into a Branch must preserve its independent labels.
    expect(getHierarchyDisplayLabel(next, "moving-sublevel")).toBe("SL1");
    expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L1");
    expect(getHierarchyDisplayLabel(next, "nested-sublevel")).toBe("SL1");
    expect(getHierarchyDisplayLabel(next, "existing-level")).toBe("L1");

    expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
    expect(validateHierarchy(next).valid).toBe(true);
    expect(JSON.stringify(state)).toBe(originalSnapshot);
  });
});


describe("Iron Rabbit hierarchy model — moving Sublevels into Main Categories, Subcategories, and Levels", () => {
  const buildState = destinationType => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-sublevel", "moving-sublevel");
    state = add(state, T.LEVEL, "Nested Level", "moving-sublevel", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    if (destinationType === T.MAIN) {
      state = add(state, T.MAIN, "Destination Main", null, "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    } else if (destinationType === T.SUBCATEGORY) {
      state = add(state, T.SUBCATEGORY, "Destination Subcategory", "main", "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    } else {
      state = add(state, T.LEVEL, "Destination Level", "main", "destination");
      state = add(state, T.LEVEL, "Existing Level", "destination", "existing-level");
    }
    return state;
  };

  [
    [T.MAIN, "Main Category"],
    [T.SUBCATEGORY, "Subcategory"],
    [T.LEVEL, "Level"],
  ].forEach(([destinationType, label]) => {
    test(`handles moving a Sublevel subtree to a ${label} according to allowed parent rules`, () => {
      const state = buildState(destinationType);
      const originalIds = Object.keys(state.nodes).sort();
      const originalSnapshot = JSON.stringify(state);

      if (destinationType !== T.LEVEL) {
        expect(() =>
          moveHierarchyNode(state, "moving-sublevel", "destination", 0)
        ).toThrow(HierarchyError);
        expect(Object.keys(state.nodes).sort()).toEqual(originalIds);
        expect(JSON.stringify(state)).toBe(originalSnapshot);
        expect(validateHierarchy(state).valid).toBe(true);
        return;
      }

      const next = moveHierarchyNode(state, "moving-sublevel", "destination", 0);
      expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
      expect(next.nodes.destination.children_ids).toEqual([
        "moving-sublevel",
        "existing-level",
      ]);
      expect(next.nodes["moving-sublevel"].parent_id).toBe("destination");
      expect(next.nodes["nested-level"].parent_id).toBe("moving-sublevel");
      expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
      expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

      // Moving beneath either container restarts the Sublevel's own label chain.
      expect(getHierarchyDisplayLabel(next, "moving-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L1");
      expect(getHierarchyDisplayLabel(next, "nested-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "existing-level")).toBe(
        destinationType === T.LEVEL ? "L2" : "L1"
      );

      expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
      expect(validateHierarchy(next).valid).toBe(true);
      expect(JSON.stringify(state)).toBe(originalSnapshot);
    });
  });
});


describe("Iron Rabbit hierarchy model — moving Sublevels from Branches into valid hierarchy containers", () => {
  const buildState = destinationType => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source Main", null, "source-main");
    state = add(state, T.BRANCH, "Source Branch", "source-main", "source-branch");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-branch", "moving-sublevel");
    state = add(state, T.LEVEL, "Nested Level", "moving-sublevel", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    if (destinationType === T.MAIN) {
      state = add(state, T.MAIN, "Destination Main", null, "destination");
      state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    } else if (destinationType === T.SUBCATEGORY) {
      state = add(state, T.MAIN, "Destination Main", null, "destination-main");
      state = add(state, T.SUBCATEGORY, "Destination Subcategory", "destination-main", "destination");
      state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    } else if (destinationType === T.LEVEL) {
      state = add(state, T.MAIN, "Destination Main", null, "destination-main");
      state = add(state, T.LEVEL, "Destination Level", "destination-main", "destination");
      state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    } else if (destinationType === T.SUBLEVEL) {
      state = add(state, T.MAIN, "Destination Main", null, "destination-main");
      state = add(state, T.LEVEL, "Destination Level", "destination-main", "destination-level");
      state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination");
      state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    } else if (destinationType === T.BRANCH) {
      state = add(state, T.MAIN, "Destination Main", null, "destination-main");
      state = add(state, T.BRANCH, "Destination Branch", "destination-main", "destination");
      state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    }

    return state;
  };

  [
    [T.MAIN, "Main Category"],
    [T.SUBCATEGORY, "Subcategory"],
    [T.LEVEL, "Level"],
    [T.SUBLEVEL, "Sublevel"],
    [T.BRANCH, "Branch"],
  ].forEach(([destinationType, label]) => {
    test(`handles moving a Sublevel subtree from a Branch into a ${label} according to allowed parent rules`, () => {
      const state = buildState(destinationType);
      const originalIds = Object.keys(state.nodes).sort();
      const originalSnapshot = JSON.stringify(state);

      if (destinationType === T.MAIN || destinationType === T.SUBCATEGORY) {
        expect(() =>
          moveHierarchyNode(state, "moving-sublevel", "destination", 0)
        ).toThrow(HierarchyError);
        expect(Object.keys(state.nodes).sort()).toEqual(originalIds);
        expect(JSON.stringify(state)).toBe(originalSnapshot);
        expect(validateHierarchy(state).valid).toBe(true);
        return;
      }

      const next = moveHierarchyNode(state, "moving-sublevel", "destination", 0);
      expect(next.nodes["source-branch"].children_ids).toEqual([]);
      expect(next.nodes.destination.children_ids).toEqual([
        "moving-sublevel",
        "existing-child",
      ]);
      expect(next.nodes["moving-sublevel"].parent_id).toBe("destination");
      expect(next.nodes["nested-level"].parent_id).toBe("moving-sublevel");
      expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
      expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

      // The moved Sublevel starts its own label sequence in every valid destination.
      expect(getHierarchyDisplayLabel(next, "moving-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L1");
      expect(getHierarchyDisplayLabel(next, "nested-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "existing-child")).toBe(
        destinationType === T.LEVEL ? "L2" : "L1"
      );

      expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
      expect(validateHierarchy(next).valid).toBe(true);
      expect(JSON.stringify(state)).toBe(originalSnapshot);
    });
  });
});


describe("Iron Rabbit hierarchy model — moving Sublevels from Sublevels into other containers", () => {
  const buildState = destinationType => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Source Sublevel", "source-level", "source-sublevel");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-sublevel", "moving-sublevel");
    state = add(state, T.LEVEL, "Nested Level", "moving-sublevel", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    if (destinationType === T.LEVEL) {
      state = add(state, T.LEVEL, "Destination Level", "main", "destination");
    } else {
      state = add(state, T.BRANCH, "Destination Branch", "main", "destination");
    }
    state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    return state;
  };

  [
    [T.LEVEL, "Level"],
    [T.BRANCH, "Branch"],
  ].forEach(([destinationType, label]) => {
    test(`moves a Sublevel subtree from a Sublevel into a ${label} with descendants and IDs intact`, () => {
      const state = buildState(destinationType);
      const originalIds = Object.keys(state.nodes).sort();
      const originalSnapshot = JSON.stringify(state);
      const next = moveHierarchyNode(state, "moving-sublevel", "destination", 0);

      expect(next.nodes["source-sublevel"].children_ids).toEqual([]);
      expect(next.nodes.destination.children_ids).toEqual([
        "moving-sublevel",
        "existing-child",
      ]);
      expect(next.nodes["moving-sublevel"].parent_id).toBe("destination");
      expect(next.nodes["nested-level"].parent_id).toBe("moving-sublevel");
      expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
      expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

      // The moved Sublevel and its descendants retain independent labels.
      expect(getHierarchyDisplayLabel(next, "moving-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L1");
      expect(getHierarchyDisplayLabel(next, "nested-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "existing-child")).toBe(
        destinationType === T.LEVEL ? "L2" : "L1"
      );

      expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
      expect(validateHierarchy(next).valid).toBe(true);
      expect(JSON.stringify(state)).toBe(originalSnapshot);
    });
  });
});

describe("Iron Rabbit hierarchy model — moving Sublevels from Levels into hierarchy containers", () => {
  const buildState = destinationType => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Source Level", "main", "source-level");
    state = add(state, T.SUBLEVEL, "Moving Sublevel", "source-level", "moving-sublevel");
    state = add(state, T.LEVEL, "Nested Level", "moving-sublevel", "nested-level");
    state = add(state, T.SUBLEVEL, "Nested Sublevel", "nested-level", "nested-sublevel");
    state = add(state, T.BRANCH, "Nested Branch", "nested-level", "nested-branch");

    if (destinationType === T.SUBLEVEL) {
      state = add(state, T.LEVEL, "Destination Level", "main", "destination-level");
      state = add(state, T.SUBLEVEL, "Destination Sublevel", "destination-level", "destination");
    } else if (destinationType === T.BRANCH) {
      state = add(state, T.BRANCH, "Destination Branch", "main", "destination");
    }
    state = add(state, T.LEVEL, "Existing Child", "destination", "existing-child");
    return state;
  };

  [
    [T.SUBLEVEL, "Sublevel"],
    [T.BRANCH, "Branch"],
  ].forEach(([destinationType, label]) => {
    test(`moves a Sublevel subtree from a Level into a ${label} with descendants and IDs intact`, () => {
      const state = buildState(destinationType);
      const originalIds = Object.keys(state.nodes).sort();
      const originalSnapshot = JSON.stringify(state);
      const next = moveHierarchyNode(state, "moving-sublevel", "destination", 0);

      expect(next.nodes["source-level"].children_ids).toEqual([]);
      expect(next.nodes.destination.children_ids).toEqual([
        "moving-sublevel",
        "existing-child",
      ]);
      expect(next.nodes["moving-sublevel"].parent_id).toBe("destination");
      expect(next.nodes["nested-level"].parent_id).toBe("moving-sublevel");
      expect(next.nodes["nested-sublevel"].parent_id).toBe("nested-level");
      expect(next.nodes["nested-branch"].parent_id).toBe("nested-level");

      // The moved Sublevel and its descendants keep their independent labels.
      expect(getHierarchyDisplayLabel(next, "moving-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "nested-level")).toBe("L1");
      expect(getHierarchyDisplayLabel(next, "nested-sublevel")).toBe("SL1");
      expect(getHierarchyDisplayLabel(next, "existing-child")).toBe("L1");

      expect(Object.keys(next.nodes).sort()).toEqual(originalIds);
      expect(validateHierarchy(next).valid).toBe(true);
      expect(JSON.stringify(state)).toBe(originalSnapshot);
    });
  });
});


describe("Iron Rabbit hierarchy model — pinned subtree movement", () => {
  test("moving a pinned Subcategory preserves its ID, pin state, and descendants", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Source", null, "source");
    state = add(state, T.MAIN, "Destination", null, "destination");
    state = add(state, T.SUBCATEGORY, "Pinned SC", "source", "pinned-sc");
    state = add(state, T.LEVEL, "Nested Level", "pinned-sc", "nested-level");
    state = updateHierarchyNode(state, "pinned-sc", { pinned: true });

    const moved = moveHierarchyNode(state, "pinned-sc", "destination", 0);

    expect(moved.nodes["pinned-sc"].id).toBe("pinned-sc");
    expect(moved.nodes["pinned-sc"].pinned).toBe(true);
    expect(moved.nodes["pinned-sc"].parent_id).toBe("destination");
    expect(moved.nodes["pinned-sc"].children_ids).toEqual(["nested-level"]);
    expect(moved.nodes["nested-level"].parent_id).toBe("pinned-sc");
    expect(moved.nodes["nested-level"].id).toBe("nested-level");
    expect(state.nodes["pinned-sc"].parent_id).toBe("source");
    expect(state.nodes["pinned-sc"].pinned).toBe(true);
    expect(validateHierarchy(moved).valid).toBe(true);
  });
});


describe("hierarchy child-type choices", () => {
  test("exposes only the model-approved child types for each parent type", () => {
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
    expect(getAllowedHierarchyChildTypes("unknown-parent")).toEqual([]);
  });

  test("returns a fresh array so callers cannot mutate the model rules", () => {
    const first = getAllowedHierarchyChildTypes(T.MAIN);
    first.push(T.MAIN);

    expect(getAllowedHierarchyChildTypes(T.MAIN)).toEqual([T.SUBCATEGORY]);
  });
});

describe("revised hierarchy matrix", () => {
  test("supports distinct SC and Sc types and appends ordinary children", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Independent SC", "main", "sc");
    state = add(state, T.NESTED_SUBCATEGORY, "Nested Sc", "sc", "nested-sc");
    state = add(state, T.LEVEL, "First Level", "nested-sc", "l1");
    state = add(state, T.LEVEL, "Second Level", "nested-sc", "l2");
    state = add(state, T.BRANCH, "Branch", "nested-sc", "branch");

    expect(state.nodes.sc.children_ids).toEqual(["nested-sc"]);
    expect(state.nodes["nested-sc"].type).toBe("Sc");
    expect(state.nodes["nested-sc"].children_ids).toEqual(["l1", "l2", "branch"]);
    expect(getHierarchyDisplayLabel(state, "l1")).toBe("L1");
    expect(getHierarchyDisplayLabel(state, "l2")).toBe("L2");
    expect(validateHierarchy(state).valid).toBe(true);
  });

  test("BR accepts SC, Sc, L, SL, and BR", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.BRANCH, "Branch", "main", "br");

    expect(validateHierarchy(state).valid).toBe(false);

    state = add(createEmptyHierarchy(), T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "SC", "main", "sc");
    state = add(state, T.BRANCH, "Branch", "sc", "br");
    state = add(state, T.SUBCATEGORY, "Child SC", "br", "child-sc");
    state = add(state, T.NESTED_SUBCATEGORY, "Child Sc", "br", "child-nested");
    state = add(state, T.LEVEL, "Child L", "br", "child-l");
    state = add(state, T.SUBLEVEL, "Child SL", "br", "child-sl");
    state = add(state, T.BRANCH, "Child BR", "br", "child-br");

    expect(state.nodes.br.children_ids).toEqual([
      "child-sc", "child-nested", "child-l", "child-sl", "child-br",
    ]);
    expect(validateHierarchy(state).valid).toBe(true);
  });
});
