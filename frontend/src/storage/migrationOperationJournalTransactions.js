/**
 * IRON RABBIT — ATOMIC MIGRATION OPERATION JOURNAL TRANSACTIONS
 *
 * This module owns only native IndexedDB journal preparation and safe
 * cancellation before migration writes begin. It does not authorize writes,
 * run migration, perform recovery, or enable startup.
 */

import {
  MIGRATION_OPERATION_EVENT_SCHEMA,
  MIGRATION_OPERATION_EVENT_VERSION,
  MIGRATION_OPERATION_SCHEMA,
  MIGRATION_OPERATION_STATES,
  MIGRATION_OPERATION_TERMINAL_STATES,
  MIGRATION_OPERATION_VERSION,
  validateMigrationOperationEvent,
  validateMigrationOperationRecord,
  validateMigrationOperationTransition,
} from "../hierarchy/migrationOperationJournalSchema";
import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  validateMigrationSnapshot,
} from "../hierarchy/migrationSnapshotSchema";

export const MIGRATION_OPERATION_ACTIVE_KEY = "migration_operation:active";
export const MIGRATION_OPERATION_KEY_PREFIX = "migration_operation:";
export const MIGRATION_OPERATION_EVENT_KEY_PREFIX = "migration_operation_event:";

const ACTIVE_POINTER_SCHEMA = "iron-rabbit-migration-operation-active";
const ACTIVE_POINTER_VERSION = 1;

