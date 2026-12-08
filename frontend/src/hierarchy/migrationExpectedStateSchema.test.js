import {
  buildMigrationExpectedStateManifest,
  compareMigrationExpectedStateManifest,
  MIGRATION_EXPECTED_STATE_SCHEMA,
  MIGRATION_EXPECTED_STATE_VERSION,
  validateMigrationExpectedStateManifest,
} from "./migrationExpectedStateSchema";

const TIME = "2026-12-08T20:00:00.000Z";

function makeManifest(overrides = {}) {
  return buildMigrationExpectedStateManifest({
    notes: [
      { key: "note-b", value: { id: "note-b", title: "B", custom: { keep: true } } },
      { key: "note-a", value: { id: "note-a", title: "A", path: ["Work", "Deep"] } },
    ],
    settings: { present: true, value: { category_tree: { Work: {} }, unrelated: "preserve" } },
    hierarchy: { present: false },
    revision: 3,
    capturedAt: TIME,
    ...overrides,
  });
}

describe("migration expected-state manifest", () => {
  test("builds a complete, deterministically sorted manifest with per-note and store digests", () => {
    const manifest = makeManifest();

    expect(manifest).toMatchObject({
      schema: MIGRATION_EXPECTED_STATE_SCHEMA,
      version: MIGRATION_EXPECTED_STATE_VERSION,
      revision: 3,
      captured_at: TIME,
      stores: {
        notes: {
          count: 2,
          records: [{ key: "note-a" }, { key: "note-b" }],
        },
        settings: { present: true },
        hierarchy: { present: false, sha256: null },
      },
    });
    expect(manifest.stores.notes.records.every(record => /^[a-f0-9]{64}$/.test(record.sha256))).toBe(true);
    expect(manifest.stores.notes.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(validateMigrationExpectedStateManifest(manifest)).toEqual({ valid: true, errors: [] });
  });

  test("preserves present-null separately from an absent optional record", () => {
    const presentNull = makeManifest({
      settings: { present: true, value: null },
      hierarchy: { present: false },
    });
    const absent = makeManifest({
      settings: { present: false },
      hierarchy: { present: false },
    });

    expect(presentNull.stores.settings).toMatchObject({ present: true });
    expect(presentNull.stores.settings.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(absent.stores.settings).toEqual({ present: false, sha256: null });
    expect(presentNull.stores.settings.sha256).not.toBe(absent.stores.settings.sha256);
  });

  test("does not mutate source note entries or optional records", () => {
    const notes = [{ key: "n", value: { title: "original" } }];
    const settings = { present: true, value: { nested: ["x"] } };
    const before = JSON.stringify({ notes, settings });
    buildMigrationExpectedStateManifest({
      notes,
      settings,
      hierarchy: { present: false },
      revision: 0,
      capturedAt: TIME,
    });
    expect(JSON.stringify({ notes, settings })).toBe(before);
  });

  test.each([
    ["duplicate note keys", { notes: [
      { key: "same", value: 1 },
      { key: "same", value: 2 },
    ] }],
    ["non-string note keys", { notes: [{ key: 7, value: 1 }] }],
    ["missing note values", { notes: [{ key: "n" }] }],
    ["unsupported note values", { notes: [{ key: "n", value: undefined }] }],
    ["invalid optional record presence", { settings: { present: "yes", value: null } }],
    ["value on absent optional record", { hierarchy: { present: false, value: null } }],
    ["invalid revision", { revision: -1 }],
    ["invalid timestamp", { capturedAt: "not-a-date" }],
  ])("fails closed for %s", (_label, overrides) => {
    expect(() => makeManifest(overrides)).toThrow();
  });

  test("rejects a changed per-note digest and a changed whole-store digest", () => {
    const manifest = makeManifest();
    const changedNote = {
      ...manifest,
      stores: {
        ...manifest.stores,
        notes: {
          ...manifest.stores.notes,
          records: manifest.stores.notes.records.map((record, index) =>
            index === 0 ? { ...record, sha256: "f".repeat(64) } : record
          ),
        },
      },
    };
    expect(validateMigrationExpectedStateManifest(changedNote).valid).toBe(false);

    const changedStore = {
      ...manifest,
      stores: {
        ...manifest.stores,
        notes: { ...manifest.stores.notes, sha256: "f".repeat(64) },
      },
    };
    expect(validateMigrationExpectedStateManifest(changedStore).valid).toBe(false);
  });

  test("rejects unsorted, duplicate, malformed, and inconsistent note manifests", () => {
    const manifest = makeManifest();
    const unsorted = {
      ...manifest,
      stores: {
        ...manifest.stores,
        notes: {
          ...manifest.stores.notes,
          records: [...manifest.stores.notes.records].reverse(),
        },
      },
    };
    expect(validateMigrationExpectedStateManifest(unsorted).valid).toBe(false);

    const malformed = {
      ...manifest,
      stores: {
        ...manifest.stores,
        notes: {
          ...manifest.stores.notes,
          records: [undefined],
          count: 1,
        },
      },
    };
    expect(() => validateMigrationExpectedStateManifest(malformed)).not.toThrow();
    expect(validateMigrationExpectedStateManifest(malformed).valid).toBe(false);
  });

  test("accepts an exact complete current-state comparison", () => {
    const expected = makeManifest();
    const current = {
      notes: [
        { key: "note-a", value: { id: "note-a", title: "A", path: ["Work", "Deep"] } },
        { key: "note-b", value: { id: "note-b", title: "B", custom: { keep: true } } },
      ],
      settings: { present: true, value: { category_tree: { Work: {} }, unrelated: "preserve" } },
      hierarchy: { present: false },
    };

    const result = compareMigrationExpectedStateManifest(expected, current);
    expect(result.matches).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.conflicts).toEqual({
      notes: { added: [], deleted: [], changed: [] },
      settings: false,
      hierarchy: false,
    });
  });

  test("detects added, deleted, and edited notes plus settings and hierarchy changes", () => {
    const expected = makeManifest();
    const current = {
      notes: [
        { key: "note-a", value: { id: "note-a", title: "A changed" } },
        { key: "note-new", value: { id: "note-new", title: "New note" } },
      ],
      settings: { present: true, value: { category_tree: { Work: { changed: true } } } },
      hierarchy: { present: true, value: { nodes: [] } },
    };

    const result = compareMigrationExpectedStateManifest(expected, current);
    expect(result.matches).toBe(false);
    expect(result.reason).toBe("EXPECTED_STATE_CONFLICT");
    expect(result.conflicts).toEqual({
      notes: {
        added: ["note-new"],
        deleted: ["note-b"],
        changed: ["note-a"],
      },
      settings: true,
      hierarchy: true,
    });
  });

  test("detects present-null versus absent optional records", () => {
    const expected = makeManifest({
      settings: { present: true, value: null },
      hierarchy: { present: false },
    });
    const result = compareMigrationExpectedStateManifest(expected, {
      notes: [
        { key: "note-a", value: { id: "note-a", title: "A", path: ["Work", "Deep"] } },
        { key: "note-b", value: { id: "note-b", title: "B", custom: { keep: true } } },
      ],
      settings: { present: false },
      hierarchy: { present: true, value: null },
    });

    expect(result.matches).toBe(false);
    expect(result.conflicts.settings).toBe(true);
    expect(result.conflicts.hierarchy).toBe(true);
  });

  test("reports malformed expected state and unreadable current state without throwing", () => {
    expect(compareMigrationExpectedStateManifest(null, {})).toMatchObject({
      matches: false,
      reason: "INVALID_EXPECTED_STATE",
    });
    expect(compareMigrationExpectedStateManifest(makeManifest(), { notes: null })).toMatchObject({
      matches: false,
      reason: "CURRENT_STATE_UNREADABLE",
    });
  });
});
