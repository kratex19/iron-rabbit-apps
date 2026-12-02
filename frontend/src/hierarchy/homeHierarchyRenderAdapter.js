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
  const noteData = buildNoteHierarchyRenderData(categoryNotes, hierarchyData);

  const attachNotes = nodes => nodes.map(node => ({
    ...node,
    notes: noteData.by_hierarchy_node_id[node.id] || [],
    children: attachNotes(Array.isArray(node.children) ? node.children : []),
  }));

  return {
    tree: attachNotes(renderTree),
    pinned_notes: pinnedNotes,
    unresolved_notes: noteData.unresolved_notes,
    resolved_note_ids: noteData.resolved_note_ids,
  };
}

export default buildHomeHierarchyRenderData;
