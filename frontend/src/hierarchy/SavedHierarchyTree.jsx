import React, { useCallback, useEffect, useMemo, useState } from "react";
import HierarchyTree from "./HierarchyTree";
import { useSavedHierarchyRenderData } from "./useSavedHierarchyRenderData";
import NoteHierarchyAssociationReview from "./NoteHierarchyAssociationReview";
import { getHierarchyMoveDestinations } from "./hierarchyMoveDestinations";

function findNodePath(nodes, targetId, ancestors = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const currentPath = [
      ...ancestors,
      {
        id: node.id,
        type: node.type,
        label: node.label || node.type,
        name: node.name,
      },
    ];
    if (node?.id === targetId) return currentPath;
    const childPath = findNodePath(node?.children, targetId, currentPath);
    if (childPath) return childPath;
  }
  return null;
}

function findNode(nodes, targetId) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.id === targetId) return node;
    const childMatch = findNode(node?.children, targetId);
    if (childMatch) return childMatch;
  }
  return null;
}

function flattenHierarchyChoices(nodes, ancestors = []) {
  const choices = [];
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const path = [...ancestors, node.name];
    choices.push({
      id: node.id,
      type: node.type,
      label: node.label || node.type,
      name: node.name,
      path: path.join(" / "),
    });
    choices.push(...flattenHierarchyChoices(node.children, path));
  }
  return choices;
}

/**
 * Connects the isolated recursive renderer to saved hierarchy data.
 * This component is deliberately not mounted by NotesApp/Home yet.
 */
