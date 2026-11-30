/**
 * IRON RABBIT — READ-ONLY PERMANENT-ID ASSOCIATION PROPOSAL
 *
 * Proposes note-to-hierarchy links only from an explicitly reviewed mapping
 * of legacy node IDs to permanent hierarchy node IDs.
 *
 * This module never edits notes, changes category_path, or writes storage.
 * It is deliberately separate from the legacy note-save and migration paths.
 */

import { validateHierarchy } from "./hierarchyModel";

/**
 * @param {Object} input
 * @param {Object} input.audit Read-only note association audit output.
 * @param {Object} input.hierarchyState Current permanent-ID hierarchy state.
 * @param {Object} input.reviewedNodeIdMap Explicit legacy-ID -> permanent-ID map.
 * @returns {Object} Read-only proposal; callers must separately approve any future write.
 */
export function buildNotePermanentIdAssociationProposal({
  audit,
  hierarchyState,
  reviewedNodeIdMap = {},
} = {}) {
  const auditResults = Array.isArray(audit?.results) ? audit.results : [];
  const map = reviewedNodeIdMap && typeof reviewedNodeIdMap === "object" &&
    !Array.isArray(reviewedNodeIdMap) ? reviewedNodeIdMap : {};
  const hierarchyValidation = validateHierarchy(hierarchyState);
  const targetCounts = new Map();

  Object.values(map).forEach(targetId => {
    if (typeof targetId === "string" && targetId.trim()) {
      targetCounts.set(targetId, (targetCounts.get(targetId) || 0) + 1);
    }
  });

  const results = auditResults.map(note => {
    const base = {
      note_id: note.note_id ?? null,
      path: Array.isArray(note.path) ? [...note.path] : [],
      archived: !!note.archived,
      trashed: !!note.trashed,
      legacy_node_id: note.legacy_node_id ?? null,
      proposed_hierarchy_node_id: null,
    };

    if (!hierarchyValidation.valid) {
      return {
        ...base,
        association_status: "HIERARCHY_INVALID",
      };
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

    const targetId = map[legacyId];
    if (typeof targetId !== "string" || !targetId.trim()) {
      return { ...base, association_status: "REVIEWED_MAPPING_REQUIRED" };
    }

    if (targetCounts.get(targetId) > 1) {
      return { ...base, association_status: "TARGET_MAPPING_CONFLICT" };
    }

    if (!hierarchyState?.nodes?.[targetId]) {
      return { ...base, association_status: "TARGET_NODE_NOT_FOUND" };
    }

    return {
      ...base,
      proposed_hierarchy_node_id: targetId,
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    };
  });

  const status_counts = results.reduce((counts, result) => {
    counts[result.association_status] =
      (counts[result.association_status] || 0) + 1;
    return counts;
  }, {});

  return {
    proposal_version: 1,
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
