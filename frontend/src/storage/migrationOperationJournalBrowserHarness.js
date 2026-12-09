/**
 * Real-browser verification for the migration operation journal.
 * Loaded only by the dedicated local Chromium test route.
 * Uses a separate IndexedDB database and never opens IronRabbit.
 */
import {
  cancelPreparedMigrationOperationInIndexedDb,
  prepareMigrationOperationInIndexedDb,
} from "./migrationOperationJournalTransactions";
import { rollbackMigrationOperationInIndexedDb } from "./migrationRecoveryTransaction";
import {
  inspectMigrationStartupGateInIndexedDb,
  MIGRATION_OPERATION_ACTIVE_KEY,
  MIGRATION_OPERATION_EVENT_KEY_PREFIX,
  MIGRATION_OPERATION_KEY_PREFIX,
  MIGRATION_STARTUP_GATE_OUTCOMES,
} from "./migrationStartupGate";
import { buildMigrationExpectedStateManifest } from "../hierarchy/migrationExpectedStateSchema";
import {
  MIGRATION_OPERATION_EVENT_SCHEMA,
  MIGRATION_OPERATION_EVENT_VERSION,
  MIGRATION_OPERATION_SCHEMA,
  MIGRATION_OPERATION_VERSION,
  MIGRATION_OPERATION_STATES,
} from "../hierarchy/migrationOperationJournalSchema";
import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  MIGRATION_SNAPSHOT_SCHEMA,
  MIGRATION_SNAPSHOT_VERSION,
} from "../hierarchy/migrationSnapshotSchema";

const STORE_NAMES = ["notes", "settings", "hierarchy", "metadata"];
const FIXED_TIME = "2026-12-08T22:00:00.000Z";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readOptionalRecord(store, key, onComplete, onError) {
  const valueRequest = store.get(key);
  const keyRequest = store.getKey(key);
  let valueReady = false;
  let keyReady = false;
  let value;
  let present = false;

  const finish = () => {
    if (!valueReady || !keyReady) return;
    onComplete(present ? { present: true, value } : { present: false });
  };
  valueRequest.onsuccess = () => {
    value = valueRequest.result;
    valueReady = true;
    finish();
  };
  valueRequest.onerror = () => onError(valueRequest.error);
  keyRequest.onsuccess = () => {
    present = keyRequest.result !== undefined;
    keyReady = true;
    finish();
  };
  keyRequest.onerror = () => onError(keyRequest.error);
}

function openDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      STORE_NAMES.forEach(storeName => request.result.createObjectStore(storeName));
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Journal test database open blocked: " + name));
    request.onsuccess = () => resolve(request.result);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Journal test transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Journal test transaction aborted."));
  });
}

async function seedDatabase(name) {
  const db = await openDatabase(name);
  try {
    const snapshot = {
      schema: MIGRATION_SNAPSHOT_SCHEMA,
      version: MIGRATION_SNAPSHOT_VERSION,
      snapshot_id: "browser-journal-snapshot",
      operation_id: "browser-journal-operation",
      created_at: FIXED_TIME,
      status: MIGRATION_SNAPSHOT_READY,
      note_count: 1,
      record_counts: { notes: 1, settings: 1, hierarchy: 0 },
      stores: {
        notes: [{ key: "note-1", value: { id: "note-1", title: "Browser journal fixture" } }],
        settings: { present: true, value: { category_tree: { Work: {} } } },
        hierarchy: { present: false },
      },
      payload_sha256: "",
    };
    const digestPayload = { ...snapshot };
    delete digestPayload.payload_sha256;
    snapshot.payload_sha256 = computeMigrationSnapshotDigestSync(digestPayload);

    const tx = db.transaction("metadata", "readwrite");
    tx.objectStore("metadata").add(snapshot, "migration_snapshot:" + snapshot.snapshot_id);
    await transactionDone(tx);
    return { status: "seeded", snapshot_id: snapshot.snapshot_id };
  } finally {
    db.close();
  }
}

