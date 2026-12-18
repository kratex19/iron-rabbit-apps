/**
 * IRON RABBIT — READ-ONLY HOME HIERARCHY RENDER ADAPTER
 *
 * Decorates the permanent-ID render tree with existing note objects. The
 * caller supplies the currently eligible Home notes (after search, filters,
 * lifecycle, and path selection); pinned notes are returned separately so
 * they are not rendered twice. No names or legacy paths are used to infer
 * destinations, and no source objects are mutated.
 */

import { buildNoteHierarchyRenderData } from "./noteHierarchyRenderAdapter";

/**
 * @param {Array<object>} renderTree Ordered permanent-ID hierarchy tree.
 * @param {Array<object>} eligibleNotes Notes currently eligible for Home.
 * @param {object|null} hierarchyData Validated hierarchy data record.
 * @returns {{
 *   tree: Array<object>,
 *   pinned_notes: Array<object>,
 *   uncategorized_notes: Array<object>,
 *   unresolved_notes: Array<object>,
 *   resolved_note_ids: Array<string>
 * }}
 */
export function buildHomeHierarchyRenderData(
  renderTree,
  eligibleNotes,
  hierarchyData
) {
  if (!Array.isArray(renderTree)) {
    throw new TypeError("Hierarchy render tree must be provided as an array.");
  }
  if (!Array.isArray(eligibleNotes)) {
    throw new TypeError("Eligible Home notes must be provided as an array.");
  }

  const pinnedNotes = eligibleNotes.filter(note => note?.pinned === true);
  const categoryNotes = eligibleNotes.filter(note => note?.pinned !== true);

  // Preserve the legacy Home definition of Uncategorized: all three legacy
  // category fields are empty. A malformed modern category_path is not
  // silently classified as Uncategorized; it remains in Needs Review.
  const isUncategorized = note => {
    if (String(note?.category ?? "").trim()) return false;
    if (String(note?.subcategory ?? "").trim()) return false;

    if (!note || !Object.prototype.hasOwnProperty.call(note, "category_path")) {
      return true;
    }
    if (!Array.isArray(note.category_path)) return false;

    return !note.category_path.some(segment => String(segment ?? "").trim());
  };

  // Resolve explicitly selected permanent-ID links before applying the
  // legacy Uncategorized classification. A valid user-selected destination
  // takes priority even when the note has no legacy category fields.
  const allCategoryNoteData = buildNoteHierarchyRenderData(
    categoryNotes,
    hierarchyData
  );
  const resolvedNoteIds = new Set(allCategoryNoteData.resolved_note_ids);
  const isResolvedUserSelection = note => {
    const noteId = note?.id;
    const association = typeof noteId === "string"
      ? hierarchyData?.note_associations?.by_note_id?.[noteId]
      : null;
    return association?.provenance === "user_selected" &&
      resolvedNoteIds.has(noteId);
  };

  const uncategorizedNotes = categoryNotes.filter(note =>
    isUncategorized(note) && !isResolvedUserSelection(note)
  );
  const notesForReview = categoryNotes.filter(note =>
    !isUncategorized(note) || isResolvedUserSelection(note)
  );
  const noteData = buildNoteHierarchyRenderData(notesForReview, hierarchyData);

  const attachNotes = nodes => nodes.map(node => ({
    ...node,
    notes: noteData.by_hierarchy_node_id[node.id] || [],
    children: attachNotes(Array.isArray(node.children) ? node.children : []),
  }));

  return {
    tree: attachNotes(renderTree),
    pinned_notes: pinnedNotes,
    uncategorized_notes: uncategorizedNotes,
    unresolved_notes: noteData.unresolved_notes,
    resolved_note_ids: noteData.resolved_note_ids,
  };
}

export default buildHomeHierarchyRenderData;
