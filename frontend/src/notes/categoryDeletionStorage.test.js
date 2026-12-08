import { applyStoredNoteLifecycle, checkCategoryMembership, getCurrentNoteIdsUnderCategoryPath, hasSameNoteIdMembership, moveStoredNotesToUncategorized, restoreStoredNoteCategories, restoreStoredNoteLifecycles } from "./categoryDeletionStorage";

const makeAtomicCategoryMove = (records, onMove = () => {}) => jest.fn(async (id, path, updatedAt) => {
  const note = records.get(id);
  if (!note || note.archived_at || note.deleted_at) return null;
  const currentPath = Array.isArray(note.category_path) && note.category_path.length
    ? note.category_path
    : [note.category, note.subcategory].filter(Boolean);
  if (currentPath.length < path.length || !path.every((part, index) => currentPath[index] === part)) {
    return null;
  }
  const previous = {
    category: note.category || "",
    subcategory: note.subcategory || "",
    category_path: Array.isArray(note.category_path) ? note.category_path.slice() : [],
  };
  onMove(id);
  const operationTimestamp = updatedAt || "operation-time";
  Object.defineProperty(previous, "_rollbackTimestamp", {
    value: {
      hadUpdatedAt: Object.prototype.hasOwnProperty.call(note, "updated_at"),
      updatedAt: note.updated_at,
    },
    enumerable: false,
  });
  records.set(id, {
    ...note,
    category: "",
    subcategory: "",
    category_path: [],
    updated_at: operationTimestamp,
  });
  return previous;
});

const makeAtomicCategoryRollback = (records) => jest.fn(async (id, snapshot, rollbackTimestamp, expectedUpdatedAt) => {
  const current = records.get(id);
  if (
    !current
    || current.category
    || current.subcategory
    || (Array.isArray(current.category_path) && current.category_path.length)
    || current.updated_at !== (expectedUpdatedAt || "operation-time")
  ) return false;
  const restored = {
    ...current,
    category: snapshot.category || "",
    subcategory: snapshot.subcategory || "",
    category_path: snapshot.category_path.slice(),
  };
  if (rollbackTimestamp?.hadUpdatedAt) restored.updated_at = rollbackTimestamp.updatedAt;
  else delete restored.updated_at;
  records.set(id, restored);
  return true;
});


