import { computeMigrationSnapshotDigestSync } from "../hierarchy/migrationSnapshotSchema";
import { captureMigrationSnapshotInIndexedDb } from "./migrationSnapshotCaptureTransaction";

function makeIndexedDb({
  notes = [],
  settings = [],
  hierarchy = [],
  metadata = [],
  failAdd = false,
  failCursor = false,
} = {}) {
  const records = {
    notes: new Map(notes),
    settings: new Map(settings),
    hierarchy: new Map(hierarchy),
    metadata: new Map(metadata),
  };
  const transactionCalls = [];

  const db = {
    objectStoreNames: {
      contains: name => Object.prototype.hasOwnProperty.call(records, name),
    },
    transaction: jest.fn((storeNames, mode) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const transaction = {
        error: null,
        aborted: false,
        completed: false,
        oncomplete: null,
        onerror: null,
        onabort: null,
        abort: jest.fn(() => {
          if (transaction.aborted || transaction.completed) return;
          transaction.aborted = true;
          transaction.error = transaction.error || new Error("transaction aborted");
          queueMicrotask(() => transaction.onabort?.());
        }),
        objectStore: name => {
          if (!names.includes(name)) throw new Error("Store not in transaction: " + name);
          const storeRecords = records[name];
          return {
            get: key => {
              const request = {};
              schedule(() => {
                request.result = storeRecords.get(key);
                request.onsuccess?.();
              });
              return request;
            },
            getKey: key => {
              const request = {};
              schedule(() => {
                request.result = storeRecords.has(key) ? key : undefined;
                request.onsuccess?.();
              });
              return request;
            },
            openCursor: () => {
              const request = {};
              const entries = Array.from(storeRecords.entries());
              let index = 0;
              pending += 1;
              const step = () => {
                if (transaction.aborted) return;
                if (failCursor) {
                  transaction.abort();
                  return;
                }
                if (index >= entries.length) {
                  request.result = null;
                  request.onsuccess?.();
                  pending -= 1;
                  maybeComplete();
                  return;
                }
                const [key, value] = entries[index];
                request.result = {
                  key,
                  primaryKey: key,
                  value,
                  continue: () => {
                    index += 1;
                    queueMicrotask(step);
                  },
                };
                request.onsuccess?.();
              };
              queueMicrotask(step);
              return request;
            },
            add: (value, key) => {
              const request = {};
              schedule(() => {
                if (failAdd || storeRecords.has(key)) {
                  transaction.error = new Error(
                    failAdd ? "metadata write failed" : "snapshot key already exists"
                  );
                  transaction.abort();
                  request.onerror?.();
                  return;
                }
                storeRecords.set(key, value);
                request.result = key;
                request.onsuccess?.();
              });
              return request;
            },
          };
        },
      };

      let pending = 0;
      let completionQueued = false;
      function schedule(callback) {
        pending += 1;
        queueMicrotask(() => {
          if (!transaction.aborted) callback();
          pending -= 1;
          maybeComplete();
        });
      }
      function maybeComplete() {
        if (pending !== 0 || completionQueued || transaction.aborted) return;
        completionQueued = true;
        queueMicrotask(() => {
          completionQueued = false;
          if (pending !== 0 || transaction.aborted || transaction.completed) return;
          transaction.completed = true;
          transaction.oncomplete?.();
        });
      }

      transactionCalls.push({ storeNames: names, mode, transaction });
      return transaction;
    }),
  };

  return { db, records, transactionCalls };
}

