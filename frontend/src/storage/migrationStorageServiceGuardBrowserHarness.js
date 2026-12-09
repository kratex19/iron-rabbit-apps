/**
 * End-to-end browser verification that StorageService honors the real
 * IndexedDB migration journal before destructive operations.
 *
 * This harness runs only on the development-only migration journal test route.
 * The Playwright caller must use a fresh browser context so the fixed
 * IronRabbit database name is isolated from all user data.
 */
import localforage from "localforage";
import StorageService from "./storageService";
import { prepareMigrationOperationInIndexedDb } from "./migrationOperationJournalTransactions";
import {
  MIGRATION_STARTUP_GATE_OUTCOMES,
  MIGRATION_SNAPSHOT_KEY_PREFIX,
} from "./migrationStartupGate";
import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  MIGRATION_SNAPSHOT_SCHEMA,
  MIGRATION_SNAPSHOT_VERSION,
} from "../hierarchy/migrationSnapshotSchema";

const FIXED_TIME = "2026-12-09T20:00:00.000Z";
const OPERATION_ID = "storage-service-guard-browser-operation";
const SNAPSHOT_ID = "storage-service-guard-browser-snapshot";
const OWNER_ID = "storage-service-guard-browser-owner";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function guardStep(label, operation, timeoutMs = 15000) {
  let timer;
  console.log("[storage-guard] START " + label);
  try {
    const result = await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error("StorageService guard step timed out: " + label + "; IndexedDB trace: " + JSON.stringify(window.__IR_STORAGE_GUARD_IDB_TRACE__ || []))),
          timeoutMs
        );
      }),
    ]);
    console.log("[storage-guard] PASS " + label);
    return result;
  } catch (error) {
    console.error("[storage-guard] FAIL " + label, error);
    throw error;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

function openNativeDatabase(name) {
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = window.indexedDB.open(name);
    } catch (error) {
      reject(error);
      return;
    }
    request.onerror = () => reject(request.error || new Error("Could not open native IndexedDB."));
    request.onblocked = () => reject(new Error("Native IndexedDB open was blocked."));
    request.onupgradeneeded = () => {
      try {
        request.transaction.abort();
      } catch {
        // The database must already exist after StorageService seeded it.
      }
      reject(new Error("Expected the seeded IronRabbit database to already exist."));
    };
    request.onsuccess = () => resolve(request.result);
  });
}

async function expectBlocked(label, operation) {
  let caught = null;
  try {
    await operation();
  } catch (error) {
    caught = error;
  }
  assert(caught, label + " unexpectedly completed.");
  assert(
    caught.code === "MIGRATION_STARTUP_BLOCKED",
    label + " returned the wrong error code: " + (caught.code || caught.message)
  );
  assert(
    caught.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.PREPARED_REQUIRES_CANCELLATION,
    label + " returned the wrong gate outcome: " + caught.outcome
  );
  return { code: caught.code, outcome: caught.outcome };
}

