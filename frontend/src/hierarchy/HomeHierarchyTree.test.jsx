import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HomeHierarchyTree from "./HomeHierarchyTree";

jest.mock("../notes/AccordionNoteItem", () => function MockAccordionNoteItem({
  note,
  onEdit,
}) {
  return (
    <div data-testid={`mock-note-${note.id}`}>
      {note.title}
      <button type="button" onClick={() => onEdit?.(note)}>Edit note</button>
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

  test("persists accordion changes using the permanent node ID", () => {
    const onToggleAccordion = jest.fn();
    act(() => root.render(
      <HomeHierarchyTree tree={makeTree()} onToggleAccordion={onToggleAccordion} />
    ));

    act(() => container.querySelector('[data-testid="hierarchy-row-main-1"]').click());

    expect(onToggleAccordion).toHaveBeenCalledWith("main-1", true);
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

  test("returns no tree markup for invalid tree input", () => {
    act(() => root.render(<HomeHierarchyTree tree={null} />));
    expect(container.firstChild).toBeNull();
  });
});
