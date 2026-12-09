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
    seed: seedDatabase,
    prepare: prepareDatabase,
    cancel: cancelDatabase,
    inspect: inspectDatabase,
    remove: deleteDatabase,
  };
  window.__IRON_RABBIT_MIGRATION_OPERATION_JOURNAL_BROWSER_TEST_ERROR__ = null;
}
