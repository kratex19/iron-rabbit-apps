/**
 * Atomic category-scoped lifecycle updates for LocalForage's IndexedDB store.
 *
 * The category membership check and lifecycle write must run in the same
 * read/write transaction. LocalForage's public API does not expose a
 * transaction callback, so the caller supplies its initialized IndexedDB
 * connection and object-store name. Values in LocalForage's IndexedDB driver
 * are stored as structured-clone values under their keys.
 */

const normalizeCategoryPath = (path) =>
  (Array.isArray(path) ? path : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);

export const noteIsUnderCategoryPath = (note, targetPath) => {
  const target = normalizeCategoryPath(targetPath);
  if (target.length === 0) return false;

  const modernPath = normalizeCategoryPath(note?.category_path);
  const currentPath = modernPath.length > 0
    ? modernPath
    : normalizeCategoryPath([note?.category, note?.subcategory]);

  return currentPath.length >= target.length
    && target.every((segment, index) => currentPath[index] === segment);
};

/**
 * Atomically check a note's current category/lifecycle state and transition it.
 *
 * Returns the previous lifecycle timestamps when the note was changed, or
 * null when it is missing, already archived/trashed, or outside targetPath.
 */
export const transitionNoteLifecycleInIndexedDb = ({
  dbInfo,
  noteId,
  targetPath,
  action,
  now = () => new Date().toISOString(),
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (noteId === null || noteId === undefined || noteId === "") {
    return Promise.reject(new TypeError("A note ID is required."));
  }
  if (!Array.isArray(targetPath) || normalizeCategoryPath(targetPath).length === 0) {
    return Promise.reject(new TypeError("A non-empty category path is required."));
  }
  if (action !== "archive" && action !== "trash") {
    return Promise.reject(new TypeError("Lifecycle action must be archive or trash."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let previous = null;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The note lifecycle transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(noteId);

      request.onsuccess = () => {
        try {
          const note = request.result;
          if (
            !note
            || note.archived_at
            || note.deleted_at
            || !noteIsUnderCategoryPath(note, targetPath)
          ) return;

          const timestamp = now();
          previous = {
            archived_at: note.archived_at || null,
            deleted_at: note.deleted_at || null,
          };
          const expectedLifecycle = action === "archive"
            ? { archived_at: timestamp, deleted_at: null }
            : { archived_at: null, deleted_at: timestamp };
          Object.defineProperty(previous, "_expectedLifecycle", {
            value: expectedLifecycle,
            enumerable: false,
          });
          const updated = {
            ...note,
            ...expectedLifecycle,
            updated_at: timestamp,
          };

          store.put(updated, noteId);
        } catch (error) {
          // Exceptions thrown in an IndexedDB request callback are outside
          // the surrounding transaction-setup try/catch. Abort explicitly
          // and reject with the original error so no false success is reported.
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the original callback error.
          }
        }
      };

      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };

      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(previous);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction creation/operation error.
      }
      fail(error);
    }
  });
};


/**
 * Atomically move a note to Uncategorized only if it still belongs to the
 * category selected by the deletion dialog. Returns the previous category
 * fields for Undo, or null when the note no longer matches.
 */
export const moveNoteToUncategorizedInIndexedDb = ({
  dbInfo,
  noteId,
  targetPath,
  updatedAt = () => new Date().toISOString(),
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (noteId === null || noteId === undefined || noteId === "") {
    return Promise.reject(new TypeError("A note ID is required."));
  }
  if (!Array.isArray(targetPath) || normalizeCategoryPath(targetPath).length === 0) {
    return Promise.reject(new TypeError("A non-empty category path is required."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let previous = null;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The category move transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(noteId);

      request.onsuccess = () => {
        try {
          const note = request.result;
          if (!note || note.archived_at || note.deleted_at || !noteIsUnderCategoryPath(note, targetPath)) {
            return;
          }

          previous = {
          category: note.category || "",
          subcategory: note.subcategory || "",
          category_path: Array.isArray(note.category_path) ? note.category_path.slice() : [],
        };
        Object.defineProperty(previous, "_rollbackTimestamp", {
          value: {
            hadUpdatedAt: Object.prototype.hasOwnProperty.call(note, "updated_at"),
            updatedAt: note.updated_at,
          },
          enumerable: false,
        });
          const timestamp = updatedAt();
          store.put({
            ...note,
            category: "",
            subcategory: "",
            category_path: [],
            ...(timestamp ? { updated_at: timestamp } : {}),
          }, noteId);
        } catch (error) {
          // Request callbacks run after the transaction-setup try/catch.
          // Abort explicitly and preserve the original callback exception.
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the original callback error.
          }
        }
      };

      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };

      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(previous);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction creation/operation error.
      }
      fail(error);
    }
  });
};


