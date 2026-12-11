import React from "react";
import HomeHierarchyTree from "./HomeHierarchyTree";

const EMPTY_RENDER_DATA = Object.freeze({
  tree: Object.freeze([]),
  uncategorized_notes: Object.freeze([]),
  unresolved_notes: Object.freeze([]),
});

/**
 * Thin integration boundary between NotesApp's prepared Home hierarchy data
 * and the isolated permanent-ID hierarchy renderer.
 *
 * This component deliberately owns no storage, note lifecycle, styling, or
 * accordion state. Existing note actions pass through unchanged, while
 * hierarchy actions retain their permanent node IDs.
 */
export default function HomeHierarchyIntegration({
  renderData = EMPTY_RENDER_DATA,
  isDark = true,
  noteItemProps = {},
  uncategorizedOpen = null,
  onToggleUncategorized = null,
  onToggleAccordion = null,
  onToggleNodePin = null,
  onTrashNode = null,
  onReportGlitch = null,
  hierarchySnapshot = null,
  onMoveNode = null,
  onCreateNode = null,
  onRenameNode = null,
  pendingPinnedNodeId = null,
  onPinnedNodeOpened = null,
  loadError = null,
  onRetry = null,
}) {
  const safeRenderData = renderData && typeof renderData === "object"
    ? renderData
    : EMPTY_RENDER_DATA;

  const loadErrorMessage = loadError instanceof Error
    ? loadError.message
    : typeof loadError === "string"
      ? loadError
      : loadError
        ? String(loadError)
        : "";

  // NotesApp supplies the complete saved hierarchy record. The storage
  // move API compares the hierarchy portion as a serialized snapshot, so
  // normalize it here at the integration boundary before forwarding.
  const expectedHierarchySnapshot =
    hierarchySnapshot &&
    typeof hierarchySnapshot === "object" &&
    hierarchySnapshot.hierarchy &&
    typeof hierarchySnapshot.hierarchy === "object"
      ? JSON.stringify(hierarchySnapshot.hierarchy)
      : hierarchySnapshot;

  const hierarchyTree = React.createElement(HomeHierarchyTree, {
    tree: safeRenderData.tree,
    unresolvedNotes: safeRenderData.unresolved_notes,
    uncategorizedNotes: safeRenderData.uncategorized_notes,
    uncategorizedOpen,
    onToggleUncategorized,
    isDark,
    noteItemProps,
    onToggleAccordion,
    onToggleNodePin,
    onTrashNode,
    onReportGlitch,
    pendingPinnedNodeId,
    onPinnedNodeOpened,
    onMoveNode: typeof onMoveNode === "function"
      ? (nodeId, newParentId, position) => onMoveNode(
        nodeId,
        newParentId,
        position,
        expectedHierarchySnapshot
      )
      : null,
    onCreateNode: typeof onCreateNode === "function"
      ? options => onCreateNode(options, expectedHierarchySnapshot)
      : null,
    onRenameNode: typeof onRenameNode === "function"
      ? ({ nodeId, name }) => onRenameNode(
        nodeId,
        name,
        expectedHierarchySnapshot
      )
      : null,
  });

  return React.createElement(
    React.Fragment,
    null,
    loadErrorMessage
      ? React.createElement(
        "div",
        {
          role: "alert",
          "data-testid": "home-hierarchy-load-error",
        },
        React.createElement("span", null, loadErrorMessage),
        React.createElement(
          "button",
          {
            type: "button",
            "data-testid": "home-hierarchy-retry",
            onClick: () => {
              if (typeof onRetry === "function") onRetry();
            },
          },
          "Retry"
        )
      )
      : null,
    hierarchyTree
  );
}
