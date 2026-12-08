# C5 — Migration Snapshot and Recovery Contract

**Status:** Design approved for isolated implementation  
**Branch:** `iron-rabbit-code-rewrite`  
**Scope:** Legacy category-tree to permanent-ID hierarchy migration only  
**Safety:** This design does not enable or perform migration.

## 1. Objective

Before any migration can write converted hierarchy data, Iron Rabbit must have a durable, verifiable snapshot of every record the migration may change. A failed or interrupted migration must never leave the app guessing which source data is authoritative.

The snapshot is a migration recovery point, not a replacement for the user's normal export/backup feature.

## 2. Data boundary

The first migration version is allowed to modify only these existing IndexedDB stores/records:

- `notes`: every note record, including active, archived, and trashed notes, preserving the original IndexedDB key and complete value.
- `settings`: the complete `app_settings` record, including the legacy `category_tree` and all unrelated settings.
- `hierarchy`: the complete `hierarchy_data` record if present, including active nodes, Trash entries, associations, and metadata.

The snapshot must preserve the distinction between a missing record and a record whose value is null. It must not normalize, filter, or reconstruct note fields.

Templates, attachment blobs, and other stores are outside this migration's write set. If a future migration intends to touch any of them, the snapshot contract and tests must be expanded before that migration is enabled.

## 3. Durable snapshot record

Store each snapshot as a separate immutable record in the existing `metadata` object store, under a unique migration snapshot key. Never store it inside `hierarchy_data`, `app_settings`, or a note record.

The versioned record must include:

- schema/version identifier;
- unique snapshot ID and migration operation ID;
- creation timestamp;
- exact source record-presence flags;
- note key/value entries, retaining original keys;
- complete settings and hierarchy values when present;
- counts for notes and other captured records;
- deterministic payload digest (SHA-256);
- snapshot status: `CAPTURING` is never exposed as usable; only a fully committed, digest-verified `READY` snapshot is eligible for migration.

Snapshot capture must read all source stores and write the completed snapshot within one native IndexedDB read/write transaction spanning `notes`, `settings`, `hierarchy`, and `metadata`. This produces one consistent recovery point. No asynchronous work may be awaited inside the live IndexedDB transaction; prepare any required digest before opening the transaction only if the captured payload is guaranteed unchanged, otherwise digest within the request callback flow without yielding to unrelated tasks. If this cannot be guaranteed safely, use a transaction-compatible digest strategy and fail closed.

A snapshot is not valid merely because a metadata key exists. The full schema, record counts, payload digest, and captured store-presence flags must validate.

## 4. Recovery rules

Recovery is an explicit operation associated with the same migration operation ID. It must:

1. load and validate the exact `READY` snapshot;
2. verify its digest before changing any source data;
3. confirm the migration operation is still the active recoverable operation;
4. compare current data against the migration's recorded expected state/revision;
5. restore all in-scope stores in one native IndexedDB read/write transaction;
6. mark the migration operation rolled back in that same transaction;
7. leave the snapshot immutable for audit and retry analysis.

Recovery must never blindly overwrite newer user edits. If the current data no longer matches the expected migration-owned state, abort the automatic restore, preserve current records, and return a conflict report identifying the affected record keys. Do not attempt a partial best-effort rollback.

A missing, malformed, or digest-invalid snapshot is a hard stop. The app must not proceed with migration or claim that recovery is available.

## 5. Interruption and startup behavior

A durable migration operation record must identify the snapshot ID and operation ID. On startup, an operation left in a nonterminal state is detected before migration-related actions can resume.

- If no migration writes began, mark the operation safely cancelled; retain its snapshot.
- If migration writes began and the current state matches the operation's expected state, invoke the validated recovery path.
- If current state has changed independently, stop automatic recovery and surface a conflict requiring review.
- A successful commit marks the operation committed and retains the snapshot according to a later retention policy.

The snapshot implementation may be delivered before the full M4 operation journal, but automatic startup recovery must remain disabled until the journal and application-wide migration gate are implemented and tested. C5 cannot be marked complete based on snapshot capture alone.

## 6. Required API boundaries

Implement the snapshot/recovery mechanism in isolated storage modules with pure validation helpers. Do not add migration behavior to `NotesApp.jsx` or modify the legacy category tree during this phase.

Expected responsibilities:

- capture a consistent snapshot and return its immutable ID;
- load and validate a snapshot without writing;
- restore a snapshot only when operation identity and expected-state checks pass;
- return structured results for invalid snapshot, digest mismatch, missing snapshot, stale operation, restore conflict, transaction abort, and successful restore.

No generic "restore everything" method may be exposed to ordinary app flows. The recovery API must require an explicit migration operation context.

## 7. Mandatory automated tests

### Snapshot creation
- captures all note records, including archived and trashed notes;
- preserves complete note objects, unknown/custom fields, keys, and deep paths;
- captures complete settings, including unrelated keys and legacy tree;
- captures existing hierarchy data, Trash, associations, and metadata;
- distinguishes absent settings/hierarchy records from present records;
- creates a consistent point while concurrent IndexedDB writes are serialized by the transaction;
- leaves no usable snapshot after transaction abort or quota/write failure.

### Snapshot validation
- accepts a valid snapshot;
- rejects unsupported schema versions;
- rejects missing required fields and invalid record shapes;
- rejects count mismatches and digest mismatches;
- rejects altered payloads and truncated records;
- rejects a snapshot not in READY state.

### Recovery
- restores all in-scope stores exactly;
- preserves original note keys and every field;
- restores a previously absent hierarchy/settings record to absent;
- commits restoration and operation status atomically;
- aborts without partial writes on any request/validation failure;
- refuses a different operation ID;
- refuses stale expected-state/revision checks;
- preserves newer user edits by refusing automatic overwrite;
- is retry-safe after a transaction abort;
- retains the original snapshot after successful recovery.

### Interruption and gate
- migration cannot start without a READY, digest-valid snapshot;
- migration cannot start if IndexedDB transaction support is unavailable;
- startup detects unfinished operations;
- recovery does not run automatically until the durable operation journal and migration gate are present;
- migration remains disabled by default.

## 8. Implementation sequence

1. Add pure snapshot schema, canonicalization, and validation helpers.
2. Add native IndexedDB snapshot capture in an isolated storage transaction module.
3. Add guarded recovery transaction with operation identity and expected-state checks.
4. Add focused unit tests and real Chromium IndexedDB tests.
5. Integrate the durable operation journal and migration gate (M4) before enabling automatic startup recovery.
6. Run the full frontend suite, backend suite, and Chromium lifecycle/migration workflows.
7. Only after all evidence is green may C5 be reconsidered for closure.

## 9. Non-goals and prohibitions

- No conversion of legacy category data.
- No automatic guessing of SC, L, SL, or Branch types.
- No edits to note `category_path`, legacy category fields, or existing hierarchy.
- No clearing or replacing source data during snapshot creation.
- No best-effort partial restore.
- No live publishing.
- No changes to protected backups or restore branches.

**Completion criterion:** C5 is complete only when a verified snapshot can be created, validated, and safely restored under real IndexedDB failure/interruption tests, with newer user data protected and migration still gated until M4 is ready.
