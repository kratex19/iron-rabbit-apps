import {
  isCategoryPathUnder,
  removePinnedRefsForPath,
  restorePinnedRefs,
  captureNoteCategorySnapshot,
  moveNoteToUncategorized,
  restoreNoteCategorySnapshot,
  getActiveNoteIdsUnderCategoryPath,
  createEmptyCategoryRemovalUndoAction,
  categoryPathKey,
} from "./categoryDeletionHelpers";

describe("categoryPathKey", () => {
  test("keeps distinct segment boundaries even when names contain the old separator", () => {
    expect(categoryPathKey(["A\\u241EB", "C"])).not.toBe(categoryPathKey(["A", "B\\u241EC"]));
  });

  test("normalizes whitespace and empty segments consistently", () => {
    expect(categoryPathKey([" Home ", "", " School "])).toBe(categoryPathKey(["Home", "School"]));
  });
});

describe("isCategoryPathUnder", () => {
  test("matches a path and its descendants by complete segments", () => {
    expect(isCategoryPathUnder(["Home", "School", "Art"], ["Home", "School"])).toBe(true);
    expect(isCategoryPathUnder(["Home", "School"], ["Home", "School"])).toBe(true);
  });

  test("does not confuse similarly prefixed sibling names", () => {
    expect(isCategoryPathUnder(["Work", "Project"], ["Work", "Pro"])).toBe(false);
    expect(isCategoryPathUnder(["Personal", "Homestead"], ["Personal", "Home"])).toBe(false);
  });

  test("rejects empty ancestors and shorter candidate paths", () => {
    expect(isCategoryPathUnder(["Home"], [])).toBe(false);
    expect(isCategoryPathUnder(["Home"], ["Home", "School"])).toBe(false);
  });
});

