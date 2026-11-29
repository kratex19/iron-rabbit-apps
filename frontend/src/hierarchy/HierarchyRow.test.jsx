import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HierarchyRow from "./HierarchyRow";

describe("isolated hierarchy row", () => {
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

  test.each([
    ["main", "M", "M", "folder", "text-red-300"],
    ["subcategory", "SC", "SC", "palette", "text-blue-300"],
    ["level", "L", "L3", "layers", "text-emerald-300"],
    ["sublevel", "SL", "SL2", "list", "text-amber-300"],
    ["branch", "BR", "BR", "git-branch", "text-purple-300"],
  ])("shows the correct type, label, icon and color for %s", (id, type, label, icon, color) => {
    act(() => {
      root.render(
        <HierarchyRow
          node={{ id, type, label, name: `Example ${type}`, icon, accordion_open: false }}
        />
      );
    });

    expect(container.querySelector(`[data-testid="hierarchy-row-${id}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="hierarchy-type-${id}"]`).textContent).toBe(label);
    expect(container.querySelector(`[data-testid="hierarchy-icon-${id}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="hierarchy-type-${id}"]`).className).toContain(color);
    expect(container.textContent).toContain(`Example ${type}`);
  });

  test("keeps an icon visible when an accordion row is collapsed", () => {
    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "main", type: "M", label: "M", name: "School Supplies", icon: "folder", accordion_open: false }}
          onToggle={() => {}}
        />
      );
    });

    expect(container.querySelector('[data-testid="hierarchy-icon-main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-row-main"]').getAttribute("aria-expanded")).toBe("false");
  });

  test("only Main Category and Subcategory rows receive accordion controls", () => {
    const onToggle = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "level", type: "L", label: "L1", name: "Writing", icon: "pencil", accordion_open: false }}
          onToggle={onToggle}
        />
      );
    });

    expect(container.querySelector("button")).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
  });

  test("returns no row for an unsupported hierarchy type", () => {
    act(() => {
      root.render(<HierarchyRow node={{ id: "bad", type: "UNKNOWN", name: "Invalid" }} />);
    });

    expect(container.firstChild).toBeNull();
  });
});
