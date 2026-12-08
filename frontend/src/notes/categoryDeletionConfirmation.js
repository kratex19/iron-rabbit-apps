import { checkCategoryMembership } from "./categoryDeletionStorage";

/**
 * Apply the category-warning Continue decision.
 *
 * This keeps the membership check and its UI handoff in one testable path.
 * A changed membership refreshes the warning and requires reconfirmation;
 * storage failures leave the warning and chooser state untouched.
 */
export const continueCategoryWarning = async ({
  storage,
  warning,
  setWarning,
  setPendingCategoryDelete,
  setDeleteChoice,
  toast,
  onError = () => {},
}) => {
  if (!warning) return "no-warning";

  let membership;
  try {
    membership = await checkCategoryMembership(storage, warning.path, warning.ids);
  } catch (error) {
    onError(error);
    toast.error("Could not verify the category's notes. Please try again.");
    return "error";
  }

  if (membership.status === "changed") {
    setWarning({ ...warning, ids: membership.ids });
    toast.info("The notes in this category changed. Review the updated count and confirm again.");
    return "changed";
  }

  setWarning(null);
  setPendingCategoryDelete({ path: warning.path });
  setDeleteChoice({ ids: membership.ids });
  return "continued";
};
