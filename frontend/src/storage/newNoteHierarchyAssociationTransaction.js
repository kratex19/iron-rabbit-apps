/**
 * Atomically save a new note and its explicitly selected permanent-ID
 * hierarchy association.
 *
 * Both records are read and written in one native IndexedDB readwrite
 * transaction. The note's legacy category fields are not changed.
 */

import {
  HIERARCHY_TYPES,
} from "../hierarchy/hierarchyModel";
import {
  validateNotePermanentIdAssociations,
} from "../hierarchy/notePermanentIdAssociations";

function createTransactionError(message, code, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function isNonEmptyPath(path) {
  return Array.isArray(path)
    && path.length > 0
    && path.every(segment => typeof segment === "string" && segment.trim());
}

function pathsEqual(left, right) {
  return Array.isArray(left)
    && Array.isArray(right)
    && left.length === right.length
    && left.every((segment, index) => segment === right[index]);
}

/**
 * Resolve the current path from the permanent-ID ancestry. Broken, cyclic,
 * or disconnected ancestry is rejected rather than guessed.
 */
function getCurrentNodePath(hierarchy, nodeId) {
  const path = [];
  const visited = new Set();
  let cursor = hierarchy?.nodes?.[nodeId];

  if (!cursor) return null;

  while (cursor) {
    if (
      visited.has(cursor.id)
      || typeof cursor.name !== "string"
      || !cursor.name.trim()
    ) {
      return null;
    }

    visited.add(cursor.id);
    path.unshift(cursor.name);

    if (cursor.parent_id == null) {
      return hierarchy.root_ids?.includes(cursor.id) ? path : null;
    }

    const parent = hierarchy.nodes?.[cursor.parent_id];
    if (!parent || !Array.isArray(parent.children_ids)
      || !parent.children_ids.includes(cursor.id)) {
      return null;
    }
    cursor = parent;
  }

  return null;
}

const ALLOWED_TARGET_TYPES = new Set([
  HIERARCHY_TYPES.MAIN,
  HIERARCHY_TYPES.SUBCATEGORY,
  HIERARCHY_TYPES.LEVEL,
  HIERARCHY_TYPES.SUBLEVEL,
  HIERARCHY_TYPES.BRANCH,
]);

export function runNewNoteHierarchyAssociationTransaction({
  db,
  note,
  targetNodeId,
  targetNodeType,
  expectedTargetPath,
  expectedNoteUpdatedAt = null,
  updateExistingNote = false,
  notify = () => {},
}) {
  if (!db || typeof db.transaction !== "function") {
    return Promise.reject(createTransactionError(
      "An initialized IndexedDB database is required.",
      "ATOMIC_NEW_NOTE_SAVE_UNAVAILABLE"
    ));
  }
  if (!note || typeof note !== "object" || Array.isArray(note)
    || typeof note.id !== "string" || !note.id.trim()) {
    return Promise.reject(createTransactionError(
      "A new note with a valid ID is required.",
      "INVALID_NOTE_ID"
    ));
  }
  if (typeof targetNodeId !== "string" || !targetNodeId.trim()) {
    return Promise.reject(createTransactionError(
      "A permanent hierarchy destination ID is required.",
      "INVALID_TARGET_HIERARCHY_NODE_ID"
    ));
  }
  if (!ALLOWED_TARGET_TYPES.has(targetNodeType)) {
    return Promise.reject(createTransactionError(
      "A valid hierarchy destination type is required.",
      "INVALID_TARGET_HIERARCHY_NODE_TYPE"
    ));
  }
  if (!isNonEmptyPath(expectedTargetPath)) {
    return Promise.reject(createTransactionError(
      "The selected hierarchy path snapshot is required.",
      "INVALID_EXPECTED_TARGET_PATH"
    ));
  }

  const requiredStoreNames = ["notes", "hierarchy"];

  return new Promise((resolve, reject) => {
    let transaction;
    let settled = false;
    let validationError = null;
    let existingNote;
    let hierarchyRecord;
    let noteRead = false;
    let hierarchyRead = false;
    let saveResult = null;

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The new-note hierarchy save failed."));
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
      if (!noteRead || !hierarchyRead || settled) return;

      try {
        const isUpdate = updateExistingNote === true;
        if (!isUpdate && existingNote != null) {
          throw createTransactionError(
            "A note with this ID already exists.",
            "NOTE_ID_ALREADY_EXISTS",
            { noteId: note.id }
          );
        }
        if (isUpdate && (!existingNote || existingNote.id !== note.id ||
            (existingNote.updated_at ?? null) !== expectedNoteUpdatedAt)) {
          throw createTransactionError(
            "The note changed before its hierarchy destination could be saved. Refresh and try again.",
            "STALE_NOTE_VERSION",
            { noteId: note.id }
          );
        }

        if (hierarchyRecord == null
          || typeof hierarchyRecord !== "object"
          || Array.isArray(hierarchyRecord)
          || !hierarchyRecord.hierarchy
          || !hierarchyRecord.note_associations
        ) {
          throw createTransactionError(
            "A valid saved permanent-ID hierarchy is required.",
            "HIERARCHY_DATA_NOT_FOUND"
          );
        }

        const target = hierarchyRecord.hierarchy.nodes?.[targetNodeId];
        if (!target) {
          throw createTransactionError(
            "The selected hierarchy destination no longer exists.",
            "HIERARCHY_TARGET_NOT_FOUND",
            { nodeId: targetNodeId }
          );
        }
        if (target.type !== targetNodeType) {
          throw createTransactionError(
            "The selected hierarchy destination type has changed.",
            "HIERARCHY_TARGET_TYPE_MISMATCH",
            { nodeId: targetNodeId }
          );
        }

        const currentTargetPath = getCurrentNodePath(
          hierarchyRecord.hierarchy,
          targetNodeId
        );
        if (!pathsEqual(currentTargetPath, expectedTargetPath)) {
          throw createTransactionError(
            "The selected hierarchy path has changed. Refresh the category selection and try again.",
            "STALE_HIERARCHY_TARGET_PATH",
            { nodeId: targetNodeId }
          );
        }

        const currentAssociations = hierarchyRecord.note_associations;
        const associationValidation = validateNotePermanentIdAssociations(
          currentAssociations,
          hierarchyRecord.hierarchy
        );
        if (!associationValidation.valid) {
          throw createTransactionError(
            "The saved hierarchy associations are invalid. Nothing was saved.",
            "INVALID_EXISTING_NOTE_ASSOCIATIONS",
            { errors: associationValidation.errors }
          );
        }

        const previousAssociation = currentAssociations.by_note_id[note.id];
        if (!isUpdate && previousAssociation) {
          throw createTransactionError(
            "A hierarchy association already exists for this note ID.",
            "NOTE_ASSOCIATION_ALREADY_EXISTS",
            { noteId: note.id }
          );
        }

        let nextAssociation;
        if (previousAssociation?.provenance === "user_selected") {
          nextAssociation = {
            ...previousAssociation,
            hierarchy_node_id: targetNodeId,
            node_type: targetNodeType,
            target_path: [...expectedTargetPath],
          };
        } else if (previousAssociation) {
          nextAssociation = {
            ...previousAssociation,
            hierarchy_node_id: targetNodeId,
            approved_type: targetNodeType,
            reviewed_target_path: [...expectedTargetPath],
            manually_reassigned: true,
          };
        } else {
          nextAssociation = {
            hierarchy_node_id: targetNodeId,
            node_type: targetNodeType,
            provenance: "user_selected",
            target_path: [...expectedTargetPath],
          };
        }

        const nextHierarchyRecord = {
          ...hierarchyRecord,
          note_associations: {
            ...currentAssociations,
            by_note_id: {
              ...currentAssociations.by_note_id,
              [note.id]: nextAssociation,
            },
          },
        };
        const nextAssociationValidation = validateNotePermanentIdAssociations(
          nextHierarchyRecord.note_associations,
          nextHierarchyRecord.hierarchy
        );
        if (!nextAssociationValidation.valid) {
          throw createTransactionError(
            "The selected permanent hierarchy destination could not be validated. Nothing was saved.",
            "INVALID_SELECTED_NOTE_ASSOCIATION",
            { errors: nextAssociationValidation.errors }
          );
        }

        transaction.objectStore("notes").put(note, note.id);
        transaction.objectStore("hierarchy").put(
          nextHierarchyRecord,
          "hierarchy_data"
        );

        saveResult = {
          noteId: note.id,
          hierarchyNodeId: targetNodeId,
          saved: true,
        };
      } catch (error) {
        abort(error);
      }
    };

    try {
      transaction = db.transaction(requiredStoreNames, "readwrite");
      const notesStore = transaction.objectStore("notes");
      const hierarchyStore = transaction.objectStore("hierarchy");

      const noteRequest = notesStore.get(note.id);
      noteRequest.onsuccess = () => {
        existingNote = noteRequest.result;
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
        notify();
        resolve(saveResult);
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

export default runNewNoteHierarchyAssociationTransaction;
