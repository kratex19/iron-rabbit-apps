import React, { useEffect, useState } from "react";
import HierarchyRow from "./HierarchyRow";
import AccordionNoteItem from "../notes/AccordionNoteItem";

const EMPTY_TREE = Object.freeze([]);
const EMPTY_NOTES = Object.freeze([]);

/**
 * Recursively creates a permanent-ID hierarchy node.
 *
 * This is a plain render helper rather than a self-recursive JSX component.
 * The distinction avoids a recursion bug in the app's visual-edit Babel
 * plugin while keeping the rendered hierarchy recursive.
 */
function renderHomeHierarchyNode({
  node,
  isDark,
  noteItemProps,
  accordionOverrides,
  setAccordionOverrides,
  onToggleAccordion,
  onToggleNodePin,
  onTrashNode,
  onReportGlitch,
}) {
  if (!node || typeof node.id !== "string" || !node.id) return null;

  const isAccordion = node.type === "M" || node.type === "SC";
  const hasOverride = Object.prototype.hasOwnProperty.call(
    accordionOverrides,
    node.id
  );
  const isOpen = hasOverride
    ? accordionOverrides[node.id] === true
    : node.accordion_open === true;

  const handleToggle = isAccordion
    ? (nodeId) => {
        const nextOpen = !isOpen;
        setAccordionOverrides(current => ({
          ...current,
          [nodeId]: nextOpen,
        }));
        onToggleAccordion?.(nodeId, nextOpen);
      }
    : null;

  const notes = Array.isArray(node.notes) ? node.notes : [];
  const children = Array.isArray(node.children) ? node.children : [];
  const row = React.createElement(HierarchyRow, {
    node: { ...node, accordion_open: isOpen },
    isDark,
    onToggle: handleToggle,
    onTogglePin: onToggleNodePin,
    onTrash: onTrashNode,
    onReportGlitch,
  });

  const contents = (!isAccordion || isOpen)
    ? React.createElement(
        "div",
        {
          className: "min-w-0 space-y-2",
          "data-testid": `home-hierarchy-contents-${node.id}`,
        },
        ...notes.map(note => React.createElement(AccordionNoteItem, {
          key: note.id,
          ...noteItemProps,
          note,
          isDark,
        })),
        ...children.map(child => renderHomeHierarchyNode({
          node: child,
          isDark,
          noteItemProps,
          accordionOverrides,
          setAccordionOverrides,
          onToggleAccordion,
          onToggleNodePin,
          onTrashNode,
          onReportGlitch,
        }))
      )
    : null;

  return React.createElement(
    "section",
    {
      className: "min-w-0 space-y-2",
      "data-testid": `home-hierarchy-node-${node.id}`,
      "data-hierarchy-node-id": node.id,
      "data-hierarchy-node-type": node.type,
      style: {
        marginInlineStart: node.depth > 0 ? "1rem" : undefined,
      },
    },
    row,
    contents
  );
}

/**
 * Render a permanent-ID Home tree without changing the live Home integration.
 *
 * Unresolved notes remain visible in a separate recovery/review area instead
 * of disappearing when an association is missing, stale, or unreviewed.
 *
 * @param {{tree?: object[], unresolvedNotes?: object[], isDark?: boolean,
 *   noteItemProps?: object, onToggleAccordion?: Function,
 *   onToggleNodePin?: Function, onTrashNode?: Function,
 *   onReportGlitch?: Function}} props
 */
export default function HomeHierarchyTree({
  tree = EMPTY_TREE,
  unresolvedNotes = EMPTY_NOTES,
  isDark = true,
  noteItemProps = {},
  onToggleAccordion = null,
  onToggleNodePin = null,
  onTrashNode = null,
  onReportGlitch = null,
}) {
  const [accordionOverrides, setAccordionOverrides] = useState({});

  useEffect(() => {
    setAccordionOverrides({});
  }, [tree]);

  if (!Array.isArray(tree)) return null;

  const safeUnresolvedNotes = Array.isArray(unresolvedNotes)
    ? unresolvedNotes.filter(note => note && typeof note.id === "string" && note.id)
    : [];

  return React.createElement(
    "div",
    {
      className: "min-w-0 space-y-3",
      "data-testid": "home-hierarchy-tree",
    },
    ...tree.map(node => renderHomeHierarchyNode({
      node,
      isDark,
      noteItemProps,
      accordionOverrides,
      setAccordionOverrides,
      onToggleAccordion,
      onToggleNodePin,
      onTrashNode,
      onReportGlitch,
    })),
    safeUnresolvedNotes.length > 0
      ? React.createElement(
          "section",
          {
            className: "min-w-0 space-y-2",
            "aria-label": "Unassigned / Needs Review notes",
            "data-testid": "home-hierarchy-unresolved-notes",
          },
          React.createElement(
            "h2",
            {
              className: `text-sm font-semibold ${isDark ? "text-slate-200" : "text-gray-800"}`,
            },
            "Unassigned / Needs Review"
          ),
          ...safeUnresolvedNotes.map((note, index) => React.createElement(AccordionNoteItem, {
            key: `${note.id}-${index}`,
            ...noteItemProps,
            note,
            isDark,
          }))
        )
      : null
  );
}
