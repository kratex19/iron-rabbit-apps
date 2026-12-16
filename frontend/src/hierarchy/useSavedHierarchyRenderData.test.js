import React from "react";
import { createRoot } from "react-dom/client";
import { act, useState } from "react";
import { useSavedHierarchyRenderData } from "./useSavedHierarchyRenderData";
import { createEmptyHierarchy, addHierarchyNode, HIERARCHY_TYPES as T } from "./hierarchyModel";
import {
  trashHierarchyDataNode,
  moveHierarchyDataNode,
  createHierarchyDataNode,
  renameHierarchyDataNode,
} from "./hierarchyDataTransactions";

function makeRecord() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: T.MAIN,
    name: "School Supplies",
    id: "main",
  });
  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: {
      version: 1,
      by_note_id: {
        "note-1": {
          hierarchy_node_id: "main",
          approved_type: "M",
          legacy_node_id: "legacy-main",
          reviewed_path: ["School Supplies"],
          reviewed: true,
        },
      },
    },
  };
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mountHook(storage, initialNotes = []) {
  const container = document.createElement("div");
  const root = createRoot(container);
  let current;

  let updateNotes;
  function TestComponent() {
    const [notes, setNotes] = useState(initialNotes);
    updateNotes = setNotes;
    current = useSavedHierarchyRenderData(storage, notes);
    return null;
  }

  act(() => {
    root.render(<TestComponent />);
  });

  return {
    getCurrent: () => current,
    setNotes: (notes) => act(() => updateNotes(notes)),
    unmount: () => act(() => root.unmount()),
  };
}

