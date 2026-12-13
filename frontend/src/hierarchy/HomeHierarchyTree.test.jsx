import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HomeHierarchyTree from "./HomeHierarchyTree";
import { useSavedHierarchyRenderData } from "./useSavedHierarchyRenderData";
import { createEmptyHierarchy, addHierarchyNode, HIERARCHY_TYPES as T } from "./hierarchyModel";
import { createHierarchyDataNode } from "./hierarchyDataTransactions";

jest.mock("@dnd-kit/core", () => {
  const React = jest.requireActual("react");
  return {
    DndContext: ({ children, onDragEnd }) => {
      globalThis.__homeHierarchyDragEnd = onDragEnd;
      return React.createElement("div", { "data-testid": "mock-dnd-context" }, children);
    },
    closestCenter: jest.fn(),
    PointerSensor: function PointerSensor() {},
    KeyboardSensor: function KeyboardSensor() {},
    TouchSensor: function TouchSensor() {},
    useSensor: () => ({}),
    useSensors: (...sensors) => sensors,
    useDroppable: () => ({ setNodeRef: jest.fn(), isOver: false }),
  };
});

jest.mock("@dnd-kit/sortable", () => {
  const React = jest.requireActual("react");
  return {
    SortableContext: ({ children }) => React.createElement(React.Fragment, null, children),
    useSortable: () => ({
      attributes: {},
      listeners: {},
      setNodeRef: jest.fn(),
      setActivatorNodeRef: jest.fn(),
      transform: null,
      transition: undefined,
      isDragging: false,
    }),
    verticalListSortingStrategy: jest.fn(),
  };
});

jest.mock("@dnd-kit/utilities", () => ({
  CSS: { Transform: { toString: () => undefined } },
}));

jest.mock("../notes/AccordionNoteItem", () => function MockAccordionNoteItem({
  note,
  onEdit,
  onDelete,
  onShare,
  onFullScreen,
  onTogglePin,
  onToggleSelect,
  onSwipeSelect,
  selectMode,
  selected,
}) {
  return (
    <div data-testid={`mock-note-${note.id}`}>
      {note.title}
      <span data-testid={`mock-note-state-${note.id}`}>
        {selectMode ? "select-mode" : "normal-mode"}:{selected ? "selected" : "not-selected"}
      </span>
      <button type="button" onClick={() => onEdit?.(note)}>Edit note</button>
      <button type="button" onClick={() => onDelete?.(note.id)}>Delete note</button>
      <button type="button" onClick={() => onShare?.(note)}>Share note</button>
      <button type="button" onClick={() => onFullScreen?.(note)}>Full screen</button>
      <button type="button" onClick={() => onTogglePin?.(note.id)}>Toggle pin</button>
      <button type="button" onClick={() => onToggleSelect?.(note.id)}>Toggle select</button>
      <button type="button" onClick={() => onSwipeSelect?.(note.id)}>Swipe select</button>
    </div>
  );
});

function makeTree() {
  return [{
    id: "main-1",
    type: "M",
    name: "Work",
    label: "M",
    depth: 0,
    accordion_open: false,
    notes: [{ id: "note-main", title: "Main note" }],
    children: [{
      id: "sub-1",
      type: "SC",
      name: "Projects",
      label: "SC",
      depth: 1,
      accordion_open: true,
      notes: [{ id: "note-sub", title: "Subcategory note" }],
      children: [{
        id: "level-1",
        type: "L",
        name: "Current",
        label: "L1",
        depth: 2,
        accordion_open: false,
        notes: [{ id: "note-level", title: "Level note" }],
        children: [],
      }],
    }],
  }];
}

