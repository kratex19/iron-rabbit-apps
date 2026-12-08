import {
  createEmptyHierarchy,
  addHierarchyNode,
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

describe("permanent hierarchy Trash storage identity", () => {
  test("restores the selected entry by stable identity after Trash order changes", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "First Category",
      id: "first-category",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Second Category",
      id: "second-category",
    });

    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });

    await StorageService.trashSavedHierarchyNode("first-category");
    await StorageService.trashSavedHierarchyNode("second-category");

    const trashedRecord = await StorageService.getHierarchyData();
    const selectedEntry = trashedRecord.trash.find(
      entry => entry.root_id === "second-category"
    );
    expect(selectedEntry).toBeDefined();

    // Simulate another reader changing the Trash list order after the
    // user selected an entry. The stable identity must still select the
    // same subtree rather than restoring whichever entry now has that index.
    await StorageService.saveHierarchyData({
      ...trashedRecord,
      trash: [...trashedRecord.trash].reverse(),
    });

    const result = await StorageService.restoreSavedHierarchyTrashEntry(
      selectedEntry
    );

    expect(result.restoredRootId).toBe("second-category");

    const saved = await StorageService.getHierarchyData();
    expect(saved.hierarchy.nodes["second-category"]).toMatchObject({
      id: "second-category",
      name: "Second Category",
      type: T.MAIN,
    });
    expect(saved.hierarchy.nodes["first-category"]).toBeUndefined();
    expect(saved.trash.map(entry => entry.root_id)).toEqual([
      "first-category",
    ]);
  });
});
