/**
 * Restore the category-warning handoff after a failed Archive or Trash
 * transaction. A membership mismatch uses the exact IDs observed by the
 * transaction and refreshes app data; other failures reopen the warning
 * with the IDs the user had confirmed, then remain available to rethrow.
 *
 * Returns "membership-changed" when the caller should stop handling the
 * failure, "rethrow" when the original error must continue to the dialog,
 * or "not-category" when this was an ordinary note action.
 */
export const recoverCategoryLifecycleFailure = ({
  error,
  path,
  ids,
  setPendingCategoryDelete,
  setCategoryDeleteWarning,
  toast,
  fetchData,
}) => {
  if (!Array.isArray(path) || path.length === 0) return "not-category";

  const membershipChanged = error?.code === "CATEGORY_MEMBERSHIP_CHANGED";
  const warningIds = membershipChanged && Array.isArray(error.currentNoteIds)
    ? error.currentNoteIds
    : Array.isArray(ids)
      ? ids
      : [];

  setPendingCategoryDelete(null);
  setCategoryDeleteWarning({
    path,
    ids: warningIds,
    label: path[path.length - 1],
    kind: path.length === 1 ? "category" : "subcategory",
  });

  if (membershipChanged) {
    toast.info("The notes in this category changed. Review the updated count and confirm again.");
    fetchData();
    return "membership-changed";
  }

  return "rethrow";
};
