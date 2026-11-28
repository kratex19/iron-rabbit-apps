/**
 * Pinned subcategories are shortcuts, not moves.
 *
 * Keep every child bucket in its original hierarchy position. The separate
 * Pinned rail is responsible for rendering shortcut entries.
 */
export function getVisibleSubcategoryBuckets(buckets) {
  return Array.isArray(buckets) ? buckets : [];
}

/**
 * Return the accordion keys needed to reveal a pinned hierarchy path.
 * CategoryGroup keys its root with the category label; nested groups use
 * progressively joined path segments separated by SUBCAT_KEY_SEP.
 */
export function getPinnedHierarchyOpenKeys(path) {
  if (!Array.isArray(path)) return [];
  const clean = path.map((segment) => String(segment || "").trim()).filter(Boolean);
  if (clean.length === 0) return [];

  const keys = [clean[0]];
  for (let length = 2; length <= clean.length; length += 1) {
    keys.push(clean.slice(0, length).join("\u241E"));
  }
  return keys;
}
