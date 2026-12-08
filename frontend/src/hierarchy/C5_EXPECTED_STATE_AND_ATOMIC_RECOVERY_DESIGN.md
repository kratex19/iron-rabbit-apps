# C5 — Expected-State Manifest and Atomic Recovery Design

**Status:** Implementation design for isolated review  
**Branch:** `iron-rabbit-code-rewrite`  
**Depends on:** `MIGRATION_SNAPSHOT_RECOVERY_CONTRACT.md` and M4 journal contract  
**Safety:** This document does not authorize migration writes, startup recovery, or live publishing.

## 1. Purpose

C5 recovery must prove that every in-scope source record still has the exact state last written by the migration operation before it restores the snapshot. Comparing only known note IDs is insufficient: a newer note may have been added, an expected note may have been deleted, or a note may have been edited independently.

The journal's `expected_state` manifest therefore represents the complete contents of all in-scope source records at one atomic revision.

## 2. Manifest shape

A non-null `expected_state` is a plain structured-clone-safe object with this versioned shape:

```js
{
  schema: "iron-rabbit-migration-expected-state",
  version: 1,
  revision: 0, // non-negative integer; advances once per migration-owned source write
  captured_at: "ISO-8601 timestamp",
  stores: {
    notes: {
      count: 0,
      records: [
        { key: "original-indexeddb-key", sha256: "64 lowercase hex characters" }
      ],
      sha256: "64 lowercase hex characters"
    },
    settings: {
      app_settings: {
        present: true,
        sha256: "64 lowercase hex characters"
      }
    },
    hierarchy: {
      hierarchy_data: {
        present: false,
        sha256: null
      }
    }
  }
}
```

Rules:

- The notes manifest enumerates **every** key in the notes object store, not only notes touched by the migration.
- Note keys are preserved as their original IndexedDB keys. Until key-type support is expanded and tested, any non-string or empty note key blocks migration and recovery; it must never be coerced.
- Each note digest covers the canonical typed encoding of both its original key and complete stored value. Unknown/custom fields are included.
- Note entries are sorted by deterministic code-point ordering of the key. Duplicate keys are invalid.
- The notes store digest covers the canonical complete sorted `records` array and `count`. This detects additions, removals, and changed values.
- The settings and hierarchy manifests represent the exact `app_settings` and `hierarchy_data` records. Presence is explicit. When present, the digest covers the complete typed value, including a stored `null`. When absent, `sha256` must be null.
- The manifest itself is validated strictly. Unknown schema versions, missing stores, malformed digests, duplicate keys, inconsistent counts, or invalid presence/digest pairs fail closed.
- `revision` is a migration-write revision, not a wall-clock timestamp. It begins at zero when the baseline is first recorded and increments by exactly one for each source write.
- The operation's journal `sequence` is independent: it advances for every journal event, including state-only transitions. The manifest revision does not change for a state-only event.

## 3. Atomic expected-state updates

No migration source write may be performed through a standalone storage call.

A future migration-write coordinator must, for each individual source write:

1. Open one native IndexedDB read/write transaction spanning `notes`, `settings`, `hierarchy`, and `metadata`.
2. Re-read and validate the active pointer and operation record; require the exact operation ID, owner/capability, state `WRITING`, and expected current sequence.
3. Perform the one intended source write.
4. Read the complete post-write contents of the in-scope stores inside that same transaction and build the next manifest synchronously in IndexedDB request callbacks.
5. Increment manifest revision by exactly one.
6. Validate the new manifest and update the operation's `expected_state`.
7. Append the matching journal progress event and advance the operation sequence and active pointer.
8. Commit all source and journal changes together.

If any read, canonicalization, digest, validation, or write fails, abort the entire transaction. There must be no source write without its corresponding durable manifest and event. No promise, timer, Web Crypto await, or unrelated asynchronous work may occur inside the live transaction. If a transaction-safe synchronous digest cannot be completed, abort.

The initial transition into `WRITING` must atomically record a complete baseline manifest and the first write-authorizing event before any source data is changed. C5 recovery does not itself provide this write authorization.

## 4. Recovery preconditions

The recovery API must require an explicit operation context and must not be callable by ordinary app flows.

Within one native read/write transaction spanning all four stores, recovery must verify:

