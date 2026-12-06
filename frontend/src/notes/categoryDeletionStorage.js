/**
 * Storage orchestration for moving notes out of a category being deleted.
 *
 * Kept separate from NotesApp so the storage sequence can be tested directly.
 * The caller supplies the storage adapter and pin-cleanup operation; this
 * module does not own UI state, notifications, or navigation.
 */
import {
  captureNoteCategorySnapshot,
  getActiveNoteIdsUnderCategoryPath,
  moveNoteToUncategorized,
  restoreNoteCategorySnapshot,
} from "./categoryDeletionHelpers";

/**
 * Refresh active note membership immediately before a category-warning action.
 * A note may have entered the category after the warning was opened; callers
 * must fail closed if the current note list cannot be read.
 */
export const getCurrentNoteIdsUnderCategoryPath = async (storage, path) => {
  if (!storage || typeof storage.getAllNotes !== "function") {
    throw new TypeError("A storage adapter with getAllNotes support is required");
  }
  const notes = await storage.getAllNotes();
  return getActiveNoteIdsUnderCategoryPath(notes, path);
};

const normalizeCategoryPath = (path) =>
  (Array.isArray(path) ? path : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);

const noteIsUnderCategoryPath = (note, targetPath) => {
  const target = normalizeCategoryPath(targetPath);
  if (target.length === 0) return false;
  const modern = normalizeCategoryPath(note?.category_path);
  const current = modern.length > 0
    ? modern
    : normalizeCategoryPath([note?.category, note?.subcategory]);
  return current.length >= target.length
    && target.every((segment, index) => current[index] === segment);
};

export const moveStoredNotesToUncategorized = async ({
  storage,
  ids,
  path,
  cleanupPinnedRefs,
  updatedAt = new Date().toISOString(),
}) => {
  if (
    !storage
    || typeof storage.getNote !== "function"
    || typeof storage.saveNote !== "function"
    || (
      path !== undefined
      && (
        typeof storage.moveNoteToUncategorizedIfCategoryMatches !== "function"
        || typeof storage.restoreNoteCategoryIfUnchanged !== "function"
      )
    )
  ) {
    throw new TypeError("A storage adapter with category move support is required");
  }
  if (typeof cleanupPinnedRefs !== "function") {
    throw new TypeError("A pin-cleanup function is required");
  }

  const undoSnap = new Map();
  const rollbackTimestamps = new Map();
  try {
    for (const id of Array.isArray(ids) ? ids : []) {
      // With a category scope, storage checks current membership and clears
      // category fields atomically. Do not split this into getNote/saveNote.
      if (path !== undefined) {
        const previous = await storage.moveNoteToUncategorizedIfCategoryMatches(id, path, updatedAt);
        if (!previous) continue;
        const categorySnapshot = {
          category: previous.category || "",
          subcategory: previous.subcategory || "",
          category_path: Array.isArray(previous.category_path) ? previous.category_path.slice() : [],
        };
        // User Undo may happen much later than the original move. Carry the
        // operation timestamp with the snapshot so Undo cannot restore an old
        // category over a note that has since been edited while Uncategorized.
        Object.defineProperty(categorySnapshot, "_expectedUpdatedAt", {
          value: updatedAt,
          enumerable: false,
        });
        undoSnap.set(id, categorySnapshot);
        if (previous._rollbackTimestamp) {
          rollbackTimestamps.set(id, previous._rollbackTimestamp);
        }
        continue;
      }

      const previous = await storage.getNote(id);
      if (!previous || !noteIsUnderCategoryPath(previous, path)) continue;

      undoSnap.set(id, captureNoteCategorySnapshot(previous));
      rollbackTimestamps.set(id, {
        hadUpdatedAt: Object.prototype.hasOwnProperty.call(previous, "updated_at"),
        updatedAt: previous.updated_at,
      });
      await storage.saveNote(moveNoteToUncategorized(previous, updatedAt));
    }

    const pinSnap = await cleanupPinnedRefs(path);
    return { undoSnap, pinSnap };
  } catch (error) {
    const rollbackErrors = [];
    for (const [id, snapshot] of Array.from(undoSnap.entries()).reverse()) {
      try {
        if (path !== undefined) {
          // Atomic compare-and-restore: do not overwrite a later category or
          // content edit made after this operation moved the note.
          await storage.restoreNoteCategoryIfUnchanged(
            id,
            snapshot,
            rollbackTimestamps.get(id),
            updatedAt,
          );
          continue;
        }
        const current = await storage.getNote(id);
        if (!current) continue;
        const restored = restoreNoteCategorySnapshot(current, snapshot);
        const timestamp = rollbackTimestamps.get(id);
        if (timestamp?.hadUpdatedAt) {
          restored.updated_at = timestamp.updatedAt;
        } else {
          delete restored.updated_at;
        }
        await storage.saveNote(restored);
      } catch (rollbackError) {
        rollbackErrors.push({ id, error: rollbackError });
      }
    }
    if (rollbackErrors.length > 0 && error && typeof error === "object") {
      error.rollbackErrors = rollbackErrors;
    }
    throw error;
  }
};

