import { buildPinnedHierarchyShortcuts } from "./pinnedHierarchyShortcuts";

describe("buildPinnedHierarchyShortcuts", () => {
  test("creates ID-based shortcuts for pinned nodes at every depth", () => {
    const tree = [
      {
        id: "main",
        type: "M",
        name: "School Supplies",
        label: "M",
        pinned: true,
        children: [
          {
            id: "level",
            type: "L",
            name: "Writing",
            label: "L1",
            pinned: false,
            children: [
              {
                id: "subcategory",
                type: "SC",
                name: "Pencils",
                label: "SC",
                pinned: true,
                children: [
                  {
                    id: "sublevel",
                    type: "SL",
                    name: "Details",
                    label: "SL1",
                    pinned: true,
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];

    const shortcuts = buildPinnedHierarchyShortcuts(tree);

    expect(shortcuts.map(({ nodeId }) => nodeId)).toEqual([
      "main",
      "subcategory",
      "sublevel",
    ]);
    expect(shortcuts[1]).toEqual({
      nodeId: "subcategory",
      type: "SC",
      name: "Pencils",
      label: "SC",
      path: [
        { id: "main", type: "M", name: "School Supplies", label: "M" },
        { id: "level", type: "L", name: "Writing", label: "L1" },
        { id: "subcategory", type: "SC", name: "Pencils", label: "SC" },
      ],
    });
  });

  test("keeps same-named pinned nodes distinct by permanent ID", () => {
    const tree = [
      {
        id: "main",
        type: "M",
        name: "Main",
        children: [
          { id: "first", type: "SC", name: "Shared", pinned: true, children: [] },
          { id: "second", type: "SC", name: "Shared", pinned: true, children: [] },
        ],
      },
    ];

    expect(buildPinnedHierarchyShortcuts(tree).map(item => item.nodeId))
      .toEqual(["first", "second"]);
  });

  test("does not mutate or copy the source hierarchy nodes", () => {
    const node = {
      id: "main",
      type: "M",
      name: "Main",
      pinned: true,
      children: [],
    };
    const tree = [node];
    const before = JSON.stringify(tree);

    const shortcuts = buildPinnedHierarchyShortcuts(tree);

    expect(JSON.stringify(tree)).toBe(before);
    expect(shortcuts[0].path[0]).not.toBe(node);
    expect(shortcuts[0]).not.toHaveProperty("children");
  });

  test("returns an empty list for invalid or empty input", () => {
    expect(buildPinnedHierarchyShortcuts(null)).toEqual([]);
    expect(buildPinnedHierarchyShortcuts({})).toEqual([]);
    expect(buildPinnedHierarchyShortcuts([])).toEqual([]);
  });
});
