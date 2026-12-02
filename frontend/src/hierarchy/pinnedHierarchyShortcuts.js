/**
 * Build read-only shortcuts for pinned permanent-ID hierarchy nodes.
 *
 * Pinned nodes remain in their original tree positions. Each shortcut stores
 * only the node ID and a display path; it never clones or reparents hierarchy
 * nodes, note associations, or descendants.
 */
export function buildPinnedHierarchyShortcuts(tree) {
  if (!Array.isArray(tree)) return [];

  const shortcuts = [];

  const visit = (nodes, ancestors) => {
    for (const node of nodes) {
      if (!node || typeof node.id !== "string" || !node.id.trim()) continue;

      const pathEntry = {
        id: node.id,
        type: node.type,
        name: node.name,
        label: node.label,
      };
      const path = [...ancestors, pathEntry];

      if (node.pinned === true) {
        shortcuts.push({
          nodeId: node.id,
          type: node.type,
          name: node.name,
          label: node.label,
          path,
        });
      }

      visit(Array.isArray(node.children) ? node.children : [], path);
    }
  };

  visit(tree, []);
  return shortcuts;
}

export default buildPinnedHierarchyShortcuts;
