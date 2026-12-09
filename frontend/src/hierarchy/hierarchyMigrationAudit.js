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

function normalizeLegacyPath(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(segment => typeof segment === "string")
    .map(segment => segment.trim())
    .filter(Boolean);
}

/**
 * An explicitly present category_path is authoritative.
 * [] is uncategorized; malformed values are unresolved and never fall back
 * to the legacy category/subcategory fields.
 */
function getNotePath(note) {
  if (
    note &&
    Object.prototype.hasOwnProperty.call(note, "category_path")
  ) {
    const modernPath = note.category_path;

    if (!Array.isArray(modernPath)) {
      return { path: [], malformed: true };
    }

    for (let index = 0; index < modernPath.length; index += 1) {
      if (
        !Object.prototype.hasOwnProperty.call(modernPath, index) ||
        typeof modernPath[index] !== "string" ||
        !modernPath[index].trim()
      ) {
        return { path: [], malformed: true };
      }
    }

    return {
      path: modernPath.map(segment => segment.trim()),
      malformed: false,
    };
  }

  return {
    path: normalizeLegacyPath([note?.category, note?.subcategory]),
    malformed: false,
  };
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function findLegacyNode(tree, path) {
  let branch = tree;
  let node = null;
  const visitedNodes = new WeakSet();

  for (const segment of path) {
    if (!isObject(branch) || !Object.prototype.hasOwnProperty.call(branch, segment)) {
      return { found: false, reason: "PATH_NOT_FOUND" };
    }

    node = branch[segment];
    if (!isObject(node)) {
      return { found: false, reason: "MALFORMED_NODE" };
    }
    if (visitedNodes.has(node)) {
      return { found: false, reason: "CYCLIC_NODE_REFERENCE" };
    }
    visitedNodes.add(node);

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

  const activeNodes = new WeakSet();
  const walk = (branch, path = []) => {
    if (!isObject(branch)) return;

    for (const name of Object.keys(branch).sort()) {
      const node = branch[name];
      const nextPath = [...path, name];
      if (!isObject(node) || activeNodes.has(node)) continue;

      activeNodes.add(node);
      if (typeof node.id === "string" && node.id.trim()) {
        const prior = idPaths.get(node.id) || [];
        prior.push(nextPath);
        idPaths.set(node.id, prior);
      }

      walk(node.children, nextPath);
      activeNodes.delete(node);
    }
  };

  walk(tree);

  const results = noteList.map((note, index) => {
    const pathResult = getNotePath(note);
    const path = pathResult.path;
    const noteId = note?.id == null ? null : String(note.id);
    const noteMetadata = {
      note_id: noteId,
      source_index: index,
      path,
      archived: !!note?.archived_at,
      trashed: !!note?.deleted_at,
      note_updated_at: note?.updated_at ?? null,
    };

    if (pathResult.malformed) {
      return {
        ...noteMetadata,
        status: "MALFORMED_CATEGORY_PATH",
      };
    }

    if (path.length === 0) {
      return {
        ...noteMetadata,
        status: "UNCATEGORIZED",
      };
    }

    const match = findLegacyNode(tree, path);
    if (!match.found) {
      return {
        ...noteMetadata,
        status: match.reason,
      };
    }

    if (match.reason === "MISSING_NODE_ID") {
      return {
        ...noteMetadata,
        status: "MISSING_NODE_ID",
      };
    }

    const idMatches = idPaths.get(match.node.id) || [];
    if (idMatches.length !== 1) {
      return {
        ...noteMetadata,
        legacy_node_id: match.node.id,
        status: "DUPLICATE_LEGACY_ID",
      };
    }

    return {
      ...noteMetadata,
      legacy_node_id: match.node.id,
      status: "MATCHED",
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
