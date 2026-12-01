import React, { act } from "react";
import { createRoot } from "react-dom/client";
import SavedHierarchyTree from "./SavedHierarchyTree";
import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";

function makeRecord() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "School Supplies",
    id: "main",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.LEVEL,
    name: "Writing",
    parentId: "main",
    id: "writing",
  });
  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: { version: 1, by_note_id: {} },
  };
}

describe("SavedHierarchyTree", () => {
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

  test("persists a Main Category accordion click and renders the reloaded descendants", async () => {
    let record = makeRecord();
    const storage = {
      getHierarchyData: jest.fn(async () => record),
      setSavedHierarchyAccordionState: jest.fn(async (nodeId, isOpen) => {
        record = {
          ...record,
          hierarchy: {
            ...record.hierarchy,
            nodes: {
              ...record.hierarchy.nodes,
              [nodeId]: {
                ...record.hierarchy.nodes[nodeId],
                accordion_open: isOpen,
              },
            },
          },
        };
        return { hierarchyData: record };
      }),
    };

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="writing"]')).toBeNull();

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.setSavedHierarchyAccordionState).toHaveBeenCalledWith("main", true);
    expect(container.querySelector('[data-hierarchy-node-id="writing"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  test("persists a Subcategory accordion click and reveals its own Levels", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN,
      name: "School Supplies",
      id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.SUBCATEGORY,
      name: "Writing",
      parentId: "main",
      id: "writing-sc",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Pens",
      parentId: "writing-sc",
      id: "pens",
    });
    let record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: { version: 1, by_note_id: {} },
    };
    const storage = {
      getHierarchyData: jest.fn(async () => record),
      setSavedHierarchyAccordionState: jest.fn(async (nodeId, isOpen) => {
        record = {
          ...record,
          hierarchy: {
            ...record.hierarchy,
            nodes: {
              ...record.hierarchy.nodes,
              [nodeId]: {
                ...record.hierarchy.nodes[nodeId],
                accordion_open: isOpen,
              },
            },
          },
        };
        return { hierarchyData: record };
      }),
    };

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-hierarchy-node-id="writing-sc"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="pens"]')).toBeNull();

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-writing-sc"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.setSavedHierarchyAccordionState)
      .toHaveBeenNthCalledWith(2, "writing-sc", true);
    expect(container.querySelector('[data-hierarchy-node-id="pens"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  test("reports persistence failure and leaves descendants collapsed", async () => {
    const record = makeRecord();
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
      setSavedHierarchyAccordionState: jest.fn()
        .mockRejectedValue(new Error("Could not save accordion state")),
    };

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
    });

    expect(container.querySelector('[role="alert"]').textContent)
      .toBe("Could not save accordion state");
    expect(container.querySelector('[data-hierarchy-node-id="writing"]')).toBeNull();
  });
});
