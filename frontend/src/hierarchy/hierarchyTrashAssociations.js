/**
 * IRON RABBIT — REVERSIBLE NOTE ASSOCIATIONS FOR HIERARCHY TRASH
 *
 * Pure helpers only. They do not read or write storage, mutate notes, or
 * change the hierarchy model. The caller persists the returned hierarchy,
 * Trash entry, and active association record together.
 */

const isRecord = value =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function cloneAssociationMap(source) {
  const result = {};
  Object.entries(source).forEach(([noteId, association]) => {
    const clone = { ...association };
    if (Array.isArray(association.reviewed_path)) {
      clone.reviewed_path = [...association.reviewed_path];
    }
    if (Array.isArray(association.reviewed_target_path)) {
      clone.reviewed_target_path = [...association.reviewed_target_path];
    }
    if (Array.isArray(association.target_path)) {
      clone.target_path = [...association.target_path];
    }
    Object.defineProperty(result, noteId, {
      value: clone,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  });
  return result;
}

function validateAssociationRecord(associations) {
  if (!isRecord(associations) || associations.version !== 1 ||
      !isRecord(associations.by_note_id)) {
    throw new TypeError("Note associations must be a version 1 by_note_id record.");
  }

  Object.entries(associations.by_note_id).forEach(([noteId, association]) => {
    if (!noteId.trim() || !isRecord(association) ||
        typeof association.hierarchy_node_id !== "string" ||
        !association.hierarchy_node_id.trim()) {
      throw new TypeError(`Invalid reviewed note association: ${noteId}`);
    }

    if (association.provenance === "user_selected") {
      if (!["M", "SC", "Sc", "L", "SL", "BR"].includes(association.node_type) ||
          !Array.isArray(association.target_path) ||
          !association.target_path.length ||
          !association.target_path.every(segment =>
            typeof segment === "string" && segment.trim()
          )) {
        throw new TypeError(`Invalid reviewed note association: ${noteId}`);
      }
      return;
    }

    if (typeof association.approved_type !== "string" ||
        typeof association.legacy_node_id !== "string" ||
        !association.legacy_node_id.trim() ||
        !Array.isArray(association.reviewed_path) ||
        !association.reviewed_path.length ||
        !association.reviewed_path.every(segment =>
          typeof segment === "string" && segment.trim()
        ) ||
        (association.reviewed_target_path !== undefined &&
          (!Array.isArray(association.reviewed_target_path) ||
            !association.reviewed_target_path.length ||
            !association.reviewed_target_path.every(segment =>
              typeof segment === "string" && segment.trim()
            ))) ||
        association.reviewed !== true) {
      throw new TypeError(`Invalid reviewed note association: ${noteId}`);
    }
  });
}

/**
 * Detach associations that target nodes in a newly-created hierarchy Trash
 * entry. Their complete reviewed records are snapshotted on that entry.
 *
 * @returns {{ associations: object, trashEntry: object, removedNoteIds: string[] }}
 */
export function detachAssociationsForHierarchyTrash(associations, trashEntry) {
  validateAssociationRecord(associations);
  if (!isRecord(trashEntry) || !isRecord(trashEntry.nodes)) {
    throw new TypeError("A hierarchy Trash entry with nodes is required.");
  }

  const trashedNodeIds = new Set(Object.keys(trashEntry.nodes));
  const active = {};
  const detached = {};

  Object.entries(associations.by_note_id).forEach(([noteId, association]) => {
    const destination = trashedNodeIds.has(association.hierarchy_node_id)
      ? detached
      : active;
    const clone = { ...association };
    if (Array.isArray(association.reviewed_path)) {
      clone.reviewed_path = [...association.reviewed_path];
    }
    if (Array.isArray(association.reviewed_target_path)) {
      clone.reviewed_target_path = [...association.reviewed_target_path];
    }
    if (Array.isArray(association.target_path)) {
      clone.target_path = [...association.target_path];
    }
    Object.defineProperty(destination, noteId, {
      value: clone,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  });

  const nextAssociations = {
    version: 1,
    by_note_id: active,
  };
  const nextTrashEntry = {
    ...trashEntry,
    note_associations: {
      version: 1,
      by_note_id: detached,
    },
  };

  return {
    associations: nextAssociations,
    trashEntry: nextTrashEntry,
    removedNoteIds: Object.keys(detached),
  };
}

/**
 * Restore snapshotted associations after the hierarchy subtree has been
 * restored. Existing associations win: a newer/current link is never
 * overwritten. Conflicts are returned for explicit review by the caller.
 *
 * @returns {{ associations: object, restoredNoteIds: string[], conflicts: string[] }}
 */
export function restoreAssociationsFromHierarchyTrash(
  associations,
  trashEntry
) {
  validateAssociationRecord(associations);
  const snapshotValidation = validateHierarchyTrashAssociationSnapshot(trashEntry);
  if (!snapshotValidation.valid ||
      !Object.prototype.hasOwnProperty.call(trashEntry, "note_associations")) {
    throw new TypeError("Hierarchy Trash entry has no valid association snapshot.");
  }

  const restored = cloneAssociationMap(associations.by_note_id);
  const restoredNoteIds = [];
  const conflicts = [];

  Object.entries(trashEntry.note_associations.by_note_id).forEach(
    ([noteId, association]) => {
      if (Object.prototype.hasOwnProperty.call(restored, noteId)) {
        conflicts.push(noteId);
        return;
      }
      const clone = { ...association };
      if (Array.isArray(association.reviewed_path)) {
        clone.reviewed_path = [...association.reviewed_path];
      }
      if (Array.isArray(association.reviewed_target_path)) {
        clone.reviewed_target_path = [...association.reviewed_target_path];
      }
      if (Array.isArray(association.target_path)) {
        clone.target_path = [...association.target_path];
      }
      Object.defineProperty(restored, noteId, {
        value: clone,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      restoredNoteIds.push(noteId);
    }
  );

  return {
    associations: { version: 1, by_note_id: restored },
    restoredNoteIds,
    conflicts,
  };
}


/**
 * Validate an optional association snapshot embedded in a hierarchy Trash
 * entry. The snapshot may only point to nodes inside that same entry.
 */
export function validateHierarchyTrashAssociationSnapshot(trashEntry) {
  if (!isRecord(trashEntry) || !isRecord(trashEntry.nodes)) {
    return { valid: false, errors: ["A hierarchy Trash entry with nodes is required."] };
  }
  if (!Object.prototype.hasOwnProperty.call(trashEntry, "note_associations")) {
    return { valid: true, errors: [] };
  }

  const snapshot = trashEntry.note_associations;
  try {
    validateAssociationRecord(snapshot);
  } catch (error) {
    return { valid: false, errors: [error.message] };
  }

  const errors = [];
  Object.entries(snapshot.by_note_id).forEach(([noteId, association]) => {
    const target = trashEntry.nodes[association.hierarchy_node_id];
    if (!target) {
      errors.push(`Trash association for note ${noteId} points outside its trashed subtree.`);
      return;
    }
    const approvedType = association.provenance === "user_selected"
      ? association.node_type
      : association.approved_type;
    if (target.type !== approvedType) {
      errors.push(`Trash association for note ${noteId} has a mismatched hierarchy type.`);
    }
    if (association.provenance === "user_selected") {
      const targetPath = association.target_path;
      if (!Array.isArray(targetPath) ||
          targetPath[targetPath.length - 1] !== target.name) {
        errors.push(`Trash association for note ${noteId} has an invalid reviewed path.`);
      }
      return;
    }
    // reviewed_path describes the legacy note category. The permanent
    // hierarchy path is stored separately; older records use the legacy
    // path as a compatibility fallback.
    const reviewedTargetPath = association.reviewed_target_path ?? association.reviewed_path;
    if (reviewedTargetPath[reviewedTargetPath.length - 1] !== target.name) {
      errors.push(`Trash association for note ${noteId} has an invalid reviewed path.`);
    }
  });

  return { valid: errors.length === 0, errors };
}
