/**
 * Real-browser verification for atomic migration snapshot capture.
 * Loaded only by the dedicated local Chromium test route.
 * Uses native IndexedDB and never opens the app's normal IronRabbit DB.
 */
import { captureMigrationSnapshotInIndexedDb } from "./migrationSnapshotCaptureTransaction";
import { verifyMigrationSnapshotDigest } from "../hierarchy/migrationSnapshotSchema";

const STORE_NAMES = ["notes", "settings", "hierarchy", "metadata"];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  assert(actualText === expectedText, message + "\nExpected: " + expectedText + "\nActual: " + actualText);
}

function openDatabase(name, seed = () => {}) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      STORE_NAMES.forEach(storeName => request.result.createObjectStore(storeName));
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Database open blocked: " + name));
    request.onsuccess = () => {
      const db = request.result;
      let tx;
      try {
        tx = db.transaction(STORE_NAMES, "readwrite");
        seed(tx);
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      tx.oncomplete = () => resolve(db);
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("Database seed transaction failed."));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error || new Error("Database seed transaction aborted."));
      };
    };
  });
}

function readRecord(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const valueRequest = store.get(key);
    const keyRequest = store.getKey(key);
    let valueReady = false;
    let keyReady = false;
    let value;
    let present = false;
    let settled = false;
    const finish = () => {
      if (!settled && valueReady && keyReady) {
        settled = true;
        resolve(present ? { present: true, value } : { present: false });
      }
    };
    valueRequest.onsuccess = () => {
      value = valueRequest.result;
      valueReady = true;
      finish();
    };
    keyRequest.onsuccess = () => {
      present = keyRequest.result !== undefined;
      keyReady = true;
      finish();
    };
    valueRequest.onerror = () => reject(valueRequest.error);
    keyRequest.onerror = () => reject(keyRequest.error);
    tx.oncomplete = finish;
    tx.onerror = () => {
      if (!settled) {
        settled = true;
        reject(tx.error || new Error("Read transaction failed."));
      }
    };
    tx.onabort = () => {
      if (!settled) {
        settled = true;
        reject(tx.error || new Error("Read transaction aborted."));
      }
    };
  });
}

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    let blockedTimer = null;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (blockedTimer !== null) window.clearTimeout(blockedTimer);
      if (error) reject(error);
      else resolve();
    };
    request.onsuccess = () => finish();
    request.onerror = () => finish(request.error);
    // IndexedDB may emit "blocked" while an earlier transaction is still
    // finishing its close handshake. Keep waiting for success, but fail
    // deterministically if another connection never releases the database.
    request.onblocked = () => {
      if (blockedTimer === null) {
        blockedTimer = window.setTimeout(() => {
          finish(new Error("Database deletion remained blocked: " + name));
        }, 10000);
      }
    };
  });
}

function databaseName(label) {
  return "IronRabbitMigrationSnapshotBrowserTest_" + label + "_" +
    Date.now() + "_" + Math.random().toString(36).slice(2);
}

async function runCaptureSuccessCase() {
  const name = databaseName("success");
  const noteValues = [
    { id: "active", title: "Active", category_path: ["Work", "Deep"], custom: { retained: true } },
    { id: "archived", title: "Archived", archived_at: "2026-11-01T00:00:00.000Z", extra: [1, "x"] },
    { id: "trashed", title: "Trashed", deleted_at: "2026-11-02T00:00:00.000Z" },
  ];
  const settings = {
    category_tree: { Work: { legacy_id: "legacy-work" } },
    unrelated_preference: { retain: "exactly" },
  };
  const hierarchy = {
    nodes: [{ id: "node-1" }],
    trash: [{ id: "trashed-node" }],
    note_associations: { active: "node-1" },
    metadata: { revision: 4 },
  };
  const db = await openDatabase(name, tx => {
    noteValues.forEach((value, index) => tx.objectStore("notes").put(value, ["active", "archived", "trashed"][index]));
    tx.objectStore("settings").put(settings, "app_settings");
    tx.objectStore("hierarchy").put(hierarchy, "hierarchy_data");
  });

  try {
    const result = await captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "browser-operation-success",
      snapshotId: "browser-snapshot-success",
      createdAt: () => "2026-12-08T22:30:00.000Z",
    });
    const stored = await readRecord(db, "metadata", result.storage_key);
    assert(stored.present, "Successful capture did not store a snapshot.");
    const snapshot = stored.value;

    assert(result.status === "READY", "Capture result was not READY.");
    assert(result.note_count === 3, "Capture result note count was incorrect.");
    equal(snapshot.stores.notes, [
      { key: "active", value: noteValues[0] },
      { key: "archived", value: noteValues[1] },
      { key: "trashed", value: noteValues[2] },
    ], "All note records and their original keys must be preserved.");
    equal(snapshot.stores.settings, { present: true, value: settings }, "Complete settings record must be preserved.");
    equal(snapshot.stores.hierarchy, { present: true, value: hierarchy }, "Complete hierarchy record must be preserved.");
    equal(snapshot.record_counts, { notes: 3, settings: 1, hierarchy: 1 }, "Snapshot record counts must match.");
    const digest = await verifyMigrationSnapshotDigest(snapshot, window.crypto);
    assert(digest.valid, "Stored snapshot digest did not verify: " + (digest.reason || "unknown reason") + ".");

    const before = JSON.stringify(snapshot);
    let duplicateRejected = false;
    try {
      await captureMigrationSnapshotInIndexedDb({
        db,
        operationId: "browser-operation-duplicate",
        snapshotId: "browser-snapshot-success",
        createdAt: () => "2026-12-08T22:31:00.000Z",
      });
    } catch {
      duplicateRejected = true;
    }
    assert(duplicateRejected, "Capture unexpectedly overwrote an existing snapshot key.");
    const after = await readRecord(db, "metadata", result.storage_key);
    assert(after.present && JSON.stringify(after.value) === before, "Existing snapshot changed after duplicate-key attempt.");
    return { status: "passed", digest: digest.actual, noteCount: snapshot.note_count };
  } finally {
    db.close();
    await deleteDatabase(name);
  }
}

