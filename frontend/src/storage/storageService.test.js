jest.mock("localforage", () => {
  const mockStores = new Map();
  const mockInstances = [];
  const mockCreateInstance = jest.fn(({ storeName }) => {
    if (!mockStores.has(storeName)) mockStores.set(storeName, new Map());
    const data = mockStores.get(storeName);
    const instance = {
      storeName,
      getItem: jest.fn(async (key) => data.has(key) ? data.get(key) : null),
      setItem: jest.fn(async (key, value) => { data.set(key, value); return value; }),
      removeItem: jest.fn(async (key) => data.delete(key)),
      clear: jest.fn(async () => data.clear()),
      iterate: jest.fn(async (callback) => {
        for (const [key, value] of data.entries()) callback(value, key);
      }),
    };
    mockInstances.push(instance);
    return instance;
  });
  const mockLocalForage = {
    createInstance: mockCreateInstance,
    __stores: mockStores,
    __instances: mockInstances,
  };
  // localforage is a CommonJS package. Returning the instance directly lets
  // Babel's default-import interop wrap it consistently for both imports.
  return mockLocalForage;
});

// Load both modules only after the mock is registered. This guarantees the
// storage service creates its six stores from the same mocked module instance.
const localforage = require("localforage");
const StorageService = require("./storageService").default;

describe("ID-based hierarchy storage", () => {
  beforeEach(() => {
    for (const store of localforage.__stores.values()) store.clear();
  });

  test("storage service and test use the same localforage mock instances", () => {
    expect(localforage.createInstance).toHaveBeenCalledTimes(6);
    expect(localforage.__instances.map((instance) => instance.storeName)).toEqual([
      "notes", "settings", "templates", "files", "metadata", "hierarchy",
    ]);
    expect(localforage.__instances[5].getItem).toBeDefined();
  });

  test("stores active hierarchy and Trash together as one record", async () => {
    const record = {
      version: 1,
      hierarchy: { version: 1, root_ids: ["m-1"], nodes: { "m-1": { id: "m-1" } } },
      trash: [{ root_id: "m-2", nodes: { "m-2": { id: "m-2" } } }],
    };

    await expect(StorageService.saveHierarchyData(record)).resolves.toBe(record);
    await expect(StorageService.getHierarchyData()).resolves.toEqual(record);
  });

  test("rejects invalid hierarchy storage payloads without writing", async () => {
    await expect(StorageService.saveHierarchyData(null)).rejects.toThrow(
      "Hierarchy data must be an object."
    );
    await expect(StorageService.saveHierarchyData([])).rejects.toThrow(
      "Hierarchy data must be an object."
    );
    await expect(StorageService.getHierarchyData()).resolves.toBeNull();
  });

  test("includes hierarchy data in full backups when present", async () => {
    const record = { version: 1, hierarchy: { root_ids: [] }, trash: [] };
    await StorageService.saveHierarchyData(record);

    const backup = await StorageService.exportAllData();

    expect(backup.data.hierarchy_data).toEqual(record);
  });

  test("omits hierarchy_data from backups before the new hierarchy exists", async () => {
    const backup = await StorageService.exportAllData();

    expect(Object.prototype.hasOwnProperty.call(backup.data, "hierarchy_data")).toBe(false);
  });

  test("replace import restores hierarchy data from a backup", async () => {
    const existing = { version: 1, hierarchy: { root_ids: ["old"] }, trash: [] };
    const incoming = { version: 1, hierarchy: { root_ids: ["new"] }, trash: [] };
    await StorageService.saveHierarchyData(existing);

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {}, hierarchy_data: incoming },
    }, "replace");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(incoming);
  });

  test("older replace backups without hierarchy_data preserve newer local hierarchy", async () => {
    const existing = { version: 1, hierarchy: { root_ids: ["keep"] }, trash: [] };
    await StorageService.saveHierarchyData(existing);

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {} },
    }, "replace");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(existing);
  });

  test("merge import does not overwrite an existing local hierarchy", async () => {
    const existing = { version: 1, hierarchy: { root_ids: ["local"] }, trash: [] };
    const incoming = { version: 1, hierarchy: { root_ids: ["backup"] }, trash: [] };
    await StorageService.saveHierarchyData(existing);

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {}, hierarchy_data: incoming },
    }, "merge");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(existing);
  });

  test("merge import restores hierarchy when no local hierarchy exists", async () => {
    const incoming = { version: 1, hierarchy: { root_ids: ["backup"] }, trash: [] };

    await StorageService.importAllData({
      app: "Iron Rabbit",
      data: { notes: [], templates: [], files: {}, hierarchy_data: incoming },
    }, "merge");

    await expect(StorageService.getHierarchyData()).resolves.toEqual(incoming);
  });

  test("Clear All Data clears the dedicated hierarchy store", async () => {
    await StorageService.saveHierarchyData({
      version: 1,
      hierarchy: { root_ids: ["m-1"] },
      trash: [],
    });

    await StorageService.clearAllData();

    await expect(StorageService.getHierarchyData()).resolves.toBeNull();
  });
});
