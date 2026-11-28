/**
 * Pinned subcategories are shortcuts, not moves.
 *
 * Keep every child bucket in its original hierarchy position. The separate
 * Pinned rail is responsible for rendering shortcut entries.
 */
export function getVisibleSubcategoryBuckets(buckets) {
  return Array.isArray(buckets) ? buckets : [];
}
