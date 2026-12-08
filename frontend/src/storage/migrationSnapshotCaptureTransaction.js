/**
 * Atomic migration snapshot capture for Iron Rabbit's native IndexedDB stores.
 *
 * This module only captures and stores a recovery snapshot. It does not run a
 * migration, restore data, or enable startup recovery.
 */

import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  MIGRATION_SNAPSHOT_SCHEMA,
  MIGRATION_SNAPSHOT_VERSION,
  validateMigrationSnapshot,
} from "../hierarchy/migrationSnapshotSchema";

const REQUIRED_STORES = ["notes", "settings", "hierarchy", "metadata"];
const SNAPSHOT_KEY_PREFIX = "migration_snapshot:";

function createSnapshotCaptureError(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

/**
 * Capture every note and the exact legacy settings/current hierarchy records,
 * then add one immutable READY snapshot in the same native IDB transaction.
 *
 * snapshotId is supplied by the caller so identity creation remains explicit;
 * the metadata object store's add() operation prevents accidental overwrite.
 */
export function captureMigrationSnapshotInIndexedDb({
  db,
  operationId,
  snapshotId,
  createdAt = () => new Date().toISOString(),
}) {
  if (!db || typeof db.transaction !== "function" ||
      !db.objectStoreNames ||
      !REQUIRED_STORES.every(name => db.objectStoreNames.contains(name))) {
    return Promise.reject(createSnapshotCaptureError(
      "The required Iron Rabbit IndexedDB stores are unavailable. No snapshot was created.",
      "MIGRATION_SNAPSHOT_INDEXEDDB_UNAVAILABLE"
    ));
  }
  if (typeof operationId !== "string" || !operationId.trim()) {
    return Promise.reject(new TypeError("A migration operation ID is required."));
  }
  if (typeof snapshotId !== "string" || !snapshotId.trim()) {
    return Promise.reject(new TypeError("A unique migration snapshot ID is required."));
  }
  if (typeof createdAt !== "function") {
    return Promise.reject(new TypeError("Snapshot timestamp provider must be a function."));
  }

  const storageKey = SNAPSHOT_KEY_PREFIX + snapshotId;

  return new Promise((resolve, reject) => {
    let transaction;
    let settled = false;
    let operationError = null;
    let cursorComplete = false;
    let settingsComplete = false;
    let hierarchyComplete = false;
    let snapshotWritten = false;
    let snapshotDigest = null;
    const noteEntries = [];
    let settingsEntry;
    let hierarchyEntry;

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error || createSnapshotCaptureError(
        "The migration snapshot transaction failed.",
        "MIGRATION_SNAPSHOT_CAPTURE_FAILED"
      ));
    };

    const abort = error => {
      operationError = error || createSnapshotCaptureError(
        "The migration snapshot transaction failed.",
        "MIGRATION_SNAPSHOT_CAPTURE_FAILED"
      );
      try {
        transaction.abort();
      } catch {
        fail(operationError);
      }
    };

    const finishCapture = () => {
      if (
        settled || snapshotWritten ||
        !cursorComplete || !settingsComplete || !hierarchyComplete
      ) return;

      try {
        const timestamp = createdAt();
        if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp))) {
          throw new TypeError("Snapshot timestamp provider returned an invalid timestamp.");
        }

        const snapshot = {
          schema: MIGRATION_SNAPSHOT_SCHEMA,
          version: MIGRATION_SNAPSHOT_VERSION,
          snapshot_id: snapshotId,
          operation_id: operationId,
          created_at: timestamp,
          status: MIGRATION_SNAPSHOT_READY,
          note_count: noteEntries.length,
          record_counts: {
            notes: noteEntries.length,
            settings: settingsEntry.present ? 1 : 0,
            hierarchy: hierarchyEntry.present ? 1 : 0,
          },
          stores: {
            notes: noteEntries,
            settings: settingsEntry,
            hierarchy: hierarchyEntry,
          },
          payload_sha256: "",
        };

        // Hash the exact envelope except its digest field. This is synchronous
        // and runs inside the final IDB request callback, so the transaction
        // cannot become inactive between digest calculation and metadata.add().
        const digestPayload = { ...snapshot };
        delete digestPayload.payload_sha256;
        snapshotDigest = computeMigrationSnapshotDigestSync(digestPayload);
        snapshot.payload_sha256 = snapshotDigest;

        const validation = validateMigrationSnapshot(snapshot);
        if (!validation.valid || !validation.ready) {
          throw createSnapshotCaptureError(
            "The captured migration snapshot failed schema validation.",
            "MIGRATION_SNAPSHOT_INVALID",
            validation.errors
          );
        }

        transaction.objectStore("metadata").add(snapshot, storageKey);
        snapshotWritten = true;
      } catch (error) {
        abort(error);
      }
    };

    const readOptionalRecord = (store, key, onComplete) => {
      const valueRequest = store.get(key);
      const keyRequest = store.getKey(key);
      let valueReady = false;
      let keyReady = false;
      let value;
      let present = false;

      const complete = () => {
        if (!valueReady || !keyReady) return;
        try {
          if (present && value === undefined) {
            throw new TypeError(
              "An in-scope record has an undefined value and cannot be safely canonicalized."
            );
          }
          onComplete(present ? { present: true, value } : { present: false });
        } catch (error) {
          abort(error);
        }
      };

      valueRequest.onsuccess = () => {
        value = valueRequest.result;
        valueReady = true;
        complete();
      };
      valueRequest.onerror = () => abort(valueRequest.error);

      keyRequest.onsuccess = () => {
        present = keyRequest.result !== undefined;
        keyReady = true;
        complete();
      };
      keyRequest.onerror = () => abort(keyRequest.error);
    };

    try {
      transaction = db.transaction(REQUIRED_STORES, "readwrite");
      const notesStore = transaction.objectStore("notes");
      const settingsStore = transaction.objectStore("settings");
      const hierarchyStore = transaction.objectStore("hierarchy");

      const cursorRequest = notesStore.openCursor();
      cursorRequest.onsuccess = () => {
        try {
          const cursor = cursorRequest.result;
          if (cursor) {
            const key = cursor.primaryKey;
            if (typeof key !== "string" || !key.trim()) {
              throw new TypeError(
                "A note uses an unsupported non-string IndexedDB key; snapshot capture stopped."
              );
            }
            noteEntries.push({ key, value: cursor.value });
            cursor.continue();
          } else {
            cursorComplete = true;
            finishCapture();
          }
        } catch (error) {
          abort(error);
        }
      };
      cursorRequest.onerror = () => abort(cursorRequest.error);

      readOptionalRecord(settingsStore, "app_settings", entry => {
        settingsEntry = entry;
        settingsComplete = true;
        finishCapture();
      });

      readOptionalRecord(hierarchyStore, "hierarchy_data", entry => {
        hierarchyEntry = entry;
        hierarchyComplete = true;
        finishCapture();
      });

      transaction.oncomplete = () => {
        if (settled) return;
        if (!snapshotWritten) {
          fail(createSnapshotCaptureError(
            "The IndexedDB transaction completed without writing a snapshot.",
            "MIGRATION_SNAPSHOT_NOT_WRITTEN"
          ));
          return;
        }
        settled = true;
        resolve({
          snapshot_id: snapshotId,
          operation_id: operationId,
          storage_key: storageKey,
          note_count: noteEntries.length,
          payload_sha256: snapshotDigest,
          status: MIGRATION_SNAPSHOT_READY,
        });
      };
      transaction.onerror = () => fail(operationError || transaction.error);
      transaction.onabort = () => fail(operationError || transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original setup error.
      }
      fail(error);
    }
  });
}

export default captureMigrationSnapshotInIndexedDb;
