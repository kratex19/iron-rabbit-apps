import { continueCategoryWarning } from "./categoryDeletionConfirmation";

const warning = {
  path: ["Home", "School"],
  ids: ["note-1", "note-2"],
  label: "School",
  kind: "subcategory",
};

const makeDependencies = (storage) => ({
  storage,
  warning,
  setWarning: jest.fn(),
  setPendingCategoryDelete: jest.fn(),
  setDeleteChoice: jest.fn(),
  toast: { error: jest.fn(), info: jest.fn() },
  onError: jest.fn(),
});

describe("continueCategoryWarning", () => {
  test("refreshes the warning and requires reconfirmation when membership changed", async () => {
    const deps = makeDependencies({
      getAllNotes: jest.fn().mockResolvedValue([
        { id: "note-1", category_path: ["Home", "School"] },
        { id: "note-3", category_path: ["Home", "School", "Art"] },
      ]),
    });

    await expect(continueCategoryWarning(deps)).resolves.toBe("changed");

    expect(deps.setWarning).toHaveBeenCalledWith({
      ...warning,
      ids: ["note-1", "note-3"],
    });
    expect(deps.toast.info).toHaveBeenCalledWith(
      "The notes in this category changed. Review the updated count and confirm again.",
    );
    expect(deps.setPendingCategoryDelete).not.toHaveBeenCalled();
    expect(deps.setDeleteChoice).not.toHaveBeenCalled();
  });

  test("opens the chooser with refreshed IDs when membership is unchanged", async () => {
    const deps = makeDependencies({
      getAllNotes: jest.fn().mockResolvedValue([
        { id: "note-2", category_path: ["Home", "School"] },
        { id: "note-1", category_path: ["Home", "School", "Art"] },
      ]),
    });

    await expect(continueCategoryWarning(deps)).resolves.toBe("continued");

    expect(deps.setWarning).toHaveBeenCalledWith(null);
    expect(deps.setPendingCategoryDelete).toHaveBeenCalledWith({ path: warning.path });
    expect(deps.setDeleteChoice).toHaveBeenCalledWith({ ids: ["note-2", "note-1"] });
    expect(deps.toast.info).not.toHaveBeenCalled();
    expect(deps.toast.error).not.toHaveBeenCalled();
  });

  test("keeps warning and chooser state untouched when storage cannot be read", async () => {
    const failure = new Error("IndexedDB unavailable");
    const deps = makeDependencies({
      getAllNotes: jest.fn().mockRejectedValue(failure),
    });

    await expect(continueCategoryWarning(deps)).resolves.toBe("error");

    expect(deps.onError).toHaveBeenCalledWith(failure);
    expect(deps.toast.error).toHaveBeenCalledWith(
      "Could not verify the category's notes. Please try again.",
    );
    expect(deps.setWarning).not.toHaveBeenCalled();
    expect(deps.setPendingCategoryDelete).not.toHaveBeenCalled();
    expect(deps.setDeleteChoice).not.toHaveBeenCalled();
  });

  test("does nothing when the category warning is already closed", async () => {
    const deps = {
      ...makeDependencies({ getAllNotes: jest.fn() }),
      warning: null,
    };

    await expect(continueCategoryWarning(deps)).resolves.toBe("no-warning");

    expect(deps.storage.getAllNotes).not.toHaveBeenCalled();
    expect(deps.setWarning).not.toHaveBeenCalled();
    expect(deps.setPendingCategoryDelete).not.toHaveBeenCalled();
    expect(deps.setDeleteChoice).not.toHaveBeenCalled();
  });
});
