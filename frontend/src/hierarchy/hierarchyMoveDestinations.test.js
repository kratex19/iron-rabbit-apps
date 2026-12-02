import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import { getHierarchyMoveDestinations } from "./hierarchyMoveDestinations";

const add = (state, type, name, parentId = null, id = name) =>
  addHierarchyNode(state, { type, name, parentId, id });

function makeHierarchy() {
  let state = createEmptyHierarchy();
  state = add(state, T.MAIN, "School Supplies", null, "main");
  state = add(state, T.SUBCATEGORY, "Writing", "main", "sc");
  state = add(state, T.LEVEL, "Pencils", "sc", "level");
  state = add(state, T.SUBLEVEL, "Lead Types", "level", "sublevel");
  state = add(state, T.BRANCH, "Special Projects", "level", "branch");
  state = add(state, T.MAIN, "Personal", null, "personal");
  return state;
}

describe("permanent-ID hierarchy move destinations", () => {
  test("offers only destinations accepted by the hierarchy model", () => {
    const state = makeHierarchy();
    const destinations = getHierarchyMoveDestinations(state, "level");
    const parentIds = destinations.map(item => item.parentId);

    expect(parentIds).toContain("sc");
    expect(parentIds).toContain("main");
    expect(parentIds).not.toContain("level");
    expect(parentIds).not.toContain("sublevel");
    expect(parentIds).not.toContain("branch");
    expect(parentIds).not.toContain(null);
  });

  test("excludes the moving node and every descendant as a destination", () => {
    const state = makeHierarchy();
    const destinations = getHierarchyMoveDestinations(state, "sc");
    const parentIds = destinations.map(item => item.parentId);

    expect(parentIds).not.toContain("sc");
    expect(parentIds).not.toContain("level");
    expect(parentIds).not.toContain("sublevel");
    expect(parentIds).not.toContain("branch");
  });

  test("offers the root only for Main Categories", () => {
    const state = makeHierarchy();

    const mainDestinations = getHierarchyMoveDestinations(state, "main");
    const levelDestinations = getHierarchyMoveDestinations(state, "level");

    expect(mainDestinations.some(item => item.parentId === null)).toBe(true);
    expect(levelDestinations.some(item => item.parentId === null)).toBe(false);
  });

  test("includes current parent and append position for each valid destination", () => {
    const state = makeHierarchy();
    const destinations = getHierarchyMoveDestinations(state, "sc");
    const current = destinations.find(item => item.parentId === "main");
    const other = destinations.find(item => item.parentId === "personal");

    expect(current).toMatchObject({
      parentName: "School Supplies",
      parentType: T.MAIN,
      childCount: 0,
      appendPosition: 0,
      isCurrentParent: true,
      positionOptions: [{ position: 0, label: "At end" }],
    });
    expect(other).toMatchObject({
      parentName: "Personal",
      parentType: T.MAIN,
      childCount: 0,
      appendPosition: 0,
      isCurrentParent: false,
      positionOptions: [{ position: 0, label: "At end" }],
    });
  });

  test("distinguishes identically named destinations by their full hierarchy paths", () => {
    let state = makeHierarchy();
    state = add(state, T.MAIN, "Office Supplies", null, "office");
    state = add(state, T.SUBCATEGORY, "Writing", "office", "office-writing");

    const destinations = getHierarchyMoveDestinations(state, "level");
    const schoolWriting = destinations.find(item => item.parentId === "sc");
    const officeWriting = destinations.find(item => item.parentId === "office-writing");

    expect(schoolWriting.parentName).toBe("Writing");
    expect(officeWriting.parentName).toBe("Writing");
    expect(schoolWriting.parentPath).toBe(
      "M — School Supplies / SC — Writing"
    );
    expect(officeWriting.parentPath).toBe(
      "M — Office Supplies / SC — Writing"
    );
    expect(schoolWriting.parentPath).not.toBe(officeWriting.parentPath);
  });

  test("offers before-sibling and end positions without including the moving item", () => {
    const state = makeHierarchy();
    const destination = getHierarchyMoveDestinations(state, "level")
      .find(item => item.parentId === "sc");

    expect(destination.positionOptions).toEqual([
      { position: 0, label: "Before SL1 — Lead Types" },
      { position: 1, label: "Before BR — Special Projects" },
      { position: 2, label: "At end" },
    ]);
    expect(destination.positionOptions.some(option =>
      option.label.includes("Pencils")
    )).toBe(false);
  });

  test("append position excludes a Main Category already at the root", () => {
    const state = makeHierarchy();
    const root = getHierarchyMoveDestinations(state, "main")
      .find(item => item.parentId === null);

    expect(root).toMatchObject({
      childCount: 1,
      appendPosition: 1,
      isCurrentParent: true,
    });
  });

  test("does not mutate hierarchy state while building choices", () => {
    const state = makeHierarchy();
    const snapshot = JSON.stringify(state);

    getHierarchyMoveDestinations(state, "level");

    expect(JSON.stringify(state)).toBe(snapshot);
  });

  test("returns no choices for a missing node or invalid state", () => {
    const state = makeHierarchy();

    expect(getHierarchyMoveDestinations(state, "missing")).toEqual([]);
    expect(getHierarchyMoveDestinations(null, "main")).toEqual([]);
  });
});
