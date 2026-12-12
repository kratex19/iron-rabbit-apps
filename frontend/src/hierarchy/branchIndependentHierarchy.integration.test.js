import {
  buildHierarchyRenderTree,
} from "./hierarchyTreeView";
import {
  buildHomeHierarchyRenderData,
} from "./homeHierarchyRenderAdapter";
import {
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";

const localforage = jest.requireActual("localforage");
let StorageService;

beforeAll(async () => {
  await localforage.setDriver(localforage.LOCALSTORAGE);
  StorageService = require("../storage/storageService").default;
});

beforeEach(async () => {
  await StorageService.clearAllData();
});

describe("independent Branch hierarchy through saved Home data", () => {
  test("creates, renders, pins, moves, trashes, and restores a complete Branch hierarchy", async () => {
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy: {
        version: 1,
        root_ids: [],
        nodes: {},
      },
      trash: [],
    });

    await StorageService.createSavedHierarchyNode({
      type: T.MAIN,
      name: "Projects",
      id: "main-projects",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.LEVEL,
      name: "Active Work",
      parentId: "main-projects",
      id: "level-active-work",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.MAIN,
      name: "Personal",
      id: "main-personal",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.LEVEL,
      name: "Home Projects",
      parentId: "main-personal",
      id: "level-home-projects",
    });

    await StorageService.createSavedHierarchyNode({
      type: T.BRANCH,
      name: "Independent Branch",
      parentId: "level-active-work",
      id: "branch-independent",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.MAIN,
      name: "Branch Main",
      parentId: "branch-independent",
      id: "branch-main",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.SUBCATEGORY,
      name: "Branch Subcategory",
      parentId: "branch-main",
      id: "branch-subcategory",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.LEVEL,
      name: "Branch Level One",
      parentId: "branch-subcategory",
      id: "branch-level-one",
    });
    await StorageService.createSavedHierarchyNode({
      type: T.LEVEL,
      name: "Branch Level Two",
      parentId: "branch-level-one",
      id: "branch-level-two",
    });

    await StorageService.setSavedHierarchyAccordionState("branch-main", true);
    await StorageService.setSavedHierarchyAccordionState("branch-subcategory", true);
    await StorageService.setSavedHierarchyPinnedState("branch-level-two", true);

    let saved = await StorageService.getHierarchyData();
    let renderData = buildHomeHierarchyRenderData(
      buildHierarchyRenderTree(saved.hierarchy),
      [],
      saved
    );

    const initialBranch = renderData.tree[0].children[0].children[0];
    expect(initialBranch).toMatchObject({
      id: "branch-independent",
      type: T.BRANCH,
      name: "Independent Branch",
    });
    expect(initialBranch.children[0]).toMatchObject({
      id: "branch-main",
      type: T.MAIN,
      accordion_open: true,
    });
    expect(initialBranch.children[0].children[0]).toMatchObject({
      id: "branch-subcategory",
      type: T.SUBCATEGORY,
      accordion_open: true,
    });
    expect(initialBranch.children[0].children[0].children[0]).toMatchObject({
      id: "branch-level-one",
      label: "L1",
    });
    expect(initialBranch.children[0].children[0].children[0].children[0])
      .toMatchObject({
        id: "branch-level-two",
        label: "L2",
        pinned: true,
      });

    await StorageService.moveSavedHierarchyNode(
      "branch-independent",
      "level-home-projects",
      0
    );

    saved = await StorageService.getHierarchyData();
    renderData = buildHomeHierarchyRenderData(
      buildHierarchyRenderTree(saved.hierarchy),
      [],
      saved
    );
    const movedBranch = renderData.tree[1].children[0].children[0];
    expect(movedBranch.id).toBe("branch-independent");
    expect(movedBranch.children[0].id).toBe("branch-main");
    expect(movedBranch.children[0].children[0].id).toBe("branch-subcategory");
    expect(movedBranch.children[0].children[0].children[0].label).toBe("L1");
    expect(
      movedBranch.children[0].children[0].children[0].children[0].label
    ).toBe("L2");
    expect(saved.hierarchy.nodes["branch-level-two"].pinned).toBe(true);

    await StorageService.trashSavedHierarchyNode("branch-independent");
    const trashedRecord = await StorageService.getHierarchyData();
    const selectedEntry = trashedRecord.trash.find(
      entry => entry.root_id === "branch-independent"
    );
    expect(selectedEntry).toBeDefined();
    expect(trashedRecord.hierarchy.nodes["branch-independent"]).toBeUndefined();
    expect(trashedRecord.hierarchy.nodes["branch-main"]).toBeUndefined();

    const restored = await StorageService.restoreSavedHierarchyTrashEntry(
      trashedRecord.trash.findIndex(
        entry => entry.root_id === "branch-independent"
      )
    );
    expect(restored.restoredRootId).toBe("branch-independent");

    saved = await StorageService.getHierarchyData();
    renderData = buildHomeHierarchyRenderData(
      buildHierarchyRenderTree(saved.hierarchy),
      [],
      saved
    );
    const restoredBranch = renderData.tree[1].children[0].children[0];
    expect(restoredBranch.id).toBe("branch-independent");
    expect(restoredBranch.children[0].id).toBe("branch-main");
    expect(restoredBranch.children[0].children[0].id).toBe("branch-subcategory");
    expect(restoredBranch.children[0].children[0].children[0]).toMatchObject({
      id: "branch-level-one",
      label: "L1",
    });
    expect(
      restoredBranch.children[0].children[0].children[0].children[0]
    ).toMatchObject({
      id: "branch-level-two",
      label: "L2",
      pinned: true,
    });
    expect(saved.trash).toEqual([]);
  });
});
