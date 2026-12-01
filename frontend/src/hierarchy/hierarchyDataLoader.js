/**
 * IRON RABBIT — SAVED HIERARCHY DATA LOADER
 *
 * Read-only adapter between persisted hierarchy_data and the render tree.
 *
 * SAFETY:
 * - Reads only through the supplied getHierarchyData() method.
 * - Never migrates legacy category paths.
 * - Never creates, repairs, or saves hierarchy data.
 * - Validates the saved active hierarchy before rendering.
 * - Preserves the saved record and its Trash entries without mutation.
 */

import { HIERARCHY_TYPES as T, validateHierarchy } from "./hierarchyModel";
import { buildHierarchyRenderTree } from "./hierarchyTreeView";
import { validateNotePermanentIdAssociations } from "./notePermanentIdAssociations";
import { validateHierarchyTrashAssociationSnapshot } from "./hierarchyTrashAssociations";

const INVALID_RECORD_MESSAGE =
  "Saved hierarchy record does not contain a valid hierarchy.";

const INVALID_TRASH_MESSAGE =
  "Saved hierarchy record does not contain valid Trash entries.";

const INVALID_ASSOCIATIONS_MESSAGE =
  "Saved hierarchy record contains invalid note associations.";

const ALLOWED_TRASH_CHILDREN = {
  [T.MAIN]: [T.LEVEL, T.SUBCATEGORY, T.BRANCH],
  [T.SUBCATEGORY]: [T.LEVEL, T.BRANCH],
  [T.LEVEL]: [T.LEVEL, T.SUBLEVEL, T.SUBCATEGORY, T.BRANCH],
  [T.SUBLEVEL]: [T.MAIN, T.SUBCATEGORY, T.LEVEL, T.SUBLEVEL, T.BRANCH],
  [T.BRANCH]: [T.MAIN, T.SUBCATEGORY, T.LEVEL, T.SUBLEVEL, T.BRANCH],
};

function isValidTrashEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;

  const {
    root_id: rootId,
    original_parent_id: originalParentId,
    original_position: originalPosition,
    nodes,
    trashed_at: trashedAt,
  } = entry;

  if (
    typeof rootId !== "string" || !rootId.trim() ||
    !(originalParentId === null ||
      (typeof originalParentId === "string" && originalParentId.trim())) ||
    !Number.isInteger(originalPosition) || originalPosition < 0 ||
    typeof trashedAt !== "string" || !trashedAt.trim() ||
    !nodes || typeof nodes !== "object" || Array.isArray(nodes)
  ) {
    return false;
  }

  const root = nodes[rootId];
  if (!root || typeof root !== "object" || Array.isArray(root) ||
      root.id !== rootId || (root.parent_id ?? null) !== originalParentId) {
    return false;
  }

  // Main Categories are the only valid root-level hierarchy items. A
  // Subcategory, Level, Sublevel, or Branch must retain an original parent.
  if (originalParentId === null && root.type !== T.MAIN) {
    return false;
  }

  // The original parent must be outside the trashed subtree. Otherwise a
  // self-parent or ancestor cycle could be accepted as a connected subtree.
  if (originalParentId !== null &&
      Object.prototype.hasOwnProperty.call(nodes, originalParentId)) {
    return false;
  }

  const entriesAreValid = Object.entries(nodes).every(([nodeId, node]) =>
    typeof nodeId === "string" && nodeId.trim() &&
    node && typeof node === "object" && !Array.isArray(node) &&
    node.id === nodeId &&
    Object.prototype.hasOwnProperty.call(ALLOWED_TRASH_CHILDREN, node.type) &&
    Array.isArray(node.children_ids) &&
    new Set(node.children_ids).size === node.children_ids.length &&
    node.children_ids.every(childId =>
      typeof childId === "string" &&
      nodes[childId] &&
      typeof nodes[childId] === "object" &&
      !Array.isArray(nodes[childId]) &&
      nodes[childId].id === childId &&
      nodes[childId].parent_id === nodeId &&
      ALLOWED_TRASH_CHILDREN[node.type].includes(nodes[childId].type)
    )
  );

  if (!entriesAreValid) return false;

  // Every archived node must be reachable from the archived root.
  // This rejects orphaned nodes and disconnected cycles without changing data.
  const visited = new Set();
  const pending = [rootId];
  while (pending.length > 0) {
    const nodeId = pending.pop();
    if (visited.has(nodeId)) continue;
    visited.add(nodeId);
    pending.push(...nodes[nodeId].children_ids);
  }

  return visited.size === Object.keys(nodes).length;
}

export async function loadHierarchyRenderData(storage) {
  if (!storage || typeof storage.getHierarchyData !== "function") {
    throw new TypeError("Hierarchy storage must provide getHierarchyData().");
  }

  // This is intentionally the only storage operation performed by this loader.
  const hierarchyData = await storage.getHierarchyData();

  if (hierarchyData == null) {
    return {
      hierarchyData: null,
      renderTree: [],
      trash: [],
    };
  }

  if (
    typeof hierarchyData !== "object" ||
    Array.isArray(hierarchyData) ||
    hierarchyData.version !== 1 ||
    !hierarchyData.hierarchy ||
    !Array.isArray(hierarchyData.trash)
  ) {
    throw new Error(INVALID_RECORD_MESSAGE);
  }

  const validation = validateHierarchy(hierarchyData.hierarchy);
  if (!validation.valid) {
    throw new Error(INVALID_RECORD_MESSAGE);
  }

  // Permanent IDs are globally unique across the active hierarchy and Trash.
  // A node must never appear in two Trash entries or in both places at once.
  const activeNodeIds = new Set(Object.keys(hierarchyData.hierarchy.nodes));
  const trashedNodeIds = new Set();
  const trashEntriesAreValid = hierarchyData.trash.every(entry => {
    if (!isValidTrashEntry(entry)) return false;
    if (!validateHierarchyTrashAssociationSnapshot(entry).valid) return false;

    for (const nodeId of Object.keys(entry.nodes)) {
      if (activeNodeIds.has(nodeId) || trashedNodeIds.has(nodeId)) {
        return false;
      }
      trashedNodeIds.add(nodeId);
    }

    return true;
  });

  if (!trashEntriesAreValid) {
    throw new Error(INVALID_TRASH_MESSAGE);
  }

  // Older records may not contain note associations. When present, they must
  // validate against the saved permanent hierarchy before they are exposed.
  if (Object.prototype.hasOwnProperty.call(hierarchyData, "note_associations")) {
    const associationValidation = validateNotePermanentIdAssociations(
      hierarchyData.note_associations,
      hierarchyData.hierarchy
    );
    if (!associationValidation.valid) {
      throw new Error(INVALID_ASSOCIATIONS_MESSAGE);
    }
  }

  // Build presentation data only after the complete saved hierarchy validates.
  // Neither validation nor tree construction writes to or repairs the source.
  const renderTree = buildHierarchyRenderTree(hierarchyData.hierarchy);

  return {
    hierarchyData,
    renderTree,
    trash: hierarchyData.trash,
    noteAssociations: hierarchyData.note_associations ?? null,
  };
}
