/**
 * IRON RABBIT — READ-ONLY MIGRATION STARTUP GATE
 *
 * Inspects the durable M4 journal before any migration or normal startup work.
 * This module never changes IndexedDB, starts a migration, or restores data.
 * Recovery capabilities are created only after a complete journal/snapshot
 * validation and are intentionally opaque to callers.
 */
import {
  MIGRATION_OPERATION_STATES as STATES,
  MIGRATION_OPERATION_TERMINAL_STATES,
  validateMigrationOperationEvent,
  validateMigrationOperationRecord,
} from "../hierarchy/migrationOperationJournalSchema";
import {
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  validateMigrationSnapshot,
} from "../hierarchy/migrationSnapshotSchema";

export const MIGRATION_STARTUP_GATE_OUTCOMES = Object.freeze({
  ALLOW_NORMAL_STARTUP: "ALLOW_NORMAL_STARTUP",
  PREPARED_REQUIRES_CANCELLATION: "PREPARED_REQUIRES_CANCELLATION",
  RECOVERY_REQUIRED: "RECOVERY_REQUIRED",
  RECOVERY_CONFLICT: "RECOVERY_CONFLICT",
  MIGRATION_BLOCKED: "MIGRATION_BLOCKED",
  INVALID_SNAPSHOT: "INVALID_SNAPSHOT",
  INVALID_JOURNAL: "INVALID_JOURNAL",
  STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",
  TRANSACTION_ABORTED: "TRANSACTION_ABORTED",
});

export const MIGRATION_OPERATION_ACTIVE_KEY = "migration_operation:active";
export const MIGRATION_OPERATION_KEY_PREFIX = "migration_operation:";
export const MIGRATION_OPERATION_EVENT_KEY_PREFIX = "migration_operation_event:";
export const MIGRATION_SNAPSHOT_KEY_PREFIX = "migration_snapshot:";

const ACTIVE_POINTER_SCHEMA = "iron-rabbit-migration-operation-active";
const ACTIVE_POINTER_VERSION = 1;
const REQUIRED_STORES = ["notes", "settings", "hierarchy", "metadata"];
const RECOVERY_CAPABILITIES = new WeakMap();

const isPlainObject = value => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const isNonEmptyString = value => typeof value === "string" && value.trim().length > 0;
const operationKey = id => MIGRATION_OPERATION_KEY_PREFIX + id;
const eventKey = (id, sequence) =>
  MIGRATION_OPERATION_EVENT_KEY_PREFIX + id + ":" + sequence;

function result(outcome, details = {}) {
  return { outcome, ...details };
}

function validateDatabase(db) {
  if (!db || typeof db.transaction !== "function" || !db.objectStoreNames ||
      !REQUIRED_STORES.every(name => db.objectStoreNames.contains(name))) {
    const error = new Error("The required Iron Rabbit IndexedDB stores are unavailable.");
    error.code = MIGRATION_STARTUP_GATE_OUTCOMES.STORAGE_UNAVAILABLE;
    throw error;
  }
}

function validatePointer(pointer, operation) {
  return isPlainObject(pointer) &&
    pointer.schema === ACTIVE_POINTER_SCHEMA &&
    pointer.version === ACTIVE_POINTER_VERSION &&
    pointer.operation_id === operation.operation_id &&
    pointer.operation_storage_key === operationKey(operation.operation_id) &&
    pointer.sequence === operation.sequence &&
    pointer.updated_at === operation.updated_at;
}

function validateSnapshot(snapshot, operation) {
  const validation = validateMigrationSnapshot(snapshot);
  if (!validation.valid || !validation.ready ||
      snapshot.status !== MIGRATION_SNAPSHOT_READY ||
      snapshot.operation_id !== operation.operation_id ||
      snapshot.snapshot_id !== operation.snapshot_id ||
      operation.snapshot_storage_key !== MIGRATION_SNAPSHOT_KEY_PREFIX + operation.snapshot_id) {
    return { valid: false, errors: validation.errors || ["Snapshot identity or status is invalid."] };
  }

  try {
    const payload = { ...snapshot };
    delete payload.payload_sha256;
    const digest = computeMigrationSnapshotDigestSync(payload);
    if (digest !== snapshot.payload_sha256) {
      return { valid: false, errors: ["Snapshot SHA-256 digest does not match its payload."] };
    }
    return { valid: true, digest };
  } catch (error) {
    return { valid: false, errors: [error.message] };
  }
}

