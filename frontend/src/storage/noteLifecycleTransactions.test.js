import { restoreStoredNoteLifecycles } from "../notes/categoryDeletionStorage";
import { restorePinnedRefs } from "../notes/categoryDeletionHelpers";
import {
  moveNoteToUncategorizedInIndexedDb,
  noteIsUnderCategoryPath,
  restoreNoteCategoryForUndoInIndexedDb,
  restoreNoteCategoryIfUnchangedInIndexedDb,
  restoreNoteLifecycleIfUnchangedInIndexedDb,
  transitionNoteLifecycleInIndexedDb,
  transitionAllNotesUnderCategoryInIndexedDb,
  moveAllNotesToUncategorizedInIndexedDb,
  updateSettingsAtomicallyInIndexedDb,
} from "./noteLifecycleTransactions";

const clone = (value) => JSON.parse(JSON.stringify(value));

const makeIndexedDb = (records, { putError = null, putErrorAt = null, putThrowError = null, putThrowAt = null } = {}) => {
  const calls = [];
  let putCount = 0;
  const db = {
    transaction: jest.fn((storeName, mode) => {
      const transactionSnapshot = new Map(
        Array.from(records.entries(), ([key, value]) => [key, clone(value)]),
      );
      const transaction = {
        error: null,
        aborted: false,
        objectStore: jest.fn((requestedStoreName) => {
          expect(requestedStoreName).toBe(storeName);
          return {
            get: jest.fn((key) => {
              const request = { result: undefined, error: null };
              calls.push({ type: "get", key, transaction });
              queueMicrotask(() => {
                request.result = records.has(key) ? clone(records.get(key)) : undefined;
                try {
                  request.onsuccess?.();
                } catch {
                  // IndexedDB reports event-listener exceptions separately;
                  // the transaction is not assumed to abort automatically.
                }
                queueMicrotask(() => {
                  if (!transaction.aborted) transaction.oncomplete?.();
                });
              });
              return request;
            }),
            getAll: jest.fn(() => {
              const request = { result: undefined, error: null };
              calls.push({ type: "getAll", transaction });
              queueMicrotask(() => {
                request.result = Array.from(records.values(), clone);
                try {
                  request.onsuccess?.();
                } catch {
                  // IndexedDB reports event-listener exceptions separately;
                  // the transaction is not assumed to abort automatically.
                }
                queueMicrotask(() => {
                  if (!transaction.aborted) transaction.oncomplete?.();
                });
              });
              return request;
            }),
            put: jest.fn((value, key) => {
              putCount += 1;
              calls.push({ type: "put", key, value: clone(value), transaction });
              if (putThrowError && (!putThrowAt || putCount === putThrowAt)) throw putThrowError;
              records.set(key, clone(value));
              if (putError && (!putErrorAt || putCount === putErrorAt)) {
                // IndexedDB delivers a failed put request asynchronously. Queue
                // its transaction abort before the transaction-complete task.
                queueMicrotask(() => {
                  if (transaction.aborted) return;
                  transaction.error = putError;
                  transaction.abort();
                });
              }
              return { error: putError };
            }),
          };
        }),
        abort: jest.fn(() => {
          if (transaction.aborted) return;
          transaction.aborted = true;
          transactionSnapshot.forEach((value, key) => records.set(key, clone(value)));
          for (const key of records.keys()) {
            if (!transactionSnapshot.has(key)) records.delete(key);
          }
          transaction.error = transaction.error || new Error("transaction aborted");
          transaction.onabort?.();
        }),
      };
      calls.push({ type: "transaction", storeName, mode, transaction });
      return transaction;
    }),
  };
  return { db, calls };
};

describe("noteIsUnderCategoryPath", () => {
  test("matches the complete target prefix using category_path", () => {
    expect(noteIsUnderCategoryPath(
      { category_path: ["Home", "School", "Art"] },
      ["Home", "School"],
    )).toBe(true);
    expect(noteIsUnderCategoryPath(
      { category_path: ["Home", "School"] },
      ["Home", "Work"],
    )).toBe(false);
  });

  test("falls back to legacy category fields and rejects an empty target", () => {
    expect(noteIsUnderCategoryPath(
      { category: "Home", subcategory: "School" },
      ["Home"],
    )).toBe(true);
    expect(noteIsUnderCategoryPath(
      { category_path: [], category: "Home", subcategory: "School" },
      ["Home", "School"],
    )).toBe(true);
    expect(noteIsUnderCategoryPath({ category: "Home" }, [])).toBe(false);
  });
});

