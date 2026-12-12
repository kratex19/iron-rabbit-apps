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
  jest.spyOn(StorageService, "inspectMigrationStartupGate").mockResolvedValue({
    outcome: "ALLOW_NORMAL_STARTUP",
  });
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

  test("rejects a stale Trash selection after that entry has already been restored", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "Retry Safe Category",
      id: "retry-safe-category",
    });

    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy,
      trash: [],
    });
    await StorageService.trashSavedHierarchyNode("retry-safe-category");

    const trashedRecord = await StorageService.getHierarchyData();
    const selectedEntry = trashedRecord.trash.find(
      entry => entry.root_id === "retry-safe-category"
    );
    expect(selectedEntry).toBeDefined();

    const firstRestore = await StorageService.restoreSavedHierarchyTrashEntry(
      selectedEntry
    );
    expect(firstRestore.restoredRootId).toBe("retry-safe-category");

    const savedAfterFirstRestore = await StorageService.getHierarchyData();
    await expect(
      StorageService.restoreSavedHierarchyTrashEntry(selectedEntry)
    ).rejects.toThrow("The selected hierarchy Trash entry does not exist.");

    const savedAfterRetry = await StorageService.getHierarchyData();
    expect(savedAfterRetry).toEqual(savedAfterFirstRestore);
    expect(savedAfterRetry.hierarchy.nodes["retry-safe-category"]).toMatchObject({
      id: "retry-safe-category",
      name: "Retry Safe Category",
      type: T.MAIN,
    });
    expect(savedAfterRetry.trash).toEqual([]);
    expect(savedAfterRetry).toEqual(savedAfterFirstRestore);
  });

});