const ALLOWED_EVENT_TRANSITIONS = Object.freeze({
  [STATES.PREPARED]: [STATES.WRITING, STATES.CANCELLED, STATES.BLOCKED],
  [STATES.WRITING]: [
    STATES.WRITING, STATES.COMMITTED, STATES.RECOVERY_REQUIRED, STATES.CONFLICT,
  ],
  [STATES.RECOVERY_REQUIRED]: [STATES.ROLLED_BACK, STATES.CONFLICT],
});

function validateEventChain(operation, events) {
  const errors = [];
  if (!Array.isArray(events) || events.length !== operation.sequence) {
    return { valid: false, errors: ["Journal event count does not match operation sequence."] };
  }

  const orderedEvents = [...events].sort((left, right) => left.sequence - right.sequence);
  let previousState = null;
  let previousTime = null;
  for (let index = 0; index < orderedEvents.length; index += 1) {
    const event = orderedEvents[index];
    const expectedSequence = index + 1;
    const validation = validateMigrationOperationEvent(event);
    errors.push(...validation.errors.map(item => "Event " + expectedSequence + ": " + item));
    if (!validation.valid) continue;
    if (event.operation_id !== operation.operation_id ||
        event.sequence !== expectedSequence ||
        event.from_state !== previousState) {
      errors.push("Journal event sequence or state chain is inconsistent.");
    }
    if (previousTime !== null && Date.parse(event.occurred_at) < previousTime) {
      errors.push("Journal event timestamps move backwards.");
    }
    if (previousState === null) {
      if (event.to_state !== STATES.PREPARED) {
        errors.push("The initial journal event must enter PREPARED.");
      }
    } else if (!(ALLOWED_EVENT_TRANSITIONS[previousState] || []).includes(event.to_state)) {
      errors.push("Journal event contains a disallowed state transition.");
    }
    if (previousState === STATES.WRITING && event.to_state === STATES.WRITING &&
        event.event_type !== "MIGRATION_PROGRESS") {
      errors.push("WRITING progress event type is invalid.");
    }
    previousState = event.to_state;
    previousTime = Date.parse(event.occurred_at);
  }

  const finalEvent = orderedEvents[orderedEvents.length - 1];
  if (previousState !== operation.state ||
      finalEvent?.occurred_at !== operation.updated_at ||
      finalEvent?.owner_id !== operation.owner_id) {
    errors.push("Final journal event does not match the current operation record.");
  }
  return { valid: errors.length === 0, errors };
}

function makeRecoveryCapability(operation) {
  const capability = Object.freeze({});
  RECOVERY_CAPABILITIES.set(capability, Object.freeze({
    operation_id: operation.operation_id,
    sequence: operation.sequence,
    snapshot_id: operation.snapshot_id,
    state: operation.state,
  }));
  return capability;
}

/**
 * Return the operation identity carried by a gate-issued recovery capability.
 * This is only an identity lookup: a future recovery transaction MUST re-read
 * and revalidate the active pointer, operation, event chain, and snapshot in
 * that same IndexedDB transaction before performing any write.
 */
export function getMigrationRecoveryCapabilityContext(capability) {
  return RECOVERY_CAPABILITIES.get(capability) || null;
}

/**
 * Revalidate a gate-issued recovery capability inside the caller's native
 * read/write transaction. The caller must include notes, settings, hierarchy,
 * and metadata in that transaction. onAuthorized runs synchronously while the
 * transaction is active, so recovery writes can be queued in that same atomic
 * transaction. Promise-returning callbacks are rejected.
 *
 * This is an internal transaction boundary, not a general-purpose write API.
 */
