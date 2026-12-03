import React from "react";
import HomeHierarchyTree from "./HomeHierarchyTree";

const EMPTY_RENDER_DATA = Object.freeze({
  tree: Object.freeze([]),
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
  onToggleAccordion = null,
  onToggleNodePin = null,
  onTrashNode = null,
  onReportGlitch = null,
  hierarchySnapshot = null,
  onMoveNode = null,
}) {
  const safeRenderData = renderData && typeof renderData === "object"
    ? renderData
    : EMPTY_RENDER_DATA;

  return React.createElement(HomeHierarchyTree, {
    tree: safeRenderData.tree,
    unresolvedNotes: safeRenderData.unresolved_notes,
    isDark,
    noteItemProps,
    onToggleAccordion,
    onToggleNodePin,
    onTrashNode,
    onReportGlitch,
    onMoveNode: typeof onMoveNode === "function"
      ? (nodeId, newParentId, position) => onMoveNode(
        nodeId,
        newParentId,
        position,
        hierarchySnapshot
      )
      : null,
  });
}
