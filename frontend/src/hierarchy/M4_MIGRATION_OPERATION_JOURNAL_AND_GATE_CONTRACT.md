# M4 — Durable Migration Operation Journal and App-Wide Gate

**Status:** Design contract for isolated implementation  
**Branch:** `iron-rabbit-code-rewrite`  
**Depends on:** C5 migration snapshot contract and verified snapshot capture  
**Safety:** This document defines infrastructure only. It does not enable or perform migration.

## 1. Purpose

M4 provides a durable, cross-tab-safe record of a migration operation and a startup gate that prevents the app from proceeding when an earlier migration may have left data partially changed.

The journal and gate must exist and pass their real-browser interruption tests before any permanent-ID migration is allowed to write user data. C5 recovery remains a separate required dependency: M4 must not claim that an interrupted operation can be repaired until the C5 restore path is implemented and verified.

## 2. Confirmed repository architecture

The current app creates LocalForage instances under the same IndexedDB database name, `IronRabbit`, with object stores including:

- `notes`
- `settings`
- `templates`
- `files`
- `metadata`
- `hierarchy`

Existing atomic operations obtain the initialized native IndexedDB connection after LocalForage `.ready()`. Several transaction helpers use LocalForage's internal `_dbInfo.db` connection because the public LocalForage API does not expose a multi-store transaction callback.

The C5 snapshot is stored in the existing `metadata` object store. The app already has metadata helpers, but they are ordinary LocalForage get/set operations and are not sufficient for an atomic multi-record journal transition.

Current NotesApp startup calls `StorageService.migrateFromBackend()` and then `StorageService.migrateCategoryTree()` before loading notes, settings, and templates. The M4 startup inspection must happen before these calls and before the normal app becomes writable.

## 3. Storage boundary

Use the existing `metadata` object store in the existing `IronRabbit` database. Do not create a second database, add another object store, or change the LocalForage database version for M4.

Reserve namespaced keys:

- `migration_operation:active` — single active-operation pointer / lock record.
- `migration_operation:<operationId>` — current durable state for one operation.
- `migration_operation_event:<operationId>:<sequence>` — append-only transition evidence.

The operation record must include at least:

- journal schema and version;
- unique operation ID and migration kind;
- referenced C5 snapshot ID and storage key;
- current state;
- created, updated, and terminal timestamps as applicable;
- explicit `writes_started` boolean;
- monotonically increasing transition sequence;
- owner / initiating context identifier for diagnostics;
- migration implementation version;
- expected-state manifest or revision information required by C5 conflict checks;
- last completed migration step and structured failure information, when present.

Do not place journal data inside `app_settings`, `hierarchy_data`, or a note. Do not store the only copy of the active-operation marker in React state, localStorage, sessionStorage, or a service-worker cache.

The journal and snapshot keys are protected recovery metadata. Ordinary app data clearing, backup import, or settings operations must not silently erase an active operation or its referenced snapshot.

## 4. State machine

Use an explicit allow-listed state machine. Initial implementation states:

| State | Meaning | Startup disposition |
|---|---|---|
| `PREPARED` | A matching C5 snapshot is READY and digest-verified; no migration writes have started | Atomically mark `CANCELLED`, then allow normal startup |
| `WRITING` | The durable write-start marker was committed before the first migration source write | Hold normal app startup; recovery decision required |
| `RECOVERY_REQUIRED` | An interrupted write sequence was detected | Hold normal app startup; invoke only the verified C5 recovery coordinator |
| `COMMITTED` | All migration writes and terminal journal transition committed | Allow normal startup |
| `CANCELLED` | Operation was safely cancelled before writes began | Allow normal startup |
| `ROLLED_BACK` | Verified C5 recovery and journal transition committed atomically | Allow normal startup |
| `CONFLICT` | Current data differs from the operation-owned expected state | Keep writes gated; require explicit review |
| `BLOCKED` | Snapshot, journal, schema, or operation identity could not be validated | Keep migration disabled; surface a clear safe-stop result |

Allowed transitions:

- no operation → `PREPARED`
- `PREPARED` → `WRITING` or `CANCELLED`
- `WRITING` → `COMMITTED`, `RECOVERY_REQUIRED`, or `CONFLICT`
- `RECOVERY_REQUIRED` → `ROLLED_BACK` or `CONFLICT`
- validation failure before writes → `BLOCKED`

Terminal states are immutable. No implicit reset, retry-by-overwrite, or transition from one terminal state to another is allowed. A retry must receive a new operation ID and a new verified snapshot.

Unknown states, malformed records, sequence gaps, mismatched IDs, or a disagreement between the active pointer and operation record fail closed. Never infer that an unknown state is safe.

## 5. Atomic journal protocol

