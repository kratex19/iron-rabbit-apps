import { recoverCategoryLifecycleFailure } from "./categoryLifecycleRecovery";

const path = ["Home", "School"];
const makeDependencies = (overrides = {}) => ({
  error: new Error("storage unavailable"),
  path,
  ids: ["note-1", "note-2"],
  setPendingCategoryDelete: jest.fn(),
  setCategoryDeleteWarning: jest.fn(),
  toast: { info: jest.fn() },
  fetchData: jest.fn(),
  ...overrides,
});

describe("recoverCategoryLifecycleFailure", () => {
  test("reopens the category warning with confirmed IDs for an ordinary failure", () => {
    const deps = makeDependencies();

    expect(recoverCategoryLifecycleFailure(deps)).toBe("rethrow");

    expect(deps.setPendingCategoryDelete).toHaveBeenCalledWith(null);
    expect(deps.setCategoryDeleteWarning).toHaveBeenCalledWith({
      path,
      ids: ["note-1", "note-2"],
      label: "School",
      kind: "subcategory",
    });
    expect(deps.toast.info).not.toHaveBeenCalled();
    expect(deps.fetchData).not.toHaveBeenCalled();
  });

  test("uses transaction-observed IDs and refreshes data for a membership mismatch", () => {
    const deps = makeDependencies({
      error: Object.assign(new Error("membership changed"), {
        code: "CATEGORY_MEMBERSHIP_CHANGED",
        currentNoteIds: ["note-1", "note-3"],
      }),
    });

    expect(recoverCategoryLifecycleFailure(deps)).toBe("membership-changed");

    expect(deps.setPendingCategoryDelete).toHaveBeenCalledWith(null);
    expect(deps.setCategoryDeleteWarning).toHaveBeenCalledWith({
      path,
      ids: ["note-1", "note-3"],
      label: "School",
      kind: "subcategory",
    });
    expect(deps.toast.info).toHaveBeenCalledWith(
      "The notes in this category changed. Review the updated count and confirm again.",
    );
    expect(deps.fetchData).toHaveBeenCalledTimes(1);
  });

  test("falls back to confirmed IDs when a mismatch has no observed ID array", () => {
    const deps = makeDependencies({
      error: Object.assign(new Error("membership changed"), {
        code: "CATEGORY_MEMBERSHIP_CHANGED",
      }),
    });

    expect(recoverCategoryLifecycleFailure(deps)).toBe("membership-changed");
    expect(deps.setCategoryDeleteWarning).toHaveBeenCalledWith({
      path,
      ids: ["note-1", "note-2"],
      label: "School",
      kind: "subcategory",
    });
    expect(deps.fetchData).toHaveBeenCalledTimes(1);
  });

  test("does nothing for an ordinary note action without a category path", () => {
    const deps = makeDependencies({ path: null });

    expect(recoverCategoryLifecycleFailure(deps)).toBe("not-category");

    expect(deps.setPendingCategoryDelete).not.toHaveBeenCalled();
    expect(deps.setCategoryDeleteWarning).not.toHaveBeenCalled();
    expect(deps.toast.info).not.toHaveBeenCalled();
    expect(deps.fetchData).not.toHaveBeenCalled();
  });

  test("labels a one-segment path as a category", () => {
    const deps = makeDependencies({ path: ["School"] });

    expect(recoverCategoryLifecycleFailure(deps)).toBe("rethrow");
    expect(deps.setCategoryDeleteWarning).toHaveBeenCalledWith({
      path: ["School"],
      ids: ["note-1", "note-2"],
      label: "School",
      kind: "category",
    });
  });
});