function recordIndexedDbGateDiagnostic(event, ...details) {
  const trace = window.__IR_STORAGE_GUARD_IDB_TRACE__ || [];
  trace.push({ at: new Date().toISOString(), event, details: details.map(value => {
    if (value == null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    return String(value);
  }) });
  if (trace.length > 100) trace.shift();
  window.__IR_STORAGE_GUARD_IDB_TRACE__ = trace;
  console.log("[storage-guard][idb]", event, ...details);
}

function installIndexedDbGateDiagnostics() {
  // Test-only instrumentation: observe whether the startup-gate call reaches
  // IndexedDB, and whether its read transaction completes or aborts. The
  // wrappers preserve the native arguments, return values, and event behavior.
  window.__IR_STORAGE_GUARD_IDB_TRACE__ = [];
  recordIndexedDbGateDiagnostic("INSTALLED", "IndexedDB gate instrumentation active");
  const databasePrototype = window.IDBDatabase?.prototype;
  const factoryPrototype = window.IDBFactory?.prototype;
  if (!databasePrototype || !factoryPrototype) {
    console.warn("[storage-guard][idb] Native IndexedDB prototypes are unavailable.");
    return;
  }

  const originalTransaction = databasePrototype.transaction;
  if (!databasePrototype.__irGuardTransactionDiagnostic) {
    Object.defineProperty(databasePrototype, "__irGuardTransactionDiagnostic", { value: true });
    databasePrototype.transaction = function (...args) {
      const names = Array.isArray(args[0]) ? args[0].join(",") : String(args[0]);
      const mode = args[1] || "readonly";
      recordIndexedDbGateDiagnostic("TRANSACTION START", names, mode);
      const transaction = originalTransaction.apply(this, args);
      transaction.addEventListener("complete", () =>
        recordIndexedDbGateDiagnostic("TRANSACTION COMPLETE", names, mode)
      );
      transaction.addEventListener("abort", () =>
        recordIndexedDbGateDiagnostic("TRANSACTION ABORT", names, mode, transaction.error?.message)
      );
      transaction.addEventListener("error", event =>
        recordIndexedDbGateDiagnostic("TRANSACTION ERROR", names, mode, event.target?.error?.message)
      );
      return transaction;
    };
  }

  const originalOpen = factoryPrototype.open;
  if (!factoryPrototype.__irGuardOpenDiagnostic) {
    Object.defineProperty(factoryPrototype, "__irGuardOpenDiagnostic", { value: true });
    factoryPrototype.open = function (...args) {
      recordIndexedDbGateDiagnostic("OPEN START", args[0], args[1] ?? "default-version");
      const request = originalOpen.apply(this, args);
      request.addEventListener("success", () =>
        recordIndexedDbGateDiagnostic("OPEN SUCCESS", args[0], request.result?.name)
      );
      request.addEventListener("error", () =>
        recordIndexedDbGateDiagnostic("OPEN ERROR", args[0], request.error?.message)
      );
      request.addEventListener("blocked", () =>
        recordIndexedDbGateDiagnostic("OPEN BLOCKED", args[0])
      );
      return request;
    };
  }

  const originalClose = databasePrototype.close;
  if (!databasePrototype.__irGuardCloseDiagnostic) {
    Object.defineProperty(databasePrototype, "__irGuardCloseDiagnostic", { value: true });
    databasePrototype.close = function (...args) {
      recordIndexedDbGateDiagnostic("CONNECTION CLOSE", this.name);
      return originalClose.apply(this, args);
    };
  }
}

export async function runStorageServiceGuardIntegration() {
  const initialGate = await guardStep("inspect fresh startup gate", () => StorageService.inspectMigrationStartupGate());
  assert(
    initialGate.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.ALLOW_NORMAL_STARTUP,
    "Fresh isolated browser storage must begin with an empty, allowed migration journal."
  );

  const originalNote = {
    id: "storage-service-guard-original-note",
    title: "Keep this original note",
    content: "A pending migration must block destructive storage operations.",
  };
  const originalSettingsPatch = { storage_guard_original_marker: "keep-settings" };
  const hierarchy = {
    schema: "storage-service-guard-fixture",
    version: 1,
    nodes: [{ id: "original-hierarchy-node", label: "Keep hierarchy" }],
  };

  await guardStep("seed original note", () => StorageService.saveNote(originalNote));
  await guardStep("seed original settings", () => StorageService.saveSettings(originalSettingsPatch));
  const originalSettings = await guardStep("read original settings", () => StorageService.getSettings());
  await guardStep("seed hierarchy", () => StorageService.saveHierarchyData(hierarchy));

  const metadataStore = localforage.createInstance({
    name: "IronRabbit",
    storeName: "metadata",
    description: "Isolated browser migration guard integration test",
  });
  await guardStep("initialize metadata store", () => metadataStore.ready());
  assert(
    metadataStore.driver() === metadataStore.INDEXEDDB,
    "StorageService integration test requires the real native IndexedDB driver."
  );
  const snapshot = {
    schema: MIGRATION_SNAPSHOT_SCHEMA,
    version: MIGRATION_SNAPSHOT_VERSION,
    snapshot_id: SNAPSHOT_ID,
    operation_id: OPERATION_ID,
    created_at: FIXED_TIME,
    status: MIGRATION_SNAPSHOT_READY,
    note_count: 1,
    record_counts: { notes: 1, settings: 1, hierarchy: 1 },
    stores: {
      notes: [{ key: originalNote.id, value: originalNote }],
      settings: { present: true, value: originalSettings },
      hierarchy: { present: true, value: hierarchy },
    },
    payload_sha256: "",
  };
  const digestPayload = { ...snapshot };
  delete digestPayload.payload_sha256;
  snapshot.payload_sha256 = computeMigrationSnapshotDigestSync(digestPayload);

  await guardStep("write READY snapshot", () => metadataStore.setItem(MIGRATION_SNAPSHOT_KEY_PREFIX + SNAPSHOT_ID, snapshot));

  // StorageService and localforage may retire their cached connection while
  // other instances initialize. Open a dedicated native connection only after
  // all seeding writes are complete, so the journal transaction never uses a
  // connection owned by a localforage instance that can be closed underneath it.
  const db = await guardStep("open native IndexedDB", () => openNativeDatabase("IronRabbit"));
  assert(
    ["notes", "settings", "hierarchy", "metadata"].every(name => db.objectStoreNames.contains(name)),
    "The isolated IronRabbit database must contain all protected stores."
  );
  const prepared = await guardStep("prepare PREPARED journal", () => prepareMigrationOperationInIndexedDb({
    db,
    operationId: OPERATION_ID,
    migrationKind: "legacy-category-tree",
    snapshotId: SNAPSHOT_ID,
    migrationVersion: "storage-service-guard-browser-v1",
    ownerId: OWNER_ID,
    now: () => FIXED_TIME,
  }));
  assert(prepared.status === "PREPARED", "The real journal must be durably prepared.");

  // The dedicated connection is only needed to prepare the journal. Release it
  // before StorageService/localforage reopens its stores; otherwise a versioned
  // IndexedDB open can remain blocked by this test-owned connection.
  db.close();

  installIndexedDbGateDiagnostics();
  const activeGate = await guardStep("inspect PREPARED startup gate", () => StorageService.inspectMigrationStartupGate());
  assert(
    activeGate.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.PREPARED_REQUIRES_CANCELLATION,
    "StorageService must read the active PREPARED journal from its own IndexedDB database."
  );

  const backup = {
    app: "Iron Rabbit",
    data: {
      notes: [{ id: "storage-guard-incoming-note", title: "Must not be imported" }],
      templates: [],
      files: {},
      settings: { storage_guard_incoming_marker: "must-not-write" },
    },
  };

  // Narrow the guard failure before exercising the destructive API: verify
  // the hierarchy mutation queue still drains and that the PREPARED gate can
  // be inspected repeatedly immediately before clearAllData enters its queue.
  await guardStep("verify hierarchy mutation queue before destructive guard", () =>
    StorageService.saveHierarchyData(hierarchy)
  );
  const immediateGate = await guardStep(
    "reinspect PREPARED startup gate immediately before clear",
    () => StorageService.inspectMigrationStartupGate()
  );
  assert(
    immediateGate.outcome === MIGRATION_STARTUP_GATE_OUTCOMES.PREPARED_REQUIRES_CANCELLATION,
    "The repeated startup gate inspection must continue blocking destructive operations."
  );

  const clearResult = await expectBlocked(
    "StorageService.clearAllData",
    () => guardStep("StorageService.clearAllData", () => StorageService.clearAllData())
  );
  const replaceResult = await expectBlocked(
    "StorageService.importAllData replace",
    () => guardStep("StorageService.importAllData replace", () => StorageService.importAllData(backup, "replace"))
  );
  const mergeResult = await expectBlocked(
    "StorageService.importAllData merge",
    () => guardStep("StorageService.importAllData merge", () => StorageService.importAllData(backup, "merge"))
  );

  const retainedNote = await guardStep("verify retained note", () => StorageService.getNote(originalNote.id));
  const incomingNote = await guardStep("verify incoming note absent", () => StorageService.getNote("storage-guard-incoming-note"));
  const retainedSettings = await guardStep("verify retained settings", () => StorageService.getSettings());
  const retainedHierarchy = await guardStep("verify retained hierarchy", () => StorageService.getHierarchyData());
  const retainedPointer = await guardStep("verify active pointer", () => StorageService.getMetadata("migration_operation:active"));
  const retainedOperation = await guardStep("verify operation record", () => StorageService.getMetadata("migration_operation:" + OPERATION_ID));
  const retainedSnapshot = await guardStep("verify snapshot record", () => StorageService.getMetadata(MIGRATION_SNAPSHOT_KEY_PREFIX + SNAPSHOT_ID));

  assert(
    JSON.stringify(retainedNote) === JSON.stringify(originalNote),
    "The original note changed despite all destructive operations being blocked."
  );
  assert(incomingNote == null, "A blocked backup import wrote an incoming note.");
  assert(
    retainedSettings.storage_guard_original_marker === "keep-settings" &&
    !Object.prototype.hasOwnProperty.call(retainedSettings, "storage_guard_incoming_marker"),
    "A blocked backup import changed the existing settings."
  );
  assert(
    JSON.stringify(retainedHierarchy) === JSON.stringify(hierarchy),
    "A blocked Clear All Data operation changed the hierarchy."
  );
  assert(
    retainedPointer?.operation_id === OPERATION_ID &&
    retainedOperation?.state === "PREPARED" &&
    retainedSnapshot?.status === MIGRATION_SNAPSHOT_READY,
    "A blocked operation changed or removed the active migration journal or snapshot."
  );

  return {
    status: "passed",
    gateOutcome: activeGate.outcome,
    operationsBlocked: {
      clearAllData: clearResult,
      replaceImport: replaceResult,
      mergeImport: mergeResult,
    },
    originalNotePreserved: true,
    originalSettingsPreserved: true,
    hierarchyPreserved: true,
    incomingNoteNotWritten: true,
    activeJournalAndSnapshotPreserved: true,
    database: "isolated Playwright browser-context IndexedDB",
  };
}

if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("migrationOperationJournalTest") === "1"
) {
  window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST__ = runStorageServiceGuardIntegration;
  window.__IRON_RABBIT_MIGRATION_STORAGE_SERVICE_GUARD_TEST_ERROR__ = null;
}

