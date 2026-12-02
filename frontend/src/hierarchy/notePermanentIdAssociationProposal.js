/**
 * IRON RABBIT — READ-ONLY PERMANENT-ID ASSOCIATION PROPOSAL
 *
 * Proposes note-to-hierarchy links only when:
 * - the note resolves to a unique legacy node in the legacy mapping report;
 * - the note path agrees with that legacy node's recorded path;
 * - a reviewer explicitly selects a permanent target ID and approves its type;
 * - the target exists and its type matches the approved type.
 *
 * This module never edits notes, changes category_path, or writes storage.
 */

import { validateHierarchy } from "./hierarchyModel";

function pathsMatch(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) ||
      left.length !== right.length) return false;
  return left.every((segment, index) => segment === right[index]);
}

function getHierarchyNodePath(hierarchyState, nodeId) {
  const path = [];
  const visited = new Set();
  let cursor = hierarchyState?.nodes?.[nodeId];

  while (cursor) {
    if (typeof cursor.id !== "string" || visited.has(cursor.id)) return null;
    if (typeof cursor.name !== "string" || !cursor.name.trim()) return null;
    visited.add(cursor.id);
    path.unshift(cursor.name);
    if (cursor.parent_id == null) return path;
    cursor = hierarchyState.nodes[cursor.parent_id];
  }

  return null;
}

export function buildNotePermanentIdAssociationProposal({
  audit,
  legacyMapping,
  hierarchyState,
  reviewedNodeIdMap = {},
} = {}) {
  const auditResults = Array.isArray(audit?.results) ? audit.results : [];
  const legacyResults = Array.isArray(legacyMapping?.results)
    ? legacyMapping.results : [];
  const map = reviewedNodeIdMap && typeof reviewedNodeIdMap === "object" &&
    !Array.isArray(reviewedNodeIdMap) ? reviewedNodeIdMap : {};
  const hierarchyValidation = validateHierarchy(hierarchyState);

  const legacyCounts = new Map();
  legacyResults.forEach(node => {
    if (typeof node.legacy_node_id === "string" && node.legacy_node_id.trim()) {
      legacyCounts.set(
        node.legacy_node_id,
        (legacyCounts.get(node.legacy_node_id) || 0) + 1
      );
    }
  });

  const targetCounts = new Map();
  Object.values(map).forEach(review => {
    const targetId = review?.target_hierarchy_node_id;
    if (typeof targetId === "string" && targetId.trim()) {
      targetCounts.set(targetId, (targetCounts.get(targetId) || 0) + 1);
    }
  });

  const legacyById = new Map();
  legacyResults.forEach(node => {
    if (typeof node.legacy_node_id === "string" && node.legacy_node_id.trim()) {
      if (!legacyById.has(node.legacy_node_id)) legacyById.set(node.legacy_node_id, node);
    }
  });

  const results = auditResults.map(note => {
    const base = {
      note_id: note.note_id ?? null,
      path: Array.isArray(note.path) ? [...note.path] : [],
      archived: !!note.archived,
      trashed: !!note.trashed,
      note_updated_at: note.note_updated_at ?? null,
      legacy_node_id: note.legacy_node_id ?? null,
      proposed_hierarchy_node_id: null,
      approved_type: null,
    };

    if (!hierarchyValidation.valid) {
      return { ...base, association_status: "HIERARCHY_INVALID" };
    }
    if (note.status === "UNCATEGORIZED") {
      return { ...base, association_status: "UNCATEGORIZED" };
    }
    if (note.status !== "MATCHED") {
      return { ...base, association_status: "NOTE_PATH_UNRESOLVED" };
    }

    const legacyId = note.legacy_node_id;
    if (typeof legacyId !== "string" || !legacyId.trim()) {
      return { ...base, association_status: "LEGACY_NODE_ID_MISSING" };
    }
    if (legacyCounts.get(legacyId) !== 1) {
      return {
        ...base,
        association_status: legacyCounts.has(legacyId)
          ? "LEGACY_NODE_MAPPING_CONFLICT"
          : "LEGACY_NODE_MAPPING_NOT_FOUND",
      };
    }

    const legacyNode = legacyById.get(legacyId);
    if (!legacyNode || ["MISSING_NODE_ID", "DUPLICATE_LEGACY_ID", "MALFORMED_NODE"].includes(legacyNode.status)) {
      return { ...base, association_status: "LEGACY_NODE_NOT_VERIFIABLE" };
    }
    if (!pathsMatch(note.path, legacyNode.path)) {
      return { ...base, association_status: "LEGACY_NODE_PATH_MISMATCH" };
    }

    const review = Object.prototype.hasOwnProperty.call(map, legacyId)
      ? map[legacyId]
      : null;
    const targetId = review?.target_hierarchy_node_id;
    const approvedType = review?.approved_type;
    if (typeof targetId !== "string" || !targetId.trim() ||
        typeof approvedType !== "string" || !approvedType.trim()) {
      return { ...base, association_status: "EXPLICIT_REVIEW_REQUIRED" };
    }

    if (targetCounts.get(targetId) > 1) {
      return { ...base, association_status: "TARGET_MAPPING_CONFLICT" };
    }

    const targetNode = hierarchyState?.nodes?.[targetId];
    if (!targetNode) {
      return { ...base, association_status: "TARGET_NODE_NOT_FOUND" };
    }
    if (targetNode.type !== approvedType) {
      return {
        ...base,
        association_status: "APPROVED_TYPE_MISMATCH",
        actual_target_type: targetNode.type,
      };
    }

    const reviewedTargetPath = getHierarchyNodePath(hierarchyState, targetId);
    if (!reviewedTargetPath) {
      return {
        ...base,
        association_status: "TARGET_PATH_UNVERIFIABLE",
      };
    }

    return {
      ...base,
      proposed_hierarchy_node_id: targetId,
      approved_type: approvedType,
      reviewed_target_path: reviewedTargetPath,
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    };
  });

  const status_counts = results.reduce((counts, result) => {
    counts[result.association_status] =
      (counts[result.association_status] || 0) + 1;
    return counts;
  }, {});

  return {
    proposal_version: 3,
    read_only: true,
    notes_modified: false,
    storage_written: false,
    category_paths_changed: false,
    permanent_ids_assigned: false,
    hierarchy_valid: hierarchyValidation.valid,
    hierarchy_errors: [...hierarchyValidation.errors],
    note_count: results.length,
    proposed_link_count: status_counts.PERMANENT_ID_LINK_PROPOSED || 0,
    unresolved_count: results.filter(result =>
      !["UNCATEGORIZED", "PERMANENT_ID_LINK_PROPOSED"].includes(result.association_status)
    ).length,
    status_counts,
    results,
  };
}
