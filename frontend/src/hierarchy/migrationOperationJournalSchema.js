import { validateMigrationExpectedStateManifest } from "./migrationExpectedStateSchema";

/**
 * IRON RABBIT — MIGRATION OPERATION JOURNAL SCHEMA
 *
 * Pure validation and state-transition helpers. This module does not access
 * IndexedDB, create an operation, authorize migration, or run recovery.
 */

export const MIGRATION_OPERATION_SCHEMA = "iron-rabbit-migration-operation";
export const MIGRATION_OPERATION_VERSION = 1;
export const MIGRATION_OPERATION_EVENT_SCHEMA = "iron-rabbit-migration-operation-event";
export const MIGRATION_OPERATION_EVENT_VERSION = 1;

export const MIGRATION_OPERATION_STATES = Object.freeze({
  PREPARED: "PREPARED",
  WRITING: "WRITING",
  RECOVERY_REQUIRED: "RECOVERY_REQUIRED",
  COMMITTED: "COMMITTED",
  CANCELLED: "CANCELLED",
  ROLLED_BACK: "ROLLED_BACK",
  CONFLICT: "CONFLICT",
  BLOCKED: "BLOCKED",
});

export const MIGRATION_OPERATION_TERMINAL_STATES = Object.freeze([
  MIGRATION_OPERATION_STATES.COMMITTED,
  MIGRATION_OPERATION_STATES.CANCELLED,
  MIGRATION_OPERATION_STATES.ROLLED_BACK,
  MIGRATION_OPERATION_STATES.CONFLICT,
  MIGRATION_OPERATION_STATES.BLOCKED,
]);

const ALLOWED_TRANSITIONS = Object.freeze({
  [MIGRATION_OPERATION_STATES.PREPARED]: Object.freeze([
    MIGRATION_OPERATION_STATES.WRITING,
    MIGRATION_OPERATION_STATES.CANCELLED,
    MIGRATION_OPERATION_STATES.BLOCKED,
  ]),
  [MIGRATION_OPERATION_STATES.WRITING]: Object.freeze([
    MIGRATION_OPERATION_STATES.WRITING,
    MIGRATION_OPERATION_STATES.COMMITTED,
    MIGRATION_OPERATION_STATES.RECOVERY_REQUIRED,
    MIGRATION_OPERATION_STATES.CONFLICT,
  ]),
  [MIGRATION_OPERATION_STATES.RECOVERY_REQUIRED]: Object.freeze([
    MIGRATION_OPERATION_STATES.ROLLED_BACK,
    MIGRATION_OPERATION_STATES.CONFLICT,
  ]),
});

const isPlainObject = value => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isNonEmptyString = value =>
  typeof value === "string" && value.trim().length > 0;

const isTimestamp = value =>
  isNonEmptyString(value) && !Number.isNaN(Date.parse(value));

const hasOwn = (value, key) =>
  Object.prototype.hasOwnProperty.call(value, key);

function validateExpectedStateManifest(manifest, errors) {
  if (manifest === null) return;
  if (!isPlainObject(manifest)) {
    errors.push("Expected-state manifest must be a plain object or null.");
    return;
  }

  // C5's complete, versioned manifest is the recovery-authoritative format.
  // Keep the earlier compact journal shape readable for existing PREPARED
  // records/tests, but recovery must separately require the complete C5 shape.
  if (hasOwn(manifest, "schema") || hasOwn(manifest, "stores")) {
    const validation = validateMigrationExpectedStateManifest(manifest);
    errors.push(...validation.errors.map(error => "Expected-state manifest: " + error));
    return;
  }

  // Legacy compact shape retained only for backwards-compatible journal
  // validation. It is not sufficient evidence for C5 automatic recovery.
  if (!Number.isInteger(manifest.revision) || manifest.revision < 0) {
    errors.push("Expected-state manifest revision must be a non-negative integer.");
  }
  if (!isPlainObject(manifest.records)) {
    errors.push("Expected-state manifest records must be a plain object.");
    return;
  }
  Object.entries(manifest.records).forEach(([key, digest]) => {
    if (!isNonEmptyString(key) || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
      errors.push("Expected-state manifest contains an invalid record digest.");
    }
  });
}

