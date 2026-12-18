/**
 * IRON RABBIT — REVIEWED NOTE ASSOCIATION RECORD
 *
 * Builds and validates the separate note_associations payload.
 * This module does not read or write storage and never edits notes.
 */

import { HIERARCHY_TYPES } from "./hierarchyModel";

const ALLOWED_TYPES = new Set(Object.values(HIERARCHY_TYPES));

function getNoteCategoryPath(note) {
  if (Array.isArray(note?.category_path)) return note.category_path;

  // An explicitly present but malformed modern path must remain unresolved;
  // do not hide corruption by silently falling back to legacy fields.
  if (note && Object.prototype.hasOwnProperty.call(note, "category_path")) {
    return [];
  }

  return [note?.category, note?.subcategory]
    .filter(segment => typeof segment === "string")
    .map(segment => segment.trim())
    .filter(Boolean);
}

function getHierarchyNodePath(hierarchyState, nodeId) {
  const path = [];
  const visited = new Set();
  let cursor = hierarchyState?.nodes?.[nodeId];

  while (cursor) {
    if (visited.has(cursor.id)) return null;
    visited.add(cursor.id);

    if (typeof cursor.name !== "string" || !cursor.name.trim()) return null;
    path.unshift(cursor.name);

    if (cursor.parent_id == null) break;
    cursor = hierarchyState.nodes[cursor.parent_id];
  }

  if (!cursor || cursor.parent_id != null) return null;
  return path;
}

export function buildNotePermanentIdAssociations(proposal) {
  const rows = Array.isArray(proposal?.results) ? proposal.results : [];
  const byNoteId = {};

  rows.forEach(row => {
    if (row?.association_status !== "PERMANENT_ID_LINK_PROPOSED") return;

    const noteId = row.note_id;
    const hierarchyNodeId = row.proposed_hierarchy_node_id;
    const approvedType = row.approved_type;
    const legacyNodeId = row.legacy_node_id;
    const path = row.path;
    const reviewedTargetPath = row.reviewed_target_path;

    if (typeof noteId !== "string" || !noteId.trim()) {
      throw new Error("A reviewed association requires a note ID.");
    }
    if (Object.prototype.hasOwnProperty.call(byNoteId, noteId)) {
      throw new Error("A note can have only one permanent hierarchy association.");
    }
    if (typeof hierarchyNodeId !== "string" || !hierarchyNodeId.trim()) {
      throw new Error("A reviewed association requires a permanent hierarchy node ID.");
    }
    if (!ALLOWED_TYPES.has(approvedType)) {
      throw new Error("A reviewed association requires a valid approved hierarchy type.");
    }
    if (typeof legacyNodeId !== "string" || !legacyNodeId.trim()) {
      throw new Error("A reviewed association requires a verified legacy node ID.");
    }
    if (!Array.isArray(path) || path.length === 0 ||
        !path.every(segment => typeof segment === "string" && segment.trim())) {
      throw new Error("A reviewed association requires its verified legacy path.");
    }

    if (!Array.isArray(reviewedTargetPath) || reviewedTargetPath.length === 0 ||
        !reviewedTargetPath.every(segment => typeof segment === "string" && segment.trim())) {
      throw new Error("A reviewed association requires its verified permanent target path.");
    }

    Object.defineProperty(byNoteId, noteId, {
      value: {
        hierarchy_node_id: hierarchyNodeId,
        approved_type: approvedType,
        legacy_node_id: legacyNodeId,
        reviewed_path: [...path],
        reviewed_target_path: [...reviewedTargetPath],
        reviewed: true,
      },
      enumerable: true,
      configurable: true,
      writable: true,
    });
  });

  return {
    version: 1,
    by_note_id: byNoteId,
  };
}

