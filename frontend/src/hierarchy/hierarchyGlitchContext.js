import { getHierarchyDisplayLabel } from "./hierarchyModel";

/**
 * Build a read-only, permanent-ID context snapshot for a hierarchy glitch
 * report. Returns null when the selected item or its ancestry is invalid.
 *
 * @param {object|null} hierarchyData Saved hierarchy snapshot.
 * @param {string} nodeId Permanent ID received from the hierarchy row.
 * @returns {object|null}
 */
export function buildHierarchyGlitchContext(hierarchyData, nodeId) {
  const hierarchy = hierarchyData?.hierarchy ?? hierarchyData;
  const nodes = hierarchy?.nodes;
  if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) return null;
  if (typeof nodeId !== "string" || !nodeId.trim()) return null;

  const selected = nodes[nodeId];
  if (!selected || typeof selected !== "object" || Array.isArray(selected)) {
    return null;
  }

  const path = [];
  const visited = new Set();
  let cursor = selected;
  let expectedId = nodeId;

  while (cursor) {
    if (
      typeof cursor.id !== "string" ||
      !cursor.id ||
      cursor.id !== expectedId ||
      visited.has(cursor.id)
    ) {
      return null;
    }
    visited.add(cursor.id);

    let displayLabel = cursor.type || "Hierarchy item";
    try {
      displayLabel = getHierarchyDisplayLabel(hierarchy, cursor.id);
    } catch {
      // A report should remain possible if a derived display label is invalid.
    }

    path.push({
      id: cursor.id,
      name: typeof cursor.name === "string" ? cursor.name : "",
      type: typeof cursor.type === "string" ? cursor.type : "",
      display_label: displayLabel,
      parent_id: cursor.parent_id ?? null,
    });

    const parentId = cursor.parent_id ?? null;
    if (parentId === null) break;
    if (typeof parentId !== "string" || !nodes[parentId]) return null;
    expectedId = parentId;
    cursor = nodes[parentId];
  }

  path.reverse();
  const item = path[path.length - 1];

  return {
    item_id: item.id,
    element_id: `hierarchy-report-glitch-${item.id}`,
    item_name: item.name,
    item_type: item.type,
    parent_id: item.parent_id,
    path,
    readable_path: path.map(part => part.name || part.display_label).join(" > "),
  };
}

export default buildHierarchyGlitchContext;
