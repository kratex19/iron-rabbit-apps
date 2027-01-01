/**
 * IRON RABBIT — ID-BASED HIERARCHY RENDER TREE
 *
 * Converts the normalized hierarchy model into an ordered recursive tree
 * for presentation. Permanent IDs are retained as identity; names are
 * display text only. This module is read-only and does not persist data.
 */

import { getHierarchyDisplayLabel } from "./hierarchyModel";

/**
 * Build a presentation tree from the normalized hierarchy state.
 *
 * Each returned node contains its permanent ID, type, name, derived label,
 * depth, parent ID, position, accordion state, visual metadata, and ordered
 * child nodes. The source state is never modified.
 *
 * @param {object} state Normalized hierarchy model state.
 * @returns {Array<object>} Ordered root nodes with recursively nested children.
 * @throws {Error} If a referenced node is missing, repeated, or has an
 *                 inconsistent parent relationship.
 */
export function buildHierarchyRenderTree(state) {
  if (!state || typeof state !== "object" ||
      !Array.isArray(state.root_ids) ||
      !state.nodes || typeof state.nodes !== "object" ||
      Array.isArray(state.nodes)) {
    throw new Error("Invalid hierarchy state supplied to render tree.");
  }

  const visited = new Set();

  const buildNode = (id, depth, expectedParentId) => {
    const node = state.nodes[id];

    if (!node) {
      throw new Error(`Hierarchy render tree references a missing node: ${id}`);
    }

    if (visited.has(id)) {
      throw new Error(`Hierarchy render tree contains a repeated node or cycle: ${id}`);
    }

    if ((node.parent_id ?? null) !== expectedParentId) {
      throw new Error(`Hierarchy render tree found an inconsistent parent for node: ${id}`);
    }

    if (!Array.isArray(node.children_ids)) {
      throw new Error(`Hierarchy render tree found invalid children for node: ${id}`);
    }

    visited.add(id);

    return {
      id: node.id,
      type: node.type,
      name: node.name,
      label: getHierarchyDisplayLabel(state, id),
      depth,
      parentId: node.parent_id ?? null,
      position: node.position,
      accordion_open: node.accordion_open,
      favorite: node.favorite,
      pinned: node.pinned,
      green_plus_last_child_type: node.green_plus_last_child_type ?? null,
      icon: node.icon,
      appearance: node.appearance ? { ...node.appearance } : {},
      description: node.description ?? "",
      children: node.children_ids.map(childId =>
        buildNode(childId, depth + 1, id)
      ),
    };
  };

  return state.root_ids.map(id => buildNode(id, 0, null));
}
