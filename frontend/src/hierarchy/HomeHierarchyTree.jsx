import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  TouchSensor,
  useSensor,
  useSensors,
  useDroppable,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import HierarchyRow from "./HierarchyRow";
import HierarchyNodeEditor from "./HierarchyNodeEditor";
import AccordionNoteItem from "../notes/AccordionNoteItem";
import CategoryHeader from "../notes/CategoryHeader";
import AccordionBody from "../components/AccordionBody";
import { createHierarchyScrollStabilizer } from "./hierarchyScrollStabilizer";

const EMPTY_TREE = Object.freeze([]);
const EMPTY_NOTES = Object.freeze([]);
const LIST_DROP_PREFIX = "__iron_rabbit_hierarchy_list__::";

// Count each saved hierarchy node once, independently of accordion visibility.
export function buildHierarchyDescendantCounts(tree) {
  const counts = new Map();
  const isNode = node => node && typeof node.id === "string" && node.id;
  const roots = Array.isArray(tree) ? tree.filter(isNode) : [];
  const stack = roots.map(node => [node, false]);
  while (stack.length) {
    const [node, visited] = stack.pop();
    const children = Array.isArray(node.children) ? node.children.filter(isNode) : [];
    if (visited) {
      counts.set(node.id, children.reduce(
        (total, child) => total + 1 + (counts.get(child.id) || 0), 0
      ));
    } else {
      stack.push([node, true]);
      children.forEach(child => stack.push([child, false]));
    }
  }
  return counts;
}

function getListDropId(parentId) {
  return `${LIST_DROP_PREFIX}${parentId == null ? "root" : parentId}`;
}

function renderHomeHierarchyNode(props) {
  if (!props.node || typeof props.node.id !== "string" || !props.node.id) return null;
  return React.createElement(SortableHomeHierarchyNode, props);
}

function HierarchySortableList({
  parentId,
  nodes,
  renderNode,
  isDark,
}) {
  const safeNodes = Array.isArray(nodes) ? nodes : [];
  const ids = safeNodes
    .filter(node => node && typeof node.id === "string" && node.id)
    .map(node => node.id);
  const { setNodeRef, isOver } = useDroppable({
    id: getListDropId(parentId),
    data: { parentId: parentId ?? null },
  });

  return React.createElement(
    SortableContext,
    { items: ids, strategy: verticalListSortingStrategy },
    React.createElement(
      "div",
      {
        ref: setNodeRef,
        className: `min-w-0 space-y-1 rounded-md ${isOver ? (isDark ? "bg-indigo-500/10 ring-1 ring-indigo-400/50" : "bg-indigo-50 ring-1 ring-indigo-300") : ""}`,
        "data-testid": parentId == null
          ? "home-hierarchy-root-dropzone"
          : `home-hierarchy-children-dropzone-${parentId}`,
        "aria-label": parentId == null
          ? "Main Category drop area"
          : "Child hierarchy drop area",
        style: safeNodes.length === 0 ? { minHeight: "0.75rem" } : undefined,
      },
      ...safeNodes.map(node => renderNode(node))
    )
  );
}