export function revalidateMigrationRecoveryCapabilityInTransaction({
  transaction,
  capability,
  onAuthorized,
  onRejected = () => {},
}) {
  const reject = error => {
    try { onRejected(error); } catch { /* preserve fail-closed transaction abort */ }
    try { transaction.abort(); } catch { /* transaction may already be inactive */ }
  };

  const capabilityContext = RECOVERY_CAPABILITIES.get(capability);
  if (!capabilityContext) {
    reject(new Error("A valid gate-issued migration recovery capability is required."));
    return;
  }
  if (!transaction || transaction.mode !== "readwrite" ||
      !transaction.objectStoreNames ||
      !REQUIRED_STORES.every(name => transaction.objectStoreNames.contains(name)) ||
      typeof onAuthorized !== "function" || typeof onRejected !== "function") {
    reject(new Error("Recovery requires a read/write transaction covering all protected stores and callbacks."));
    return;
  }

  let settled = false;
  let pointerReady = false;
  let cursorReady = false;
  let snapshotReady = false;
  let snapshotRequested = false;
  let pointer;
  let snapshot;
  let activeOperation = null;
  const operations = new Map();
  const events = new Map();

  const fail = message => {
    if (settled) return;
    settled = true;
    reject(new Error(message));
  };

  const finish = () => {
    if (settled || !pointerReady || !cursorReady) return;

    if (!isPlainObject(pointer) || !isNonEmptyString(pointer.operation_id)) {
      fail("The active migration pointer is missing or malformed.");
      return;
    }
    activeOperation = operations.get(pointer.operation_id) || null;
    if (!activeOperation) {
      fail("The active migration pointer does not reference an operation.");
      return;
    }
    if (!snapshotRequested) {
      snapshotRequested = true;
      const snapshotRequest = transaction.objectStore("metadata").get(activeOperation.snapshot_storage_key);
      snapshotRequest.onsuccess = () => {
        snapshot = snapshotRequest.result;
        snapshotReady = true;
        finish();
      };
      snapshotRequest.onerror = () => fail("Unable to re-read the migration snapshot.");
      return;
    }
    if (!snapshotReady) return;

    for (const [eventOperationId] of events) {
      if (!operations.has(eventOperationId)) {
        fail("A migration event exists without its operation record.");
        return;
      }
    }
    for (const [id, operation] of operations) {
      const validation = validateMigrationOperationRecord(operation);
      if (!validation.valid) {
        fail("Migration operation " + id + " is invalid: " + validation.errors.join("; "));
        return;
      }
      const chain = validateEventChain(operation, events.get(id) || []);
      if (!chain.valid) {
        fail("Migration operation " + id + " has an invalid event chain: " + chain.errors.join("; "));
        return;
      }
    }

    if (!isPlainObject(pointer) || !isNonEmptyString(pointer.operation_id)) {
      fail("The active migration pointer is missing or malformed.");
      return;
    }
    activeOperation = operations.get(pointer.operation_id) || null;
    if (!activeOperation) {
      fail("The active migration pointer does not reference an operation.");
      return;
    }
    if (!validatePointer(pointer, activeOperation)) {
      fail("The active migration pointer does not match the operation record.");
      return;
    }
    if (activeOperation.operation_id !== capabilityContext.operation_id ||
        activeOperation.sequence !== capabilityContext.sequence ||
        activeOperation.snapshot_id !== capabilityContext.snapshot_id ||
        activeOperation.state !== capabilityContext.state ||
        ![STATES.WRITING, STATES.RECOVERY_REQUIRED].includes(activeOperation.state)) {
      fail("The recovery capability is stale or does not match the active operation.");
      return;
    }
    for (const [id, operation] of operations) {
      if (id !== activeOperation.operation_id &&
          !MIGRATION_OPERATION_TERMINAL_STATES.includes(operation.state)) {
        fail("Another nonterminal migration operation exists.");
        return;
      }
    }
    const snapshotValidation = validateSnapshot(snapshot, activeOperation);
    if (!snapshotValidation.valid) {
      fail("The active migration snapshot is invalid: " + snapshotValidation.errors.join("; "));
      return;
    }

    settled = true;
    try {
      const callbackResult = onAuthorized({
        transaction,
        operation: activeOperation,
        snapshot,
      });
      if (callbackResult && typeof callbackResult.then === "function") {
        throw new Error("The authorized recovery callback must be synchronous.");
      }
    } catch (error) {
      reject(error);
    }
  };

  try {
    const metadata = transaction.objectStore("metadata");
    const pointerRequest = metadata.get(MIGRATION_OPERATION_ACTIVE_KEY);
    const cursorRequest = metadata.openCursor();

    pointerRequest.onsuccess = () => {
      pointer = pointerRequest.result;
      pointerReady = true;
      finish();
    };
    pointerRequest.onerror = () => fail("Unable to re-read the active migration pointer.");

    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        cursorReady = true;
        finish();
        return;
      }

      const key = cursor.primaryKey;
      if (typeof key === "string" &&
          key.startsWith(MIGRATION_OPERATION_KEY_PREFIX) &&
          key !== MIGRATION_OPERATION_ACTIVE_KEY) {
        const operation = cursor.value;
        if (!isPlainObject(operation) || !isNonEmptyString(operation.operation_id) ||
            key !== operationKey(operation.operation_id) ||
            operations.has(operation.operation_id)) {
          fail("A malformed or duplicate migration operation record was found.");
          return;
        }
        operations.set(operation.operation_id, operation);
      } else if (typeof key === "string" &&
          key.startsWith(MIGRATION_OPERATION_EVENT_KEY_PREFIX)) {
        const event = cursor.value;
        if (!isPlainObject(event) || !isNonEmptyString(event.operation_id) ||
            !Number.isInteger(event.sequence) ||
            key !== eventKey(event.operation_id, event.sequence)) {
          fail("A malformed migration operation event key was found.");
          return;
        }
        const list = events.get(event.operation_id) || [];
        list.push(event);
        events.set(event.operation_id, list);
      }
      cursor.continue();
    };
    cursorRequest.onerror = () => fail("Unable to re-read the migration journal.");
  } catch (error) {
    fail(error.message);
  }
}

