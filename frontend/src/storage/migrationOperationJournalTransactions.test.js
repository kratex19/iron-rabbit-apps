import {
  cancelPreparedMigrationOperationInIndexedDb,
  MIGRATION_OPERATION_ACTIVE_KEY,
  prepareMigrationOperationInIndexedDb,
} from "./migrationOperationJournalTransactions";
import {
  MIGRATION_OPERATION_EVENT_SCHEMA,
  MIGRATION_OPERATION_SCHEMA,
  MIGRATION_OPERATION_STATES as STATES,
} from "../hierarchy/migrationOperationJournalSchema";
import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  MIGRATION_SNAPSHOT_SCHEMA,
  MIGRATION_SNAPSHOT_VERSION,
} from "../hierarchy/migrationSnapshotSchema";

const timestamp = "2026-12-08T22:00:00.000Z";
const laterTimestamp = "2026-12-08T22:01:00.000Z";

function makeSnapshot(overrides = {}) {
  const snapshot = {
    schema: MIGRATION_SNAPSHOT_SCHEMA,
    version: MIGRATION_SNAPSHOT_VERSION,
    snapshot_id: "snapshot-1",
    operation_id: "operation-1",
    created_at: timestamp,
    status: MIGRATION_SNAPSHOT_READY,
    note_count: 1,
    record_counts: { notes: 1, settings: 1, hierarchy: 0 },
    stores: {
      notes: [{ key: "note-1", value: { id: "note-1", title: "Keep me" } }],
      settings: { present: true, value: { category_tree: { Work: {} } } },
      hierarchy: { present: false },
    },
    payload_sha256: "",
    ...overrides,
  };
  const digestPayload = { ...snapshot };
  delete digestPayload.payload_sha256;
  snapshot.payload_sha256 = computeMigrationSnapshotDigestSync(digestPayload);
  return snapshot;
}

function createIndexedDbHarness(initialMetadata = []) {
  const committed = new Map(initialMetadata);
  const transactions = [];

  const db = {
    objectStoreNames: { contains: name => name === "metadata" },
    transaction: jest.fn((storeNames, mode) => {
      const working = new Map(committed);
      let pending = 0;
      let completionScheduled = false;
      let aborted = false;
      let completed = false;
      let abortScheduled = false;

      const transaction = {
        error: null,
        storeNames,
        mode,
        abort: jest.fn(() => {
          if (aborted || completed) return;
          aborted = true;
          abortScheduled = true;
          queueMicrotask(() => {
            if (!transaction.onabort) return;
            transaction.onabort();
          });
        }),
        objectStore: jest.fn(name => {
          if (name !== "metadata") throw new Error("Unexpected object store: " + name);
          return {
            get: key => scheduleRequest(request => {
              request.result = working.get(key);
            }),
            add: (value, key) => scheduleRequest(request => {
              if (working.has(key)) {
                const error = new Error("Key already exists: " + key);
                error.name = "ConstraintError";
                request.error = error;
                transaction.error = error;
                request.onerror?.();
                transaction.abort();
                return;
              }
              working.set(key, value);
              request.result = key;
            }),
            put: (value, key) => scheduleRequest(request => {
              working.set(key, value);
              request.result = key;
            }),
            delete: key => scheduleRequest(request => {
              working.delete(key);
              request.result = undefined;
            }),
            openCursor: () => {
              const request = {};
              const entries = Array.from(working.entries());
              let index = 0;
              schedule(() => {
                const step = () => {
                  if (aborted) return;
                  if (index >= entries.length) {
                    request.result = null;
                    request.onsuccess?.();
                    return;
                  }
                  const [key, value] = entries[index];
                  request.result = {
                    primaryKey: key,
                    key,
                    value,
                    continue: () => {
                      index += 1;
                      schedule(step);
                    },
                  };
                  request.onsuccess?.();
                };
                step();
              });
              return request;
            },
          };
        }),
      };

      function schedule(callback) {
        pending += 1;
        queueMicrotask(() => {
          if (!aborted) callback();
          pending -= 1;
          maybeComplete();
        });
      }

      function scheduleRequest(apply) {
        const request = {};
        schedule(() => {
          apply(request);
          if (!request.error) request.onsuccess?.();
        });
        return request;
      }

      function maybeComplete() {
        if (aborted || pending !== 0 || completionScheduled || completed) return;
        completionScheduled = true;
        queueMicrotask(() => {
          completionScheduled = false;
          if (aborted || pending !== 0 || completed) return;
          completed = true;
          committed.clear();
          working.forEach((value, key) => committed.set(key, value));
          transaction.oncomplete?.();
        });
      }

      transactions.push(transaction);
      return transaction;
    }),
  };

  return { db, records: committed, transactions };
}