async function runPresenceCase() {
  const name = databaseName("presence");
  const db = await openDatabase(name, tx => {
    tx.objectStore("settings").put(null, "app_settings");
  });
  try {
    const result = await captureMigrationSnapshotInIndexedDb({
      db,
      operationId: "browser-operation-presence",
      snapshotId: "browser-snapshot-presence",
      createdAt: () => "2026-12-08T22:32:00.000Z",
    });
    const stored = await readRecord(db, "metadata", result.storage_key);
    assert(stored.present, "Presence-case snapshot was not stored.");
    equal(stored.value.stores.settings, { present: true, value: null }, "Present null settings must remain distinct.");
    equal(stored.value.stores.hierarchy, { present: false }, "Missing hierarchy record must remain absent.");
    return { status: "passed" };
  } finally {
    db.close();
    await deleteDatabase(name);
  }
}

function makeAbortAfterSnapshotAddDatabase(db) {
  return {
    objectStoreNames: db.objectStoreNames,
    transaction(storeNames, mode) {
      const tx = db.transaction(storeNames, mode);
      return new Proxy(tx, {
        get(target, property) {
          if (property === "objectStore") {
            return storeName => {
              const store = target.objectStore(storeName);
              if (storeName !== "metadata") return store;
              return new Proxy(store, {
                get(storeTarget, storeProperty) {
                  if (storeProperty === "add") {
                    return (...args) => {
                      const request = storeTarget.add(...args);
                      request.addEventListener("success", () => {
                        try { target.abort(); } catch { /* already aborting */ }
                      }, { once: true });
                      return request;
                    };
                  }
                  const value = Reflect.get(storeTarget, storeProperty, storeTarget);
                  return typeof value === "function" ? value.bind(storeTarget) : value;
                },
              });
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });
    },
  };
}

async function runAbortAtomicityCase() {
  const name = databaseName("abort");
  const db = await openDatabase(name, tx => {
    tx.objectStore("notes").put({ id: "keep-me", title: "Untouched" }, "keep-me");
    tx.objectStore("settings").put({ category_tree: { Keep: {} } }, "app_settings");
  });
  try {
    let rejected = false;
    try {
      await captureMigrationSnapshotInIndexedDb({
        db: makeAbortAfterSnapshotAddDatabase(db),
        operationId: "browser-operation-abort",
        snapshotId: "browser-snapshot-abort",
        createdAt: () => "2026-12-08T22:33:00.000Z",
      });
    } catch {
      rejected = true;
    }
    assert(rejected, "Capture unexpectedly resolved after its IndexedDB transaction was aborted.");
    const snapshot = await readRecord(db, "metadata", "migration_snapshot:browser-snapshot-abort");
    assert(!snapshot.present, "Aborted transaction left a partial snapshot record.");
    const note = await readRecord(db, "notes", "keep-me");
    equal(note, { present: true, value: { id: "keep-me", title: "Untouched" } }, "Existing note data changed during aborted capture.");
    return { status: "passed", partialSnapshot: false };
  } finally {
    db.close();
    await deleteDatabase(name);
  }
}

async function runUnsupportedValueCase() {
  const name = databaseName("unsupported");
  const db = await openDatabase(name, tx => {
    tx.objectStore("notes").put({ id: "unsupported", value: BigInt(7) }, "unsupported");
  });
  try {
    let rejected = false;
    try {
      await captureMigrationSnapshotInIndexedDb({
        db,
        operationId: "browser-operation-unsupported",
        snapshotId: "browser-snapshot-unsupported",
        createdAt: () => "2026-12-08T22:34:00.000Z",
      });
    } catch {
      rejected = true;
    }
    assert(rejected, "Unsupported IndexedDB value was not rejected.");
    const snapshot = await readRecord(db, "metadata", "migration_snapshot:browser-snapshot-unsupported");
    assert(!snapshot.present, "Unsupported value resulted in a stored snapshot.");
    return { status: "passed" };
  } finally {
    db.close();
    await deleteDatabase(name);
  }
}

export async function runMigrationSnapshotCaptureBrowserTests() {
  const results = {};
  results.successAndDigest = await runCaptureSuccessCase();
  results.presentNullVersusAbsent = await runPresenceCase();
  results.abortAfterSnapshotAdd = await runAbortAtomicityCase();
  results.unsupportedValueFailsClosed = await runUnsupportedValueCase();
  return { status: "passed", results };
}

if (typeof window !== "undefined" && window.location.search.includes("migrationSnapshotCaptureTest=1")) {
  window.__IRON_RABBIT_MIGRATION_SNAPSHOT_BROWSER_TEST__ = runMigrationSnapshotCaptureBrowserTests;
}
