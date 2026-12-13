import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HomeHierarchyIntegration from "./HomeHierarchyIntegration";

jest.mock("@dnd-kit/core", () => {
  const React = jest.requireActual("react");
  return {
    DndContext: ({ children, onDragEnd }) => {
      globalThis.__homeHierarchyIntegrationDragEnd = onDragEnd;
      return React.createElement("div", null, children);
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
}) {
  return (
    <div data-testid={`integration-note-${note.id}`}>
      {note.title}
      <button type="button" onClick={() => onEdit?.(note)}>Edit</button>
    </div>
  );
});

describe("HomeHierarchyIntegration", () => {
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
    delete globalThis.__homeHierarchyIntegrationDragEnd;
  });

  test("maps adapter tree and unresolved notes to the permanent-ID renderer", () => {
    const resolvedNote = { id: "note-resolved", title: "Resolved note" };
    const unresolvedNote = { id: "note-unresolved", title: "Needs review" };
    const uncategorizedNote = { id: "note-uncategorized", title: "Loose note" };
    const renderData = {
      tree: [{
        id: "main-work",
        type: "M",
        name: "Work",
        depth: 0,
        accordion_open: true,
        notes: [resolvedNote],
        children: [],
      }],
      pinned_notes: [],
      uncategorized_notes: [uncategorizedNote],
      unresolved_notes: [unresolvedNote],
      resolved_note_ids: ["note-resolved"],
    };

    act(() => root.render(
      <HomeHierarchyIntegration renderData={renderData} />
    ));

    expect(container.querySelector('[data-testid="home-hierarchy-node-main-work"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="integration-note-note-resolved"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-uncategorized"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="integration-note-note-uncategorized"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-unresolved-notes"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="integration-note-note-unresolved"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="integration-note-note-uncategorized"]'))
      .not.toBeNull();
  });

  test("forwards pinned-node navigation into the permanent-ID tree", () => {
    const onToggleAccordion = jest.fn();
    const onPinnedNodeOpened = jest.fn();
    const renderData = {
      tree: [{
        id: "main-pinned",
        type: "M",
        name: "Work",
        depth: 0,
        accordion_open: false,
        notes: [],
        children: [{
          id: "sub-pinned",
          type: "SC",
          name: "Projects",
          depth: 1,
          accordion_open: false,
          notes: [],
          children: [{
            id: "level-pinned",
            type: "L",
            name: "Current",
            depth: 2,
            notes: [],
            children: [],
          }],
        }],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        pendingPinnedNodeId="level-pinned"
        onPinnedNodeOpened={onPinnedNodeOpened}
        onToggleAccordion={onToggleAccordion}
      />
    ));

    expect(container.querySelector('[data-testid="home-hierarchy-node-level-pinned"]'))
      .not.toBeNull();
    expect(onToggleAccordion).toHaveBeenCalledTimes(2);
    expect(onToggleAccordion).toHaveBeenCalledWith("main-pinned", true);
    expect(onToggleAccordion).toHaveBeenCalledWith("sub-pinned", true);
    expect(onPinnedNodeOpened).toHaveBeenCalledWith("level-pinned");
  });

  test.each([
    {
      label: "collapsed Main Category",
      targetId: "main-create-collapsed",
      targetType: "M",
      mainOpen: false,
      targetChildren: [],
    },
    {
      label: "collapsed Subcategory",
      targetId: "sub-create-collapsed",
      targetType: "SC",
      mainOpen: true,
      targetChildren: [{
        id: "level-create-child",
        type: "L",
        name: "Current",
        depth: 2,
        notes: [],
        children: [],
      }],
    },
  ])("expands a $label and places its green-plus editor inside the accordion", ({
    targetId,
    targetType,
    mainOpen,
    targetChildren,
  }) => {
    const onCreateNode = jest.fn().mockResolvedValue({ id: "created-child" });
    const onToggleAccordion = jest.fn();
    const targetNode = {
      id: targetId,
      type: targetType,
      name: targetType === "M" ? "Work" : "Projects",
      depth: targetType === "M" ? 0 : 1,
      accordion_open: false,
      notes: [],
      children: targetChildren,
    };
    const renderData = {
      tree: targetType === "M"
        ? [targetNode]
        : [{
            id: "main-create-parent",
            type: "M",
            name: "Work",
            depth: 0,
            accordion_open: mainOpen,
            notes: [],
            children: [targetNode],
          }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        onCreateNode={onCreateNode}
        onToggleAccordion={onToggleAccordion}
      />
    ));

    const plus = container.querySelector(
      `[data-testid="hierarchy-create-child-${targetId}"]`
    );
    expect(plus).not.toBeNull();

    act(() => plus.click());

    const contents = container.querySelector(
      `[data-testid="home-hierarchy-contents-${targetId}"]`
    );
    const editor = container.querySelector(
      `[data-testid="hierarchy-create-editor-${targetId}"]`
    );
    expect(contents).not.toBeNull();
    expect(editor).not.toBeNull();
    expect(contents.contains(editor)).toBe(true);
    expect(container.querySelector(
      `[data-testid="hierarchy-row-${targetId}"]`
    ).getAttribute("aria-expanded")).toBe("true");
    expect(onToggleAccordion).toHaveBeenCalledWith(targetId, true);
  });

  test("forwards note actions and permanent-ID hierarchy actions unchanged", () => {
    const note = { id: "note-bridge", title: "Bridge note" };
    const callbacks = {
      onEdit: jest.fn(),
      onToggleAccordion: jest.fn(),
      onToggleNodePin: jest.fn(),
      onTrashNode: jest.fn(),
      onReportGlitch: jest.fn(),
    };
    const renderData = {
      tree: [{
        id: "main-bridge",
        type: "M",
        name: "Bridge",
        depth: 0,
        accordion_open: true,
        notes: [note],
        children: [],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        noteItemProps={{ onEdit: callbacks.onEdit }}
        {...callbacks}
      />
    ));

    act(() => {
      container.querySelector('[data-testid="integration-note-note-bridge"] button').click();
      container.querySelector('[data-testid="hierarchy-row-main-bridge"]').click();
      container.querySelector('[data-testid="hierarchy-pin-toggle-main-bridge"]').click();
      container.querySelector('[data-testid="hierarchy-trash-main-bridge"]').click();
      container.querySelector('[data-testid="hierarchy-report-glitch-main-bridge"]').click();
    });

    expect(callbacks.onEdit).toHaveBeenCalledWith(note);
    expect(callbacks.onToggleAccordion).toHaveBeenCalledWith("main-bridge", false);
    expect(callbacks.onToggleNodePin).toHaveBeenCalledWith("main-bridge", true);
    expect(callbacks.onTrashNode).toHaveBeenCalledWith("main-bridge");
    expect(callbacks.onReportGlitch).toHaveBeenCalledWith("main-bridge");
  });

  test("forwards Report a Glitch from a nested descendant using its permanent ID", () => {
    const onReportGlitch = jest.fn();
    const renderData = {
      tree: [{
        id: "main-nested",
        type: "M",
        name: "Work",
        depth: 0,
        accordion_open: true,
        notes: [],
        children: [{
          id: "subcategory-nested",
          type: "SC",
          name: "Projects",
          depth: 1,
          accordion_open: true,
          notes: [],
          children: [{
            id: "level-nested",
            type: "L",
            name: "Current",
            depth: 2,
            notes: [],
            children: [],
          }],
        }],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        onReportGlitch={onReportGlitch}
      />
    ));

    const reportButton = container.querySelector(
      '[data-testid="hierarchy-report-glitch-level-nested"]'
    );
    expect(reportButton).not.toBeNull();

    act(() => reportButton.click());

    expect(onReportGlitch).toHaveBeenCalledTimes(1);
    expect(onReportGlitch).toHaveBeenCalledWith("level-nested");
  });

  test("renders an empty safe tree when render data is omitted or invalid", () => {
    act(() => root.render(<HomeHierarchyIntegration renderData={null} />));

    expect(container.querySelector('[data-testid="home-hierarchy-tree"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-unresolved-notes"]'))
      .toBeNull();
  });
  test("serializes the saved hierarchy portion before forwarding drag moves", () => {
    const onMoveNode = jest.fn().mockResolvedValue(undefined);
    const hierarchy = {
      version: 1,
      root_ids: ["main-a", "main-b"],
      nodes: {
        "main-a": { id: "main-a", type: "M", parent_id: null },
        "main-b": { id: "main-b", type: "M", parent_id: null },
      },
    };
    const hierarchySnapshot = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: { version: 1, by_note_id: {} },
    };
    const renderData = {
      tree: [
        {
          id: "main-a", type: "M", name: "A", depth: 0,
          accordion_open: false, notes: [], children: [],
        },
        {
          id: "main-b", type: "M", name: "B", depth: 0,
          accordion_open: false, notes: [], children: [],
        },
      ],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        hierarchySnapshot={hierarchySnapshot}
        onMoveNode={onMoveNode}
      />
    ));

    act(() => globalThis.__homeHierarchyIntegrationDragEnd({
      active: { id: "main-a" },
      over: { id: "main-b" },
      delta: { y: 10 },
    }));

    expect(onMoveNode).toHaveBeenCalledTimes(1);
    expect(onMoveNode).toHaveBeenCalledWith(
      "main-a",
      null,
      1,
      JSON.stringify(hierarchy)
    );
  });


  test("forwards create and rename saves with the serialized hierarchy snapshot", async () => {
    const hierarchy = {
      version: 1,
      root_ids: ["main-edit"],
      nodes: {
        "main-edit": { id: "main-edit", type: "M", parent_id: null },
      },
    };
    const hierarchySnapshot = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: { version: 1, by_note_id: {} },
    };
    const onCreateNode = jest.fn().mockResolvedValue({ id: "created-id" });
    const onRenameNode = jest.fn().mockResolvedValue({ id: "main-edit" });
    const renderData = {
      tree: [{
        id: "main-edit",
        type: "M",
        name: "Original",
        depth: 0,
        accordion_open: false,
        notes: [],
        children: [],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        hierarchySnapshot={hierarchySnapshot}
        onCreateNode={onCreateNode}
        onRenameNode={onRenameNode}
      />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-create-child-main-edit"]').click());
    const createEditor = container.querySelector('[data-testid="hierarchy-create-editor-main-edit"]');
    const createInput = createEditor.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(createInput, "New Level");
      createInput.dispatchEvent(new Event("input", { bubbles: true }));
      createEditor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledWith(
      { type: "L", name: "New Level", parentId: "main-edit" },
      JSON.stringify(hierarchy)
    );

    act(() => container.querySelector('[data-testid="hierarchy-rename-main-edit"]').click());
    const renameEditor = container.querySelector('[data-testid="hierarchy-rename-editor-main-edit"]');
    const renameInput = renameEditor.querySelector('[data-testid="hierarchy-editor-name"]');
    await act(async () => {
      setter.call(renameInput, "Renamed");
      renameInput.dispatchEvent(new Event("input", { bubbles: true }));
      renameEditor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onRenameNode).toHaveBeenCalledWith(
      "main-edit",
      "Renamed",
      JSON.stringify(hierarchy)
    );
  });


  test("forwards green-plus Subcategory creation under a Level with the saved hierarchy snapshot", async () => {
    const hierarchy = {
      version: 1,
      root_ids: ["main-school"],
      nodes: {
        "main-school": {
          id: "main-school",
          type: "M",
          name: "School Supplies",
          parent_id: null,
          children_ids: ["level-writing"],
        },
        "level-writing": {
          id: "level-writing",
          type: "L",
          name: "Writing",
          parent_id: "main-school",
          children_ids: [],
        },
      },
    };
    const hierarchySnapshot = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: { version: 1, by_note_id: {} },
    };
    const onCreateNode = jest.fn().mockResolvedValue({ nodeId: "writing-tools" });
    const renderData = {
      tree: [{
        id: "main-school",
        type: "M",
        name: "School Supplies",
        depth: 0,
        accordion_open: true,
        notes: [],
        children: [{
          id: "level-writing",
          type: "L",
          name: "Writing",
          depth: 1,
          notes: [],
          children: [],
        }],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        hierarchySnapshot={hierarchySnapshot}
        onCreateNode={onCreateNode}
      />
    ));

    act(() => container.querySelector(
      '[data-testid="hierarchy-create-child-level-writing"]'
    ).click());
    const editor = container.querySelector(
      '[data-testid="hierarchy-create-editor-level-writing"]'
    );
    expect(editor).not.toBeNull();

    const typeSelect = editor.querySelector('[data-testid="hierarchy-create-type"]');
    act(() => {
      typeSelect.value = "SC";
      typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const input = editor.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    ).set;
    await act(async () => {
      setter.call(input, "Writing Tools");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledTimes(1);
    expect(onCreateNode).toHaveBeenCalledWith(
      {
        type: "SC",
        name: "Writing Tools",
        parentId: "level-writing",
      },
      JSON.stringify(hierarchy)
    );
  });

  test("keeps a failed Subcategory save open and allows a successful retry", async () => {
    const onCreateNode = jest.fn()
      .mockRejectedValueOnce(new Error("Temporary save failure"))
      .mockResolvedValueOnce({ nodeId: "writing-tools" });
    const renderData = {
      tree: [{
        id: "main-school",
        type: "M",
        name: "School Supplies",
        depth: 0,
        accordion_open: true,
        notes: [],
        children: [{
          id: "level-writing",
          type: "L",
          name: "Writing",
          depth: 1,
          notes: [],
          children: [],
        }],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        onCreateNode={onCreateNode}
      />
    ));

    act(() => container.querySelector(
      '[data-testid="hierarchy-create-child-level-writing"]'
    ).click());
    const editorSelector = '[data-testid="hierarchy-create-editor-level-writing"]';
    let editor = container.querySelector(editorSelector);
    expect(editor).not.toBeNull();

    const typeSelect = editor.querySelector('[data-testid="hierarchy-create-type"]');
    act(() => {
      typeSelect.value = "SC";
      typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const input = editor.querySelector('[data-testid="hierarchy-editor-name"]');
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    ).set;
    await act(async () => {
      setter.call(input, "Writing Tools");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledTimes(1);
    expect(onCreateNode).toHaveBeenCalledWith({
      type: "SC",
      name: "Writing Tools",
      parentId: "level-writing",
    }, null);
    editor = container.querySelector(editorSelector);
    expect(editor).not.toBeNull();
    expect(editor.querySelector('[data-testid="hierarchy-editor-error"]').textContent)
      .toContain("Temporary save failure");

    await act(async () => {
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledTimes(2);
    expect(container.querySelector(editorSelector)).toBeNull();
  });

  test("shows a recoverable Home hierarchy refresh error with a Retry action", () => {
    const onRetry = jest.fn();
    const renderData = {
      tree: [{
        id: "main-refresh",
        type: "M",
        name: "Work",
        depth: 0,
        accordion_open: true,
        notes: [],
        children: [],
      }],
      unresolved_notes: [],
    };

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={renderData}
        loadError="temporary refresh failure"
        onRetry={onRetry}
      />
    ));

    const alert = container.querySelector('[data-testid="home-hierarchy-load-error"]');
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain("temporary refresh failure");

    const retryButton = alert.querySelector('[data-testid="home-hierarchy-retry"]');
    expect(retryButton).not.toBeNull();
    act(() => retryButton.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

});
