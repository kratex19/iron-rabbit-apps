/**
 * IRON RABBIT — NOTE / PERMANENT HIERARCHY ASSOCIATION REVIEW SESSION
 *
 * Composes existing read-only audits into a review-ready view model.
 * It never chooses a permanent target, approves a hierarchy type, changes
 * notes, or writes storage. A reviewer must supply both target ID and type.
 */

import { buildLegacyHierarchyMigrationAudit } from "./hierarchyMigrationAudit";
import { buildLegacyHierarchyMappingProposal } from "./hierarchyMigrationMapping";
import { buildNotePermanentIdAssociationProposal } from "./notePermanentIdAssociationProposal";

function getHierarchyNodePath(hierarchyState, nodeId) {
  const nodes = hierarchyState?.nodes;
  if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) return null;

  const path = [];
  const visited = new Set();
  let cursor = nodes[nodeId];

  while (cursor) {
    if (typeof cursor.id !== "string" || visited.has(cursor.id)) return null;
    if (typeof cursor.name !== "string" || !cursor.name.trim()) return null;
    visited.add(cursor.id);
    path.unshift(cursor.name);

    if (cursor.parent_id == null) return path;
    cursor = nodes[cursor.parent_id];
  }

  return null;
}

function collectHierarchyTargets(hierarchyState) {
  const nodes = hierarchyState?.nodes;
  if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) return [];

  return Object.values(nodes)
    .filter(node =>
      node &&
      typeof node.id === "string" &&
      node.id.trim() &&
      typeof node.name === "string" &&
      node.name.trim() &&
      typeof node.type === "string"
    )
    .map(node => {
      const path = getHierarchyNodePath(hierarchyState, node.id);
      return path ? {
        id: node.id,
        name: node.name,
        type: node.type,
        parent_id: node.parent_id ?? null,
        path,
      } : null;
    })
    .filter(Boolean)
    .sort((left, right) =>
      left.path.join(" / ").localeCompare(right.path.join(" / ")) ||
      left.id.localeCompare(right.id)
    );
}

/**
 * Prepare one isolated association-review session from current read-only data.
 *
 * @param {object} input
 * @param {Array<object>} input.notes Existing notes.
 * @param {object} input.legacyTree Existing legacy category tree.
 * @param {object} input.hierarchyData Complete saved permanent hierarchy record.
 * @param {object} input.reviewedNodeIdMap Explicit reviewer selections keyed by legacy ID.
 * @returns {object} Read-only review session and current proposal.
 */
export function buildNoteHierarchyAssociationReview({
  notes = [],
  legacyTree = {},
  hierarchyData,
  reviewedNodeIdMap = {},
} = {}) {
  const hierarchyState = hierarchyData?.hierarchy ?? null;
  const audit = buildLegacyHierarchyMigrationAudit({ legacyTree, notes });
  const legacyMapping = buildLegacyHierarchyMappingProposal({
    legacyTree,
    audit,
  });
  const proposal = buildNotePermanentIdAssociationProposal({
    audit,
    legacyMapping,
    hierarchyState,
    reviewedNodeIdMap,
  });
  const hierarchyTargets = collectHierarchyTargets(hierarchyState);

  const reviewableLegacyNodes = legacyMapping.results
    .filter(node =>
      typeof node.legacy_node_id === "string" &&
      node.legacy_node_id.trim() &&
      !["MISSING_NODE_ID", "DUPLICATE_LEGACY_ID", "MALFORMED_NODE"].includes(node.status)
    )
    .map(node => ({
      legacy_node_id: node.legacy_node_id,
      legacy_path: [...node.path],
      legacy_depth: node.depth,
      legacy_status: node.status,
      note_count: node.note_count,
      review_required: node.status !== "CONFIDENT_M",
      reviewer_selection: reviewedNodeIdMap &&
        Object.prototype.hasOwnProperty.call(reviewedNodeIdMap, node.legacy_node_id)
        ? reviewedNodeIdMap[node.legacy_node_id]
        : null,
      available_targets: hierarchyTargets,
    }));

  return {
    read_only: true,
    notes_modified: false,
    category_paths_changed: false,
    storage_written: false,
    permanent_ids_assigned: false,
    audit,
    legacyMapping,
    proposal,
    hierarchyTargets,
    reviewableLegacyNodes,
  };
}

export default buildNoteHierarchyAssociationReview;