describe("transitionNoteLifecycleInIndexedDb", () => {
  const dbInfo = (db) => ({ db, storeName: "notes" });
  const fixedNow = () => "2026-12-02T12:00:00.000Z";

  test.each([
    ["archive", { archived_at: "2026-12-02T12:00:00.000Z", deleted_at: null }],
    ["trash", { archived_at: null, deleted_at: "2026-12-02T12:00:00.000Z" }],
  ])("atomically applies the %s transition and preserves other note fields", async (action, lifecycle) => {
    const original = {
      id: "note-1",
      title: "Keep this title",
      content: "Keep this content",
      category_path: ["Home", "School", "Art"],
      archived_at: null,
      deleted_at: null,
      updated_at: "2026-11-01T00:00:00.000Z",
      ui_brightness: { text: 0.8, bg: 0.3 },
    };
    const records = new Map([["note-1", original]]);
    const { db, calls } = makeIndexedDb(records);

    const transitionSnapshot = await transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: ["Home", "School"],
      action,
      now: fixedNow,
    });
    expect(transitionSnapshot).toEqual({ archived_at: null, deleted_at: null });
    expect(transitionSnapshot._expectedLifecycle).toEqual(lifecycle);

    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[1].transaction).toBe(calls[2].transaction);
    expect(records.get("note-1")).toMatchObject({
      ...original,
      ...lifecycle,
      updated_at: fixedNow(),
    });
    expect(original.archived_at).toBeNull();
    expect(original.deleted_at).toBeNull();
  });

  test("does not write a note moved outside the category before the transaction", async () => {
    const records = new Map([["note-1", {
      id: "note-1",
      category_path: ["Work", "Office"],
      archived_at: null,
      deleted_at: null,
    }]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: ["Home", "School"],
      action: "trash",
      now: fixedNow,
    })).resolves.toBeNull();

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get("note-1").deleted_at).toBeNull();
  });

  test("does not transition missing, archived, or already trashed notes", async () => {
    const records = new Map([
      ["archived", { id: "archived", category_path: ["Home"], archived_at: "earlier" }],
      ["trashed", { id: "trashed", category_path: ["Home"], deleted_at: "earlier" }],
    ]);
    const { db, calls } = makeIndexedDb(records);

    for (const noteId of ["missing", "archived", "trashed"]) {
      await expect(transitionNoteLifecycleInIndexedDb({
        dbInfo: dbInfo(db),
        noteId,
        targetPath: ["Home"],
        action: "archive",
        now: fixedNow,
      })).resolves.toBeNull();
    }

    expect(calls.filter((call) => call.type === "put")).toHaveLength(0);
  });

  test("rejects invalid transaction inputs before opening IndexedDB", async () => {
    const { db } = makeIndexedDb(new Map());
    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: [],
      action: "archive",
    })).rejects.toThrow("non-empty category path");
    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: ["Home"],
      action: "delete",
    })).rejects.toThrow("archive or trash");
    expect(db.transaction).not.toHaveBeenCalled();
  });

  test("rejects when IndexedDB cannot start the read/write transaction", async () => {
    const db = {
      transaction: jest.fn(() => {
        throw new Error("IndexedDB unavailable");
      }),
    };
    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: ["Home"],
      action: "trash",
    })).rejects.toThrow("IndexedDB unavailable");
  });

  test("rejects a synchronous put exception and does not report a successful transition", async () => {
    const original = {
      id: "note-sync-put-failure",
      title: "Keep original title",
      category_path: ["Home", "School"],
      archived_at: null,
      deleted_at: null,
      updated_at: "before-operation",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB put threw synchronously");
    const { db, calls } = makeIndexedDb(records, { putThrowError: putError });

    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      targetPath: ["Home"],
      action: "trash",
      now: fixedNow,
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("rejects a failed put and rolls back the uncommitted note change", async () => {
    const original = {
      id: "note-put-failure",
      title: "Keep original title",
      category_path: ["Home", "School"],
      archived_at: null,
      deleted_at: null,
      updated_at: "before-operation",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB put failed");
    const { db, calls } = makeIndexedDb(records, { putError });

    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      targetPath: ["Home"],
      action: "trash",
      now: fixedNow,
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });
});


describe("moveNoteToUncategorizedInIndexedDb", () => {
  const dbInfo = (db) => ({ db, storeName: "notes" });

  test("atomically moves a matching note and returns its category snapshot", async () => {
    const original = {
      id: "note-uncategorize",
      title: "Preserve title",
      content: "Preserve content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      updated_at: "2026-11-01T00:00:00.000Z",
      ui_brightness: { text: 0.7, bg: 0.4 },
    };
    const records = new Map([["note-uncategorize", original]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(moveNoteToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-uncategorize",
      targetPath: ["Home", "School"],
      updatedAt: () => "2026-12-02T12:00:00.000Z",
    })).resolves.toEqual({
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    });

    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[1].transaction).toBe(calls[2].transaction);
    expect(records.get("note-uncategorize")).toMatchObject({
      ...original,
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "2026-12-02T12:00:00.000Z",
    });
    expect(original.category_path).toEqual(["Home", "School", "Art"]);
    expect(original.ui_brightness).toEqual({ text: 0.7, bg: 0.4 });
  });

  test("rejects a failed Uncategorized put and preserves the original category", async () => {
    const original = {
      id: "note-uncategorize-put-failure",
      title: "Keep original title",
      content: "Keep original content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      updated_at: "before-operation",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB put failed");
    const { db, calls } = makeIndexedDb(records, { putError });

    await expect(moveNoteToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      targetPath: ["Home", "School"],
      updatedAt: () => "operation-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[1].transaction).toBe(calls[2].transaction);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("rejects a synchronous Uncategorized put exception and preserves the original category", async () => {
    const original = {
      id: "note-uncategorize-sync-put-failure",
      title: "Keep original title",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      updated_at: "before-operation",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB put threw synchronously");
    const { db, calls } = makeIndexedDb(records, { putThrowError: putError });

    await expect(moveNoteToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      targetPath: ["Home", "School"],
      updatedAt: () => "operation-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("skips notes moved outside the target category", async () => {
    const records = new Map([["note-moved", {
      id: "note-moved",
      category_path: ["Work", "Office"],
    }]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(moveNoteToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-moved",
      targetPath: ["Home", "School"],
    })).resolves.toBeNull();

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get("note-moved").category_path).toEqual(["Work", "Office"]);
  });

  test("skips missing, archived, and trashed notes", async () => {
    const records = new Map([
      ["archived", { id: "archived", category_path: ["Home"], archived_at: "earlier" }],
      ["trashed", { id: "trashed", category_path: ["Home"], deleted_at: "earlier" }],
    ]);
    const { db, calls } = makeIndexedDb(records);

    for (const noteId of ["missing", "archived", "trashed"]) {
      await expect(moveNoteToUncategorizedInIndexedDb({
        dbInfo: dbInfo(db),
        noteId,
        targetPath: ["Home"],
      })).resolves.toBeNull();
    }

    expect(calls.filter((call) => call.type === "put")).toHaveLength(0);
  });

  test("rejects an empty target path before opening IndexedDB", async () => {
    const { db } = makeIndexedDb(new Map());
    await expect(moveNoteToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: [],
    })).rejects.toThrow("non-empty category path");
    expect(db.transaction).not.toHaveBeenCalled();
  });
});


describe("restoreNoteCategoryIfUnchangedInIndexedDb", () => {
  const dbInfo = (db) => ({ db, storeName: "notes" });

  test("atomically restores category only while the operation timestamp still matches", async () => {
    const current = {
      id: "note-rollback",
      title: "A newer title must survive",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "operation-time",
      content: "Current content",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(restoreNoteCategoryIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      snapshot: {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School", "Art"],
      },
      expectedUpdatedAt: "operation-time",
      originalUpdatedAt: "before-operation",
      hadOriginalUpdatedAt: true,
    })).resolves.toBe(true);

    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(records.get(current.id)).toMatchObject({
      title: "A newer title must survive",
      content: "Current content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      updated_at: "before-operation",
    });
  });

  test("does not overwrite a note edited or recategorized after the move", async () => {
    const changed = {
      id: "note-changed",
      title: "Newer edit",
      category: "Work",
      subcategory: "Office",
      category_path: ["Work", "Office"],
      updated_at: "newer-time",
    };
    const records = new Map([[changed.id, changed]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(restoreNoteCategoryIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: changed.id,
      snapshot: { category: "Home", subcategory: "School", category_path: ["Home", "School"] },
      expectedUpdatedAt: "operation-time",
      originalUpdatedAt: "before-operation",
      hadOriginalUpdatedAt: true,
    })).resolves.toBe(false);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get(changed.id)).toEqual(changed);
  });
  test("rejects a failed category rollback put and preserves the Uncategorized note", async () => {
    const original = {
      id: "note-category-rollback-put-failure",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "operation-time",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB put failed");
    const { db, calls } = makeIndexedDb(records, { putError });

    await expect(restoreNoteCategoryIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      snapshot: {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School"],
      },
      expectedUpdatedAt: "operation-time",
      originalUpdatedAt: "before-operation",
      hadOriginalUpdatedAt: true,
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("rejects a synchronous category rollback put exception and preserves the Uncategorized note", async () => {
    const original = {
      id: "note-category-rollback-sync-put-failure",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "operation-time",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB rollback put threw synchronously");
    const { db, calls } = makeIndexedDb(records, { putThrowError: putError });

    await expect(restoreNoteCategoryIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      snapshot: {
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School"],
      },
      expectedUpdatedAt: "operation-time",
      originalUpdatedAt: "before-operation",
      hadOriginalUpdatedAt: true,
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

});


describe("restoreNoteCategoryForUndoInIndexedDb", () => {
  const dbInfo = (db) => ({ db, storeName: "notes" });

  test("restores category fields atomically while preserving current note content", async () => {
    const current = {
      id: "note-user-undo",
      title: "Edited title",
      content: "Edited content",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "move-time",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    };
    Object.defineProperty(snapshot, "_expectedUpdatedAt", {
      value: "move-time",
      enumerable: false,
    });

    await expect(restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      snapshot,
      updatedAt: () => "undo-time",
    })).resolves.toBe(true);

    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(records.get(current.id)).toMatchObject({
      title: "Edited title",
      content: "Edited content",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
      updated_at: "undo-time",
    });
  });

  test("does not restore an old category over a note edited after the move", async () => {
    const current = {
      id: "note-edited-after-uncategorize",
      title: "Newer title",
      content: "Newer content",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "newer-edit-time",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    };
    Object.defineProperty(snapshot, "_expectedUpdatedAt", {
      value: "move-time",
      enumerable: false,
    });

    await expect(restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      snapshot,
    })).resolves.toBe(false);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get(current.id)).toEqual(current);
  });

  test("does not overwrite a note assigned to another category", async () => {
    const current = {
      id: "note-recategorized",
      title: "Keep newer category",
      category: "Work",
      subcategory: "Office",
      category_path: ["Work", "Office"],
      updated_at: "newer-time",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    Object.defineProperty(snapshot, "_expectedUpdatedAt", {
      value: "move-time",
      enumerable: false,
    });

    await expect(restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      snapshot,
    })).resolves.toBe(false);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get(current.id)).toEqual(current);
  });

  test("treats a previously restored category as complete on Undo retry", async () => {
    const current = {
      id: "note-retry",
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
      updated_at: "later-content-edit",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    Object.defineProperty(snapshot, "_expectedUpdatedAt", {
      value: "move-time",
      enumerable: false,
    });

    await expect(restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      snapshot,
    })).resolves.toBe(true);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get(current.id)).toEqual(current);
  });
  test("rejects a failed category Undo put and preserves the Uncategorized note", async () => {
    const original = {
      id: "note-category-undo-put-failure",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "move-time",
    };
    const records = new Map([[original.id, original]]);
    const { db, calls } = makeIndexedDb(records, {
      putError: new Error("IndexedDB put failed"),
    });
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    Object.defineProperty(snapshot, "_expectedUpdatedAt", {
      value: "move-time",
      enumerable: false,
    });

    await expect(restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      snapshot,
      updatedAt: () => "undo-time",
    })).rejects.toThrow("IndexedDB put failed");

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("rejects a synchronous category Undo put exception and preserves the Uncategorized note", async () => {
    const original = {
      id: "note-category-undo-sync-put-failure",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "move-time",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB category Undo put threw synchronously");
    const { db, calls } = makeIndexedDb(records, { putThrowError: putError });
    const snapshot = {
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School"],
    };
    Object.defineProperty(snapshot, "_expectedUpdatedAt", {
      value: "move-time",
      enumerable: false,
    });

    await expect(restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      snapshot,
      updatedAt: () => "undo-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });


});


describe("restoreNoteLifecycleIfUnchangedInIndexedDb", () => {
  const dbInfo = (db) => ({ db, storeName: "notes" });

  test("restores lifecycle atomically when the operation state still matches", async () => {
    const current = {
      id: "note-lifecycle-undo",
      title: "Preserve current title",
      category_path: ["Home", "School"],
      archived_at: "archive-operation-time",
      deleted_at: null,
      updated_at: "archive-operation-time",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: { archived_at: "archive-operation-time", deleted_at: null },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      previous,
      updatedAt: () => "undo-time",
    })).resolves.toBe(true);

    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(records.get(current.id)).toMatchObject({
      title: "Preserve current title",
      category_path: ["Home", "School"],
      archived_at: null,
      deleted_at: null,
      updated_at: "undo-time",
    });
  });

  test("restores a trashed note atomically while preserving current note content", async () => {
    const current = {
      id: "note-trash-lifecycle-undo",
      title: "Preserve current title",
      content: "Preserve current content",
      category_path: ["Home", "School"],
      archived_at: null,
      deleted_at: "trash-operation-time",
      updated_at: "trash-operation-time",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: { archived_at: null, deleted_at: "trash-operation-time" },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      previous,
      updatedAt: () => "undo-time",
    })).resolves.toBe(true);

    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(records.get(current.id)).toMatchObject({
      title: "Preserve current title",
      content: "Preserve current content",
      category_path: ["Home", "School"],
      archived_at: null,
      deleted_at: null,
      updated_at: "undo-time",
    });
  });

  test("does not undo a lifecycle state changed after the original action", async () => {
    const current = {
      id: "note-lifecycle-changed",
      archived_at: null,
      deleted_at: "newer-trash-time",
    };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: { archived_at: "archive-operation-time", deleted_at: null },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      previous,
    })).resolves.toBe(false);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get(current.id)).toEqual(current);
  });

  test("reports false when the note no longer exists during lifecycle rollback", async () => {
    const records = new Map();
    const { db, calls } = makeIndexedDb(records);
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: { archived_at: "archive-operation-time", deleted_at: null },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-deleted-before-rollback",
      previous,
    })).resolves.toBe(false);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.size).toBe(0);
  });

  test("treats an already-restored lifecycle as complete on retry", async () => {
    const current = { id: "note-lifecycle-retry", archived_at: null, deleted_at: null };
    const records = new Map([[current.id, current]]);
    const { db, calls } = makeIndexedDb(records);
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: { archived_at: "archive-operation-time", deleted_at: null },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: current.id,
      previous,
    })).resolves.toBe(true);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
  });
  test("rejects a failed lifecycle Undo put and preserves the archived note", async () => {
    const original = {
      id: "note-lifecycle-undo-put-failure",
      archived_at: "archive-operation-time",
      deleted_at: null,
      updated_at: "archive-operation-time",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB put failed");
    const { db, calls } = makeIndexedDb(records, { putError });
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: {
        archived_at: "archive-operation-time",
        deleted_at: null,
      },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: original.id,
      previous,
      updatedAt: () => "undo-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("rejects a synchronous lifecycle Undo put exception and preserves the archived note", async () => {
    const original = {
      id: "note-lifecycle-undo-sync-put-failure",
      archived_at: "archive-operation-time",
      deleted_at: null,
      updated_at: "archive-operation-time",
    };
    const records = new Map([[original.id, original]]);
    const putError = new Error("IndexedDB lifecycle Undo put threw synchronously");
    const { db, calls } = makeIndexedDb(records, { putThrowError: putError });
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: {
        archived_at: "archive-operation-time",
        deleted_at: null,
      },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: { db, storeName: "notes" },
      noteId: original.id,
      previous,
      updatedAt: () => "undo-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("rejects a lifecycle Undo timestamp callback exception and preserves the archived note", async () => {
    const original = {
      id: "note-lifecycle-undo-timestamp-failure",
      archived_at: "archive-operation-time",
      deleted_at: null,
      updated_at: "archive-operation-time",
    };
    const records = new Map([[original.id, original]]);
    const { db, calls } = makeIndexedDb(records);
    const failure = new Error("Undo timestamp generation failed");
    const previous = {
      archived_at: null,
      deleted_at: null,
      _expectedLifecycle: {
        archived_at: "archive-operation-time",
        deleted_at: null,
      },
    };

    await expect(restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: { db, storeName: "notes" },
      noteId: original.id,
      previous,
      updatedAt: () => { throw failure; },
    })).rejects.toBe(failure);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(calls[1].transaction.aborted).toBe(true);
    expect(records.get(original.id)).toEqual(original);
  });

  test("retries a partial Archive/Trash Undo through atomic IndexedDB restoration", async () => {
    const records = new Map([
      ["note-first", {
        id: "note-first",
        title: "First note",
        archived_at: "archive-time",
        deleted_at: null,
        updated_at: "archive-time",
      }],
      ["note-second", {
        id: "note-second",
        title: "Second note",
        archived_at: null,
        deleted_at: "trash-time",
        updated_at: "trash-time",
      }],
    ]);
    const putError = new Error("temporary second-note IndexedDB write failure");
    const { db, calls } = makeIndexedDb(records, { putError, putErrorAt: 2 });
    const storage = {
      restoreNoteLifecycleIfUnchanged: (id, previous) =>
        restoreNoteLifecycleIfUnchangedInIndexedDb({
          dbInfo: { db, storeName: "notes" },
          noteId: id,
          previous,
          updatedAt: () => "undo-time",
        }),
    };
    const firstSnapshot = { archived_at: null, deleted_at: null };
    Object.defineProperty(firstSnapshot, "_expectedLifecycle", {
      value: { archived_at: "archive-time", deleted_at: null },
      enumerable: false,
    });
    const secondSnapshot = { archived_at: null, deleted_at: null };
    Object.defineProperty(secondSnapshot, "_expectedLifecycle", {
      value: { archived_at: null, deleted_at: "trash-time" },
      enumerable: false,
    });
    const undoSnap = new Map([
      ["note-first", firstSnapshot],
      ["note-second", secondSnapshot],
    ]);

    await expect(restoreStoredNoteLifecycles({ storage, undoSnap }))
      .rejects.toBe(putError);

    // The first note committed. The failed second transaction rolled back only
    // its own write, leaving that note safely in Trash for the retry.
    expect(records.get("note-first")).toMatchObject({
      archived_at: null,
      deleted_at: null,
      updated_at: "undo-time",
    });
    expect(records.get("note-second")).toMatchObject({
      archived_at: null,
      deleted_at: "trash-time",
      updated_at: "trash-time",
    });

    // A newer content edit after the first note restored must survive retry.
    records.set("note-first", {
      ...records.get("note-first"),
      title: "First note edited after partial Undo",
    });

    await expect(restoreStoredNoteLifecycles({ storage, undoSnap })).resolves.toBe(2);

    expect(records.get("note-first")).toMatchObject({
      title: "First note edited after partial Undo",
      archived_at: null,
      deleted_at: null,
    });
    expect(records.get("note-second")).toMatchObject({
      title: "Second note",
      archived_at: null,
      deleted_at: null,
      updated_at: "undo-time",
    });
    expect(calls.filter((call) => call.type === "put").map((call) => call.key))
      .toEqual(["note-first", "note-second", "note-second"]);
  });

});


