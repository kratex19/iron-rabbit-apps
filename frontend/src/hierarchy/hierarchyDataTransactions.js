/**
 * IRON RABBIT — ATOMIC HIERARCHY DATA TRANSACTIONS
 *
 * Pure record-level operations for permanent-ID hierarchy Trash and Undo.
 * The caller persists the returned complete record with one
 * saveHierarchyData() call. These helpers never write storage or mutate notes.
 */

import {
  trashHierarchyNode,
  restoreHierarchyNode,
  addHierarchyNode,
  insertSubcategoryAfter,
  updateHierarchyNode,
  getHierarchyNode,
  moveHierarchyNode,
} from "./hierarchyModel";
import {
  detachAssociationsForHierarchyTrash,
  restoreAssociationsFromHierarchyTrash,
} from "./hierarchyTrashAssociations";
import {
  buildNotePermanentIdAssociations,
  getReviewedNoteHierarchyAssociation,
  validateNotePermanentIdAssociations,
} from "./notePermanentIdAssociations";
import { validateSavedHierarchyDataRecord } from "./hierarchyDataLoader";

const EMPTY_ASSOCIATIONS = Object.freeze({
  version: 1,
  by_note_id: Object.freeze({}),
});

export class HierarchyDataTransactionError extends Error {
  constructor(message, code = "HIERARCHY_DATA_TRANSACTION_ERROR", details = {}) {
    super(message);
    this.name = "HierarchyDataTransactionError";
    this.code = code;
    Object.assign(this, details);
  }
}

function validateHierarchyDataRecord(record) {
  const validation = validateSavedHierarchyDataRecord(record);
  if (!validation.valid) {
    throw new HierarchyDataTransactionError(
      validation.error || "The saved hierarchy record is invalid.",
      "INVALID_HIERARCHY_DATA_RECORD"
    );
  }
}

/**
 * Persist the open/closed state for a Main Category or Subcategory.
 * Accordion state is keyed by permanent ID and never inferred from its name.
 */
export function setHierarchyDataAccordionState(record, nodeId, isOpen) {
  validateHierarchyDataRecord(record);

  const node = getHierarchyNode(record.hierarchy, nodeId);
  if (!node) {
    throw new HierarchyDataTransactionError(
      "The hierarchy accordion item does not exist.",
      "HIERARCHY_NODE_NOT_FOUND"
    );
  }
  if (node.type !== "M" && node.type !== "SC") {
    throw new HierarchyDataTransactionError(
      "Only Main Categories and Subcategories can have accordion state.",
      "HIERARCHY_NODE_NOT_ACCORDION"
    );
  }
  if (typeof isOpen !== "boolean") {
    throw new HierarchyDataTransactionError(
      "Accordion state must be true or false.",
      "INVALID_ACCORDION_STATE"
    );
  }

  const nextRecord = {
    ...record,
    hierarchy: updateHierarchyNode(record.hierarchy, nodeId, {
      accordion_open: isOpen,
    }),
  };
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    nodeId,
    accordion_open: isOpen,
  };
}

/**
 * Reassign one reviewed note to a different permanent-ID hierarchy node.
 *
 * The note's legacy category fields and the association's original
 * reviewed_path / legacy_node_id remain unchanged. Only the explicit
 * permanent target changes. This keeps migration provenance intact while
 * allowing the user to organize notes independently of legacy category names.
 */
