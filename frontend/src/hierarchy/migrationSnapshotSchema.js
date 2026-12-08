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


/**
 * Compute SHA-256 synchronously for use inside an active IndexedDB request
 * callback. Web Crypto's digest() is asynchronous and can allow the native
 * transaction to become inactive before the snapshot record is written.
 *
 * This implementation intentionally performs no awaits, timers, or task
 * yields. It hashes the exact same canonical representation as the async
 * Web Crypto helper above and fails closed if encoding or allocation fails.
 */
export function computeMigrationSnapshotDigestSync(payload) {
  const canonical = canonicalizeMigrationSnapshotValue(payload);
  let bytes;
  if (typeof TextEncoder !== "undefined") {
    bytes = new TextEncoder().encode(canonical);
  } else {
    // JSON.stringify escapes lone surrogates, so this URI fallback receives
    // well-formed text and produces the same UTF-8 bytes as TextEncoder.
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

  const constants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
    0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
    0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
    0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const rotateRight = (value, bits) =>
    (value >>> bits) | (value << (32 - bits));

  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLengthHigh = Math.floor(bytes.length / 0x20000000);
  const bitLengthLow = (bytes.length * 8) >>> 0;
  view.setUint32(paddedLength - 8, bitLengthHigh, false);
  view.setUint32(paddedLength - 4, bitLengthLow, false);

  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = new Uint32Array(64);
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index += 1) {
      const x = words[index - 15];
      const y = words[index - 2];
      const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[index] = (
        words[index - 16] + sigma0 + words[index - 7] + sigma1
      ) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let index = 0; index < 64; index += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = (h + sum1 + choose + constants[index] + words[index]) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sum0 + majority) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  return hash.map(word => word.toString(16).padStart(8, "0")).join("");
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

  const counts = snapshot.record_counts;
  if (!isPlainObject(counts)) {
    errors.push("Snapshot record counts are missing or invalid.");
  } else {
    ["notes", "settings", "hierarchy"].forEach(name => {
      if (!Number.isInteger(counts[name]) || counts[name] < 0) {
        errors.push(`Snapshot ${name} record count is invalid.`);
      }
    });

    if (Array.isArray(stores?.notes) && counts.notes !== stores.notes.length) {
      errors.push("Snapshot notes record count does not match its captured records.");
    }
    if (isPlainObject(stores?.settings) && typeof stores.settings.present === "boolean" &&
        counts.settings !== (stores.settings.present ? 1 : 0)) {
      errors.push("Snapshot settings record count does not match its presence manifest.");
    }
    if (isPlainObject(stores?.hierarchy) && typeof stores.hierarchy.present === "boolean" &&
        counts.hierarchy !== (stores.hierarchy.present ? 1 : 0)) {
      errors.push("Snapshot hierarchy record count does not match its presence manifest.");
    }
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