describe("isolated permanent-ID Home hierarchy renderer", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete globalThis.__homeHierarchyDragEnd;
  });

  test("renders recursive nodes and existing note tiles when accordion heads open", () => {
    act(() => root.render(<HomeHierarchyTree tree={makeTree()} />));

    expect(container.querySelector('[data-testid="home-hierarchy-node-main-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-note-note-main"]')).toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-node-sub-1"]')).toBeNull();

    act(() => container.querySelector('[data-testid="hierarchy-row-main-1"]').click());

    expect(container.querySelector('[data-testid="mock-note-note-main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-node-sub-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-note-note-sub"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-node-level-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-note-note-level"]')).not.toBeNull();
  });

  test("retains the saved accordion state when a refreshed tree replaces the prior tree", () => {
    const onToggleAccordion = jest.fn();
    const initialTree = makeTree();

    act(() => root.render(
      <HomeHierarchyTree tree={initialTree} onToggleAccordion={onToggleAccordion} />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-row-main-1"]').click());

    expect(container.querySelector('[data-testid="mock-note-note-main"]')).not.toBeNull();
    expect(onToggleAccordion).toHaveBeenCalledWith("main-1", true);

    const refreshedTree = makeTree().map(node => ({
      ...node,
      accordion_open: true,
    }));

    act(() => root.render(
      <HomeHierarchyTree tree={refreshedTree} onToggleAccordion={onToggleAccordion} />
    ));

    expect(container.querySelector('[data-testid="mock-note-note-main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-node-sub-1"]')).not.toBeNull();
  });

  test("persists accordion changes using the permanent node ID", () => {
    const onToggleAccordion = jest.fn();
    act(() => root.render(
      <HomeHierarchyTree tree={makeTree()} onToggleAccordion={onToggleAccordion} />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-row-main-1"]').click());

    expect(onToggleAccordion).toHaveBeenCalledWith("main-1", true);
  });

  test("opens and scrolls to a pinned descendant by permanent ID", () => {
    const onToggleAccordion = jest.fn();
    const onPinnedNodeOpened = jest.fn();
    const tree = makeTree().map(main => ({
      ...main,
      children: main.children.map(subcategory => ({
        ...subcategory,
        accordion_open: false,
      })),
    }));

    act(() => root.render(
      <HomeHierarchyTree
        tree={tree}
        pendingPinnedNodeId="level-1"
        onPinnedNodeOpened={onPinnedNodeOpened}
        onToggleAccordion={onToggleAccordion}
      />
    ));

    expect(container.querySelector('[data-testid="home-hierarchy-node-level-1"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-row-main-1"]').getAttribute("aria-expanded"))
      .toBe("true");
    expect(container.querySelector('[data-testid="hierarchy-row-sub-1"]').getAttribute("aria-expanded"))
      .toBe("true");
    expect(onToggleAccordion).toHaveBeenCalledWith("main-1", true);
    expect(onToggleAccordion).toHaveBeenCalledWith("sub-1", true);
    expect(onPinnedNodeOpened).toHaveBeenCalledWith("level-1");
  });

  test("keeps lower-level descendants visible without an accordion toggle", () => {
    const tree = [{
      id: "level-root",
      type: "L",
      name: "L1",
      depth: 0,
      accordion_open: false,
      notes: [],
      children: [{
        id: "branch-child",
        type: "BR",
        name: "Branch",
        depth: 1,
        accordion_open: false,
        notes: [{ id: "branch-note", title: "Branch note" }],
        children: [],
      }],
    }];

    act(() => root.render(<HomeHierarchyTree tree={tree} />));

    expect(container.querySelector('[data-testid="home-hierarchy-node-branch-child"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-note-branch-note"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-row-level-root"]')).not.toBeNull();
  });

  test("resolves selected state separately for each hierarchy and loose note", () => {
    const isNoteSelected = jest.fn(noteId => noteId === "note-sub" || noteId === "loose-selected");
    const tree = [{
      id: "main-selection",
      type: "M",
      name: "Selection",
      depth: 0,
      accordion_open: true,
      notes: [{ id: "note-main", title: "Unselected main note" }],
      children: [{
        id: "sub-selection",
        type: "SC",
        name: "Selected subcategory",
        depth: 1,
        accordion_open: true,
        notes: [{ id: "note-sub", title: "Selected sub note" }],
        children: [],
      }],
    }];

    act(() => root.render(
      <HomeHierarchyTree
        tree={tree}
        uncategorizedNotes={[
          { id: "loose-selected", title: "Selected loose note" },
          { id: "loose-unselected", title: "Unselected loose note" },
        ]}
        unresolvedNotes={[
          { id: "review-selected", title: "Selected review note" },
        ]}
        noteItemProps={{ selectMode: true, isNoteSelected }}
      />
    ));

    expect(container.querySelector('[data-testid="mock-note-state-note-main"]').textContent)
      .toBe("select-mode:not-selected");
    expect(container.querySelector('[data-testid="mock-note-state-note-sub"]').textContent)
      .toBe("select-mode:selected");
    expect(container.querySelector('[data-testid="mock-note-state-loose-selected"]').textContent)
      .toBe("select-mode:selected");
    expect(container.querySelector('[data-testid="mock-note-state-loose-unselected"]').textContent)
      .toBe("select-mode:not-selected");
    expect(container.querySelector('[data-testid="mock-note-state-review-selected"]').textContent)
      .toBe("select-mode:not-selected");
    expect(isNoteSelected).toHaveBeenCalledWith("note-main");
    expect(isNoteSelected).toHaveBeenCalledWith("note-sub");
    expect(isNoteSelected).toHaveBeenCalledWith("loose-selected");
    expect(isNoteSelected).toHaveBeenCalledWith("loose-unselected");
    expect(isNoteSelected).toHaveBeenCalledWith("review-selected");
  });

  test("renders Uncategorized notes in their own collapsible section", () => {
    const looseNote = { id: "loose-note", title: "Loose tile" };

    act(() => root.render(
      <HomeHierarchyTree
        tree={[]}
        uncategorizedNotes={[looseNote]}
      />
    ));

    const section = container.querySelector(
      '[data-testid="home-hierarchy-uncategorized"]'
    );
    expect(section).not.toBeNull();
    expect(section.getAttribute("aria-label")).toBe("Uncategorized notes");
    expect(section.querySelector('[data-testid="mock-note-loose-note"]'))
      .not.toBeNull();

    act(() => section.querySelector('[data-testid="category-toggle-Uncategorized"]').click());

    expect(container.querySelector('[data-testid="home-hierarchy-uncategorized"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-uncategorized-notes"]'))
      .toBeNull();
  });

  test("supports controlled Uncategorized collapse state and callback", () => {
    const onToggleUncategorized = jest.fn();
    const looseNote = { id: "controlled-loose-note", title: "Controlled loose tile" };

    act(() => root.render(
      <HomeHierarchyTree
        tree={[]}
        uncategorizedNotes={[looseNote]}
        uncategorizedOpen={false}
        onToggleUncategorized={onToggleUncategorized}
      />
    ));

    expect(container.querySelector('[data-testid="home-hierarchy-uncategorized-notes"]'))
      .toBeNull();

    act(() => container.querySelector('[data-testid="category-toggle-Uncategorized"]').click());

    expect(onToggleUncategorized).toHaveBeenCalledTimes(1);
  });

  test("renders unresolved notes in a separate recovery area with existing note actions", () => {
    const onEdit = jest.fn();
    const unresolved = {
      id: "note-unresolved",
      title: "Needs category review",
    };

    act(() => root.render(
      <HomeHierarchyTree
        tree={makeTree()}
        unresolvedNotes={[unresolved]}
        noteItemProps={{ onEdit }}
      />
    ));

    const recoveryArea = container.querySelector(
      '[data-testid="home-hierarchy-unresolved-notes"]'
    );
    expect(recoveryArea).not.toBeNull();
    expect(recoveryArea.getAttribute("aria-label"))
      .toBe("Unassigned / Needs Review notes");
    expect(recoveryArea.textContent).toContain("Unassigned / Needs Review");
    expect(recoveryArea.querySelector('[data-testid="mock-note-note-unresolved"]'))
      .not.toBeNull();

    act(() => recoveryArea.querySelector("button").click());
    expect(onEdit).toHaveBeenCalledWith(unresolved);
    expect(container.querySelector('[data-testid="mock-note-note-main"]')).toBeNull();
  });

  test("does not render an empty unresolved area or invalid unresolved entries", () => {
    act(() => root.render(
      <HomeHierarchyTree
        tree={[]}
        unresolvedNotes={[null, {}, { id: "", title: "Invalid" }]}
      />
    ));

    expect(container.querySelector('[data-testid="home-hierarchy-unresolved-notes"]'))
      .toBeNull();
  });

  test("renders duplicate-ID unresolved notes as separate items without duplicate React keys", () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const unresolved = [
      { id: "duplicate-note", title: "First unresolved record" },
      { id: "duplicate-note", title: "Second unresolved record" },
    ];

    act(() => root.render(
      <HomeHierarchyTree tree={[]} unresolvedNotes={unresolved} />
    ));

    const recoveryArea = container.querySelector(
      '[data-testid="home-hierarchy-unresolved-notes"]'
    );
    expect(recoveryArea.querySelectorAll('[data-testid="mock-note-duplicate-note"]'))
      .toHaveLength(2);
    expect(errorSpy.mock.calls.flat().join(" "))
      .not.toMatch(/same key|unique ["']key["']/i);

    errorSpy.mockRestore();
  });

  test("passes the existing note action callback bundle through unchanged", () => {
    const onEdit = jest.fn();
    act(() => root.render(
      <HomeHierarchyTree
        tree={[{
          id: "main-2",
          type: "M",
          name: "Personal",
          depth: 0,
          accordion_open: true,
          notes: [{ id: "note-2", title: "Existing note" }],
          children: [],
        }]}
        noteItemProps={{ onEdit }}
      />
    ));

    expect(container.querySelector('[data-testid="mock-note-note-2"]')).not.toBeNull();
    expect(onEdit).not.toHaveBeenCalled();
  });

  test("forwards existing note actions and list selection callbacks without remapping them", () => {
    const note = { id: "note-bridge", title: "Bridge note" };
    const callbacks = {
      onEdit: jest.fn(),
      onDelete: jest.fn(),
      onShare: jest.fn(),
      onFullScreen: jest.fn(),
      onTogglePin: jest.fn(),
      onToggleSelect: jest.fn(),
      onSwipeSelect: jest.fn(),
    };

    act(() => root.render(
      <HomeHierarchyTree
        tree={[{
          id: "main-bridge",
          type: "M",
          name: "Bridge",
          depth: 0,
          accordion_open: true,
          notes: [note],
          children: [],
        }]}
        noteItemProps={{
          ...callbacks,
          selectMode: true,
          selected: true,
        }}
      />
    ));

    const renderedNote = container.querySelector('[data-testid="mock-note-note-bridge"]');
    expect(renderedNote).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-note-state-note-bridge"]').textContent)
      .toBe("select-mode:selected");

    act(() => {
      renderedNote.querySelectorAll("button")[0].click();
      renderedNote.querySelectorAll("button")[1].click();
      renderedNote.querySelectorAll("button")[2].click();
      renderedNote.querySelectorAll("button")[3].click();
      renderedNote.querySelectorAll("button")[4].click();
      renderedNote.querySelectorAll("button")[5].click();
      renderedNote.querySelectorAll("button")[6].click();
    });

    expect(callbacks.onEdit).toHaveBeenCalledWith(note);
    expect(callbacks.onDelete).toHaveBeenCalledWith(note.id);
    expect(callbacks.onShare).toHaveBeenCalledWith(note);
    expect(callbacks.onFullScreen).toHaveBeenCalledWith(note);
    expect(callbacks.onTogglePin).toHaveBeenCalledWith(note.id);
    expect(callbacks.onToggleSelect).toHaveBeenCalledWith(note.id);
    expect(callbacks.onSwipeSelect).toHaveBeenCalledWith(note.id);
  });

  test("keeps permanent-ID hierarchy actions separate from legacy note deletion", () => {
    const note = { id: "note-under-node", title: "Keep this note" };
    const onTrashNode = jest.fn();
    const onDelete = jest.fn();
    const onToggleNodePin = jest.fn();
    const onReportGlitch = jest.fn();

    act(() => root.render(
      <HomeHierarchyTree
        tree={[{
          id: "main-permanent-id",
          type: "M",
          name: "Projects",
          depth: 0,
          accordion_open: true,
          notes: [note],
          children: [],
        }]}
        noteItemProps={{ onDelete }}
        onTrashNode={onTrashNode}
        onToggleNodePin={onToggleNodePin}
        onReportGlitch={onReportGlitch}
      />
    ));

    act(() => {
      container.querySelector('[data-testid="hierarchy-trash-main-permanent-id"]').click();
      container.querySelector('[data-testid="hierarchy-pin-toggle-main-permanent-id"]').click();
      container.querySelector('[data-testid="hierarchy-report-glitch-main-permanent-id"]').click();
      container.querySelector('[data-testid="mock-note-note-under-node"] button:nth-of-type(2)').click();
    });

    expect(onTrashNode).toHaveBeenCalledTimes(1);
    expect(onTrashNode).toHaveBeenCalledWith("main-permanent-id");
    expect(onToggleNodePin).toHaveBeenCalledWith("main-permanent-id", true);
    expect(onReportGlitch).toHaveBeenCalledWith("main-permanent-id");
    expect(onDelete).toHaveBeenCalledWith("note-under-node");
    expect(onTrashNode).not.toHaveBeenCalledWith("note-under-node");
    expect(onDelete).not.toHaveBeenCalledWith("main-permanent-id");
  });

  test("returns no tree markup for invalid tree input", () => {
    act(() => root.render(<HomeHierarchyTree tree={null} />));
    expect(container.firstChild).toBeNull();
  });
  test("exposes a dedicated drag handle without making the hierarchy row a drag handle", () => {
    act(() => root.render(
      <HomeHierarchyTree tree={makeTree()} onMoveNode={jest.fn()} />
    ));

    expect(container.querySelector('[data-testid="hierarchy-drag-handle-main-1"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-row-main-1"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-drag-handle-main-1"]')
      .getAttribute("aria-label")).toBe("Move Work");
  });

  test("reports a same-parent reorder using the permanent ID and post-removal position", () => {
    const onMoveNode = jest.fn().mockResolvedValue(undefined);
    const tree = [{
      ...makeTree()[0],
      accordion_open: true,
      children: [
        { id: "level-a", type: "L", name: "First", depth: 1, notes: [], children: [] },
        { id: "level-b", type: "L", name: "Second", depth: 1, notes: [], children: [] },
      ],
    }];

    act(() => root.render(<HomeHierarchyTree tree={tree} onMoveNode={onMoveNode} />));
    act(() => globalThis.__homeHierarchyDragEnd({
      active: { id: "level-a" },
      over: { id: "level-b" },
      delta: { y: 12 },
    }));

    expect(onMoveNode).toHaveBeenCalledWith("level-a", "main-1", 1);
  });

  test("reports a cross-parent drop on the target sibling's parent list", () => {
    const onMoveNode = jest.fn().mockResolvedValue(undefined);
    const tree = [
      {
        id: "main-a", type: "M", name: "A", depth: 0, accordion_open: true,
        notes: [], children: [
          { id: "level-a", type: "L", name: "Move me", depth: 1, notes: [], children: [] },
        ],
      },
      {
        id: "main-b", type: "M", name: "B", depth: 0, accordion_open: true,
        notes: [], children: [
          { id: "level-b", type: "L", name: "Target", depth: 1, notes: [], children: [] },
        ],
      },
    ];

    act(() => root.render(<HomeHierarchyTree tree={tree} onMoveNode={onMoveNode} />));
    act(() => globalThis.__homeHierarchyDragEnd({
      active: { id: "level-a" },
      over: { id: "level-b" },
      delta: { y: -8 },
    }));

    expect(onMoveNode).toHaveBeenCalledWith("level-a", "main-b", 0);
  });

  test("uses the root drop area to append a Main Category", () => {
    const onMoveNode = jest.fn().mockResolvedValue(undefined);
    const tree = [
      { id: "main-a", type: "M", name: "A", depth: 0, accordion_open: false, notes: [], children: [] },
      { id: "main-b", type: "M", name: "B", depth: 0, accordion_open: false, notes: [], children: [] },
    ];

    act(() => root.render(<HomeHierarchyTree tree={tree} onMoveNode={onMoveNode} />));
    act(() => globalThis.__homeHierarchyDragEnd({
      active: { id: "main-a" },
      over: { id: "__iron_rabbit_hierarchy_list__::root" },
      delta: { y: 10 },
    }));

    expect(onMoveNode).toHaveBeenCalledWith("main-a", null, 1);
  });

  test("ignores missing drop targets and self-drops", () => {
    const onMoveNode = jest.fn();
    act(() => root.render(<HomeHierarchyTree tree={makeTree()} onMoveNode={onMoveNode} />));

    act(() => {
      globalThis.__homeHierarchyDragEnd({
        active: { id: "main-1" }, over: null, delta: { y: 0 },
      });
      globalThis.__homeHierarchyDragEnd({
        active: { id: "main-1" }, over: { id: "main-1" }, delta: { y: 0 },
      });
    });

    expect(onMoveNode).not.toHaveBeenCalled();
  });

  test("shows storage rejection feedback without silently retrying the move", async () => {
    const onMoveNode = jest.fn().mockRejectedValue(new Error("STALE_HIERARCHY_SNAPSHOT"));
    const tree = [
      { id: "main-a", type: "M", name: "A", depth: 0, accordion_open: false, notes: [], children: [] },
      { id: "main-b", type: "M", name: "B", depth: 0, accordion_open: false, notes: [], children: [] },
    ];

    act(() => root.render(<HomeHierarchyTree tree={tree} onMoveNode={onMoveNode} />));
    await act(async () => {
      globalThis.__homeHierarchyDragEnd({
        active: { id: "main-a" },
        over: { id: "main-b" },
        delta: { y: 10 },
      });
      await Promise.resolve();
    });

    expect(onMoveNode).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="home-hierarchy-move-error"]').textContent)
      .toBe("STALE_HIERARCHY_SNAPSHOT");
  });


  test("uses the final dragged rectangle to place an item before its target", () => {
    const onMoveNode = jest.fn().mockResolvedValue(undefined);
    const tree = [
      { id: "main-a", type: "M", name: "A", depth: 0, accordion_open: false, notes: [], children: [] },
      { id: "main-b", type: "M", name: "B", depth: 0, accordion_open: false, notes: [], children: [] },
      { id: "main-c", type: "M", name: "C", depth: 0, accordion_open: false, notes: [], children: [] },
    ];

    act(() => root.render(<HomeHierarchyTree tree={tree} onMoveNode={onMoveNode} />));
    act(() => globalThis.__homeHierarchyDragEnd({
      active: {
        id: "main-c",
        rect: { current: { translated: { top: 0, bottom: 40 } } },
      },
      over: { id: "main-b", rect: { top: 50, bottom: 90 } },
      delta: { y: 60 },
    }));

    expect(onMoveNode).toHaveBeenCalledWith("main-c", null, 1);
  });

  test("uses the final dragged rectangle to place an item after its target", () => {
    const onMoveNode = jest.fn().mockResolvedValue(undefined);
    const tree = [
      { id: "main-a", type: "M", name: "A", depth: 0, accordion_open: false, notes: [], children: [] },
      { id: "main-b", type: "M", name: "B", depth: 0, accordion_open: false, notes: [], children: [] },
      { id: "main-c", type: "M", name: "C", depth: 0, accordion_open: false, notes: [], children: [] },
    ];

    act(() => root.render(<HomeHierarchyTree tree={tree} onMoveNode={onMoveNode} />));
    act(() => globalThis.__homeHierarchyDragEnd({
      active: {
        id: "main-c",
        rect: { current: { translated: { top: 100, bottom: 140 } } },
      },
      over: { id: "main-b", rect: { top: 50, bottom: 90 } },
      delta: { y: -60 },
    }));

    expect(onMoveNode).toHaveBeenCalledWith("main-c", null, 2);
  });


  test("creates a Main Category from the root editor and closes after save", async () => {
    const onCreateNode = jest.fn().mockResolvedValue({ id: "new-main-id" });
    act(() => root.render(
      <HomeHierarchyTree tree={[]} onCreateNode={onCreateNode} />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-create-main-category"]').click());
    expect(container.querySelector('[data-testid="hierarchy-create-editor-root"]')).not.toBeNull();
    expect(Array.from(container.querySelector('[data-testid="hierarchy-create-type"]').options)
      .map(option => option.value)).toEqual(["M"]);

    const input = container.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(input, "  Personal  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      container.querySelector('[data-testid="hierarchy-create-editor-root"]')
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledWith({
      type: "M",
      name: "Personal",
      parentId: null,
    });
    expect(container.querySelector('[data-testid="hierarchy-create-editor-root"]')).toBeNull();
  });

  test("opens a child editor inside its expanded accordion and submits its permanent parent ID", async () => {
    const onCreateNode = jest.fn().mockResolvedValue({ id: "new-child-id" });
    const onToggleAccordion = jest.fn();
    act(() => root.render(
      <HomeHierarchyTree
        tree={makeTree()}
        onCreateNode={onCreateNode}
        onToggleAccordion={onToggleAccordion}
      />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-create-child-main-1"]').click());
    const mainContents = container.querySelector('[data-testid="home-hierarchy-contents-main-1"]');
    const mainEditor = container.querySelector('[data-testid="hierarchy-create-editor-main-1"]');
    expect(mainContents).not.toBeNull();
    expect(mainEditor).not.toBeNull();
    expect(mainContents.contains(mainEditor)).toBe(true);
    expect(container.querySelector('[data-testid="hierarchy-row-main-1"]').getAttribute("aria-expanded"))
      .toBe("true");
    expect(onToggleAccordion).toHaveBeenCalledWith("main-1", true);
    expect(Array.from(container.querySelector('[data-testid="hierarchy-create-type"]').options)
      .map(option => option.value)).toEqual(["L", "SC", "BR"]);

    const input = container.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(input, "New Level");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      container.querySelector('[data-testid="hierarchy-create-editor-main-1"]')
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledWith({
      type: "L",
      name: "New Level",
      parentId: "main-1",
    });
    expect(container.querySelector('[data-testid="hierarchy-create-editor-main-1"]')).toBeNull();
  });

  test("Home green-plus submits a Subcategory under the selected Level by permanent ID", async () => {
    const onCreateNode = jest.fn().mockResolvedValue({ id: "new-subcategory-id" });
    const tree = [{
      id: "main-school",
      type: "M",
      name: "School Supplies",
      label: "M",
      depth: 0,
      accordion_open: true,
      notes: [],
      children: [{
        id: "level-writing",
        type: "L",
        name: "Writing",
        label: "L1",
        depth: 1,
        accordion_open: false,
        notes: [],
        children: [{
          id: "level-pencils",
          type: "L",
          name: "Pencils",
          label: "L2",
          depth: 2,
          accordion_open: false,
          notes: [],
          children: [{
            id: "level-yellow",
            type: "L",
            name: "Yellow",
            label: "L3",
            depth: 3,
            accordion_open: false,
            notes: [],
            children: [],
          }],
        }],
      }],
    }];

    act(() => root.render(
      <HomeHierarchyTree tree={tree} onCreateNode={onCreateNode} />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-create-child-level-writing"]').click());
    const editor = container.querySelector('[data-testid="hierarchy-create-editor-level-writing"]');
    expect(editor).not.toBeNull();
    expect(Array.from(editor.querySelector('[data-testid="hierarchy-create-type"]').options)
      .map(option => option.value)).toEqual(["L", "SL", "SC", "BR"]);

    const select = editor.querySelector('[data-testid="hierarchy-create-type"]');
    act(() => {
      select.value = "SC";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const input = editor.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(input, "Writing Tools");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledWith({
      type: "SC",
      name: "Writing Tools",
      parentId: "level-writing",
    });
    expect(container.querySelector('[data-testid="hierarchy-create-editor-level-writing"]')).toBeNull();
  });

  test.each(["onfinish", "oncancel"])(
    "clears pending Subcategory animation after %s",
    async completionEvent => {
    const onCreateNode = jest.fn().mockResolvedValue({ nodeId: "new-subcategory-permanent-id" });
    const tree = [{
      id: "main-animation",
      type: "M",
      name: "School Supplies",
      depth: 0,
      accordion_open: true,
      notes: [],
      children: [{
        id: "level-animation",
        type: "L",
        name: "Writing",
        depth: 1,
        notes: [],
        children: [],
      }],
    }];

    act(() => root.render(
      <HomeHierarchyTree tree={tree} onCreateNode={onCreateNode} />
    ));

    const plus = container.querySelector(
      '[data-testid="hierarchy-create-child-level-animation"]'
    );
    jest.spyOn(plus, "getBoundingClientRect").mockReturnValue({
      left: 20, top: 30, width: 36, height: 36,
    });

    act(() => plus.click());
    const editor = container.querySelector(
      '[data-testid="hierarchy-create-editor-level-animation"]'
    );
    const type = container.querySelector('[data-testid="hierarchy-create-type"]');
    const name = container.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    act(() => {
      type.value = "SC";
      type.dispatchEvent(new Event("change", { bubbles: true }));
      setter.call(name, "Writing Tools");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledWith({
      type: "SC",
      name: "Writing Tools",
      parentId: "level-animation",
    });

    const updatedTree = [{
      ...tree[0],
      children: [{
        ...tree[0].children[0],
        children: [{
          id: "new-subcategory-permanent-id",
          type: "SC",
          name: "Writing Tools",
          depth: 2,
          accordion_open: false,
          notes: [],
          children: [],
        }],
      }],
    }];

    const originalAnimate = Element.prototype.animate;
    const cancel = jest.fn();
    let animationHandle;
    const animate = jest.fn(() => {
      animationHandle = {
        cancel,
        onfinish: null,
        oncancel: null,
      };
      return animationHandle;
    });
    Element.prototype.animate = animate;
    try {
      act(() => root.render(
        <HomeHierarchyTree tree={updatedTree} onCreateNode={onCreateNode} />
      ));
      expect(container.querySelector(
        '[data-testid="home-hierarchy-animation-surface-new-subcategory-permanent-id"]'
      )).not.toBeNull();
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0][0][0]).toEqual({
        transform: "translate(38px, 48px)",
        opacity: 0.35,
      });
      expect(animate.mock.calls[0][1]).toMatchObject({
        duration: 560,
        fill: "both",
      });
      expect(typeof animationHandle[completionEvent]).toBe("function");

      act(() => animationHandle[completionEvent]());

      // Clearing the pending animation runs its effect cleanup, which cancels
      // the finished/cancelled animation and detaches both event handlers.
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(animationHandle.onfinish).toBeNull();
      expect(animationHandle.oncancel).toBeNull();
    } finally {
      Element.prototype.animate = originalAnimate;
    }
  });

  test("skips Subcategory movement when reduced motion is requested", async () => {
    const originalMatchMedia = window.matchMedia;
    const originalAnimate = Element.prototype.animate;
    const animate = jest.fn();
    Element.prototype.animate = animate;
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    const onCreateNode = jest.fn().mockResolvedValue({ nodeId: "reduced-motion-subcategory" });
    const tree = [{
      id: "main-reduced",
      type: "M",
      name: "Work",
      depth: 0,
      accordion_open: true,
      notes: [],
      children: [{
        id: "level-reduced",
        type: "L",
        name: "Tasks",
        depth: 1,
        notes: [],
        children: [],
      }],
    }];

    try {
      act(() => root.render(
        <HomeHierarchyTree tree={tree} onCreateNode={onCreateNode} />
      ));
      const plus = container.querySelector(
        '[data-testid="hierarchy-create-child-level-reduced"]'
      );
      jest.spyOn(plus, "getBoundingClientRect").mockReturnValue({
        left: 10, top: 10, width: 36, height: 36,
      });
      act(() => plus.click());

      const editor = container.querySelector(
        '[data-testid="hierarchy-create-editor-level-reduced"]'
      );
      const type = container.querySelector('[data-testid="hierarchy-create-type"]');
      const name = container.querySelector('[data-testid="hierarchy-editor-name"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      act(() => {
        type.value = "SC";
        type.dispatchEvent(new Event("change", { bubbles: true }));
        setter.call(name, "Reduced Motion");
        name.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });

      expect(onCreateNode).toHaveBeenCalledWith({
        type: "SC",
        name: "Reduced Motion",
        parentId: "level-reduced",
      });

      const updatedTree = [{
        ...tree[0],
        children: [{
          ...tree[0].children[0],
          children: [{
            id: "reduced-motion-subcategory",
            type: "SC",
            name: "Reduced Motion",
            depth: 2,
            notes: [],
            children: [],
          }],
        }],
      }];
      act(() => root.render(
        <HomeHierarchyTree tree={updatedTree} onCreateNode={onCreateNode} />
      ));

      expect(container.querySelector(
        '[data-testid="home-hierarchy-animation-surface-reduced-motion-subcategory"]'
      )).not.toBeNull();
      expect(animate).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = originalMatchMedia;
      Element.prototype.animate = originalAnimate;
    }
  });

  test("expands a collapsed accordion and places its rename editor inside the contents", async () => {
    const onRenameNode = jest.fn().mockRejectedValueOnce(new Error("STALE_HIERARCHY_SNAPSHOT"));
    const onToggleAccordion = jest.fn();
    act(() => root.render(
      <HomeHierarchyTree
        tree={makeTree()}
        onRenameNode={onRenameNode}
        onToggleAccordion={onToggleAccordion}
      />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-rename-main-1"]').click());
    const editor = container.querySelector('[data-testid="hierarchy-rename-editor-main-1"]');
    const mainContents = container.querySelector('[data-testid="home-hierarchy-contents-main-1"]');
    expect(editor).not.toBeNull();
    expect(mainContents).not.toBeNull();
    expect(mainContents.contains(editor)).toBe(true);
    expect(container.querySelector('[data-testid="hierarchy-row-main-1"]').getAttribute("aria-expanded"))
      .toBe("true");
    expect(onToggleAccordion).toHaveBeenCalledWith("main-1", true);

    const input = container.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(input, "Work & Projects");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onRenameNode).toHaveBeenCalledWith({
      nodeId: "main-1",
      name: "Work & Projects",
    });
    expect(container.querySelector('[data-testid="hierarchy-editor-error"]').textContent)
      .toBe("STALE_HIERARCHY_SNAPSHOT");
    expect(container.querySelector('[data-testid="hierarchy-rename-editor-main-1"]')).not.toBeNull();
  });

  test("animates a Subcategory after the real storage save and hook reload complete", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "integration-main",
    });
    hierarchy.nodes["integration-main"].accordion_open = true;
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "integration-main",
      id: "integration-level",
    });
    let savedRecord = {
      version: 1,
      hierarchy,
      trash: [],
    };

    const storage = {
      getHierarchyData: jest.fn().mockImplementation(async () => savedRecord),
      createSavedHierarchyNode: jest.fn().mockImplementation(async options => {
        const result = createHierarchyDataNode(savedRecord, options);
        savedRecord = result.hierarchyData;
        return result;
      }),
    };

    let current;
    function HookBackedHierarchy() {
      current = useSavedHierarchyRenderData(storage);
      return (
        <HomeHierarchyTree
          tree={current.renderTree}
          onCreateNode={current.createNode}
        />
      );
    }

    const originalAnimate = Element.prototype.animate;
    const animate = jest.fn(() => ({
      cancel: jest.fn(),
      onfinish: null,
      oncancel: null,
    }));
    Element.prototype.animate = animate;

    try {
      await act(async () => {
        root.render(<HookBackedHierarchy />);
        await Promise.resolve();
      });

      expect(current.renderTree[0].children[0]).toMatchObject({
        id: "integration-level",
        type: "L",
        name: "Writing",
      });

      const plus = container.querySelector(
        '[data-testid="hierarchy-create-child-integration-level"]'
      );
      jest.spyOn(plus, "getBoundingClientRect").mockReturnValue({
        left: 20, top: 30, width: 36, height: 36,
      });

      act(() => plus.click());

      const editor = container.querySelector(
        '[data-testid="hierarchy-create-editor-integration-level"]'
      );
      const type = container.querySelector('[data-testid="hierarchy-create-type"]');
      const name = container.querySelector('[data-testid="hierarchy-editor-name"]');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      ).set;
      act(() => {
        type.value = "SC";
        type.dispatchEvent(new Event("change", { bubbles: true }));
        setter.call(name, "Writing Tools");
        name.dispatchEvent(new Event("input", { bubbles: true }));
      });

      await act(async () => {
        editor.dispatchEvent(new Event("submit", {
          bubbles: true,
          cancelable: true,
        }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(storage.createSavedHierarchyNode.mock.calls[0][0]).toEqual({
        type: "SC",
        name: "Writing Tools",
        parentId: "integration-level",
      });
      expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
      expect(current.renderTree[0].children[0].children[0]).toMatchObject({
        id: expect.any(String),
        type: "SC",
        name: "Writing Tools",
      });
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0][0][0]).toEqual({
        transform: "translate(38px, 48px)",
        opacity: 0.35,
      });
    } finally {
      Element.prototype.animate = originalAnimate;
    }
  });

});
