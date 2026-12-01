/**
 * Storage orchestration for moving notes out of a category being deleted.
 *
 * Kept separate from NotesApp so the storage sequence can be tested directly.
 * The caller supplies the storage adapter and pin-cleanup operation; this
 * module does not own UI state, notifications, or navigation.
 */
import {
  captureNoteCategorySnapshot,
  moveNoteToUncategorized,
} from "./categoryDeletionHelpers";

export const moveStoredNotesToUncategorized = async ({
  storage,
  ids,
  path,
  cleanupPinnedRefs,
  updatedAt = new Date().toISOString(),
}) => {
  if (!storage || typeof storage.getNote !== "function" || typeof storage.saveNote !== "function") {
    throw new TypeError("A storage adapter with getNote and saveNote is required");
  }
  if (typeof cleanupPinnedRefs !== "function") {
    throw new TypeError("A pin-cleanup function is required");
  }

  const undoSnap = new Map();
  for (const id of Array.isArray(ids) ? ids : []) {
    const previous = await storage.getNote(id);
    if (!previous) continue;

    undoSnap.set(id, captureNoteCategorySnapshot(previous));
    await storage.saveNote(moveNoteToUncategorized(previous, updatedAt));
  }

  const pinSnap = await cleanupPinnedRefs(path);
  return { undoSnap, pinSnap };
};
