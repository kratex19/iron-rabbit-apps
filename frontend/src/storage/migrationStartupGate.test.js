import {
  getMigrationRecoveryCapabilityContext,
  inspectMigrationStartupGateInIndexedDb,
  revalidateMigrationRecoveryCapabilityInTransaction,
  MIGRATION_OPERATION_ACTIVE_KEY,
  MIGRATION_OPERATION_EVENT_KEY_PREFIX,
  MIGRATION_OPERATION_KEY_PREFIX,
  MIGRATION_STARTUP_GATE_OUTCOMES as OUTCOMES,
} from "./migrationStartupGate";
import {
  MIGRATION_OPERATION_EVENT_SCHEMA,
  MIGRATION_OPERATION_EVENT_VERSION,
  MIGRATION_OPERATION_SCHEMA,
  MIGRATION_OPERATION_STATES as STATES,
  MIGRATION_OPERATION_VERSION,
} from "../hierarchy/migrationOperationJournalSchema";
import {
  buildMigrationExpectedStateManifest,
} from "../hierarchy/migrationExpectedStateSchema";
import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  MIGRATION_SNAPSHOT_SCHEMA,
  MIGRATION_SNAPSHOT_VERSION,
} from "../hierarchy/migrationSnapshotSchema";

const CREATED = "2026-12-08T22:00:00.000Z";
const WRITING_AT = "2026-12-08T22:01:00.000Z";
const RECOVERY_AT = "2026-12-08T22:02:00.000Z";
const OPERATION_ID = "gate-operation-1";
const SNAPSHOT_ID = "gate-snapshot-1";
const OWNER_ID = "gate-owner-1";
const NOTE = { id: "note-1", title: "Preserve me" };
const SETTINGS = { category_tree: { Work: {} } };

function makeSnapshot() {
  const snapshot = {
    schema: MIGRATION_SNAPSHOT_SCHEMA,
    version: MIGRATION_SNAPSHOT_VERSION,
    snapshot_id: SNAPSHOT_ID,
    operation_id: OPERATION_ID,
    created_at: CREATED,
    status: MIGRATION_SNAPSHOT_READY,
    note_count: 1,
    record_counts: { notes: 1, settings: 1, hierarchy: 0 },
    stores: {
      notes: [{ key: "note-1", value: NOTE }],
      settings: { present: true, value: SETTINGS },
      hierarchy: { present: false },
    },
    payload_sha256: "",
  };
  const payload = { ...snapshot };
  delete payload.payload_sha256;
  snapshot.payload_sha256 = computeMigrationSnapshotDigestSync(payload);
  return snapshot;
}

function makeEvent(sequence, fromState, toState, occurredAt, eventType) {
  return {
    schema: MIGRATION_OPERATION_EVENT_SCHEMA,
    version: MIGRATION_OPERATION_EVENT_VERSION,
    operation_id: OPERATION_ID,
    sequence,
    from_state: fromState,
    to_state: toState,
    event_type: eventType,
    occurred_at: occurredAt,
    owner_id: OWNER_ID,
    details: null,
  };
}

function makePreparedMetadata({ includePointer = true, tamperSnapshot = false } = {}) {
  const snapshot = makeSnapshot();
  if (tamperSnapshot) snapshot.stores.notes[0].value.title = "Tampered";
  const operation = {
    schema: MIGRATION_OPERATION_SCHEMA,
    version: MIGRATION_OPERATION_VERSION,
    operation_id: OPERATION_ID,
    migration_kind: "legacy-category-tree",
    snapshot_id: SNAPSHOT_ID,
    snapshot_storage_key: "migration_snapshot:" + SNAPSHOT_ID,
    state: STATES.PREPARED,
    created_at: CREATED,
    updated_at: CREATED,
    terminal_at: null,
    writes_started: false,
    sequence: 1,
    owner_id: OWNER_ID,
    migration_version: "test-v1",
    expected_state: null,
    failure: null,
  };
  const entries = [
    ["migration_snapshot:" + SNAPSHOT_ID, snapshot],
    [MIGRATION_OPERATION_KEY_PREFIX + OPERATION_ID, operation],
    [MIGRATION_OPERATION_EVENT_KEY_PREFIX + OPERATION_ID + ":1",
      makeEvent(1, null, STATES.PREPARED, CREATED, "PREPARED")],
  ];
  if (includePointer) {
    entries.push([MIGRATION_OPERATION_ACTIVE_KEY, {
      schema: "iron-rabbit-migration-operation-active",
      version: 1,
      operation_id: OPERATION_ID,
      operation_storage_key: MIGRATION_OPERATION_KEY_PREFIX + OPERATION_ID,
      sequence: 1,
      updated_at: CREATED,
    }]);
  }
  return entries;
}