async function prepareDatabase(name, ownerId) {
  const db = await openDatabase(name);
  try {
    return await prepareMigrationOperationInIndexedDb({
      db,
      operationId: "browser-journal-operation",
      migrationKind: "legacy-category-tree",
      snapshotId: "browser-journal-snapshot",
      migrationVersion: "browser-test-v1",
      ownerId,
      now: () => FIXED_TIME,
    });
  } finally {
    db.close();
  }
}

async function cancelDatabase(name, ownerId) {
  const db = await openDatabase(name);
  try {
    return await cancelPreparedMigrationOperationInIndexedDb({
      db,
      operationId: "browser-journal-operation",
      ownerId,
      now: () => "2026-12-08T22:01:00.000Z",
    });
  } finally {
    db.close();
  }
}

async function inspectDatabase(name) {
  const db = await openDatabase(name);
  try {
    const tx = db.transaction("metadata", "readonly");
    const done = transactionDone(tx);
    const store = tx.objectStore("metadata");
    const records = await new Promise((resolve, reject) => {
      const values = [];
      const request = store.openCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve(values);
          return;
        }
        values.push({ key: cursor.primaryKey, value: cursor.value });
        cursor.continue();
      };
      tx.onabort = () => reject(tx.error || new Error("Journal inspection aborted."));
    });
    await done;
    return records;
  } finally {
    db.close();
  }
}

async function deleteDatabase(name) {
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    let timer = null;
    request.onsuccess = () => {
      if (timer !== null) window.clearTimeout(timer);
      resolve();
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      if (timer === null) {
        timer = window.setTimeout(
          () => reject(new Error("Journal test database deletion remained blocked: " + name)),
          10000
        );
      }
    };
  });
}

const RECOVERY_WRITING_AT = "2026-12-08T22:01:00.000Z";
const RECOVERY_REQUIRED_AT = "2026-12-08T22:02:00.000Z";
const RECOVERY_NOW = "2026-12-08T22:03:00.000Z";
const RECOVERY_OPERATION_ID = "browser-recovery-operation";
const RECOVERY_SNAPSHOT_ID = "browser-recovery-snapshot";

function recoveryEvent(sequence, fromState, toState, eventType, occurredAt) {
  return {
    schema: MIGRATION_OPERATION_EVENT_SCHEMA,
    version: MIGRATION_OPERATION_EVENT_VERSION,
    operation_id: RECOVERY_OPERATION_ID,
    sequence,
    from_state: fromState,
    to_state: toState,
    event_type: eventType,
    occurred_at: occurredAt,
    owner_id: "browser-recovery-owner",
    details: null,
  };
}