describe("moveStoredNotesToUncategorized", () => {
  test("moves existing notes, captures only hierarchy fields, and cleans pins after note writes", async () => {
    const first = {
      id: "note-1",
      title: "Keep this title",
      content: "Keep this content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      tags: ["important"],
    };
    const second = {
      id: "note-2",
      title: "Another note",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Music"],
    };
    const records = new Map([["note-1", first], ["note-2", second]]);
    const events = [];
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => {
        records.set(note.id, note);
        return note;
      }),
      moveNoteToUncategorizedIfCategoryMatches: makeAtomicCategoryMove(records, (id) => events.push("atomic:" + id)),
      restoreNoteCategoryIfUnchanged: makeAtomicCategoryRollback(records),
    };
    const pinSnap = { pinned_subcategory_paths: [{ path: ["Home", "School"], index: 0 }] };
    const cleanupPinnedRefs = jest.fn(async (path) => {
      events.push("cleanup");
      expect(path).toEqual(["Home", "School"]);
      return pinSnap;
    });

    const result = await moveStoredNotesToUncategorized({
      storage,
      ids: ["note-1", "missing", "note-2"],
      path: ["Home", "School"],
      cleanupPinnedRefs,
      updatedAt: "2026-12-01T12:00:00.000Z",
    });

    expect(storage.moveNoteToUncategorizedIfCategoryMatches).toHaveBeenCalledTimes(3);
    expect(storage.getNote).not.toHaveBeenCalled();
    expect(storage.saveNote).not.toHaveBeenCalled();
    expect(records.get("note-1")).toEqual({
      ...first,
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "2026-12-01T12:00:00.000Z",
    });
    expect(records.get("note-2").category_path).toEqual([]);
    expect(result.undoSnap).toEqual(new Map([
      ["note-1", {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School", "Art"],
      }],
      ["note-2", {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School", "Music"],
      }],
    ]));
    expect(result.undoSnap.get("note-1")._expectedUpdatedAt).toBe("2026-12-01T12:00:00.000Z");
    expect(result.undoSnap.get("note-2")._expectedUpdatedAt).toBe("2026-12-01T12:00:00.000Z");
    expect(result.pinSnap).toBe(pinSnap);
    expect(events).toEqual(["atomic:note-1", "atomic:note-2", "cleanup"]);
  });

  test("does not clean pins until every note write succeeds", async () => {
    const storage = {
      getNote: jest.fn(async () => ({
        id: "note-1",
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School"],
      })),
      saveNote: jest.fn(),
      moveNoteToUncategorizedIfCategoryMatches: jest.fn(async () => {
        throw new Error("storage write failed");
      }),
      restoreNoteCategoryIfUnchanged: jest.fn(),
    };
    const cleanupPinnedRefs = jest.fn();

    await expect(moveStoredNotesToUncategorized({
      storage,
      ids: ["note-1"],
      path: ["Home", "School"],
      cleanupPinnedRefs,
      updatedAt: "2026-12-01T12:00:00.000Z",
    })).rejects.toThrow("storage write failed");

    expect(cleanupPinnedRefs).not.toHaveBeenCalled();
  });

  test("rolls back all captured note categories when a later note write fails", async () => {
    const originals = new Map([
      ["note-1", { id: "note-1", title: "First", category: "Home", subcategory: "School", category_path: ["Home", "School"] }],
      ["note-2", { id: "note-2", title: "Second", category: "Home", subcategory: "School", category_path: ["Home", "School", "Art"] }],
    ]);
    const records = new Map(Array.from(originals.entries()));
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => { records.set(note.id, note); }),
      moveNoteToUncategorizedIfCategoryMatches: makeAtomicCategoryMove(records, (id) => {
        if (id === "note-2") throw new Error("second note write failed");
      }),
      restoreNoteCategoryIfUnchanged: makeAtomicCategoryRollback(records),
    };
    const cleanupPinnedRefs = jest.fn();

    await expect(moveStoredNotesToUncategorized({
      storage,
      ids: ["note-1", "note-2"],
      path: ["Home", "School"],
      cleanupPinnedRefs,
      updatedAt: "2026-12-01T12:00:00.000Z",
    })).rejects.toThrow("second note write failed");

    expect(records.get("note-1")).toEqual(originals.get("note-1"));
    expect(records.get("note-2")).toEqual(originals.get("note-2"));
    expect(cleanupPinnedRefs).not.toHaveBeenCalled();
  });

  test("rolls back note categories when pin cleanup fails", async () => {
    const original = {
      id: "note-1",
      title: "Keep title",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    const records = new Map([["note-1", original]]);
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => { records.set(note.id, note); }),
      moveNoteToUncategorizedIfCategoryMatches: makeAtomicCategoryMove(records),
      restoreNoteCategoryIfUnchanged: makeAtomicCategoryRollback(records),
    };
    const cleanupPinnedRefs = jest.fn(async () => {
      throw new Error("pin settings write failed");
    });

    await expect(moveStoredNotesToUncategorized({
      storage,
      ids: ["note-1"],
      path: ["Home", "School"],
      cleanupPinnedRefs,
    })).rejects.toThrow("pin settings write failed");

    expect(records.get("note-1")).toEqual(original);
  });


  test("does not roll back a note changed again after the Uncategorized move", async () => {
    const first = {
      id: "note-first",
      title: "Original title",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
      updated_at: "before-operation",
    };
    const second = {
      id: "note-second",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    const records = new Map([[first.id, first], [second.id, second]]);
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => records.set(note.id, note)),
      moveNoteToUncategorizedIfCategoryMatches: makeAtomicCategoryMove(records, (id) => {
        if (id === "note-second") {
          records.set(first.id, {
            ...records.get(first.id),
            title: "Newer title",
            category: "Work",
            subcategory: "Office",
            category_path: ["Work", "Office"],
            updated_at: "newer-edit",
          });
          throw new Error("second note write failed");
        }
      }),
      restoreNoteCategoryIfUnchanged: makeAtomicCategoryRollback(records),
    };

    await expect(moveStoredNotesToUncategorized({
      storage,
      ids: ["note-first", "note-second"],
      path: ["Home", "School"],
      cleanupPinnedRefs: jest.fn(),
      updatedAt: "operation-time",
    })).rejects.toThrow("second note write failed");

    expect(records.get(first.id)).toMatchObject({
      title: "Newer title",
      category: "Work",
      subcategory: "Office",
      category_path: ["Work", "Office"],
      updated_at: "newer-edit",
    });
  });

  test("rejects a missing or empty category path before reading or cleaning storage", async () => {
    const storage = {
      getNote: jest.fn(),
      saveNote: jest.fn(),
      moveNoteToUncategorizedIfCategoryMatches: jest.fn(),
      restoreNoteCategoryIfUnchanged: jest.fn(),
    };
    const cleanupPinnedRefs = jest.fn();

    for (const path of [undefined, [], [" ", ""]]) {
      await expect(moveStoredNotesToUncategorized({
        storage,
        ids: ["note-1"],
        path,
        cleanupPinnedRefs,
      })).rejects.toThrow("non-empty category path");
    }

    expect(storage.getNote).not.toHaveBeenCalled();
    expect(storage.saveNote).not.toHaveBeenCalled();
    expect(storage.moveNoteToUncategorizedIfCategoryMatches).not.toHaveBeenCalled();
    expect(cleanupPinnedRefs).not.toHaveBeenCalled();
  });

  test("rejects missing storage and cleanup adapters before doing work", async () => {
    await expect(moveStoredNotesToUncategorized({
      storage: {},
      ids: [],
      path: [],
      cleanupPinnedRefs: jest.fn(),
    })).rejects.toThrow("storage adapter");

    await expect(moveStoredNotesToUncategorized({
      storage: {
        getNote: jest.fn(),
        saveNote: jest.fn(),
        moveNoteToUncategorizedIfCategoryMatches: jest.fn(),
        restoreNoteCategoryIfUnchanged: jest.fn(),
      },
      ids: [],
      path: [],
    })).rejects.toThrow("pin-cleanup function");
  });

  test("skips notes that moved outside the target path before Uncategorized is applied", async () => {
    const movedElsewhere = {
      id: "note-moved",
      category: "Work",
      subcategory: "Office",
      category_path: ["Work", "Office"],
    };
    const stillUnderTarget = {
      id: "note-stays",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    };
    const records = new Map([
      [movedElsewhere.id, movedElsewhere],
      [stillUnderTarget.id, stillUnderTarget],
    ]);
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => records.set(note.id, note)),
      moveNoteToUncategorizedIfCategoryMatches: makeAtomicCategoryMove(records),
      restoreNoteCategoryIfUnchanged: makeAtomicCategoryRollback(records),
    };
    const cleanupPinnedRefs = jest.fn(async () => null);

    const result = await moveStoredNotesToUncategorized({
      storage,
      ids: ["note-moved", "note-stays"],
      path: ["Home", "School"],
      cleanupPinnedRefs,
      updatedAt: "2026-12-02T12:00:00.000Z",
    });

    expect(records.get("note-moved")).toEqual(movedElsewhere);
    expect(records.get("note-stays").category_path).toEqual([]);
    expect(result.undoSnap.has("note-moved")).toBe(false);
    expect(result.undoSnap.has("note-stays")).toBe(true);
    expect(cleanupPinnedRefs).toHaveBeenCalledWith(["Home", "School"]);
  });
});