function journalError(message, code, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function operationStorageKey(operationId) {
  return MIGRATION_OPERATION_KEY_PREFIX + operationId;
}

function eventStorageKey(operationId, sequence) {
  return MIGRATION_OPERATION_EVENT_KEY_PREFIX + operationId + ":" + sequence;
}

function validateActivePointer(pointer, operationId, sequence) {
  return isPlainObject(pointer)
    && pointer.schema === ACTIVE_POINTER_SCHEMA
    && pointer.version === ACTIVE_POINTER_VERSION
    && pointer.operation_id === operationId
    && pointer.operation_storage_key === operationStorageKey(operationId)
    && pointer.sequence === sequence
    && isNonEmptyString(pointer.updated_at);
}

function validateSnapshotForOperation(snapshot, {
  operationId,
  snapshotId,
  storageKey,
}) {
  const validation = validateMigrationSnapshot(snapshot);
  if (!validation.valid || !validation.ready) {
    throw journalError(
      "The referenced migration snapshot is not a valid READY snapshot.",
      "INVALID_SNAPSHOT",
      { errors: validation.errors || [] }
    );
  }
  if (
    snapshot.status !== MIGRATION_SNAPSHOT_READY
    || snapshot.operation_id !== operationId
    || snapshot.snapshot_id !== snapshotId
    || storageKey !== "migration_snapshot:" + snapshotId
  ) {
    throw journalError(
      "The migration snapshot identity does not match the requested operation.",
      "INVALID_SNAPSHOT"
    );
  }

  const digestPayload = { ...snapshot };
  delete digestPayload.payload_sha256;
  let actualDigest;
  try {
    actualDigest = computeMigrationSnapshotDigestSync(digestPayload);
  } catch (error) {
    throw journalError(
      "The migration snapshot could not be digest-verified.",
      "INVALID_SNAPSHOT",
      { cause: error }
    );
  }
  if (actualDigest !== snapshot.payload_sha256) {
    throw journalError(
      "The migration snapshot digest does not match its stored payload.",
      "INVALID_SNAPSHOT"
    );
  }
  return { digest: actualDigest };
}

function validateDatabase(db) {
  if (
    !db
    || typeof db.transaction !== "function"
    || !db.objectStoreNames
    || !db.objectStoreNames.contains("metadata")
  ) {
    throw journalError(
      "The existing Iron Rabbit metadata object store is unavailable.",
      "STORAGE_UNAVAILABLE"
    );
  }
}

function makeInitialOperation({
  operationId,
  migrationKind,
  snapshotId,
  snapshotStorageKey,
  migrationVersion,
  ownerId,
  timestamp,
}) {
  return {
    schema: MIGRATION_OPERATION_SCHEMA,
    version: MIGRATION_OPERATION_VERSION,
    operation_id: operationId,
    migration_kind: migrationKind,
    snapshot_id: snapshotId,
    snapshot_storage_key: snapshotStorageKey,
    state: MIGRATION_OPERATION_STATES.PREPARED,
    created_at: timestamp,
    updated_at: timestamp,
    terminal_at: null,
    writes_started: false,
    sequence: 1,
    owner_id: ownerId,
    migration_version: migrationVersion,
    expected_state: null,
    failure: null,
  };
}

function makeEvent({
  operationId,
  sequence,
  fromState,
  toState,
  eventType,
  timestamp,
  ownerId,
  details = null,
}) {
  return {
    schema: MIGRATION_OPERATION_EVENT_SCHEMA,
    version: MIGRATION_OPERATION_EVENT_VERSION,
    operation_id: operationId,
    sequence,
    from_state: fromState,
    to_state: toState,
    event_type: eventType,
    occurred_at: timestamp,
    owner_id: ownerId,
    details,
  };
}

function runTransaction({ db, stores, mode = "readwrite", start }) {
  return new Promise((resolve, reject) => {
    let transaction;
    let settled = false;
    let operationError = null;
    let result;

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error || journalError(
        "The migration journal transaction failed.",
        "TRANSACTION_ABORTED"
      ));
    };

    const abort = error => {
      operationError = error || journalError(
        "The migration journal transaction was aborted.",
        "TRANSACTION_ABORTED"
      );
      try {
        transaction.abort();
      } catch {
        fail(operationError);
      }
    };

    try {
      transaction = db.transaction(stores, mode);
      start({
        transaction,
        setResult: value => { result = value; },
        abort,
      });

      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(result);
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

/**
 * Atomically create PREPARED + its first event + the active pointer.
 *
 * The referenced snapshot is re-read and digest-verified inside the same
 * metadata transaction. A cursor scan also detects orphaned nonterminal
 * operation records, so a missing active pointer cannot silently unlock a
 * second operation.
 */
export function prepareMigrationOperationInIndexedDb({
  db,
  operationId,
  migrationKind,
  snapshotId,
  migrationVersion,
  ownerId,
  now = () => new Date().toISOString(),
}) {
  try {
    validateDatabase(db);
  } catch (error) {
    return Promise.reject(error);
  }

  for (const [field, value] of Object.entries({
    operationId,
    migrationKind,
    snapshotId,
    migrationVersion,
    ownerId,
  })) {
    if (!isNonEmptyString(value)) {
      return Promise.reject(new TypeError(field + " must be a non-empty string."));
    }
  }
  if (typeof now !== "function") {
    return Promise.reject(new TypeError("Journal timestamp provider must be a function."));
  }

  const snapshotStorageKey = "migration_snapshot:" + snapshotId;

  return runTransaction({
    db,
    stores: ["metadata"],
    start: ({ transaction, setResult, abort }) => {
      const metadata = transaction.objectStore("metadata");
      const activeRequest = metadata.get(MIGRATION_OPERATION_ACTIVE_KEY);
      const snapshotRequest = metadata.get(snapshotStorageKey);
      const cursorRequest = metadata.openCursor();

      let activeReady = false;
      let snapshotReady = false;
      let cursorReady = false;
      let activePointer;
      let snapshot;
      let scanError = null;
      let started = false;

      const maybePrepare = () => {
        if (started || !activeReady || !snapshotReady || !cursorReady) return;
        started = true;

        try {
          if (scanError) throw scanError;
          if (activePointer !== undefined) {
            throw journalError(
              "A migration operation already owns the active journal pointer.",
              "OPERATION_ALREADY_ACTIVE"
            );
          }

          const verified = validateSnapshotForOperation(snapshot, {
            operationId,
            snapshotId,
            storageKey: snapshotStorageKey,
          });
          const timestamp = now();
          if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp))) {
            throw new TypeError("Journal timestamp provider returned an invalid timestamp.");
          }

          const operation = makeInitialOperation({
            operationId,
            migrationKind,
            snapshotId,
            snapshotStorageKey,
            migrationVersion,
            ownerId,
            timestamp,
          });
          const event = makeEvent({
            operationId,
            sequence: 1,
            fromState: null,
            toState: MIGRATION_OPERATION_STATES.PREPARED,
            eventType: "PREPARED",
            timestamp,
            ownerId,
            details: { snapshot_sha256: verified.digest },
          });
          const transition = validateMigrationOperationTransition(null, operation, event);
          if (!transition.valid) {
            throw journalError(
              "The initial migration journal record failed state-machine validation.",
              "INVALID_STATE_TRANSITION",
              { errors: transition.errors }
            );
          }

          const pointer = {
            schema: ACTIVE_POINTER_SCHEMA,
            version: ACTIVE_POINTER_VERSION,
            operation_id: operationId,
            operation_storage_key: operationStorageKey(operationId),
            sequence: 1,
            updated_at: timestamp,
          };

          metadata.add(operation, operationStorageKey(operationId));
          metadata.add(event, eventStorageKey(operationId, 1));
          metadata.add(pointer, MIGRATION_OPERATION_ACTIVE_KEY);

          setResult({
            status: MIGRATION_OPERATION_STATES.PREPARED,
            operation_id: operationId,
            snapshot_id: snapshotId,
            snapshot_storage_key: snapshotStorageKey,
            sequence: 1,
          });
        } catch (error) {
          abort(error);
        }
      };

      activeRequest.onsuccess = () => {
        activePointer = activeRequest.result;
        activeReady = true;
        maybePrepare();
      };
      activeRequest.onerror = () => abort(activeRequest.error);

      snapshotRequest.onsuccess = () => {
        snapshot = snapshotRequest.result;
        snapshotReady = true;
        maybePrepare();
      };
      snapshotRequest.onerror = () => abort(snapshotRequest.error);

      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) {
          cursorReady = true;
          maybePrepare();
          return;
        }

        const key = cursor.primaryKey;
        if (
          typeof key === "string"
          && key.startsWith(MIGRATION_OPERATION_KEY_PREFIX)
          && key !== MIGRATION_OPERATION_ACTIVE_KEY
        ) {
          const existing = cursor.value;
          const validation = validateMigrationOperationRecord(existing);
          if (!validation.valid || key !== operationStorageKey(existing?.operation_id)) {
            scanError = journalError(
              "An existing migration journal record is malformed; preparation is blocked.",
              "INVALID_JOURNAL",
              { storage_key: key, errors: validation.errors }
            );
          } else if (!MIGRATION_OPERATION_TERMINAL_STATES.includes(existing.state)) {
            scanError = journalError(
              "A nonterminal migration journal record already exists.",
              "OPERATION_ALREADY_ACTIVE",
              { operation_id: existing.operation_id, state: existing.state }
            );
          }
        }

        if (scanError) {
          abort(scanError);
          return;
        }
        cursor.continue();
      };
      cursorRequest.onerror = () => abort(cursorRequest.error);
    },
  });
}

