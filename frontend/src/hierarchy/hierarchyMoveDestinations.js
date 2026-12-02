import {
  getHierarchyChildren,
  getHierarchyDisplayLabel,
  getHierarchyNode,
  moveHierarchyNode,
} from "./hierarchyModel";

function getHierarchyParentPath(state, nodeId) {
  const segments = [];
  const visited = new Set();
  let cursor = nodeId == null ? null : getHierarchyNode(state, nodeId);

  while (cursor) {
    if (visited.has(cursor.id)) return null;
    visited.add(cursor.id);
    segments.unshift(`${getHierarchyDisplayLabel(state, cursor.id)} — ${cursor.name}`);
    cursor = cursor.parent_id == null
      ? null
      : getHierarchyNode(state, cursor.parent_id);
    if (segments.length > Object.keys(state.nodes).length) return null;
  }

  return segments.join(" / ");
}

/**
 * Build safe parent choices for the Move interface.
 *
 * The model's move operation is the authority for parent-type, ancestry,
 * and cycle validation. Each candidate is tested against that operation;
 * this helper does not maintain a second copy of the hierarchy rules.
 *
 * Each valid destination includes insertion positions calculated after
 * removing the moving item from its current sibling list. The UI must still
 * submit the chosen position through moveNode for final model validation.
 */
export function getHierarchyMoveDestinations(state, nodeId) {
  if (!state || !state.nodes ||
      typeof state.nodes !== "object" || Array.isArray(state.nodes)) {
    return [];
  }

  const movingNode = getHierarchyNode(state, nodeId);
  if (!movingNode) return [];

  const candidateParentIds = [null, ...Object.keys(state.nodes)];
  const destinations = [];

  for (const parentId of candidateParentIds) {
    try {
      // Reuse the complete model validation without mutating the source state.
      moveHierarchyNode(state, nodeId, parentId, 0);

      const children = getHierarchyChildren(state, parentId);
      const parent = parentId == null
        ? null
        : getHierarchyNode(state, parentId);
      const destinationSiblings = children.filter(child =>
        child.id !== nodeId
      );
      const positionOptions = destinationSiblings.map((sibling, index) => ({
        position: index,
        label: `Before ${getHierarchyDisplayLabel(state, sibling.id)} — ${sibling.name}`,
      }));
      positionOptions.push({
        position: destinationSiblings.length,
        label: "At end",
      });
      const destinationChildrenCount = destinationSiblings.length;

      destinations.push({
        parentId,
        parentName: parent ? parent.name : "Top level",
        parentType: parent ? parent.type : null,
        parentLabel: parent
          ? getHierarchyDisplayLabel(state, parentId)
          : "Top level",
        parentPath: parent
          ? getHierarchyParentPath(state, parentId)
          : "Top level",
        childCount: destinationChildrenCount,
        appendPosition: destinationChildrenCount,
        positionOptions,
        isCurrentParent: movingNode.parent_id === parentId,
      });
    } catch {
      // Invalid types, self/descendant destinations, and malformed ancestry
      // are intentionally omitted rather than offered as selectable targets.
    }
  }

  return destinations;
}

export default getHierarchyMoveDestinations;