describe("restoreStoredNoteCategories", () => {
  test("restores hierarchy while preserving current note content and unrelated edits", async () => {
    const records = new Map([["note-1", {
      id: "note-1",
      title: "Title edited after move",
      content: "Current content remains",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "before-undo",
    }]]);
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => { records.set(note.id, note); }),
    };
    const undoSnap = new Map([["note-1", {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    }], ["missing", { category: "Work", subcategory: "", category_path: ["Work"] }]]);

    const restoredCount = await restoreStoredNoteCategories({
      storage,
      undoSnap,
      updatedAt: "2026-12-01T13:00:00.000Z",
    });

    expect(restoredCount).toBe(1);
    expect(storage.getNote).toHaveBeenCalledTimes(2);
    expect(storage.saveNote).toHaveBeenCalledTimes(1);
    expect(records.get("note-1")).toEqual({
      id: "note-1",
      title: "Title edited after move",
      content: "Current content remains",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      updated_at: "2026-12-01T13:00:00.000Z",
    });
  });

  test("can retry a partial Undo without overwriting newer note content", async () => {
    const records = new Map([
      ["note-1", {
        id: "note-1",
        title: "Original first title",
        content: "Original first content",
        category: "",
        subcategory: "",
        category_path: [],
      }],
      ["note-2", {
        id: "note-2",
        title: "Second title",
        content: "Second content",
        category: "",
        subcategory: "",
        category_path: [],
      }],
    ]);
    let failSecondNote = true;
    const storage = {
      getNote: jest.fn(async (id) => records.get(id) || null),
      saveNote: jest.fn(async (note) => {
        if (note.id === "note-2" && failSecondNote) {
          failSecondNote = false;
          throw new Error("temporary second-note write failure");
        }
        records.set(note.id, note);
      }),
    };
    const undoSnap = new Map([
      ["note-1", {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School", "Art"],
      }],
      ["note-2", {
        category: "Work",
        subcategory: "Office",
        category_path: ["Work", "Office"],
      }],
    ]);

    await expect(restoreStoredNoteCategories({ storage, undoSnap }))
      .rejects.toThrow("temporary second-note write failure");

    expect(records.get("note-1").category_path).toEqual(["Home", "School", "Art"]);
    expect(records.get("note-2").category_path).toEqual([]);

    // Simulate a content edit after the first note was restored but before
    // the user retries Undo for the remaining note.
    records.set("note-1", {
      ...records.get("note-1"),
      title: "Newer title",
      content: "Newer content",
    });

    const restoredCount = await restoreStoredNoteCategories({ storage, undoSnap });

    expect(restoredCount).toBe(2);
    expect(records.get("note-1")).toMatchObject({
      title: "Newer title",
      content: "Newer content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    });
    expect(records.get("note-2")).toMatchObject({
      title: "Second title",
      content: "Second content",
      category: "Work",
      subcategory: "Office",
      category_path: ["Work", "Office"],
    });
  });

  test("uses atomic Undo storage and skips notes recategorized elsewhere", async () => {
    const undoSnap = new Map([
      ["note-uncategorized", {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School"],
      }],
      ["note-work", {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School", "Art"],
      }],
    ]);
    const storage = {
      restoreNoteCategoryForUndo: jest.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false),
    };

    await expect(restoreStoredNoteCategories({
      storage,
      undoSnap,
      updatedAt: "undo-time",
    })).rejects.toThrow(/could not be restored/i);
    expect(storage.restoreNoteCategoryForUndo).toHaveBeenNthCalledWith(
      1,
      "note-uncategorized",
      undoSnap.get("note-uncategorized"),
      "undo-time",
    );
    expect(storage.restoreNoteCategoryForUndo).toHaveBeenNthCalledWith(
      2,
      "note-work",
      undoSnap.get("note-work"),
      "undo-time",
    );
  });

  test("retries a partial atomic Undo without overwriting already-restored notes", async () => {
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    const calls = new Map();
    const storage = {
      restoreNoteCategoryForUndo: jest.fn(async (id) => {
        calls.set(id, (calls.get(id) || 0) + 1);
        if (id === "note-second" && calls.get(id) === 1) {
          throw new Error("temporary second-note failure");
        }
        return true;
      }),
    };
    const undoSnap = new Map([["note-first", snapshot], ["note-second", snapshot]]);

    await expect(restoreStoredNoteCategories({ storage, undoSnap }))
      .rejects.toThrow("temporary second-note failure");
    const restoredCount = await restoreStoredNoteCategories({ storage, undoSnap });

    expect(restoredCount).toBe(2);
    expect(calls.get("note-first")).toBe(2);
    expect(calls.get("note-second")).toBe(2);
  });

  test("rejects invalid storage and Undo snapshots", async () => {
    await expect(restoreStoredNoteCategories({ storage: {}, undoSnap: new Map() }))
      .rejects.toThrow("storage adapter");
    await expect(restoreStoredNoteCategories({
      storage: { getNote: jest.fn(), saveNote: jest.fn() },
      undoSnap: [],
    })).rejects.toThrow("Undo snapshot Map");
  });
});


