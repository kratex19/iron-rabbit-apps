import {
  noteIsUnderCategoryPath,
  transitionNoteLifecycleInIndexedDb,
} from "./noteLifecycleTransactions";

const clone = (value) => JSON.parse(JSON.stringify(value));

const makeIndexedDb = (records) => {
  const calls = [];
  const db = {
    transaction: jest.fn((storeName, mode) => {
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
                request.onsuccess?.();
                if (!transaction.aborted) transaction.oncomplete?.();
              });
              return request;
            }),
            put: jest.fn((value, key) => {
              calls.push({ type: "put", key, value: clone(value), transaction });
              records.set(key, clone(value));
            }),
          };
        }),
        abort: jest.fn(() => {
          transaction.aborted = true;
          transaction.error = new Error("transaction aborted");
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

    await expect(transitionNoteLifecycleInIndexedDb({
      dbInfo: dbInfo(db),
      noteId: "note-1",
      targetPath: ["Home", "School"],
      action,
      now: fixedNow,
    })).resolves.toEqual({ archived_at: null, deleted_at: null });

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
});