function prepare(harness, overrides = {}) {
  return prepareMigrationOperationInIndexedDb({
    db: harness.db,
    operationId: "operation-1",
    migrationKind: "legacy-category-tree",
    snapshotId: "snapshot-1",
    migrationVersion: "v1",
    ownerId: "tab-a",
    now: () => timestamp,
    ...overrides,
  });
}

describe("atomic migration operation journal transactions", () => {
  test("creates PREPARED, its first event, and the active pointer atomically", async () => {
    const snapshot = makeSnapshot();
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", snapshot],
    ]);

    const result = await prepare(harness);

    expect(harness.transactions).toHaveLength(1);
    expect(harness.transactions[0].storeNames).toEqual(["metadata"]);
    expect(harness.transactions[0].mode).toBe("readwrite");
    expect(result).toEqual({
      status: STATES.PREPARED,
      operation_id: "operation-1",
      snapshot_id: "snapshot-1",
      snapshot_storage_key: "migration_snapshot:snapshot-1",
      sequence: 1,
    });

    const operation = harness.records.get("migration_operation:operation-1");
    const event = harness.records.get("migration_operation_event:operation-1:1");
    const pointer = harness.records.get(MIGRATION_OPERATION_ACTIVE_KEY);
    expect(operation).toMatchObject({
      schema: MIGRATION_OPERATION_SCHEMA,
      state: STATES.PREPARED,
      writes_started: false,
      sequence: 1,
      expected_state: null,
    });
    expect(event).toMatchObject({
      schema: MIGRATION_OPERATION_EVENT_SCHEMA,
      from_state: null,
      to_state: STATES.PREPARED,
      sequence: 1,
      owner_id: "tab-a",
    });
    expect(pointer).toMatchObject({
      operation_id: "operation-1",
      operation_storage_key: "migration_operation:operation-1",
      sequence: 1,
    });
    expect(harness.records.get("migration_snapshot:snapshot-1")).toEqual(snapshot);
  });

  test("rejects a missing snapshot without writing journal records", async () => {
    const harness = createIndexedDbHarness();
    await expect(prepare(harness)).rejects.toMatchObject({ code: "INVALID_SNAPSHOT" });
    expect(harness.records.size).toBe(0);
  });

  test("rejects a digest-tampered snapshot without writing journal records", async () => {
    const snapshot = makeSnapshot();
    snapshot.stores.notes[0].value.title = "Tampered";
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", snapshot],
    ]);

    await expect(prepare(harness)).rejects.toMatchObject({ code: "INVALID_SNAPSHOT" });
    expect(harness.records.size).toBe(1);
    expect(harness.records.has("migration_operation:operation-1")).toBe(false);
  });

  test("rejects a snapshot owned by a different operation", async () => {
    const snapshot = makeSnapshot({ operation_id: "another-operation" });
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", snapshot],
    ]);

    await expect(prepare(harness)).rejects.toMatchObject({ code: "INVALID_SNAPSHOT" });
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(false);
  });

  test("blocks preparation when an active pointer already exists", async () => {
    const pointer = {
      schema: "iron-rabbit-migration-operation-active",
      version: 1,
      operation_id: "existing-operation",
      operation_storage_key: "migration_operation:existing-operation",
      sequence: 1,
      updated_at: timestamp,
    };
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
      [MIGRATION_OPERATION_ACTIVE_KEY, pointer],
    ]);

    await expect(prepare(harness)).rejects.toMatchObject({
      code: "OPERATION_ALREADY_ACTIVE",
    });
    expect(harness.records.get(MIGRATION_OPERATION_ACTIVE_KEY)).toEqual(pointer);
  });

  test("blocks preparation when an orphaned nonterminal operation exists", async () => {
    const orphan = {
      schema: MIGRATION_OPERATION_SCHEMA,
      version: 1,
      operation_id: "orphan",
      migration_kind: "legacy-category-tree",
      snapshot_id: "orphan-snapshot",
      snapshot_storage_key: "migration_snapshot:orphan-snapshot",
      state: STATES.PREPARED,
      created_at: timestamp,
      updated_at: timestamp,
      terminal_at: null,
      writes_started: false,
      sequence: 1,
      owner_id: "tab-old",
      migration_version: "v1",
      expected_state: null,
      failure: null,
    };
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
      ["migration_operation:orphan", orphan],
    ]);

    await expect(prepare(harness)).rejects.toMatchObject({
      code: "OPERATION_ALREADY_ACTIVE",
    });
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(false);
  });

  test("blocks preparation when an existing operation record is malformed", async () => {
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
      ["migration_operation:broken", { state: "UNKNOWN" }],
    ]);

    await expect(prepare(harness)).rejects.toMatchObject({ code: "INVALID_JOURNAL" });
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(false);
  });

  test("does not overwrite a previous terminal operation with the same ID", async () => {
    const terminal = {
      schema: MIGRATION_OPERATION_SCHEMA,
      version: 1,
      operation_id: "operation-1",
      migration_kind: "legacy-category-tree",
      snapshot_id: "old-snapshot",
      snapshot_storage_key: "migration_snapshot:old-snapshot",
      state: STATES.CANCELLED,
      created_at: timestamp,
      updated_at: laterTimestamp,
      terminal_at: laterTimestamp,
      writes_started: false,
      sequence: 2,
      owner_id: "tab-a",
      migration_version: "v1",
      expected_state: null,
      failure: null,
    };
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
      ["migration_operation:operation-1", terminal],
    ]);

    await expect(prepare(harness)).rejects.toThrow();
    expect(harness.records.get("migration_operation:operation-1")).toEqual(terminal);
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(false);
  });

  test("cancels PREPARED atomically, appends event 2, and removes the active pointer", async () => {
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
    ]);
    await prepare(harness);

    const originalEvent = harness.records.get("migration_operation_event:operation-1:1");
    const result = await cancelPreparedMigrationOperationInIndexedDb({
      db: harness.db,
      operationId: "operation-1",
      ownerId: "tab-a",
      now: () => laterTimestamp,
    });

    expect(result).toEqual({
      status: STATES.CANCELLED,
      operation_id: "operation-1",
      sequence: 2,
    });
    expect(harness.records.get("migration_operation:operation-1")).toMatchObject({
      state: STATES.CANCELLED,
      writes_started: false,
      sequence: 2,
      terminal_at: laterTimestamp,
    });
    expect(harness.records.get("migration_operation_event:operation-1:1")).toEqual(originalEvent);
    expect(harness.records.get("migration_operation_event:operation-1:2")).toMatchObject({
      from_state: STATES.PREPARED,
      to_state: STATES.CANCELLED,
      sequence: 2,
      owner_id: "tab-a",
    });
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(false);
    expect(harness.records.has("migration_snapshot:snapshot-1")).toBe(true);
  });

  test("refuses cancellation from a different owner", async () => {
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
    ]);
    await prepare(harness);

    await expect(cancelPreparedMigrationOperationInIndexedDb({
      db: harness.db,
      operationId: "operation-1",
      ownerId: "another-tab",
      now: () => laterTimestamp,
    })).rejects.toMatchObject({ code: "INVALID_JOURNAL" });

    expect(harness.records.get("migration_operation:operation-1").state).toBe(STATES.PREPARED);
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(true);
    expect(harness.records.has("migration_operation_event:operation-1:2")).toBe(false);
  });

  test("refuses cancellation when the initial append-only event is missing", async () => {
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
    ]);
    await prepare(harness);
    harness.records.delete("migration_operation_event:operation-1:1");

    await expect(cancelPreparedMigrationOperationInIndexedDb({
      db: harness.db,
      operationId: "operation-1",
      ownerId: "tab-a",
      now: () => laterTimestamp,
    })).rejects.toMatchObject({ code: "INVALID_JOURNAL" });

    expect(harness.records.get("migration_operation:operation-1").state).toBe(STATES.PREPARED);
    expect(harness.records.has(MIGRATION_OPERATION_ACTIVE_KEY)).toBe(true);
  });

  test("rejects cancellation after writes have started", async () => {
    const harness = createIndexedDbHarness([
      ["migration_snapshot:snapshot-1", makeSnapshot()],
    ]);
    await prepare(harness);
    const operation = harness.records.get("migration_operation:operation-1");
    harness.records.set("migration_operation:operation-1", {
      ...operation,
      state: STATES.WRITING,
      writes_started: true,
      sequence: 2,
      updated_at: laterTimestamp,
    });

    await expect(cancelPreparedMigrationOperationInIndexedDb({
      db: harness.db,
      operationId: "operation-1",
      ownerId: "tab-a",
      now: () => "2026-12-08T22:02:00.000Z",
    })).rejects.toMatchObject({ code: "INVALID_JOURNAL" });
  });

  test("fails closed when the required metadata store is unavailable", async () => {
    const db = {
      transaction: jest.fn(),
      objectStoreNames: { contains: () => false },
    };
    await expect(prepareMigrationOperationInIndexedDb({
      db,
      operationId: "operation-1",
      migrationKind: "legacy-category-tree",
      snapshotId: "snapshot-1",
      migrationVersion: "v1",
      ownerId: "tab-a",
    })).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
  });
});
