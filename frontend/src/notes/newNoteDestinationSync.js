/**
 * Keep the legacy Category Path display aligned with the permanent-ID
 * destination picker while creating a new note.
 */

export function destinationSelectionState(destination) {
  const path = Array.isArray(destination?.expectedTargetPath)
    ? [...destination.expectedTargetPath]
    : [];

  return {
    destination: destination || null,
    path,
    category: path[0] || "",
    subcategory: path[1] || "",
  };
}

export function legacyPathChangeState(nextPath, isNewNote) {
  const path = Array.isArray(nextPath) ? [...nextPath] : [];

  return {
    path,
    category: path[0] || "",
    subcategory: path[1] || "",
    // Existing-note behavior remains unchanged; only new-note path edits
    // invalidate the separate permanent-ID destination selection.
    clearPermanentDestination: Boolean(isNewNote),
  };
}