async function seedRecoveryScenario(db, { conflict = false } = {}) {
  const originalNote = { id: "recovery-note", title: "Original before migration", retained: true };
  const migratedNote = { id: "recovery-note", title: "Migrated value", retained: true };
  const currentNote = conflict
    ? { id: "recovery-note", title: "Newer independent user edit", retained: true }
    : migratedNote;
  const originalSettings = { category_tree: { Original: {} }, keep: "original" };
  const migratedSettings = { category_tree: { Migrated: {} }, keep: "original" };
  const migratedHierarchy = { nodes: [{ id: "migration-node" }] };

  const snapshot = {
    schema: MIGRATION_SNAPSHOT_SCHEMA,
    version: MIGRATION_SNAPSHOT_VERSION,
    snapshot_id: RECOVERY_SNAPSHOT_ID,
    operation_id: RECOVERY_OPERATION_ID,
    created_at: FIXED_TIME,
    status: MIGRATION_SNAPSHOT_READY,
    note_count: 1,
    record_counts: { notes: 1, settings: 1, hierarchy: 0 },
    stores: {
      notes: [{ key: "recovery-note", value: originalNote }],
      settings: { present: true, value: originalSettings },
      hierarchy: { present: false },
    },
    payload_sha256: "",
  };
  const digestPayload = { ...snapshot };
  delete digestPayload.payload_sha256;
  snapshot.payload_sha256 = computeMigrationSnapshotDigestSync(digestPayload);

  const expectedState = buildMigrationExpectedStateManifest({
    notes: [{ key: "recovery-note", value: migratedNote }],
    settings: { present: true, value: migratedSettings },
    hierarchy: { present: true, value: migratedHierarchy },
    revision: 1,
    capturedAt: RECOVERY_REQUIRED_AT,
  });
  const operation = {
    schema: MIGRATION_OPERATION_SCHEMA,
    version: MIGRATION_OPERATION_VERSION,
    operation_id: RECOVERY_OPERATION_ID,
    migration_kind: "legacy-category-tree",
    snapshot_id: RECOVERY_SNAPSHOT_ID,
    snapshot_storage_key: "migration_snapshot:" + RECOVERY_SNAPSHOT_ID,
    state: MIGRATION_OPERATION_STATES.RECOVERY_REQUIRED,
    created_at: FIXED_TIME,
    updated_at: RECOVERY_REQUIRED_AT,
    terminal_at: null,
    writes_started: true,
    sequence: 3,
    owner_id: "browser-recovery-owner",
    migration_version: "browser-recovery-v1",
    expected_state: expectedState,
    failure: null,
  };
  const pointer = {
    schema: "iron-rabbit-migration-operation-active",
    version: 1,
    operation_id: RECOVERY_OPERATION_ID,
    operation_storage_key: MIGRATION_OPERATION_KEY_PREFIX + RECOVERY_OPERATION_ID,
    sequence: 3,
    updated_at: RECOVERY_REQUIRED_AT,
  };
  const transaction = db.transaction(["notes", "settings", "hierarchy", "metadata"], "readwrite");
  transaction.objectStore("notes").put(currentNote, "recovery-note");
  transaction.objectStore("settings").put(migratedSettings, "app_settings");
  transaction.objectStore("hierarchy").put(migratedHierarchy, "hierarchy_data");
  const metadata = transaction.objectStore("metadata");
  metadata.add(snapshot, "migration_snapshot:" + RECOVERY_SNAPSHOT_ID);
  metadata.add(operation, MIGRATION_OPERATION_KEY_PREFIX + RECOVERY_OPERATION_ID);
  metadata.add(recoveryEvent(1, null, MIGRATION_OPERATION_STATES.PREPARED, "PREPARED", FIXED_TIME),
    MIGRATION_OPERATION_EVENT_KEY_PREFIX + RECOVERY_OPERATION_ID + ":1");
  metadata.add(recoveryEvent(2, MIGRATION_OPERATION_STATES.PREPARED, MIGRATION_OPERATION_STATES.WRITING,
    "WRITE_STARTED", RECOVERY_WRITING_AT),
    MIGRATION_OPERATION_EVENT_KEY_PREFIX + RECOVERY_OPERATION_ID + ":2");
  metadata.add(recoveryEvent(3, MIGRATION_OPERATION_STATES.WRITING, MIGRATION_OPERATION_STATES.RECOVERY_REQUIRED,
    "RECOVERY_REQUIRED", RECOVERY_REQUIRED_AT),
    MIGRATION_OPERATION_EVENT_KEY_PREFIX + RECOVERY_OPERATION_ID + ":3");
  metadata.add(pointer, MIGRATION_OPERATION_ACTIVE_KEY);
  await transactionDone(transaction);
}

async function inspectRecoveryDatabase(db) {
  const transaction = db.transaction(["notes", "settings", "hierarchy", "metadata"], "readonly");
  const result = { notes: [], settings: { present: false }, hierarchy: { present: false }, metadata: new Map() };
  const notesRequest = transaction.objectStore("notes").openCursor();
  notesRequest.onsuccess = () => {
    const cursor = notesRequest.result;
    if (!cursor) return;
    result.notes.push({ key: cursor.primaryKey, value: cursor.value });
    cursor.continue();
  };
  const metadataRequest = transaction.objectStore("metadata").openCursor();
  metadataRequest.onsuccess = () => {
    const cursor = metadataRequest.result;
    if (!cursor) return;
    result.metadata.set(cursor.primaryKey, cursor.value);
    cursor.continue();
  };
  readOptionalRecord(
    transaction.objectStore("settings"),
    "app_settings",
    entry => { result.settings = entry; },
    error => { try { transaction.abort(); } catch { /* already closed */ } throw error; }
  );
  readOptionalRecord(
    transaction.objectStore("hierarchy"),
    "hierarchy_data",
    entry => { result.hierarchy = entry; },
    error => { try { transaction.abort(); } catch { /* already closed */ } throw error; }
  );
  await transactionDone(transaction);
  return result;
}

