/**
 * IRON RABBIT — MIGRATION EXPECTED-STATE MANIFEST
 *
 * Pure helpers for describing and comparing the complete post-migration
 * contents of the in-scope IndexedDB stores. No storage access or writes.
 */
import { computeMigrationSnapshotDigestSync } from "./migrationSnapshotSchema";

export const MIGRATION_EXPECTED_STATE_SCHEMA = "iron-rabbit-migration-expected-state";
export const MIGRATION_EXPECTED_STATE_VERSION = 1;

const isPlainObject = value => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isNonEmptyString = value => typeof value === "string" && value.trim().length > 0;
const isDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function hasExactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function compareKeys(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function recordDigest(key, value) {
  return computeMigrationSnapshotDigestSync({ key, value });
}

function optionalRecordManifest(entry, key) {
  if (!isPlainObject(entry) || typeof entry.present !== "boolean") {
    throw new TypeError("Expected-state " + key + " presence entry is invalid.");
  }
  if (entry.present) {
    if (!hasOwn(entry, "value")) {
      throw new TypeError("Expected-state " + key + " value is missing.");
    }
    return {
      present: true,
      sha256: recordDigest(key, entry.value),
    };
  }
  if (hasOwn(entry, "value")) {
    throw new TypeError("Absent expected-state " + key + " must not contain a value.");
  }
  return { present: false, sha256: null };
}

/**
 * Build a complete manifest from records read inside the caller's native IDB
 * transaction. Notes must be supplied as [{key, value}] entries.
 */
export function buildMigrationExpectedStateManifest({
  notes,
  settings,
  hierarchy,
  revision,
  capturedAt,
}) {
  if (!Array.isArray(notes)) throw new TypeError("Expected-state notes must be an array.");
  if (!Number.isInteger(revision) || revision < 0) {
    throw new TypeError("Expected-state revision must be a non-negative integer.");
  }
  if (typeof capturedAt !== "string" || Number.isNaN(Date.parse(capturedAt))) {
    throw new TypeError("Expected-state capture timestamp is invalid.");
  }

  const seen = new Set();
  const sortedNotes = notes.map(entry => {
    if (!isPlainObject(entry) || !isNonEmptyString(entry.key) || !hasOwn(entry, "value")) {
      throw new TypeError("Expected-state note entry is invalid.");
    }
    if (seen.has(entry.key)) throw new TypeError("Expected-state contains a duplicate note key.");
    seen.add(entry.key);
    return { key: entry.key, value: entry.value };
  }).sort((a, b) => compareKeys(a.key, b.key));

  const records = sortedNotes.map(entry => ({
    key: entry.key,
    sha256: recordDigest(entry.key, entry.value),
  }));
  const noteStorePayload = { count: records.length, records };

  const manifest = {
    schema: MIGRATION_EXPECTED_STATE_SCHEMA,
    version: MIGRATION_EXPECTED_STATE_VERSION,
    revision,
    captured_at: capturedAt,
    stores: {
      notes: {
        count: records.length,
        records,
        sha256: computeMigrationSnapshotDigestSync(noteStorePayload),
      },
      settings: optionalRecordManifest(settings, "app_settings"),
      hierarchy: optionalRecordManifest(hierarchy, "hierarchy_data"),
    },
  };

  const validation = validateMigrationExpectedStateManifest(manifest);
  if (!validation.valid) {
    throw new TypeError("Built expected-state manifest is invalid: " + validation.errors.join("; "));
  }
  return manifest;
}

/** Validate the manifest envelope, exact fields, ordering, counts and digests. */
export function validateMigrationExpectedStateManifest(manifest) {
  const errors = [];
  if (!hasExactKeys(manifest, ["schema", "version", "revision", "captured_at", "stores"])) {
    return { valid: false, errors: ["Expected-state manifest has an invalid shape."] };
  }
  if (manifest.schema !== MIGRATION_EXPECTED_STATE_SCHEMA) errors.push("Unsupported expected-state schema.");
  if (manifest.version !== MIGRATION_EXPECTED_STATE_VERSION) errors.push("Unsupported expected-state version.");
  if (!Number.isInteger(manifest.revision) || manifest.revision < 0) {
    errors.push("Expected-state revision must be a non-negative integer.");
  }
  if (!isNonEmptyString(manifest.captured_at) || Number.isNaN(Date.parse(manifest.captured_at))) {
    errors.push("Expected-state timestamp is invalid.");
  }
  if (!hasExactKeys(manifest.stores, ["notes", "settings", "hierarchy"])) {
    errors.push("Expected-state store manifest is incomplete or malformed.");
    return { valid: false, errors };
  }

  const notes = manifest.stores.notes;
  if (!hasExactKeys(notes, ["count", "records", "sha256"])) {
    errors.push("Expected-state notes manifest has an invalid shape.");
  } else {
    if (!Number.isInteger(notes.count) || notes.count < 0) {
      errors.push("Expected-state notes count is invalid.");
    }
    if (!Array.isArray(notes.records)) {
      errors.push("Expected-state note records must be an array.");
    } else {
      let previousKey = null;
      const keys = new Set();
      notes.records.forEach((record, index) => {
        if (!hasExactKeys(record, ["key", "sha256"]) ||
            !isNonEmptyString(record.key) || !isDigest(record.sha256)) {
          errors.push("Expected-state note record " + index + " is invalid.");
          return;
        }
        if (keys.has(record.key)) errors.push("Expected-state note keys must be unique.");
        if (previousKey !== null && compareKeys(previousKey, record.key) >= 0) {
          errors.push("Expected-state note records must be strictly sorted by key.");
        }
        keys.add(record.key);
        previousKey = record.key;
      });
      if (notes.count !== notes.records.length) {
        errors.push("Expected-state note count does not match its records.");
      }
      if (isDigest(notes.sha256)) {
        try {
          const actual = computeMigrationSnapshotDigestSync({
            count: notes.count,
            records: notes.records,
          });
          if (actual !== notes.sha256) errors.push("Expected-state notes store digest does not match.");
        } catch {
          errors.push("Expected-state notes store digest cannot be verified.");
        }
      } else {
        errors.push("Expected-state notes store digest is invalid.");
      }
    }
  }

  ["settings", "hierarchy"].forEach(name => {
    const entry = manifest.stores[name];
    if (!hasExactKeys(entry, ["present", "sha256"]) || typeof entry.present !== "boolean") {
      errors.push("Expected-state " + name + " manifest is invalid.");
      return;
    }
    if (entry.present && !isDigest(entry.sha256)) {
      errors.push("Present expected-state " + name + " record requires a SHA-256 digest.");
    }
    if (!entry.present && entry.sha256 !== null) {
      errors.push("Absent expected-state " + name + " record must have a null digest.");
    }
  });

  return { valid: errors.length === 0, errors };
}

/**
 * Compare complete current store values against a previously validated
 * manifest. Extra/missing/changed notes and optional-record changes are
 * reported separately; no storage is modified.
 */
export function compareMigrationExpectedStateManifest(expected, current) {
  const expectedValidation = validateMigrationExpectedStateManifest(expected);
  if (!expectedValidation.valid) {
    return {
      matches: false,
      reason: "INVALID_EXPECTED_STATE",
      errors: expectedValidation.errors,
      conflicts: null,
    };
  }

  let actual;
  try {
    actual = buildMigrationExpectedStateManifest({
      notes: current?.notes,
      settings: current?.settings,
      hierarchy: current?.hierarchy,
      revision: expected.revision,
      capturedAt: expected.captured_at,
    });
  } catch (error) {
    return {
      matches: false,
      reason: "CURRENT_STATE_UNREADABLE",
      errors: [error.message],
      conflicts: null,
    };
  }

  const expectedNotes = new Map(expected.stores.notes.records.map(record => [record.key, record.sha256]));
  const actualNotes = new Map(actual.stores.notes.records.map(record => [record.key, record.sha256]));
  const added = [];
  const deleted = [];
  const changed = [];

  actualNotes.forEach((digest, key) => {
    if (!expectedNotes.has(key)) added.push(key);
    else if (expectedNotes.get(key) !== digest) changed.push(key);
  });
  expectedNotes.forEach((_digest, key) => {
    if (!actualNotes.has(key)) deleted.push(key);
  });

  const settingsChanged =
    expected.stores.settings.present !== actual.stores.settings.present ||
    expected.stores.settings.sha256 !== actual.stores.settings.sha256;
  const hierarchyChanged =
    expected.stores.hierarchy.present !== actual.stores.hierarchy.present ||
    expected.stores.hierarchy.sha256 !== actual.stores.hierarchy.sha256;

  const conflicts = {
    notes: { added, deleted, changed },
    settings: settingsChanged,
    hierarchy: hierarchyChanged,
  };
  const matches = added.length === 0 && deleted.length === 0 && changed.length === 0
    && !settingsChanged && !hierarchyChanged;

  return {
    matches,
    reason: matches ? null : "EXPECTED_STATE_CONFLICT",
    conflicts,
    expected_revision: expected.revision,
    actual_notes_sha256: actual.stores.notes.sha256,
    expected_notes_sha256: expected.stores.notes.sha256,
  };
}

export default {
  buildMigrationExpectedStateManifest,
  validateMigrationExpectedStateManifest,
  compareMigrationExpectedStateManifest,
};
