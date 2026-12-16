/**
 * Keeps the permanent-ID Home renderer limited to its approved view modes
 * and only activates it when a saved hierarchy tree is available.
 * Empty, loading, and failed hierarchy reads therefore retain the legacy view.
 */
export function shouldUsePermanentHomeHierarchy({
  groupByCategory,
  viewMode,
  filterBy,
  tree,
  hierarchyInitialized,
}) {
  return (
    groupByCategory === true &&
    viewMode === "list" &&
    filterBy !== "archived" &&
    filterBy !== "trash" &&
    Array.isArray(tree) &&
    (tree.length > 0 || hierarchyInitialized === true)
  );
}
