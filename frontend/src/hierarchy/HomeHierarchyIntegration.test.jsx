import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HomeHierarchyIntegration from "./HomeHierarchyIntegration";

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

  test("renders an empty safe tree when render data is omitted or invalid", () => {
    act(() => root.render(<HomeHierarchyIntegration renderData={null} />));

    expect(container.querySelector('[data-testid="home-hierarchy-tree"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="home-hierarchy-unresolved-notes"]'))
      .toBeNull();
  });
});