function makeRecoveryMetadata({ longJournal = false } = {}) {
  const snapshot = makeSnapshot();
  const expectedState = buildMigrationExpectedStateManifest({
    notes: [{ key: "note-1", value: NOTE }],
    settings: { present: true, value: SETTINGS },
    hierarchy: { present: false },
    revision: 0,
    capturedAt: RECOVERY_AT,
  });
  const operation = {
    schema: MIGRATION_OPERATION_SCHEMA,
    version: MIGRATION_OPERATION_VERSION,
    operation_id: OPERATION_ID,
    migration_kind: "legacy-category-tree",
    snapshot_id: SNAPSHOT_ID,
    snapshot_storage_key: "migration_snapshot:" + SNAPSHOT_ID,
    state: STATES.RECOVERY_REQUIRED,
    created_at: CREATED,
    updated_at: longJournal ? new Date(Date.parse(RECOVERY_AT) + 8 * 60000).toISOString() : RECOVERY_AT,
    terminal_at: null,
    writes_started: true,
    sequence: longJournal ? 11 : 3,
    owner_id: OWNER_ID,
    migration_version: "test-v1",
    expected_state: expectedState,
    failure: null,
  };
  const events = longJournal
    ? [
      makeEvent(1, null, STATES.PREPARED, CREATED, "PREPARED"),
      makeEvent(2, STATES.PREPARED, STATES.WRITING, WRITING_AT, "WRITE_STARTED"),
      ...Array.from({ length: 8 }, (_, index) => makeEvent(
        index + 3,
        STATES.WRITING,
        STATES.WRITING,
        new Date(Date.parse(WRITING_AT) + (index + 1) * 60000).toISOString(),
        "MIGRATION_PROGRESS"
      )),
      makeEvent(11, STATES.WRITING, STATES.RECOVERY_REQUIRED,
        new Date(Date.parse(RECOVERY_AT) + 8 * 60000).toISOString(),
        "RECOVERY_REQUIRED"),
    ]
    : [
      makeEvent(1, null, STATES.PREPARED, CREATED, "PREPARED"),
      makeEvent(2, STATES.PREPARED, STATES.WRITING, WRITING_AT, "WRITE_STARTED"),
      makeEvent(3, STATES.WRITING, STATES.RECOVERY_REQUIRED, RECOVERY_AT, "RECOVERY_REQUIRED"),
    ];
  const pointer = {
    schema: "iron-rabbit-migration-operation-active",
    version: 1,
    operation_id: OPERATION_ID,
    operation_storage_key: MIGRATION_OPERATION_KEY_PREFIX + OPERATION_ID,
    sequence: longJournal ? 11 : 3,
    updated_at: longJournal
      ? new Date(Date.parse(RECOVERY_AT) + 8 * 60000).toISOString()
      : RECOVERY_AT,
  };
  return [
    ["migration_snapshot:" + SNAPSHOT_ID, snapshot],
    [MIGRATION_OPERATION_KEY_PREFIX + OPERATION_ID, operation],
    ...events.map(event => [
      MIGRATION_OPERATION_EVENT_KEY_PREFIX + OPERATION_ID + ":" + event.sequence,
      event,
    ]),
    [MIGRATION_OPERATION_ACTIVE_KEY, pointer],
  ];
}

function makeDatabase(initialEntries = [], { allowReadWrite = false } = {}) {
  const records = new Map(initialEntries);
  const storeNames = ["notes", "settings", "hierarchy", "metadata"];
  const db = {
    objectStoreNames: { contains: name => storeNames.includes(name) },
    transaction: jest.fn((names, mode) => {
      if (mode !== "readonly" && !(allowReadWrite && mode === "readwrite")) {
        throw new Error("Unexpected transaction mode: " + mode);
      }
      const transaction = {
        mode,
        objectStoreNames: { contains: name => storeNames.includes(name) },
        error: null,
        abort: jest.fn(() => transaction.onabort?.()),
        objectStore: name => {
          if (name !== "metadata") throw new Error("Unexpected object store: " + name);
          return {
            get: key => scheduleRequest(request => { request.result = records.get(key); }),
            openCursor: () => {
              const request = {};
              const entries = Array.from(records.entries()).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
              let index = 0;
              schedule(() => step());
              function step() {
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
              }
              return request;
            },
          };
        },
      };
      let pending = 0;
      let completionScheduled = false;
      function schedule(callback) {
        pending += 1;
        queueMicrotask(() => {
          callback();
          pending -= 1;
          maybeComplete();
        });
      }
      function scheduleRequest(apply) {
        const request = {};
        schedule(() => {
          apply(request);
          request.onsuccess?.();
        });
        return request;
      }
      function maybeComplete() {
        if (pending !== 0 || completionScheduled) return;
        completionScheduled = true;
        queueMicrotask(() => {
          completionScheduled = false;
          if (pending === 0) transaction.oncomplete?.();
        });
      }
      return transaction;
    }),
  };
  return db;
}