export default function SavedHierarchyTree({
  storage,
  notes = [],
  isDark = true,
  onReportGlitch = null,
  onEdit = () => {},
  onDelete = () => {},
  onShare = () => {},
  onFullScreen = () => {},
  onToggleNotePin = null,
  highlightNoteId = null,
  onClearHighlight = null,
}) {
  const {
    renderTree,
    pinnedShortcuts,
    trash,
    noteRenderData,
    loading,
    error,
    reload,
    setAccordionOpen,
    setPinned,
    moveNode,
    trashNode,
    restoreTrashEntry,
    saveReviewedAssociations,
    hierarchyData,
  } = useSavedHierarchyRenderData(storage, notes);
  const [actionError, setActionError] = useState(null);
  const [pendingTrashNodeId, setPendingTrashNodeId] = useState(null);
  const [movingNodeId, setMovingNodeId] = useState("");
  const [moveDestinationParentId, setMoveDestinationParentId] = useState("");
  const [movePosition, setMovePosition] = useState("");
  const [moveHierarchySnapshot, setMoveHierarchySnapshot] = useState("");
  const [showMovePanel, setShowMovePanel] = useState(false);
  const [busyAction, setBusyAction] = useState(null);
  const [reportDraft, setReportDraft] = useState(null);
  const [reportDescription, setReportDescription] = useState("");
  const [legacyTreeForReview, setLegacyTreeForReview] = useState(null);
  const [legacyTreeReviewError, setLegacyTreeReviewError] = useState(null);

  useEffect(() => {
    let active = true;
    if (typeof storage?.getCategoryTreeForAudit !== "function") {
      setLegacyTreeForReview(null);
      return () => { active = false; };
    }

    storage.getCategoryTreeForAudit()
      .then(tree => {
        if (active) {
          setLegacyTreeForReview(tree && typeof tree === "object" ? tree : {});
          setLegacyTreeReviewError(null);
        }
      })
      .catch(err => {
        if (active) setLegacyTreeReviewError(err?.message || String(err));
      });

    return () => { active = false; };
  }, [storage]);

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

  const handleTogglePin = useCallback(async (nodeId, isPinned) => {
    setActionError(null);
    try {
      await setPinned(nodeId, isPinned);
    } catch (err) {
      setActionError(err?.message || String(err));
    }
  }, [setPinned]);

  const handlePinnedShortcutClick = useCallback(async (nodeId) => {
    const shortcut = pinnedShortcuts.find(item => item?.nodeId === nodeId);
    if (!shortcut || !Array.isArray(shortcut.path)) return;

    setActionError(null);
    try {
      for (const pathItem of shortcut.path) {
        const node = findNode(renderTree, pathItem?.id);
        if (
          node &&
          ["M", "SC", "Sc", "L", "SL", "BR"].includes(node.type) &&
          node.accordion_open !== true
        ) {
          await setAccordionOpen(node.id, true);
        }
      }
    } catch (err) {
      setActionError(err?.message || String(err));
    }
  }, [pinnedShortcuts, renderTree, setAccordionOpen]);

  const handleReportGlitch = useCallback((nodeId) => {
    const hierarchyPath = findNodePath(renderTree, nodeId);
    if (!hierarchyPath) return;

    const selectedNode = hierarchyPath[hierarchyPath.length - 1];
    const context = {
      nodeId: selectedNode.id,
      nodeType: selectedNode.type,
      nodeName: selectedNode.name,
      hierarchyPath,
    };
    setReportDescription("");
    setReportDraft(context);
    if (typeof onReportGlitch === "function") onReportGlitch(context);
  }, [renderTree, onReportGlitch]);

  const reportSubject = reportDraft
    ? `Iron Rabbit hierarchy glitch: ${reportDraft.nodeName}`
    : "";
  const reportBody = reportDraft
    ? [
        "Iron Rabbit Apps — Report a Glitch",
        "",
        `Selected item: ${reportDraft.nodeName}`,
        `Permanent ID: ${reportDraft.nodeId}`,
        `Element type: ${reportDraft.nodeType}`,
        "",
        "Hierarchy path:",
        ...reportDraft.hierarchyPath.map((item, index) =>
          `${"  ".repeat(index)}${item.label} — ${item.name} [ID: ${item.id}; type: ${item.type}]`
        ),
        "",
        "What happened?",
        reportDescription.trim() || "(Please describe the problem here.)",
      ].join("\n")
    : "";
  const reportMailto = reportDraft
    ? `mailto:support@ironrabbitapps.com?subject=${encodeURIComponent(reportSubject)}&body=${encodeURIComponent(reportBody)}`
    : "";


  const currentHierarchySnapshot = useMemo(
    () => hierarchyData?.hierarchy ? JSON.stringify(hierarchyData.hierarchy) : "",
    [hierarchyData?.hierarchy]
  );
  const moveChoices = useMemo(
    () => flattenHierarchyChoices(renderTree),
    [renderTree]
  );
  const moveDestinations = useMemo(() => {
    if (!movingNodeId || !hierarchyData?.hierarchy) return [];
    return getHierarchyMoveDestinations(hierarchyData.hierarchy, movingNodeId);
  }, [hierarchyData, movingNodeId]);
  const selectedMoveNode = movingNodeId
    ? findNode(renderTree, movingNodeId)
    : null;
  const selectedMoveDestination = moveDestinations.find(destination =>
    (destination.parentId === null ? "__root__" : destination.parentId) === moveDestinationParentId
  ) || null;
  const selectedMovePosition = selectedMoveDestination?.positionOptions.find(option =>
    option.position === Number(movePosition)
  ) || null;

  useEffect(() => {
    if (
      !moveHierarchySnapshot ||
      !currentHierarchySnapshot ||
      busyAction === "move"
    ) return;

    if (moveHierarchySnapshot !== currentHierarchySnapshot) {
      setMovingNodeId("");
      setMoveDestinationParentId("");
      setMovePosition("");
      setMoveHierarchySnapshot("");
      setActionError("The hierarchy changed while you were preparing the move. Please select the item again.");
    }
  }, [currentHierarchySnapshot, moveHierarchySnapshot, busyAction]);

  const handleMoveSourceChange = useCallback((nodeId) => {
    setMovingNodeId(nodeId);
    setMoveHierarchySnapshot(nodeId ? currentHierarchySnapshot : "");
    setActionError(null);
    const destinations = nodeId && hierarchyData?.hierarchy
      ? getHierarchyMoveDestinations(hierarchyData.hierarchy, nodeId)
      : [];
    const preferred = destinations.find(item => item.isCurrentParent) || destinations[0];
    setMoveDestinationParentId(
      preferred
        ? (preferred.parentId === null ? "__root__" : preferred.parentId)
        : ""
    );
    setMovePosition(preferred ? String(preferred.appendPosition) : "");
  }, [currentHierarchySnapshot, hierarchyData]);

  const handleMoveDestinationChange = useCallback((parentValue) => {
    setMoveDestinationParentId(parentValue);
    const destination = moveDestinations.find(item =>
      (item.parentId === null ? "__root__" : item.parentId) === parentValue
    );
    setMovePosition(destination ? String(destination.appendPosition) : "");
  }, [moveDestinations]);

  const handleConfirmMove = useCallback(async () => {
    if (
      !selectedMoveNode ||
      !selectedMoveDestination ||
      !selectedMovePosition ||
      !moveHierarchySnapshot ||
      moveHierarchySnapshot !== currentHierarchySnapshot ||
      busyAction
    ) return;

    setBusyAction("move");
    setActionError(null);
    try {
      await moveNode(
        movingNodeId,
        selectedMoveDestination.parentId,
        selectedMovePosition.position,
        moveHierarchySnapshot
      );
      setMovingNodeId("");
      setMoveDestinationParentId("");
      setMovePosition("");
      setMoveHierarchySnapshot("");
      setShowMovePanel(false);
    } catch (err) {
      if (err?.code === "STALE_HIERARCHY_SNAPSHOT") {
        setMovingNodeId("");
        setMoveDestinationParentId("");
        setMovePosition("");
        setMoveHierarchySnapshot("");
        await reload();
      }
      setActionError(err?.message || String(err));
    } finally {
      setBusyAction(null);
    }
  }, [
    selectedMoveNode,
    selectedMoveDestination,
    selectedMovePosition,
    moveHierarchySnapshot,
    currentHierarchySnapshot,
    busyAction,
    moveNode,
    reload,
    movingNodeId,
  ]);

  const handleRequestTrash = useCallback((nodeId) => {
    setActionError(null);
    setPendingTrashNodeId(nodeId);
  }, []);

  const handleConfirmTrash = useCallback(async () => {
    if (!pendingTrashNodeId || busyAction) return;

    const nodeId = pendingTrashNodeId;
    setBusyAction("trash");
    setActionError(null);
    try {
      await trashNode(nodeId);
      setPendingTrashNodeId(null);
    } catch (err) {
      setActionError(err?.message || String(err));
    } finally {
      setBusyAction(null);
    }
  }, [pendingTrashNodeId, busyAction, trashNode]);

  const handleRestore = useCallback(async (trashIndex) => {
    if (busyAction) return;

    setBusyAction(`restore:${trashIndex}`);
    setActionError(null);
    try {
      await restoreTrashEntry(trashIndex);
    } catch (err) {
      setActionError(err?.message || String(err));
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, restoreTrashEntry]);

  const pendingNode = pendingTrashNodeId
    ? findNode(renderTree, pendingTrashNodeId)
    : null;

  return (
    <section
      aria-label="Saved Iron Rabbit hierarchy"
      data-testid="saved-hierarchy-tree"
      data-loading={loading ? "true" : "false"}
    >
      {error && <p role="alert">{error}</p>}
      {actionError && <p role="alert">{actionError}</p>}

      {moveChoices.length > 0 && (
        <button
          type="button"
          onClick={() => setShowMovePanel(open => !open)}
          disabled={loading || busyAction !== null}
          aria-expanded={showMovePanel}
          className={`mb-2 rounded-md border px-3 py-1.5 text-sm ${isDark ? "border-white/15 text-slate-200 hover:bg-white/[0.05]" : "border-gray-300 text-gray-700 hover:bg-gray-50"}`}
          data-testid="toggle-hierarchy-move-panel"
        >
          {showMovePanel ? "Close Move" : "Move an item"}
        </button>
      )}
      {showMovePanel && moveChoices.length > 0 && (
        <section
          aria-label="Move hierarchy item"
          className={`mb-3 rounded-lg border p-3 ${isDark ? "border-white/10 bg-white/[0.03] text-slate-100" : "border-gray-200 bg-white text-gray-900"}`}
          data-testid="hierarchy-move-panel"
        >
          <h3 className="text-sm font-semibold">Move item</h3>
          <p className="mt-1 text-xs opacity-75">
            Choose an item and a valid destination. The item and its descendants keep their permanent IDs.
          </p>
          <label htmlFor="hierarchy-move-source" className="mt-3 block text-sm font-medium">
            Item to move
          </label>
          <select
            id="hierarchy-move-source"
            value={movingNodeId}
            onChange={event => handleMoveSourceChange(event.target.value)}
            disabled={loading || busyAction !== null}
            className={`mt-1 w-full rounded-md border p-2 text-sm ${isDark ? "border-white/20 bg-slate-950 text-white" : "border-gray-300 bg-white text-gray-900"}`}
            data-testid="hierarchy-move-source"
          >
            <option value="">Select an item</option>
            {moveChoices.map(choice => (
              <option key={choice.id} value={choice.id}>
                {choice.label} — {choice.name} ({choice.path})
              </option>
            ))}
          </select>
          {selectedMoveNode && (
            <>
              <label htmlFor="hierarchy-move-destination" className="mt-3 block text-sm font-medium">
                Move to
              </label>
              <select
                id="hierarchy-move-destination"
                value={moveDestinationParentId}
                onChange={event => handleMoveDestinationChange(event.target.value)}
                disabled={busyAction !== null || moveDestinations.length === 0}
                className={`mt-1 w-full rounded-md border p-2 text-sm ${isDark ? "border-white/20 bg-slate-950 text-white" : "border-gray-300 bg-white text-gray-900"}`}
                data-testid="hierarchy-move-destination"
              >
                {moveDestinations.map(destination => (
                  <option
                    key={destination.parentId === null ? "__root__" : destination.parentId}
                    value={destination.parentId === null ? "__root__" : destination.parentId}
                  >
                    {destination.parentPath || `${destination.parentLabel} — ${destination.parentName}`}
                  </option>
                ))}
              </select>
              {selectedMoveDestination && selectedMoveDestination.positionOptions.length > 1 && (
                <>
                  <label htmlFor="hierarchy-move-position" className="mt-3 block text-sm font-medium">
                    Position among siblings
                  </label>
                  <select
                    id="hierarchy-move-position"
                    value={movePosition}
                    onChange={event => setMovePosition(event.target.value)}
                    disabled={busyAction !== null}
                    className={`mt-1 w-full rounded-md border p-2 text-sm ${isDark ? "border-white/20 bg-slate-950 text-white" : "border-gray-300 bg-white text-gray-900"}`}
                    data-testid="hierarchy-move-position"
                  >
                    {selectedMoveDestination.positionOptions.map(option => (
                      <option key={option.position} value={String(option.position)}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {selectedMoveDestination && selectedMovePosition && (
                <p className="mt-2 text-xs opacity-75" data-testid="hierarchy-move-preview">
                  Preview: {selectedMoveNode.name} will be placed under {selectedMoveDestination.parentName}, {selectedMovePosition.label.toLowerCase()}.
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleConfirmMove}
                  disabled={busyAction !== null || !selectedMoveDestination || !selectedMovePosition || !moveHierarchySnapshot || moveHierarchySnapshot !== currentHierarchySnapshot}
                  className="rounded-md border border-sky-500/50 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
                  data-testid="confirm-hierarchy-move"
                >
                  {busyAction === "move" ? "Moving…" : "Confirm move"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMovingNodeId("");
                    setMoveDestinationParentId("");
                    setMovePosition("");
                    setMoveHierarchySnapshot("");
                    setShowMovePanel(false);
                  }}
                  disabled={busyAction !== null}
                  className="rounded-md border border-current/20 px-3 py-1.5 text-sm disabled:opacity-50"
                  data-testid="cancel-hierarchy-move"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {reportDraft && (
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="hierarchy-report-title"
          className={`mb-3 rounded-lg border p-3 ${isDark ? "border-sky-400/30 bg-sky-500/10 text-slate-100" : "border-sky-300 bg-sky-50 text-gray-900"}`}
          data-testid="hierarchy-glitch-report"
        >
          <h3 id="hierarchy-report-title" className="text-sm font-semibold">
            Review glitch report
          </h3>
          <p className="mt-1 text-sm">
            The report includes this item's permanent ID and complete hierarchy path.
          </p>
          <div className="mt-2 rounded-md border border-current/15 p-2 text-xs">
            <p><strong>{reportDraft.nodeName}</strong> — {reportDraft.nodeType}</p>
            <p>Permanent ID: <code>{reportDraft.nodeId}</code></p>
            <ol className="mt-1 list-decimal pl-5">
              {reportDraft.hierarchyPath.map((item) => (
                <li key={item.id}>{item.label}: {item.name} <code>[{item.id}]</code></li>
              ))}
            </ol>
          </div>
          <label htmlFor="hierarchy-glitch-description" className="mt-3 block text-sm font-medium">
            Describe what went wrong
          </label>
          <textarea
            id="hierarchy-glitch-description"
            value={reportDescription}
            onChange={(event) => setReportDescription(event.target.value)}
            rows={4}
            className={`mt-1 w-full rounded-md border p-2 text-sm ${isDark ? "border-white/20 bg-slate-950/60 text-white" : "border-gray-300 bg-white text-gray-900"}`}
            placeholder="What did you expect to happen, and what happened instead?"
            data-testid="hierarchy-glitch-description"
          />
          <p className="mt-2 text-xs opacity-75">
            Your email app will open with this report filled in. Review it and press Send there; nothing is sent automatically.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={reportMailto}
              className="rounded-md border border-sky-500/50 px-3 py-1.5 text-sm font-medium"
              data-testid="hierarchy-glitch-email-link"
            >
              Open email to support
            </a>
            <button
              type="button"
              onClick={() => setReportDraft(null)}
              className="rounded-md border border-current/20 px-3 py-1.5 text-sm"
              data-testid="cancel-hierarchy-glitch-report"
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {pendingTrashNodeId && (
        <div
          role="group"
          aria-label="Confirm hierarchy Trash"
          className={`mb-3 rounded-lg border p-3 ${isDark ? "border-amber-400/30 bg-amber-500/10 text-slate-100" : "border-amber-300 bg-amber-50 text-gray-900"}`}
          data-testid="hierarchy-trash-confirmation"
        >
          <p className="text-sm">
            Move <strong>{pendingNode?.name || "this hierarchy item"}</strong> and its descendants to Trash?
          </p>
          <p className="mt-2 text-xs opacity-75" data-testid="hierarchy-trash-note-explanation">
            Notes attached to this branch will remain intact. Their hierarchy links will be temporarily detached while the branch is in Trash and restored if you restore the branch.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleConfirmTrash}
              disabled={busyAction !== null}
              className="rounded-md border border-amber-500/50 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
              data-testid="confirm-hierarchy-trash"
            >
              {busyAction === "trash" ? "Moving…" : "Move to Trash"}
            </button>
            <button
              type="button"
              onClick={() => setPendingTrashNodeId(null)}
              disabled={busyAction !== null}
              className="rounded-md border border-current/20 px-3 py-1.5 text-sm disabled:opacity-50"
              data-testid="cancel-hierarchy-trash"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {legacyTreeForReview !== null && hierarchyData && (
        <NoteHierarchyAssociationReview
          notes={notes}
          legacyTree={legacyTreeForReview}
          hierarchyData={hierarchyData}
          onSave={saveReviewedAssociations}
          isDark={isDark}
        />
      )}
      {legacyTreeReviewError && (
        <p role="alert" className="mt-3 text-sm">{legacyTreeReviewError}</p>
      )}

      <HierarchyTree
        tree={renderTree}
        isDark={isDark}
        onToggle={handleToggle}
        onTogglePin={handleTogglePin}
        onTrash={handleRequestTrash}
        onReportGlitch={handleReportGlitch}
        notesByHierarchyNodeId={noteRenderData.by_hierarchy_node_id}
        onEdit={onEdit}
        onDelete={onDelete}
        onShare={onShare}
        onFullScreen={onFullScreen}
        onToggleNotePin={onToggleNotePin}
        highlightNoteId={highlightNoteId}
        onClearHighlight={onClearHighlight}
        pinnedShortcuts={pinnedShortcuts}
        onPinnedShortcutClick={handlePinnedShortcutClick}
      />

      {noteRenderData.unresolved_notes.length > 0 && (
        <section
          aria-label="Notes needing hierarchy review"
          className={`mt-4 rounded-lg border p-3 ${isDark ? "border-amber-400/20 bg-amber-500/[0.04] text-slate-100" : "border-amber-200 bg-amber-50 text-gray-900"}`}
          data-testid="hierarchy-unresolved-notes"
        >
          <h3 className="text-sm font-semibold">Notes needing review</h3>
          <p className="mt-1 text-xs opacity-75">
            These notes are not attached to a hierarchy item because no current, reviewed permanent-ID association could be verified.
          </p>
          <ul className="mt-2 flex min-w-0 flex-col gap-1">
            {noteRenderData.unresolved_notes.map((note, index) => (
              <li
                key={`${note?.id || "unidentified-note"}-${index}`}
                data-note-id={typeof note?.id === "string" ? note.id : undefined}
                data-testid={`hierarchy-unresolved-note-${index}`}
                className={`min-w-0 truncate rounded-md border px-2.5 py-2 text-sm ${isDark ? "border-white/10 bg-white/[0.02] text-slate-300" : "border-gray-200 bg-white text-gray-700"}`}
              >
                {note?.title || "Untitled"}
              </li>
            ))}
          </ul>
        </section>
      )}

      {trash.length > 0 && (
        <section
          aria-label="Hierarchy Trash"
          className={`mt-4 rounded-lg border p-3 ${isDark ? "border-white/10 bg-white/[0.03] text-slate-100" : "border-gray-200 bg-white text-gray-900"}`}
          data-testid="hierarchy-trash-list"
        >
          <h3 className="text-sm font-semibold">Trash</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {trash.map((entry, index) => {
              const rootNode = entry?.nodes?.[entry?.root_id];
              const name = rootNode?.name || "Unknown hierarchy item";
              const isRestoring = busyAction === `restore:${index}`;
              return (
                <li
                  key={`${entry?.root_id || "unknown"}-${entry?.trashed_at || index}`}
                  className="flex min-w-0 items-center justify-between gap-3 text-sm"
                  data-testid={`hierarchy-trash-entry-${index}`}
                >
                  <span className="min-w-0 truncate">{name}</span>
                  <button
                    type="button"
                    onClick={() => handleRestore(index)}
                    disabled={busyAction !== null}
                    className="shrink-0 rounded-md border border-current/20 px-3 py-1.5 text-sm disabled:opacity-50"
                    aria-label={`Undo Trash for ${name}`}
                    data-testid={`undo-hierarchy-trash-${index}`}
                  >
                    {isRestoring ? "Restoring…" : "Undo"}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
