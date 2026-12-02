/**
 * Atomic reviewed-association transaction across notes, settings, and hierarchy.
 *
 * The caller supplies a ready IndexedDB database connection and pure audit /
 * persistence functions. All reads and the hierarchy write stay inside one
 * native readwrite transaction; no asynchronous storage calls occur inside it.
 */

function createAssociationSaveError(message, code, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function pathsEqual(left, right) {
  return Array.isArray(left)
    && Array.isArray(right)
    && left.length === right.length
    && left.every((segment, index) => segment === right[index]);
}

export function runReviewedNoteHierarchyAssociationTransaction({
  db,
  proposal,
  buildAudit,
  saveAssociations,
  notify = () => {},
}) {
  if (!db || typeof db.transaction !== "function") {
    return Promise.reject(createAssociationSaveError(
      "An initialized IndexedDB database is required.",
      "ATOMIC_ASSOCIATION_SAVE_UNAVAILABLE"
    ));
  }
  if (typeof buildAudit !== "function" || typeof saveAssociations !== "function") {
    return Promise.reject(new TypeError("Association audit and save functions are required."));
  }

  const proposedRows = proposal.results.filter(
    row => row?.association_status === "PERMANENT_ID_LINK_PROPOSED"
  );
  const noteIds = [];
  const seenNoteIds = new Set();

  for (const row of proposedRows) {
    const noteId = row?.note_id;
    if (typeof noteId !== "string" || !noteId.trim()) {
      return Promise.reject(createAssociationSaveError(
        "Every proposed association must identify a note.",
        "INVALID_REVIEWED_ASSOCIATION_NOTE_ID"
      ));
    }
    if (seenNoteIds.has(noteId)) {
      return Promise.reject(createAssociationSaveError(
        "The review contains more than one proposed association for the same note.",
        "ASSOCIATION_REVIEW_DUPLICATE_NOTE_ID",
        { noteId }
      ));
    }
    seenNoteIds.add(noteId);
    noteIds.push(noteId);
  }

  const requiredStoreNames = ["notes", "settings", "hierarchy"];

  return new Promise((resolve, reject) => {
    let transaction;
    let settled = false;
    let validationError = null;
    let saveResult = null;
    let settingsRecord;
    let hierarchyRecord;
    let settingsRead = false;
    let hierarchyRead = false;
    const noteRecords = new Map();
    const completedNoteReads = new Set();

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The reviewed association transaction failed."));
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
      if (!settingsRead || !hierarchyRead || completedNoteReads.size !== noteIds.length) {
        return;
      }

      try {
        if (hierarchyRecord == null) {
          throw createAssociationSaveError(
            "No saved hierarchy data is available for association review.",
            "HIERARCHY_DATA_NOT_FOUND"
          );
        }

        const currentNotes = noteIds.map(noteId => {
          const note = noteRecords.get(noteId);
          if (!note) {
            throw createAssociationSaveError(
              "A note included in this review no longer exists. Reopen the review before saving.",
              "ASSOCIATION_NOTE_NOT_FOUND",
              { noteId }
            );
          }
          if (String(note.id ?? "") !== noteId) {
            throw createAssociationSaveError(
              "A reviewed note no longer matches its stored note ID.",
              "STALE_ASSOCIATION_REVIEW",
              { noteId }
            );
          }
          return note;
        });

        const audit = buildAudit({
          legacyTree: settingsRecord?.category_tree || {},
          notes: currentNotes,
        });
        const currentAuditByNoteId = new Map(
          audit.results.map(result => [result.note_id, result])
        );

        proposedRows.forEach(row => {
          const currentAudit = currentAuditByNoteId.get(row.note_id);
          if (!currentAudit || currentAudit.status !== "MATCHED") {
            throw createAssociationSaveError(
              "A reviewed note's legacy category path or legacy node mapping is no longer valid. Reopen the review.",
              "ASSOCIATION_LEGACY_MAPPING_CHANGED",
              { noteId: row.note_id, currentStatus: currentAudit?.status ?? "MISSING" }
            );
          }
          if (
            currentAudit.legacy_node_id !== row.legacy_node_id
            || !pathsEqual(currentAudit.path, row.path)
          ) {
            throw createAssociationSaveError(
              "A reviewed note's legacy category mapping changed. Reopen the review.",
              "ASSOCIATION_LEGACY_MAPPING_CHANGED",
              { noteId: row.note_id }
            );
          }
          if (
            currentAudit.archived !== !!row.archived
            || currentAudit.trashed !== !!row.trashed
          ) {
            throw createAssociationSaveError(
              "A reviewed note's Archive or Trash state changed. Reopen the review.",
              "STALE_ASSOCIATION_REVIEW",
              { noteId: row.note_id }
            );
          }
          if ((currentAudit.note_updated_at ?? null) !== (row.note_updated_at ?? null)) {
            throw createAssociationSaveError(
              "A reviewed note changed after the review was prepared. Reopen the review before saving.",
              "ASSOCIATION_NOTE_CHANGED",
              { noteId: row.note_id }
            );
          }
        });

        const result = saveAssociations(hierarchyRecord, proposal);
        transaction.objectStore("hierarchy").put(result.hierarchyData, "hierarchy_data");
        saveResult = result;
      } catch (error) {
        abort(error);
      }
    };

    try {
      transaction = db.transaction(requiredStoreNames, "readwrite");
      const notesObjectStore = transaction.objectStore("notes");
      const settingsObjectStore = transaction.objectStore("settings");
      const hierarchyObjectStore = transaction.objectStore("hierarchy");

      const settingsRequest = settingsObjectStore.get("app_settings");
      settingsRequest.onsuccess = () => {
        settingsRecord = settingsRequest.result;
        settingsRead = true;
        validateAndWrite();
      };
      settingsRequest.onerror = () => abort(settingsRequest.error);

      const hierarchyRequest = hierarchyObjectStore.get("hierarchy_data");
      hierarchyRequest.onsuccess = () => {
        hierarchyRecord = hierarchyRequest.result;
        hierarchyRead = true;
        validateAndWrite();
      };
      hierarchyRequest.onerror = () => abort(hierarchyRequest.error);

      noteIds.forEach(noteId => {
        const request = notesObjectStore.get(noteId);
        request.onsuccess = () => {
          noteRecords.set(noteId, request.result);
          completedNoteReads.add(noteId);
          validateAndWrite();
        };
        request.onerror = () => abort(request.error);
      });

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
