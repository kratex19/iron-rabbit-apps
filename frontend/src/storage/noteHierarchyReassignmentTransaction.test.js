import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "../hierarchy/hierarchyModel";
import { runNoteHierarchyReassignmentTransaction } from "./noteHierarchyReassignmentTransaction";

function makeRecords() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "Work",
    id: "node-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "Personal",
    id: "node-personal",
  });

  const note = {
    id: "note-a",
    title: "Original note",
    category_path: ["Work"],
    category: "Work",
    subcategory: "",
    updated_at: "2026-12-02T10:00:00.000Z",
  };
  const hierarchyData = {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: {
      version: 1,
      by_note_id: {
        "note-a": {
          hierarchy_node_id: "node-work",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
      },
    },
  };

  return { note, hierarchyData };
}

function createIndexedDbHarness() {
  const requests = {};
  const writes = [];
  let transaction;

  const db = {
    transaction: jest.fn((storeNames, mode) => {
      transaction = {
        storeNames,
        mode,
        aborted: false,
        abort: jest.fn(() => {
          transaction.aborted = true;
          transaction.onabort?.();
        }),
        objectStore: jest.fn(name => ({
          get: jest.fn(key => {
            const request = {
              key,
              result: undefined,
              onsuccess: null,
              onerror: null,
            };
            (requests[name] ||= []).push(request);
            return request;
          }),
          put: jest.fn((value, key) => {
            writes.push({ store: name, value, key });
          }),
        })),
      };
      return transaction;
    }),
  };

  const succeed = (storeName, key, result) => {
    const request = requests[storeName]?.find(item => item.key === key);
    if (!request) throw new Error(`No pending ${storeName} request for ${key}`);
    request.result = result;
    request.onsuccess?.();
  };

  const failRequest = (storeName, key, error) => {
    const request = requests[storeName]?.find(item => item.key === key);
    if (!request) throw new Error(`No pending ${storeName} request for ${key}`);
    request.error = error;
    request.onerror?.();
  };

  return {
    db,
    requests,
    writes,
    get transaction() { return transaction; },
    succeed,
    failRequest,
    complete: () => transaction.oncomplete?.(),
    abortWithError: error => {
      transaction.error = error;
      transaction.aborted = true;
      transaction.onabort?.();
    },
  };
}

function startTransaction(overrides = {}) {
  const harness = createIndexedDbHarness();
  const notify = jest.fn();
  const promise = runNoteHierarchyReassignmentTransaction({
    db: harness.db,
    noteId: "note-a",
    targetNodeId: "node-personal",
    expectedCurrentNodeId: "node-work",
    expectedNoteUpdatedAt: "2026-12-02T10:00:00.000Z",
    notify,
    ...overrides,
  });
  return { ...harness, promise, notify };
}

