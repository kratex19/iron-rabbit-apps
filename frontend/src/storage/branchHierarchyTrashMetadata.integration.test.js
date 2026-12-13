import {
  createEmptyHierarchy,
  addHierarchyNode,
  updateHierarchyNode,
  HIERARCHY_TYPES as T,
} from "../hierarchy/hierarchyModel";

const localforage = jest.requireActual("localforage");
let StorageService;

beforeAll(async () => {
  await localforage.setDriver(localforage.LOCALSTORAGE);
  StorageService = require("./storageService").default;
});

beforeEach(async () => {
  await StorageService.clearAllData();
});

describe("nested Branch hierarchy Trash and Restore metadata preservation", () => {
  test("storage Trash and Undo preserve every node record in a nested Branch subtree", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Projects",
      id: "main-projects",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Active Work",
      parentId: "main-projects",
      id: "level-active-work",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.BRANCH,
      name: "Outer Branch",
      parentId: "level-active-work",
      id: "branch-outer",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.BRANCH,
      name: "Unrelated Sibling Branch",
      parentId: "level-active-work",
      id: "branch-sibling",
    });

    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Outer Main",
      parentId: "branch-outer",
      id: "outer-main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.SUBCATEGORY,
      name: "Outer Subcategory",
      parentId: "outer-main",
      id: "outer-subcategory",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Outer Level One",
      parentId: "outer-subcategory",
      id: "outer-level-one",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Outer Level Two",
      parentId: "outer-level-one",
      id: "outer-level-two",
    });

    hierarchy = addHierarchyNode(hierarchy, {
      type: T.BRANCH,
      name: "Nested Branch",
      parentId: "outer-level-two",
      id: "branch-nested",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Nested Main",
      parentId: "branch-nested",
      id: "nested-main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.SUBCATEGORY,
      name: "Nested Subcategory",
      parentId: "nested-main",
      id: "nested-subcategory",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Nested Level One",
      parentId: "nested-subcategory",
      id: "nested-level-one",
    });

    const subtreeIds = [
      "branch-outer",
      "outer-main",
      "outer-subcategory",
      "outer-level-one",
      "outer-level-two",
      "branch-nested",
      "nested-main",
      "nested-subcategory",
      "nested-level-one",
    ];

    // Exercise the complete metadata shape supported by hierarchy nodes.
    subtreeIds.forEach((nodeId, index) => {
      hierarchy = updateHierarchyNode(hierarchy, nodeId, {
        favorite: index % 2 === 0,
        icon: `icon-${index}`,
        appearance: {
          background: `#${String(index + 1).padStart(6, "0")}`,
          text_color: `#${String(index + 11).padStart(6, "0")}`,
          border: { style: "solid", width: index + 1 },
        },
        description: `Description for ${nodeId}`,
        seo: {
          slug: `slug-${nodeId}`,
          canonical_url: `https://example.invalid/${nodeId}`,
          title: `SEO title ${index}`,
          description: `SEO description ${index}`,
          keywords: [nodeId, "iron-rabbit"],
        },
        ecommerce: {
          enabled: true,
          sku: `SKU-${index}`,
          product_id: `product-${index}`,
          attributes: { sequence: index, source: nodeId },
        },
      });
    });

    // Accordion state is meaningful on Main Categories and Subcategories.
    ["outer-main", "outer-subcategory", "nested-main", "nested-subcategory"]
      .forEach((nodeId, index) => {
        hierarchy = updateHierarchyNode(hierarchy, nodeId, {
          accordion_open: index % 2 === 0,
        });
      });

    // Assign different pin states throughout the nested subtree.
    subtreeIds.forEach((nodeId, index) => {
      hierarchy = updateHierarchyNode(hierarchy, nodeId, {
        pinned: index % 3 === 0,
      });
    });

    const record = { version: 1, hierarchy, trash: [] };
    await StorageService.saveHierarchyData(record);

    const originalNodes = Object.fromEntries(
      subtreeIds.map(nodeId => [
        nodeId,
        JSON.parse(JSON.stringify(hierarchy.nodes[nodeId])),
      ])
    );

    await StorageService.trashSavedHierarchyNode("branch-outer");

    const afterTrash = await StorageService.getHierarchyData();
    const trashEntry = afterTrash.trash.find(
      entry => entry.root_id === "branch-outer"
    );

    expect(trashEntry).toBeDefined();
    expect(trashEntry.nodes).toEqual(originalNodes);
    subtreeIds.forEach(nodeId => {
      expect(afterTrash.hierarchy.nodes[nodeId]).toBeUndefined();
    });
    expect(afterTrash.hierarchy.nodes["branch-sibling"]).toBeDefined();
    expect(afterTrash.hierarchy.nodes["level-active-work"].children_ids)
      .toEqual(["branch-sibling"]);

    const trashIndex = afterTrash.trash.findIndex(
      entry => entry.root_id === "branch-outer"
    );
    const restored = await StorageService.restoreSavedHierarchyTrashEntry(
      trashIndex
    );

    expect(restored.restoredRootId).toBe("branch-outer");

    const afterRestore = await StorageService.getHierarchyData();
    subtreeIds.forEach(nodeId => {
      expect(afterRestore.hierarchy.nodes[nodeId]).toEqual(originalNodes[nodeId]);
    });
    expect(afterRestore.hierarchy.nodes["level-active-work"].children_ids)
      .toEqual(["branch-outer", "branch-sibling"]);
    expect(afterRestore.hierarchy.nodes["branch-nested"].parent_id)
      .toBe("outer-level-two");
    expect(afterRestore.hierarchy.nodes["nested-main"].parent_id)
      .toBe("branch-nested");
    expect(afterRestore.trash).toEqual([]);
  });
});
