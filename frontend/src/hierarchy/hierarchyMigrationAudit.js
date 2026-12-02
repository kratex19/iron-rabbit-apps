/**
 * IRON RABBIT — LEGACY HIERARCHY MIGRATION AUDIT
 *
 * Read-only preparation for the ID-based hierarchy migration.
 * This module never writes storage and never changes notes or category trees.
 *
 * It answers only whether each note's legacy text path resolves to an
 * existing legacy category-tree node with a usable, unique ID. It does not
 * assign new hierarchy types or convert any data.
 */

function normalizePath(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map(segment => String(segment ?? "").trim())
    .filter(Boolean);
}

function getNotePath(note) {
  const modernPath = normalizePath(note?.category_path);
  if (modernPath.length > 0) return modernPath;

  return normalizePath([note?.category, note?.subcategory]);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function findLegacyNode(tree, path) {
  let branch = tree;
  let node = null;

  for (const segment of path) {
    if (!isObject(branch) || !Object.prototype.hasOwnProperty.call(branch, segment)) {
      return { found: false, reason: "PATH_NOT_FOUND" };
    }

    node = branch[segment];
    if (!isObject(node)) {
      return { found: false, reason: "MALFORMED_NODE" };
    }

    branch = node.children;
  }

  if (!node || typeof node.id !== "string" || !node.id.trim()) {
    return { found: true, reason: "MISSING_NODE_ID", node };
  }

  return { found: true, node };
}

/**
 * Build a deterministic audit report for legacy note paths.
 *
 * @param {Object} input
 * @param {Object} input.legacyTree Existing settings.category_tree value.
 * @param {Array<Object>} input.notes All notes, including archived and trashed.
 * @returns {Object} Read-only report; safe to display or save separately.
 */
export function buildLegacyHierarchyMigrationAudit({ legacyTree, notes } = {}) {
  const tree = isObject(legacyTree) ? legacyTree : {};
  const noteList = Array.isArray(notes) ? notes : [];
  const idPaths = new Map();

  const walk = (branch, path = []) => {
    if (!isObject(branch)) return;

    for (const name of Object.keys(branch).sort()) {
      const node = branch[name];
      const nextPath = [...path, name];
      if (!isObject(node)) continue;

      if (typeof node.id === "string" && node.id.trim()) {
        const prior = idPaths.get(node.id) || [];
        prior.push(nextPath);
        idPaths.set(node.id, prior);
      }

      walk(node.children, nextPath);
    }
  };

  walk(tree);

  const results = noteList.map((note, index) => {
    const path = getNotePath(note);
    const noteId = note?.id == null ? null : String(note.id);

    if (path.length === 0) {
      return {
        note_id: noteId,
        source_index: index,
        path,
        status: "UNCATEGORIZED",
        archived: !!note?.archived_at,
        trashed: !!note?.deleted_at,
        note_updated_at: note?.updated_at ?? null,
      };
    }

    const match = findLegacyNode(tree, path);
    if (!match.found) {
      return {
        note_id: noteId,
        source_index: index,
        path,
        status: match.reason,
        archived: !!note?.archived_at,
        trashed: !!note?.deleted_at,
        note_updated_at: note?.updated_at ?? null,
      };
    }

    if (match.reason === "MISSING_NODE_ID") {
      return {
        note_id: noteId,
        source_index: index,
        path,
        status: "MISSING_NODE_ID",
        archived: !!note?.archived_at,
        trashed: !!note?.deleted_at,
        note_updated_at: note?.updated_at ?? null,
      };
    }

    const idMatches = idPaths.get(match.node.id) || [];
    if (idMatches.length !== 1) {
      return {
        note_id: noteId,
        source_index: index,
        path,
        legacy_node_id: match.node.id,
        status: "DUPLICATE_LEGACY_ID",
        archived: !!note?.archived_at,
        trashed: !!note?.deleted_at,
        note_updated_at: note?.updated_at ?? null,
      };
    }

    return {
      note_id: noteId,
      source_index: index,
      path,
      legacy_node_id: match.node.id,
      status: "MATCHED",
      archived: !!note?.archived_at,
      trashed: !!note?.deleted_at,
      note_updated_at: note?.updated_at ?? null,
    };
  });

  const counts = results.reduce((summary, result) => {
    summary[result.status] = (summary[result.status] || 0) + 1;
    return summary;
  }, {});

  return {
    audit_version: 1,
    read_only: true,
    note_count: results.length,
    matched_count: counts.MATCHED || 0,
    unresolved_count: results.length - (counts.MATCHED || 0) - (counts.UNCATEGORIZED || 0),
    uncategorized_count: counts.UNCATEGORIZED || 0,
    status_counts: counts,
    results,
  };
}
