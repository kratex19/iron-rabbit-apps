import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import NoteHierarchyAssociationReview from "./NoteHierarchyAssociationReview";
import {
  addHierarchyNode,
  createEmptyHierarchy,
} from "./hierarchyModel";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeHierarchyData() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "Work",
    id: "permanent-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: "SC",
    name: "Projects",
    parentId: "permanent-work",
    id: "permanent-projects",
  });
  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: { version: 1, by_note_id: {} },
  };
}

function makeTwoRootHierarchyData() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "Work",
    id: "permanent-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "Office",
    id: "permanent-office",
  });
  return {
    version: 1,
    hierarchy,
    trash: [],
    note_associations: { version: 1, by_note_id: {} },
  };
}

const twoCategoryLegacyTree = {
  Work: { id: "legacy-work", children: {} },
  Office: { id: "legacy-office", children: {} },
};

const legacyTree = {
  Work: {
    id: "legacy-work",
    children: {
      Projects: {
        id: "legacy-projects",
        children: {},
      },
    },
  },
};

function changeSelect(container, testId, value) {
  const select = container.querySelector(`[data-testid="${testId}"]`);
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("NoteHierarchyAssociationReview", () => {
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

  test("requires explicit target and type approval before saving", async () => {
    const onSave = jest.fn().mockResolvedValue({ savedNoteIds: ["note-work"] });
    const notes = [
      { id: "note-work", title: "Work note", category_path: ["Work"] },
    ];

    await act(async () => {
      root.render(
        <NoteHierarchyAssociationReview
          notes={notes}
          legacyTree={legacyTree}
          hierarchyData={makeHierarchyData()}
          onSave={onSave}
        />
      );
    });

    const save = container.querySelector('[data-testid="save-reviewed-note-associations"]');
    expect(save.disabled).toBe(true);
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      changeSelect(container, "association-target-select-legacy-work", "permanent-work");
    });
    expect(save.disabled).toBe(true);

    await act(async () => {
      changeSelect(container, "association-type-select-legacy-work", "M");
    });
    expect(save.disabled).toBe(false);
    expect(save.textContent).toContain("Save 1 reviewed link");

    await act(async () => {
      save.click();
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].results[0]).toMatchObject({
      note_id: "note-work",
      proposed_hierarchy_node_id: "permanent-work",
      approved_type: "M",
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    });
    expect(container.querySelector('[role="status"]').textContent)
      .toContain("Saved 1 reviewed note association");
  });

  test("rejects a type approval that does not match the selected target", async () => {
    const onSave = jest.fn();
    await act(async () => {
      root.render(
        <NoteHierarchyAssociationReview
          notes={[{ id: "note-work", category_path: ["Work"] }]}
          legacyTree={legacyTree}
          hierarchyData={makeHierarchyData()}
          onSave={onSave}
        />
      );
    });

    await act(async () => {
      changeSelect(container, "association-target-select-legacy-work", "permanent-work");
      changeSelect(container, "association-type-select-legacy-work", "SC");
    });

    expect(container.querySelector('[data-testid="association-review-status-legacy-work"]').textContent)
      .toBe("Approved type does not match the selected target");
    expect(container.querySelector('[data-testid="save-reviewed-note-associations"]').disabled)
      .toBe(true);
    expect(onSave).not.toHaveBeenCalled();
  });

  test("keeps stale note paths unresolved and prevents duplicate note IDs from being saved", async () => {
    const onSave = jest.fn();
    const notes = [
      { id: "duplicate-note", category_path: ["Work"] },
      { id: "duplicate-note", category_path: ["Work"] },
      { id: "stale-note", category_path: ["Work", "Renamed"] },
    ];

    await act(async () => {
      root.render(
        <NoteHierarchyAssociationReview
          notes={notes}
          legacyTree={legacyTree}
          hierarchyData={makeHierarchyData()}
          onSave={onSave}
        />
      );
    });

    await act(async () => {
      changeSelect(container, "association-target-select-legacy-work", "permanent-work");
      changeSelect(container, "association-type-select-legacy-work", "M");
    });

    expect(container.querySelector('[data-testid="duplicate-proposed-note-ids"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="save-reviewed-note-associations"]').disabled)
      .toBe(true);
    expect(container.textContent).toContain("1 unresolved note(s) remain untouched");
    expect(container.textContent).toContain("2 proposed note(s) blocked by missing or duplicate IDs.");
    expect(onSave).not.toHaveBeenCalled();
  });

  test("blocks two legacy categories mapped to one target until the reviewer resolves the collision", async () => {
    const onSave = jest.fn();
    const notes = [
      { id: "note-work", category_path: ["Work"] },
      { id: "note-office", category_path: ["Office"] },
    ];

    await act(async () => {
      root.render(
        <NoteHierarchyAssociationReview
          notes={notes}
          legacyTree={twoCategoryLegacyTree}
          hierarchyData={makeTwoRootHierarchyData()}
          onSave={onSave}
        />
      );
    });

    await act(async () => {
      changeSelect(container, "association-target-select-legacy-work", "permanent-work");
      changeSelect(container, "association-type-select-legacy-work", "M");
      changeSelect(container, "association-target-select-legacy-office", "permanent-work");
      changeSelect(container, "association-type-select-legacy-office", "M");
    });

    expect(container.querySelector('[data-testid="association-review-status-legacy-work"]').textContent)
      .toBe("Target is selected for more than one legacy category");
    expect(container.querySelector('[data-testid="association-review-status-legacy-office"]').textContent)
      .toBe("Target is selected for more than one legacy category");
    expect(container.querySelector('[data-testid="save-reviewed-note-associations"]').disabled)
      .toBe(true);
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      changeSelect(container, "association-target-select-legacy-office", "permanent-office");
    });

    expect(container.querySelector('[data-testid="association-review-status-legacy-work"]').textContent)
      .toBe("Ready to save");
    expect(container.querySelector('[data-testid="association-review-status-legacy-office"]').textContent)
      .toBe("Ready to save");
    expect(container.querySelector('[data-testid="save-reviewed-note-associations"]').disabled)
      .toBe(false);
  });

  test("does not offer saving when the permanent hierarchy is invalid", async () => {
    await act(async () => {
      root.render(
        <NoteHierarchyAssociationReview
          notes={[{ id: "note-work", category_path: ["Work"] }]}
          legacyTree={legacyTree}
          hierarchyData={null}
          onSave={jest.fn()}
        />
      );
    });

    expect(container.querySelector('[role="alert"]').textContent)
      .toContain("saved permanent hierarchy is not valid");
    expect(container.querySelector('[data-testid="save-reviewed-note-associations"]').disabled)
      .toBe(true);
  });
});