describe("captureMigrationSnapshotInIndexedDb", () => {
  const fixedTimestamp = () => "2026-12-08T22:30:00.000Z";

  test("captures every note by its original key and complete value in one transaction", async () => {
    const active = {
      id: "active-note",
      title: "Active",
      category_path: ["Work", "Projects", "Deep"],
      custom: { preserved: true },
    };
    const archived = {
      id: "archived-note",
      title: "Archived",
      archived_at: "2026-11-01T00:00:00.000Z",
      unknown_field: ["retain", 7],
    };
    const trashed = {
      id: "trashed-note",
      title: "Trashed",
      deleted_at: "2026-11-02T00:00:00.000Z",
    };
    const settings = {
      category_tree: { Work: { legacy_id: "legacy-work" } },
      unrelated_preference: { keep: "exactly" },
    };
    const hierarchy = {
      nodes: [{ id: "node-1" }],
      trash: [{ id: "trashed-node" }],
      note_associations: { "active-note": "node-1" },
      metadata: { revision: 4 },
    };
    const { db, records, transactionCalls } = makeIndexedDb({
      notes: [
        ["active-note", active],
        ["archived-note", archived],
        ["trashed-note", trashed],
      ],
      settings: [["app_settings", settings]],
      hierarchy: [["hierarchy_data", hierarchy]],
    });

    const result = await captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op-1",
      snapshotId: "snapshot-1",
      createdAt: fixedTimestamp,
    });

    expect(db.transaction).toHaveBeenCalledWith(
      ["notes", "settings", "hierarchy", "metadata"],
      "readwrite"
    );
    expect(transactionCalls).toHaveLength(1);
    expect(result).toMatchObject({
      snapshot_id: "snapshot-1",
      operation_id: "migration-op-1",
      storage_key: "migration_snapshot:snapshot-1",
      note_count: 3,
      status: "READY",
    });

    const snapshot = records.metadata.get("migration_snapshot:snapshot-1");
    expect(snapshot.stores.notes).toEqual([
      { key: "active-note", value: active },
      { key: "archived-note", value: archived },
      { key: "trashed-note", value: trashed },
    ]);
    expect(snapshot.stores.settings).toEqual({ present: true, value: settings });
    expect(snapshot.stores.hierarchy).toEqual({ present: true, value: hierarchy });
    expect(snapshot.record_counts).toEqual({
      notes: 3,
      settings: 1,
      hierarchy: 1,
    });

    const digestPayload = { ...snapshot };
    delete digestPayload.payload_sha256;
    expect(snapshot.payload_sha256).toBe(
      computeMigrationSnapshotDigestSync(digestPayload)
    );
    expect(result.payload_sha256).toBe(snapshot.payload_sha256);
  });

  test("distinguishes a present null settings record from an absent hierarchy record", async () => {
    const { db, records } = makeIndexedDb({
      settings: [["app_settings", null]],
    });

    await captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op-null",
      snapshotId: "snapshot-null",
      createdAt: fixedTimestamp,
    });

    const snapshot = records.metadata.get("migration_snapshot:snapshot-null");
    expect(snapshot.stores.settings).toEqual({ present: true, value: null });
    expect(snapshot.stores.hierarchy).toEqual({ present: false });
    expect(snapshot.record_counts).toEqual({
      notes: 0,
      settings: 1,
      hierarchy: 0,
    });
  });

  test("refuses to overwrite an existing snapshot key", async () => {
    const originalSnapshot = { immutable: true };
    const { db, records } = makeIndexedDb({
      metadata: [["migration_snapshot:already-used", originalSnapshot]],
    });

    await expect(captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op-duplicate",
      snapshotId: "already-used",
      createdAt: fixedTimestamp,
    })).rejects.toThrow();

    expect(records.metadata.get("migration_snapshot:already-used")).toBe(
      originalSnapshot
    );
  });

  test("aborts the transaction when the metadata snapshot write fails", async () => {
    const { db, records, transactionCalls } = makeIndexedDb({ failAdd: true });

    await expect(captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op-write-failure",
      snapshotId: "snapshot-write-failure",
      createdAt: fixedTimestamp,
    })).rejects.toThrow();

    expect(transactionCalls[0].transaction.aborted).toBe(true);
    expect(records.metadata.has("migration_snapshot:snapshot-write-failure")).toBe(false);
  });

  test("aborts when note enumeration fails", async () => {
    const { db, records, transactionCalls } = makeIndexedDb({
      notes: [["note-1", { id: "note-1" }]],
      failCursor: true,
    });

    await expect(captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op-cursor-failure",
      snapshotId: "snapshot-cursor-failure",
      createdAt: fixedTimestamp,
    })).rejects.toThrow();

    expect(transactionCalls[0].transaction.aborted).toBe(true);
    expect(records.metadata.size).toBe(0);
  });

  test("fails closed for unsupported note values without writing a snapshot", async () => {
    const { db, records, transactionCalls } = makeIndexedDb({
      notes: [["note-unsupported", { id: "note-unsupported", unsafe: BigInt(1) }]],
    });

    await expect(captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op-unsupported",
      snapshotId: "snapshot-unsupported",
      createdAt: fixedTimestamp,
    })).rejects.toThrow();

    expect(transactionCalls[0].transaction.aborted).toBe(true);
    expect(records.metadata.size).toBe(0);
  });

  test("rejects missing identifiers and unavailable IndexedDB before opening a transaction", async () => {
    const { db } = makeIndexedDb();

    await expect(captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "",
      snapshotId: "snapshot-invalid",
    })).rejects.toThrow(/operation ID/i);
    await expect(captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "migration-op",
      snapshotId: "",
    })).rejects.toThrow(/snapshot ID/i);

    await expect(captureMigrationSnapshotInIndexedDb({
      db: { transaction: jest.fn(), objectStoreNames: { contains: () => false } },
      operationId: "migration-op",
      snapshotId: "snapshot-no-idb",
    })).rejects.toMatchObject({
      code: "MIGRATION_SNAPSHOT_INDEXEDDB_UNAVAILABLE",
    });

    expect(db.transaction).not.toHaveBeenCalled();
  });
});
