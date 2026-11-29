import {
  HIERARCHY_TYPES as T,
  createEmptyHierarchy,
  addHierarchyNode,
  trashHierarchyNode,
  restoreArchivedHierarchy,
  validateHierarchy,
} from "./hierarchyModel";

const add = (state, type, name, parentId = null, id = name) =>
  addHierarchyNode(state, { type, name, parentId, id });

const makeHierarchy = () => {
  let state = createEmptyHierarchy();
  state = add(state, T.MAIN, "Workshop", null, "main");
  state = add(state, T.SUBCATEGORY, "Tools", "main", "sc");
  state = add(state, T.LEVEL, "Hand Tools", "sc", "l1");
  state = add(state, T.LEVEL, "Hammers", "l1", "l2");
  state = add(state, T.LEVEL, "Claw Hammers", "l2", "l3");
  return state;
};

describe("Iron Rabbit hierarchy — archived restoration", () => {
  test("restoring an archived Subcategory creates a temporary Main and retains descendants", () => {
    const original = makeHierarchy();
    const archived = trashHierarchyNode(original, "sc");
    const ids = ["restore-main"];

    const restored = restoreArchivedHierarchy(archived.state, archived.trashEntry, {
      idFactory: () => ids.shift(),
    });

    const mainId = restored.restored_root_id;
    expect(restored.state.nodes[mainId].type).toBe(T.MAIN);
    expect(restored.state.nodes[mainId].name).toBe("M-Restore");
    expect(restored.state.nodes.sc.name).toBe("SC-Restore");
    expect(restored.state.nodes.sc.restore_metadata.original_name).toBe("Tools");
    expect(restored.state.nodes.sc.parent_id).toBe(mainId);
    expect(restored.state.nodes.l1.name).toBe("Hand Tools");
    expect(restored.state.nodes.l2.name).toBe("Hammers");
    expect(restored.state.nodes.l3.name).toBe("Claw Hammers");
    expect(restored.state.nodes.l3.parent_id).toBe("l2");
    expect(validateHierarchy(restored.state).valid).toBe(true);
  });

  test("restoring an archived Level creates Main and Subcategory containers", () => {
    const original = makeHierarchy();
    const archived = trashHierarchyNode(original, "l1");
    const ids = ["restore-main", "restore-sc"];

    const restored = restoreArchivedHierarchy(archived.state, archived.trashEntry, {
      idFactory: () => ids.shift(),
    });

    const mainId = restored.restored_root_id;
    const scId = restored.state.nodes[mainId].children_ids[0];

    expect(restored.state.nodes[mainId].name).toBe("M-Restore");
    expect(restored.state.nodes[scId].name).toBe("SC-Restore");
    expect(restored.state.nodes.l1.name).toBe("L1-Restore");
    expect(restored.state.nodes.l1.restore_metadata.original_name).toBe("Hand Tools");
    expect(restored.state.nodes.l1.parent_id).toBe(scId);
    expect(restored.state.nodes.l2.name).toBe("Hammers");
    expect(restored.state.nodes.l3.name).toBe("Claw Hammers");
    expect(restored.state.nodes.l3.parent_id).toBe("l2");
    expect(validateHierarchy(restored.state).valid).toBe(true);
  });

  test("restoring an archived Main uses the archived permanent ID and original name metadata", () => {
    const original = makeHierarchy();
    const archived = trashHierarchyNode(original, "main");

    const restored = restoreArchivedHierarchy(archived.state, archived.trashEntry, {
      idFactory: () => "unused",
    });

    expect(restored.restored_root_id).toBe("main");
    expect(restored.state.nodes.main.name).toBe("M-Restore");
    expect(restored.state.nodes.main.restore_metadata.original_name).toBe("Workshop");
    expect(restored.state.nodes.sc.name).toBe("Tools");
    expect(restored.state.nodes.l1.name).toBe("Hand Tools");
    expect(validateHierarchy(restored.state).valid).toBe(true);
  });

  test("restoring an archived Branch places it under a temporary Main", () => {
    let original = makeHierarchy();
    original = add(original, T.BRANCH, "Research", "l1", "branch");
    original = add(original, T.MAIN, "Research Main", "branch", "branch-main");
    const archived = trashHierarchyNode(original, "branch");

    const restored = restoreArchivedHierarchy(archived.state, archived.trashEntry, {
      idFactory: () => "restore-main",
    });

    const mainId = restored.restored_root_id;
    expect(restored.state.nodes[mainId].name).toBe("M-Restore");
    expect(restored.state.nodes.branch.name).toBe("BR-Restore");
    expect(restored.state.nodes.branch.restore_metadata.original_name).toBe("Research");
    expect(restored.state.nodes.branch.parent_id).toBe(mainId);
    expect(restored.state.nodes["branch-main"].name).toBe("Research Main");
    expect(validateHierarchy(restored.state).valid).toBe(true);
  });

  test("a failed restoration does not partially modify the active hierarchy", () => {
    const original = makeHierarchy();
    const archived = trashHierarchyNode(original, "l1");
    const snapshot = JSON.stringify(archived.state);

    expect(() =>
      restoreArchivedHierarchy(archived.state, archived.trashEntry, {
        idFactory: () => "main",
      })
    ).toThrow();

    expect(JSON.stringify(archived.state)).toBe(snapshot);
  });
});
