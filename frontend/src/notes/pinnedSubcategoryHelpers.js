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


/**
 * Build pinned shortcut buckets from all active notes, independently of
 * the current Home search/date/tag/path filters.
 *
 * A note belongs to the deepest matching pinned path only, preventing
 * duplicate counts when both a parent and nested subcategory are pinned.
 */
export function getPinnedSubcategoryBuckets(paths, notes) {
  const pinnedPaths = Array.isArray(paths)
    ? paths
        .map((path) =>
          Array.isArray(path)
            ? path.map((segment) => String(segment || "").trim()).filter(Boolean)
            : []
        )
        .filter((path) => path.length >= 2)
    : [];

  const buckets = pinnedPaths.map((path) => ({ path, notes: [] }));
  if (buckets.length === 0 || !Array.isArray(notes)) return buckets;

  const startsWith = (path, prefix) =>
    path.length >= prefix.length &&
    prefix.every((segment, index) => path[index] === segment);

  for (const note of notes) {
    if (!note || note.archived_at || note.deleted_at) continue;

    const modern = Array.isArray(note.category_path) ? note.category_path : null;
    const path = (modern && modern.length > 0
      ? modern
      : [note.category, note.subcategory]
    )
      .map((segment) => String(segment || "").trim())
      .filter(Boolean);

    if (path.length < 2) continue;

    let bestIndex = -1;
    let bestLength = -1;
    for (let index = 0; index < buckets.length; index += 1) {
      if (startsWith(path, buckets[index].path) && buckets[index].path.length > bestLength) {
        bestIndex = index;
        bestLength = buckets[index].path.length;
      }
    }

    if (bestIndex >= 0) buckets[bestIndex].notes.push(note);
  }

  return buckets;
}