describe("read-only migration startup gate", () => {
  test("allows normal startup when no migration journal exists", async () => {
    const db = makeDatabase();
    const result = await inspectMigrationStartupGateInIndexedDb({ db });
    expect(result.outcome).toBe(OUTCOMES.ALLOW_NORMAL_STARTUP);
    expect(db.transaction).toHaveBeenCalledWith(["metadata"], "readonly");
  });

  test("holds startup for a valid PREPARED operation until it is safely cancelled", async () => {
    const result = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(makePreparedMetadata()),
    });
    expect(result.outcome).toBe(OUTCOMES.PREPARED_REQUIRES_CANCELLATION);
    expect(result.operation_id).toBe(OPERATION_ID);
  });

  test("fails closed when a nonterminal operation has lost its active pointer", async () => {
    const result = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(makePreparedMetadata({ includePointer: false })),
    });
    expect(result.outcome).toBe(OUTCOMES.INVALID_JOURNAL);
  });

  test("rejects a snapshot whose stored payload no longer matches its digest", async () => {
    const result = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(makePreparedMetadata({ tamperSnapshot: true })),
    });
    expect(result.outcome).toBe(OUTCOMES.INVALID_SNAPSHOT);
  });

  test("validates journal sequences above nine despite lexicographic IndexedDB key ordering", async () => {
    const result = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(makeRecoveryMetadata({ longJournal: true })),
    });
    expect(result.outcome).toBe(OUTCOMES.RECOVERY_REQUIRED);
    expect(result.sequence).toBe(11);
  });

  test("issues an opaque operation-specific recovery capability only after validation", async () => {
    const result = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(makeRecoveryMetadata()),
    });
    expect(result.outcome).toBe(OUTCOMES.RECOVERY_REQUIRED);
    expect(getMigrationRecoveryCapabilityContext(result.capability)).toEqual({
      operation_id: OPERATION_ID,
      sequence: 3,
      snapshot_id: SNAPSHOT_ID,
      state: STATES.RECOVERY_REQUIRED,
    });
    expect(getMigrationRecoveryCapabilityContext({})).toBeNull();
  });

  test("revalidates a gate-issued capability inside the caller's read/write transaction", async () => {
    const entries = makeRecoveryMetadata();
    const gateResult = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(entries),
    });
    const db = makeDatabase(entries, { allowReadWrite: true });
    const transaction = db.transaction(
      ["notes", "settings", "hierarchy", "metadata"],
      "readwrite"
    );
    const completed = new Promise(resolve => { transaction.oncomplete = resolve; });
    const authorized = jest.fn();
    const rejected = jest.fn();

    revalidateMigrationRecoveryCapabilityInTransaction({
      transaction,
      capability: gateResult.capability,
      onAuthorized: authorized,
      onRejected: rejected,
    });
    await completed;

    expect(authorized).toHaveBeenCalledTimes(1);
    expect(authorized.mock.calls[0][0].transaction).toBe(transaction);
    expect(authorized.mock.calls[0][0].operation.operation_id).toBe(OPERATION_ID);
    expect(authorized.mock.calls[0][0].snapshot.snapshot_id).toBe(SNAPSHOT_ID);
    expect(rejected).not.toHaveBeenCalled();
  });

  test("rejects a stale capability when the active pointer changes before the write transaction", async () => {
    const entries = makeRecoveryMetadata();
    const gateResult = await inspectMigrationStartupGateInIndexedDb({
      db: makeDatabase(entries),
    });
    const changedEntries = entries.map(([key, value]) => {
      if (key !== MIGRATION_OPERATION_ACTIVE_KEY) return [key, value];
      return [key, { ...value, sequence: value.sequence + 1 }];
    });
    const db = makeDatabase(changedEntries, { allowReadWrite: true });
    const transaction = db.transaction(
      ["notes", "settings", "hierarchy", "metadata"],
      "readwrite"
    );
    const aborted = new Promise(resolve => { transaction.onabort = resolve; });
    const authorized = jest.fn();
    const rejected = jest.fn();

    revalidateMigrationRecoveryCapabilityInTransaction({
      transaction,
      capability: gateResult.capability,
      onAuthorized: authorized,
      onRejected: rejected,
    });
    await aborted;

    expect(authorized).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledTimes(1);
    expect(transaction.abort).toHaveBeenCalledTimes(1);
  });
});