describe("useSavedHierarchyRenderData", () => {
  test("initializes a fresh empty hierarchy after a successful missing-record read", async () => {
    const emptyRecord = { version: 1, hierarchy: createEmptyHierarchy(), trash: [] };
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(emptyRecord),
      initializeHierarchyDataIfAbsent: jest.fn().mockResolvedValue(emptyRecord),
    };
    const mounted = mountHook(storage);

    await act(async () => { await Promise.resolve(); });

    expect(storage.initializeHierarchyDataIfAbsent).toHaveBeenCalledTimes(1);
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: emptyRecord,
      renderTree: [],
      loading: false,
      error: null,
    });
    mounted.unmount();
  });

  test("does not initialize hierarchy when the storage read fails", async () => {
    const storage = {
      getHierarchyData: jest.fn().mockRejectedValue(new Error("storage unavailable")),
      initializeHierarchyDataIfAbsent: jest.fn(),
    };
    const mounted = mountHook(storage);

    await act(async () => { await Promise.resolve(); });

    expect(storage.initializeHierarchyDataIfAbsent).not.toHaveBeenCalled();
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: null,
      loading: false,
      error: "storage unavailable",
    });
    mounted.unmount();
  });

  test("loads ID-based hierarchy into isolated hook state", async () => {
    const record = makeRecord();
    const storage = { getHierarchyData: jest.fn().mockResolvedValue(record) };
    const mounted = mountHook(storage);

    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: null,
      renderTree: [],
      trash: [],
      noteAssociations: null,
      loading: true,
      error: null,
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: record,
      trash: record.trash,
      noteAssociations: record.note_associations,
      loading: false,
      error: null,
    });
    expect(mounted.getCurrent().renderTree).toHaveLength(1);
    expect(mounted.getCurrent().renderTree[0]).toMatchObject({
      id: "main",
      name: "School Supplies",
      label: "M",
    });

    mounted.unmount();
  });

  test("exposes pinned hierarchy shortcuts by permanent ID without moving nodes", async () => {
    const record = makeRecord();
    record.hierarchy.nodes.main.pinned = true;
    record.hierarchy = addHierarchyNode(record.hierarchy, {
      type: T.SUBCATEGORY,
      name: "Writing",
      parentId: "main",
      id: "subcategory",
    });
    record.hierarchy.nodes.subcategory.pinned = true;
    const storage = { getHierarchyData: jest.fn().mockResolvedValue(record) };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent().pinnedShortcuts.map(item => item.nodeId))
      .toEqual(["main", "subcategory"]);
    expect(mounted.getCurrent().pinnedShortcuts[1].path.map(item => item.id))
      .toEqual(["main", "subcategory"]);
    expect(mounted.getCurrent().renderTree[0].children[0].id).toBe("subcategory");
    expect(record.hierarchy.nodes.main.children_ids).toEqual(["subcategory"]);

    mounted.unmount();
  });

  test("updates pinned shortcut data after pinning and unpinning by permanent ID", async () => {
    const initialRecord = makeRecord();
    const pinnedRecord = makeRecord();
    pinnedRecord.hierarchy.nodes.main.pinned = true;
    const unpinnedRecord = makeRecord();
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(pinnedRecord)
        .mockResolvedValueOnce(unpinnedRecord),
      setSavedHierarchyPinnedState: jest.fn()
        .mockResolvedValueOnce({ hierarchyData: pinnedRecord })
        .mockResolvedValueOnce({ hierarchyData: unpinnedRecord }),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mounted.getCurrent().pinnedShortcuts).toEqual([]);

    await act(async () => {
      await mounted.getCurrent().setPinned("main", true);
    });
    expect(storage.setSavedHierarchyPinnedState).toHaveBeenNthCalledWith(1, "main", true);
    expect(mounted.getCurrent().pinnedShortcuts.map(item => item.nodeId)).toEqual(["main"]);

    await act(async () => {
      await mounted.getCurrent().setPinned("main", false);
    });
    expect(storage.setSavedHierarchyPinnedState).toHaveBeenNthCalledWith(2, "main", false);
    expect(mounted.getCurrent().pinnedShortcuts).toEqual([]);

    mounted.unmount();
  });

  test("creates a hierarchy node through storage and reloads the saved tree", async () => {
    const initialRecord = makeRecord();
    const options = { type: T.MAIN, name: "Personal", id: "personal" };
    const created = createHierarchyDataNode(initialRecord, options);
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(created.hierarchyData),
      createSavedHierarchyNode: jest.fn().mockResolvedValue(created),
    };
    const mounted = mountHook(storage);

    await act(async () => { await Promise.resolve(); });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().createNode(
        options,
        JSON.stringify(initialRecord.hierarchy)
      );
    });

    expect(storage.createSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.createSavedHierarchyNode).toHaveBeenCalledWith(
      options,
      JSON.stringify(initialRecord.hierarchy)
    );
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ nodeId: "personal", parentId: null, position: 1 });
    expect(mounted.getCurrent().hierarchyData).toBe(created.hierarchyData);
    expect(mounted.getCurrent().renderTree.map(node => node.id)).toEqual(["main", "personal"]);
    expect(mounted.getCurrent().error).toBe(null);

    mounted.unmount();
  });

  test("renames a hierarchy node through storage and reloads without changing its ID", async () => {
    const initialRecord = makeRecord();
    const renamed = renameHierarchyDataNode(initialRecord, "main", "School & Office");
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(renamed.hierarchyData),
      renameSavedHierarchyNode: jest.fn().mockResolvedValue(renamed),
    };
    const mounted = mountHook(storage);

    await act(async () => { await Promise.resolve(); });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().renameNode(
        "main",
        "School & Office",
        JSON.stringify(initialRecord.hierarchy)
      );
    });

    expect(storage.renameSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.renameSavedHierarchyNode).toHaveBeenCalledWith(
      "main",
      "School & Office",
      JSON.stringify(initialRecord.hierarchy)
    );
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ nodeId: "main", name: "School & Office" });
    expect(mounted.getCurrent().hierarchyData).toBe(renamed.hierarchyData);
    expect(mounted.getCurrent().renderTree[0]).toMatchObject({
      id: "main",
      name: "School & Office",
    });
    expect(mounted.getCurrent().error).toBe(null);

    mounted.unmount();
  });

  test("moves a subtree through storage and reloads the hierarchy by permanent ID", async () => {
    const initialRecord = makeRecord();
    initialRecord.hierarchy = addHierarchyNode(initialRecord.hierarchy, {
      type: T.LEVEL,
      name: "Writing",
      parentId: "main",
      id: "writing",
    });
    initialRecord.hierarchy = addHierarchyNode(initialRecord.hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    const updatedRecord = moveHierarchyDataNode(
      initialRecord,
      "writing",
      "personal",
      0
    ).hierarchyData;
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(updatedRecord),
      moveSavedHierarchyNode: jest.fn().mockResolvedValue({
        hierarchyData: updatedRecord,
        nodeId: "writing",
        parentId: "personal",
        position: 0,
      }),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().moveNode(
        "writing",
        "personal",
        0,
        JSON.stringify(initialRecord.hierarchy)
      );
    });

    expect(storage.moveSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.moveSavedHierarchyNode)
      .toHaveBeenCalledWith(
        "writing",
        "personal",
        0,
        JSON.stringify(initialRecord.hierarchy)
      );
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      nodeId: "writing",
      parentId: "personal",
      position: 0,
    });
    expect(mounted.getCurrent().hierarchyData).toBe(updatedRecord);
    expect(mounted.getCurrent().renderTree[1].children[0].id).toBe("writing");
    expect(mounted.getCurrent().error).toBe(null);

    mounted.unmount();
  });

  test("groups reviewed notes by permanent ID and recalculates when notes change", async () => {
    const record = makeRecord();
    const note = {
      id: "note-1",
      title: "Science supplies",
      category_path: ["School Supplies"],
    };
    const storage = { getHierarchyData: jest.fn().mockResolvedValue(record) };
    const mounted = mountHook(storage, [note]);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent().noteRenderData).toEqual({
      by_hierarchy_node_id: { main: [note] },
      unresolved_notes: [],
      resolved_note_ids: ["note-1"],
    });

    const changedNote = {
      ...note,
      category_path: ["Renamed Supplies"],
    };
    mounted.setNotes([changedNote]);

    expect(mounted.getCurrent().noteRenderData).toEqual({
      by_hierarchy_node_id: {},
      unresolved_notes: [changedNote],
      resolved_note_ids: [],
    });
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);

    mounted.unmount();
  });

  test("reloads the saved hierarchy on demand without writing to storage", async () => {
    const initialRecord = makeRecord();
    const refreshedRecord = makeRecord();
    refreshedRecord.hierarchy.nodes.main.name = "Updated Supplies";
    refreshedRecord.note_associations.by_note_id["note-1"].reviewed_path = [
      "Updated Supplies",
    ];
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(refreshedRecord),
      saveHierarchyData: jest.fn(),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent().renderTree[0].name).toBe("School Supplies");

    await act(async () => {
      await mounted.getCurrent().reload();
    });

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: refreshedRecord,
      loading: false,
      error: null,
    });
    expect(mounted.getCurrent().renderTree[0].name).toBe("Updated Supplies");
    expect(storage.saveHierarchyData).not.toHaveBeenCalled();

    mounted.unmount();
  });

  test("reloads when hierarchy storage broadcasts a change", async () => {
    const initialRecord = makeRecord();
    const updatedRecord = makeRecord();
    updatedRecord.hierarchy.nodes.main.name = "Restored Supplies";
    updatedRecord.note_associations.by_note_id["note-1"].reviewed_path = [
      "Restored Supplies",
    ];
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(updatedRecord),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mounted.getCurrent().renderTree[0].name).toBe("School Supplies");

    await act(async () => {
      window.dispatchEvent(new Event("ir:hierarchy-data-changed"));
      await Promise.resolve();
    });

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(mounted.getCurrent().renderTree[0].name).toBe("Restored Supplies");
    expect(mounted.getCurrent().hierarchyData).toBe(updatedRecord);

    mounted.unmount();
  });

  test("keeps the newest result when reload requests overlap", async () => {
    const firstRecord = makeRecord();
    const latestRecord = makeRecord();
    latestRecord.hierarchy.nodes.main.name = "Latest Supplies";
    latestRecord.note_associations.by_note_id["note-1"].reviewed_path = [
      "Latest Supplies",
    ];

    let resolveInitial;
    let resolveLatest;
    const initialRead = new Promise((resolve) => { resolveInitial = resolve; });
    const latestRead = new Promise((resolve) => { resolveLatest = resolve; });
    const storage = {
      getHierarchyData: jest.fn()
        .mockReturnValueOnce(initialRead)
        .mockReturnValueOnce(latestRead),
    };
    const mounted = mountHook(storage);

    let reloadPromise;
    await act(async () => {
      reloadPromise = mounted.getCurrent().reload();
      resolveLatest(latestRecord);
      await reloadPromise;
    });

    expect(mounted.getCurrent().renderTree[0].name).toBe("Latest Supplies");

    await act(async () => {
      resolveInitial(firstRecord);
      await Promise.resolve();
    });

    expect(mounted.getCurrent().renderTree[0].name).toBe("Latest Supplies");
    expect(mounted.getCurrent().hierarchyData).toBe(latestRecord);

    mounted.unmount();
  });

  test("returns an empty hierarchy when storage has no saved record", async () => {
    const storage = { getHierarchyData: jest.fn().mockResolvedValue(null) };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: null,
      renderTree: [],
      trash: [],
      noteAssociations: null,
      loading: false,
      error: null,
    });
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);

    mounted.unmount();
  });

  test("exposes loader errors without writing or repairing storage", async () => {
    const storage = {
      getHierarchyData: jest.fn().mockRejectedValue(new Error("read failed")),
      saveHierarchyData: jest.fn(),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent()).toMatchObject({
      loading: false,
      error: "read failed",
      hierarchyData: null,
      renderTree: [],
      trash: [],
    });
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(storage.saveHierarchyData).not.toHaveBeenCalled();

    mounted.unmount();
  });
  test("preserves a successfully loaded empty hierarchy when a later reload fails", async () => {
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error("empty-state refresh failure")),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: null,
      renderTree: [],
      trash: [],
      loading: false,
      error: null,
    });

    await act(async () => {
      await mounted.getCurrent().reload();
    });

    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: null,
      renderTree: [],
      trash: [],
      loading: false,
      error: "empty-state refresh failure",
    });
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);

    mounted.unmount();
  });

  test("preserves the last successful hierarchy when a later reload fails and recovers on retry", async () => {
    const initialRecord = makeRecord();
    const recoveredRecord = makeRecord();
    recoveredRecord.hierarchy.nodes.main.name = "Recovered Supplies";
    recoveredRecord.note_associations.by_note_id["note-1"].reviewed_path = [
      "Recovered Supplies",
    ];
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockRejectedValueOnce(new Error("temporary refresh failure"))
        .mockResolvedValueOnce(recoveredRecord),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mounted.getCurrent().renderTree[0].name).toBe("School Supplies");

    await act(async () => {
      await mounted.getCurrent().reload();
    });

    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: initialRecord,
      loading: false,
      error: "temporary refresh failure",
    });
    expect(mounted.getCurrent().renderTree[0]).toMatchObject({
      id: "main",
      name: "School Supplies",
    });

    await act(async () => {
      await mounted.getCurrent().reload();
    });

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(3);
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: recoveredRecord,
      loading: false,
      error: null,
    });
    expect(mounted.getCurrent().renderTree[0]).toMatchObject({
      id: "main",
      name: "Recovered Supplies",
    });

    mounted.unmount();
  });

  test("persists accordion state by permanent ID, then reloads the saved hierarchy", async () => {
    const initialRecord = makeRecord();
    const updatedRecord = makeRecord();
    updatedRecord.hierarchy.nodes.main.accordion_open = true;
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(updatedRecord),
      setSavedHierarchyAccordionState: jest.fn().mockResolvedValue({
        hierarchyData: updatedRecord,
      }),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mounted.getCurrent().renderTree[0].accordion_open).toBe(false);

    await act(async () => {
      await mounted.getCurrent().setAccordionOpen("main", true);
    });

    expect(storage.setSavedHierarchyAccordionState).toHaveBeenCalledTimes(1);
    expect(storage.setSavedHierarchyAccordionState).toHaveBeenCalledWith("main", true);
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(mounted.getCurrent().hierarchyData).toBe(updatedRecord);
    expect(mounted.getCurrent().renderTree[0].accordion_open).toBe(true);
    expect(mounted.getCurrent().error).toBe(null);

    mounted.unmount();
  });

  test("Trashes a subtree by permanent ID and reloads the saved hierarchy and Trash", async () => {
    const initialRecord = makeRecord();
    // Build the fixture through the real transaction so the Trash entry
    // includes required parent/position/timestamp and association snapshot data.
    const trashedRecord = trashHierarchyDataNode(initialRecord, "main").hierarchyData;
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(trashedRecord),
      trashSavedHierarchyNode: jest.fn().mockResolvedValue({
        hierarchyData: trashedRecord,
        removedNoteIds: ["note-1"],
      }),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().trashNode("main");
    });

    expect(storage.trashSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.trashSavedHierarchyNode).toHaveBeenCalledWith("main");
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result.removedNoteIds).toEqual(["note-1"]);
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: trashedRecord,
      renderTree: [],
      trash: trashedRecord.trash,
      noteAssociations: trashedRecord.note_associations,
      loading: false,
      error: null,
    });

    mounted.unmount();
  });

  test("Undo restores a permanent-ID Trash entry and reloads the saved hierarchy", async () => {
    const trashedRecord = {
      ...makeRecord(),
      hierarchy: { version: 1, root_ids: [], nodes: {} },
      trash: [{ root_id: "main", nodes: { main: makeRecord().hierarchy.nodes.main } }],
      note_associations: { version: 1, by_note_id: {} },
    };
    const restoredRecord = makeRecord();
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(trashedRecord)
        .mockResolvedValueOnce(restoredRecord),
      restoreSavedHierarchyTrashEntry: jest.fn().mockResolvedValue({
        hierarchyData: restoredRecord,
        restoredRootId: "main",
        restoredNoteIds: ["note-1"],
        conflicts: [],
      }),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().restoreTrashEntry(0);
    });

    expect(storage.restoreSavedHierarchyTrashEntry).toHaveBeenCalledTimes(1);
    expect(storage.restoreSavedHierarchyTrashEntry).toHaveBeenCalledWith(0);
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result.restoredRootId).toBe("main");
    expect(mounted.getCurrent()).toMatchObject({
      hierarchyData: restoredRecord,
      trash: [],
      noteAssociations: restoredRecord.note_associations,
      loading: false,
      error: null,
    });
    expect(mounted.getCurrent().renderTree[0].id).toBe("main");

    mounted.unmount();
  });

  test("reassigns a note by permanent ID through storage and reloads its node grouping", async () => {
    const initialRecord = makeRecord();
    initialRecord.hierarchy = addHierarchyNode(initialRecord.hierarchy, {
      type: T.MAIN,
      name: "Personal",
      id: "personal",
    });
    const updatedRecord = {
      ...initialRecord,
      note_associations: {
        version: 1,
        by_note_id: {
          "note-1": {
            ...initialRecord.note_associations.by_note_id["note-1"],
            hierarchy_node_id: "personal",
            approved_type: T.MAIN,
            reviewed_target_path: ["Personal"],
            manually_reassigned: true,
          },
        },
      },
    };
    const note = {
      id: "note-1",
      title: "Science supplies",
      category_path: ["School Supplies"],
      updated_at: "2026-12-02T10:00:00.000Z",
    };
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(updatedRecord),
      reassignNoteToSavedHierarchyNode: jest.fn().mockResolvedValue({
        noteId: "note-1",
        previousNodeId: "main",
        nodeId: "personal",
        changed: true,
      }),
    };
    const mounted = mountHook(storage, [note]);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mounted.getCurrent().noteRenderData.by_hierarchy_node_id)
      .toEqual({ main: [note] });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().reassignNote(
        "note-1",
        "personal",
        "main",
        note.updated_at
      );
    });

    expect(storage.reassignNoteToSavedHierarchyNode).toHaveBeenCalledTimes(1);
    expect(storage.reassignNoteToSavedHierarchyNode).toHaveBeenCalledWith({
      noteId: "note-1",
      targetNodeId: "personal",
      expectedCurrentNodeId: "main",
      expectedNoteUpdatedAt: note.updated_at,
    });
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      previousNodeId: "main",
      nodeId: "personal",
      changed: true,
    });
    expect(mounted.getCurrent().noteRenderData.by_hierarchy_node_id)
      .toEqual({ personal: [note] });
    expect(mounted.getCurrent().error).toBe(null);

    mounted.unmount();
  });

  test("saves reviewed note associations through storage and reloads the updated record", async () => {
    const initialRecord = makeRecord();
    const updatedRecord = {
      ...initialRecord,
      note_associations: {
        version: 1,
        by_note_id: {
          "note-1": initialRecord.note_associations.by_note_id["note-1"],
          "note-2": {
            hierarchy_node_id: "main",
            approved_type: T.MAIN,
            legacy_node_id: "legacy-main",
            reviewed_path: ["School Supplies"],
            reviewed: true,
          },
        },
      },
    };
    const proposal = {
      read_only: true,
      notes_modified: false,
      storage_written: false,
      category_paths_changed: false,
      permanent_ids_assigned: false,
      hierarchy_valid: true,
      results: [{ note_id: "note-2", association_status: "PERMANENT_ID_LINK_PROPOSED" }],
    };
    const storage = {
      getHierarchyData: jest.fn()
        .mockResolvedValueOnce(initialRecord)
        .mockResolvedValueOnce(updatedRecord),
      saveReviewedNoteHierarchyAssociations: jest.fn().mockResolvedValue({
        hierarchyData: updatedRecord,
        savedNoteIds: ["note-2"],
        associationCount: 2,
      }),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    let result;
    await act(async () => {
      result = await mounted.getCurrent().saveReviewedAssociations(proposal);
    });

    expect(storage.saveReviewedNoteHierarchyAssociations).toHaveBeenCalledTimes(1);
    expect(storage.saveReviewedNoteHierarchyAssociations).toHaveBeenCalledWith(proposal);
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(2);
    expect(result.savedNoteIds).toEqual(["note-2"]);
    expect(mounted.getCurrent().noteAssociations).toEqual(updatedRecord.note_associations);
    expect(mounted.getCurrent().error).toBe(null);

    mounted.unmount();
  });

  test("does not reload or change hook state when permanent-ID Trash or Undo fails", async () => {
    const record = makeRecord();
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
      trashSavedHierarchyNode: jest.fn()
        .mockRejectedValue(new Error("trash write failed")),
      restoreSavedHierarchyTrashEntry: jest.fn()
        .mockRejectedValue(new Error("undo conflict")),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    await expect(mounted.getCurrent().trashNode("main"))
      .rejects.toThrow("trash write failed");
    await expect(mounted.getCurrent().restoreTrashEntry(0))
      .rejects.toThrow("undo conflict");

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(mounted.getCurrent().hierarchyData).toBe(record);
    expect(mounted.getCurrent().renderTree[0].id).toBe("main");
    expect(mounted.getCurrent().trash).toEqual([]);

    mounted.unmount();
  });

  test("does not reload or change hook state when accordion persistence fails", async () => {
    const record = makeRecord();
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
      setSavedHierarchyAccordionState: jest.fn()
        .mockRejectedValue(new Error("accordion write failed")),
    };
    const mounted = mountHook(storage);

    await act(async () => {
      await Promise.resolve();
    });

    await expect(
      mounted.getCurrent().setAccordionOpen("main", true)
    ).rejects.toThrow("accordion write failed");

    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(mounted.getCurrent().hierarchyData).toBe(record);
    expect(mounted.getCurrent().renderTree[0].accordion_open).toBe(false);

    mounted.unmount();
  });

});