All journal transitions must use native IndexedDB read/write transactions against `metadata`. Cross-tab correctness must come from IndexedDB transaction serialization and compare-and-set checks, not from a JavaScript promise queue, BroadcastChannel, localStorage lock, or a timeout.

### 5.1 Prepare

1. Load the exact C5 snapshot by its storage key.
2. Validate the full snapshot schema, READY status, operation identity, counts, presence manifest, and SHA-256 digest.
3. In one metadata read/write transaction, confirm that no nonterminal active operation exists.
4. Add the operation record and first append-only event, and set the active pointer in that same transaction.
5. Use `add()` for unique operation/event keys and reject collisions. Never overwrite a different operation.

A snapshot without a journal record is an inert orphan and must never authorize migration. A journal record without its exact valid snapshot must never authorize migration.

### 5.2 Start writes

Before the first migration-owned write, atomically transition `PREPARED` to `WRITING` and persist `writes_started: true` plus its event. This must commit before any source-store write is issued.

If the process stops after this marker but before the first source write, startup may conservatively run the C5 recovery path. It must not assume that no write happened merely because a progress counter is zero.

### 5.3 Record migration progress

Every transaction that changes migration-owned source records must update the operation's expected-state manifest / revision and append its progress event in the same native IndexedDB transaction as those source writes.

The journal must never say a step completed when its corresponding source writes did not commit, or vice versa. If the source writes and journal update cannot be included in one transaction, that step is not approved for migration.

The expected-state manifest must be sufficient for C5 to identify migration-owned records and detect independent user changes. A generic timestamp, tab owner, or count alone is not an acceptable conflict check.

### 5.4 Commit

The final migration source writes, final expected-state manifest, terminal `COMMITTED` state, terminal event, and removal of the active pointer must commit atomically in the same transaction.

If that transaction aborts, the operation remains nonterminal and startup must treat it as interrupted.

### 5.5 Cancel before writes

A `PREPARED` operation can be cancelled only while `writes_started` is false and the active pointer still references the same operation. The state/event update and active-pointer removal must be one transaction. Keep the C5 snapshot for audit and retention handling.

## 6. App-wide startup gate

The gate must execute after the existing LocalForage stores are ready and the native database / required object stores have been verified, but before NotesApp performs any migration-related startup work or allows normal app writes.

Required startup behavior:

1. Initialize the existing `notes`, `settings`, `hierarchy`, and `metadata` stores and verify they share the expected `IronRabbit` IndexedDB database.
2. Inspect the active-operation pointer and referenced journal record in a native metadata transaction.
3. Validate record schema, state, IDs, sequence, and referenced snapshot identity.
4. Apply the state-machine startup disposition.
5. Only return an `ALLOW_NORMAL_STARTUP` result for a validated absence of an active operation or a valid terminal state.
6. If the state is `WRITING` or `RECOVERY_REQUIRED`, keep the normal app unmounted / non-writable until the verified recovery coordinator finishes.
7. If the result is `CONFLICT`, `BLOCKED`, malformed, unknown, or storage is unavailable, keep all migration actions disabled and prevent normal writes to the in-scope stores until a safe resolution path exists.

Do not implement the gate only as a disabled button or a route-level check. The migration runner and every migration write entry point must require a valid operation capability / context issued by the gate and revalidate the active operation inside the same transaction as each migration write.

A UI gate is a second layer, not the security boundary. If the gate cannot prove that the journal is safe, it must not allow migration to continue.

The gate must not rely on a lease timeout to release an active operation. A closed tab, crashed browser, suspended phone, or expired wall-clock interval does not prove that the operation is safe to abandon.

## 7. Interactions with existing app behavior

- The current backend import migration and legacy category-tree migration are existing behaviors, distinct from the future permanent-ID hierarchy migration. Do not rewrite or silently broaden their semantics in the M4 journal implementation.
- The startup gate must inspect the M4 journal before those existing startup migration calls. If an unfinished M4 operation exists, do not run either startup migration or normal data loading until the safe disposition is known.
- Normal startup with no active M4 operation must preserve the current user experience and continue through the existing startup path.
- Backup import / replace, clear-all-data, and any operation that can overwrite the in-scope notes, settings, hierarchy, or metadata records must consult the gate.
- `clearAllData()` currently clears the entire `metadata` store. It must not erase a nonterminal journal or its referenced snapshot. Add an explicit policy and tests before allowing any user-initiated full clear to remove terminal migration records.
- Existing normal note CRUD remains available when the gate returns `ALLOW_NORMAL_STARTUP`. While recovery is pending or a conflict is unresolved, do not allow normal writes to notes/settings/hierarchy that could invalidate the recovery comparison.
- Do not change the legacy `category_tree`, note `category_path`, current hierarchy, or any user-facing hierarchy UI as part of the M4 journal foundation.

