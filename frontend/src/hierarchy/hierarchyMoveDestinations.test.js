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

  test.each([
    [T.MAIN, "moving-main", ["ROOT", T.SUBLEVEL, T.BRANCH]],
    [T.SUBCATEGORY, "moving-sc", [T.MAIN, T.LEVEL, T.SUBLEVEL, T.BRANCH]],
    [T.LEVEL, "moving-level", [T.MAIN, T.SUBCATEGORY, T.LEVEL, T.SUBLEVEL, T.BRANCH]],
    [T.SUBLEVEL, "moving-sublevel", [T.LEVEL, T.SUBLEVEL, T.BRANCH]],
    [T.BRANCH, "moving-branch", [T.MAIN, T.SUBCATEGORY, T.LEVEL, T.SUBLEVEL, T.BRANCH]],
  ])(
    "offers only model-approved parent types when moving %s",
    (movingType, movingId, expectedParentTypes) => {
      let state = createEmptyHierarchy();
      state = add(state, T.MAIN, "Root Main", null, "root-main");
      state = add(state, T.LEVEL, "Candidate Level", "root-main", "candidate-level");
      state = add(state, T.SUBCATEGORY, "Candidate SC", "root-main", "candidate-sc");
      state = add(state, T.BRANCH, "Candidate Branch", "root-main", "candidate-branch");
      state = add(state, T.SUBLEVEL, "Candidate Sublevel", "candidate-level", "candidate-sublevel");
      state = add(state, T.MAIN, "Candidate Main", "candidate-sublevel", "candidate-main");

      if (movingType === T.MAIN) {
        // Candidate Main is already nested beneath a valid Sublevel parent.
      } else if (movingType === T.SUBCATEGORY) {
        state = add(state, movingType, "Moving SC", "root-main", movingId);
      } else if (movingType === T.LEVEL) {
        state = add(state, movingType, "Moving Level", "root-main", movingId);
      } else if (movingType === T.SUBLEVEL) {
        state = add(state, movingType, "Moving Sublevel", "candidate-level", movingId);
      } else {
        state = add(state, movingType, "Moving Branch", "root-main", movingId);
      }

      const destinations = getHierarchyMoveDestinations(
        state,
        movingType === T.MAIN ? "candidate-main" : movingId
      );
      const actualParentTypes = destinations.map(destination =>
        destination.parentType ?? "ROOT"
      );

      expect([...new Set(actualParentTypes)].sort()).toEqual(
        [...expectedParentTypes].sort()
      );
    }
  );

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
