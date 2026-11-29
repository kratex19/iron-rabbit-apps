import {
  HIERARCHY_TYPES as T,
  createEmptyHierarchy,
  addHierarchyNode,
  getHierarchyDisplayLabel,
} from "./hierarchyModel";
import { buildHierarchyRenderTree } from "./hierarchyTreeView";

const add = (state, type, name, parentId = null, id = name) =>
  addHierarchyNode(state, { type, name, parentId, id });

describe("ID-based hierarchy render tree", () => {
  test("builds an ordered recursive tree using permanent IDs and derived labels", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.LEVEL, "Writing", "main", "l1");
    state = add(state, T.SUBCATEGORY, "Pencils", "l1", "sc");
    state = add(state, T.LEVEL, "Yellow Pencils", "sc", "sc-l1");
    state = add(state, T.SUBLEVEL, "Details", "sc-l1", "sl1");
    state = add(state, T.LEVEL, "Measurements", "sl1", "sl-l1");
    state = add(state, T.BRANCH, "Reference", "sl1", "branch");

    const tree = buildHierarchyRenderTree(state);

    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({
      id: "main",
      type: T.MAIN,
      name: "School Supplies",
      label: "M",
      depth: 0,
    });
    expect(tree[0].children.map(node => node.id)).toEqual(["l1"]);
    expect(tree[0].children[0].children[0]).toMatchObject({
      id: "sc",
      type: T.SUBCATEGORY,
      label: "SC",
      depth: 2,
    });
    expect(tree[0].children[0].children[0].children[0].label).toBe("L1");
    expect(tree[0].children[0].children[0].children[0].children[0]).toMatchObject({
      id: "sl1",
      type: T.SUBLEVEL,
      label: "SL1",
    });
    expect(tree[0].children[0].children[0].children[0].children[0].children.map(node => node.id))
      .toEqual(["sl-l1", "branch"]);
  });

  test("keeps duplicate names distinct because each rendered node is keyed by ID", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.SUBCATEGORY, "Shared Name", "main", "sc-one");
    state = add(state, T.SUBCATEGORY, "Shared Name", "main", "sc-two");

    const tree = buildHierarchyRenderTree(state);

    expect(tree[0].children.map(node => node.name)).toEqual(["Shared Name", "Shared Name"]);
    expect(tree[0].children.map(node => node.id)).toEqual(["sc-one", "sc-two"]);
    expect(tree[0].children[0].id).not.toBe(tree[0].children[1].id);
  });

  test("starts each sibling Sublevel label sequence independently", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Level", "main", "level");
    state = add(state, T.SUBLEVEL, "First", "level", "sl-one");
    state = add(state, T.SUBLEVEL, "Second", "level", "sl-two");

    const tree = buildHierarchyRenderTree(state);
    const sublevels = tree[0].children[0].children;

    expect(sublevels.map(node => node.label)).toEqual(["SL1", "SL2"]);
    expect(sublevels.map(node => node.id)).toEqual(["sl-one", "sl-two"]);
  });

  test("returns an empty tree for an empty hierarchy", () => {
    expect(buildHierarchyRenderTree(createEmptyHierarchy())).toEqual([]);
  });
});
