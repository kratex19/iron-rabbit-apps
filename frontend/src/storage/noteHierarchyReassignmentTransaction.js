/**
 * Atomic note-to-hierarchy reassignment transaction.
 *
 * Reads the current note and hierarchy record in one native IndexedDB
 * readwrite transaction. It writes only the hierarchy association record;
 * legacy note category fields remain untouched. A stale note version or
 * association aborts before any write.
 */

import { reassignNoteHierarchyDataNode } from "../hierarchy/hierarchyDataTransactions";

function createReassignmentError(message, code, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

export function runNoteHierarchyReassignmentTransaction({
  db,
  noteId,
  targetNodeId,
  expectedCurrentNodeId,
  expectedNoteUpdatedAt,
  notify = () => {},
}) {
  if (!db || typeof db.transaction !== "function") {
    return Promise.reject(createReassignmentError(
      "An initialized IndexedDB database is required.",
      "ATOMIC_NOTE_REASSIGNMENT_UNAVAILABLE"
    ));
  }
  if (typeof noteId !== "string" || !noteId.trim()) {
    return Promise.reject(createReassignmentError(
      "A valid note ID is required.",
      "INVALID_NOTE_ID"
    ));
  }
  if (typeof targetNodeId !== "string" || !targetNodeId.trim()) {
    return Promise.reject(createReassignmentError(
      "A permanent destination node ID is required.",
      "INVALID_TARGET_HIERARCHY_NODE_ID"
    ));
  }
  if (
    typeof expectedCurrentNodeId !== "string" ||
    !expectedCurrentNodeId.trim()
  ) {
    return Promise.reject(createReassignmentError(
      "The expected current hierarchy node ID is required.",
      "INVALID_EXPECTED_HIERARCHY_NODE_ID"
    ));
  }
  if (expectedNoteUpdatedAt === undefined) {
    return Promise.reject(createReassignmentError(
      "The note version snapshot is required for safe reassignment.",
      "MISSING_NOTE_VERSION_SNAPSHOT"
    ));
  }

  const requiredStoreNames = ["notes", "hierarchy"];

  return new Promise((resolve, reject) => {
    let transaction;
    let settled = false;
    let validationError = null;
    let noteRecord;
    let hierarchyRecord;
    let noteRead = false;
    let hierarchyRead = false;
    let reassignmentResult = null;

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The note hierarchy reassignment failed."));
    };

    const abort = error => {
      validationError = error;
      try {
        transaction.abort();
      } catch {
        fail(error);
      }
    };

    const validateAndWrite = () => {
      if (!noteRead || !hierarchyRead) return;

      try {
        if (!noteRecord || String(noteRecord.id ?? "") !== noteId) {
          throw createReassignmentError(
            "The selected note no longer exists. Refresh Home and try again.",
            "NOTE_NOT_FOUND",
            { noteId }
          );
        }

        if ((noteRecord.updated_at ?? null) !== expectedNoteUpdatedAt) {
          throw createReassignmentError(
            "The note changed before its hierarchy move could be saved. Refresh Home and try again.",
            "STALE_NOTE_VERSION",
            { noteId }
          );
        }

        if (hierarchyRecord == null) {
          throw createReassignmentError(
            "No saved permanent-ID hierarchy is available.",
            "HIERARCHY_DATA_NOT_FOUND"
          );
        }

        reassignmentResult = reassignNoteHierarchyDataNode(
          hierarchyRecord,
          noteRecord,
          targetNodeId,
          expectedCurrentNodeId
        );

        if (reassignmentResult.changed) {
          transaction.objectStore("hierarchy").put(
            reassignmentResult.hierarchyData,
            "hierarchy_data"
          );
        }
      } catch (error) {
        abort(error);
      }
    };

    try {
      transaction = db.transaction(requiredStoreNames, "readwrite");
      const notesStore = transaction.objectStore("notes");
      const hierarchyStore = transaction.objectStore("hierarchy");

      const noteRequest = notesStore.get(noteId);
      noteRequest.onsuccess = () => {
        noteRecord = noteRequest.result;
        noteRead = true;
        validateAndWrite();
      };
      noteRequest.onerror = () => abort(noteRequest.error);

      const hierarchyRequest = hierarchyStore.get("hierarchy_data");
      hierarchyRequest.onsuccess = () => {
        hierarchyRecord = hierarchyRequest.result;
        hierarchyRead = true;
        validateAndWrite();
      };
      hierarchyRequest.onerror = () => abort(hierarchyRequest.error);

      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        if (reassignmentResult?.changed) notify();
        resolve(reassignmentResult);
      };
      transaction.onerror = () => fail(validationError || transaction.error);
      transaction.onabort = () => fail(validationError || transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original setup error.
      }
      fail(error);
    }
  });
}

export default runNoteHierarchyReassignmentTransaction;
