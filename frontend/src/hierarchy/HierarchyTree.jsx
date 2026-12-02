import React from "react";
import HierarchyRow from "./HierarchyRow";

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

function renderNode(node, { isDark, onToggle, onTrash, onReportGlitch, notesByHierarchyNodeId }) {
  if (!node || typeof node.id !== "string") return null;

  const isAccordion = node.type === "M" || node.type === "SC";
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
            onTrash,
            onReportGlitch,
            notesByHierarchyNodeId,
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
                className={`min-w-0 truncate rounded-md border px-2.5 py-2 text-sm ${isDark ? "border-white/10 bg-white/[0.02] text-slate-300" : "border-gray-200 bg-gray-50 text-gray-700"}`}
              >
                {note?.title || "Untitled"}
              </li>
            ))}
          </ul>
        )}
    </li>
  );
}

/**
 * @param {{tree: Array<object>, isDark?: boolean, onToggle?: Function, onTrash?: Function, onReportGlitch?: Function, notesByHierarchyNodeId?: Object<string, Array<object>>}} props
 * @returns {JSX.Element}
 */
export default function HierarchyTree({
  tree = [],
  isDark = true,
  onToggle = null,
  onTrash = null,
  onReportGlitch = null,
  notesByHierarchyNodeId = {},
}) {
  const roots = Array.isArray(tree) ? tree : [];

  return (
    <ul
      role="tree"
      aria-label="Iron Rabbit hierarchy"
      data-testid="hierarchy-tree"
      className="flex min-w-0 flex-col gap-2"
    >
      {roots.map(node => renderNode(node, {
        isDark,
        onToggle,
        onTrash,
        onReportGlitch,
        notesByHierarchyNodeId,
      }))}
    </ul>
  );
}