describe("restoreStoredNoteLifecycles", () => {
  test("rejects incomplete atomic restoration instead of treating a skipped note as success", async () => {
    const first = { archived_at: null, deleted_at: null };
    const second = { archived_at: null, deleted_at: null };
    Object.defineProperty(first, "_expectedLifecycle", {
      value: { archived_at: "archive-time", deleted_at: null },
      enumerable: false,
    });
    Object.defineProperty(second, "_expectedLifecycle", {
      value: { archived_at: "archive-time", deleted_at: null },
      enumerable: false,
    });
    const storage = {
      restoreNoteLifecycleIfUnchanged: jest.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false),
      restoreLifecycle: jest.fn(),
    };
    const undoSnap = new Map([["note-restored", first], ["note-changed", second]]);

    await expect(restoreStoredNoteLifecycles({ storage, undoSnap }))
      .rejects.toThrow(/could not be restored/i);

    expect(storage.restoreNoteLifecycleIfUnchanged).toHaveBeenNthCalledWith(1, "note-restored", first);
    expect(storage.restoreNoteLifecycleIfUnchanged).toHaveBeenNthCalledWith(2, "note-changed", second);
    expect(storage.restoreLifecycle).not.toHaveBeenCalled();
  });

  test("restores legacy lifecycle snapshots and completes atomic snapshots", async () => {
    const atomic = { archived_at: null, deleted_at: null };
    Object.defineProperty(atomic, "_expectedLifecycle", {
      value: { archived_at: "archive-time", deleted_at: null },
      enumerable: false,
    });
    const legacy = { archived_at: null, deleted_at: null };
    const storage = {
      restoreNoteLifecycleIfUnchanged: jest.fn().mockResolvedValue(true),
      restoreLifecycle: jest.fn().mockResolvedValue(true),
    };

    await expect(restoreStoredNoteLifecycles({
      storage,
      undoSnap: new Map([["atomic-note", atomic], ["legacy-note", legacy]]),
    })).resolves.toBe(2);

    expect(storage.restoreNoteLifecycleIfUnchanged).toHaveBeenCalledWith("atomic-note", atomic);
    expect(storage.restoreLifecycle).toHaveBeenCalledWith("legacy-note", legacy);
  });
});