export function reassignNoteHierarchyDataNode(
  record,
  note,
  targetNodeId,
  expectedCurrentNodeId
) {
  validateHierarchyDataRecord(record);

  if (!note || typeof note.id !== "string" || !note.id.trim()) {
    throw new HierarchyDataTransactionError(
      "A valid note ID is required for hierarchy reassignment.",
      "INVALID_NOTE_ID"
    );
  }
  if (note.archived_at || note.deleted_at) {
    throw new HierarchyDataTransactionError(
      "Only active notes can be reassigned in the Home hierarchy.",
      "NOTE_NOT_ACTIVE",
      { noteId: note.id }
    );
  }
  if (typeof targetNodeId !== "string" || !targetNodeId.trim()) {
    throw new HierarchyDataTransactionError(
      "A permanent target hierarchy node ID is required.",
      "INVALID_TARGET_HIERARCHY_NODE_ID"
    );
  }
  if (
    typeof expectedCurrentNodeId !== "string" ||
    !expectedCurrentNodeId.trim()
  ) {
    throw new HierarchyDataTransactionError(
      "The expected current hierarchy node ID is required.",
      "INVALID_EXPECTED_HIERARCHY_NODE_ID"
    );
  }

  const association = getReviewedNoteHierarchyAssociation(
    note,
    record.note_associations,
    record.hierarchy
  );
  if (!association) {
    throw new HierarchyDataTransactionError(
      "The note does not have a current, reviewed permanent-ID association.",
      "NOTE_HIERARCHY_ASSOCIATION_UNRESOLVED",
      { noteId: note.id }
    );
  }
  if (association.hierarchy_node_id !== expectedCurrentNodeId) {
    throw new HierarchyDataTransactionError(
      "The note's hierarchy association changed before reassignment. Refresh and try again.",
      "STALE_NOTE_HIERARCHY_ASSOCIATION",
      {
        noteId: note.id,
        expectedCurrentNodeId,
        actualCurrentNodeId: association.hierarchy_node_id,
      }
    );
  }

  const targetNode = getHierarchyNode(record.hierarchy, targetNodeId);
  if (!targetNode) {
    throw new HierarchyDataTransactionError(
      "The destination hierarchy node does not exist.",
      "TARGET_HIERARCHY_NODE_NOT_FOUND",
      { noteId: note.id, targetNodeId }
    );
  }

  if (targetNodeId === association.hierarchy_node_id) {
    return {
      hierarchyData: record,
      noteId: note.id,
      previousNodeId: association.hierarchy_node_id,
      nodeId: targetNodeId,
      targetPath: getHierarchyNodePath(record.hierarchy, targetNodeId),
      changed: false,
    };
  }

  const targetPath = getHierarchyNodePath(record.hierarchy, targetNodeId);
  if (!targetPath) {
    throw new HierarchyDataTransactionError(
      "The destination hierarchy path cannot be verified.",
      "TARGET_HIERARCHY_PATH_INVALID",
      { noteId: note.id, targetNodeId }
    );
  }

  const nextAssociation = {
    ...association,
    hierarchy_node_id: targetNodeId,
    approved_type: targetNode.type,
    reviewed_target_path: targetPath,
    manually_reassigned: true,
  };
  const nextAssociations = {
    ...record.note_associations,
    by_note_id: {
      ...record.note_associations.by_note_id,
      [note.id]: nextAssociation,
    },
  };
  const nextRecord = {
    ...record,
    note_associations: nextAssociations,
  };
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    noteId: note.id,
    previousNodeId: association.hierarchy_node_id,
    nodeId: targetNodeId,
    targetPath,
    changed: true,
  };
}

/**
 * Persist the pinned state for one permanent-ID hierarchy node.
 * Pinning is metadata only: it never moves or duplicates the hierarchy node.
 */
export function setHierarchyDataPinnedState(record, nodeId, isPinned) {
  validateHierarchyDataRecord(record);

  const node = getHierarchyNode(record.hierarchy, nodeId);
  if (!node) {
    throw new HierarchyDataTransactionError(
      "The hierarchy item to pin does not exist.",
      "HIERARCHY_NODE_NOT_FOUND"
    );
  }
  if (typeof isPinned !== "boolean") {
    throw new HierarchyDataTransactionError(
      "Pinned state must be true or false.",
      "INVALID_PINNED_STATE"
    );
  }

  const nextRecord = {
    ...record,
    hierarchy: updateHierarchyNode(record.hierarchy, nodeId, {
      pinned: isPinned,
    }),
  };
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    nodeId,
    pinned: isPinned,
  };
}