function SortableHomeHierarchyNode({
  node,
  descendantCounts,
  isDark,
  noteItemProps,
  accordionOverrides,
  setAccordionOverrides,
  onToggleAccordion,
  onToggleNodePin,
  onTrashNode,
  onReportGlitch,
  onMoveNode,
  onMoveError,
  editorState,
  setEditorState,
  onCreateNode,
  onRenameNode,
  newHierarchyNodeId,
  setNewHierarchyNodeId,
  ancestorClosing = false,
  onBeforeCollapse,
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: node.id,
    disabled: typeof onMoveNode !== "function",
  });

  const isAccordion = ["M", "SC", "Sc", "L", "SL", "BR"].includes(node.type);
  const hasOverride = Object.prototype.hasOwnProperty.call(
    accordionOverrides,
    node.id
  );
  const isOpen = hasOverride
    ? accordionOverrides[node.id] === true
    : node.accordion_open === true;

  // Persist the requested state immediately, but retain the last visible
  // state of descendants while their ancestor slides shut. Otherwise every
  // nested height would shrink simultaneously and rush the parent's slide.
  const requestedOpen = !isAccordion || isOpen;
  const lastVisibleOpen = useRef(requestedOpen);
  const showContents = ancestorClosing ? lastVisibleOpen.current : requestedOpen;
  const [retainContents, setRetainContents] = useState(showContents);
  const handleCloseComplete = useCallback(() => setRetainContents(false), []);

  useLayoutEffect(() => {
    if (!ancestorClosing) lastVisibleOpen.current = requestedOpen;
    if (showContents) setRetainContents(true);
  }, [ancestorClosing, requestedOpen, showContents]);

  const collectSubtreeIds = (item, includeSelf = true) => {
    const ids = includeSelf ? [item.id] : [];
    (Array.isArray(item.children) ? item.children : []).forEach(child => {
      ids.push(...collectSubtreeIds(child, true));
    });
    return ids;
  };

  const handleToggle = isAccordion
    ? (nodeId) => {
        const nextOpen = !isOpen;
        if (!nextOpen) onBeforeCollapse?.();
        const subtreeIds = collectSubtreeIds(node);
        setAccordionOverrides(current => {
          const next = { ...current };
          subtreeIds.forEach(id => {
            next[id] = nextOpen;
          });
          return next;
        });
        subtreeIds.forEach(id => onToggleAccordion?.(id, nextOpen));
      }
    : null;

  const notes = Array.isArray(node.notes) ? node.notes : [];
  const children = Array.isArray(node.children) ? node.children : [];
  const row = React.createElement(HierarchyRow, {
    node: {
      ...node,
      accordion_open: showContents,
      hierarchy_new_glow: newHierarchyNodeId === node.id,
    },
    descendantCount: descendantCounts.get(node.id) ?? 0,
    isDark,
    onToggle: handleToggle,
    onTogglePin: onToggleNodePin,
    onTrash: onTrashNode,
    onReportGlitch,
    onCreateChild: typeof onCreateNode === "function"
      ? (parentId, parentType, childType) => setEditorState({
          mode: "create",
          parentId,
          parentType,
          childType,
        })
      : null,
    onRename: typeof onRenameNode === "function"
      ? selectedNode => setEditorState({ mode: "rename", node: selectedNode })
      : null,
    dragHandleProps: typeof onMoveNode === "function"
      ? { ...attributes, ...listeners }
      : null,
    dragHandleRef: setActivatorNodeRef,
  });

  const contents = React.createElement(
    "div",
    {
      className: "min-w-0",
      "data-testid": `home-hierarchy-contents-${node.id}`,
      "aria-hidden": showContents ? undefined : "true",
      inert: !showContents,
    },
    React.createElement(
      AccordionBody,
      { open: showContents, onCloseComplete: handleCloseComplete },
      showContents || retainContents
        ? React.createElement(
          "div",
          { className: "min-w-0 space-y-1" },
          ...notes.map(note => React.createElement(AccordionNoteItem, {
            key: note.id,
            ...noteItemProps,
            selected: typeof noteItemProps.isNoteSelected === "function"
              ? noteItemProps.isNoteSelected(note.id)
              : noteItemProps.selected,
            note,
            isDark,
          })),
          React.createElement(HierarchySortableList, {
            parentId: node.id,
            nodes: children,
            isDark,
            renderNode: child => renderHomeHierarchyNode({
              node: child,
              descendantCounts,
              isDark,
              noteItemProps,
              accordionOverrides,
              setAccordionOverrides,
              onToggleAccordion,
              onToggleNodePin,
              onTrashNode,
              onReportGlitch,
              onMoveNode,
              onMoveError,
              editorState,
              setEditorState,
              onCreateNode,
              onRenameNode,
              newHierarchyNodeId,
              setNewHierarchyNodeId,
              ancestorClosing: ancestorClosing || !showContents,
              onBeforeCollapse,
            }),
          })
        )
        : null
    )
  );

  const isCreatingChildHere = editorState?.mode === "create" &&
    editorState.parentId === node.id;
  const isRenamingHere = editorState?.mode === "rename" &&
    editorState.node?.id === node.id;
  const nodeEditor = isCreatingChildHere || isRenamingHere
    ? React.createElement(HierarchyNodeEditor, {
        key: isRenamingHere
          ? `rename:${editorState.node.id}`
          : `create:${editorState.parentId}:${editorState.parentType}:${editorState.childType || ""}`,
        mode: isRenamingHere ? "rename" : "create",
        node: isRenamingHere ? editorState.node : null,
        parentId: isCreatingChildHere ? editorState.parentId : null,
        parentType: isCreatingChildHere ? editorState.parentType : null,
        desiredType: isCreatingChildHere ? editorState.childType : null,
        isDark,
        onSave: async payload => {
          if (isRenamingHere) {
            await onRenameNode(payload);
          } else {
            const result = await onCreateNode(payload);
            setNewHierarchyNodeId(result?.nodeId || null);
          }
          setEditorState(null);
        },
        onCancel: () => setEditorState(null),
      })
    : null;

  return React.createElement(
    "section",
    {
      ref: setNodeRef,
      className: `min-w-0 space-y-1 ${isDragging ? "opacity-40" : ""}`,
      id: `home-hierarchy-node-${node.id}`,
      "data-testid": `home-hierarchy-node-${node.id}`,
      "data-hierarchy-node-id": node.id,
      "data-hierarchy-node-type": node.type,
      style: {
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 20 : "auto",
      },
    },
    row,
    nodeEditor,
    contents
  );
}

