import {
  buildMigrationExpectedStateManifest,
} from "./migrationExpectedStateSchema";
import {
  MIGRATION_OPERATION_SCHEMA,
  MIGRATION_OPERATION_VERSION,
  MIGRATION_OPERATION_STATES as S,
  validateMigrationOperationRecord,
} from "./migrationOperationJournalSchema";

const timestamp = "2026-12-08T22:00:00.000Z";

function operation(expectedState) {
  return {
    schema: MIGRATION_OPERATION_SCHEMA,
    version: MIGRATION_OPERATION_VERSION,
    operation_id: "operation-c5",
    migration_kind: "legacy-to-permanent-id-hierarchy",
    snapshot_id: "snapshot-c5",
    snapshot_storage_key: "migration_snapshot:snapshot-c5",
    state: S.RECOVERY_REQUIRED,
    created_at: timestamp,
    updated_at: timestamp,
    terminal_at: null,
    writes_started: true,
    sequence: 3,
    owner_id: "recovery-owner",
    migration_version: "migration-v1",
    expected_state: expectedState,
    failure: null,
  };
}

describe("journal record integration with the complete C5 expected-state manifest", () => {
  const manifest = buildMigrationExpectedStateManifest({
    notes: [
      { key: "note-1", value: { id: "note-1", title: "Preserve me", custom: { flag: true } } },
    ],
    settings: { present: true, value: { category_tree: { Work: {} } } },
    hierarchy: { present: false },
    revision: 2,
    capturedAt: timestamp,
  });

  test("accepts a complete, validated C5 manifest on a recoverable operation", () => {
    expect(validateMigrationOperationRecord(operation(manifest))).toEqual({
      valid: true,
      errors: [],
    });
  });

  test("rejects a malformed complete manifest instead of treating it as legacy records", () => {
    const malformed = {
      ...manifest,
      stores: {
        ...manifest.stores,
        notes: {
          ...manifest.stores.notes,
          records: [{ key: "note-1", sha256: "not-a-digest" }],
        },
      },
    };
    const result = validateMigrationOperationRecord(operation(malformed));
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/expected-state manifest/i);
  });
});