describe("applyStoredNoteLifecycle", () => {

  test("revalidates category membership before Archive or Trash transitions", async () => {
    const records = new Map([
      ["note-moved", {
        id: "note-moved",
        category: "Work",
        subcategory: "Office",
        category_path: ["Work", "Office"],
      }],
      ["note-stays", {
        id: "note-stays",
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School", "Art"],
      }],
    ]);
    const storage = {
      transitionNoteLifecycleIfCategoryMatches: jest.fn(async (id, path, action) => {
        const current = records.get(id);
        const matches = current
          && path.every((segment, index) => current.category_path[index] === segment);
        if (!matches || current.archived_at || current.deleted_at) return null;
        expect(action).toBe("trash");
        return { archived_at: null, deleted_at: null };
      }),
      restoreLifecycle: jest.fn(),
      restoreNoteLifecycleIfUnchanged: jest.fn(),
    };
    const transitionNote = jest.fn();
    const cleanupPinnedRefs = jest.fn(async () => null);

    const result = await applyStoredNoteLifecycle({
      storage,
      ids: ["note-moved", "note-stays"],
      path: ["Home", "School"],
      transitionAction: "trash",
      transitionNote,
      cleanupPinnedRefs,
    });

    expect(storage.transitionNoteLifecycleIfCategoryMatches).toHaveBeenCalledTimes(2);
    expect(storage.transitionNoteLifecycleIfCategoryMatches).toHaveBeenNthCalledWith(
      1, "note-moved", ["Home", "School"], "trash"
    );
    expect(storage.transitionNoteLifecycleIfCategoryMatches).toHaveBeenNthCalledWith(
      2, "note-stays", ["Home", "School"], "trash"
    );
    expect(transitionNote).not.toHaveBeenCalled();
    expect(result.undoSnap.has("note-moved")).toBe(false);
    expect(result.undoSnap.has("note-stays")).toBe(true);
    expect(cleanupPinnedRefs).toHaveBeenCalledTimes(1);
  });

  test("captures lifecycle snapshots and pin cleanup after every note transition", async () => {
    const events = [];
    const storage = {
      restoreLifecycle: jest.fn(async (id) => { events.push("restore:" + id); }),
    };
    const transitionNote = jest.fn(async (id) => {
      events.push("transition:" + id);
      return { archived_at: null, deleted_at: null };
    });
    const pinSnap = { pinned_subcategory_paths: [{ path: ["Home", "School"], index: 0 }] };
    const cleanupPinnedRefs = jest.fn(async () => {
      events.push("cleanup");
      return pinSnap;
    });

    const result = await applyStoredNoteLifecycle({
      storage,
      ids: ["note-1", "note-2"],
      transitionNote,
      cleanupPinnedRefs,
    });

    expect(result.undoSnap.size).toBe(2);
    expect(result.pinSnap).toBe(pinSnap);
    expect(events).toEqual(["transition:note-1", "transition:note-2", "cleanup"]);
    expect(storage.restoreLifecycle).not.toHaveBeenCalled();
  });

  test("rolls back earlier note transitions when a later transition fails", async () => {
    const events = [];
    const storage = {
      restoreLifecycle: jest.fn(async (id) => { events.push("restore:" + id); }),
    };
    const transitionNote = jest.fn()
      .mockResolvedValueOnce({ archived_at: null, deleted_at: null })
      .mockRejectedValueOnce(new Error("second note failed"));
    const cleanupPinnedRefs = jest.fn();

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: ["note-1", "note-2"],
      transitionNote,
      cleanupPinnedRefs,
    })).rejects.toThrow("second note failed");

    expect(storage.restoreLifecycle).toHaveBeenCalledTimes(1);
    expect(storage.restoreLifecycle).toHaveBeenCalledWith("note-1", {
      archived_at: null,
      deleted_at: null,
    });
    expect(cleanupPinnedRefs).not.toHaveBeenCalled();
    expect(events).toEqual(["restore:note-1"]);
  });

  test("rolls back every changed note when pin cleanup fails", async () => {
    const events = [];
    const storage = {
      restoreLifecycle: jest.fn(async (id) => { events.push("restore:" + id); }),
    };
    const transitionNote = jest.fn(async () => ({ archived_at: null, deleted_at: null }));
    const cleanupPinnedRefs = jest.fn(async () => {
      events.push("cleanup");
      throw new Error("pin settings write failed");
    });

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: ["note-1", "note-2"],
      transitionNote,
      cleanupPinnedRefs,
    })).rejects.toThrow("pin settings write failed");

    expect(events).toEqual(["cleanup", "restore:note-2", "restore:note-1"]);
  });

  test("uses atomic rollback after a category-scoped lifecycle transition fails", async () => {
    const events = [];
    const previous = {
      archived_at: null,
      deleted_at: null,
    };
    Object.defineProperty(previous, "_expectedLifecycle", {
      value: { archived_at: "archive-operation-time", deleted_at: null },
      enumerable: false,
    });
    const storage = {
      restoreLifecycle: jest.fn(),
      restoreNoteLifecycleIfUnchanged: jest.fn(async (id, snapshot) => {
        events.push(["atomic-restore", id, snapshot]);
      }),
      transitionNoteLifecycleIfCategoryMatches: jest.fn()
        .mockResolvedValueOnce(previous)
        .mockRejectedValueOnce(new Error("second category note failed")),
    };
    const transitionNote = jest.fn();

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: ["note-1", "note-2"],
      path: ["Home", "School"],
      transitionAction: "archive",
      transitionNote,
      cleanupPinnedRefs: jest.fn(),
    })).rejects.toThrow("second category note failed");

    expect(storage.transitionNoteLifecycleIfCategoryMatches).toHaveBeenCalledTimes(2);
    expect(transitionNote).not.toHaveBeenCalled();
    expect(storage.restoreNoteLifecycleIfUnchanged).toHaveBeenCalledWith("note-1", previous);
    expect(storage.restoreLifecycle).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
  });

  test("uses atomic rollback when category pin cleanup fails after lifecycle transitions", async () => {
    const failure = new Error("pin settings write failed");
    const previous = {
      archived_at: null,
      deleted_at: null,
    };
    Object.defineProperty(previous, "_expectedLifecycle", {
      value: { archived_at: null, deleted_at: "trash-operation-time" },
      enumerable: false,
    });
    const storage = {
      restoreLifecycle: jest.fn(),
      restoreNoteLifecycleIfUnchanged: jest.fn().mockResolvedValue(true),
      transitionNoteLifecycleIfCategoryMatches: jest.fn().mockResolvedValue(previous),
    };
    const cleanupPinnedRefs = jest.fn().mockRejectedValue(failure);

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: ["note-1"],
      path: ["Home", "School"],
      transitionAction: "trash",
      transitionNote: jest.fn(),
      cleanupPinnedRefs,
    })).rejects.toBe(failure);

    expect(storage.transitionNoteLifecycleIfCategoryMatches).toHaveBeenCalledWith(
      "note-1",
      ["Home", "School"],
      "trash",
    );
    expect(storage.restoreNoteLifecycleIfUnchanged).toHaveBeenCalledWith("note-1", previous);
    expect(storage.restoreLifecycle).not.toHaveBeenCalled();
    expect(cleanupPinnedRefs).toHaveBeenCalledTimes(1);
  });

  test("reports rollback failures without hiding the original failure", async () => {
    const failure = new Error("transition failed");
    const storage = {
      restoreLifecycle: jest.fn(async () => { throw new Error("rollback failed"); }),
    };
    const transitionNote = jest.fn()
      .mockResolvedValueOnce({ archived_at: null, deleted_at: null })
      .mockRejectedValueOnce(failure);

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: ["note-1", "note-2"],
      transitionNote,
    })).rejects.toBe(failure);

    expect(failure.rollbackErrors).toHaveLength(1);
    expect(failure.rollbackErrors[0].id).toBe("note-1");
  });

  test("reports lifecycle notes that could not be restored because they changed", async () => {
    const failure = new Error("transition failed");
    const previous = {
      archived_at: null,
      deleted_at: null,
    };
    Object.defineProperty(previous, "_expectedLifecycle", {
      value: { archived_at: "archive-operation-time", deleted_at: null },
      enumerable: false,
    });
    const storage = {
      restoreNoteLifecycleIfUnchanged: jest.fn().mockResolvedValue(false),
      transitionNoteLifecycleIfCategoryMatches: jest.fn()
        .mockResolvedValueOnce(previous)
        .mockRejectedValueOnce(failure),
    };

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: ["note-1", "note-2"],
      path: ["Home", "School"],
      transitionAction: "archive",
      transitionNote: jest.fn(),
    })).rejects.toBe(failure);

    expect(storage.restoreNoteLifecycleIfUnchanged)
      .toHaveBeenCalledWith("note-1", previous);
    expect(failure.rollbackErrors).toHaveLength(1);
    expect(failure.rollbackErrors[0].id).toBe("note-1");
    expect(failure.rollbackErrors[0].error.message).toMatch(/not restored/i);
  });

  test("rejects missing lifecycle adapters before changing notes", async () => {
    const transitionNote = jest.fn();
    await expect(applyStoredNoteLifecycle({
      storage: {},
      ids: ["note-1"],
      transitionNote,
    })).rejects.toThrow("lifecycle storage adapter");
    expect(transitionNote).not.toHaveBeenCalled();
  });

  test("requires the atomic storage operation when a category path is supplied", async () => {
    const transitionNote = jest.fn();
    await expect(applyStoredNoteLifecycle({
      storage: { restoreLifecycle: jest.fn() },
      ids: ["note-1"],
      path: ["Home"],
      transitionAction: "archive",
      transitionNote,
    })).rejects.toThrow("lifecycle storage adapter");
    expect(transitionNote).not.toHaveBeenCalled();
  });
});