async function runRecoveryCase({ conflict = false } = {}) {
  const name = "IronRabbitMigrationRecoveryBrowserTest_" +
    (conflict ? "conflict_" : "rollback_") + crypto.randomUUID().replace(/-/g, "");
  const db = await openDatabase(name);
  try {
    await seedRecoveryScenario(db, { conflict });
    const gate = await inspectMigrationStartupGateInIndexedDb({ db });
    assert(
      gate.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.RECOVERY_REQUIRED,
      "The recovery fixture must receive a validated recovery capability: " + gate.outcome
    );

    const recovery = await rollbackMigrationOperationInIndexedDb({
      db,
      capability: gate.capability,
      now: () => RECOVERY_NOW,
    });
    const final = await inspectRecoveryDatabase(db);
    const operation = final.metadata.get(MIGRATION_OPERATION_KEY_PREFIX + RECOVERY_OPERATION_ID);
    const snapshot = final.metadata.get("migration_snapshot:" + RECOVERY_SNAPSHOT_ID);
    const finalEvent = final.metadata.get(
      MIGRATION_OPERATION_EVENT_KEY_PREFIX + RECOVERY_OPERATION_ID + ":4"
    );

    assert(snapshot?.status === MIGRATION_SNAPSHOT_READY, "Recovery must retain the immutable snapshot.");
    if (conflict) {
      assert(recovery.status === MIGRATION_OPERATION_STATES.CONFLICT, "Independent edit must produce CONFLICT.");
      assert(operation?.state === MIGRATION_OPERATION_STATES.CONFLICT, "Conflict state must be durable.");
      assert(final.notes[0]?.value.title === "Newer independent user edit",
        "Conflict handling must preserve the newer user edit.");
      assert(final.metadata.has(MIGRATION_OPERATION_ACTIVE_KEY),
        "Conflict must keep the active pointer so startup remains gated.");
      assert(finalEvent?.to_state === MIGRATION_OPERATION_STATES.CONFLICT,
        "Conflict event must be append-only and durable.");
      const gateAfterConflict = await inspectMigrationStartupGateInIndexedDb({ db });
      assert(gateAfterConflict.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.RECOVERY_CONFLICT,
        "The startup gate must continue to report RECOVERY_CONFLICT.");
      return { status: "passed", outcome: "CONFLICT", userEditPreserved: true, startupStillGated: true };
    }

    assert(recovery.status === MIGRATION_OPERATION_STATES.ROLLED_BACK, "Matching expected state must roll back.");
    assert(operation?.state === MIGRATION_OPERATION_STATES.ROLLED_BACK, "ROLLED_BACK state must be durable.");
    assert(final.notes.length === 1 && final.notes[0].value.title === "Original before migration",
      "Rollback must restore the exact original note.");
    assert(final.settings.present && final.settings.value.keep === "original" &&
      final.settings.value.category_tree.Original,
      "Rollback must restore the original settings record.");
    assert(!final.hierarchy.present, "Rollback must restore hierarchy-record absence.");
    assert(!final.metadata.has(MIGRATION_OPERATION_ACTIVE_KEY),
      "Successful rollback must remove the active pointer.");
    assert(finalEvent?.to_state === MIGRATION_OPERATION_STATES.ROLLED_BACK,
      "Rollback event must be durable.");
    assert(final.metadata.has("migration_snapshot:" + RECOVERY_SNAPSHOT_ID),
      "Rollback must retain the immutable snapshot.");
    const gateAfterRollback = await inspectMigrationStartupGateInIndexedDb({ db });
    assert(gateAfterRollback.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.ALLOW_NORMAL_STARTUP,
      "A verified rollback must release the startup gate.");
    return { status: "passed", outcome: "ROLLED_BACK", restoredNoteCount: recovery.restored_note_count };
  } finally {
    db.close();
    await deleteDatabase(name);
  }
}

