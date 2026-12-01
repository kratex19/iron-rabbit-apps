/**
 * IRON RABBIT — READ-ONLY NOTE / HIERARCHY RENDER ADAPTER
 *
 * Groups existing note objects by reviewed permanent hierarchy node ID.
 * Unmatched, ambiguous, duplicate-ID, or otherwise unsafe notes remain in
 * unresolved_notes. This module never mutates notes or writes to storage.
 */

import {
  resolveReviewedNoteHierarchyAssociations,
} from "./notePermanentIdAssociations";

/**
 * Prepare note collections for the ID-based hierarchy renderer.
 *
 * Notes are associated only through explicitly reviewed permanent-ID records
 * whose saved legacy path still exactly matches the note's current path.
 * Names are never used to infer a hierarchy destination.
 *
 * @param {Array<object>} notes Existing notes from the application state.
 * @param {object|null} hierarchyData Validated saved hierarchy data record.
 * @returns {{
 *   by_hierarchy_node_id: Object<string, Array<object>>,
 *   unresolved_notes: Array<object>,
 *   resolved_note_ids: Array<string>
 * }}
 */
export function buildNoteHierarchyRenderData(notes, hierarchyData) {
  if (!Array.isArray(notes)) {
    throw new TypeError("Notes must be provided as an array.");
  }

  const byHierarchyNodeId = {};
  const unresolvedNotes = [];
  const resolvedNoteIds = [];

  const hierarchyState = hierarchyData?.hierarchy;
  const associations = hierarchyData?.note_associations;

  if (!hierarchyState || !associations) {
    return {
      by_hierarchy_node_id: byHierarchyNodeId,
      unresolved_notes: [...notes],
      resolved_note_ids: resolvedNoteIds,
    };
  }

  // A duplicate note ID cannot safely identify one saved note record.
  const idCounts = new Map();
  notes.forEach(note => {
    if (typeof note?.id !== "string" || !note.id.trim()) return;
    idCounts.set(note.id, (idCounts.get(note.id) || 0) + 1);
  });

  const uniquelyIdentifiedNotes = notes.filter(note =>
    typeof note?.id === "string" &&
    note.id.trim() &&
    idCounts.get(note.id) === 1
  );

  const resolved = resolveReviewedNoteHierarchyAssociations(
    uniquelyIdentifiedNotes,
    associations,
    hierarchyState
  ).by_note_id;

  notes.forEach(note => {
    const noteId = note?.id;
    const association = typeof noteId === "string" &&
      idCounts.get(noteId) === 1
      ? resolved[noteId]
      : null;

    if (!association) {
      unresolvedNotes.push(note);
      return;
    }

    const nodeId = association.hierarchy_node_id;
    if (!Object.prototype.hasOwnProperty.call(byHierarchyNodeId, nodeId)) {
      Object.defineProperty(byHierarchyNodeId, nodeId, {
        value: [],
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }

    byHierarchyNodeId[nodeId].push(note);
    resolvedNoteIds.push(noteId);
  });

  return {
    by_hierarchy_node_id: byHierarchyNodeId,
    unresolved_notes: unresolvedNotes,
    resolved_note_ids: resolvedNoteIds,
  };
}

export default buildNoteHierarchyRenderData;