describe("getCurrentNoteIdsUnderCategoryPath", () => {
  test("refreshes category membership so notes added while the warning is open are included", async () => {
    const storage = {
      getAllNotes: jest.fn(async () => [
        { id: "note-existing", category_path: ["Home", "School"] },
        { id: "note-added-during-warning", category_path: ["Home", "School", "Art"] },
        { id: "note-sibling", category_path: ["Home", "Office"] },
        { id: "note-archived", category_path: ["Home", "School"], archived_at: "2026-12-01" },
      ]),
    };

    await expect(getCurrentNoteIdsUnderCategoryPath(storage, ["Home", "School"]))
      .resolves.toEqual(["note-existing", "note-added-during-warning"]);
    expect(storage.getAllNotes).toHaveBeenCalledTimes(1);
  });

  test("rejects when current category membership cannot be verified", async () => {
    const failure = new Error("IndexedDB unavailable");
    const storage = { getAllNotes: jest.fn().mockRejectedValue(failure) };

    await expect(getCurrentNoteIdsUnderCategoryPath(storage, ["Home"]))
      .rejects.toBe(failure);
  });
});


describe("hasSameNoteIdMembership", () => {
  test("treats membership as an unordered set", () => {
    expect(hasSameNoteIdMembership(["note-a", "note-b"], ["note-b", "note-a"])).toBe(true);
  });

  test("detects newly added, removed, or replaced notes", () => {
    expect(hasSameNoteIdMembership(["note-a"], ["note-a", "note-b"])).toBe(false);
    expect(hasSameNoteIdMembership(["note-a", "note-b"], ["note-a"])).toBe(false);
    expect(hasSameNoteIdMembership(["note-a"], ["note-b"])).toBe(false);
  });

  test("ignores invalid and duplicate IDs consistently", () => {
    expect(hasSameNoteIdMembership(["note-a", null, "note-a"], ["note-a"])).toBe(true);
  });
});