describe("pinned category deletion and Undo", () => {
  test("removes a nested pinned path and its descendants, but keeps sibling pins", () => {
    const settings = {
      pinned_subcategory_paths: [
        ["Home", "School"],
        ["Home", "School", "Art"],
        ["Home", "Office"],
        ["Work", "School"],
      ],
      unrelated_setting: "preserved",
    };

    const { patch, pinSnap } = removePinnedRefsForPath(settings, ["Home", "School"]);

    expect(patch.pinned_subcategory_paths).toEqual([
      ["Home", "Office"],
      ["Work", "School"],
    ]);
    expect(patch.unrelated_setting).toBe("preserved");
    expect(pinSnap.pinned_subcategory_paths).toEqual([
      { path: ["Home", "School"], index: 0 },
      { path: ["Home", "School", "Art"], index: 1 },
    ]);
    expect(settings.pinned_subcategory_paths).toHaveLength(4);
  });

  test("captures root category pins and removes all descendant pinned paths", () => {
    const settings = {
      pinned_categories: ["Personal", "Home", "Work"],
      category_order: ["Home", "Work"],
      sticky_categories: ["Personal", "Home"],
      pinned_subcategory_paths: [
        ["Home", "School"],
        ["Work", "Office"],
      ],
    };

    const { patch, pinSnap } = removePinnedRefsForPath(settings, ["Home"]);

    expect(patch.pinned_categories).toEqual(["Personal", "Work"]);
    expect(patch.category_order).toEqual(["Work"]);
    expect(patch.sticky_categories).toEqual(["Personal"]);
    expect(patch.pinned_subcategory_paths).toEqual([["Work", "Office"]]);
    expect(pinSnap.pinned_categories).toEqual([{ value: "Home", index: 1 }]);
    expect(pinSnap.category_order).toEqual([{ value: "Home", index: 0 }]);
    expect(pinSnap.sticky_categories).toEqual([{ value: "Home", index: 1 }]);
    expect(pinSnap.pinned_subcategory_paths).toEqual([
      { path: ["Home", "School"], index: 0 },
    ]);
  });

  test("restores original positions without discarding pins added afterward", () => {
    const original = {
      pinned_categories: ["Personal", "Home", "Work"],
      category_order: ["Home", "Work"],
      sticky_categories: ["Personal", "Home"],
      pinned_subcategory_paths: [
        ["Home", "School"],
        ["Home", "School", "Art"],
        ["Work", "Office"],
      ],
    };
    const { patch: removed, pinSnap } = removePinnedRefsForPath(original, ["Home"]);
    const currentAfterNewPins = {
      ...removed,
      pinned_categories: [...removed.pinned_categories, "Travel"],
      category_order: [...removed.category_order, "Travel"],
      sticky_categories: [...removed.sticky_categories, "Travel"],
      pinned_subcategory_paths: [
        ...removed.pinned_subcategory_paths,
        ["Travel", "Maps"],
      ],
    };

    const restored = restorePinnedRefs(currentAfterNewPins, pinSnap);

    expect(restored.pinned_categories).toEqual(["Personal", "Home", "Work", "Travel"]);
    expect(restored.category_order).toEqual(["Home", "Work", "Travel"]);
    expect(restored.sticky_categories).toEqual(["Personal", "Home", "Travel"]);
    expect(restored.pinned_subcategory_paths).toEqual([
      ["Home", "School"],
      ["Home", "School", "Art"],
      ["Work", "Office"],
      ["Travel", "Maps"],
    ]);
  });

  test("does not duplicate a pin that was recreated before Undo", () => {
    const pinSnap = {
      pinned_categories: [{ value: "Home", index: 0 }],
      category_order: [],
      sticky_categories: [],
      pinned_subcategory_paths: [
        { path: ["Home", "School"], index: 0 },
      ],
    };

    expect(restorePinnedRefs({
      pinned_categories: ["Home", "Work"],
      pinned_subcategory_paths: [["Home", "School"]],
    }, pinSnap)).toEqual({
      pinned_categories: ["Home", "Work"],
      pinned_subcategory_paths: [["Home", "School"]],
    });
  });

  test("restores distinct paths even when a category name contains the old path separator", () => {
    const existingPath = ["A\u241EB", "C"];
    const removedPath = ["A", "B\u241EC"];
    const restored = restorePinnedRefs({
      pinned_subcategory_paths: [existingPath],
    }, {
      pinned_categories: [],
      category_order: [],
      sticky_categories: [],
      pinned_subcategory_paths: [{ path: removedPath, index: 1 }],
    });

    expect(restored.pinned_subcategory_paths).toEqual([existingPath, removedPath]);
  });

  test("returns no patch when the path has no pinned references", () => {
    expect(removePinnedRefsForPath({
      pinned_subcategory_paths: [["Work", "Office"]],
    }, ["Home", "School"])).toEqual({ patch: null, pinSnap: null });
    expect(removePinnedRefsForPath({}, [])).toEqual({ patch: null, pinSnap: null });
    expect(restorePinnedRefs({}, null)).toEqual({});
  });
});


describe("empty category removal Undo handoff", () => {
  test("creates a pin-only Undo action with an empty note snapshot", () => {
    const pinSnap = {
      pinned_categories: [{ value: "Home", index: 0 }],
      category_order: [],
      sticky_categories: [],
      pinned_subcategory_paths: [{ path: ["Home", "School"], index: 1 }],
    };

    const action = createEmptyCategoryRemovalUndoAction([" Home ", " School "], pinSnap);

    expect(action).toEqual({
      type: "category_removed",
      count: 1,
      label: "School",
      undoSnap: new Map(),
      pinSnap,
    });
  });

  test("does not create an Undo action when no pinned references were removed", () => {
    expect(createEmptyCategoryRemovalUndoAction(["Home", "School"], null)).toBeNull();
    expect(createEmptyCategoryRemovalUndoAction(["Home", "School"], undefined)).toBeNull();
  });

  test("rejects an empty category path even when a pin snapshot is supplied", () => {
    expect(createEmptyCategoryRemovalUndoAction([], {
      pinned_categories: [{ value: "Home", index: 0 }],
    })).toBeNull();
  });
});