describe("atomic permanent-ID note reassignment transaction", () => {
  test("waits for both reads, writes only the hierarchy record, and notifies after commit", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = makeRecords();

    context.succeed("notes", "note-a", note);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();

    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    expect(context.transaction.storeNames).toEqual(["notes", "hierarchy"]);
    expect(context.transaction.mode).toBe("readwrite");
    expect(context.writes).toHaveLength(1);
    expect(context.writes[0]).toMatchObject({
      store: "hierarchy",
      key: "hierarchy_data",
      value: {
        note_associations: {
          version: 1,
          by_note_id: {
            "note-a": expect.objectContaining({
              hierarchy_node_id: "node-personal",
              legacy_node_id: "legacy-work",
              reviewed_path: ["Work"],
              reviewed_target_path: ["Personal"],
              manually_reassigned: true,
            }),
          },
        },
      },
    });
    expect(context.notify).not.toHaveBeenCalled();

    context.complete();
    await expect(context.promise).resolves.toMatchObject({
      noteId: "note-a",
      previousNodeId: "node-work",
      nodeId: "node-personal",
      changed: true,
    });
    expect(context.notify).toHaveBeenCalledTimes(1);
    expect(note.category_path).toEqual(["Work"]);
    expect(note.category).toBe("Work");
  });

  test("rejects and does not notify when IndexedDB aborts after the hierarchy write is queued", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = makeRecords();
    const abortError = new Error("reassignment transaction aborted");

    context.succeed("notes", "note-a", note);
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    expect(context.writes).toHaveLength(1);
    expect(context.writes[0]).toMatchObject({
      store: "hierarchy",
      key: "hierarchy_data",
    });
    expect(context.notify).not.toHaveBeenCalled();

    context.abortWithError(abortError);

    await expect(context.promise).rejects.toBe(abortError);
    expect(context.transaction.aborted).toBe(true);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts without a write when the note version changed after Home rendered", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = makeRecords();

    context.succeed("notes", "note-a", {
      ...note,
      updated_at: "2026-12-02T11:00:00.000Z",
    });
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    await expect(context.promise).rejects.toMatchObject({
      code: "STALE_NOTE_VERSION",
      noteId: "note-a",
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts without a write when the current association is stale", async () => {
    const context = startTransaction({
      expectedCurrentNodeId: "node-personal",
    });
    const { note, hierarchyData } = makeRecords();

    context.succeed("notes", "note-a", note);
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    await expect(context.promise).rejects.toMatchObject({
      code: "STALE_NOTE_HIERARCHY_ASSOCIATION",
      noteId: "note-a",
    });
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts without a write when either storage read fails", async () => {
    const context = startTransaction();
    const readError = new Error("note read failed");

    context.failRequest("notes", "note-a", readError);

    await expect(context.promise).rejects.toBe(readError);
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });


  test.each([
    ["archived", { archived_at: "2026-12-01T00:00:00.000Z" }],
    ["deleted", { deleted_at: "2026-12-01T00:00:00.000Z" }],
  ])("aborts without writing when the current note is %s", async (_state, stateFields) => {
    const context = startTransaction();
    const { note, hierarchyData } = makeRecords();

    context.succeed("notes", "note-a", { ...note, ...stateFields });
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    await expect(context.promise).rejects.toMatchObject({
      code: "NOTE_NOT_ACTIVE",
      noteId: "note-a",
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts without writing when the note or saved hierarchy record is missing", async () => {
    const missingNote = startTransaction();
    const { hierarchyData } = makeRecords();

    missingNote.succeed("notes", "note-a", undefined);
    missingNote.succeed("hierarchy", "hierarchy_data", hierarchyData);

    await expect(missingNote.promise).rejects.toMatchObject({
      code: "NOTE_NOT_FOUND",
      noteId: "note-a",
    });
    expect(missingNote.transaction.abort).toHaveBeenCalledTimes(1);
    expect(missingNote.writes).toHaveLength(0);
    expect(missingNote.notify).not.toHaveBeenCalled();

    const missingHierarchy = startTransaction();
    const { note } = makeRecords();

    missingHierarchy.succeed("notes", "note-a", note);
    missingHierarchy.succeed("hierarchy", "hierarchy_data", undefined);

    await expect(missingHierarchy.promise).rejects.toMatchObject({
      code: "HIERARCHY_DATA_NOT_FOUND",
    });
    expect(missingHierarchy.transaction.abort).toHaveBeenCalledTimes(1);
    expect(missingHierarchy.writes).toHaveLength(0);
    expect(missingHierarchy.notify).not.toHaveBeenCalled();
  });

  test("does not write or notify when the note is already assigned to the target", async () => {
    const context = startTransaction({
      targetNodeId: "node-work",
    });
    const { note, hierarchyData } = makeRecords();

    context.succeed("notes", "note-a", note);
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);
    expect(context.writes).toHaveLength(0);

    context.complete();
    await expect(context.promise).resolves.toMatchObject({ changed: false });
    expect(context.notify).not.toHaveBeenCalled();
  });
});