/**
 * Roll back a category move only while the note still has the exact
 * Uncategorized state written by that operation. The updated_at comparison
 * prevents rollback from overwriting a later edit or category assignment.
 */
export const restoreNoteCategoryIfUnchangedInIndexedDb = ({
  dbInfo,
  noteId,
  snapshot,
  expectedUpdatedAt,
  originalUpdatedAt,
  hadOriginalUpdatedAt,
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (noteId === null || noteId === undefined || noteId === "") {
    return Promise.reject(new TypeError("A note ID is required."));
  }
  if (!snapshot || !Array.isArray(snapshot.category_path)) {
    return Promise.reject(new TypeError("A valid category rollback snapshot is required."));
  }
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) {
    return Promise.reject(new TypeError("The expected Uncategorized timestamp is required."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let restored = false;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The category rollback transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(noteId);
      request.onsuccess = () => {
        try {
          const note = request.result;
          if (
            !note
            || (Array.isArray(note.category_path) && note.category_path.length > 0)
            || note.category
            || note.subcategory
            || note.updated_at !== expectedUpdatedAt
          ) return;

          const updated = {
            ...note,
            category: snapshot.category || "",
            subcategory: snapshot.subcategory || "",
            category_path: snapshot.category_path.slice(),
          };
          if (hadOriginalUpdatedAt) updated.updated_at = originalUpdatedAt;
          else delete updated.updated_at;
          store.put(updated, noteId);
          restored = true;
        } catch (error) {
          // Request callbacks run after the transaction-setup try/catch.
          // Abort explicitly and preserve the original callback exception.
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the original callback error.
          }
        }
      };
      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(restored);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction error.
      }
      fail(error);
    }
  });
};


/**
 * User-initiated Undo: restore category fields only while the note remains
 * Uncategorized. If it was already restored by a prior partial Undo retry,
 * treat that as complete; if it was assigned another category, leave it alone.
 */
export const restoreNoteCategoryForUndoInIndexedDb = ({
  dbInfo,
  noteId,
  snapshot,
  updatedAt = () => new Date().toISOString(),
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (noteId === null || noteId === undefined || noteId === "") {
    return Promise.reject(new TypeError("A note ID is required."));
  }
  if (!snapshot || !Array.isArray(snapshot.category_path) || snapshot.category_path.length === 0) {
    return Promise.reject(new TypeError("A valid category Undo snapshot is required."));
  }
  if (typeof snapshot._expectedUpdatedAt !== "string" || snapshot._expectedUpdatedAt.length === 0) {
    return Promise.reject(new TypeError("A category Undo snapshot must include its expected move timestamp."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let restored = false;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The category Undo transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(noteId);
      request.onsuccess = () => {
        try {
          const note = request.result;
          if (!note) return;

          const currentPath = Array.isArray(note.category_path) ? note.category_path : [];
          const alreadyRestored = (
            note.category === (snapshot.category || "")
            && note.subcategory === (snapshot.subcategory || "")
            && currentPath.length === snapshot.category_path.length
            && currentPath.every((part, index) => part === snapshot.category_path[index])
          );
          if (alreadyRestored) {
            restored = true;
            return;
          }

          if (currentPath.length > 0 || note.category || note.subcategory) return;
          // The note must still be in the exact Uncategorized state created by
          // this move. A later content edit also changes updated_at, so an old
          // Undo cannot overwrite a newer user action.
          if (note.updated_at !== snapshot._expectedUpdatedAt) return;

          const timestamp = updatedAt();
          store.put({
            ...note,
            category: snapshot.category || "",
            subcategory: snapshot.subcategory || "",
            category_path: snapshot.category_path.slice(),
            ...(timestamp ? { updated_at: timestamp } : {}),
          }, noteId);
          restored = true;
        } catch (error) {
          // IndexedDB request callbacks execute outside the transaction-setup
          // try/catch. Abort and reject with the original callback exception.
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the original callback error.
          }
        }
      };
      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(restored);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction error.
      }
      fail(error);
    }
  });
};


