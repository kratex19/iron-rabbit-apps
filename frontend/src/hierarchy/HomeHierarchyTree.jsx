import React, { useCallback, useEffect, useRef, useState } from "react";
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

const EMPTY_TREE = Object.freeze([]);
const EMPTY_NOTES = Object.freeze([]);
const LIST_DROP_PREFIX = "__iron_rabbit_hierarchy_list__::";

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
        className: `min-w-0 space-y-2 rounded-md ${isOver ? (isDark ? "bg-indigo-500/10 ring-1 ring-indigo-400/50" : "bg-indigo-50 ring-1 ring-indigo-300") : ""}`,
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
  pendingInsertionAnimation,
  onInsertionAnimationComplete,
  onCaptureInsertionOrigin,
  onSubcategoryCreated,
}) {
  const animationSurfaceRef = useRef(null);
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

  useEffect(() => {
    if (!pendingInsertionAnimation ||
        pendingInsertionAnimation.nodeId !== node.id) return undefined;

    const surface = animationSurfaceRef.current;
    const origin = pendingInsertionAnimation.origin;
    if (!surface || !origin || typeof surface.getBoundingClientRect !== "function") {
      onInsertionAnimationComplete?.(node.id);
      return undefined;
    }

    const reducedMotion = typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || typeof surface.animate !== "function") {
      onInsertionAnimationComplete?.(node.id);
      return undefined;
    }

    const destination = surface.getBoundingClientRect();
    const deltaX = origin.left + origin.width / 2 -
      (destination.left + destination.width / 2);
    const deltaY = origin.top + origin.height / 2 -
      (destination.top + destination.height / 2);

    if (![deltaX, deltaY].every(Number.isFinite)) {
      onInsertionAnimationComplete?.(node.id);
      return undefined;
    }

    let animation;
    try {
      animation = surface.animate(
        [
          { transform: `translate(${deltaX}px, ${deltaY}px)`, opacity: 0.35 },
          { transform: "translate(0, 0)", opacity: 1 },
        ],
        { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" }
      );
    } catch (_error) {
      onInsertionAnimationComplete?.(node.id);
      return undefined;
    }

    const finish = () => onInsertionAnimationComplete?.(node.id);
    animation.onfinish = finish;
    animation.oncancel = finish;
    return () => {
      animation.onfinish = null;
      animation.oncancel = null;
      animation.cancel();
    };
  }, [node.id, pendingInsertionAnimation, onInsertionAnimationComplete]);

  const notes = Array.isArray(node.notes) ? node.notes : [];
  const children = Array.isArray(node.children) ? node.children : [];
  const row = React.createElement(HierarchyRow, {
    node: { ...node, accordion_open: isOpen },
    isDark,
    onToggle: handleToggle,
    onTogglePin: onToggleNodePin,
    onTrash: onTrashNode,
    onReportGlitch,
    onCreateChild: typeof onCreateNode === "function"
      ? (parentId, parentType, buttonElement) => {
          onCaptureInsertionOrigin?.(parentId, buttonElement);
          setEditorState({ mode: "create", parentId, parentType });
          if (parentType === "M" || parentType === "SC") {
            setAccordionOverrides(current => ({ ...current, [parentId]: true }));
            onToggleAccordion?.(parentId, true);
          }
        }
      : null,
    onRename: typeof onRenameNode === "function"
      ? selectedNode => {
          setEditorState({ mode: "rename", node: selectedNode });
          if (selectedNode.type === "M" || selectedNode.type === "SC") {
            setAccordionOverrides(current => ({ ...current, [selectedNode.id]: true }));
            onToggleAccordion?.(selectedNode.id, true);
          }
        }
      : null,
    dragHandleProps: typeof onMoveNode === "function"
      ? { ...attributes, ...listeners }
      : null,
    dragHandleRef: setActivatorNodeRef,
  });

  const isCreatingChildHere = editorState?.mode === "create" &&
    editorState.parentId === node.id;
  const isRenamingHere = editorState?.mode === "rename" &&
    editorState.node?.id === node.id;
  const nodeEditor = isCreatingChildHere || isRenamingHere
    ? React.createElement(HierarchyNodeEditor, {
        key: isRenamingHere
          ? `rename:${editorState.node.id}`
          : `create:${editorState.parentId}:${editorState.parentType}`,
        mode: isRenamingHere ? "rename" : "create",
        node: isRenamingHere ? editorState.node : null,
        parentId: isCreatingChildHere ? editorState.parentId : null,
        parentType: isCreatingChildHere ? editorState.parentType : null,
        isDark,
        onSave: async payload => {
          if (isRenamingHere) {
            await onRenameNode(payload);
          } else {
            const result = await onCreateNode(payload);
            if (payload.type === "SC") {
              onSubcategoryCreated?.(payload.parentId, result);
            }
          }
          setEditorState(null);
        },
        onCancel: () => setEditorState(null),
      })
    : null;

  const showContents = !isAccordion || isOpen;
  const contents = showContents
    ? React.createElement(
        "div",
        {
          className: "min-w-0 space-y-2",
          "data-testid": `home-hierarchy-contents-${node.id}`,
        },
        ...notes.map(note => React.createElement(AccordionNoteItem, {
          key: note.id,
          ...noteItemProps,
          selected: typeof noteItemProps.isNoteSelected === "function"
            ? noteItemProps.isNoteSelected(note.id)
            : noteItemProps.selected,
          note,
          isDark,
        })),
        nodeEditor,
        React.createElement(HierarchySortableList, {
          parentId: node.id,
          nodes: children,
          isDark,
          renderNode: child => renderHomeHierarchyNode({
            node: child,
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
            pendingInsertionAnimation,
            onInsertionAnimationComplete,
            onCaptureInsertionOrigin,
            onSubcategoryCreated,
          }),
        })
      )
    : null;



  return React.createElement(
    "section",
    {
      ref: setNodeRef,
      className: `min-w-0 space-y-2 ${isDragging ? "opacity-40" : ""}`,
      id: `home-hierarchy-node-${node.id}`,
      "data-testid": `home-hierarchy-node-${node.id}`,
      "data-hierarchy-node-id": node.id,
      "data-hierarchy-node-type": node.type,
      style: {
        marginInlineStart: node.depth > 0 ? "1rem" : undefined,
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 20 : "auto",
      },
    },
    React.createElement(
      "div",
      {
        ref: animationSurfaceRef,
        className: "min-w-0 space-y-2",
        "data-testid": `home-hierarchy-animation-surface-${node.id}`,
      },
      row,
      contents
    )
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
  const [insertionOrigin, setInsertionOrigin] = useState(null);
  const [pendingInsertionAnimation, setPendingInsertionAnimation] = useState(null);
  const [moveError, setMoveError] = useState("");
  const [localUncategorizedOpen, setLocalUncategorizedOpen] = useState(true);

  const handleInsertionAnimationComplete = useCallback(nodeId => {
    setPendingInsertionAnimation(current =>
      current?.nodeId === nodeId ? null : current
    );
  }, []);

  const safeTree = Array.isArray(tree) ? tree : null;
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
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor)
  );

  useEffect(() => {
    setAccordionOverrides({});
  }, [tree]);

  useEffect(() => {
    if (!pendingPinnedNodeId || !Array.isArray(tree)) return;
    const path = findNodePath(tree, pendingPinnedNodeId);
    if (!path) {
      onPinnedNodeOpened?.(pendingPinnedNodeId);
      return;
    }

    const accordionAncestors = path
      .slice(0, -1)
      .filter(node => node.type === "M" || node.type === "SC");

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
        if (accordionOverrides[node.id] !== true && node.accordion_open !== true) {
          onToggleAccordion?.(node.id, true);
        }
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

  const handleCaptureInsertionOrigin = (parentId, buttonElement) => {
    const rect = buttonElement?.getBoundingClientRect?.();
    if (!rect) {
      setInsertionOrigin(null);
      return;
    }
    setInsertionOrigin({
      parentId,
      origin: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    });
  };

  const handleSubcategoryCreated = (parentId, result) => {
    const createdNodeId = result?.nodeId || result?.id;
    const origin = insertionOrigin?.parentId === parentId ? insertionOrigin.origin : null;
    if (typeof createdNodeId === "string" && createdNodeId && origin) {
      setPendingInsertionAnimation({ nodeId: createdNodeId, origin });
    }
    setInsertionOrigin(null);
  };

  const renderNode = node => renderHomeHierarchyNode({
    node,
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
    pendingInsertionAnimation,
    onInsertionAnimationComplete: handleInsertionAnimationComplete,
    onCaptureInsertionOrigin: handleCaptureInsertionOrigin,
    onSubcategoryCreated: handleSubcategoryCreated,
  });

  const rootEditor = editorState?.mode === "create" && editorState.parentId == null
    ? React.createElement(HierarchyNodeEditor, {
        key: "create:root",
        mode: "create",
        parentId: null,
        parentType: null,
        isDark,
        onSave: async payload => {
          await onCreateNode(payload);
          setEditorState(null);
        },
        onCancel: () => setEditorState(null),
      })
    : null;

  const treeContent = React.createElement(
    "div",
    {
      className: "min-w-0 space-y-3",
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
      React.Fragment,
      null,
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
