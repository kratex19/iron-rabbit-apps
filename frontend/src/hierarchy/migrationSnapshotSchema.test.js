import {
  canonicalizeMigrationSnapshotValue,
  computeMigrationSnapshotDigest,
  computeMigrationSnapshotDigestSync,
  MIGRATION_SNAPSHOT_READY,
  MIGRATION_SNAPSHOT_SCHEMA,
  MIGRATION_SNAPSHOT_VERSION,
  validateMigrationSnapshot,
  verifyMigrationSnapshotDigest,
} from "./migrationSnapshotSchema";

const makeSnapshot = overrides => ({
  schema: MIGRATION_SNAPSHOT_SCHEMA,
  version: MIGRATION_SNAPSHOT_VERSION,
  snapshot_id: "snapshot-1",
  operation_id: "migration-1",
  created_at: "2026-12-08T12:00:00.000Z",
  status: MIGRATION_SNAPSHOT_READY,
  note_count: 2,
  record_counts: { notes: 2, settings: 1, hierarchy: 0 },
  stores: {
    notes: [
      { key: "note-a", value: { id: "note-a", title: "A", category_path: ["Work", "Projects"] } },
      { key: "note-b", value: { id: "note-b", deleted_at: "2026-12-01", custom: { retained: true } } },
    ],
    settings: { present: true, value: { category_tree: { Work: { id: "legacy-work" } }, unrelated: "keep" } },
    hierarchy: { present: false },
  },
  payload_sha256: "0".repeat(64),
  ...overrides,
});

const fakeCrypto = hex => ({
  subtle: {
    digest: jest.fn(async (algorithm, bytes) => {
      expect(algorithm).toBe("SHA-256");
      expect(bytes).toHaveProperty("byteLength");
      expect(Array.from(bytes)).toEqual(Array.from(new Uint8Array(bytes)));
      return Uint8Array.from(hex.match(/.{2}/g), pair => parseInt(pair, 16)).buffer;
    }),
  },
});