describe("category-wide deletion transactions", () => {
  test("uses the bulk Uncategorized transaction instead of stale warning IDs", async () => {
    const prior = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    };
    Object.defineProperty(prior, "_rollbackTimestamp", {
      value: { hadUpdatedAt: true, updatedAt: "before-move" },
      enumerable: false,
    });
    const storage = {
      moveAllNotesToUncategorized: jest.fn().mockResolvedValue(new Map([["note-added-late", prior]])),
      moveNoteToUncategorizedIfCategoryMatches: jest.fn(),
      restoreNoteCategoryIfUnchanged: jest.fn(),
    };
    const cleanupPinnedRefs = jest.fn().mockResolvedValue({ pinned_subcategory_paths: [] });

    const result = await moveStoredNotesToUncategorized({
      storage,
      ids: ["note-from-old-warning"],
      path: ["Home", "School"],
      cleanupPinnedRefs,
      updatedAt: "bulk-operation-time",
    });

    expect(storage.moveAllNotesToUncategorized).toHaveBeenCalledTimes(1);
    expect(storage.moveAllNotesToUncategorized).toHaveBeenCalledWith(
      ["Home", "School"],
      "bulk-operation-time",
      ["note-from-old-warning"],
    );
    expect(storage.moveNoteToUncategorizedIfCategoryMatches).not.toHaveBeenCalled();
    expect(result.undoSnap.has("note-added-late")).toBe(true);
    expect(result.undoSnap.has("note-from-old-warning")).toBe(false);
    expect(result.undoSnap.get("note-added-late")).toEqual({
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    });
    expect(result.undoSnap.get("note-added-late")._expectedUpdatedAt).toBe("bulk-operation-time");
    expect(cleanupPinnedRefs).toHaveBeenCalledWith(["Home", "School"]);
  });

  test("rolls back every bulk Uncategorized snapshot if pin cleanup fails", async () => {
    const prior = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    const rollbackTimestamp = { hadUpdatedAt: true, updatedAt: "before-move" };
    Object.defineProperty(prior, "_rollbackTimestamp", {
      value: rollbackTimestamp,
      enumerable: false,
    });
    const storage = {
      moveAllNotesToUncategorized: jest.fn().mockResolvedValue(new Map([["note-1", prior]])),
      restoreNoteCategoryIfUnchanged: jest.fn().mockResolvedValue(true),
    };
    const failure = new Error("pin cleanup failed");

    await expect(moveStoredNotesToUncategorized({
      storage,
      ids: [],
      path: ["Home", "School"],
      cleanupPinnedRefs: jest.fn().mockRejectedValue(failure),
      updatedAt: "bulk-operation-time",
    })).rejects.toBe(failure);

    expect(storage.restoreNoteCategoryIfUnchanged).toHaveBeenCalledWith(
      "note-1",
      expect.objectContaining({
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School"],
      }),
      rollbackTimestamp,
      "bulk-operation-time",
    );
  });

  test("reports a note that could not be rolled back because it changed after the move", async () => {
    const prior = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    const storage = {
      moveAllNotesToUncategorized: jest.fn().mockResolvedValue(new Map([["note-edited", prior]])),
      restoreNoteCategoryIfUnchanged: jest.fn().mockResolvedValue(false),
    };
    const failure = new Error("pin cleanup failed");

    await expect(moveStoredNotesToUncategorized({
      storage,
      ids: [],
      path: ["Home", "School"],
      cleanupPinnedRefs: jest.fn().mockRejectedValue(failure),
      updatedAt: "bulk-operation-time",
    })).rejects.toBe(failure);

    expect(failure.rollbackErrors).toHaveLength(1);
    expect(failure.rollbackErrors[0].id).toBe("note-edited");
    expect(failure.rollbackErrors[0].error.message).toMatch(/not restored/i);
  });

  test("uses the bulk Archive/Trash transaction instead of stale warning IDs", async () => {
    const prior = { archived_at: null, deleted_at: null };
    Object.defineProperty(prior, "_expectedLifecycle", {
      value: { archived_at: null, deleted_at: "trash-time" },
      enumerable: false,
    });
    const storage = {
      transitionAllNotesUnderCategory: jest.fn().mockResolvedValue(new Map([["note-added-late", prior]])),
      transitionNoteLifecycleIfCategoryMatches: jest.fn(),
      restoreLifecycle: jest.fn(),
      restoreNoteLifecycleIfUnchanged: jest.fn(),
    };
    const cleanupPinnedRefs = jest.fn().mockResolvedValue(null);

    const result = await applyStoredNoteLifecycle({
      storage,
      ids: ["note-from-old-warning"],
      path: ["Home", "School"],
      transitionAction: "trash",
      transitionNote: jest.fn(),
      cleanupPinnedRefs,
    });

    expect(storage.transitionAllNotesUnderCategory).toHaveBeenCalledTimes(1);
    expect(storage.transitionAllNotesUnderCategory).toHaveBeenCalledWith(
      ["Home", "School"],
      "trash",
      ["note-from-old-warning"],
    );
    expect(storage.transitionNoteLifecycleIfCategoryMatches).not.toHaveBeenCalled();
    expect(result.undoSnap).toEqual(new Map([["note-added-late", prior]]));
    expect(cleanupPinnedRefs).toHaveBeenCalledTimes(1);
  });

  test("atomically rolls back bulk lifecycle snapshots if pin cleanup fails", async () => {
    const prior = { archived_at: null, deleted_at: null };
    Object.defineProperty(prior, "_expectedLifecycle", {
      value: { archived_at: null, deleted_at: "trash-time" },
      enumerable: false,
    });
    const storage = {
      transitionAllNotesUnderCategory: jest.fn().mockResolvedValue(new Map([["note-1", prior]])),
      restoreNoteLifecycleIfUnchanged: jest.fn().mockResolvedValue(true),
    };
    const failure = new Error("pin cleanup failed");

    await expect(applyStoredNoteLifecycle({
      storage,
      ids: [],
      path: ["Home", "School"],
      transitionAction: "trash",
      transitionNote: jest.fn(),
      cleanupPinnedRefs: jest.fn().mockRejectedValue(failure),
    })).rejects.toBe(failure);

    expect(storage.restoreNoteLifecycleIfUnchanged).toHaveBeenCalledWith("note-1", prior);
  });
});


