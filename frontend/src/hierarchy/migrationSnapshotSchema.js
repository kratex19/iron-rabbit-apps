/**
 * IRON RABBIT — MIGRATION SNAPSHOT SCHEMA
 *
 * Pure helpers only. This module does not access storage, mutate inputs, or
 * start/restore a migration. Storage transactions are implemented separately.
 */

export const MIGRATION_SNAPSHOT_SCHEMA = "iron-rabbit-migration-snapshot";
export const MIGRATION_SNAPSHOT_VERSION = 1;
export const MIGRATION_SNAPSHOT_READY = "READY";

const isPlainObject = value => {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Deterministic JSON encoding for the data types accepted in a migration
 * snapshot. Object keys are sorted; arrays retain order. Unsupported values,
 * cycles, non-finite numbers, and undefined are rejected rather than silently
 * omitted or coerced.
 */
export function canonicalizeMigrationSnapshotValue(value) {
  const ancestors = new Set();

  // Every value is encoded with an explicit type tag. This prevents values
  // with different IndexedDB/JavaScript types (for example, a Date and a
  // string containing the same ISO timestamp) from sharing a digest input.
  const encode = current => {
    if (current === null) return '["null"]';
    if (typeof current === "string") {
      return '["string",' + JSON.stringify(current) + "]";
    }
    if (typeof current === "boolean") {
      return '["boolean",' + (current ? "true" : "false") + "]";
    }
    if (typeof current === "number") {
      if (!Number.isFinite(current)) {
        throw new TypeError("Snapshot data contains a non-finite number.");
      }
      return '["number",' + JSON.stringify(current) + "]";
    }
    if (current instanceof Date) {
      if (Number.isNaN(current.getTime())) {
        throw new TypeError("Snapshot data contains an invalid Date.");
      }
      return '["date",' + JSON.stringify(current.toISOString()) + "]";
    }
    if (typeof current !== "object") {
      throw new TypeError("Snapshot data contains an unsupported value.");
    }
    if (ancestors.has(current)) {
      throw new TypeError("Snapshot data contains a circular reference.");
    }

    ancestors.add(current);
    try {
      if (Array.isArray(current)) {
        const items = [];
        for (let index = 0; index < current.length; index += 1) {
          if (!Object.prototype.hasOwnProperty.call(current, index)) {
            throw new TypeError("Snapshot data contains a sparse array.");
          }
          items.push(encode(current[index]));
        }
        return '["array",[' + items.join(",") + "]]";
      }
      if (!isPlainObject(current)) {
        throw new TypeError("Snapshot data contains an unsupported object type.");
      }
      const keys = Object.keys(current).sort();
      const entries = keys.map(key => {
        const item = current[key];
        if (item === undefined) {
          throw new TypeError("Snapshot data contains an undefined property.");
        }
        return "[" + JSON.stringify(key) + "," + encode(item) + "]";
      });
      return '["object",[' + entries.join(",") + "]]";
    } finally {
      ancestors.delete(current);
    }
  };

  return encode(value);
}

/**
 * Compute a SHA-256 digest using Web Crypto. A provider can be injected by
 * tests; production callers must supply a secure Web Crypto implementation.
 */
export async function computeMigrationSnapshotDigest(
  payload,
  cryptoProvider = globalThis.crypto
) {
  if (!cryptoProvider?.subtle || typeof cryptoProvider.subtle.digest !== "function") {
    throw new Error("Secure SHA-256 support is unavailable; snapshot creation must stop.");
  }

  const canonical = canonicalizeMigrationSnapshotValue(payload);
  let bytes;
  if (typeof TextEncoder !== "undefined") {
    bytes = new TextEncoder().encode(canonical);
  } else {
    // Small UTF-8 fallback for test/runtime environments without TextEncoder.
    const encoded = encodeURIComponent(canonical);
    const values = [];
    for (let index = 0; index < encoded.length;) {
      if (encoded[index] === "%") {
        values.push(parseInt(encoded.slice(index + 1, index + 3), 16));
        index += 3;
      } else {
        values.push(encoded.charCodeAt(index));
        index += 1;
      }
    }
    bytes = new Uint8Array(values);
  }
  const digest = await cryptoProvider.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

const isNonEmptyString = value => typeof value === "string" && value.trim().length > 0;
const isDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/**
 * Validate the immutable snapshot envelope and its captured store boundaries.
 * Digest verification is deliberately separate and must be performed by the
 * caller before a snapshot is treated as recovery-ready.
 */
export function validateMigrationSnapshot(snapshot) {
  const errors = [];
  if (!isPlainObject(snapshot)) {
    return { valid: false, ready: false, errors: ["Snapshot must be a plain object."] };
  }

  if (snapshot.schema !== MIGRATION_SNAPSHOT_SCHEMA) errors.push("Unsupported snapshot schema.");
  if (snapshot.version !== MIGRATION_SNAPSHOT_VERSION) errors.push("Unsupported snapshot version.");
  if (!isNonEmptyString(snapshot.snapshot_id)) errors.push("Snapshot ID is missing.");
  if (!isNonEmptyString(snapshot.operation_id)) errors.push("Migration operation ID is missing.");
  if (!isNonEmptyString(snapshot.created_at) || Number.isNaN(Date.parse(snapshot.created_at))) {
    errors.push("Snapshot creation timestamp is invalid.");
  }
  if (snapshot.status !== MIGRATION_SNAPSHOT_READY) errors.push("Snapshot is not READY.");

  const stores = snapshot.stores;
  if (!isPlainObject(stores)) {
    errors.push("Snapshot store manifest is missing.");
  } else {
    if (!Array.isArray(stores.notes)) {
      errors.push("Snapshot notes must be an array of keyed records.");
    } else {
      const keys = new Set();
      stores.notes.forEach((entry, index) => {
        if (!isPlainObject(entry) || !isNonEmptyString(entry.key) ||
            !Object.prototype.hasOwnProperty.call(entry, "value")) {
          errors.push(`Snapshot note entry ${index} is invalid.`);
        } else if (keys.has(entry.key)) {
          errors.push(`Snapshot contains duplicate note key: ${entry.key}.`);
        } else {
          keys.add(entry.key);
        }
      });
    }

    ["settings", "hierarchy"].forEach(name => {
      const entry = stores[name];
      if (!isPlainObject(entry) || typeof entry.present !== "boolean") {
        errors.push(`Snapshot ${name} presence manifest is invalid.`);
      } else if (entry.present && !Object.prototype.hasOwnProperty.call(entry, "value")) {
        errors.push(`Snapshot ${name} value is missing.`);
      } else if (!entry.present && Object.prototype.hasOwnProperty.call(entry, "value")) {
        errors.push(`Absent snapshot ${name} must not contain a value.`);
      }
    });
  }

  if (!Number.isInteger(snapshot.note_count) || snapshot.note_count < 0 ||
      Array.isArray(stores?.notes) && snapshot.note_count !== stores.notes.length) {
    errors.push("Snapshot note count does not match its captured records.");
  }
  if (!isDigest(snapshot.payload_sha256)) errors.push("Snapshot SHA-256 digest is invalid.");

  return {
    valid: errors.length === 0,
    ready: errors.length === 0 && snapshot.status === MIGRATION_SNAPSHOT_READY,
    errors,
  };
}

/**
 * Verify the payload digest independently of the envelope validator.
 */
export async function verifyMigrationSnapshotDigest(
  snapshot,
  cryptoProvider = globalThis.crypto
) {
  const validation = validateMigrationSnapshot(snapshot);
  if (!validation.valid) {
    return { valid: false, reason: "INVALID_SNAPSHOT", errors: validation.errors };
  }

  const { payload_sha256: expected, ...payload } = snapshot;
  let actual;
  try {
    actual = await computeMigrationSnapshotDigest(payload, cryptoProvider);
  } catch (error) {
    return { valid: false, reason: "DIGEST_UNAVAILABLE", error: error.message };
  }

  return {
    valid: actual === expected,
    reason: actual === expected ? null : "DIGEST_MISMATCH",
    expected,
    actual,
  };
}
