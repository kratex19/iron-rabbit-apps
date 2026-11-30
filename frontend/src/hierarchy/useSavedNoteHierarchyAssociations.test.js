import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import {
  addHierarchyNode,
  createEmptyHierarchy,
} from "./hierarchyModel";
import {
  useSavedNoteHierarchyAssociations,
} from "./useSavedNoteHierarchyAssociations";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeRecord() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "Work",
    id: "permanent-work",
  });

  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: {
      version: 1,
      by_note_id: {
        "note-1": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: true,
        },
      },
    },
  };
}

function mountHook(notes, storage) {
  const container = document.createElement("div");
  const root = createRoot(container);
  let current;

  function TestComponent() {
    current = useSavedNoteHierarchyAssociations(notes, storage);
    return null;
  }

  act(() => {
    root.render(<TestComponent />);
  });

  return {
    getCurrent: () => current,
    unmount: () => act(() => root.unmount()),
  };
}

describe("useSavedNoteHierarchyAssociations", () => {
  test("resolves notes from saved hierarchy data without writing or mutating", async () => {
    const record = makeRecord();
    const notes = [
      { id: "note-1", category_path: ["Work"], title: "Keep as saved" },
      { id: "note-2", category_path: ["Other"] },
    ];
    const originalNotes = JSON.parse(JSON.stringify(notes));
    const storage = {
      getHierarchyData: jest.fn().mockResolvedValue(record),
      saveHierarchyData: jest.fn(),
    };
    const mounted = mountHook(notes, storage);

    expect(mounted.getCurrent().loading).toBe(true);
    expect(mounted.getCurrent().resolvedNoteAssociations)
      .toEqual({ by_note_id: {} });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent()).toMatchObject({
      loading: false,
      error: null,
      hierarchyData: record,
      resolvedNoteAssociations: {
        by_note_id: {
          "note-1": record.note_associations.by_note_id["note-1"],
        },
      },
    });
    expect(storage.getHierarchyData).toHaveBeenCalledTimes(1);
    expect(storage.saveHierarchyData).not.toHaveBeenCalled();
    expect(notes).toEqual(originalNotes);

    mounted.unmount();
  });

  test("exposes no matches when saved hierarchy loading fails", async () => {
    const storage = {
      getHierarchyData: jest.fn().mockRejectedValue(new Error("read failed")),
      saveHierarchyData: jest.fn(),
    };
    const mounted = mountHook(
      [{ id: "note-1", category_path: ["Work"] }],
      storage
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mounted.getCurrent()).toMatchObject({
      loading: false,
      error: "read failed",
      hierarchyData: null,
      resolvedNoteAssociations: { by_note_id: {} },
    });
    expect(storage.saveHierarchyData).not.toHaveBeenCalled();

    mounted.unmount();
  });
});