describe("updateSettingsAtomicallyInIndexedDb", () => {
  test("reads, transforms, and writes the latest settings in one transaction", async () => {
    const records = new Map([["app_settings", {
      pinned_categories: ["Home"],
      custom_packs: ["Camping"],
      theme: "dark",
    }]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(updateSettingsAtomicallyInIndexedDb({
      dbInfo: { db, storeName: "settings" },
      update: (current) => ({
        ...current,
        pinned_categories: [],
      }),
    })).resolves.toEqual({
      pinned_categories: [],
      custom_packs: ["Camping"],
      theme: "dark",
    });

    expect(db.transaction).toHaveBeenCalledWith("settings", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[1].transaction).toBe(calls[2].transaction);
  });

  test("preserves a settings change committed before the transaction reads the record", async () => {
    const records = new Map([["app_settings", {
      pinned_categories: ["Home"],
      custom_packs: ["Camping"],
      theme: "dark",
    }]]);
    const { db, calls } = makeIndexedDb(records);

    // Model another settings writer committing before this transaction's
    // queued IndexedDB get request is serviced.
    const updatePromise = updateSettingsAtomicallyInIndexedDb({
      dbInfo: { db, storeName: "settings" },
      update: (current) => ({
        ...current,
        pinned_categories: [],
      }),
    });
    records.set("app_settings", {
      ...records.get("app_settings"),
      theme: "light",
      pack_pins: ["custom-camping"],
    });

    await expect(updatePromise).resolves.toEqual({
      pinned_categories: [],
      custom_packs: ["Camping"],
      theme: "light",
      pack_pins: ["custom-camping"],
    });

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(records.get("app_settings")).toEqual({
      pinned_categories: [],
      custom_packs: ["Camping"],
      theme: "light",
      pack_pins: ["custom-camping"],
    });
  });

  test("persists an updater that mutates and returns the current record", async () => {
    const records = new Map([["app_settings", { theme: "light", pinned_categories: ["Home"] }]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(updateSettingsAtomicallyInIndexedDb({
      dbInfo: { db, storeName: "settings" },
      update: (current) => {
        current.pinned_categories = [];
        return current;
      },
    })).resolves.toEqual({ theme: "light", pinned_categories: [] });

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(records.get("app_settings")).toEqual({ theme: "light", pinned_categories: [] });
  });

  test("rejects invalid update results without writing settings", async () => {
    const records = new Map([["app_settings", { theme: "dark" }]]);
    const { db, calls } = makeIndexedDb(records);

    await expect(updateSettingsAtomicallyInIndexedDb({
      dbInfo: { db, storeName: "settings" },
      update: () => null,
    })).rejects.toThrow("complete settings record");

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get"]);
    expect(records.get("app_settings")).toEqual({ theme: "dark" });
  });
  test("rejects a failed settings put and preserves the original settings", async () => {
    const original = {
      pinned_categories: ["Home"],
      custom_packs: ["Camping"],
      theme: "dark",
    };
    const records = new Map([["app_settings", original]]);
    const putError = new Error("IndexedDB put failed");
    const { db, calls } = makeIndexedDb(records, { putError });

    await expect(updateSettingsAtomicallyInIndexedDb({
      dbInfo: { db, storeName: "settings" },
      update: (current) => ({ ...current, pinned_categories: [] }),
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual(["transaction", "get", "put"]);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records.get("app_settings")).toEqual(original);
  });

});



describe("combined lifecycle Undo and pinned-shortcut retry", () => {
  test("restores notes once and retries a failed pin-settings write without duplicates or losing newer pins", async () => {
    const notes = new Map([[
      "note-1",
      {
        id: "note-1",
        title: "Keep this note",
        content: "Original content",
        category_path: ["Home", "School"],
        archived_at: null,
        deleted_at: "trash-operation-time",
        updated_at: "trash-operation-time",
      },
    ]]);
    const noteDb = makeIndexedDb(notes);
    const settings = new Map([[
      "app_settings",
      {
        pinned_categories: ["Work"],
        category_order: ["Work"],
        sticky_categories: [],
        pinned_subcategory_paths: [["Work", "Office"]],
        theme: "dark",
      },
    ]]);
    const settingsPutError = new Error("temporary pinned-settings write failure");
    // Fail only the first settings put. A retry uses the same database and succeeds.
    const settingsDb = makeIndexedDb(settings, {
      putThrowError: settingsPutError,
      putThrowAt: 1,
    });
    const undoSnap = new Map([[
      "note-1",
      {
        archived_at: null,
        deleted_at: null,
        _expectedLifecycle: {
          archived_at: null,
          deleted_at: "trash-operation-time",
        },
      },
    ]]);
    const pinSnap = {
      pinned_categories: [{ value: "Home", index: 0 }],
      category_order: [{ value: "Home", index: 0 }],
      sticky_categories: [],
      pinned_subcategory_paths: [{ path: ["Home", "School"], index: 0 }],
    };

    const restoreUndo = async () => {
      await restoreStoredNoteLifecycles({
        storage: {
          restoreNoteLifecycleIfUnchanged: (noteId, previous) =>
            restoreNoteLifecycleIfUnchangedInIndexedDb({
              dbInfo: { db: noteDb.db, storeName: "notes" },
              noteId,
              previous,
              updatedAt: () => "undo-operation-time",
            }),
        },
        undoSnap,
      });
      return updateSettingsAtomicallyInIndexedDb({
        dbInfo: { db: settingsDb.db, storeName: "settings" },
        update: (current) => ({
          ...current,
          ...restorePinnedRefs(current, pinSnap),
        }),
      });
    };

    await expect(restoreUndo()).rejects.toBe(settingsPutError);

    // Notes are restored, but the failed settings transaction leaves pins untouched.
    expect(notes.get("note-1")).toMatchObject({
      title: "Keep this note",
      category_path: ["Home", "School"],
      archived_at: null,
      deleted_at: null,
      updated_at: "undo-operation-time",
    });
    expect(settings.get("app_settings")).toMatchObject({
      pinned_categories: ["Work"],
      pinned_subcategory_paths: [["Work", "Office"]],
      theme: "dark",
    });
    expect(settingsDb.calls.filter((call) => call.type === "put")).toHaveLength(1);
    expect(settingsDb.calls[0].transaction.aborted).toBe(true);

    // A newer pin is added before retry. The retry must merge with latest settings.
    settings.set("app_settings", {
      ...settings.get("app_settings"),
      pinned_categories: ["Work", "Travel"],
      category_order: ["Work", "Travel"],
      pinned_subcategory_paths: [["Work", "Office"], ["Travel", "Beach"]],
      pack_pins: ["newer-pack-pin"],
    });

    await expect(restoreUndo()).resolves.toMatchObject({
      pinned_categories: ["Home", "Work", "Travel"],
      category_order: ["Home", "Work", "Travel"],
      pinned_subcategory_paths: [
        ["Home", "School"],
        ["Work", "Office"],
        ["Travel", "Beach"],
      ],
      pack_pins: ["newer-pack-pin"],
      theme: "dark",
    });

    // The second note restore recognizes its already-restored lifecycle; it does not write twice.
    expect(noteDb.calls.filter((call) => call.type === "put")).toHaveLength(1);
    expect(settingsDb.calls.filter((call) => call.type === "put")).toHaveLength(2);
    expect(settings.get("app_settings").pinned_categories).toEqual(["Home", "Work", "Travel"]);
    expect(settings.get("app_settings").pinned_subcategory_paths).toEqual([
      ["Home", "School"],
      ["Work", "Office"],
      ["Travel", "Beach"],
    ]);
  });
});

describe("category-wide IndexedDB note transactions", () => {
  const dbInfo = (db) => ({ db, storeName: "notes" });

  test.each(["archive", "trash"])("transitions every currently matching active note to %s in one transaction", async (action) => {
    const records = new Map([
      ["first", { id: "first", title: "First", category_path: ["Home", "School", "Art"] }],
      ["second", { id: "second", title: "Second", category: "Home", subcategory: "School" }],
      ["moved", { id: "moved", category_path: ["Work", "Office"] }],
      ["archived", { id: "archived", category_path: ["Home", "School"], archived_at: "earlier" }],
      ["trashed", { id: "trashed", category_path: ["Home", "School"], deleted_at: "earlier" }],
    ]);
    const { db, calls } = makeIndexedDb(records);
    const timestamps = ["operation-one", "operation-two"];

    const snapshots = await transitionAllNotesUnderCategoryInIndexedDb({
      dbInfo: dbInfo(db),
      targetPath: ["Home", "School"],
      action,
      now: () => timestamps.shift(),
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(db.transaction).toHaveBeenCalledWith("notes", "readwrite");
    expect(calls.map((call) => call.type)).toEqual(["transaction", "getAll", "put", "put"]);
    expect(snapshots.size).toBe(2);
    expect(snapshots.get("first")).toEqual({ archived_at: null, deleted_at: null });
    expect(snapshots.get("second")).toEqual({ archived_at: null, deleted_at: null });
    expect(snapshots.get("first")._expectedLifecycle).toEqual(
      action === "archive"
        ? { archived_at: "operation-one", deleted_at: null }
        : { archived_at: null, deleted_at: "operation-one" },
    );
    expect(records.get("first").updated_at).toBe("operation-one");
    expect(records.get("second").updated_at).toBe("operation-two");
    expect(records.get("moved").archived_at).toBeUndefined();
    expect(records.get("archived").archived_at).toBe("earlier");
    expect(records.get("trashed").deleted_at).toBe("earlier");
  });

  test("moves every matching active note to Uncategorized and captures rollback metadata", async () => {
    const records = new Map([
      ["first", {
        id: "first", title: "Keep title", category: "Home", subcategory: "School",
        category_path: ["Home", "School", "Art"], updated_at: "before-first",
      }],
      ["second", {
        id: "second", category_path: ["Home", "School", "Music"],
      }],
      ["other", { id: "other", category_path: ["Work"] }],
    ]);
    const { db, calls } = makeIndexedDb(records);

    const snapshots = await moveAllNotesToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      targetPath: ["Home", "School"],
      updatedAt: () => "move-time",
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(calls.map((call) => call.type)).toEqual(["transaction", "getAll", "put", "put"]);
    expect(snapshots.size).toBe(2);
    expect(snapshots.get("first")).toEqual({
      category: "Home",
      subcategory: "School",
      category_path: ["Home", "School", "Art"],
    });
    expect(snapshots.get("first")._rollbackTimestamp).toEqual({
      hadUpdatedAt: true,
      updatedAt: "before-first",
    });
    expect(records.get("first")).toMatchObject({
      title: "Keep title",
      category: "",
      subcategory: "",
      category_path: [],
      updated_at: "move-time",
    });
    expect(records.get("second").category_path).toEqual([]);
    expect(records.get("other").category_path).toEqual(["Work"]);
  });

  test("aborts all category-wide writes when a later note put throws", async () => {
    const originals = new Map([
      ["first", { id: "first", title: "First", category_path: ["Home", "School", "Art"] }],
      ["second", { id: "second", title: "Second", category_path: ["Home", "School", "Music"] }],
      ["unrelated", { id: "unrelated", category_path: ["Work"] }],
    ]);
    const records = new Map(Array.from(originals.entries()));
    const putError = new Error("second category-wide put threw");
    const { db, calls } = makeIndexedDb(records, {
      putThrowError: putError,
      putThrowAt: 2,
    });

    await expect(transitionAllNotesUnderCategoryInIndexedDb({
      dbInfo: dbInfo(db),
      targetPath: ["Home", "School"],
      action: "trash",
      now: () => "trash-operation-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual([
      "transaction", "getAll", "put", "put",
    ]);
    expect(calls[2].transaction).toBe(calls[3].transaction);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records).toEqual(originals);
  });

  test("aborts every category-wide write when a later IndexedDB put request fails", async () => {
    const originals = new Map([
      ["first", { id: "first", title: "First", category_path: ["Home", "School", "Art"] }],
      ["second", { id: "second", title: "Second", category_path: ["Home", "School", "Music"] }],
      ["unrelated", { id: "unrelated", category_path: ["Work"] }],
    ]);
    const records = new Map(Array.from(originals.entries()));
    const putError = new Error("second category-wide put request failed");
    const { db, calls } = makeIndexedDb(records, {
      putError,
      putErrorAt: 2,
    });

    await expect(moveAllNotesToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db),
      targetPath: ["Home", "School"],
      updatedAt: () => "move-operation-time",
    })).rejects.toBe(putError);

    expect(calls.map((call) => call.type)).toEqual([
      "transaction", "getAll", "put", "put",
    ]);
    expect(calls[2].transaction).toBe(calls[3].transaction);
    expect(calls[2].transaction.aborted).toBe(true);
    expect(records).toEqual(originals);
  });

  test("rejects invalid category-wide transaction inputs before opening IndexedDB", async () => {
    const { db } = makeIndexedDb(new Map());
    await expect(transitionAllNotesUnderCategoryInIndexedDb({
      dbInfo: dbInfo(db), targetPath: [], action: "trash",
    })).rejects.toThrow("non-empty category path");
    await expect(transitionAllNotesUnderCategoryInIndexedDb({
      dbInfo: dbInfo(db), targetPath: ["Home"], action: "delete",
    })).rejects.toThrow("archive or trash");
    await expect(moveAllNotesToUncategorizedInIndexedDb({
      dbInfo: dbInfo(db), targetPath: [],
    })).rejects.toThrow("non-empty category path");
    expect(db.transaction).not.toHaveBeenCalled();
  });
});


describe("category-wide membership confirmation", () => {
  test.each(["archive", "trash"])("%s aborts when active membership differs from the confirmed IDs", async (action) => {
    const records = new Map([
      ["confirmed", { id: "confirmed", category_path: ["Home", "School"] }],
      ["added-after-confirmation", { id: "added-after-confirmation", category_path: ["Home", "School", "Art"] }],
    ]);
    const { db, calls } = makeIndexedDb(records);

    await expect(transitionAllNotesUnderCategoryInIndexedDb({
      dbInfo: { db, storeName: "notes" },
      targetPath: ["Home", "School"],
      action,
      expectedNoteIds: ["confirmed"],
      now: () => "operation-time",
    })).rejects.toMatchObject({
      code: "CATEGORY_MEMBERSHIP_CHANGED",
      currentNoteIds: ["confirmed", "added-after-confirmation"],
    });

    expect(calls.map((call) => call.type)).toEqual(["transaction", "getAll"]);
    expect(calls[0].transaction.aborted).toBe(true);
    expect(records.get("confirmed").archived_at).toBeUndefined();
    expect(records.get("confirmed").deleted_at).toBeUndefined();
    expect(records.get("added-after-confirmation").archived_at).toBeUndefined();
    expect(records.get("added-after-confirmation").deleted_at).toBeUndefined();
  });

  test("Move to Uncategorized aborts when active membership differs from the confirmed IDs", async () => {
    const records = new Map([
      ["confirmed", { id: "confirmed", category_path: ["Home", "School"] }],
      ["added-after-confirmation", { id: "added-after-confirmation", category_path: ["Home", "School", "Art"] }],
    ]);
    const { db, calls } = makeIndexedDb(records);

    await expect(moveAllNotesToUncategorizedInIndexedDb({
      dbInfo: { db, storeName: "notes" },
      targetPath: ["Home", "School"],
      expectedNoteIds: ["confirmed"],
      updatedAt: () => "operation-time",
    })).rejects.toMatchObject({
      code: "CATEGORY_MEMBERSHIP_CHANGED",
      currentNoteIds: ["confirmed", "added-after-confirmation"],
    });

    expect(calls.map((call) => call.type)).toEqual(["transaction", "getAll"]);
    expect(calls[0].transaction.aborted).toBe(true);
    expect(records.get("confirmed").category_path).toEqual(["Home", "School"]);
    expect(records.get("added-after-confirmation").category_path).toEqual(["Home", "School", "Art"]);
  });
});
