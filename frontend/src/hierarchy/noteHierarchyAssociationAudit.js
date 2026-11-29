/**
 * IRON RABBIT — READ-ONLY NOTE / HIERARCHY ASSOCIATION AUDIT
 *
 * Connects the existing note-path audit to the legacy-node mapping proposal.
 * This is an inspection report only: it does not assign permanent hierarchy
 * IDs, rewrite note paths, or write to storage.
 */

function pathKey(path) {
  return JSON.stringify(Array.isArray(path) ? path : []);
}

/**
 * Build a read-only report showing which legacy hierarchy node each note
 * currently points to and whether that node's future hierarchy type is known.
 *
 * @param {Object} input
 * @param {Object} input.audit Output from buildLegacyHierarchyMigrationAudit.
 * @param {Object} input.mapping Output from buildLegacyHierarchyMappingProposal.
 * @returns {Object} Read-only note-to-legacy-node association report.
 */
export function buildNoteHierarchyAssociationAudit({ audit, mapping } = {}) {
  const auditResults = Array.isArray(audit?.results) ? audit.results : [];
  const mappingResults = Array.isArray(mapping?.results) ? mapping.results : [];
  const mappingByPath = new Map(
    mappingResults.map(node => [pathKey(node.path), node])
  );

  const results = auditResults.map(noteResult => {
    const base = {
      note_id: noteResult.note_id ?? null,
      path: Array.isArray(noteResult.path) ? [...noteResult.path] : [],
      note_status: noteResult.status || "UNKNOWN",
      archived: !!noteResult.archived,
      trashed: !!noteResult.trashed,
      legacy_node_id: noteResult.legacy_node_id ?? null,
      target_hierarchy_node_id: null,
      proposed_type: null,
    };

    if (noteResult.status !== "MATCHED") {
      return {
        ...base,
        association_status: noteResult.status === "UNCATEGORIZED"
          ? "UNCATEGORIZED"
          : "NOTE_PATH_UNRESOLVED",
      };
    }

    const mappedNode = mappingByPath.get(pathKey(noteResult.path));
    if (!mappedNode) {
      return { ...base, association_status: "MAPPING_NOT_FOUND" };
    }

    if (
      !mappedNode.legacy_node_id ||
      mappedNode.legacy_node_id !== noteResult.legacy_node_id ||
      ["MISSING_NODE_ID", "DUPLICATE_LEGACY_ID", "MALFORMED_NODE"].includes(mappedNode.status)
    ) {
      return {
        ...base,
        association_status: "LEGACY_NODE_ID_UNRESOLVED",
        mapping_status: mappedNode.status,
      };
    }

    if (mappedNode.status === "CONFIDENT_M") {
      return {
        ...base,
        association_status: "LEGACY_NODE_LINKED_TYPE_CONFIDENT",
        mapping_status: mappedNode.status,
        proposed_type: mappedNode.proposed_type,
      };
    }

    return {
      ...base,
      association_status: "LEGACY_NODE_LINKED_TYPE_REVIEW_REQUIRED",
      mapping_status: mappedNode.status,
      review_reason: mappedNode.review_reason || null,
    };
  });

  const status_counts = results.reduce((counts, result) => {
    counts[result.association_status] =
      (counts[result.association_status] || 0) + 1;
    return counts;
  }, {});

  return {
    report_version: 1,
    read_only: true,
    conversion_performed: false,
    permanent_ids_assigned: false,
    note_count: results.length,
    linked_to_legacy_node_count: results.filter(result =>
      result.association_status === "LEGACY_NODE_LINKED_TYPE_CONFIDENT" ||
      result.association_status === "LEGACY_NODE_LINKED_TYPE_REVIEW_REQUIRED"
    ).length,
    type_review_required_count:
      status_counts.LEGACY_NODE_LINKED_TYPE_REVIEW_REQUIRED || 0,
    unresolved_count: results.filter(result =>
      ![
        "UNCATEGORIZED",
        "LEGACY_NODE_LINKED_TYPE_CONFIDENT",
        "LEGACY_NODE_LINKED_TYPE_REVIEW_REQUIRED",
      ].includes(result.association_status)
    ).length,
    uncategorized_count: status_counts.UNCATEGORIZED || 0,
    status_counts,
    results,
  };
}