function inspectMetadata(db) {
  return new Promise(resolve => {
    let transaction;
    let settled = false;
    let operationError = null;
    const operations = new Map();
    const events = new Map();
    let pointer;
    let pointerReady = false;
    let cursorReady = false;
    let snapshotReady = false;
    let snapshot;
    let activeOperation = null;
    let transactionComplete = false;

    const finish = () => {
      if (settled || !transactionComplete || !pointerReady || !cursorReady ||
          (activeOperation && !snapshotReady)) return;
      settled = true;

      const failClosed = (outcome, errors = [], extra = {}) =>
        resolve(result(outcome, { errors, ...extra }));

      for (const [eventOperationId] of events) {
        if (!operations.has(eventOperationId)) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            ["A migration event exists without its operation record."],
            { operation_id: eventOperationId });
          return;
        }
      }
      for (const [id, operation] of operations) {
        const validation = validateMigrationOperationRecord(operation);
        if (!validation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            validation.errors, { operation_id: id });
          return;
        }
        const chainValidation = validateEventChain(operation, events.get(id) || []);
        if (!chainValidation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            chainValidation.errors, { operation_id: id });
          return;
        }
      }

      if (activeOperation) {
        const operationValidation = validateMigrationOperationRecord(activeOperation);
        if (!operationValidation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            operationValidation.errors, { operation_id: activeOperation.operation_id });
          return;
        }
        const chain = events.get(activeOperation.operation_id) || [];
        const chainValidation = validateEventChain(activeOperation, chain);
        if (!chainValidation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            chainValidation.errors, { operation_id: activeOperation.operation_id });
          return;
        }
        if (!validatePointer(pointer, activeOperation)) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            ["Active pointer does not match the operation record."],
            { operation_id: activeOperation.operation_id });
          return;
        }
        const snapshotValidation = validateSnapshot(snapshot, activeOperation);
        if (!snapshotValidation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_SNAPSHOT,
            snapshotValidation.errors, { operation_id: activeOperation.operation_id });
          return;
        }

        const details = {
          operation_id: activeOperation.operation_id,
          state: activeOperation.state,
          sequence: activeOperation.sequence,
          snapshot_id: activeOperation.snapshot_id,
        };
        for (const [otherId, otherOperation] of operations) {
          if (otherId !== activeOperation.operation_id &&
              !MIGRATION_OPERATION_TERMINAL_STATES.includes(otherOperation.state)) {
            failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
              ["Another nonterminal operation exists beside the active operation."],
              { operation_id: otherId, state: otherOperation.state });
            return;
          }
        }
        if (activeOperation.state === STATES.PREPARED) {
          resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.PREPARED_REQUIRES_CANCELLATION, details));
          return;
        }
        if (activeOperation.state === STATES.WRITING ||
            activeOperation.state === STATES.RECOVERY_REQUIRED) {
          resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.RECOVERY_REQUIRED, {
            ...details,
            capability: makeRecoveryCapability(activeOperation),
          }));
          return;
        }
        if (activeOperation.state === STATES.CONFLICT) {
          resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.RECOVERY_CONFLICT, details));
          return;
        }
        if (activeOperation.state === STATES.BLOCKED) {
          resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.MIGRATION_BLOCKED, details));
          return;
        }
        failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
          ["A terminal operation must not retain the active pointer."], details);
        return;
      }

      if (pointer !== undefined) {
        failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
          ["The active pointer does not reference a valid operation."]);
        return;
      }

      for (const [id, operation] of operations) {
        const validation = validateMigrationOperationRecord(operation);
        if (!validation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            validation.errors, { operation_id: id });
          return;
        }
        const chainValidation = validateEventChain(operation, events.get(id) || []);
        if (!chainValidation.valid) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            chainValidation.errors, { operation_id: id });
          return;
        }
        if (!MIGRATION_OPERATION_TERMINAL_STATES.includes(operation.state)) {
          failClosed(MIGRATION_STARTUP_GATE_OUTCOMES.INVALID_JOURNAL,
            ["A nonterminal operation exists without the active pointer."],
            { operation_id: id, state: operation.state });
          return;
        }
        if (operation.state === STATES.CONFLICT) {
          resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.RECOVERY_CONFLICT, {
            operation_id: id, state: operation.state, sequence: operation.sequence,
          }));
          return;
        }
        if (operation.state === STATES.BLOCKED) {
          resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.MIGRATION_BLOCKED, {
            operation_id: id, state: operation.state, sequence: operation.sequence,
          }));
          return;
        }
      }
      resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.ALLOW_NORMAL_STARTUP));
    };

    try {
      transaction = db.transaction(["metadata"], "readonly");
      const metadata = transaction.objectStore("metadata");
      const pointerRequest = metadata.get(MIGRATION_OPERATION_ACTIVE_KEY);
      const cursorRequest = metadata.openCursor();

      pointerRequest.onsuccess = () => {
        pointer = pointerRequest.result;
        pointerReady = true;
        if (isPlainObject(pointer) && isNonEmptyString(pointer.operation_id)) {
          activeOperation = operations.get(pointer.operation_id) || null;
          // Cursor may not have populated the operation map yet. Resolve after
          // cursor completion and select the operation there.
        }
        finish();
      };
      pointerRequest.onerror = () => {
        operationError = pointerRequest.error;
        try { transaction.abort(); } catch { /* transaction already closed */ }
      };

      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) {
          cursorReady = true;
          if (isPlainObject(pointer) && isNonEmptyString(pointer.operation_id)) {
            activeOperation = operations.get(pointer.operation_id) || null;
          }
          if (activeOperation) {
            const request = metadata.get(activeOperation.snapshot_storage_key);
            request.onsuccess = () => {
              snapshot = request.result;
              snapshotReady = true;
              finish();
            };
            request.onerror = () => {
              operationError = request.error;
              try { transaction.abort(); } catch { /* transaction already closed */ }
            };
          } else {
            snapshotReady = true;
          }
          finish();
          return;
        }

        const key = cursor.primaryKey;
        if (typeof key === "string" && key.startsWith(MIGRATION_OPERATION_KEY_PREFIX) &&
            key !== MIGRATION_OPERATION_ACTIVE_KEY) {
          const operation = cursor.value;
          if (!isPlainObject(operation) || !isNonEmptyString(operation.operation_id) ||
              key !== operationKey(operation.operation_id) || operations.has(operation.operation_id)) {
            operationError = new Error("A malformed or duplicate migration operation record was found.");
            try { transaction.abort(); } catch { /* transaction already closed */ }
            return;
          }
          operations.set(operation.operation_id, operation);
        } else if (typeof key === "string" && key.startsWith(MIGRATION_OPERATION_EVENT_KEY_PREFIX)) {
          const event = cursor.value;
          if (!isPlainObject(event) || !isNonEmptyString(event.operation_id) ||
              !Number.isInteger(event.sequence) ||
              key !== eventKey(event.operation_id, event.sequence)) {
            operationError = new Error("A malformed migration operation event key was found.");
            try { transaction.abort(); } catch { /* transaction already closed */ }
            return;
          }
          const list = events.get(event.operation_id) || [];
          list.push(event);
          events.set(event.operation_id, list);
        }
        cursor.continue();
      };
      cursorRequest.onerror = () => {
        operationError = cursorRequest.error;
        try { transaction.abort(); } catch { /* transaction already closed */ }
      };

      transaction.oncomplete = () => {
        transactionComplete = true;
        finish();
      };
      transaction.onerror = () => {
        if (settled) return;
        settled = true;
        resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.TRANSACTION_ABORTED, {
          message: operationError?.message || transaction.error?.message || "IndexedDB read transaction failed.",
        }));
      };
      transaction.onabort = () => {
        if (settled) return;
        settled = true;
        resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.TRANSACTION_ABORTED, {
          message: operationError?.message || transaction.error?.message || "IndexedDB read transaction was aborted.",
        }));
      };
    } catch (error) {
      if (!settled) {
        settled = true;
        resolve(result(MIGRATION_STARTUP_GATE_OUTCOMES.STORAGE_UNAVAILABLE, {
          message: error.message,
        }));
      }
    }
  });
}

/**
 * Inspect the M4 startup journal using a read-only native IndexedDB
 * transaction. No application startup integration is performed here.
 */
export function inspectMigrationStartupGateInIndexedDb({ db }) {
  try {
    validateDatabase(db);
  } catch (error) {
    return Promise.resolve(result(
      MIGRATION_STARTUP_GATE_OUTCOMES.STORAGE_UNAVAILABLE,
      { message: error.message }
    ));
  }
  return inspectMetadata(db);
}

export default inspectMigrationStartupGateInIndexedDb;
