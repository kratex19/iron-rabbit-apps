import { getVisibleSubcategoryBuckets } from "./pinnedSubcategoryHelpers";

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