/**
 * Restore the category fields captured before notes were moved to Uncategorized.
 * Current note content and unrelated edits are preserved by the snapshot helper.
 */
export const restoreStoredNoteCategories = async ({
  storage,
  undoSnap,
  updatedAt = new Date().toISOString(),
}) => {
  if (
    !storage
    || (
      typeof storage.restoreNoteCategoryForUndo !== "function"
      && (typeof storage.getNote !== "function" || typeof storage.saveNote !== "function")
    )
  ) {
    throw new TypeError("A storage adapter with category Undo support is required");
  }
  if (!(undoSnap instanceof Map)) {
    throw new TypeError("A category Undo snapshot Map is required");
  }

  let restoredCount = 0;
  for (const [id, snapshot] of undoSnap.entries()) {
    if (typeof storage.restoreNoteCategoryForUndo === "function") {
      const restored = await storage.restoreNoteCategoryForUndo(id, snapshot, updatedAt);
      if (restored) restoredCount += 1;
      continue;
    }
    const current = await storage.getNote(id);
    if (!current) continue;
    await storage.saveNote(restoreNoteCategorySnapshot(current, snapshot, updatedAt));
    restoredCount += 1;
  }
  return restoredCount;
};

/**
 * Apply an Archive or Trash transition as one recoverable operation.
 * If a note transition or related pin cleanup fails, restore every note
 * already changed before rethrowing the original error.
 */
export const applyStoredNoteLifecycle = async ({
  storage,
  ids,
  transitionNote,
  transitionAction,
  cleanupPinnedRefs,
  path,
}) => {
  if (
    !storage
    || typeof storage.restoreLifecycle !== "function"
    || typeof transitionNote !== "function"
    || (
      path !== undefined
      && (
        typeof storage.transitionNoteLifecycleIfCategoryMatches !== "function"
        || typeof storage.restoreNoteLifecycleIfUnchanged !== "function"
        || (transitionAction !== "archive" && transitionAction !== "trash")
      )
    )
  ) {
    throw new TypeError("A lifecycle storage adapter and transition function are required");
  }
  if (cleanupPinnedRefs !== undefined && typeof cleanupPinnedRefs !== "function") {
    throw new TypeError("Pin cleanup must be a function when provided");
  }

  const undoSnap = new Map();
  try {
    for (const id of Array.isArray(ids) ? ids : []) {
      // When a category scope is present, storage performs the membership
      // check and lifecycle write atomically in one IndexedDB transaction.
      // Do not split this into getNote() followed by a separate write.
      const previous = path !== undefined
        ? await storage.transitionNoteLifecycleIfCategoryMatches(id, path, transitionAction)
        : await transitionNote(id);
      if (previous) undoSnap.set(id, previous);
    }
    const pinSnap = cleanupPinnedRefs ? await cleanupPinnedRefs() : null;
    return { undoSnap, pinSnap };
  } catch (error) {
    const rollbackErrors = [];
    for (const [id, previous] of Array.from(undoSnap.entries()).reverse()) {
      try {
        if (path !== undefined && previous?._expectedLifecycle) {
          await storage.restoreNoteLifecycleIfUnchanged(id, previous);
        } else {
          await storage.restoreLifecycle(id, previous);
        }
      } catch (rollbackError) {
        rollbackErrors.push({ id, error: rollbackError });
      }
    }
    if (rollbackErrors.length > 0 && error && typeof error === "object") {
      error.rollbackErrors = rollbackErrors;
    }
    throw error;
  }
};