/**
 * Validate the durable current-state record. Digest validation of the
 * referenced C5 snapshot remains the responsibility of the snapshot module
 * and the journal transaction coordinator.
 */
export function validateMigrationOperationRecord(record) {
  const errors = [];
  if (!isPlainObject(record)) {
    return { valid: false, errors: ["Operation record must be a plain object."] };
  }

  if (record.schema !== MIGRATION_OPERATION_SCHEMA) {
    errors.push("Unsupported migration operation schema.");
  }
  if (record.version !== MIGRATION_OPERATION_VERSION) {
    errors.push("Unsupported migration operation version.");
  }
  if (!isNonEmptyString(record.operation_id)) errors.push("Operation ID is missing.");
  if (!isNonEmptyString(record.migration_kind)) errors.push("Migration kind is missing.");
  if (!isNonEmptyString(record.snapshot_id)) errors.push("Snapshot ID is missing.");
  if (
    !isNonEmptyString(record.snapshot_storage_key) ||
    record.snapshot_storage_key !== "migration_snapshot:" + record.snapshot_id
  ) {
    errors.push("Snapshot storage key does not match the snapshot ID.");
  }
  if (!Object.values(MIGRATION_OPERATION_STATES).includes(record.state)) {
    errors.push("Unknown migration operation state.");
  }
  if (!isTimestamp(record.created_at)) errors.push("Operation creation timestamp is invalid.");
  if (!isTimestamp(record.updated_at)) errors.push("Operation update timestamp is invalid.");
  if (
    isTimestamp(record.created_at) &&
    isTimestamp(record.updated_at) &&
    Date.parse(record.updated_at) < Date.parse(record.created_at)
  ) {
    errors.push("Operation update timestamp precedes its creation timestamp.");
  }
  if (typeof record.writes_started !== "boolean") {
    errors.push("Operation writes_started flag must be boolean.");
  }
  if (!Number.isInteger(record.sequence) || record.sequence < 1) {
    errors.push("Operation sequence must be a positive integer.");
  }
  if (!isNonEmptyString(record.owner_id)) errors.push("Operation owner ID is missing.");
  if (!isNonEmptyString(record.migration_version)) errors.push("Migration version is missing.");

  if (record.state === MIGRATION_OPERATION_STATES.PREPARED ||
      record.state === MIGRATION_OPERATION_STATES.CANCELLED ||
      record.state === MIGRATION_OPERATION_STATES.BLOCKED) {
    if (record.writes_started !== false) {
      errors.push(record.state + " state cannot claim that migration writes started.");
    }
  }
  if ([
    MIGRATION_OPERATION_STATES.WRITING,
    MIGRATION_OPERATION_STATES.RECOVERY_REQUIRED,
    MIGRATION_OPERATION_STATES.COMMITTED,
    MIGRATION_OPERATION_STATES.ROLLED_BACK,
    MIGRATION_OPERATION_STATES.CONFLICT,
  ].includes(record.state) && record.writes_started !== true) {
    errors.push(record.state + " state requires writes_started to be true.");
  }

  if (!hasOwn(record, "expected_state")) {
    errors.push("Expected-state manifest field is missing.");
  } else {
    validateExpectedStateManifest(record.expected_state, errors);
    const requiresCompleteExpectedState = [
      MIGRATION_OPERATION_STATES.WRITING,
      MIGRATION_OPERATION_STATES.RECOVERY_REQUIRED,
      MIGRATION_OPERATION_STATES.COMMITTED,
      MIGRATION_OPERATION_STATES.ROLLED_BACK,
      MIGRATION_OPERATION_STATES.CONFLICT,
    ].includes(record.state);
    if (requiresCompleteExpectedState) {
      const expectedStateValidation = validateMigrationExpectedStateManifest(record.expected_state);
      if (!expectedStateValidation.valid) {
        errors.push(
          record.state + " state requires a complete, valid C5 expected-state manifest."
        );
      }
    }
  }

  if (record.terminal_at !== null && record.terminal_at !== undefined && !isTimestamp(record.terminal_at)) {
    errors.push("Terminal timestamp is invalid.");
  }
  if (MIGRATION_OPERATION_TERMINAL_STATES.includes(record.state) && !isTimestamp(record.terminal_at)) {
    errors.push("Terminal operation state requires a terminal timestamp.");
  }
  if (!MIGRATION_OPERATION_TERMINAL_STATES.includes(record.state) &&
      record.terminal_at !== null && record.terminal_at !== undefined) {
    errors.push("Nonterminal operation state cannot have a terminal timestamp.");
  }

  if (record.failure !== null && record.failure !== undefined && !isPlainObject(record.failure)) {
    errors.push("Failure details must be a plain object or null.");
  }

  return { valid: errors.length === 0, errors };
}

