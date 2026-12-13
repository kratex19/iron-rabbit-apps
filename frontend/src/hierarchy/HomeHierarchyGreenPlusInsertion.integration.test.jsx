import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HomeHierarchyIntegration from "./HomeHierarchyIntegration";
import {
  createEmptyHierarchy,
  addHierarchyNode,
} from "./hierarchyModel";
import { createHierarchyDataNode } from "./hierarchyDataTransactions";

jest.mock("@dnd-kit/core", () => {
  const React = jest.requireActual("react");
  return {
    DndContext: ({ children }) => React.createElement("div", null, children),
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

jest.mock("../notes/AccordionNoteItem", () => function MockAccordionNoteItem() {
  return null;
});

function makeSavedHierarchyRecord() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "School Supplies",
    id: "main-school",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: "L",
    name: "Writing",
    parentId: "main-school",
    id: "level-writing",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: "L",
    name: "Pencils",
    parentId: "level-writing",
    id: "level-pencils",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: "L",
    name: "Erasers",
    parentId: "level-pencils",
    id: "level-erasers",
  });

  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: {
      version: 1,
      by_note_id: {},
    },
  };
}

function makeHomeRenderTree() {
  return {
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
        children: [{
          id: "level-pencils",
          type: "L",
          name: "Pencils",
          depth: 2,
          notes: [],
          children: [{
            id: "level-erasers",
            type: "L",
            name: "Erasers",
            depth: 3,
            notes: [],
            children: [],
          }],
        }],
      }],
    }],
    unresolved_notes: [],
    uncategorized_notes: [],
  };
}

describe("Home green-plus Subcategory insertion transaction", () => {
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
  });

  test("routes the selected Level green-plus through the saved-record insertion transaction without moving existing descendants", async () => {
    let savedRecord = makeSavedHierarchyRecord();
    const originalRecord = JSON.parse(JSON.stringify(savedRecord));
    const originalHierarchySnapshot = JSON.stringify(originalRecord.hierarchy);
    const onCreateNode = jest.fn(async (options, expectedSnapshot) => {
      expect(expectedSnapshot).toBe(originalHierarchySnapshot);
      const result = createHierarchyDataNode(savedRecord, options);
      savedRecord = result.hierarchyData;
      return result;
    });

    act(() => root.render(
      <HomeHierarchyIntegration
        renderData={makeHomeRenderTree()}
        hierarchySnapshot={originalRecord}
        onCreateNode={onCreateNode}
      />
    ));

    const plusButton = container.querySelector(
      '[data-testid="hierarchy-create-child-level-writing"]'
    );
    expect(plusButton).not.toBeNull();

    act(() => plusButton.click());

    const editor = container.querySelector(
      '[data-testid="hierarchy-create-editor-level-writing"]'
    );
    expect(editor).not.toBeNull();

    const typeSelect = editor.querySelector('[data-testid="hierarchy-create-type"]');
    act(() => {
      typeSelect.value = "SC";
      typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const nameInput = editor.querySelector('[data-testid="hierarchy-editor-name"]');
    const setInputValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    ).set;

    await act(async () => {
      setInputValue.call(nameInput, "Writing Tools");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onCreateNode).toHaveBeenCalledTimes(1);
    expect(onCreateNode).toHaveBeenCalledWith({
      type: "SC",
      name: "Writing Tools",
      parentId: "level-writing",
    }, originalHierarchySnapshot);

    const hierarchy = savedRecord.hierarchy;
    expect(hierarchy.nodes["level-writing"].children_ids).toEqual([
      expect.any(String),
      "level-pencils",
    ]);

    const insertedId = hierarchy.nodes["level-writing"].children_ids[0];
    expect(hierarchy.nodes[insertedId]).toMatchObject({
      id: insertedId,
      type: "SC",
      name: "Writing Tools",
      parent_id: "level-writing",
      children_ids: [],
      position: 0,
    });

    expect(hierarchy.nodes["level-pencils"]).toMatchObject({
      id: "level-pencils",
      type: "L",
      parent_id: "level-writing",
      children_ids: ["level-erasers"],
      position: 1,
    });
    expect(hierarchy.nodes["level-erasers"]).toMatchObject({
      id: "level-erasers",
      type: "L",
      parent_id: "level-pencils",
      position: 0,
    });
    expect(savedRecord.trash).toEqual([]);
    expect(container.querySelector(
      '[data-testid="hierarchy-create-editor-level-writing"]'
    )).toBeNull();
  });
});