describe("note category snapshot, move, and Undo", () => {
  test("moves a deep note to Uncategorized and restores its exact hierarchy path", () => {
    const original = {
      id: "note-1",
      title: "School project",
      content: "Keep this content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art", "Painting"],
      tags: ["important"],
      pinned: true,
    };
    const snapshot = captureNoteCategorySnapshot(original);
    const moved = moveNoteToUncategorized(original, "2026-12-01T12:00:00.000Z");

    expect(moved).toMatchObject({
      id: "note-1",
      title: "School project",
      content: "Keep this content",
      category: "",
      subcategory: "",
      category_path: [],
      tags: ["important"],
      pinned: true,
    });

    // Simulate an unrelated edit made after the move. Undo must not overwrite it.
    const editedAfterMove = { ...moved, title: "Updated title", content: "New content" };
    const restored = restoreNoteCategorySnapshot(
      editedAfterMove,
      snapshot,
      "2026-12-01T12:05:00.000Z"
    );

    expect(restored).toMatchObject({
      id: "note-1",
      title: "Updated title",
      content: "New content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art", "Painting"],
      tags: ["important"],
      pinned: true,
    });
    expect(restored.category_path).not.toBe(original.category_path);
    expect(original.category_path).toEqual(["Home", "School", "Art", "Painting"]);
  });

  test("supports legacy notes without a category_path", () => {
    const snapshot = captureNoteCategorySnapshot({
      category: "Home",
      subcategory: "School",
    });
    expect(snapshot).toEqual({
      category: "Home",
      subcategory: "School",
      category_path: [],
    });
  });
});


describe("getActiveNoteIdsUnderCategoryPath", () => {
  test("returns active notes at the target path and all descendant levels", () => {
    const notes = [
      { id: "root", category_path: ["Home"] },
      { id: "child", category_path: ["Home", "School"] },
      { id: "deep", category_path: ["Home", "School", "Art", "Painting"] },
      { id: "sibling", category_path: ["Home", "Office"] },
      { id: "other-root", category_path: ["Work", "School"] },
    ];

    expect(getActiveNoteIdsUnderCategoryPath(notes, ["Home", "School"])).toEqual([
      "child",
      "deep",
    ]);
  });

  test("root-category deletion includes every modern descendant but excludes sibling roots", () => {
    const notes = [
      { id: "root", category_path: ["Home"] },
      { id: "child", category_path: ["Home", "School"] },
      { id: "deep", category_path: ["Home", "School", "Art"] },
      { id: "sibling", category_path: ["Work", "Office"] },
      { id: "similar-root", category_path: ["Homestead", "Garden"] },
      { id: "archived-child", category_path: ["Home", "School"], archived_at: "2026-12-01" },
      { id: "trashed-child", category_path: ["Home", "School"], deleted_at: "2026-12-01" },
    ];

    expect(getActiveNoteIdsUnderCategoryPath(notes, ["Home"])).toEqual([
      "root",
      "child",
      "deep",
    ]);
  });

  test("excludes archived and trashed notes from active deletion candidates", () => {
    const notes = [
      { id: "active", category_path: ["Home", "School"] },
      { id: "archived", category_path: ["Home", "School"], archived_at: "2026-12-01" },
      { id: "trashed", category_path: ["Home", "School"], deleted_at: "2026-12-01" },
      { id: "both", category_path: ["Home", "School"], archived_at: "x", deleted_at: "y" },
    ];

    expect(getActiveNoteIdsUnderCategoryPath(notes, ["Home", "School"])).toEqual(["active"]);
  });

  test("supports legacy category fields and ignores malformed or unidentified notes", () => {
    const notes = [
      { id: "legacy", category: "Home", subcategory: "School" },
      { id: "legacy-descendant", category: "Home", subcategory: "School / Art" },
      { category: "Home", subcategory: "School" },
      null,
    ];

    expect(getActiveNoteIdsUnderCategoryPath(notes, ["Home"])).toEqual([
      "legacy",
      "legacy-descendant",
    ]);
  });

  test("normalizes the requested path and returns no candidates for an empty path", () => {
    expect(getActiveNoteIdsUnderCategoryPath([
      { id: "active", category_path: ["Home", "School"] },
    ], [" Home ", " School "])).toEqual(["active"]);
    expect(getActiveNoteIdsUnderCategoryPath([
      { id: "active", category_path: ["Home"] },
    ], [])).toEqual([]);
    expect(getActiveNoteIdsUnderCategoryPath(null, ["Home"])).toEqual([]);
  });
});
