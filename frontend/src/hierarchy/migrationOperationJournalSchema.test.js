import { buildMigrationExpectedStateManifest } from "./migrationExpectedStateSchema";
import {
  MIGRATION_OPERATION_EVENT_SCHEMA,
  MIGRATION_OPERATION_EVENT_VERSION,
  MIGRATION_OPERATION_SCHEMA,
  MIGRATION_OPERATION_STATES as S,
  MIGRATION_OPERATION_VERSION,
  validateMigrationOperationEvent,
  validateMigrationOperationRecord,
  validateMigrationOperationTransition,
} from "./migrationOperationJournalSchema";

const time1 = "2026-12-08T20:00:00.000Z";
const time2 = "2026-12-08T20:01:00.000Z";

function expectedState(revision = 0) {
  return buildMigrationExpectedStateManifest({
    notes: [],
    settings: { present: false },
    hierarchy: { present: false },
    revision,
    capturedAt: time1,
  });
}

function operation(overrides = {}) {
  return {
    schema: MIGRATION_OPERATION_SCHEMA,
    version: MIGRATION_OPERATION_VERSION,
    operation_id: "operation-1",
    migration_kind: "legacy-to-permanent-id-hierarchy",
    snapshot_id: "snapshot-1",
    snapshot_storage_key: "migration_snapshot:snapshot-1",
    state: S.PREPARED,
    created_at: time1,
    updated_at: time1,
    terminal_at: null,
    writes_started: false,
    sequence: 1,
    owner_id: "tab-1",
    migration_version: "migration-v1",
    expected_state: null,
    failure: null,
    ...overrides,
  };
}

function event(overrides = {}) {
  return {
    schema: MIGRATION_OPERATION_EVENT_SCHEMA,
    version: MIGRATION_OPERATION_EVENT_VERSION,
    operation_id: "operation-1",
    sequence: 1,
    from_state: null,
    to_state: S.PREPARED,
    event_type: "OPERATION_PREPARED",
    occurred_at: time1,
    owner_id: "tab-1",
    details: null,
    ...overrides,
  };
}

function transition(current, nextState, overrides = {}) {
  const isProgress = current.state === S.WRITING && nextState === S.WRITING;
  let nextExpectedState = current.expected_state;
  if (current.state === S.PREPARED && nextState === S.WRITING) {
    nextExpectedState = expectedState(0);
  } else if (isProgress) {
    nextExpectedState = expectedState(current.expected_state.revision + 1);
  }
  const next = operation({
    ...current,
    state: nextState,
    updated_at: time2,
    terminal_at: [
      S.COMMITTED, S.CANCELLED, S.ROLLED_BACK, S.CONFLICT, S.BLOCKED,
    ].includes(nextState) ? time2 : null,
    writes_started: [
      S.WRITING, S.RECOVERY_REQUIRED, S.COMMITTED, S.ROLLED_BACK, S.CONFLICT,
    ].includes(nextState),
    expected_state: nextExpectedState,
    sequence: current.sequence + 1,
    ...overrides,
  });
  const nextEvent = event({
    sequence: next.sequence,
    from_state: current.state,
    to_state: nextState,
    event_type: isProgress ? "MIGRATION_PROGRESS" : "STATE_" + nextState,
    occurred_at: next.updated_at,
    owner_id: next.owner_id,
  });
  return { next, nextEvent };
}

