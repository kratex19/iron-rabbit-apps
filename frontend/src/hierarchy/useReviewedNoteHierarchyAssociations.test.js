import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import {
  addHierarchyNode,
  createEmptyHierarchy,
} from "./hierarchyModel";
import {
  useReviewedNoteHierarchyAssociations,
} from "./useReviewedNoteHierarchyAssociations";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeHierarchy() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "Work",
    id: "permanent-work",
  });
  return hierarchy;
}

function mountHook(initialProps) {
  const container = document.createElement("div");
  const root = createRoot(container);
  let current;

  function TestComponent(props) {
    current = useReviewedNoteHierarchyAssociations(
      props.notes,
      props.associations,
      props.hierarchyState
    );
    return null;
  }

  act(() => {
    root.render(<TestComponent {...initialProps} />);
  });

  return {
    getCurrent: () => current,
    rerender: props => act(() => {
      root.render(<TestComponent {...props} />);
    }),
    unmount: () => act(() => root.unmount()),
  };
}

describe("useReviewedNoteHierarchyAssociations", () => {
  test("exposes reviewed matches as derived read-only state", () => {
    const notes = [
      { id: "note-1", category_path: ["Work"], title: "Keep unchanged" },
      { id: "note-2", category_path: ["Other"] },
    ];
    const originalNotes = JSON.parse(JSON.stringify(notes));
    const associations = {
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
    };
    const mounted = mountHook({
      notes,
      associations,
      hierarchyState: makeHierarchy(),
    });

    expect(mounted.getCurrent()).toEqual({
      by_note_id: {
        "note-1": associations.by_note_id["note-1"],
      },
    });
    expect(notes).toEqual(originalNotes);

    mounted.unmount();
  });

  test("updates derived matches when note inputs change", () => {
    const associations = {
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
    };
    const hierarchyState = makeHierarchy();
    const mounted = mountHook({
      notes: [{ id: "note-1", category_path: ["Work"] }],
      associations,
      hierarchyState,
    });

    expect(mounted.getCurrent().by_note_id["note-1"]).toBeDefined();

    mounted.rerender({
      notes: [{ id: "note-1", category_path: ["Archived"] }],
      associations,
      hierarchyState,
    });

    expect(mounted.getCurrent()).toEqual({ by_note_id: {} });

    mounted.unmount();
  });

  test("treats missing notes as an empty collection", () => {
    const mounted = mountHook({
      notes: null,
      associations: null,
      hierarchyState: null,
    });

    expect(mounted.getCurrent()).toEqual({ by_note_id: {} });

    mounted.unmount();
  });
});
