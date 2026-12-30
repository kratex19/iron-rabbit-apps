import React from "react";
import HierarchyRow from "./HierarchyRow";
import AccordionNoteItem from "../notes/AccordionNoteItem";

/**
 * IRON RABBIT — isolated recursive hierarchy renderer
 *
 * Receives the read-only tree produced by buildHierarchyRenderTree().
 * It does not load, save, migrate, or mutate hierarchy data and is not
 * connected to the existing Home screen.
 *
 * Accordion state and optional Trash / glitch-report actions remain controlled
 * by the parent. Actions receive the permanent ID of the exact row selected.
 * Main Categories and Subcategories hide their descendants while closed.
 */

function renderNode(node, { isDark, onToggle, onTogglePin, onTrash, onReportGlitch, notesByHierarchyNodeId, onEdit, onDelete, onShare, onFullScreen, onToggleNotePin, highlightNoteId, onClearHighlight }) {
  if (!node || typeof node.id !== "string") return null;

  const isAccordion = node.type === "M" || node.type === "SC" || node.type === "Sc";
  const showChildren = !isAccordion || node.accordion_open === true;
  const children = Array.isArray(node.children) ? node.children : [];

  return (
    <li
      key={node.id}
      role="treeitem"
      aria-expanded={isAccordion ? node.accordion_open === true : undefined}
      data-hierarchy-node-id={node.id}
      data-hierarchy-depth={node.depth}
      className="min-w-0"
    >
      <HierarchyRow
        node={node}
        isDark={isDark}
        onToggle={isAccordion ? onToggle : null}
        onTogglePin={onTogglePin}
        onTrash={onTrash}
        onReportGlitch={onReportGlitch}
      />
      {showChildren && children.length > 0 && (
        <ul
          role="group"
          className="mt-1 ml-4 flex min-w-0 flex-col gap-1 border-l border-current/10 pl-3"
        >
          {children.map(child => renderNode(child, {
            isDark,
            onToggle,
            onTogglePin,
            onTrash,
            onReportGlitch,
            notesByHierarchyNodeId,
            onEdit,
            onDelete,
            onShare,
            onFullScreen,
            onToggleNotePin,
            highlightNoteId,
            onClearHighlight,
          }))}
        </ul>
      )}
      {Array.isArray(notesByHierarchyNodeId?.[node.id]) &&
        notesByHierarchyNodeId[node.id].length > 0 && showChildren && (
          <ul
            role="group"
            aria-label={`Notes in ${node.name}`}
            className="mt-1 ml-4 flex min-w-0 flex-col gap-1 border-l border-current/10 pl-3"
            data-testid={`hierarchy-notes-${node.id}`}
          >
            {notesByHierarchyNodeId[node.id].map((note, index) => (
              <li
                key={`${note?.id || "note"}-${index}`}
                data-note-id={typeof note?.id === "string" ? note.id : undefined}
                data-testid={`hierarchy-note-${node.id}-${index}`}
                className="min-w-0"
              >
                <AccordionNoteItem
                  note={note}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onShare={onShare}
                  onFullScreen={onFullScreen}
                  onTogglePin={onToggleNotePin}
                  isDark={isDark}
                  highlightNoteId={highlightNoteId}
                  onClearHighlight={onClearHighlight}
                />
              </li>
            ))}
          </ul>
        )}
    </li>
  );
}

/**
 * @param {{tree: Array<object>, isDark?: boolean, onToggle?: Function, onTogglePin?: Function, onTrash?: Function, onReportGlitch?: Function, notesByHierarchyNodeId?: Object<string, Array<object>>, pinnedShortcuts?: Array<object>, onPinnedShortcutClick?: Function, onEdit?: Function, onDelete?: Function, onShare?: Function, onFullScreen?: Function, onToggleNotePin?: Function, highlightNoteId?: string|null, onClearHighlight?: Function}} props
 * @returns {JSX.Element}
 */
export default function HierarchyTree({
  tree = [],
  isDark = true,
  onToggle = null,
  onTogglePin = null,
  onTrash = null,
  onReportGlitch = null,
  notesByHierarchyNodeId = {},
  pinnedShortcuts = [],
  onPinnedShortcutClick = null,
  onEdit = () => {},
  onDelete = () => {},
  onShare = () => {},
  onFullScreen = () => {},
  onToggleNotePin = null,
  highlightNoteId = null,
  onClearHighlight = null,
}) {
  const roots = Array.isArray(tree) ? tree : [];

  const shortcuts = Array.isArray(pinnedShortcuts) ? pinnedShortcuts : [];

  return (
    <>
      {shortcuts.length > 0 && (
        <section
          aria-label="Pinned hierarchy shortcuts"
          className="mb-3 rounded-lg border border-current/10 p-3"
          data-testid="pinned-hierarchy-shortcuts"
        >
          <h3 className="mb-2 text-sm font-semibold">Pinned</h3>
          <ul className="flex min-w-0 flex-col gap-1">
            {shortcuts.map(shortcut => {
              if (!shortcut || typeof shortcut.nodeId !== "string") return null;
              const pathLabel = Array.isArray(shortcut.path)
                ? shortcut.path.map(item => item?.label || item?.type).filter(Boolean).join(" / ")
                : "";
              const canOpen = typeof onPinnedShortcutClick === "function";
              return (
                <li key={shortcut.nodeId} data-testid={`pinned-hierarchy-shortcut-${shortcut.nodeId}`}>
                  <button
                    type="button"
                    onClick={canOpen ? () => onPinnedShortcutClick(shortcut.nodeId) : undefined}
                    disabled={!canOpen}
                    className={`flex w-full min-w-0 flex-col items-start rounded-md border px-2.5 py-2 text-left text-sm disabled:cursor-default disabled:opacity-70 ${isDark ? "border-white/10 bg-white/[0.03] text-slate-100" : "border-gray-200 bg-white text-gray-900"}`}
                    aria-label={`Open pinned ${shortcut.type || "hierarchy item"} ${shortcut.name || ""}`.trim()}
                    data-testid={`open-pinned-hierarchy-${shortcut.nodeId}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true">★</span>
                      <span className="truncate font-medium">{shortcut.name || "Untitled"}</span>
                      <span className="shrink-0 text-xs opacity-70">{shortcut.label || shortcut.type || ""}</span>
                    </span>
                    {pathLabel && <span className="mt-0.5 pl-5 text-xs opacity-65">{pathLabel}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <ul
      role="tree"
      aria-label="Iron Rabbit hierarchy"
      data-testid="hierarchy-tree"
      className="flex min-w-0 flex-col gap-2"
    >
      {roots.map(node => renderNode(node, {
        isDark,
        onToggle,
        onTogglePin,
        onTrash,
        onReportGlitch,
        notesByHierarchyNodeId,
        onEdit,
        onDelete,
        onShare,
        onFullScreen,
        onToggleNotePin,
        highlightNoteId,
        onClearHighlight,
      }))}
      </ul>
    </>
  );
}