export function validateNotePermanentIdAssociations(
  associations,
  hierarchyState
) {
  const errors = [];

  if (!associations || typeof associations !== "object" ||
      Array.isArray(associations) || associations.version !== 1 ||
      !associations.by_note_id ||
      typeof associations.by_note_id !== "object" ||
      Array.isArray(associations.by_note_id)) {
    return {
      valid: false,
      errors: ["Association record must use version 1 and contain by_note_id."],
    };
  }

  const nodes = hierarchyState?.nodes;
  if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) {
    return {
      valid: false,
      errors: ["A hierarchy node map is required to validate associations."],
    };
  }

  const legacyOwnerByTargetId = new Map();

  Object.entries(associations.by_note_id).forEach(([noteId, association]) => {
    const prefix = `Association for note ${noteId}:`;

    if (!noteId.trim()) {
      errors.push("Association note IDs must not be empty.");
      return;
    }
    if (!association || typeof association !== "object" ||
        Array.isArray(association)) {
      errors.push(`${prefix} entry must be an object.`);
      return;
    }
    // New notes may be linked by an explicit user selection rather than
    // by the legacy migration-review process. Keep this record shape distinct:
    // it must not require or fabricate legacy IDs or reviewed provenance.
    if (association.provenance === "user_selected") {
      if (typeof association.hierarchy_node_id !== "string" ||
          !association.hierarchy_node_id.trim()) {
        errors.push(`${prefix} permanent hierarchy node ID is missing.`);
        return;
      }
      if (!ALLOWED_TYPES.has(association.node_type)) {
        errors.push(`${prefix} selected hierarchy node type is invalid.`);
      }
      if (!Array.isArray(association.target_path) ||
          association.target_path.length === 0 ||
          !association.target_path.every(segment =>
            typeof segment === "string" && segment.trim()
          )) {
        errors.push(`${prefix} selected target path is invalid.`);
      }

      const selectedTarget = nodes[association.hierarchy_node_id];
      if (!selectedTarget) {
        errors.push(`${prefix} target hierarchy node does not exist.`);
      } else {
        if (selectedTarget.type !== association.node_type) {
          errors.push(`${prefix} selected type does not match the target node.`);
        }
        const currentTargetPath = getHierarchyNodePath(
          hierarchyState,
          association.hierarchy_node_id
        );
        if (
          !Array.isArray(association.target_path) ||
          !currentTargetPath ||
          currentTargetPath.length !== association.target_path.length ||
          !currentTargetPath.every((segment, index) =>
            segment === association.target_path[index]
          )
        ) {
          errors.push(`${prefix} selected target path does not match or cannot be verified against the current hierarchy path.`);
        }
      }
      return;
    }

    if (association.reviewed !== true) {
      errors.push(`${prefix} must be explicitly reviewed.`);
    }
    if (typeof association.hierarchy_node_id !== "string" ||
        !association.hierarchy_node_id.trim()) {
      errors.push(`${prefix} permanent hierarchy node ID is missing.`);
    }
    if (typeof association.legacy_node_id !== "string" ||
        !association.legacy_node_id.trim()) {
      errors.push(`${prefix} legacy node ID is missing.`);
    }
    if (!ALLOWED_TYPES.has(association.approved_type)) {
      errors.push(`${prefix} approved hierarchy type is invalid.`);
    }
    if (
      Object.prototype.hasOwnProperty.call(association, "manually_reassigned") &&
      typeof association.manually_reassigned !== "boolean"
    ) {
      errors.push(`${prefix} manual reassignment marker must be true or false.`);
    }
    if (!Array.isArray(association.reviewed_path) ||
        association.reviewed_path.length === 0 ||
        !association.reviewed_path.every(segment =>
          typeof segment === "string" && segment.trim()
        )) {
      errors.push(`${prefix} reviewed path is invalid.`);
    }

    const target = nodes[association.hierarchy_node_id];
    if (!target) {
      errors.push(`${prefix} target hierarchy node does not exist.`);
    } else {
      const targetId = association.hierarchy_node_id;
      const legacyNodeId = association.legacy_node_id;
      // A manual permanent-ID reassignment is an explicit user decision.
      // Preserve its original legacy mapping for audit, but do not treat that
      // historical source ID as an exclusive owner of the new target.
      if (
        typeof legacyNodeId === "string" &&
        legacyNodeId.trim() &&
        association.manually_reassigned !== true
      ) {
        const existingLegacyOwner = legacyOwnerByTargetId.get(targetId);
        if (existingLegacyOwner && existingLegacyOwner !== legacyNodeId) {
          errors.push(
            `${prefix} target hierarchy node is already assigned to a different legacy category.`
          );
        } else {
          legacyOwnerByTargetId.set(targetId, legacyNodeId);
        }
      }
      if (target.type !== association.approved_type) {
        errors.push(`${prefix} approved type does not match the target node.`);
      }

      const currentTargetPath = getHierarchyNodePath(
        hierarchyState,
        association.hierarchy_node_id
      );
      // Older saved associations predate the separate target-path field.
      // Their reviewed_path remains the compatibility fallback; new records
      // always keep the legacy note path and permanent target path distinct.
      const reviewedTargetPath = association.reviewed_target_path ?? association.reviewed_path;
      if (
        !Array.isArray(reviewedTargetPath) ||
        !currentTargetPath ||
        currentTargetPath.length !== reviewedTargetPath.length ||
        !currentTargetPath.every((segment, index) =>
          segment === reviewedTargetPath[index]
        )
      ) {
        errors.push(`${prefix} reviewed target path does not match or cannot be verified against the current hierarchy path.`);
      }
    }
  });

  return { valid: errors.length === 0, errors };
}

