import { runNewNoteHierarchyAssociationTransaction } from "./newNoteHierarchyAssociationTransaction";
import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "../hierarchy/hierarchyModel";

function makeRecords() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "Work",
    id: "node-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.SUBCATEGORY,
    name: "Projects",
    parentId: "node-work",
    id: "node-projects",
  });

  return {
    note: {
      id: "new-note-1",
      title: "Independent title",
      content: "Note body",
      updated_at: "2026-12-18T16:00:00.000Z",
    },
    hierarchyData: {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: {
        version: 1,
        by_note_id: {},
      },
    },
  };
}

function createIndexedDbHarness({ existingNote, existingHierarchy } = {}) {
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
    seed(existingNote, existingHierarchy) {
      if (existingNote !== undefined) {
        succeed("notes", "new-note-1", existingNote);
      }
      if (existingHierarchy !== undefined) {
        succeed("hierarchy", "hierarchy_data", existingHierarchy);
      }
    },
  };
}

function startTransaction(overrides = {}, records = makeRecords()) {
  const harness = createIndexedDbHarness();
  const notify = jest.fn();
  const promise = runNewNoteHierarchyAssociationTransaction({
    db: harness.db,
    note: records.note,
    targetNodeId: "node-projects",
    targetNodeType: T.SUBCATEGORY,
    expectedTargetPath: ["Work", "Projects"],
    notify,
    ...overrides,
  });
  return { ...harness, promise, notify, records };
}

describe("atomic new-note permanent-ID hierarchy association transaction", () => {
  test("atomically saves an edited note and updates its user-selected destination", async () => {
    const records = makeRecords();
    const existingNote = { ...records.note, title: "Old title", updated_at: "v1" };
    records.note = { ...existingNote, title: "Edited title", updated_at: "v2" };
    records.hierarchyData.note_associations.by_note_id[existingNote.id] = {
      hierarchy_node_id: "node-work",
      node_type: T.MAIN,
      provenance: "user_selected",
      target_path: ["Work"],
    };
    const context = startTransaction({
      updateExistingNote: true,
      expectedNoteUpdatedAt: "v1",
    }, records);

    context.succeed("notes", existingNote.id, existingNote);
    context.succeed("hierarchy", "hierarchy_data", records.hierarchyData);
    expect(context.writes).toHaveLength(2);
    expect(context.writes.find(write => write.store === "notes").value)
      .toMatchObject({ title: "Edited title", updated_at: "v2" });
    expect(context.writes.find(write => write.store === "hierarchy").value
      .note_associations.by_note_id[existingNote.id]).toMatchObject({
      hierarchy_node_id: "node-projects",
      node_type: T.SUBCATEGORY,
      target_path: ["Work", "Projects"],
    });
    context.complete();
    await expect(context.promise).resolves.toMatchObject({ saved: true });
    expect(context.notify).toHaveBeenCalledTimes(1);
  });

  test("saves the note and user-selected association in one transaction and notifies after commit", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = context.records;

    expect(context.transaction.storeNames).toEqual(["notes", "hierarchy"]);
    expect(context.transaction.mode).toBe("readwrite");

    context.succeed("notes", note.id, undefined);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();

    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    expect(context.writes).toHaveLength(2);
    expect(context.writes).toContainEqual({
      store: "notes",
      key: note.id,
      value: note,
    });
    expect(context.writes).toContainEqual({
      store: "hierarchy",
      key: "hierarchy_data",
      value: expect.objectContaining({
        note_associations: {
          version: 1,
          by_note_id: {
            [note.id]: {
              hierarchy_node_id: "node-projects",
              node_type: T.SUBCATEGORY,
              provenance: "user_selected",
              target_path: ["Work", "Projects"],
            },
          },
        },
      }),
    });
    expect(context.notify).not.toHaveBeenCalled();

    context.complete();
    await expect(context.promise).resolves.toMatchObject({
      noteId: note.id,
      hierarchyNodeId: "node-projects",
      saved: true,
    });
    expect(context.notify).toHaveBeenCalledTimes(1);
    expect(note).not.toHaveProperty("category_path");
  });

  test("aborts without writes when the selected hierarchy path is stale", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = context.records;
    const renamedHierarchy = {
      ...hierarchyData,
      hierarchy: {
        ...hierarchyData.hierarchy,
        nodes: {
          ...hierarchyData.hierarchy.nodes,
          "node-projects": {
            ...hierarchyData.hierarchy.nodes["node-projects"],
            name: "Renamed Projects",
          },
        },
      },
    };

    context.succeed("notes", note.id, undefined);
    context.succeed("hierarchy", "hierarchy_data", renamedHierarchy);

    await expect(context.promise).rejects.toMatchObject({
      code: "STALE_HIERARCHY_TARGET_PATH",
      nodeId: "node-projects",
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts without writes when the selected node type no longer matches", async () => {
    const context = startTransaction({
      targetNodeType: T.MAIN,
    });
    const { note, hierarchyData } = context.records;

    context.succeed("notes", note.id, undefined);
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    await expect(context.promise).rejects.toMatchObject({
      code: "HIERARCHY_TARGET_TYPE_MISMATCH",
      nodeId: "node-projects",
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("rejects a duplicate note ID without writing either record", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = context.records;

    context.succeed("notes", note.id, { ...note, title: "Already saved" });
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    await expect(context.promise).rejects.toMatchObject({
      code: "NOTE_ID_ALREADY_EXISTS",
      noteId: note.id,
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts both queued writes if IndexedDB aborts before commit", async () => {
    const context = startTransaction();
    const { note, hierarchyData } = context.records;

    context.succeed("notes", note.id, undefined);
    context.succeed("hierarchy", "hierarchy_data", hierarchyData);

    expect(context.writes).toHaveLength(2);
    expect(context.notify).not.toHaveBeenCalled();

    const abortError = new Error("IndexedDB transaction aborted");
    context.abortWithError(abortError);

    await expect(context.promise).rejects.toBe(abortError);
    expect(context.transaction.aborted).toBe(true);
    expect(context.notify).not.toHaveBeenCalled();
  });


  test("aborts without writes when the saved hierarchy record is missing", async () => {
    const context = startTransaction();
    const { note } = context.records;

    context.succeed("notes", note.id, undefined);
    context.succeed("hierarchy", "hierarchy_data", undefined);

    await expect(context.promise).rejects.toMatchObject({
      code: "HIERARCHY_DATA_NOT_FOUND",
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts and performs no writes when either storage read fails", async () => {
    const context = startTransaction();
    const readError = new Error("hierarchy read failed");

    context.failRequest("hierarchy", "hierarchy_data", readError);

    await expect(context.promise).rejects.toBe(readError);
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });
});
