import { runReviewedNoteHierarchyAssociationTransaction } from "./notePermanentIdAssociationTransaction";

function createIndexedDbHarness(records = {}) {
  const requests = {};
  const writes = [];
  let transaction;

  const db = {
    transaction: jest.fn((storeNames, mode) => {
      transaction = {
        storeNames,
        mode,
        abort: jest.fn(() => {
          transaction.aborted = true;
          transaction.onabort?.();
        }),
        objectStore: jest.fn(name => ({
          get: jest.fn(key => {
            const request = { key, result: undefined, onsuccess: null, onerror: null };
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

const makeProposal = () => ({
  read_only: true,
  notes_modified: false,
  storage_written: false,
  category_paths_changed: false,
  permanent_ids_assigned: false,
  hierarchy_valid: true,
  results: [
    {
      association_status: "PERMANENT_ID_LINK_PROPOSED",
      note_id: "note-a",
      legacy_node_id: "legacy-work",
      path: ["Work"],
      archived: false,
      trashed: false,
      note_updated_at: "2026-12-01T10:00:00.000Z",
    },
    {
      association_status: "PERMANENT_ID_LINK_PROPOSED",
      note_id: "note-b",
      legacy_node_id: "legacy-work",
      path: ["Work"],
      archived: false,
      trashed: false,
      note_updated_at: "2026-12-01T11:00:00.000Z",
    },
  ],
});

const makeNotes = () => ({
  "note-a": { id: "note-a", updated_at: "2026-12-01T10:00:00.000Z" },
  "note-b": { id: "note-b", updated_at: "2026-12-01T11:00:00.000Z" },
});

const makeAudit = ({ notes }) => ({
  results: notes.map(note => ({
    note_id: note.id,
    status: "MATCHED",
    legacy_node_id: "legacy-work",
    path: ["Work"],
    archived: false,
    trashed: false,
    note_updated_at: note.updated_at,
  })),
});

const hierarchyRecord = { version: 1, note_associations: { by_note_id: {} } };

function startTransaction(overrides = {}) {
  const harness = createIndexedDbHarness();
  const notify = jest.fn();
  const saveAssociations = jest.fn(() => ({
    hierarchyData: { ...hierarchyRecord, saved: true },
    saved_note_ids: ["note-a", "note-b"],
  }));
  const promise = runReviewedNoteHierarchyAssociationTransaction({
    db: harness.db,
    proposal: makeProposal(),
    buildAudit: makeAudit,
    saveAssociations,
    notify,
    ...overrides,
  });
  return { ...harness, promise, notify, saveAssociations };
}

describe("reviewed note hierarchy association IndexedDB transaction", () => {
  test("waits for every read before writing and notifies only after commit", async () => {
    const context = startTransaction();
    const notes = makeNotes();

    context.succeed("settings", "app_settings", { category_tree: {} });
    context.succeed("hierarchy", "hierarchy_data", hierarchyRecord);
    context.succeed("notes", "note-a", notes["note-a"]);

    expect(context.writes).toHaveLength(0);
    expect(context.saveAssociations).not.toHaveBeenCalled();
    expect(context.notify).not.toHaveBeenCalled();

    context.succeed("notes", "note-b", notes["note-b"]);

    expect(context.writes).toHaveLength(1);
    expect(context.writes[0]).toMatchObject({
      store: "hierarchy",
      key: "hierarchy_data",
      value: { ...hierarchyRecord, saved: true },
    });
    expect(context.transaction.storeNames).toEqual(["notes", "settings", "hierarchy"]);
    expect(context.transaction.mode).toBe("readwrite");
    expect(context.notify).not.toHaveBeenCalled();

    context.complete();
    await expect(context.promise).resolves.toMatchObject({
      saved_note_ids: ["note-a", "note-b"],
    });
    expect(context.notify).toHaveBeenCalledTimes(1);
  });

  test("aborts the entire transaction when one reviewed note is stale", async () => {
    const context = startTransaction();
    const notes = makeNotes();
    notes["note-b"] = {
      ...notes["note-b"],
      updated_at: "2026-12-02T08:00:00.000Z",
    };

    context.succeed("settings", "app_settings", { category_tree: {} });
    context.succeed("hierarchy", "hierarchy_data", hierarchyRecord);
    context.succeed("notes", "note-a", notes["note-a"]);
    context.succeed("notes", "note-b", notes["note-b"]);

    await expect(context.promise).rejects.toMatchObject({
      code: "ASSOCIATION_NOTE_CHANGED",
      noteId: "note-b",
    });
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.saveAssociations).not.toHaveBeenCalled();
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("rejects and does not notify when IndexedDB aborts after the hierarchy write is queued", async () => {
    const context = startTransaction();
    const notes = makeNotes();

    context.succeed("settings", "app_settings", { category_tree: {} });
    context.succeed("hierarchy", "hierarchy_data", hierarchyRecord);
    context.succeed("notes", "note-a", notes["note-a"]);
    context.succeed("notes", "note-b", notes["note-b"]);

    expect(context.writes).toHaveLength(1);
    expect(context.notify).not.toHaveBeenCalled();

    const transactionError = new Error("IndexedDB transaction aborted");
    context.abortWithError(transactionError);

    await expect(context.promise).rejects.toBe(transactionError);
    expect(context.transaction.aborted).toBe(true);
    expect(context.notify).not.toHaveBeenCalled();
  });

  test("aborts and performs no write when a storage read fails", async () => {
    const context = startTransaction();
    const readError = new Error("settings read failed");

    context.failRequest("settings", "app_settings", readError);

    await expect(context.promise).rejects.toBe(readError);
    expect(context.transaction.abort).toHaveBeenCalledTimes(1);
    expect(context.writes).toHaveLength(0);
    expect(context.notify).not.toHaveBeenCalled();
  });
});