- the operation record exists at its exact namespaced key and passes the M4 schema validator;
- the operation is the active operation and the active pointer matches its ID, key, sequence, and timestamp;
- the operation is in `RECOVERY_REQUIRED`, has `writes_started === true`, and has a non-null valid expected-state manifest;
- the complete append-only event sequence from 1 through the operation's current sequence exists, validates, and forms a legal transition chain ending at `RECOVERY_REQUIRED`;
- the exact referenced snapshot exists, is `READY`, matches both operation and snapshot IDs/storage key, passes full schema/count validation, and has a valid synchronous SHA-256 digest;
- the complete current source stores exactly match the operation's expected-state manifest.

The operation's owner identity and any recovery capability must be validated according to the M4 gate contract. A caller-supplied operation ID alone is not authorization.

## 5. Exact comparison and conflict behavior

The recovery transaction must enumerate the current notes store and compute the same complete manifest shape. It must compare:

- note key set, count, and every per-note digest;
- whole-notes-store digest;
- settings record presence and digest;
- hierarchy record presence and digest;
- manifest schema/version and revision.

A newly added note, missing note, changed note, altered settings record, or changed hierarchy record is a conflict. The comparison must not silently ignore records outside the migration's apparent edit list.

On mismatch:

- Do not write, delete, or restore any source record.
- Do not perform a partial rollback.
- Atomically transition the operation from `RECOVERY_REQUIRED` to terminal `CONFLICT`, append its matching event with structured conflict details (store and affected note keys), and remove the active pointer.
- Preserve the snapshot and every current source record.
- Return a structured conflict result only after the transaction completes.

If the journal conflict transition itself cannot be committed, abort the transaction and leave the operation recoverable in its prior state. The app-wide gate must continue to fail closed.

## 6. Atomic restore behavior

Only after all preconditions and exact expected-state comparisons pass, the same transaction must:

1. Delete all current note records.
2. Reinsert every snapshot note using its original key and complete original value.
3. Restore `app_settings` exactly: put the snapshot value when present; otherwise delete the key.
4. Restore `hierarchy_data` exactly: put the snapshot value when present; otherwise delete the key.
5. Build and validate the terminal `ROLLED_BACK` operation record and matching append-only event.
6. Persist the operation record and event, and remove the active pointer.
7. Leave the original snapshot unchanged.

All source restoration and journal terminalization must commit in this single native IndexedDB transaction. A request error, validation error, quota error, or injected abort must roll back every source and metadata change. No best-effort restore is allowed.

## 7. Retry and result semantics

- If the transaction aborts before commit, the source records and journal remain at their pre-recovery state; retry may be attempted after the underlying failure is resolved.
- If the transaction commits but the caller loses the response, a subsequent call must recognize the already-terminal, fully validated `ROLLED_BACK` operation and return an idempotent `ALREADY_ROLLED_BACK` result without writing source data again.
- A `CONFLICT` result is terminal and must not be retried as an automatic restore.
- Missing, malformed, stale, mismatched, or digest-invalid records produce a structured hard-stop result. They must never trigger a fallback restore.

## 8. Required real-browser tests before C5 closure

Use isolated native IndexedDB databases and actual Chromium transactions. Required cases include:

- complete manifest includes every note and preserves custom fields and original keys;
- added, deleted, and edited notes each cause conflict;
- present-null, absent, and present-value settings/hierarchy cases compare distinctly;
- tampered or missing snapshot, wrong operation ID, wrong snapshot ID, invalid digest, missing journal event, invalid event chain, stale pointer, stale sequence, and malformed manifest all fail closed;
- exact restore reproduces the snapshot byte-for-byte at the structured-value level, including original note keys and absent-vs-present records;
- injected failure after note deletion, after one note insertion, after settings restore, after hierarchy restore, and before journal terminalization aborts all changes;
- successful restore atomically writes `ROLLED_BACK`, appends the event, removes the active pointer, and retains the snapshot;
- retry after abort succeeds; retry after committed restore is idempotent;
- two tabs racing recovery cannot both restore or terminalize the operation.

## 9. Explicit non-goals

This design does not implement migration, transition an operation to `WRITING`, integrate startup recovery, or enable the app-wide gate. It does not modify `NotesApp.jsx`, legacy category fields, protected backups, or the live app.

C5 remains incomplete until the recovery implementation and mandatory real-browser failure/interruption tests pass. Migration and `WRITING` remain disabled until C5 and the M4 gate are independently implemented and verified.
