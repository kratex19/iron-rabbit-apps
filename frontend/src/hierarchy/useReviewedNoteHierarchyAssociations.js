import { useMemo } from "react";
import {
  resolveReviewedNoteHierarchyAssociations,
} from "./notePermanentIdAssociations";

/**
 * Exposes reviewed note-to-hierarchy links as derived, read-only state.
 *
 * This hook does not load storage, mutate notes, or change category paths.
 * It is intentionally separate from the existing Home screen and note flow.
 */
export function useReviewedNoteHierarchyAssociations(
  notes,
  associations,
  hierarchyState
) {
  return useMemo(
    () => resolveReviewedNoteHierarchyAssociations(
      Array.isArray(notes) ? notes : [],
      associations,
      hierarchyState
    ),
    [notes, associations, hierarchyState]
  );
}

export default useReviewedNoteHierarchyAssociations;