/**
 * Resolve a note's reviewed hierarchy association without modifying the note.
 * A changed legacy category_path or permanent target hierarchy path invalidates
 * the old association until it is reviewed again.
 *
 * @returns {object|null} The reviewed association, or null when it is unsafe.
 */
export function getReviewedNoteHierarchyAssociation(
  note,
  associations,
  hierarchyState
) {
  if (!note || typeof note.id !== "string" || !note.id.trim()) return null;

  const validation = validateNotePermanentIdAssociations(
    associations,
    hierarchyState
  );
  if (!validation.valid) return null;

  if (!Object.prototype.hasOwnProperty.call(associations.by_note_id, note.id)) {
    return null;
  }
  const association = associations.by_note_id[note.id];
  if (!association) return null;

  // A user-selected association is independent of the note's legacy
  // category_path. Its permanent target path was verified above.
  if (association.provenance === "user_selected") return association;

  const notePath = getNoteCategoryPath(note);
  const reviewedPath = association.reviewed_path;
  if (
    notePath.length !== reviewedPath.length ||
    !notePath.every((segment, index) => segment === reviewedPath[index])
  ) {
    return null;
  }

  return association;
}


/**
 * Resolve reviewed associations for a collection of notes in one read-only
 * pass. Notes without a safe, exact path match are omitted.
 *
 * @returns {{ by_note_id: object }} Associations keyed by note ID.
 */
export function resolveReviewedNoteHierarchyAssociations(
  notes,
  associations,
  hierarchyState
) {
  if (!Array.isArray(notes)) {
    throw new TypeError("Notes must be provided as an array.");
  }

  const validation = validateNotePermanentIdAssociations(
    associations,
    hierarchyState
  );
  if (!validation.valid) return { by_note_id: {} };

  const byNoteId = {};
  notes.forEach(note => {
    if (!note || typeof note.id !== "string" || !note.id.trim()) return;

    if (!Object.prototype.hasOwnProperty.call(associations.by_note_id, note.id)) {
      return;
    }
    const association = associations.by_note_id[note.id];
    if (!association) return;

    // User-selected links do not depend on the legacy category path.
    // Their permanent target path and node type were checked by validation.
    const isUserSelected = association.provenance === "user_selected";
    const notePath = getNoteCategoryPath(note);
    const reviewedPath = association.reviewed_path;
    const matchesReviewedPath = isUserSelected || (
      notePath.length === reviewedPath.length &&
      notePath.every((segment, index) => segment === reviewedPath[index])
    );

    if (matchesReviewedPath) {
      Object.defineProperty(byNoteId, note.id, {
        value: association,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  });

  return { by_note_id: byNoteId };
}
