import { getVisibleSubcategoryBuckets, getPinnedHierarchyOpenKeys, getPinnedSubcategoryBuckets } from "./pinnedSubcategoryHelpers";

describe("getVisibleSubcategoryBuckets", () => {
  const buckets = [
    ["School", [{ id: "school-note", category_path: ["Home", "School"] }]],
    ["Office", [{ id: "office-note", category_path: ["Home", "Office"] }]],
  ];

  test("keeps pinned subcategories in their original hierarchy", () => {
    const pinnedKeys = new Set(["Home\u241ESchool"]);

    expect(getVisibleSubcategoryBuckets(buckets, pinnedKeys)).toEqual(buckets);
    expect(getVisibleSubcategoryBuckets(buckets, pinnedKeys)).toContainEqual(buckets[0]);
  });

  test("keeps unpinned and pinned siblings in their original order", () => {
    const pinnedKeys = new Set(["Home\u241EOffice"]);

    expect(getVisibleSubcategoryBuckets(buckets, pinnedKeys)).toEqual([
      buckets[0],
      buckets[1],
    ]);
  });

  test("returns an empty list for no hierarchy buckets", () => {
    expect(getVisibleSubcategoryBuckets([], new Set(["Home\u241ESchool"]))).toEqual([]);
  });
});

describe("getPinnedHierarchyOpenKeys", () => {
  test("opens the category and each nested ancestor in order", () => {
    expect(getPinnedHierarchyOpenKeys(["Home", "School", "Art", "Paint"]))
      .toEqual([
        "Home",
        "Home\u241ESchool",
        "Home\u241ESchool\u241EArt",
        "Home\u241ESchool\u241EArt\u241EPaint",
      ]);
  });

  test("returns no keys for an empty or invalid path", () => {
    expect(getPinnedHierarchyOpenKeys([])).toEqual([]);
    expect(getPinnedHierarchyOpenKeys(null)).toEqual([]);
  });

  test("trims empty path segments before building keys", () => {
    expect(getPinnedHierarchyOpenKeys([" Home ", "", " School "]))
      .toEqual(["Home", "Home\u241ESchool"]);
  });
});


describe("getPinnedSubcategoryBuckets", () => {
  const notes = [
    { id: "school-active", category_path: ["Home", "School"] },
    { id: "school-deep", category_path: ["Home", "School", "Art"] },
    { id: "office-active", category_path: ["Home", "Office"] },
    { id: "school-archived", category_path: ["Home", "School"], archived_at: "2026-01-01" },
    { id: "school-deleted", category_path: ["Home", "School"], deleted_at: "2026-01-01" },
  ];

  test("counts all active notes regardless of current view filters", () => {
    const buckets = getPinnedSubcategoryBuckets(
      [["Home", "School"], ["Home", "Office"]],
      notes
    );

    expect(buckets.map(({ path, notes: bucketNotes }) => [
      path.join("/"),
      bucketNotes.map((note) => note.id),
    ])).toEqual([
      ["Home/School", ["school-active", "school-deep"]],
      ["Home/Office", ["office-active"]],
    ]);
  });

  test("assigns each note only to the deepest matching pinned path", () => {
    const buckets = getPinnedSubcategoryBuckets(
      [["Home", "School"], ["Home", "School", "Art"]],
      notes
    );

    expect(buckets[0].notes.map((note) => note.id)).toEqual(["school-active"]);
    expect(buckets[1].notes.map((note) => note.id)).toEqual(["school-deep"]);
  });

  test("supports legacy category and subcategory fields", () => {
    const buckets = getPinnedSubcategoryBuckets(
      [["Home", "School"]],
      [{ id: "legacy", category: "Home", subcategory: "School" }]
    );

    expect(buckets[0].notes.map((note) => note.id)).toEqual(["legacy"]);
  });
});
