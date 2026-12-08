import { getCurrentNoteIdsUnderCategoryPath } from "./categoryDeletionStorage";

const normalizeCategoryPath = (rawPath) =>
  (Array.isArray(rawPath) ? rawPath : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);

const createWarning = (path, ids) => ({
  path,
  ids,
  label: path[path.length - 1],
  kind: path.length === 1 ? "category" : "subcategory",
});

/**
 * Route a category deletion request using current stored note membership.
 *
 * Empty categories are checked twice before pin cleanup so a note added after
 * the first read is routed to the normal warning instead of being treated as
 * empty. The caller supplies a per-component Set to prevent duplicate
 * confirmations while an earlier request for the same path is in flight.
 */
export const routeCategoryDeleteToChoice = async ({
  storage,
  rawPath,
  cleanupPinnedRefs,
  inFlightPaths,
}) => {
  const path = normalizeCategoryPath(rawPath);
  if (path.length === 0) return { status: "invalid-path" };
  if (typeof cleanupPinnedRefs !== "function") {
    throw new TypeError("A pinned-reference cleanup function is required");
  }
  if (!(inFlightPaths instanceof Set)) {
    throw new TypeError("An in-flight category path Set is required");
  }

  const pathKey = JSON.stringify(path);
  if (inFlightPaths.has(pathKey)) return { status: "in-flight" };

  inFlightPaths.add(pathKey);
  try {
    let affectedIds;
    try {
      affectedIds = await getCurrentNoteIdsUnderCategoryPath(storage, path);
    } catch (error) {
      return { status: "error", stage: "membership", error };
    }

    if (affectedIds.length > 0) {
      return { status: "warning", warning: createWarning(path, affectedIds) };
    }

    // Re-read immediately before empty-category cleanup. A note may have
    // entered the category after the initial membership read.
    let confirmedIds;
    try {
      confirmedIds = await getCurrentNoteIdsUnderCategoryPath(storage, path);
    } catch (error) {
      return { status: "error", stage: "membership", error };
    }

    if (confirmedIds.length > 0) {
      return {
        status: "warning",
        warning: createWarning(path, confirmedIds),
        membershipChanged: true,
      };
    }

    try {
      const pinSnap = await cleanupPinnedRefs(path);
      return { status: "empty", path, pinSnap };
    } catch (error) {
      return { status: "error", stage: "cleanup", error, path };
    }
  } finally {
    inFlightPaths.delete(pathKey);
  }
};