/**
 * Resolve a node's current display path from its permanent-ID ancestry.
 * Returns null for a broken or cyclic ancestry rather than guessing a path.
 */
function getHierarchyNodePath(hierarchy, nodeId) {
  const path = [];
  const visited = new Set();
  let cursor = hierarchy?.nodes?.[nodeId];

  while (cursor) {
    if (visited.has(cursor.id) ||
        typeof cursor.name !== "string" ||
        !cursor.name.trim()) {
      return null;
    }
    visited.add(cursor.id);
    path.unshift(cursor.name);

    if (cursor.parent_id == null) break;
    cursor = hierarchy.nodes[cursor.parent_id];
  }

  if (!cursor || cursor.parent_id != null) return null;
  return path;
}

/**
 * Create one permanent-ID hierarchy node and persist it as part of the
 * complete saved record. Creating a Subcategory beneath a Level uses the
 * model's insertion operation so existing direct Level children are retained
 * beneath the new Subcategory with their permanent IDs unchanged.
 */
export function createHierarchyDataNode(record, options = {}) {
  validateHierarchyDataRecord(record);

  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new HierarchyDataTransactionError(
      "Hierarchy creation options must be an object.",
      "INVALID_HIERARCHY_CREATE_OPTIONS"
    );
  }

  const { type, name, parentId = null, position, id } = options;
  const parent = parentId == null
    ? null
    : getHierarchyNode(record.hierarchy, parentId);

  let nextHierarchy;
  if (type === "SC" && parent?.type === "L") {
    if (position !== undefined && position !== 0) {
      throw new HierarchyDataTransactionError(
        "A Subcategory inserted beneath a Level must occupy the first position.",
        "INVALID_SUBCATEGORY_INSERTION_POSITION"
      );
    }
    nextHierarchy = insertSubcategoryAfter(record.hierarchy, parentId, {
      name,
      id,
    });
  } else {
    nextHierarchy = addHierarchyNode(record.hierarchy, {
      type,
      name,
      parentId,
      position,
      id,
    });
  }

  let nextAssociations = record.note_associations;
  if (record.note_associations) {
    const byNoteId = {};
    Object.entries(record.note_associations.by_note_id).forEach(
      ([noteId, association]) => {
        const nextPath = getHierarchyNodePath(
          nextHierarchy,
          association.hierarchy_node_id
        );
        if (!nextPath) {
          throw new HierarchyDataTransactionError(
            "A reviewed note association no longer has a verifiable hierarchy path after creation.",
            "CREATED_ASSOCIATION_PATH_INVALID",
            { noteId, hierarchyNodeId: association.hierarchy_node_id }
          );
        }

        const previousTargetPath =
          association.reviewed_target_path ?? association.reviewed_path;
        const pathChanged =
          !Array.isArray(previousTargetPath) ||
          previousTargetPath.length !== nextPath.length ||
          !nextPath.every((segment, index) =>
            segment === previousTargetPath[index]
          );

        Object.defineProperty(byNoteId, noteId, {
          value: pathChanged
            ? { ...association, reviewed_target_path: nextPath }
            : association,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    );

    nextAssociations = {
      ...record.note_associations,
      by_note_id: byNoteId,
    };
  }

  const nextRecord = {
    ...record,
    hierarchy: nextHierarchy,
    ...(nextAssociations !== undefined
      ? { note_associations: nextAssociations }
      : {}),
  };
  validateHierarchyDataRecord(nextRecord);

  const createdNode = getHierarchyNode(nextHierarchy, id ?? (
    parentId == null
      ? nextHierarchy.root_ids.find(nodeId =>
          !record.hierarchy.root_ids.includes(nodeId)
        )
      : nextHierarchy.nodes[parentId]?.children_ids.find(nodeId =>
          !record.hierarchy.nodes[parentId]?.children_ids.includes(nodeId)
        )
  ));

  if (!createdNode) {
    throw new HierarchyDataTransactionError(
      "The newly created hierarchy node could not be resolved.",
      "CREATED_HIERARCHY_NODE_NOT_FOUND"
    );
  }

  return {
    hierarchyData: nextRecord,
    nodeId: createdNode.id,
    parentId: createdNode.parent_id,
    position: createdNode.position,
  };
}

/**
 * Rename a permanent-ID hierarchy node without changing its identity or type.
 * Reviewed note target paths are refreshed while original reviewed_path
 * provenance and legacy note category paths remain untouched.
 */
export function renameHierarchyDataNode(record, nodeId, name) {
  validateHierarchyDataRecord(record);

  const node = getHierarchyNode(record.hierarchy, nodeId);
  if (!node) {
    throw new HierarchyDataTransactionError(
      "The hierarchy item to rename does not exist.",
      "HIERARCHY_NODE_NOT_FOUND"
    );
  }

  const nextHierarchy = updateHierarchyNode(record.hierarchy, nodeId, { name });
  let nextAssociations = record.note_associations;

  if (record.note_associations) {
    const byNoteId = {};
    Object.entries(record.note_associations.by_note_id).forEach(
      ([noteId, association]) => {
        const nextPath = getHierarchyNodePath(
          nextHierarchy,
          association.hierarchy_node_id
        );
        if (!nextPath) {
          throw new HierarchyDataTransactionError(
            "A reviewed note association no longer has a verifiable hierarchy path after the rename.",
            "RENAMED_ASSOCIATION_PATH_INVALID",
            { noteId, hierarchyNodeId: association.hierarchy_node_id }
          );
        }

        const previousTargetPath =
          association.reviewed_target_path ?? association.reviewed_path;
        const pathChanged =
          !Array.isArray(previousTargetPath) ||
          previousTargetPath.length !== nextPath.length ||
          !nextPath.every((segment, index) =>
            segment === previousTargetPath[index]
          );

        Object.defineProperty(byNoteId, noteId, {
          value: pathChanged
            ? { ...association, reviewed_target_path: nextPath }
            : association,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    );

    nextAssociations = {
      ...record.note_associations,
      by_note_id: byNoteId,
    };
  }

  const nextRecord = {
    ...record,
    hierarchy: nextHierarchy,
    ...(nextAssociations !== undefined
      ? { note_associations: nextAssociations }
      : {}),
  };
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    nodeId,
    name: nextHierarchy.nodes[nodeId].name,
  };
}

/**
 * Move a complete permanent-ID subtree inside one saved-record transaction.
 *
 * Reviewed note links remain attached to the same permanent node IDs. When a
 * move changes a linked node's hierarchy path, only reviewed_target_path is
 * refreshed to reflect the user's explicit structural move; legacy
 * reviewed_path and note category_path values are never changed.
 */
export function moveHierarchyDataNode(record, nodeId, newParentId, position) {
  validateHierarchyDataRecord(record);

  const movingNode = getHierarchyNode(record.hierarchy, nodeId);
  if (!movingNode) {
    throw new HierarchyDataTransactionError(
      "The hierarchy item to move does not exist.",
      "HIERARCHY_NODE_NOT_FOUND"
    );
  }

  const nextHierarchy = moveHierarchyNode(
    record.hierarchy,
    nodeId,
    newParentId ?? null,
    position
  );

  // A supplied position is an explicit insertion instruction. The model's
  // lower-level helper clamps out-of-range values for legacy callers, but a
  // saved-record transaction must reject a mismatch rather than silently
  // persist the item somewhere other than the requested position.
  if (position !== undefined) {
    const actualParentId = nextHierarchy.nodes[nodeId].parent_id;
    const actualSiblings = actualParentId == null
      ? nextHierarchy.root_ids
      : nextHierarchy.nodes[actualParentId]?.children_ids;
    const actualPosition = Array.isArray(actualSiblings)
      ? actualSiblings.indexOf(nodeId)
      : -1;

    if (!Number.isInteger(position) || actualPosition !== position) {
      throw new HierarchyDataTransactionError(
        "The requested hierarchy insertion position is invalid.",
        "INVALID_MOVE_POSITION",
        { nodeId, requestedPosition: position, actualPosition }
      );
    }
  }

  let nextAssociations = record.note_associations;
  if (record.note_associations) {
    const byNoteId = {};
    Object.entries(record.note_associations.by_note_id).forEach(
      ([noteId, association]) => {
        const nextPath = getHierarchyNodePath(
          nextHierarchy,
          association.hierarchy_node_id
        );
        if (!nextPath) {
          throw new HierarchyDataTransactionError(
            "A reviewed note association no longer has a verifiable hierarchy path after the move.",
            "MOVED_ASSOCIATION_PATH_INVALID",
            { noteId, hierarchyNodeId: association.hierarchy_node_id }
          );
        }

        const previousTargetPath =
          association.reviewed_target_path ?? association.reviewed_path;
        const pathChanged =
          !Array.isArray(previousTargetPath) ||
          previousTargetPath.length !== nextPath.length ||
          !nextPath.every((segment, index) =>
            segment === previousTargetPath[index]
          );

        Object.defineProperty(byNoteId, noteId, {
          value: pathChanged
            ? { ...association, reviewed_target_path: nextPath }
            : association,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    );

    nextAssociations = {
      ...record.note_associations,
      by_note_id: byNoteId,
    };
  }

  const nextRecord = {
    ...record,
    hierarchy: nextHierarchy,
    ...(nextAssociations !== undefined
      ? { note_associations: nextAssociations }
      : {}),
  };
  validateHierarchyDataRecord(nextRecord);

  const parentId = nextHierarchy.nodes[nodeId].parent_id;
  const siblings = parentId == null
    ? nextHierarchy.root_ids
    : nextHierarchy.nodes[parentId].children_ids;

  return {
    hierarchyData: nextRecord,
    nodeId,
    parentId,
    position: siblings.indexOf(nodeId),
  };
}

/**
 * Trash a permanent-ID subtree and detach its reviewed note associations.
 * All changes are returned together as one complete saved hierarchy record.
 */
export function trashHierarchyDataNode(record, nodeId) {
  validateHierarchyDataRecord(record);

  const trashed = trashHierarchyNode(record.hierarchy, nodeId);
  const associations = record.note_associations ?? EMPTY_ASSOCIATIONS;
  const detached = detachAssociationsForHierarchyTrash(
    associations,
    trashed.trashEntry
  );

  const nextRecord = {
    ...record,
    hierarchy: trashed.state,
    trash: [...record.trash, detached.trashEntry],
    note_associations: detached.associations,
  };
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    trashEntry: detached.trashEntry,
    removedNoteIds: detached.removedNoteIds,
  };
}

/**
 * Undo one Trash entry by stable identity. A numeric index remains supported
 * for older callers, but UI callers should pass the selected entry identity
 * so a concurrent Trash-list reorder cannot change the restore target.
 *
 * Association conflicts abort the complete operation. This prevents a
 * hierarchy subtree from being restored while some of its reviewed links
 * are silently omitted or overwritten.
 */
export function restoreHierarchyDataTrashEntry(record, selectedEntry) {
  validateHierarchyDataRecord(record);

  let trashIndex = -1;
  if (Number.isInteger(selectedEntry)) {
    trashIndex = selectedEntry;
  } else if (
    selectedEntry &&
    typeof selectedEntry === "object" &&
    typeof selectedEntry.root_id === "string" &&
    typeof selectedEntry.trashed_at === "string"
  ) {
    const matches = record.trash
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) =>
        entry?.root_id === selectedEntry.root_id &&
        entry?.trashed_at === selectedEntry.trashed_at
      );
    if (matches.length === 1) trashIndex = matches[0].index;
  }

  if (!Number.isInteger(trashIndex) ||
      trashIndex < 0 || trashIndex >= record.trash.length) {
    throw new HierarchyDataTransactionError(
      "The selected hierarchy Trash entry does not exist.",
      "TRASH_ENTRY_NOT_FOUND"
    );
  }

  const trashEntry = record.trash[trashIndex];
  const restoredHierarchy = restoreHierarchyNode(record.hierarchy, trashEntry);

  let nextAssociations = record.note_associations;
  let restoredNoteIds = [];
  let conflicts = [];

  if (Object.prototype.hasOwnProperty.call(trashEntry, "note_associations")) {
    const associationResult = restoreAssociationsFromHierarchyTrash(
      record.note_associations ?? EMPTY_ASSOCIATIONS,
      trashEntry
    );
    restoredNoteIds = associationResult.restoredNoteIds;
    conflicts = associationResult.conflicts;

    if (conflicts.length > 0) {
      throw new HierarchyDataTransactionError(
        "Undo cannot complete because one or more notes now have different reviewed hierarchy associations.",
        "NOTE_ASSOCIATION_RESTORE_CONFLICT",
        { conflicts }
      );
    }

    // The original parent may have moved while this subtree was in
    // Trash. Restore by permanent ID, then refresh the restored associations'
    // target paths against the hierarchy's current location. Legacy reviewed
    // paths remain immutable.
    const refreshedAssociations = {};
    Object.entries(associationResult.associations.by_note_id).forEach(
      ([noteId, association]) => {
        const currentTargetPath = getHierarchyNodePath(
          restoredHierarchy,
          association.hierarchy_node_id
        );
        if (!currentTargetPath) {
          throw new HierarchyDataTransactionError(
            "Undo cannot resolve a restored note association in the current hierarchy.",
            "NOTE_ASSOCIATION_RESTORE_INVALID",
            { noteId, hierarchyNodeId: association.hierarchy_node_id }
          );
        }

        const previousTargetPath =
          association.reviewed_target_path ?? association.reviewed_path;
        const pathChanged =
          !Array.isArray(previousTargetPath) ||
          previousTargetPath.length !== currentTargetPath.length ||
          !currentTargetPath.every((segment, index) =>
            segment === previousTargetPath[index]
          );

        Object.defineProperty(refreshedAssociations, noteId, {
          value: pathChanged
            ? { ...association, reviewed_target_path: currentTargetPath }
            : association,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    );
    const associationsForValidation = {
      ...associationResult.associations,
      by_note_id: refreshedAssociations,
    };
    const associationValidation = validateNotePermanentIdAssociations(
      associationsForValidation,
      restoredHierarchy
    );
    if (!associationValidation.valid) {
      throw new HierarchyDataTransactionError(
        "Undo cannot restore the saved note associations because their reviewed paths no longer match the hierarchy.",
        "NOTE_ASSOCIATION_RESTORE_INVALID",
        { errors: associationValidation.errors }
      );
    }

    nextAssociations = associationsForValidation;
  }

  const nextRecord = {
    ...record,
    hierarchy: restoredHierarchy,
    trash: record.trash.filter((_, index) => index !== trashIndex),
  };

  if (nextAssociations !== undefined) {
    nextRecord.note_associations = nextAssociations;
  }
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    restoredRootId: trashEntry.root_id,
    restoredNoteIds,
    conflicts,
  };
}

/** Permanently remove one validated hierarchy Trash snapshot. This operation
 * only edits the hierarchy record; note records live in a separate store and
 * are never read, updated, or deleted here. */
export function permanentlyDeleteHierarchyTrashEntry(record, selectedEntry) {
  validateHierarchyDataRecord(record);
  const matches = record.trash
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => selectedEntry &&
      entry?.root_id === selectedEntry.root_id &&
      entry?.trashed_at === selectedEntry.trashed_at);
  if (matches.length !== 1) {
    throw new HierarchyDataTransactionError(
      "The selected hierarchy Trash entry does not exist.",
      "TRASH_ENTRY_NOT_FOUND"
    );
  }
  const nextRecord = {
    ...record,
    trash: record.trash.filter((_, index) => index !== matches[0].index),
  };
  validateHierarchyDataRecord(nextRecord);
  return { hierarchyData: nextRecord, deletedRootId: matches[0].entry.root_id };
}

/** Permanently remove all validated hierarchy Trash snapshots. Active nodes
 * and active note associations are preserved. */
export function emptyHierarchyTrash(record, expectedEntries = null) {
  validateHierarchyDataRecord(record);
  if (expectedEntries !== null) {
    if (!Array.isArray(expectedEntries)) {
      throw new HierarchyDataTransactionError(
        "The confirmed hierarchy Trash snapshot is invalid.",
        "INVALID_HIERARCHY_TRASH_SNAPSHOT"
      );
    }
    const identity = entry => `${entry?.root_id ?? ""}\u241F${entry?.trashed_at ?? ""}`;
    const expectedIds = expectedEntries.map(identity).sort();
    const currentIds = record.trash.map(identity).sort();
    if (expectedIds.length !== currentIds.length ||
        expectedIds.some((entryId, index) => entryId !== currentIds[index])) {
      throw new HierarchyDataTransactionError(
        "Hierarchy Trash changed after confirmation. Review the current entries and confirm again.",
        "STALE_HIERARCHY_TRASH_SNAPSHOT"
      );
    }
  }
  const deletedEntryCount = record.trash.length;
  const nextRecord = { ...record, trash: [] };
  validateHierarchyDataRecord(nextRecord);
  return { hierarchyData: nextRecord, deletedEntryCount };
}


/**
 * Apply explicitly reviewed note-to-hierarchy associations to a saved record.
 *
 * The proposal must be the output of the read-only proposal builder. Approved
 * links are merged by permanent note ID; unrelated reviewed links and all
 * other hierarchy record fields are preserved. A proposal cannot change note
 * objects or legacy category paths.
 */
export function saveReviewedNoteHierarchyAssociations(record, proposal) {
  validateHierarchyDataRecord(record);

  if (
    !proposal ||
    proposal.read_only !== true ||
    proposal.notes_modified !== false ||
    proposal.storage_written !== false ||
    proposal.category_paths_changed !== false ||
    proposal.permanent_ids_assigned !== false ||
    proposal.hierarchy_valid !== true ||
    !Array.isArray(proposal.results)
  ) {
    throw new HierarchyDataTransactionError(
      "A valid read-only association review proposal is required.",
      "INVALID_ASSOCIATION_REVIEW_PROPOSAL"
    );
  }

  let approved;
  try {
    approved = buildNotePermanentIdAssociations(proposal);
  } catch (error) {
    throw new HierarchyDataTransactionError(
      error?.message || "The reviewed associations could not be built.",
      "INVALID_REVIEWED_ASSOCIATIONS"
    );
  }

  const existing = record.note_associations ?? EMPTY_ASSOCIATIONS;
  const mergedByNoteId = { ...existing.by_note_id };

  Object.entries(approved.by_note_id).forEach(([noteId, association]) => {
    Object.defineProperty(mergedByNoteId, noteId, {
      value: association,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  });

  const associations = {
    version: 1,
    by_note_id: mergedByNoteId,
  };
  const associationValidation = validateNotePermanentIdAssociations(
    associations,
    record.hierarchy
  );
  if (!associationValidation.valid) {
    throw new HierarchyDataTransactionError(
      "The reviewed associations do not match the saved hierarchy.",
      "REVIEWED_ASSOCIATIONS_INVALID",
      { errors: associationValidation.errors }
    );
  }

  const nextRecord = {
    ...record,
    note_associations: associations,
  };
  validateHierarchyDataRecord(nextRecord);

  return {
    hierarchyData: nextRecord,
    savedNoteIds: Object.keys(approved.by_note_id),
    associationCount: Object.keys(associations.by_note_id).length,
  };
}