function collectNodePositions(nodes, parentId = null, result = new Map()) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!node || typeof node.id !== "string" || !node.id) return;
    result.set(node.id, { parentId, index });
    collectNodePositions(node.children, node.id, result);
  });
  return result;
}

function isDraggedBelowTarget({ activeRect, overRect, deltaY }) {
  const activeTop = Number(activeRect?.top);
  const activeBottom = Number(activeRect?.bottom);
  const targetTop = Number(overRect?.top);
  const targetBottom = Number(overRect?.bottom);
  const hasRectangles = [
    activeTop,
    activeBottom,
    targetTop,
    targetBottom,
  ].every(Number.isFinite);

  if (hasRectangles) {
    const activeCenter = (activeTop + activeBottom) / 2;
    const targetCenter = (targetTop + targetBottom) / 2;
    if (activeCenter !== targetCenter) return activeCenter > targetCenter;
  }

  // Keep compatibility with keyboard or synthetic drag events that do not
  // provide translated rectangles.
  return Number(deltaY) > 0;
}

function resolveDropPosition({
  activeId,
  overId,
  deltaY,
  activeRect,
  overRect,
  positions,
  tree,
}) {
  const active = positions.get(activeId);
  if (!active) return null;

  if (overId.startsWith(LIST_DROP_PREFIX)) {
    const encodedParent = overId.slice(LIST_DROP_PREFIX.length);
    const parentId = encodedParent === "root" ? null : encodedParent;
    const siblings = parentId == null
      ? tree
      : findNode(tree, parentId)?.children;
    if (!Array.isArray(siblings)) return null;
    const position = siblings.length -
      (active.parentId === parentId && active.index < siblings.length ? 1 : 0);
    return { parentId, position: Math.max(0, position) };
  }

  const target = positions.get(overId);
  if (!target || activeId === overId) return null;
  const insertAfter = isDraggedBelowTarget({ activeRect, overRect, deltaY });
  let position = target.index + (insertAfter ? 1 : 0);
  if (active.parentId === target.parentId && active.index < target.index) {
    position -= 1;
  }
  return { parentId: target.parentId, position: Math.max(0, position) };
}

function findNode(nodes, id) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.id === id) return node;
    const found = findNode(node?.children, id);
    if (found) return found;
  }
  return null;
}

function findNodePath(nodes, id, ancestors = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node.id !== "string") continue;
    const path = [...ancestors, node];
    if (node.id === id) return path;
    const found = findNodePath(node.children, id, path);
    if (found) return found;
  }
  return null;
}

/**
 * Render the permanent-ID Home tree. Dragging is enabled only when the
 * parent supplies the storage-backed onMoveNode callback. The renderer
 * computes a destination intent; storage remains authoritative for
 * compatibility, cycle checks, ordering, and persistence.
 */