describe("migration snapshot schema helpers", () => {
  test("canonicalizes object keys deterministically without changing array order", () => {
    expect(canonicalizeMigrationSnapshotValue({
      z: [2, 1],
      a: { y: true, x: "value" },
    })).toBe('["object",[["a",["object",[["x",["string","value"]],["y",["boolean",true]]]]],["z",["array",[["number",2],["number",1]]]]]]');
  });

  test("canonicalizes valid Date values as ISO timestamps", () => {
    expect(canonicalizeMigrationSnapshotValue({
      created: new Date("2026-12-08T12:00:00.000Z"),
    })).toBe('["object",[["created",["date","2026-12-08T12:00:00.000Z"]]]]');
  });

  test("does not conflate Date values with strings containing the same timestamp", () => {
    const timestamp = "2026-12-08T12:00:00.000Z";
    expect(canonicalizeMigrationSnapshotValue(new Date(timestamp)))
      .not.toBe(canonicalizeMigrationSnapshotValue(timestamp));
  });

  test.each([
    ["undefined", { value: undefined }],
    ["non-finite number", { value: Number.NaN }],
    ["unsupported function", { value: () => true }],
  ])("rejects %s instead of silently dropping it", (_label, value) => {
    expect(() => canonicalizeMigrationSnapshotValue(value)).toThrow();
  });

  test("rejects circular references", () => {
    const value = {};
    value.self = value;
    expect(() => canonicalizeMigrationSnapshotValue(value)).toThrow(/circular/i);
  });

  test("rejects sparse arrays rather than hashing omitted slots", () => {
    const value = [];
    value.length = 2;
    value[1] = "present";
    expect(() => canonicalizeMigrationSnapshotValue(value)).toThrow(/sparse array/i);
  });

  test("computes a standard SHA-256 digest synchronously for transaction callbacks", () => {
    expect(computeMigrationSnapshotDigestSync(null))
      .toBe("53b41ab0dae62befcb8708620b6d14794a24fedad6c24c03dd01e51fa698ff0b");
  });

  test("encodes Unicode as UTF-8 and hashes multi-byte text deterministically", () => {
    expect(computeMigrationSnapshotDigestSync("café 🐇"))
      .toBe("5497c0f0d9e4e049ee53687a3ee64846840fe50bdd56b0824beaac33c0c7fb6b");
  });

  test("computes a lowercase SHA-256 hex digest through Web Crypto", async () => {
    const provider = fakeCrypto("ab".repeat(32));
    const digest = await computeMigrationSnapshotDigest({ b: 2, a: 1 }, provider);
    expect(digest).toBe("ab".repeat(32));
    expect(provider.subtle.digest).toHaveBeenCalledTimes(1);
  });

  test("fails closed when secure digest support is unavailable", async () => {
    await expect(
      computeMigrationSnapshotDigest({ safe: true }, {})
    ).rejects.toThrow(/SHA-256 support is unavailable/i);
  });

  test("accepts a complete READY snapshot with absent hierarchy recorded explicitly", () => {
    const result = validateMigrationSnapshot(makeSnapshot());
    expect(result).toEqual({ valid: true, ready: true, errors: [] });
  });

  test("preserves the distinction between absent and present-with-value stores", () => {
    expect(validateMigrationSnapshot(makeSnapshot({
      stores: {
        notes: [],
        settings: { present: false },
        hierarchy: { present: true, value: { version: 1 } },
      },
      note_count: 0,
      record_counts: { notes: 0, settings: 0, hierarchy: 1 },
    })).valid).toBe(true);

    expect(validateMigrationSnapshot(makeSnapshot({
      stores: {
        notes: [],
        settings: { present: false, value: null },
        hierarchy: { present: false },
      },
      note_count: 0,
      record_counts: { notes: 0, settings: 0, hierarchy: 0 },
    })).valid).toBe(false);
  });

  test.each([
    [{ record_counts: undefined }, /record counts are missing or invalid/i],
    [{ record_counts: { notes: 1, settings: 1, hierarchy: 0 } }, /notes record count/i],
    [{ record_counts: { notes: 2, settings: 0, hierarchy: 0 } }, /settings record count/i],
    [{ record_counts: { notes: 2, settings: 1, hierarchy: 1 } }, /hierarchy record count/i],
    [{ record_counts: { notes: -1, settings: 1, hierarchy: 0 } }, /notes record count is invalid/i],
  ])("rejects missing, malformed, or inconsistent record counts", (override, expectedError) => {
    const result = validateMigrationSnapshot(makeSnapshot(override));
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(expectedError);
  });

  test("rejects duplicate note keys and note count mismatches", () => {
    const snapshot = makeSnapshot({
      note_count: 3,
      stores: {
        notes: [
          { key: "same", value: { id: "one" } },
          { key: "same", value: { id: "two" } },
        ],
        settings: { present: false },
        hierarchy: { present: false },
      },
      record_counts: { notes: 2, settings: 0, hierarchy: 0 },
    });

    const result = validateMigrationSnapshot(snapshot);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/duplicate note key/i);
    expect(result.errors.join(" ")).toMatch(/note count/i);
  });

  test.each([
    [{ version: 99 }, /schema|version/i],
    [{ status: "CAPTURING" }, /READY/i],
    [{ snapshot_id: "" }, /Snapshot ID/i],
    [{ operation_id: "" }, /operation ID/i],
    [{ payload_sha256: "not-a-digest" }, /SHA-256/i],
    [{ stores: null }, /store manifest/i],
  ])("rejects invalid snapshot metadata", (override, expectedError) => {
    const result = validateMigrationSnapshot(makeSnapshot(override));
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(expectedError);
  });

  test("verifies the digest over the complete envelope excluding only its digest field", async () => {
    const snapshot = makeSnapshot();
    const provider = fakeCrypto("00".repeat(32));
    const result = await verifyMigrationSnapshotDigest(snapshot, provider);

    expect(result).toMatchObject({
      valid: true,
      reason: null,
      expected: "00".repeat(32),
      actual: "00".repeat(32),
    });
  });

  test("reports a digest mismatch without modifying the snapshot", async () => {
    const snapshot = makeSnapshot();
    const before = JSON.stringify(snapshot);
    const provider = fakeCrypto("11".repeat(32));

    const result = await verifyMigrationSnapshotDigest(snapshot, provider);

    expect(result.valid).toBe(false);
    expect(result.reason).toBe("DIGEST_MISMATCH");
    expect(JSON.stringify(snapshot)).toBe(before);
  });

  test("does not attempt digest verification for an invalid envelope", async () => {
    const provider = fakeCrypto("00".repeat(32));
    const result = await verifyMigrationSnapshotDigest(
      makeSnapshot({ status: "CAPTURING" }),
      provider
    );

    expect(result.valid).toBe(false);
    expect(result.reason).toBe("INVALID_SNAPSHOT");
    expect(provider.subtle.digest).not.toHaveBeenCalled();
  });
});
