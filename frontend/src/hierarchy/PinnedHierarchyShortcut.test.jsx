import React, { act } from "react";
import { createRoot } from "react-dom/client";
import PinnedHierarchyShortcut from "./PinnedHierarchyShortcut";

describe("PinnedHierarchyShortcut", () => {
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

  test("opens the original permanent-ID node and unpins by that same ID", () => {
    const onOpen = jest.fn();
    const onUnpin = jest.fn();
    const shortcut = {
      nodeId: "permanent-subcategory-id",
      type: "SC",
      name: "Pencils",
      label: "SC",
      path: [
        { id: "main-id", type: "M", name: "School Supplies", label: "M" },
        { id: "level-id", type: "L", name: "Writing", label: "L1" },
        { id: "permanent-subcategory-id", type: "SC", name: "Pencils", label: "SC" },
      ],
    };

    act(() => root.render(
      <PinnedHierarchyShortcut
        shortcut={shortcut}
        onOpen={onOpen}
        onUnpin={onUnpin}
      />
    ));

    expect(container.textContent).toContain("Pencils");
    expect(container.textContent).toContain("School Supplies › Writing › Pencils");
    expect(container.querySelector('[data-testid="pinned-hierarchy-item-permanent-subcategory-id"]'))
      .not.toBeNull();

    act(() => {
      container.querySelector('[data-testid="pinned-hierarchy-open-permanent-subcategory-id"]').click();
      container.querySelector('[data-testid="pinned-hierarchy-unpin-permanent-subcategory-id"]').click();
    });

    expect(onOpen).toHaveBeenCalledWith("permanent-subcategory-id");
    expect(onUnpin).toHaveBeenCalledWith("permanent-subcategory-id");
  });

  test("does not render a shortcut without a permanent node ID", () => {
    act(() => root.render(
      <PinnedHierarchyShortcut shortcut={{ name: "Invalid" }} />
    ));

    expect(container.querySelector('[data-testid^="pinned-hierarchy-item-"]')).toBeNull();
  });
});
