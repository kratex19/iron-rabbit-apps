/**
 * IRON RABBIT — ATOMIC C5 MIGRATION RECOVERY
 *
 * This module performs only an operation-specific rollback after the startup
 * gate has issued a recovery capability. It revalidates the capability and
 * journal inside the same native IndexedDB transaction as the data restore.
 * WRITING operations are deliberately rejected until a separate durable
 * interruption-detection step moves them to RECOVERY_REQUIRED.
 */
import {
  buildMigrationExpectedStateManifest,
  compareMigrationExpectedStateManifest,
} from "../hierarchy/migrationExpectedStateSchema";
import {
  MIGRATION_OPERATION_EVENT_SCHEMA,
  MIGRATION_OPERATION_EVENT_VERSION,
  MIGRATION_OPERATION_STATES as STATES,
  validateMigrationOperationTransition,
} from "../hierarchy/migrationOperationJournalSchema";
import {
  MIGRATION_OPERATION_ACTIVE_KEY,
  MIGRATION_OPERATION_EVENT_KEY_PREFIX,
  MIGRATION_OPERATION_KEY_PREFIX,
  revalidateMigrationRecoveryCapabilityInTransaction,
} from "./migrationStartupGate";

const REQUIRED_STORES = ["notes", "settings", "hierarchy", "metadata"];
const ACTIVE_POINTER_SCHEMA = "iron-rabbit-migration-operation-active";
const ACTIVE_POINTER_VERSION = 1;

