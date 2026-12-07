/**
 * Storage orchestration for moving notes out of a category being deleted.
 *
 * Kept separate from NotesApp so the storage sequence can be tested directly.
 * The caller supplies the storage adapter and pin-cleanup operation; this
 * module does not own UI state, notifications, or navigation.
 */
import {
  getActiveNoteIdsUnderCategoryPath,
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

export const moveStoredNotesToUncategorized = async ({
  storage,
  ids,
  path,
  cleanupPinnedRefs,
  updatedAt = new Date().toISOString(),
}) => {
  if (
    !storage
    || typeof storage.moveNoteToUncategorizedIfCategoryMatches !== "function"
    || typeof storage.restoreNoteCategoryIfUnchanged !== "function"
  ) {
    throw new TypeError("A storage adapter with atomic category move support is required");
  }
  if (typeof cleanupPinnedRefs !== "function") {
    throw new TypeError("A pin-cleanup function is required");
  }

  const categoryPath = normalizeCategoryPath(path);
  if (categoryPath.length === 0) {
    throw new TypeError("A non-empty category path is required");
  }

  const undoSnap = new Map();
  const rollbackTimestamps = new Map();
  try {
    for (const id of Array.isArray(ids) ? ids : []) {
      // Storage revalidates current category membership and clears category
      // fields atomically. Never split this into a read followed by a write.
      const previous = await storage.moveNoteToUncategorizedIfCategoryMatches(
        id,
        categoryPath,
        updatedAt,
      );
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
    }

    const pinSnap = await cleanupPinnedRefs(categoryPath);
    return { undoSnap, pinSnap };
  } catch (error) {
    const rollbackErrors = [];
    for (const [id, snapshot] of Array.from(undoSnap.entries()).reverse()) {
      try {
        // Atomic compare-and-restore: do not overwrite a later category or
        // content edit made after this operation moved the note.
        await storage.restoreNoteCategoryIfUnchanged(
          id,
          snapshot,
          rollbackTimestamps.get(id),
          updatedAt,
        );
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

/**
 * Compare the membership captured by a category warning with the latest
 * active membership. Order is irrelevant; IDs are treated as a set.
 */
export const hasSameNoteIdMembership = (previousIds, latestIds) => {
  const previous = new Set((Array.isArray(previousIds) ? previousIds : []).filter(Boolean).map(String));
  const latest = new Set((Array.isArray(latestIds) ? latestIds : []).filter(Boolean).map(String));
  if (previous.size !== latest.size) return false;
  for (const id of previous) {
    if (!latest.has(id)) return false;
  }
  return true;
};
