import { getHierarchyNameSuggestions } from "./hierarchyNameSuggestions";

describe("Iron Rabbit hierarchy name suggestions", () => {
  test("puts the archived original name and current name first", () => {
    const result = getHierarchyNameSuggestions({
      node: {
        id: "restored-main",
        type: "M",
        name: "M-Restore",
        restore_metadata: { original_name: "Workshop" },
      },
    });

    expect(result.original).toEqual({
      name: "Workshop",
      source: "original",
      type: "M",
    });
    expect(result.current).toEqual({
      name: "M-Restore",
      source: "current",
      type: "M",
    });
  });

  test("suggests similar names from same-type hierarchy nodes only", () => {
    const result = getHierarchyNameSuggestions({
      node: { id: "main", type: "M", name: "Workshop Tools" },
      nodes: {
        main: { id: "main", type: "M", name: "Workshop Tools" },
        similar: { id: "similar", type: "M", name: "Workshop Equipment" },
        unrelated: { id: "unrelated", type: "M", name: "Garden" },
        wrongType: { id: "wrongType", type: "SC", name: "Workshop Tools" },
      },
    });

    expect(result.similar.map(item => item.name)).toEqual(["Workshop Equipment"]);
    expect(result.similar[0].source).toBe("similar");
  });

  test("most-used and recently-used suggestions are ranked separately", () => {
    const result = getHierarchyNameSuggestions({
      node: { id: "main", type: "M", name: "M-Restore" },
      nameHistory: [
        { name: "Projects", type: "M", usage_count: 12, last_used_at: "2026-01-01" },
        { name: "Workshop", type: "M", usage_count: 3, last_used_at: "2026-05-01" },
        { name: "Garden", type: "M", usage_count: 7, last_used_at: "2026-03-01" },
        { name: "Tools", type: "SC", usage_count: 100, last_used_at: "2026-06-01" },
      ],
    });

    expect(result.most_used.map(item => item.name)).toEqual([
      "Projects", "Garden", "Workshop",
    ]);
    expect(result.recently_used.map(item => item.name)).toEqual([
      "Workshop", "Garden", "Projects",
    ]);
  });

  test("does not duplicate names across suggestion groups", () => {
    const result = getHierarchyNameSuggestions({
      node: {
        id: "main",
        type: "M",
        name: "M-Restore",
        restore_metadata: { original_name: "Workshop" },
      },
      nameHistory: [
        { name: "Workshop", type: "M", usage_count: 9, last_used_at: "2026-01-01" },
        { name: "M-Restore", type: "M", usage_count: 4, last_used_at: "2026-02-01" },
        { name: "Projects", type: "M", usage_count: 2, last_used_at: "2026-03-01" },
      ],
    });

    const names = [
      result.original?.name,
      result.current?.name,
      ...result.similar.map(item => item.name),
      ...result.most_used.map(item => item.name),
      ...result.recently_used.map(item => item.name),
    ].filter(Boolean).map(name => name.toLocaleLowerCase());

    expect(new Set(names).size).toBe(names.length);
  });

  test("returns empty groups safely when no node is supplied", () => {
    expect(getHierarchyNameSuggestions()).toEqual({
      original: null,
      current: null,
      similar: [],
      most_used: [],
      recently_used: [],
    });
  });

  test("limits generated suggestion groups and handles invalid limits", () => {
    const nameHistory = Array.from({ length: 10 }, (_, index) => ({
      name: `Category ${index}`,
      type: "M",
      usage_count: 10 - index,
      last_used_at: `2026-01-${String(index + 1).padStart(2, "0")}`,
    }));

    const result = getHierarchyNameSuggestions({
      node: { id: "main", type: "M", name: "New" },
      nameHistory,
      limit: 2,
    });

    expect(result.most_used).toHaveLength(2);
    expect(result.recently_used).toHaveLength(2);

    const defaulted = getHierarchyNameSuggestions({
      node: { id: "main", type: "M", name: "New" },
      nameHistory,
      limit: 0,
    });

    expect(defaulted.most_used).toHaveLength(6);
  });
});
