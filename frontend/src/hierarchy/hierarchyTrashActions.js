/**
 * Runs the NotesApp hierarchy Trash flow without owning UI or storage state.
 * The caller supplies the existing permanent-ID operation and UI callbacks.
 */
export async function performHierarchyTrashAction({
  nodeId,
  trashNode,
  openTrash,
  showSuccess,
  showError,
  reload,
}) {
  try {
    await trashNode(nodeId);
    openTrash();
    showSuccess();
    return true;
  } catch (error) {
    showError(error);
    await reload();
    return false;
  }
}
