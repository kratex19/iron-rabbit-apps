import React, { useCallback, useState } from "react";
import HierarchyTree from "./HierarchyTree";
import { useSavedHierarchyRenderData } from "./useSavedHierarchyRenderData";

function findNode(nodes, targetId) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.id === targetId) return node;
    const childMatch = findNode(node?.children, targetId);
    if (childMatch) return childMatch;
  }
  return null;
}

/**
 * Connects the isolated recursive renderer to saved hierarchy data.
 * This component is deliberately not mounted by NotesApp/Home yet.
 */
export default function SavedHierarchyTree({
  storage,
  notes = [],
  isDark = true,
}) {
  const {
    renderTree,
    loading,
    error,
    setAccordionOpen,
  } = useSavedHierarchyRenderData(storage, notes);
  const [actionError, setActionError] = useState(null);

  const handleToggle = useCallback(async (nodeId) => {
    const node = findNode(renderTree, nodeId);
    if (!node || (node.type !== "M" && node.type !== "SC")) return;

    setActionError(null);
    try {
      await setAccordionOpen(nodeId, node.accordion_open !== true);
    } catch (err) {
      setActionError(err?.message || String(err));
    }
  }, [renderTree, setAccordionOpen]);

  return (
    <section
      aria-label="Saved Iron Rabbit hierarchy"
      data-testid="saved-hierarchy-tree"
      data-loading={loading ? "true" : "false"}
    >
      {error && <p role="alert">{error}</p>}
      {actionError && <p role="alert">{actionError}</p>}
      <HierarchyTree
        tree={renderTree}
        isDark={isDark}
        onToggle={handleToggle}
      />
    </section>
  );
}
