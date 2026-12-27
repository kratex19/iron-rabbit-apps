import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HierarchyTrashModal from "./HierarchyTrashModal";

jest.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => open ? <div data-testid="dialog-root">{children}</div> : null,
  DialogContent: ({ children, ...props }) => <div {...props}>{children}</div>,
  DialogDescription: ({ children, ...props }) => <p {...props}>{children}</p>,
  DialogHeader: ({ children, ...props }) => <header {...props}>{children}</header>,
  DialogTitle: ({ children, ...props }) => <h2 {...props}>{children}</h2>,
}));

jest.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }) => <button {...props}>{children}</button>,
}));

describe("HierarchyTrashModal", () => {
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

  test("renders the empty state when there are no trashed hierarchy entries", () => {
    act(() => root.render(
      <HierarchyTrashModal isOpen trash={[]} onClose={jest.fn()} />
    ));

    expect(container.querySelector('[data-testid="hierarchy-trash-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-trash-empty"]').textContent)
      .toContain("Hierarchy Trash is empty.");
    expect(container.querySelector('[data-testid="hierarchy-trash-list"]')).toBeNull();
  });

  test("shows subtree details and restores using the original Trash index", async () => {
    const onRestore = jest.fn().mockResolvedValue(undefined);
    const trash = [
      {
        root_id: "main-work",
        original_parent_id: "root-parent",
        trashed_at: "2026-11-30T15:30:00.000Z",
        nodes: {
          "main-work": { id: "main-work", name: "Work", type: "M" },
          "sub-work": { id: "sub-work", name: "Projects", type: "SC" },
        },
      },
    ];

    act(() => root.render(
      <HierarchyTrashModal isOpen trash={trash} onRestore={onRestore} />
    ));

    const entry = container.querySelector('[data-testid="hierarchy-trash-entry-0"]');
    expect(entry).not.toBeNull();
    expect(entry.getAttribute("data-hierarchy-root-id")).toBe("main-work");
    expect(entry.textContent).toContain("Work");
    expect(entry.textContent).toContain("M · 2 items");
    expect(entry.textContent).toContain("Root ID: main-work");
    expect(entry.textContent).toContain("Original parent ID: root-parent");
    expect(entry.textContent).toContain("Trashed");

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-trash-restore-0"]').click();
      await Promise.resolve();
    });

    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledWith({
      root_id: "main-work",
      trashed_at: "2026-11-30T15:30:00.000Z",
    });
  });

  test("shows a restore failure without losing the Trash entry", async () => {
    const onRestore = jest.fn().mockRejectedValue(new Error("Restore conflict"));
    const trash = [{
      root_id: "subcategory-school",
      original_parent_id: null,
      trashed_at: "2026-11-30T15:30:00.000Z",
      nodes: {
        "subcategory-school": { id: "subcategory-school", name: "School", type: "SC" },
      },
    }];

    act(() => root.render(
      <HierarchyTrashModal isOpen trash={trash} onRestore={onRestore} />
    ));

    await act(async () => {
      container.querySelector('[data-testid="hierarchy-trash-restore-0"]').click();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="hierarchy-trash-error"]').textContent)
      .toContain("Restore conflict");
    expect(container.querySelector('[data-testid="hierarchy-trash-entry-0"]')).not.toBeNull();
  });

  test("requires confirmation before permanently deleting an entry", async () => {
    const onPermanentlyDelete = jest.fn().mockResolvedValue(undefined);
    const entry = {
      root_id: "main-old",
      original_parent_id: null,
      original_position: 0,
      trashed_at: "2026-12-01T10:00:00.000Z",
      nodes: { "main-old": { id: "main-old", name: "Old", type: "M", children_ids: [] } },
    };
    act(() => root.render(
      <HierarchyTrashModal isOpen trash={[entry]} onPermanentlyDelete={onPermanentlyDelete} />
    ));
    act(() => container.querySelector('[data-testid="hierarchy-trash-delete-0"]').click());
    expect(onPermanentlyDelete).not.toHaveBeenCalled();
    expect(container.textContent).toContain("This cannot be undone");
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-trash-delete-confirm"]').click();
      await Promise.resolve();
    });
    expect(onPermanentlyDelete).toHaveBeenCalledWith({
      root_id: "main-old",
      trashed_at: "2026-12-01T10:00:00.000Z",
    });
  });

  test("requires confirmation before emptying hierarchy Trash", async () => {
    const onEmptyTrash = jest.fn().mockResolvedValue(undefined);
    const entry = {
      root_id: "main-old",
      trashed_at: "2026-12-01T10:00:00.000Z",
      nodes: { "main-old": { id: "main-old", name: "Old", type: "M", children_ids: [] } },
    };
    act(() => root.render(
      <HierarchyTrashModal isOpen trash={[entry]} onEmptyTrash={onEmptyTrash} />
    ));
    act(() => container.querySelector('[data-testid="hierarchy-trash-empty-action"]').click());
    expect(onEmptyTrash).not.toHaveBeenCalled();
    await act(async () => {
      container.querySelector('[data-testid="hierarchy-trash-delete-confirm"]').click();
      await Promise.resolve();
    });
    expect(onEmptyTrash).toHaveBeenCalledWith([{
      root_id: "main-old",
      trashed_at: "2026-12-01T10:00:00.000Z",
    }]);
  });

  test("displays loading and parent-provided errors", () => {
    act(() => root.render(
      <HierarchyTrashModal
        isOpen
        loading
        error="Unable to load hierarchy Trash"
        trash={[]}
      />
    ));

    expect(container.textContent).toContain("Loading hierarchy Trash");
    expect(container.querySelector('[data-testid="hierarchy-trash-error"]').textContent)
      .toContain("Unable to load hierarchy Trash");
  });

  test("does not render the dialog when closed", () => {
    act(() => root.render(
      <HierarchyTrashModal isOpen={false} trash={[]} />
    ));

    expect(container.querySelector('[data-testid="hierarchy-trash-modal"]')).toBeNull();
  });
});