export default function HomeHierarchyTree({
  tree = EMPTY_TREE,
  unresolvedNotes = EMPTY_NOTES,
  uncategorizedNotes = EMPTY_NOTES,
  uncategorizedOpen: controlledUncategorizedOpen = null,
  onToggleUncategorized = null,
  isDark = true,
  noteItemProps = {},
  onToggleAccordion = null,
  onToggleNodePin = null,
  onTrashNode = null,
  onReportGlitch = null,
  onMoveNode = null,
  onMoveError = null,
  onCreateNode = null,
  onRenameNode = null,
  pendingPinnedNodeId = null,
  onPinnedNodeOpened = null,
}) {
  const [accordionOverrides, setAccordionOverrides] = useState({});
  const [editorState, setEditorState] = useState(null);
  const [moveError, setMoveError] = useState("");
  const [localUncategorizedOpen, setLocalUncategorizedOpen] = useState(true);
  const [newHierarchyNodeId, setNewHierarchyNodeId] = useState(null);
  const scrollStabilizerRef = useRef(null);
  const setScrollFloorElement = useCallback(element => {
    scrollStabilizerRef.current?.dispose();
    scrollStabilizerRef.current = element ? createHierarchyScrollStabilizer(element) : null;
  }, []);
  const stabilizeBeforeCollapse = useCallback(() => {
    scrollStabilizerRef.current?.reserve();
  }, []);

  const safeTree = Array.isArray(tree) ? tree : null;
  const descendantCounts = useMemo(() => buildHierarchyDescendantCounts(safeTree), [safeTree]);
  const safeUnresolvedNotes = Array.isArray(unresolvedNotes)
    ? unresolvedNotes.filter(note => note && typeof note.id === "string" && note.id)
    : [];
  const safeUncategorizedNotes = Array.isArray(uncategorizedNotes)
    ? uncategorizedNotes.filter(note => note && typeof note.id === "string" && note.id)
    : [];
  const isUncategorizedOpen = typeof controlledUncategorizedOpen === "boolean"
    ? controlledUncategorizedOpen
    : localUncategorizedOpen;
  const handleToggleUncategorized = () => {
    if (typeof controlledUncategorizedOpen !== "boolean") {
      setLocalUncategorizedOpen(current => !current);
    }
    onToggleUncategorized?.();
  };
  useEffect(() => {
    if (!newHierarchyNodeId) return undefined;
    const timeoutId = window.setTimeout(
      () => setNewHierarchyNodeId(null),
      3000
    );
    return () => window.clearTimeout(timeoutId);
  }, [newHierarchyNodeId]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor)
  );

  useEffect(() => {
    if (!pendingPinnedNodeId || !Array.isArray(tree)) return;
    const path = findNodePath(tree, pendingPinnedNodeId);
    if (!path) {
      onPinnedNodeOpened?.(pendingPinnedNodeId);
      return;
    }

    const accordionTypes = ["M", "SC", "Sc", "L", "SL", "BR"];
    const accordionAncestors = path
      .slice(0, -1)
      .filter(node => accordionTypes.includes(node.type));

    if (accordionAncestors.length > 0) {
      setAccordionOverrides(current => {
        if (accordionAncestors.every(node => current[node.id] === true)) {
          return current;
        }
        return {
          ...current,
          ...Object.fromEntries(accordionAncestors.map(node => [node.id, true])),
        };
      });

      for (const node of accordionAncestors) {
        onToggleAccordion?.(node.id, true);
      }
    }
  }, [pendingPinnedNodeId, tree, accordionOverrides, onToggleAccordion, onPinnedNodeOpened]);

  useEffect(() => {
    if (!pendingPinnedNodeId || typeof document === "undefined") return;
    const target = document.getElementById(`home-hierarchy-node-${pendingPinnedNodeId}`);
    if (!target) return;

    target.scrollIntoView?.({ behavior: "smooth", block: "center" });
    onPinnedNodeOpened?.(pendingPinnedNodeId);
  }, [pendingPinnedNodeId, accordionOverrides, tree, onPinnedNodeOpened]);

  if (!safeTree) return null;

  const handleDragEnd = event => {
    const activeId = String(event?.active?.id ?? "");
    const overId = String(event?.over?.id ?? "");
    if (!activeId || !overId || activeId === overId ||
        typeof onMoveNode !== "function") return;

    const positions = collectNodePositions(safeTree);
    const destination = resolveDropPosition({
      activeId,
      overId,
      deltaY: event?.delta?.y,
      activeRect: event?.active?.rect?.current?.translated,
      overRect: event?.over?.rect,
      positions,
      tree: safeTree,
    });
    if (!destination) return;

    setMoveError("");
    try {
      Promise.resolve(
        onMoveNode(activeId, destination.parentId, destination.position)
      ).catch(error => {
        const message = error?.message || "The hierarchy item could not be moved.";
        setMoveError(message);
        onMoveError?.(error, activeId, destination.parentId, destination.position);
      });
    } catch (error) {
      const message = error?.message || "The hierarchy item could not be moved.";
      setMoveError(message);
      onMoveError?.(error, activeId, destination.parentId, destination.position);
    }
  };

  const renderNode = node => renderHomeHierarchyNode({
    node,
    descendantCounts,
    isDark,
    noteItemProps,
    accordionOverrides,
    setAccordionOverrides,
    onToggleAccordion,
    onToggleNodePin,
    onTrashNode,
    onReportGlitch,
    onMoveNode,
    onMoveError,
    editorState,
    setEditorState,
    onCreateNode,
    onRenameNode,
    newHierarchyNodeId,
    setNewHierarchyNodeId,
    onBeforeCollapse: stabilizeBeforeCollapse,
  });

  const rootEditor = editorState?.mode === "create" && editorState.parentId == null
    ? React.createElement(HierarchyNodeEditor, {
        key: "create:root",
        mode: "create",
        parentId: null,
        parentType: null,
        isDark,
        onSave: async payload => {
          const result = await onCreateNode(payload);
          setNewHierarchyNodeId(result?.nodeId || null);
          setEditorState(null);
        },
        onCancel: () => setEditorState(null),
      })
    : null;

  const treeContent = React.createElement(
    "div",
    {
      className: "min-w-0 space-y-1",
      "data-testid": "home-hierarchy-tree",
    },
    typeof onCreateNode === "function"
      ? React.createElement(
          "div",
          { className: "flex flex-wrap items-center gap-2" },
          React.createElement(
            "button",
            {
              type: "button",
              className: "inline-flex min-h-9 items-center gap-2 rounded-lg border border-indigo-400/40 px-3 py-2 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/10",
              onClick: () => setEditorState({ mode: "create", parentId: null, parentType: null }),
              "data-testid": "hierarchy-create-main-category",
            },
            React.createElement("span", { "aria-hidden": "true" }, "+"),
            "Main Category"
          ),
          rootEditor
        )
      : null,
    React.createElement(HierarchySortableList, {
      parentId: null,
      nodes: safeTree,
      isDark,
      renderNode,
    }),
    safeUncategorizedNotes.length > 0
      ? React.createElement(
          "section",
          {
            className: `rounded-lg border p-1 mt-2 ${isDark ? "border-white/10" : "border-gray-200"}`,
            "data-testid": "home-hierarchy-uncategorized",
            "aria-label": "Uncategorized notes",
          },
          React.createElement(
            "div",
            { className: "px-1 pt-1 pb-1" },
            React.createElement(CategoryHeader, {
              title: "Uncategorized",
              notes: safeUncategorizedNotes,
              isDark,
              onToggle: handleToggleUncategorized,
              isOpen: isUncategorizedOpen,
            })
          ),
          isUncategorizedOpen
            ? React.createElement(
                "div",
                { "data-testid": "home-hierarchy-uncategorized-notes" },
                ...safeUncategorizedNotes.map((note, index) =>
                  React.createElement(AccordionNoteItem, {
                    key: `${note.id}-uncategorized-${index}`,
                    ...noteItemProps,
                    selected: typeof noteItemProps.isNoteSelected === "function"
                      ? noteItemProps.isNoteSelected(note.id)
                      : noteItemProps.selected,
                    note,
                    isDark,
                  })
                )
              )
            : null
        )
      : null,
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
            selected: typeof noteItemProps.isNoteSelected === "function"
              ? noteItemProps.isNoteSelected(note.id)
              : noteItemProps.selected,
            note,
            isDark,
          }))
        )
      : null
  );

  return React.createElement(
    DndContext,
    {
      sensors,
      collisionDetection: closestCenter,
      onDragStart: () => setMoveError(""),
      onDragEnd: handleDragEnd,
    },
    React.createElement(
      "div",
      { ref: setScrollFloorElement, className: "min-w-0", "data-testid": "home-hierarchy-scroll-floor" },
      treeContent,
      moveError
        ? React.createElement(
            "div",
            {
              role: "alert",
              className: `rounded-md border px-3 py-2 text-sm ${isDark ? "border-red-400/40 bg-red-500/10 text-red-200" : "border-red-300 bg-red-50 text-red-800"}`,
              "data-testid": "home-hierarchy-move-error",
            },
            moveError
          )
        : null
    )
  );
}