describe("checkCategoryMembership", () => {
  const path = ["Home", "School"];

  test("detects a note added while the category warning is open", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([
        { id: "note-existing", category_path: path },
        { id: "note-added", category_path: ["Home", "School", "Art"] },
      ]),
    };

    await expect(checkCategoryMembership(storage, path, ["note-existing"]))
      .resolves.toEqual({ status: "changed", ids: ["note-existing", "note-added"] });
  });

  test("detects a note moved out of the warned category", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([
        { id: "note-stays", category_path: path },
        { id: "note-moved", category_path: ["Work", "Office"] },
      ]),
    };

    await expect(checkCategoryMembership(storage, path, ["note-stays", "note-moved"]))
      .resolves.toEqual({ status: "changed", ids: ["note-stays"] });
  });

  test("detects notes archived or trashed while the warning is open", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([
        { id: "note-active", category_path: path },
        { id: "note-archived", category_path: path, archived_at: "2026-12-08" },
        { id: "note-trashed", category_path: path, deleted_at: "2026-12-08" },
      ]),
    };

    await expect(checkCategoryMembership(
      storage,
      path,
      ["note-active", "note-archived", "note-trashed"],
    )).resolves.toEqual({ status: "changed", ids: ["note-active"] });
  });

  test("accepts unchanged membership even when storage returns a different order", async () => {
    const storage = {
      getAllNotes: jest.fn().mockResolvedValue([
        { id: "note-b", category_path: path },
        { id: "note-a", category_path: path },
      ]),
    };

    await expect(checkCategoryMembership(storage, path, ["note-a", "note-b"]))
      .resolves.toEqual({ status: "unchanged", ids: ["note-b", "note-a"] });
  });

  test("propagates storage failures so the caller can fail closed", async () => {
    const failure = new Error("IndexedDB unavailable");
    const storage = { getAllNotes: jest.fn().mockRejectedValue(failure) };

    await expect(checkCategoryMembership(storage, path, ["note-a"]))
      .rejects.toBe(failure);
  });
});