/**
 * Restore category-scoped Archive/Trash only if the note still has the
 * lifecycle state written by that operation. An already-restored note is
 * treated as complete so a partial Undo can safely be retried.
 */
export const restoreNoteLifecycleIfUnchangedInIndexedDb = ({
  dbInfo,
  noteId,
  previous,
  updatedAt = () => new Date().toISOString(),
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (noteId === null || noteId === undefined || noteId === "") {
    return Promise.reject(new TypeError("A note ID is required."));
  }
  if (!previous || !previous._expectedLifecycle) {
    return Promise.reject(new TypeError("A lifecycle Undo snapshot is required."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let restored = false;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The lifecycle Undo transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(noteId);
      request.onsuccess = () => {
        try {
          const note = request.result;
          if (!note) return;

          const expected = previous._expectedLifecycle;
          const prior = {
            archived_at: previous.archived_at || null,
            deleted_at: previous.deleted_at || null,
          };
          const current = {
            archived_at: note.archived_at || null,
            deleted_at: note.deleted_at || null,
          };
          if (current.archived_at === prior.archived_at && current.deleted_at === prior.deleted_at) {
            restored = true;
            return;
          }
          if (current.archived_at !== expected.archived_at || current.deleted_at !== expected.deleted_at) {
            return;
          }

          const timestamp = updatedAt();
          store.put({
            ...note,
            ...prior,
            ...(timestamp ? { updated_at: timestamp } : {}),
          }, noteId);
          restored = true;
        } catch (error) {
          // Request callbacks execute after transaction setup. Abort explicitly
          // so a synchronous updater or put failure cannot resolve as success.
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the original callback error.
          }
        }
      };
      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(restored);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction error.
      }
      fail(error);
    }
  });
};


/**
 * Apply a settings transformation inside one IndexedDB read/write transaction.
 * The updater receives the latest stored settings and must return the complete
 * replacement record. This prevents concurrent settings patches from
 * overwriting unrelated fields.
 */
export const updateSettingsAtomicallyInIndexedDb = ({
  dbInfo,
  settingsKey = "app_settings",
  update,
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB settings store is required."));
  }
  if (typeof update !== "function") {
    return Promise.reject(new TypeError("A settings update function is required."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let updatedSettings;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The settings transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(settingsKey);
      request.onsuccess = () => {
        const current = request.result || {};
        try {
          updatedSettings = update(current);
          if (!updatedSettings || typeof updatedSettings !== "object" || Array.isArray(updatedSettings)) {
            throw new TypeError("The settings updater must return a complete settings record.");
          }
          // Always persist the updater result: an updater may have made
          // an in-place change and returned the same object reference.
          store.put(updatedSettings, settingsKey);
        } catch (error) {
          // Settle with the original updater error before abort can synchronously
          // emit onabort in a test adapter or browser implementation.
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the updater/validation error.
          }
        }
      };
      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(updatedSettings);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error || new Error("Settings update was aborted."));
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction error.
      }
      fail(error);
    }
  });
};


/**
 * Apply one category-wide lifecycle change in a single IndexedDB transaction.
 * The getAll read and every matching note write share the same read/write
 * transaction, so concurrent note inserts/updates cannot slip between the
 * membership scan and the category-wide change.
 *
 * Returns a Map of note IDs to the prior lifecycle snapshot. The expected
 * lifecycle metadata remains non-enumerable for compatibility with Undo.
 */
