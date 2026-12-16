import { shouldUsePermanentHomeHierarchy } from "./homeHierarchyRendererSelection";

describe("Home hierarchy renderer selection", () => {
  const base = {
    groupByCategory: true,
    viewMode: "list",
    filterBy: "all",
    tree: [{ id: "main-work" }],
    hierarchyInitialized: true,
  };

  test("uses the permanent-ID renderer when grouped List View has a saved tree", () => {
    expect(shouldUsePermanentHomeHierarchy(base)).toBe(true);
  });

  test.each([
    ["hierarchy is still loading", null],
    ["hierarchy read failed and supplied no tree", undefined],
    ["saved hierarchy is empty and not initialized", []],
    ["tree is not an array", {}],
  ])("keeps the legacy renderer when %s", (_description, tree) => {
    expect(shouldUsePermanentHomeHierarchy({ ...base, tree, hierarchyInitialized: false })).toBe(false);
  });

  test("uses the permanent-ID renderer for a successfully initialized empty hierarchy", () => {
    expect(shouldUsePermanentHomeHierarchy({
      ...base,
      tree: [],
      hierarchyInitialized: true,
    })).toBe(true);
  });

  test.each([
    ["grouping is disabled", { groupByCategory: false }],
    ["view is not List View", { viewMode: "icon" }],
    ["Archived view is active", { filterBy: "archived" }],
    ["Trash view is active", { filterBy: "trash" }],
  ])("keeps the legacy renderer when %s", (_description, overrides) => {
    expect(shouldUsePermanentHomeHierarchy({ ...base, ...overrides })).toBe(false);
  });
});
