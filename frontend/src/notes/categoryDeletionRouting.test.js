import { routeCategoryDeleteToChoice } from "./categoryDeletionRouting";

const path = ["Home", "School"];

const makeDependencies = (getAllNotes) => ({
  storage: { getAllNotes: jest.fn(getAllNotes) },
  rawPath: [" Home ", "School"],
  cleanupPinnedRefs: jest.fn().mockResolvedValue({ pinned_subcategory_paths: [] }),
  inFlightPaths: new Set(),
});

const note = (id, categoryPath = path) => ({
  id,
  category_path: categoryPath,
});

describe("routeCategoryDeleteToChoice", () => {
  test("cleans pinned references only after two empty membership reads", async () => {
    const deps = makeDependencies()
    deps.storage.getAllNotes
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await routeCategoryDeleteToChoice(deps);

    expect(result).toEqual({
      status: "empty",
      path,
      pinSnap: { pinned_subcategory_paths: [] },
    });
    expect(deps.storage.getAllNotes).toHaveBeenCalledTimes(2);
    expect(deps.cleanupPinnedRefs).toHaveBeenCalledWith(path);
    expect(deps.inFlightPaths.size).toBe(0);
  });

  test("opens the warning when notes already exist under the category", async () => {
    const deps = makeDependencies(async () => [note("note-1")]);

    const result = await routeCategoryDeleteToChoice(deps);

    expect(result).toEqual({
      status: "warning",
      warning: {
        path,
        ids: ["note-1"],
        label: "School",
        kind: "subcategory",
      },
    });
    expect(deps.storage.getAllNotes).toHaveBeenCalledTimes(1);
    expect(deps.cleanupPinnedRefs).not.toHaveBeenCalled();
  });

  test("rechecks membership and opens a warning if a note appeared after the first empty read", async () => {
    const deps = makeDependencies();
    deps.storage.getAllNotes
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([note("new-note", [...path, "Art"])]);

    const result = await routeCategoryDeleteToChoice(deps);

    expect(result).toEqual({
      status: "warning",
      warning: {
        path,
        ids: ["new-note"],
        label: "School",
        kind: "subcategory",
      },
      membershipChanged: true,
    });
    expect(deps.storage.getAllNotes).toHaveBeenCalledTimes(2);
    expect(deps.cleanupPinnedRefs).not.toHaveBeenCalled();
  });

  test("does not clean pins when membership cannot be read", async () => {
    const failure = new Error("IndexedDB unavailable");
    const deps = makeDependencies(async () => { throw failure; });

    const result = await routeCategoryDeleteToChoice(deps);

    expect(result).toEqual({ status: "error", stage: "membership", error: failure });
    expect(deps.cleanupPinnedRefs).not.toHaveBeenCalled();
    expect(deps.inFlightPaths.size).toBe(0);
  });

  test("reports pin-cleanup failures and releases the in-flight lock", async () => {
    const failure = new Error("settings write failed");
    const deps = makeDependencies();
    deps.storage.getAllNotes.mockResolvedValue([]);
    deps.cleanupPinnedRefs.mockRejectedValue(failure);

    const result = await routeCategoryDeleteToChoice(deps);

    expect(result).toEqual({ status: "error", stage: "cleanup", error: failure, path });
    expect(deps.storage.getAllNotes).toHaveBeenCalledTimes(2);
    expect(deps.inFlightPaths.size).toBe(0);
  });

  test("ignores a repeated confirmation for the same path while the first is running", async () => {
    let releaseFirstRead;
    const firstRead = new Promise((resolve) => { releaseFirstRead = resolve; });
    const deps = makeDependencies(() => firstRead);

    const firstRequest = routeCategoryDeleteToChoice(deps);
    const repeatedRequest = await routeCategoryDeleteToChoice(deps);

    expect(repeatedRequest).toEqual({ status: "in-flight" });
    expect(deps.storage.getAllNotes).toHaveBeenCalledTimes(1);
    expect(deps.cleanupPinnedRefs).not.toHaveBeenCalled();

    releaseFirstRead([]);
    await firstRequest;

    expect(deps.storage.getAllNotes).toHaveBeenCalledTimes(2);
    expect(deps.cleanupPinnedRefs).toHaveBeenCalledTimes(1);
    expect(deps.inFlightPaths.size).toBe(0);
  });

  test("returns without reading storage for an empty path", async () => {
    const deps = makeDependencies(async () => []);
    deps.rawPath = [" ", ""];

    await expect(routeCategoryDeleteToChoice(deps)).resolves.toEqual({ status: "invalid-path" });

    expect(deps.storage.getAllNotes).not.toHaveBeenCalled();
    expect(deps.cleanupPinnedRefs).not.toHaveBeenCalled();
  });
});