export const transitionAllNotesUnderCategoryInIndexedDb = ({
  dbInfo,
  targetPath,
  action,
  expectedNoteIds,
  now = () => new Date().toISOString(),
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (!Array.isArray(targetPath) || normalizeCategoryPath(targetPath).length === 0) {
    return Promise.reject(new TypeError("A non-empty category path is required."));
  }
  if (action !== "archive" && action !== "trash") {
    return Promise.reject(new TypeError("Lifecycle action must be archive or trash."));
  }

  return runCategoryWideNoteTransaction({
    dbInfo,
    targetPath,
    expectedNoteIds,
    transform: (note, noteId) => {
      if (note.archived_at || note.deleted_at || !noteIsUnderCategoryPath(note, targetPath)) {
        return null;
      }
      const timestamp = now();
      const previous = {
        archived_at: note.archived_at || null,
        deleted_at: note.deleted_at || null,
      };
      const expectedLifecycle = action === "archive"
        ? { archived_at: timestamp, deleted_at: null }
        : { archived_at: null, deleted_at: timestamp };
      Object.defineProperty(previous, "_expectedLifecycle", {
        value: expectedLifecycle,
        enumerable: false,
      });
      return {
        noteId,
        updated: {
          ...note,
          ...expectedLifecycle,
          updated_at: timestamp,
        },
        snapshot: previous,
      };
    },
  });
};

/**
 * Move every active note under a category path to Uncategorized atomically.
 * Returns prior category snapshots, including rollback metadata, keyed by ID.
 */
export const moveAllNotesToUncategorizedInIndexedDb = ({
  dbInfo,
  targetPath,
  expectedNoteIds,
  updatedAt = () => new Date().toISOString(),
}) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB store is required."));
  }
  if (!Array.isArray(targetPath) || normalizeCategoryPath(targetPath).length === 0) {
    return Promise.reject(new TypeError("A non-empty category path is required."));
  }

  return runCategoryWideNoteTransaction({
    dbInfo,
    targetPath,
    expectedNoteIds,
    transform: (note, noteId) => {
      if (note.archived_at || note.deleted_at || !noteIsUnderCategoryPath(note, targetPath)) {
        return null;
      }
      const previous = {
        category: note.category || "",
        subcategory: note.subcategory || "",
        category_path: Array.isArray(note.category_path) ? note.category_path.slice() : [],
      };
      Object.defineProperty(previous, "_rollbackTimestamp", {
        value: {
          hadUpdatedAt: Object.prototype.hasOwnProperty.call(note, "updated_at"),
          updatedAt: note.updated_at,
        },
        enumerable: false,
      });
      const timestamp = updatedAt();
      return {
        noteId,
        updated: {
          ...note,
          category: "",
          subcategory: "",
          category_path: [],
          ...(timestamp ? { updated_at: timestamp } : {}),
        },
        snapshot: previous,
      };
    },
  });
};

/**
 * Shared transaction runner for category-wide note operations. LocalForage
 * stores notes by note.id, so the record ID is used as the IndexedDB key.
 */
const runCategoryWideNoteTransaction = ({ dbInfo, targetPath, expectedNoteIds, transform }) => (
  new Promise((resolve, reject) => {
    let transaction;
    const snapshots = new Map();
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The category-wide note transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.getAll();

      request.onsuccess = () => {
        try {
          const notes = Array.isArray(request.result) ? request.result : [];
          if (expectedNoteIds !== undefined) {
            if (!Array.isArray(expectedNoteIds)) {
              throw new TypeError("Confirmed category note IDs must be an array.");
            }
            const currentNoteIds = notes
              .filter((note) => (
                note
                && note.id !== null
                && note.id !== undefined
                && note.id !== ""
                && !note.archived_at
                && !note.deleted_at
                && noteIsUnderCategoryPath(note, targetPath)
              ))
              .map((note) => String(note.id));
            const expected = new Set(expectedNoteIds.filter((id) => id !== null && id !== undefined && id !== "").map(String));
            const current = new Set(currentNoteIds);
            const membershipMatches = expected.size === current.size
              && Array.from(expected).every((id) => current.has(id));
            if (!membershipMatches) {
              const error = new Error("Category membership changed after confirmation. Review the updated note count and confirm again.");
              error.code = "CATEGORY_MEMBERSHIP_CHANGED";
              error.currentNoteIds = currentNoteIds;
              throw error;
            }
          }
          for (const note of notes) {
            if (!note || note.id === null || note.id === undefined || note.id === "") continue;
            const change = transform(note, note.id);
            if (!change) continue;
            store.put(change.updated, change.noteId);
            snapshots.set(change.noteId, change.snapshot);
          }
        } catch (error) {
          fail(error);
          try {
            transaction.abort();
          } catch {
            // Preserve the original callback error.
          }
        }
      };

      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(snapshots);
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction error.
      }
      fail(error);
    }
  })
);