describe("migration operation journal schema", () => {
  test("accepts a well-formed PREPARED operation", () => {
    expect(validateMigrationOperationRecord(operation())).toEqual({
      valid: true,
      errors: [],
    });
  });

  test.each([
    ["unsupported schema", { schema: "other" }, /schema/i],
    ["unsupported version", { version: 99 }, /version/i],
    ["missing operation ID", { operation_id: "" }, /operation ID/i],
    ["missing migration kind", { migration_kind: " " }, /migration kind/i],
    ["missing snapshot ID", { snapshot_id: "" }, /snapshot ID/i],
    ["mismatched snapshot key", { snapshot_storage_key: "migration_snapshot:other" }, /storage key/i],
    ["unknown state", { state: "UNKNOWN" }, /unknown/i],
    ["invalid creation timestamp", { created_at: "not-a-date" }, /creation timestamp/i],
    ["updated timestamp before creation", { updated_at: "2026-12-07T20:00:00.000Z" }, /precedes/i],
    ["non-boolean writes marker", { writes_started: 0 }, /must be boolean/i],
    ["invalid sequence", { sequence: 0 }, /positive integer/i],
    ["missing owner", { owner_id: "" }, /owner ID/i],
    ["missing migration version", { migration_version: "" }, /migration version/i],
    ["prepared with writes started", { writes_started: true }, /cannot claim/i],
    ["writing without writes marker", { state: S.WRITING }, /requires writes_started/i],
    ["missing expected-state field", null, /expected-state manifest field/i],
    ["invalid expected-state revision", { expected_state: { revision: -1, records: {} } }, /revision/i],
    ["invalid expected-state records", { expected_state: { revision: 0, records: [] } }, /records/i],
    ["terminal without timestamp", { state: S.COMMITTED, writes_started: true }, /terminal timestamp/i],
    ["nonterminal with terminal timestamp", { terminal_at: time2 }, /cannot have a terminal timestamp/i],
    ["invalid failure details", { failure: "failure" }, /failure details/i],
  ])("rejects %s", (_label, overrides, expectedError) => {
    const candidate = operation(overrides || {});
    if (_label === "missing expected-state field") delete candidate.expected_state;
    const result = validateMigrationOperationRecord(candidate);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(expectedError);
  });

  test("accepts a valid expected-state manifest", () => {
    expect(validateMigrationOperationRecord(operation({
      expected_state: {
        revision: 2,
        records: {
          "hierarchy:hierarchy_data": "a".repeat(64),
          "notes:note-1": "b".repeat(64),
        },
      },
    })).valid).toBe(true);
  });

  test.each([
    S.WRITING,
    S.RECOVERY_REQUIRED,
    S.COMMITTED,
    S.ROLLED_BACK,
    S.CONFLICT,
  ])("requires a complete C5 expected-state manifest in %s", state => {
    const terminal = [S.COMMITTED, S.ROLLED_BACK, S.CONFLICT].includes(state);
    const base = operation({
      state,
      writes_started: true,
      sequence: state === S.WRITING ? 2 : 3,
      updated_at: time2,
      terminal_at: terminal ? time2 : null,
    });

    expect(validateMigrationOperationRecord({
      ...base,
      expected_state: null,
    }).valid).toBe(false);

    expect(validateMigrationOperationRecord({
      ...base,
      expected_state: { revision: 0, records: {} },
    }).valid).toBe(false);

    expect(validateMigrationOperationRecord({
      ...base,
      expected_state: expectedState(0),
    })).toEqual({ valid: true, errors: [] });
  });

  test("validates append-only event shape", () => {
    expect(validateMigrationOperationEvent(event())).toEqual({
      valid: true,
      errors: [],
    });
    expect(validateMigrationOperationEvent(event({ sequence: -1 })).valid).toBe(false);
    expect(validateMigrationOperationEvent(event({ to_state: "UNKNOWN" })).valid).toBe(false);
    expect(validateMigrationOperationEvent(event({ details: [] })).valid).toBe(false);
  });

  test("accepts the initial null-to-PREPARED record and event", () => {
    expect(validateMigrationOperationTransition(null, operation(), event())).toEqual({
      valid: true,
      errors: [],
    });
  });

  test("requires a new operation to begin in PREPARED with sequence one", () => {
    const invalid = operation({ state: S.WRITING, writes_started: true, expected_state: expectedState(0) });
    const invalidEvent = event({ to_state: S.WRITING });
    const result = validateMigrationOperationTransition(null, invalid, invalidEvent);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/begin in PREPARED/i);
  });

  test("rejects mismatched initial event identity and metadata", () => {
    const result = validateMigrationOperationTransition(
      null,
      operation(),
      event({ operation_id: "another-operation", owner_id: "another-tab" }),
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/does not match/i);
  });

  test.each([
    [S.WRITING, { writes_started: true }],
    [S.CANCELLED, { writes_started: false }],
    [S.BLOCKED, { writes_started: false }],
  ])("accepts PREPARED to %s", (state, overrides) => {
    const current = operation();
    const { next, nextEvent } = transition(current, state, overrides);
    expect(validateMigrationOperationTransition(current, next, nextEvent)).toEqual({
      valid: true,
      errors: [],
    });
  });

  test("accepts WRITING progress only when the complete expected-state revision advances once", () => {
    const current = operation({
      state: S.WRITING,
      writes_started: true,
      sequence: 2,
      updated_at: time2,
      expected_state: expectedState(0),
    });
    const { next, nextEvent } = transition(current, S.WRITING, {
      updated_at: "2026-12-08T20:02:00.000Z",
    });
    expect(next.expected_state.revision).toBe(1);
    expect(validateMigrationOperationTransition(current, next, nextEvent)).toEqual({ valid: true, errors: [] });

    const badRevision = { ...next, expected_state: expectedState(2) };
    expect(validateMigrationOperationTransition(current, badRevision, nextEvent).valid).toBe(false);
    const badEvent = { ...nextEvent, event_type: "STATE_WRITING" };
    expect(validateMigrationOperationTransition(current, next, badEvent).valid).toBe(false);
  });

  test.each([
    [S.COMMITTED, { writes_started: true }],
    [S.RECOVERY_REQUIRED, { writes_started: true }],
    [S.CONFLICT, { writes_started: true }],
  ])("accepts WRITING to %s", (state, overrides) => {
    const current = operation({
      state: S.WRITING,
      writes_started: true,
      sequence: 2,
      updated_at: time2,
      expected_state: expectedState(0),
    });
    const { next, nextEvent } = transition(current, state, {
      updated_at: "2026-12-08T20:02:00.000Z",
      ...overrides,
    });
    expect(validateMigrationOperationTransition(current, next, nextEvent)).toEqual({
      valid: true,
      errors: [],
    });
  });

  test.each([S.ROLLED_BACK, S.CONFLICT])("accepts RECOVERY_REQUIRED to %s", state => {
    const current = operation({
      state: S.RECOVERY_REQUIRED,
      writes_started: true,
      sequence: 3,
      updated_at: "2026-12-08T20:02:00.000Z",
      expected_state: expectedState(1),
    });
    const { next, nextEvent } = transition(current, state, {
      updated_at: "2026-12-08T20:03:00.000Z",
    });
    expect(validateMigrationOperationTransition(current, next, nextEvent)).toEqual({
      valid: true,
      errors: [],
    });
  });

  test.each([
    [S.PREPARED, S.COMMITTED, { writes_started: true }],
    [S.CANCELLED, S.WRITING, { writes_started: true }],
    [S.RECOVERY_REQUIRED, S.COMMITTED, { writes_started: true }],
  ])("rejects illegal transition %s to %s", (from, to, overrides) => {
    const current = operation({
      state: from,
      writes_started: from !== S.PREPARED && from !== S.CANCELLED,
      sequence: from === S.PREPARED ? 1 : 2,
      updated_at: from === S.PREPARED ? time1 : time2,
      terminal_at: from === S.CANCELLED ? time2 : null,
    });
    const { next, nextEvent } = transition(current, to, {
      updated_at: "2026-12-08T20:04:00.000Z",
      ...overrides,
    });
    expect(validateMigrationOperationTransition(current, next, nextEvent).valid).toBe(false);
  });

  test("rejects changing immutable operation identity", () => {
    const current = operation();
    const { next, nextEvent } = transition(current, S.WRITING, {
      writes_started: true,
      snapshot_id: "different-snapshot",
      snapshot_storage_key: "migration_snapshot:different-snapshot",
    });
    const result = validateMigrationOperationTransition(current, next, nextEvent);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/Snapshot ID cannot change/i);
  });

  test("rejects sequence gaps, mismatched events, and backwards timestamps", () => {
    const current = operation();
    const { next, nextEvent } = transition(current, S.WRITING, { writes_started: true });
    next.sequence += 1;
    expect(validateMigrationOperationTransition(current, next, nextEvent).valid).toBe(false);

    const validPair = transition(current, S.WRITING, { writes_started: true });
    validPair.nextEvent.to_state = S.CANCELLED;
    expect(validateMigrationOperationTransition(current, validPair.next, validPair.nextEvent).valid).toBe(false);

    const backwards = transition(current, S.WRITING, {
      writes_started: true,
      updated_at: "2026-12-08T19:59:00.000Z",
    });
    expect(validateMigrationOperationTransition(current, backwards.next, backwards.nextEvent).valid).toBe(false);
  });

  test("never allows writes_started to be cleared or cancellation after writes begin", () => {
    const current = operation({
      state: S.WRITING,
      writes_started: true,
      sequence: 2,
      updated_at: time2,
    });
    const cleared = transition(current, S.RECOVERY_REQUIRED, {
      writes_started: false,
      updated_at: "2026-12-08T20:02:00.000Z",
    });
    expect(validateMigrationOperationTransition(current, cleared.next, cleared.nextEvent).valid).toBe(false);

    const cancelled = transition(current, S.CANCELLED, {
      writes_started: true,
      updated_at: "2026-12-08T20:02:00.000Z",
    });
    expect(validateMigrationOperationTransition(current, cancelled.next, cancelled.nextEvent).valid).toBe(false);
  });

  test("terminal records are immutable", () => {
    const current = operation({
      state: S.COMMITTED,
      writes_started: true,
      sequence: 3,
      updated_at: time2,
      terminal_at: time2,
      expected_state: expectedState(0),
    });
    const { next, nextEvent } = transition(current, S.RECOVERY_REQUIRED, {
      updated_at: "2026-12-08T20:02:00.000Z",
      writes_started: true,
    });
    const result = validateMigrationOperationTransition(current, next, nextEvent);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/immutable/i);
  });
});
