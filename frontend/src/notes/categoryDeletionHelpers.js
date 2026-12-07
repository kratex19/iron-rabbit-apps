/**
 * Pure helpers for category deletion and Undo.
 *
 * These functions keep pin-reference bookkeeping independent from React and
 * StorageService so the destructive-action behavior can be regression-tested
 * without mounting the full NotesApp UI.
 */

export const isCategoryPathUnder = (candidate, ancestor) => {
  const parent = (Array.isArray(ancestor) ? ancestor : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);
  const child = (Array.isArray(candidate) ? candidate : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);

  if (parent.length === 0 || child.length < parent.length) return false;
  return parent.every((segment, index) => child[index] === segment);
};

export const removePinnedRefsForPath = (settings, path) => {
  const normalizedPath = (Array.isArray(path) ? path : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);
  if (normalizedPath.length === 0) return { patch: null, pinSnap: null };

  const current = settings || {};
  const patch = { ...current };
  let changed = false;
  const pinSnap = {
    pinned_categories: [],
    category_order: [],
    sticky_categories: [],
    pinned_subcategory_paths: [],
  };

  if (normalizedPath.length === 1) {
    const category = normalizedPath[0];
    ["pinned_categories", "category_order", "sticky_categories"].forEach((field) => {
      const values = Array.isArray(current[field]) ? current[field] : [];
      if (values.includes(category)) {
        pinSnap[field].push({ value: category, index: values.indexOf(category) });
        patch[field] = values.filter((value) => value !== category);
        changed = true;
      }
    });
  }

  const pinnedPaths = Array.isArray(current.pinned_subcategory_paths)
    ? current.pinned_subcategory_paths
    : [];
  const keptPaths = [];
  pinnedPaths.forEach((candidate, index) => {
    if (isCategoryPathUnder(candidate, normalizedPath)) {
      pinSnap.pinned_subcategory_paths.push({
        path: Array.isArray(candidate) ? candidate.slice() : [],
        index,
      });
    } else {
      keptPaths.push(candidate);
    }
  });

  if (pinSnap.pinned_subcategory_paths.length > 0) {
    patch.pinned_subcategory_paths = keptPaths;
    changed = true;
  }

  return { patch: changed ? patch : null, pinSnap: changed ? pinSnap : null };
};

export const categoryPathKey = (path) =>
  JSON.stringify(
    (Array.isArray(path) ? path : [])
      .map((segment) => String(segment || "").trim())
      .filter(Boolean)
  );

export const createEmptyCategoryRemovalUndoAction = (rawPath, pinSnap) => {
  const path = (Array.isArray(rawPath) ? rawPath : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);
  if (path.length === 0 || !pinSnap) return null;

  return {
    type: "category_removed",
    count: 1,
    label: path[path.length - 1],
    undoSnap: new Map(),
    pinSnap,
  };
};

export const restorePinnedRefs = (settings, pinSnap) => {
  if (!pinSnap) return {};

  const current = settings || {};
  const patch = {};

  ["pinned_categories", "category_order", "sticky_categories"].forEach((field) => {
    const removals = Array.isArray(pinSnap[field]) ? pinSnap[field] : [];
    if (removals.length === 0) return;

    const values = Array.isArray(current[field]) ? current[field].slice() : [];
    const sorted = removals.slice().sort((a, b) => (a.index || 0) - (b.index || 0));
    sorted.forEach(({ value, index }) => {
      if (values.includes(value)) return;
      const target = Math.min(Math.max(0, index || 0), values.length);
      values.splice(target, 0, value);
    });
    patch[field] = values;
  });

  const pathRemovals = Array.isArray(pinSnap.pinned_subcategory_paths)
    ? pinSnap.pinned_subcategory_paths
    : [];
  if (pathRemovals.length > 0) {
    const paths = Array.isArray(current.pinned_subcategory_paths)
      ? current.pinned_subcategory_paths.slice()
      : [];
    const existingKeys = new Set(paths.map(categoryPathKey));
    const sorted = pathRemovals.slice().sort((a, b) => (a.index || 0) - (b.index || 0));

    sorted.forEach(({ path, index }) => {
      const key = categoryPathKey(path);
      if (existingKeys.has(key)) return;
      const target = Math.min(Math.max(0, index || 0), paths.length);
      paths.splice(target, 0, Array.isArray(path) ? path.slice() : []);
      existingKeys.add(key);
    });
    patch.pinned_subcategory_paths = paths;
  }

  return patch;
};

export const captureNoteCategorySnapshot = (note) => ({
  category: note?.category || "",
  subcategory: note?.subcategory || "",
  category_path: Array.isArray(note?.category_path) ? note.category_path.slice() : [],
});

export const moveNoteToUncategorized = (note, updatedAt) => ({
  ...note,
  category: "",
  subcategory: "",
  category_path: [],
  ...(updatedAt ? { updated_at: updatedAt } : {}),
});

export const restoreNoteCategorySnapshot = (currentNote, snapshot, updatedAt) => ({
  ...currentNote,
  category: snapshot?.category || "",
  subcategory: snapshot?.subcategory || "",
  category_path: Array.isArray(snapshot?.category_path) ? snapshot.category_path.slice() : [],
  ...(updatedAt ? { updated_at: updatedAt } : {}),
});


/**
 * Collect active note IDs at or below a category path.
 *
 * Archived and trashed notes remain stored with their original paths, but
 * they are not candidates for an active Home-view category deletion action.
 * Legacy notes without category_path continue to use category/subcategory.
 */
export const getActiveNoteIdsUnderCategoryPath = (notes, rawPath) => {
  const path = (Array.isArray(rawPath) ? rawPath : [])
    .map((segment) => String(segment || "").trim())
    .filter(Boolean);
  if (path.length === 0) return [];

  const affectedIds = [];
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!note || note.archived_at || note.deleted_at || !note.id) continue;

    const notePath = Array.isArray(note.category_path) && note.category_path.length > 0
      ? note.category_path
      : [note.category, note.subcategory].filter(Boolean);

    if (isCategoryPathUnder(notePath, path)) affectedIds.push(note.id);
  }
  return affectedIds;
};
