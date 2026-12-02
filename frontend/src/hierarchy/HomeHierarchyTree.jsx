import React, { useEffect, useState } from "react";
import HierarchyRow from "./HierarchyRow";
import AccordionNoteItem from "../notes/AccordionNoteItem";

/**
 * Isolated recursive Home renderer for the permanent-ID hierarchy.
 *
 * This component intentionally does not load data, infer destinations from
 * category names, perform drag-and-drop, or connect itself to NotesApp.
 * Existing note tiles are reused unchanged; callers provide their existing
 * note action callbacks through noteItemProps.
 */
function HomeHierarchyNode({
  node,
  isDark = true,
  noteItemProps = {},
  onToggleAccordion = null,
  onToggleNodePin = null,
  onTrashNode = null,
  onReportGlitch = null,
}) {
  const isAccordion = node?.type === "M" || node?.type === "SC";
  const [isOpen, setIsOpen] = useState(node?.accordion_open === true);

  useEffect(() => {
    setIsOpen(node?.accordion_open === true);
  }, [node?.accordion_open]);

  if (!node || typeof node.id !== "string" || !node.id) return null;

  const handleToggle = isAccordion
    ? (nodeId) => {
        const nextOpen = !isOpen;
        setIsOpen(nextOpen);
        onToggleAccordion?.(nodeId, nextOpen);
      }
    : null;

  const showContents = !isAccordion || isOpen;
  const children = Array.isArray(node.children) ? node.children : [];
  const notes = Array.isArray(node.notes) ? node.notes : [];

  return (
    <section
      className="min-w-0 space-y-2"
      data-testid={`home-hierarchy-node-${node.id}`}
      data-hierarchy-node-id={node.id}
      data-hierarchy-node-type={node.type}
      style={{ marginInlineStart: node.depth > 0 ? `${node.depth}rem` : undefined }}
    >
      <HierarchyRow
        node={{ ...node, accordion_open: isOpen }}
        isDark={isDark}
        onToggle={handleToggle}
        onTogglePin={onToggleNodePin}
        onTrash={onTrashNode}
        onReportGlitch={onReportGlitch}
      />

      {showContents && (
        <div
          className="min-w-0 space-y-2"
          data-testid={`home-hierarchy-contents-${node.id}`}
        >
          {notes.map((note) => (
            <AccordionNoteItem
              key={note.id}
              {...noteItemProps}
              note={note}
              isDark={isDark}
            />
          ))}

          {children.map((child) => (
            <HomeHierarchyNode
              key={child.id}
              node={child}
              isDark={isDark}
              noteItemProps={noteItemProps}
              onToggleAccordion={onToggleAccordion}
              onToggleNodePin={onToggleNodePin}
              onTrashNode={onTrashNode}
              onReportGlitch={onReportGlitch}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Render a permanent-ID Home tree without changing the live Home integration.
 *
 * @param {{tree?: object[], isDark?: boolean, noteItemProps?: object,
 *   onToggleAccordion?: Function, onToggleNodePin?: Function,
 *   onTrashNode?: Function, onReportGlitch?: Function}} props
 */
export default function HomeHierarchyTree({
  tree = [],
  isDark = true,
  noteItemProps = {},
  onToggleAccordion = null,
  onToggleNodePin = null,
  onTrashNode = null,
  onReportGlitch = null,
}) {
  if (!Array.isArray(tree)) return null;

  return (
    <div className="min-w-0 space-y-3" data-testid="home-hierarchy-tree">
      {tree.map((node) => (
        <HomeHierarchyNode
          key={node.id}
          node={node}
          isDark={isDark}
          noteItemProps={noteItemProps}
          onToggleAccordion={onToggleAccordion}
          onToggleNodePin={onToggleNodePin}
          onTrashNode={onTrashNode}
          onReportGlitch={onReportGlitch}
        />
      ))}
    </div>
  );
}