/** Validate one append-only transition event. */
export function validateMigrationOperationEvent(event) {
  const errors = [];
  if (!isPlainObject(event)) {
    return { valid: false, errors: ["Operation event must be a plain object."] };
  }

  if (event.schema !== MIGRATION_OPERATION_EVENT_SCHEMA) {
    errors.push("Unsupported migration operation event schema.");
  }
  if (event.version !== MIGRATION_OPERATION_EVENT_VERSION) {
    errors.push("Unsupported migration operation event version.");
  }
  if (!isNonEmptyString(event.operation_id)) errors.push("Event operation ID is missing.");
  if (!Number.isInteger(event.sequence) || event.sequence < 1) {
    errors.push("Event sequence must be a positive integer.");
  }
  if (event.from_state !== null &&
      !Object.values(MIGRATION_OPERATION_STATES).includes(event.from_state)) {
    errors.push("Event from_state is invalid.");
  }
  if (!Object.values(MIGRATION_OPERATION_STATES).includes(event.to_state)) {
    errors.push("Event to_state is invalid.");
  }
  if (!isNonEmptyString(event.event_type)) errors.push("Event type is missing.");
  if (!isTimestamp(event.occurred_at)) errors.push("Event timestamp is invalid.");
  if (!isNonEmptyString(event.owner_id)) errors.push("Event owner ID is missing.");
  if (event.details !== null && event.details !== undefined && !isPlainObject(event.details)) {
    errors.push("Event details must be a plain object or null.");
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate a proposed operation transition and its matching append-only event.
 * Passing current=null validates the initial PREPARED record/event pair.
 */
export function validateMigrationOperationTransition(current, next, event) {
  const errors = [];
  const nextValidation = validateMigrationOperationRecord(next);
  const eventValidation = validateMigrationOperationEvent(event);
  errors.push(...nextValidation.errors.map(error => "Next record: " + error));
  errors.push(...eventValidation.errors.map(error => "Event: " + error));

  if (!nextValidation.valid || !eventValidation.valid) {
    return { valid: false, errors };
  }

  if (current === null || current === undefined) {
    if (next.state !== MIGRATION_OPERATION_STATES.PREPARED) {
      errors.push("A new operation must begin in PREPARED state.");
    }
    if (next.sequence !== 1 || event.sequence !== 1) {
      errors.push("Initial operation and event sequence must both be 1.");
    }
    if (event.from_state !== null || event.to_state !== next.state) {
      errors.push("Initial event must transition from null to PREPARED.");
    }
    if (event.operation_id !== next.operation_id) {
      errors.push("Initial event operation ID does not match the record.");
    }
    if (event.occurred_at !== next.updated_at || event.owner_id !== next.owner_id) {
      errors.push("Initial event metadata does not match the operation record.");
    }
    return { valid: errors.length === 0, errors };
  }

  const currentValidation = validateMigrationOperationRecord(current);
  errors.push(...currentValidation.errors.map(error => "Current record: " + error));
  if (!currentValidation.valid) return { valid: false, errors };

  if (MIGRATION_OPERATION_TERMINAL_STATES.includes(current.state)) {
    errors.push("Terminal operation records are immutable.");
  }
  if (next.operation_id !== current.operation_id) errors.push("Operation ID cannot change.");
  if (next.migration_kind !== current.migration_kind) errors.push("Migration kind cannot change.");
  if (next.snapshot_id !== current.snapshot_id) errors.push("Snapshot ID cannot change.");
  if (next.snapshot_storage_key !== current.snapshot_storage_key) errors.push("Snapshot storage key cannot change.");
  if (next.created_at !== current.created_at) errors.push("Operation creation timestamp cannot change.");
  if (next.owner_id !== current.owner_id) errors.push("Operation owner ID cannot change.");
  if (next.migration_version !== current.migration_version) errors.push("Migration version cannot change.");
  if (next.sequence !== current.sequence + 1 || event.sequence !== next.sequence) {
    errors.push("Operation and event sequence must advance by exactly one.");
  }
  if (event.operation_id !== current.operation_id) errors.push("Event operation ID does not match the active operation.");
  if (event.from_state !== current.state || event.to_state !== next.state) {
    errors.push("Event transition does not match the current and next operation states.");
  }
  if (event.occurred_at !== next.updated_at || event.owner_id !== next.owner_id) {
    errors.push("Event metadata does not match the next operation record.");
  }
  if (isTimestamp(current.updated_at) && isTimestamp(next.updated_at) &&
      Date.parse(next.updated_at) < Date.parse(current.updated_at)) {
    errors.push("Operation update timestamp cannot move backwards.");
  }

  const allowed = ALLOWED_TRANSITIONS[current.state] || [];
  if (!allowed.includes(next.state)) {
    errors.push("Transition from " + current.state + " to " + next.state + " is not allowed.");
  }

  if (
    current.state === MIGRATION_OPERATION_STATES.PREPARED
    && next.state === MIGRATION_OPERATION_STATES.WRITING
  ) {
    const baseline = validateMigrationExpectedStateManifest(next.expected_state);
    if (!baseline.valid || next.expected_state.revision !== 0) {
      errors.push("The WRITING transition requires a complete revision-zero expected-state baseline.");
    }
  }

  if (
    current.state === MIGRATION_OPERATION_STATES.WRITING
    && next.state === MIGRATION_OPERATION_STATES.WRITING
  ) {
    const currentManifest = validateMigrationExpectedStateManifest(current.expected_state);
    const nextManifest = validateMigrationExpectedStateManifest(next.expected_state);
    if (!currentManifest.valid || !nextManifest.valid) {
      errors.push("WRITING progress requires complete expected-state manifests.");
    } else if (next.expected_state.revision !== current.expected_state.revision + 1) {
      errors.push("WRITING progress must advance the expected-state revision by exactly one.");
    }
    if (event.event_type !== "MIGRATION_PROGRESS") {
      errors.push("A WRITING-to-WRITING event must be MIGRATION_PROGRESS.");
    }
  }

  if (current.writes_started === true && next.writes_started !== true) {
    errors.push("The writes_started marker cannot be cleared.");
  }
  if (current.state === MIGRATION_OPERATION_STATES.PREPARED &&
      next.state === MIGRATION_OPERATION_STATES.WRITING &&
      next.writes_started !== true) {
    errors.push("The WRITING transition must durably set writes_started.");
  }
  if (next.state === MIGRATION_OPERATION_STATES.CANCELLED &&
      (current.state !== MIGRATION_OPERATION_STATES.PREPARED || current.writes_started)) {
    errors.push("An operation can only be cancelled before migration writes begin.");
  }

  return { valid: errors.length === 0, errors };
}