/**
 * Safely cancel only a PREPARED operation. The snapshot, active pointer,
 * current operation, next record, and append-only event are checked/updated
 * atomically. There is intentionally no API here to transition to WRITING.
 */
export function cancelPreparedMigrationOperationInIndexedDb({
  db,
  operationId,
  ownerId,
  now = () => new Date().toISOString(),
}) {
  try {
    validateDatabase(db);
  } catch (error) {
    return Promise.reject(error);
  }
  if (!isNonEmptyString(operationId) || !isNonEmptyString(ownerId)) {
    return Promise.reject(new TypeError("Operation ID and owner ID are required."));
  }
  if (typeof now !== "function") {
    return Promise.reject(new TypeError("Journal timestamp provider must be a function."));
  }

  return runTransaction({
    db,
    stores: ["metadata"],
    start: ({ transaction, setResult, abort }) => {
      const metadata = transaction.objectStore("metadata");
      const pointerRequest = metadata.get(MIGRATION_OPERATION_ACTIVE_KEY);
      const operationRequest = metadata.get(operationStorageKey(operationId));
      const initialEventRequest = metadata.get(eventStorageKey(operationId, 1));
      let pointerReady = false;
      let operationReady = false;
      let initialEventReady = false;
      let pointer;
      let operation;
      let initialEvent;
      let started = false;

      const maybeCancel = () => {
        if (started || !pointerReady || !operationReady || !initialEventReady) return;
        started = true;
        try {
          if (!validateActivePointer(pointer, operationId, operation?.sequence)) {
            throw journalError(
              "The active migration pointer does not match the requested operation.",
              "INVALID_JOURNAL"
            );
          }
          const currentValidation = validateMigrationOperationRecord(operation);
          const eventValidation = validateMigrationOperationEvent(initialEvent);
          if (
            !currentValidation.valid
            || !eventValidation.valid
            || initialEvent.operation_id !== operationId
            || initialEvent.sequence !== 1
            || initialEvent.from_state !== null
            || initialEvent.to_state !== MIGRATION_OPERATION_STATES.PREPARED
            || initialEvent.owner_id !== operation.owner_id
            || initialEvent.occurred_at !== operation.updated_at
          ) {
            throw journalError(
              "The migration operation record or its initial event is malformed.",
              "INVALID_JOURNAL",
              {
                record_errors: currentValidation.errors,
                event_errors: eventValidation.errors,
              }
            );
          }
          if (ownerId !== operation.owner_id) {
            throw journalError(
              "The cancellation owner does not match the operation owner.",
              "INVALID_JOURNAL"
            );
          }
          if (
            operation.state !== MIGRATION_OPERATION_STATES.PREPARED
            || operation.writes_started !== false
          ) {
            throw journalError(
              "Only a PREPARED operation with no migration writes can be cancelled.",
              "INVALID_STATE_TRANSITION"
            );
          }

          const timestamp = now();
          if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp))) {
            throw new TypeError("Journal timestamp provider returned an invalid timestamp.");
          }

          const next = {
            ...operation,
            state: MIGRATION_OPERATION_STATES.CANCELLED,
            updated_at: timestamp,
            terminal_at: timestamp,
            sequence: operation.sequence + 1,
          };
          const event = makeEvent({
            operationId,
            sequence: next.sequence,
            fromState: operation.state,
            toState: next.state,
            eventType: "CANCELLED",
            timestamp,
            ownerId,
            details: null,
          });
          const transition = validateMigrationOperationTransition(operation, next, event);
          if (!transition.valid) {
            throw journalError(
              "The cancellation transition failed state-machine validation.",
              "INVALID_STATE_TRANSITION",
              { errors: transition.errors }
            );
          }

          const snapshotRequest = metadata.get(operation.snapshot_storage_key);
          snapshotRequest.onsuccess = () => {
            try {
              validateSnapshotForOperation(snapshotRequest.result, {
                operationId,
                snapshotId: operation.snapshot_id,
                storageKey: operation.snapshot_storage_key,
              });
              metadata.add(event, eventStorageKey(operationId, next.sequence));
              metadata.put(next, operationStorageKey(operationId));
              metadata.delete(MIGRATION_OPERATION_ACTIVE_KEY);
              setResult({
                status: MIGRATION_OPERATION_STATES.CANCELLED,
                operation_id: operationId,
                sequence: next.sequence,
              });
            } catch (error) {
              abort(error);
            }
          };
          snapshotRequest.onerror = () => abort(snapshotRequest.error);
        } catch (error) {
          abort(error);
        }
      };

      pointerRequest.onsuccess = () => {
        pointer = pointerRequest.result;
        pointerReady = true;
        maybeCancel();
      };
      pointerRequest.onerror = () => abort(pointerRequest.error);

      operationRequest.onsuccess = () => {
        operation = operationRequest.result;
        operationReady = true;
        maybeCancel();
      };
      operationRequest.onerror = () => abort(operationRequest.error);

      initialEventRequest.onsuccess = () => {
        initialEvent = initialEventRequest.result;
        initialEventReady = true;
        maybeCancel();
      };
      initialEventRequest.onerror = () => abort(initialEventRequest.error);
    },
  });
}

export default {
  prepareMigrationOperationInIndexedDb,
  cancelPreparedMigrationOperationInIndexedDb,
};