async function runRecoveryBrowserTests() {
  const rollback = await runRecoveryCase();
  const conflict = await runRecoveryCase({ conflict: true });
  return { status: "passed", rollback, conflict };
}

async function runTwoTabRaceTest() {
  const name = "IronRabbitMigrationJournalBrowserTest_" + crypto.randomUUID().replace(/-/g, "");
  try {
    await seedDatabase(name);

    const contenders = await Promise.allSettled([
      prepareDatabase(name, "browser-tab-a"),
      prepareDatabase(name, "browser-tab-b"),
    ]);
    const successes = contenders.filter(result => result.status === "fulfilled");
    const failures = contenders.filter(result => result.status === "rejected");

    assert(successes.length === 1, "Exactly one concurrent tab must prepare the operation.");
    assert(failures.length === 1, "The losing concurrent tab must be rejected.");
    assert(
      failures[0].reason?.code === "OPERATION_ALREADY_ACTIVE",
      "The losing tab must receive OPERATION_ALREADY_ACTIVE, not an unrelated error."
    );

    const winningOwner = contenders[0].status === "fulfilled" ? "browser-tab-a" : "browser-tab-b";
    const recordsAfterRace = await inspectDatabase(name);
    const mapAfterRace = new Map(recordsAfterRace.map(record => [record.key, record.value]));
    const operation = mapAfterRace.get("migration_operation:browser-journal-operation");
    const pointer = mapAfterRace.get("migration_operation:active");
    const firstEvent = mapAfterRace.get("migration_operation_event:browser-journal-operation:1");
    const snapshot = mapAfterRace.get("migration_snapshot:browser-journal-snapshot");

    assert(operation?.state === "PREPARED", "The winning operation must be durably PREPARED.");
    assert(operation?.owner_id === winningOwner, "The operation owner must match the winning tab.");
    assert(pointer?.operation_id === operation.operation_id, "The active pointer must reference the winner.");
    assert(firstEvent?.to_state === "PREPARED", "The first append-only event must record PREPARED.");
    assert(snapshot?.status === "READY", "The original READY snapshot must remain intact.");

    const cancelled = await cancelDatabase(name, winningOwner);
    assert(cancelled.status === "CANCELLED", "The winning PREPARED operation must cancel safely.");

    const finalRecords = await inspectDatabase(name);
    const finalMap = new Map(finalRecords.map(record => [record.key, record.value]));
    const finalOperation = finalMap.get("migration_operation:browser-journal-operation");
    assert(finalOperation?.state === "CANCELLED", "Cancellation must be durable.");
    assert(!finalMap.has("migration_operation:active"), "Cancellation must remove the active pointer.");
    assert(
      finalMap.has("migration_operation_event:browser-journal-operation:1")
      && finalMap.has("migration_operation_event:browser-journal-operation:2"),
      "The journal must retain both append-only events."
    );
    assert(
      finalMap.has("migration_snapshot:browser-journal-snapshot"),
      "Cancellation must retain the immutable recovery snapshot."
    );

    return {
      status: "passed",
      concurrentTabs: 2,
      successfulPreparations: successes.length,
      rejectedPreparations: failures.length,
      winningOwner,
      cancellation: "passed",
      appendOnlyEvents: 2,
      snapshotRetained: true,
    };
  } finally {
    await deleteDatabase(name);
  }
}

if (
  typeof window !== "undefined"
  && new URLSearchParams(window.location.search).get("migrationOperationJournalTest") === "1"
) {
  window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST__ = {
    run: runTwoTabRaceTest,
    runRecovery: runRecoveryBrowserTests,
    seed: seedDatabase,
    prepare: prepareDatabase,
    cancel: cancelDatabase,
    inspect: inspectDatabase,
    remove: deleteDatabase,
  };
  window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST_ERROR__ = null;
}