## 8. Required API boundaries

Keep the implementation in isolated modules. Expected responsibilities:

- pure journal schema and state-transition validator;
- native IndexedDB journal transaction module;
- startup gate / operation coordinator;
- migration capability validation used by the future migration writer;
- structured safe-stop and conflict results.

Expected structured outcomes include:

- `ALLOW_NORMAL_STARTUP`
- `MIGRATION_NOT_AUTHORIZED`
- `ACTIVE_OPERATION`
- `RECOVERY_REQUIRED`
- `RECOVERY_CONFLICT`
- `INVALID_SNAPSHOT`
- `INVALID_JOURNAL`
- `STORAGE_UNAVAILABLE`
- `TRANSACTION_ABORTED`
- `OPERATION_ALREADY_ACTIVE`
- `INVALID_STATE_TRANSITION`

Do not expose a generic `setMigrationEnabled(true)`, a general-purpose metadata overwrite helper, or a generic restore-all method to normal app flows.

## 9. Mandatory automated verification

### Journal schema / state machine
- accepts each valid state and transition;
- rejects unknown states, illegal transitions, malformed IDs, wrong snapshot references, invalid timestamps, missing required fields, and sequence regressions;
- terminal states cannot be modified;
- duplicate operation IDs and event sequence keys fail without overwriting prior records.

### Native IndexedDB atomicity
- active pointer and operation record are created atomically;
- simultaneous prepare attempts from two tabs cannot both become active;
- write-start marker commits before any source write;
- source writes and progress journal updates commit or abort together;
- final source writes and COMMITTED transition commit or abort together;
- request error, quota error, transaction abort, tab close, and page reload leave a deterministically inspectable state;
- a metadata transaction failure never reports a successful transition.

### Startup gate
- no active operation permits normal startup;
- valid terminal states permit normal startup;
- PREPARED with no writes is cancelled atomically and permits startup;
- WRITING / RECOVERY_REQUIRED blocks startup until verified recovery completes;
- CONFLICT / BLOCKED / unknown / malformed journal keeps writes gated;
- unavailable IndexedDB or missing required stores fails closed for migration;
- gate executes before existing startup migration calls;
- reload and second-tab startup observe the same durable operation state;
- no lease timeout silently releases the active pointer.

### Data protection / app integration
- clear-all-data cannot erase a nonterminal journal or referenced snapshot;
- backup replace/import cannot run while a migration operation is active;
- normal user writes are blocked during unresolved recovery, without blocking normal startup when no operation exists;
- existing backend and legacy category-tree migration behavior remains unchanged when the gate allows startup;
- production build contains no development-only migration test route or bypass.

### Real-browser interruption suite
Use isolated Chromium IndexedDB databases and test actual native transaction behavior, not only fake IndexedDB:

- reload after PREPARED;
- reload after WRITING marker but before first source write;
- reload after each migration step;
- abort progress transaction;
- abort final commit transaction;
- two-tab prepare race;
- second tab opening while operation is WRITING;
- conflict caused by a newer user edit;
- malformed / missing / digest-invalid snapshot;
- blocked / unavailable database;
- terminal operation restart;
- clear-all-data and backup import guard behavior.

Run the frontend Jest suite, isolated backend suite, and Chromium lifecycle/migration workflows. No migration is enabled by these tests.

## 10. Implementation sequence

1. Implement pure M4 journal schema and transition validation with unit tests.
2. Implement atomic journal storage transactions in the existing `metadata` store.
3. Add real-browser tests for transaction atomicity and cross-tab prepare races.
4. Implement the read-only startup gate and safe-stop result model.
5. Integrate the gate before NotesApp's existing startup migration calls; keep normal startup unchanged when safe.
6. Guard destructive data operations and normal in-scope writes during unresolved recovery.
7. Complete and verify C5 recovery before allowing any operation to transition to `WRITING`.
8. Only after all tests pass may the permanent-ID migration runner be connected to the gate.

## 11. Prohibitions

- No migration conversion or source-data rewrite in M4.
- No automatic hierarchy association guessing.
- No changes to legacy category paths or legacy category tree.
- No changes to approved UI or hierarchy rendering.
- No bypass flags, emergency booleans, time-based lock expiry, or automatic lock clearing.
- No clearing or overwriting protected snapshots / journal evidence.
- No live publishing.
- No changes to protected backups or restore branches.

**Completion criterion:** M4 is complete only when the durable journal, cross-tab serialization, startup gate, destructive-operation guards, and real-browser interruption tests are implemented and green. The permanent-ID migration remains disabled until C5 recovery is independently complete and verified.
