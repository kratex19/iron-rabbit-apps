import React, { act } from "react";
import { createRoot } from "react-dom/client";
import SavedHierarchyTree from "./SavedHierarchyTree";
import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
} from "./hierarchyModel";
import {
  trashHierarchyDataNode,
  restoreHierarchyDataTrashEntry,
  moveHierarchyDataNode,
} from "./hierarchyDataTransactions";

function makeTransactionalStorage(initialRecord, overrides = {}) {
  let record = initialRecord;
  return {
    getHierarchyData: jest.fn(async () => record),
    trashSavedHierarchyNode: jest.fn(async (nodeId) => {
      const result = trashHierarchyDataNode(record, nodeId);
      record = result.hierarchyData;
      return result;
    }),
    restoreSavedHierarchyTrashEntry: jest.fn(async (trashIndex) => {
      const result = restoreHierarchyDataTrashEntry(record, trashIndex);
      record = result.hierarchyData;
      return result;
    }),
    moveSavedHierarchyNode: jest.fn(async (nodeId, newParentId, position) => {
      const result = moveHierarchyDataNode(record, nodeId, newParentId, position);
      record = result.hierarchyData;
      return result;
    }),
    getRecord: () => record,
    setRecord: nextRecord => { record = nextRecord; },
    ...overrides,
  };
}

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

  test("loads legacy categories and saves only explicitly reviewed note links", async () => {
    let record = makeRecord();
    const legacyTree = {
      "School Supplies": {
        id: "legacy-school",
        children: {},
      },
    };
    const proposalResult = {
      savedNoteIds: ["note-school"],
      associationCount: 1,
    };
    const storage = {
      getHierarchyData: jest.fn(async () => record),
      getCategoryTreeForAudit: jest.fn().mockResolvedValue(legacyTree),
      saveReviewedNoteHierarchyAssociations: jest.fn(async proposal => {
        record = {
          ...record,
          note_associations: {
            version: 1,
            by_note_id: {
              "note-school": {
                hierarchy_node_id: "main",
                approved_type: T.MAIN,
                legacy_node_id: "legacy-school",
                reviewed_path: ["School Supplies"],
                reviewed: true,
              },
            },
          },
        };
        return proposalResult;
      }),
    };

    await act(async () => {
      root.render(
        <SavedHierarchyTree
          storage={storage}
          notes={[{
            id: "note-school",
            title: "School list",
            category_path: ["School Supplies"],
          }]}
        />
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.getCategoryTreeForAudit).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="note-hierarchy-association-review"]'))
      .not.toBeNull();
    const save = container.querySelector('[data-testid="save-reviewed-note-associations"]');
    expect(save.disabled).toBe(true);

    await act(async () => {
      const target = container.querySelector('[data-testid="association-target-select-legacy-school"]');
      target.value = "main";
      target.dispatchEvent(new Event("change", { bubbles: true }));
      const type = container.querySelector('[data-testid="association-type-select-legacy-school"]');
      type.value = "M";
      type.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(save.disabled).toBe(false);
    await act(async () => {
      save.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.saveReviewedNoteHierarchyAssociations).toHaveBeenCalledTimes(1);
    expect(storage.saveReviewedNoteHierarchyAssociations.mock.calls[0][0].proposed_link_count)
      .toBe(1);
    expect(container.querySelector('[role="status"]').textContent)
      .toContain("Saved 1 reviewed note association");
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
  });

  test("Pinned shortcut expands its original ancestors without moving the node", async () => {
    let record = makeRecord();
    record.hierarchy.nodes.writing.pinned = true;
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

    expect(container.querySelector('[data-testid="pinned-hierarchy-shortcuts"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="writing"]')).toBeNull();

    await act(async () => {
      container.querySelector('[data-testid="open-pinned-hierarchy-writing"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.setSavedHierarchyAccordionState)
      .toHaveBeenCalledWith("main", true);
    expect(container.querySelector('[data-hierarchy-node-id="writing"]')).not.toBeNull();
    expect(record.hierarchy.nodes.main.children_ids).toEqual(["writing"]);
    expect(container.querySelector('[data-testid="pinned-hierarchy-shortcut-writing"]'))
      .not.toBeNull();
  });

  test("pin and unpin controls update the permanent-ID Pinned shortcuts section", async () => {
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
              [nodeId]: { ...record.hierarchy.nodes[nodeId], accordion_open: isOpen },
            },
          },
        };
        return { hierarchyData: record };
      }),
      setSavedHierarchyPinnedState: jest.fn(async (nodeId, isPinned) => {
        record = {
          ...record,
          hierarchy: {
            ...record.hierarchy,
            nodes: {
              ...record.hierarchy.nodes,
              [nodeId]: { ...record.hierarchy.nodes[nodeId], pinned: isPinned },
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

    const pinButton = container.querySelector('[data-testid="hierarchy-pin-toggle-writing"]');
    expect(pinButton).not.toBeNull();
    await act(async () => {
      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.setSavedHierarchyPinnedState).toHaveBeenCalledWith("writing", true);
    expect(container.querySelector('[data-testid="pinned-hierarchy-shortcut-writing"]'))
      .not.toBeNull();

    const unpinButton = container.querySelector('[data-testid="hierarchy-pin-toggle-writing"]');
    await act(async () => {
      unpinButton.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.setSavedHierarchyPinnedState).toHaveBeenLastCalledWith("writing", false);
    expect(container.querySelector('[data-testid="pinned-hierarchy-shortcut-writing"]'))
      .toBeNull();
    expect(record.hierarchy.nodes.main.children_ids).toEqual(["writing"]);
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

  test("renders reviewed notes under their exact permanent IDs and keeps unresolved notes separate", async () => {
    let record = makeRecord();
    record.note_associations = {
      version: 1,
      by_note_id: {
        "note-main": {
          hierarchy_node_id: "main",
          approved_type: T.MAIN,
          legacy_node_id: "legacy-main",
          reviewed_path: ["School Supplies"],
          reviewed: true,
        },
        "note-writing": {
          hierarchy_node_id: "writing",
          approved_type: T.LEVEL,
          legacy_node_id: "legacy-writing",
          reviewed_path: ["School Supplies", "Writing"],
          reviewed: true,
        },
        "note-stale": {
          hierarchy_node_id: "writing",
          approved_type: T.LEVEL,
          legacy_node_id: "legacy-writing",
          reviewed_path: ["School Supplies", "Writing"],
          reviewed: true,
        },
      },
    };
    const notes = [
      { id: "note-main", title: "Supply overview", created_at: "2026-11-01T10:00:00.000Z", updated_at: "2026-11-01T10:00:00.000Z", category_path: ["School Supplies"] },
      { id: "note-writing", title: "Writing tools", created_at: "2026-11-01T10:00:00.000Z", updated_at: "2026-11-01T10:00:00.000Z", category_path: ["School Supplies", "Writing"] },
      { id: "note-stale", title: "Old writing note", category_path: ["School Supplies", "Renamed Writing"] },
      { id: "duplicate-id", title: "Duplicate one", category_path: ["School Supplies"] },
      { id: "duplicate-id", title: "Duplicate two", category_path: ["School Supplies"] },
    ];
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
      root.render(<SavedHierarchyTree storage={storage} notes={notes} />);
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="hierarchy-note-main-0"]')).toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-unresolved-notes"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-unresolved-notes"]').textContent)
      .toContain("Old writing note");
    expect(container.querySelector('[data-testid="hierarchy-unresolved-notes"]').textContent)
      .toContain("Duplicate one");
    expect(container.querySelector('[data-testid="hierarchy-unresolved-notes"]').textContent)
      .toContain("Duplicate two");

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="hierarchy-note-main-0"]').textContent)
      .toBe("Supply overview");
    expect(container.querySelector('[data-testid="hierarchy-note-writing-0"]').textContent)
      .toBe("Writing tools");
    expect(container.querySelector('[data-testid="hierarchy-notes-main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-unresolved-notes"]').textContent)
      .not.toContain("Writing tools");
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

  test("requests confirmation before trashing and displays the saved Trash entry", async () => {
    const storage = makeTransactionalStorage(makeRecord());

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-trash-main"]').click();
    });

    expect(container.querySelector('[data-testid="hierarchy-trash-confirmation"]'))
      .not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-trash-confirmation"]').textContent)
      .toContain("School Supplies");
    const noteExplanation = container.querySelector('[data-testid="hierarchy-trash-note-explanation"]');
    expect(noteExplanation.textContent).toContain("Notes attached to this branch will remain intact");
    expect(noteExplanation.textContent).toContain("temporarily detached");
    expect(noteExplanation.textContent).toContain("restored if you restore the branch");
    expect(storage.trashSavedHierarchyNode).not.toHaveBeenCalled();

    await act(async () => {
      container.querySelector('[data-testid="confirm-hierarchy-trash"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.trashSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.trashSavedHierarchyNode).toHaveBeenCalledWith("main");
    expect(container.querySelector('[data-hierarchy-node-id="main"]')).toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-trash-list"]').textContent)
      .toContain("School Supplies");
    expect(container.querySelector('[data-testid="hierarchy-trash-confirmation"]'))
      .toBeNull();
  });

  test("cancelling a Trash confirmation leaves storage unchanged", async () => {
    const record = makeRecord();
    const storage = makeTransactionalStorage(record);

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-trash-main"]').click();
    });
    await act(async () => {
      container.querySelector('[data-testid="cancel-hierarchy-trash"]').click();
    });

    expect(storage.trashSavedHierarchyNode).not.toHaveBeenCalled();
    expect(storage.getRecord()).toBe(record);
    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-trash-confirmation"]'))
      .toBeNull();
  });

  test("Undo restores the selected Trash entry by its current index", async () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "main").hierarchyData;
    const storage = makeTransactionalStorage(trashed);

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="hierarchy-trash-list"]').textContent)
      .toContain("School Supplies");

    await act(async () => {
      container.querySelector('[data-testid="undo-hierarchy-trash-0"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.restoreSavedHierarchyTrashEntry).toHaveBeenCalledWith(0);
    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-trash-list"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  test("shows an Undo association conflict and keeps the Trash entry visible", async () => {
    const trashed = trashHierarchyDataNode(makeRecord(), "main").hierarchyData;
    const conflictMessage =
      "Undo cannot complete because one or more notes now have different reviewed hierarchy associations.";
    const storage = makeTransactionalStorage(trashed, {
      restoreSavedHierarchyTrashEntry: jest.fn()
        .mockRejectedValue(new Error(conflictMessage)),
    });

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="undo-hierarchy-trash-0"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[role="alert"]').textContent)
      .toBe(conflictMessage);
    expect(container.querySelector('[data-testid="hierarchy-trash-list"]').textContent)
      .toContain("School Supplies");
    expect(storage.getRecord()).toBe(trashed);
    expect(container.querySelector('[data-hierarchy-node-id="main"]')).toBeNull();
  });

  test("opens a reviewable email draft with permanent ID and hierarchy context by default", async () => {
    const storage = makeTransactionalStorage(makeRecord());

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-report-glitch-main"]').click();
    });

    expect(container.querySelector('[data-testid="hierarchy-glitch-report"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-glitch-report"]').textContent)
      .toContain("Permanent ID: main");
    expect(container.querySelector('[data-testid="hierarchy-glitch-report"]').textContent)
      .toContain("School Supplies");

    await act(async () => {
      const description = container.querySelector('[data-testid="hierarchy-glitch-description"]');
      const valueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value"
      ).set;
      valueSetter.call(description, "The category opened unexpectedly.");
      description.dispatchEvent(new Event("input", { bubbles: true }));
      description.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const emailLink = container.querySelector('[data-testid="hierarchy-glitch-email-link"]');
    expect(emailLink.getAttribute("href")).toContain("mailto:support@ironrabbitapps.com");
    expect(decodeURIComponent(emailLink.getAttribute("href")))
      .toContain("The category opened unexpectedly.");
    expect(decodeURIComponent(emailLink.getAttribute("href")))
      .toContain("Permanent ID: main");
    expect(container.querySelector('[data-testid="cancel-hierarchy-glitch-report"]'))
      .not.toBeNull();
  });

  test("reports the selected permanent ID with its complete hierarchy path", async () => {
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
      id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL,
      name: "Pens",
      parentId: "writing",
      id: "pens",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.SUBLEVEL,
      name: "Blue Ink",
      parentId: "pens",
      id: "blue",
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
    const onReportGlitch = jest.fn();

    await act(async () => {
      root.render(
        <SavedHierarchyTree
          storage={storage}
          onReportGlitch={onReportGlitch}
        />
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-writing"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-report-glitch-blue"]').click();
    });

    expect(onReportGlitch).toHaveBeenCalledTimes(1);
    expect(onReportGlitch).toHaveBeenCalledWith({
      nodeId: "blue",
      nodeType: "SL",
      nodeName: "Blue Ink",
      hierarchyPath: [
        { id: "main", type: "M", label: "M", name: "School Supplies" },
        { id: "writing", type: "SC", label: "SC", name: "Writing" },
        { id: "pens", type: "L", label: "L1", name: "Pens" },
        { id: "blue", type: "SL", label: "SL1", name: "Blue Ink" },
      ],
    });
  });

  test("reports a Branch with its authoritative labels and full permanent-ID path", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN, name: "School Supplies", id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL, name: "Writing", parentId: "main", id: "writing",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.BRANCH, name: "Special Projects", parentId: "writing", id: "projects",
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
    const onReportGlitch = jest.fn();

    await act(async () => {
      root.render(
        <SavedHierarchyTree storage={storage} onReportGlitch={onReportGlitch} />
      );
      await Promise.resolve();
    });
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-report-glitch-projects"]').click();
    });

    expect(onReportGlitch).toHaveBeenCalledWith({
      nodeId: "projects",
      nodeType: "BR",
      nodeName: "Special Projects",
      hierarchyPath: [
        { id: "main", type: "M", label: "M", name: "School Supplies" },
        { id: "writing", type: "L", label: "L1", name: "Writing" },
        { id: "projects", type: "BR", label: "BR", name: "Special Projects" },
      ],
    });

    const report = container.querySelector('[data-testid="hierarchy-glitch-report"]');
    expect(report).not.toBeNull();
    expect(report.textContent).toContain("Permanent ID: projects");
    expect(report.textContent).toContain("Special Projects");

    const emailLink = container.querySelector('[data-testid="hierarchy-glitch-email-link"]');
    const emailDraft = decodeURIComponent(emailLink.getAttribute("href"));
    expect(emailDraft).toContain("mailto:support@ironrabbitapps.com");
    expect(emailDraft).toContain("Permanent ID: projects");
    expect(emailDraft).toContain("School Supplies");
    expect(emailDraft).toContain("Writing");
    expect(emailDraft).toContain("Special Projects [ID: projects; type: BR]");
  });

  test("reports a Subcategory with its permanent ID and independent Level context", async () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.MAIN, name: "School Supplies", id: "main",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.SUBCATEGORY, name: "Writing", parentId: "main", id: "writing-sc",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: T.LEVEL, name: "Pens", parentId: "writing-sc", id: "pens",
    });
    const record = {
      version: 1,
      hierarchy,
      trash: [],
      note_associations: { version: 1, by_note_id: {} },
    };
    let currentRecord = record;
    const storage = makeTransactionalStorage(record, {
      getHierarchyData: jest.fn(async () => currentRecord),
      setSavedHierarchyAccordionState: jest.fn(async (nodeId, isOpen) => {
        currentRecord = {
          ...currentRecord,
          hierarchy: {
            ...currentRecord.hierarchy,
            nodes: {
              ...currentRecord.hierarchy.nodes,
              [nodeId]: {
                ...currentRecord.hierarchy.nodes[nodeId],
                accordion_open: isOpen,
              },
            },
          },
        };
        return { hierarchyData: currentRecord };
      }),
    });

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
    });
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-report-glitch-writing-sc"]').click();
    });

    const report = container.querySelector('[data-testid="hierarchy-glitch-report"]');
    expect(report).not.toBeNull();
    expect(report.textContent).toContain("Permanent ID: writing-sc");
    expect(report.textContent).toContain("Writing");

    const emailLink = container.querySelector('[data-testid="hierarchy-glitch-email-link"]');
    const emailDraft = decodeURIComponent(emailLink.getAttribute("href"));
    expect(emailDraft).toContain("Permanent ID: writing-sc");
    expect(emailDraft).toContain("School Supplies");
    expect(emailDraft).toContain("Writing [ID: writing-sc; type: SC]");
    expect(emailDraft).not.toContain("Pens [ID: pens; type: L]");
  });


  test("cancelling a proposed move leaves the saved hierarchy unchanged", async () => {
    const record = makeRecord();
    const storage = makeTransactionalStorage(record);
    const originalParentId = record.hierarchy.nodes.writing.parent_id;

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="toggle-hierarchy-move-panel"]').click();
    });

    const source = container.querySelector('[data-testid="hierarchy-move-source"]');
    await act(async () => {
      source.value = "writing";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="hierarchy-move-destination"]'))
      .not.toBeNull();

    await act(async () => {
      container.querySelector('[data-testid="cancel-hierarchy-move"]').click();
    });

    expect(storage.moveSavedHierarchyNode).not.toHaveBeenCalled();
    expect(storage.getRecord().hierarchy.nodes.writing.parent_id).toBe(originalParentId);
    expect(container.querySelector('[data-testid="hierarchy-move-source"]')).toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-move-panel"]')).toBeNull();
  });

  test("moves an item before an existing sibling within the same parent", async () => {
    let record = makeRecord();
    record = {
      ...record,
      hierarchy: addHierarchyNode(record.hierarchy, {
        type: T.LEVEL,
        name: "Math",
        parentId: "main",
        id: "math",
      }),
    };
    const storage = makeTransactionalStorage(record);

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="toggle-hierarchy-move-panel"]').click();
    });

    const source = container.querySelector('[data-testid="hierarchy-move-source"]');
    await act(async () => {
      source.value = "math";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const destination = container.querySelector('[data-testid="hierarchy-move-destination"]');
    expect(destination.value).toBe("main");

    const position = container.querySelector('[data-testid="hierarchy-move-position"]');
    expect(position).not.toBeNull();
    expect(Array.from(position.options).map(option => option.textContent)).toEqual([
      "Before L1 — Writing",
      "At end",
    ]);

    await act(async () => {
      position.value = "0";
      position.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="hierarchy-move-preview"]').textContent)
      .toContain("Math will be placed under School Supplies, before l1 — writing");

    await act(async () => {
      container.querySelector('[data-testid="confirm-hierarchy-move"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.moveSavedHierarchyNode).toHaveBeenCalledWith(
      "math",
      "main",
      0,
      JSON.stringify(record.hierarchy)
    );
    expect(storage.getRecord().hierarchy.nodes.main.children_ids).toEqual([
      "math",
      "writing",
    ]);
    expect(storage.getRecord().hierarchy.nodes.math.position).toBe(0);
    expect(storage.getRecord().hierarchy.nodes.writing.position).toBe(1);
  });

  test("clears a move proposal when the saved hierarchy changes", async () => {
    const record = makeRecord();
    const storage = makeTransactionalStorage(record);

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="toggle-hierarchy-move-panel"]').click();
    });

    const source = container.querySelector('[data-testid="hierarchy-move-source"]');
    await act(async () => {
      source.value = "writing";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="hierarchy-move-destination"]'))
      .not.toBeNull();

    const currentRecord = storage.getRecord();
    storage.setRecord({
      ...currentRecord,
      hierarchy: {
        ...currentRecord.hierarchy,
        nodes: {
          ...currentRecord.hierarchy.nodes,
          writing: {
            ...currentRecord.hierarchy.nodes.writing,
            pinned: true,
          },
        },
      },
    });
    await act(async () => {
      window.dispatchEvent(new Event("ir:hierarchy-data-changed"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="hierarchy-move-source"]').value)
      .toBe("");
    expect(container.querySelector('[data-testid="hierarchy-move-destination"]'))
      .toBeNull();
    expect(container.querySelector('[role="alert"]').textContent)
      .toContain("The hierarchy changed while you were preparing the move.");
    expect(storage.moveSavedHierarchyNode).not.toHaveBeenCalled();
  });

  test("reloads and clears the move proposal when storage rejects a stale snapshot", async () => {
    const initialRecord = makeRecord();
    let currentRecord = initialRecord;
    const staleMessage =
      "The hierarchy changed before this move could be saved. Review the current hierarchy and try again.";
    const storage = {
      getHierarchyData: jest.fn(async () => currentRecord),
      moveSavedHierarchyNode: jest.fn(async () => {
        currentRecord = {
          ...currentRecord,
          hierarchy: {
            ...currentRecord.hierarchy,
            nodes: {
              ...currentRecord.hierarchy.nodes,
              writing: {
                ...currentRecord.hierarchy.nodes.writing,
                pinned: true,
              },
            },
          },
        };
        const error = new Error(staleMessage);
        error.code = "STALE_HIERARCHY_SNAPSHOT";
        throw error;
      }),
    };

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="toggle-hierarchy-move-panel"]').click();
    });
    const source = container.querySelector('[data-testid="hierarchy-move-source"]');
    await act(async () => {
      source.value = "writing";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await act(async () => {
      container.querySelector('[data-testid="confirm-hierarchy-move"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.moveSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="hierarchy-move-source"]').value)
      .toBe("");
    expect(container.querySelector('[data-testid="hierarchy-move-destination"]'))
      .toBeNull();
    expect(container.querySelector('[role="alert"]').textContent).toBe(staleMessage);
    expect(currentRecord.hierarchy.nodes.writing.pinned).toBe(true);
  });

  test("keeps the move proposal available and reports a failed save", async () => {
    const record = makeRecord();
    const storage = makeTransactionalStorage(record, {
      moveSavedHierarchyNode: jest.fn().mockRejectedValue(
        new Error("The move could not be saved.")
      ),
    });

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector('[data-testid="toggle-hierarchy-move-panel"]').click();
    });

    const source = container.querySelector('[data-testid="hierarchy-move-source"]');
    await act(async () => {
      source.value = "writing";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await act(async () => {
      container.querySelector('[data-testid="confirm-hierarchy-move"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.moveSavedHierarchyNode).toHaveBeenCalledWith(
      "writing",
      "main",
      0,
      JSON.stringify(record.hierarchy)
    );
    expect(container.querySelector('[role="alert"]').textContent)
      .toContain("The move could not be saved.");
    expect(container.querySelector('[data-testid="hierarchy-move-panel"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-move-source"]').value)
      .toBe("writing");
    expect(storage.getRecord().hierarchy.nodes.writing.parent_id).toBe("main");
  });

  test("moves a selected permanent-ID item to a model-approved destination", async () => {
    let record = makeRecord();
    record = {
      ...record,
      hierarchy: addHierarchyNode(record.hierarchy, {
        type: T.MAIN,
        name: "Personal",
        id: "personal",
      }),
    };
    const storage = makeTransactionalStorage(record);

    await act(async () => {
      root.render(<SavedHierarchyTree storage={storage} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const moveToggle = container.querySelector('[data-testid="toggle-hierarchy-move-panel"]');
    expect(moveToggle).not.toBeNull();
    await act(async () => {
      moveToggle.click();
    });

    const source = container.querySelector('[data-testid="hierarchy-move-source"]');
    expect(source).not.toBeNull();

    await act(async () => {
      source.value = "writing";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const destination = container.querySelector('[data-testid="hierarchy-move-destination"]');
    expect(destination).not.toBeNull();
    expect(destination.value).toBe("main");
    const availableDestinationIds = Array.from(destination.options).map(option => option.value);
    expect(availableDestinationIds).toContain("personal");
    expect(availableDestinationIds).not.toContain("writing");

    await act(async () => {
      destination.value = "personal";
      destination.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="hierarchy-move-preview"]').textContent)
      .toContain("Writing will be placed under Personal");

    await act(async () => {
      container.querySelector('[data-testid="confirm-hierarchy-move"]').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(storage.moveSavedHierarchyNode).toHaveBeenCalledWith(
      "writing",
      "personal",
      0,
      JSON.stringify(record.hierarchy)
    );
    expect(storage.getRecord().hierarchy.nodes.writing.parent_id).toBe("personal");
    expect(container.querySelector('[data-testid="hierarchy-move-source"]')).toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-move-panel"]')).toBeNull();
  });


});
