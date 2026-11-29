/**
 * IRON RABBIT — LEGACY HIERARCHY MAPPING PROPOSAL
 *
 * Read-only proposal for reviewing legacy category-tree nodes before any
 * conversion to the permanent-ID hierarchy. This module never writes storage.
 *
 * The first legacy path position is the top-level CategoryGroup (M). The
 * second position is ambiguous: note fields call it a subcategory, while the
 * existing nested UI displays it as L2. Deeper positions are also ambiguous.
 * Therefore only depth 0 is proposed as M; all deeper nodes require review.
 */

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collectLegacyNodes(tree) {
  const nodes = [];

  const walk = (branch, parentPath = []) => {
    if (!isObject(branch)) return;

    Object.keys(branch).sort().forEach(name => {
      const node = branch[name];
      const path = [...parentPath, name];

      if (!isObject(node)) {
        nodes.push({
          path,
          depth: path.length - 1,
          legacy_node_id: null,
          status: "MALFORMED_NODE",
          proposed_type: null,
        });
        return;
      }

      nodes.push({
        path,
        depth: path.length - 1,
        legacy_node_id:
          typeof node.id === "string" && node.id.trim() ? node.id : null,
        status: "PENDING",
        proposed_type: null,
      });

      walk(node.children, path);
    });
  };

  walk(tree);
  return nodes;
}

/**
 * Build a reviewable mapping proposal.
 *
 * @param {Object} input
 * @param {Object} input.legacyTree Existing settings.category_tree value.
 * @param {Object} input.audit Output from buildLegacyHierarchyMigrationAudit.
 * @returns {Object} Read-only node mapping proposal.
 */
export function buildLegacyHierarchyMappingProposal({
  legacyTree,
  audit,
} = {}) {
  const nodes = collectLegacyNodes(isObject(legacyTree) ? legacyTree : {});
  const idCounts = new Map();
  const noteCountsByPath = new Map();

  nodes.forEach(node => {
    if (node.legacy_node_id) {
      idCounts.set(
        node.legacy_node_id,
        (idCounts.get(node.legacy_node_id) || 0) + 1
      );
    }
  });

  (Array.isArray(audit?.results) ? audit.results : []).forEach(result => {
    if (result.status !== "MATCHED") return;
    const key = JSON.stringify(result.path || []);
    noteCountsByPath.set(key, (noteCountsByPath.get(key) || 0) + 1);
  });

  const results = nodes.map(node => {
    const note_count = noteCountsByPath.get(JSON.stringify(node.path)) || 0;

    if (node.status === "MALFORMED_NODE") {
      return { ...node, note_count };
    }

    if (!node.legacy_node_id) {
      return { ...node, status: "MISSING_NODE_ID", note_count };
    }

    if (idCounts.get(node.legacy_node_id) !== 1) {
      return { ...node, status: "DUPLICATE_LEGACY_ID", note_count };
    }

    if (node.depth === 0) {
      return {
        ...node,
        status: "CONFIDENT_M",
        proposed_type: "M",
        note_count,
      };
    }

    return {
      ...node,
      status: node.depth === 1 ? "SC_OR_L2_REVIEW_REQUIRED" : "TYPE_REVIEW_REQUIRED",
      proposed_type: null,
      note_count,
      review_reason: node.depth === 1
        ? "Legacy note fields call this subcategory, but the existing nested UI displays it as L2."
        : "Legacy depth alone cannot distinguish Level, Sublevel, Subcategory, or Branch.",
    };
  });

  const status_counts = results.reduce((counts, item) => {
    counts[item.status] = (counts[item.status] || 0) + 1;
    return counts;
  }, {});

  return {
    proposal_version: 1,
    read_only: true,
    conversion_performed: false,
    node_count: results.length,
    confident_count: status_counts.CONFIDENT_M || 0,
    review_required_count:
      (status_counts.SC_OR_L2_REVIEW_REQUIRED || 0) +
      (status_counts.TYPE_REVIEW_REQUIRED || 0),
    unresolved_count:
      (status_counts.MISSING_NODE_ID || 0) +
      (status_counts.DUPLICATE_LEGACY_ID || 0) +
      (status_counts.MALFORMED_NODE || 0),
    status_counts,
    results,
  };
}
