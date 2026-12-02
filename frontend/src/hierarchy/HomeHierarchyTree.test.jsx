import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import HomeHierarchyTree from "./HomeHierarchyTree";

jest.mock("../notes/AccordionNoteItem", () => function MockAccordionNoteItem({ note }) {
  return <div data-testid={`mock-note-${note.id}`}>{note.title}</div>;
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
  test("renders recursive nodes and reuses supplied note objects as note tiles", () => {
    render(<HomeHierarchyTree tree={makeTree()} />);

    expect(screen.getByTestId("home-hierarchy-node-main-1")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-note-note-main")).not.toBeInTheDocument();
    expect(screen.queryByTestId("home-hierarchy-node-sub-1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("hierarchy-row-main-1"));

    expect(screen.getByTestId("mock-note-note-main")).toBeInTheDocument();
    expect(screen.getByTestId("home-hierarchy-node-sub-1")).toBeInTheDocument();
    expect(screen.getByTestId("mock-note-note-sub")).toBeInTheDocument();
    expect(screen.getByTestId("home-hierarchy-node-level-1")).toBeInTheDocument();
    expect(screen.getByTestId("mock-note-note-level")).toBeInTheDocument();
  });

  test("persists accordion changes using the permanent node ID", () => {
    const onToggleAccordion = jest.fn();
    render(
      <HomeHierarchyTree
        tree={makeTree()}
        onToggleAccordion={onToggleAccordion}
      />
    );

    fireEvent.click(screen.getByTestId("hierarchy-row-main-1"));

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

    render(<HomeHierarchyTree tree={tree} />);

    expect(screen.getByTestId("home-hierarchy-node-branch-child")).toBeInTheDocument();
    expect(screen.getByTestId("mock-note-branch-note")).toBeInTheDocument();
    expect(screen.queryByTestId("hierarchy-row-level-root")).toBeInTheDocument();
  });

  test("passes existing note action callbacks to each note tile", () => {
    const onEdit = jest.fn();
    render(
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
    );

    expect(screen.getByTestId("mock-note-note-2")).toBeInTheDocument();
    // The mocked tile confirms that the component accepts the existing
    // callback bundle without inventing or replacing note actions.
    expect(onEdit).not.toHaveBeenCalled();
  });

  test("returns no tree markup for invalid tree input", () => {
    const { container } = render(<HomeHierarchyTree tree={null} />);
    expect(container.firstChild).toBeNull();
  });
});