function recoveryError(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function operationKey(operationId) {
  return MIGRATION_OPERATION_KEY_PREFIX + operationId;
}

function eventKey(operationId, sequence) {
  return MIGRATION_OPERATION_EVENT_KEY_PREFIX + operationId + ":" + sequence;
}

function makeEvent(operation, next, timestamp, eventType, details = null) {
  return {
    schema: MIGRATION_OPERATION_EVENT_SCHEMA,
    version: MIGRATION_OPERATION_EVENT_VERSION,
    operation_id: operation.operation_id,
    sequence: next.sequence,
    from_state: operation.state,
    to_state: next.state,
    event_type: eventType,
    occurred_at: timestamp,
    owner_id: operation.owner_id,
    details,
  };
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

/**
 * Restore the exact C5 snapshot only when the complete current in-scope state
 * still matches the operation's last durable expected-state manifest.
 *
 * The rollback data writes, ROLLED_BACK operation/event, and active-pointer
 * removal commit in one native transaction. If independent edits are found,
 * no user data is changed; a terminal CONFLICT event is committed instead.
 */
export function rollbackMigrationOperationInIndexedDb({
  db,
  capability,
  now = () => new Date().toISOString(),
}) {
  if (!db || typeof db.transaction !== "function" ||
      !db.objectStoreNames ||
      !REQUIRED_STORES.every(name => db.objectStoreNames.contains(name))) {
    return Promise.reject(recoveryError(
      "All protected Iron Rabbit IndexedDB stores are required for recovery.",
      "STORAGE_UNAVAILABLE"
    ));
  }
  if (typeof now !== "function") {
    return Promise.reject(new TypeError("Recovery timestamp provider must be a function."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let result;
    let operationError = null;
    let settled = false;

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error || recoveryError("Migration recovery transaction failed.", "TRANSACTION_ABORTED"));
    };
    const abort = error => {
      operationError = error || recoveryError("Migration recovery transaction aborted.", "TRANSACTION_ABORTED");
      try {
        transaction.abort();
      } catch {
        fail(operationError);
      }
    };

    try {
      transaction = db.transaction(REQUIRED_STORES, "readwrite");
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      transaction.onerror = () => fail(operationError || transaction.error);
      transaction.onabort = () => fail(operationError || transaction.error);

      revalidateMigrationRecoveryCapabilityInTransaction({
        transaction,
        capability,
        onRejected: error => { operationError = recoveryError(
          error?.message || "Recovery capability revalidation failed.",
          "MIGRATION_NOT_AUTHORIZED",
          error
        ); },
        onAuthorized: ({ operation, snapshot }) => {
          try {
            if (operation.state !== STATES.RECOVERY_REQUIRED) {
              throw recoveryError(
                "Only a durably RECOVERY_REQUIRED operation can be rolled back.",
                "INVALID_RECOVERY_STATE"
              );
            }
            const expectedValidation = buildMigrationExpectedStateManifest({
              notes: [],
              settings: { present: false },
              hierarchy: { present: false },
              revision: operation.expected_state?.revision,
              capturedAt: operation.expected_state?.captured_at,
            });
            // Validate the authoritative manifest before reading or changing
            // source data. The builder above also rejects invalid revision/time.
            if (!operation.expected_state ||
                operation.expected_state.schema !== expectedValidation.schema) {
              throw recoveryError(
                "The operation has no complete C5 expected-state manifest.",
                "INVALID_EXPECTED_STATE"
              );
            }

            const notes = [];
            let notesReady = false;
            let settingsEntry;
            let hierarchyEntry;
            let settingsReady = false;
            let hierarchyReady = false;
            let started = false;

            const finishRead = () => {
              if (started || !notesReady || !settingsReady || !hierarchyReady) return;
              started = true;

              try {
                const comparison = compareMigrationExpectedStateManifest(
                  operation.expected_state,
                  { notes, settings: settingsEntry, hierarchy: hierarchyEntry }
                );
                const timestamp = now();
                if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp)) ||
                    Date.parse(timestamp) < Date.parse(operation.updated_at)) {
                  throw new TypeError("Recovery timestamp is invalid or moves backwards.");
                }

                const metadata = transaction.objectStore("metadata");
                const nextSequence = operation.sequence + 1;

                if (!comparison.matches) {
                  const next = {
                    ...operation,
                    state: STATES.CONFLICT,
                    updated_at: timestamp,
                    terminal_at: timestamp,
                    sequence: nextSequence,
                    failure: {
                      code: "EXPECTED_STATE_CONFLICT",
                      detected_at: timestamp,
                    },
                  };
                  const event = makeEvent(operation, next, timestamp, "CONFLICT", {
                    reason: "EXPECTED_STATE_CONFLICT",
                    added_notes: comparison.conflicts?.notes?.added?.length || 0,
                    deleted_notes: comparison.conflicts?.notes?.deleted?.length || 0,
                    changed_notes: comparison.conflicts?.notes?.changed?.length || 0,
                    settings_changed: Boolean(comparison.conflicts?.settings),
                    hierarchy_changed: Boolean(comparison.conflicts?.hierarchy),
                  });
                  const transition = validateMigrationOperationTransition(operation, next, event);
                  if (!transition.valid) {
                    throw recoveryError(
                      "The conflict journal transition failed validation.",
                      "INVALID_STATE_TRANSITION",
                      transition.errors
                    );
                  }
                  metadata.add(event, eventKey(operation.operation_id, nextSequence));
                  metadata.put(next, operationKey(operation.operation_id));
                  metadata.put({
                    schema: ACTIVE_POINTER_SCHEMA,
                    version: ACTIVE_POINTER_VERSION,
                    operation_id: operation.operation_id,
                    operation_storage_key: operationKey(operation.operation_id),
                    sequence: nextSequence,
                    updated_at: timestamp,
                  }, MIGRATION_OPERATION_ACTIVE_KEY);
                  result = {
                    status: STATES.CONFLICT,
                    operation_id: operation.operation_id,
                    sequence: nextSequence,
                    conflicts: comparison.conflicts,
                  };
                  return;
                }

                const restoredExpectedState = buildMigrationExpectedStateManifest({
                  notes: snapshot.stores.notes,
                  settings: snapshot.stores.settings,
                  hierarchy: snapshot.stores.hierarchy,
                  revision: operation.expected_state.revision + 1,
                  capturedAt: timestamp,
                });
                const next = {
                  ...operation,
                  state: STATES.ROLLED_BACK,
                  updated_at: timestamp,
                  terminal_at: timestamp,
                  sequence: nextSequence,
                  expected_state: restoredExpectedState,
                  failure: null,
                };
                const event = makeEvent(operation, next, timestamp, "ROLLED_BACK", {
                  snapshot_id: snapshot.snapshot_id,
                  restored_note_count: snapshot.stores.notes.length,
                  expected_state_revision: restoredExpectedState.revision,
                });
                const transition = validateMigrationOperationTransition(operation, next, event);
                if (!transition.valid) {
                  throw recoveryError(
                    "The rollback journal transition failed validation.",
                    "INVALID_STATE_TRANSITION",
                    transition.errors
                  );
                }

                const notesStore = transaction.objectStore("notes");
                notesStore.clear();
                snapshot.stores.notes.forEach(entry => notesStore.put(entry.value, entry.key));

                const settingsStore = transaction.objectStore("settings");
                settingsStore.delete("app_settings");
                if (snapshot.stores.settings.present) {
                  settingsStore.put(snapshot.stores.settings.value, "app_settings");
                }

                const hierarchyStore = transaction.objectStore("hierarchy");
                hierarchyStore.delete("hierarchy_data");
                if (snapshot.stores.hierarchy.present) {
                  hierarchyStore.put(snapshot.stores.hierarchy.value, "hierarchy_data");
                }

                metadata.add(event, eventKey(operation.operation_id, nextSequence));
                metadata.put(next, operationKey(operation.operation_id));
                metadata.delete(MIGRATION_OPERATION_ACTIVE_KEY);
                result = {
                  status: STATES.ROLLED_BACK,
                  operation_id: operation.operation_id,
                  sequence: nextSequence,
                  restored_note_count: snapshot.stores.notes.length,
                  expected_state_revision: restoredExpectedState.revision,
                };
              } catch (error) {
                abort(error);
              }
            };

            const notesRequest = transaction.objectStore("notes").openCursor();
            notesRequest.onsuccess = () => {
              const cursor = notesRequest.result;
              if (!cursor) {
                notesReady = true;
                finishRead();
                return;
              }
              if (typeof cursor.primaryKey !== "string" || !cursor.primaryKey.trim()) {
                abort(recoveryError(
                  "Current notes contain an unsupported IndexedDB key; recovery stopped.",
                  "CURRENT_STATE_UNREADABLE"
                ));
                return;
              }
              notes.push({ key: cursor.primaryKey, value: cursor.value });
              cursor.continue();
            };
            notesRequest.onerror = () => abort(notesRequest.error);

            readOptionalRecord(
              transaction.objectStore("settings"),
              "app_settings",
              entry => { settingsEntry = entry; settingsReady = true; finishRead(); },
              abort
            );
            readOptionalRecord(
              transaction.objectStore("hierarchy"),
              "hierarchy_data",
              entry => { hierarchyEntry = entry; hierarchyReady = true; finishRead(); },
              abort
            );
          } catch (error) {
            abort(error);
          }
        },
      });
    } catch (error) {
      try { transaction?.abort?.(); } catch { /* preserve setup error */ }
      fail(error);
    }
  });
}

export default rollbackMigrationOperationInIndexedDb;
