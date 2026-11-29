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


  test("rejects a root reference to a missing node", () => {
    const state = createEmptyHierarchy();
    state.root_ids.push("missing");

    expect(() => buildHierarchyRenderTree(state))
      .toThrow("missing node: missing");
  });

  test("rejects a child reference to a missing node", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state.nodes.main.children_ids.push("missing");

    expect(() => buildHierarchyRenderTree(state))
      .toThrow("missing node: missing");
  });

  test("rejects repeated node references instead of rendering a node twice", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Level", "main", "level");
    state.nodes.main.children_ids.push("level");

    expect(() => buildHierarchyRenderTree(state))
      .toThrow("repeated node or cycle: level");
  });

  test("rejects a child whose parent ID does not match its tree position", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state = add(state, T.LEVEL, "Level", "main", "level");
    state.nodes.level.parent_id = "another-parent";

    expect(() => buildHierarchyRenderTree(state))
      .toThrow("inconsistent parent for node: level");
  });

  test("rejects malformed child collections", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "Main", null, "main");
    state.nodes.main.children_ids = null;

    expect(() => buildHierarchyRenderTree(state))
      .toThrow("invalid children for node: main");
  });

  test("returns an empty tree for an empty hierarchy", () => {
    expect(buildHierarchyRenderTree(createEmptyHierarchy())).toEqual([]);
  });
});


describe("ID-based hierarchy render tree — hierarchy icon presentation data", () => {
  test("passes each item's own icon into its matching rendered row data", () => {
    let state = createEmptyHierarchy();
    state = add(state, T.MAIN, "School Supplies", null, "main");
    state = add(state, T.SUBCATEGORY, "Art Supplies", "main", "sc");
    state = add(state, T.LEVEL, "Paint", "sc", "level");
    state = add(state, T.SUBLEVEL, "Brush Types", "level", "sublevel");
    state = add(state, T.BRANCH, "Special Projects", "sublevel", "branch");

    state.nodes.main.icon = "folder";
    state.nodes.sc.icon = "palette";
    state.nodes.level.icon = "paintbrush";
    state.nodes.sublevel.icon = "layers";
    state.nodes.branch.icon = "git-branch";

    const tree = buildHierarchyRenderTree(state);
    const rendered = [
      tree[0],
      tree[0].children[0],
      tree[0].children[0].children[0],
      tree[0].children[0].children[0].children[0],
      tree[0].children[0].children[0].children[0].children[0],
    ];

    expect(rendered.map(node => node.id)).toEqual([
      "main", "sc", "level", "sublevel", "branch",
    ]);
    expect(rendered.map(node => node.icon)).toEqual([
      "folder", "palette", "paintbrush", "layers", "git-branch",
    ]);
  });
});
