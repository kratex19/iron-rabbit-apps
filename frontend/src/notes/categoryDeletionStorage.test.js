import { moveStoredNotesToUncategorized, restoreStoredNoteCategories } from "./categoryDeletionStorage";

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
        events.push("save:" + note.id);
        records.set(note.id, note);
        return note;
      }),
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

    expect(storage.getNote).toHaveBeenCalledTimes(3);
    expect(storage.saveNote).toHaveBeenCalledTimes(2);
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
    expect(result.pinSnap).toBe(pinSnap);
    expect(events).toEqual(["save:note-1", "save:note-2", "cleanup"]);
  });

  test("does not clean pins until every note write succeeds", async () => {
    const storage = {
      getNote: jest.fn(async () => ({
        id: "note-1",
        category: "Home",
        subcategory: "School",
        category_path: ["Home", "School"],
      })),
      saveNote: jest.fn(async () => {
        throw new Error("storage write failed");
      }),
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

  test("rejects missing storage and cleanup adapters before doing work", async () => {
    await expect(moveStoredNotesToUncategorized({
      storage: {},
      ids: [],
      path: [],
      cleanupPinnedRefs: jest.fn(),
    })).rejects.toThrow("storage adapter");

    await expect(moveStoredNotesToUncategorized({
      storage: { getNote: jest.fn(), saveNote: jest.fn() },
      ids: [],
      path: [],
    })).rejects.toThrow("pin-cleanup function");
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

  test("rejects invalid storage and Undo snapshots", async () => {
    await expect(restoreStoredNoteCategories({ storage: {}, undoSnap: new Map() }))
      .rejects.toThrow("storage adapter");
    await expect(restoreStoredNoteCategories({
      storage: { getNote: jest.fn(), saveNote: jest.fn() },
      undoSnap: [],
    })).rejects.toThrow("Undo snapshot Map");
  });
});
