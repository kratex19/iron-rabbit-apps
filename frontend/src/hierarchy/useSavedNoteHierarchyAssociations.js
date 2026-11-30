import {
  useSavedHierarchyRenderData,
} from "./useSavedHierarchyRenderData";
import {
  useReviewedNoteHierarchyAssociations,
} from "./useReviewedNoteHierarchyAssociations";

/**
 * Combines the isolated saved-hierarchy reader with the read-only note
 * association resolver. This does not connect to the Home screen or alter
 * note records, legacy category state, or storage.
 */
export function useSavedNoteHierarchyAssociations(notes, storage) {
  const savedHierarchy = useSavedHierarchyRenderData(storage);
  const resolvedNoteAssociations = useReviewedNoteHierarchyAssociations(
    notes,
    savedHierarchy.noteAssociations,
    savedHierarchy.hierarchyData?.hierarchy ?? null
  );

  return {
    ...savedHierarchy,
    resolvedNoteAssociations,
  };
}

export default useSavedNoteHierarchyAssociations;
