import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HierarchyNodeEditor from "./HierarchyNodeEditor";

describe("HierarchyNodeEditor", () => {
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

  test("offers only Main Category at the root and submits a trimmed name", async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    act(() => root.render(
      <HierarchyNodeEditor onSave={onSave} onCancel={jest.fn()} />
    ));

    const options = Array.from(
      container.querySelector('[data-testid="hierarchy-create-type"]').options
    ).map(option => option.value);
    expect(options).toEqual(["M"]);

    const input = container.querySelector('[data-testid="hierarchy-editor-name"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      ).set;
      setter.call(input, "  Personal  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('button[type="submit"]').click();
    });

    expect(onSave).toHaveBeenCalledWith({
      type: "M",
      name: "Personal",
      parentId: null,
    });
  });

  test("uses model-approved child choices for the selected parent type", () => {
    act(() => root.render(
      <HierarchyNodeEditor
        parentId="main-1"
        parentType="M"
        onSave={jest.fn()}
        onCancel={jest.fn()}
      />
    ));

    const options = Array.from(
      container.querySelector('[data-testid="hierarchy-create-type"]').options
    ).map(option => option.value);
    expect(options).toEqual(["L", "SC", "BR"]);
    expect(container.querySelector('[data-testid="hierarchy-create-type"]').value).toBe("L");

    act(() => root.render(
      <HierarchyNodeEditor
        parentId="level-1"
        parentType="L"
        onSave={jest.fn()}
        onCancel={jest.fn()}
      />
    ));
    const levelOptions = Array.from(
      container.querySelector('[data-testid="hierarchy-create-type"]').options
    ).map(option => option.value);
    expect(levelOptions).toEqual(["L", "SL", "SC", "BR"]);
    expect(container.querySelector('[data-testid="hierarchy-create-type"]').value).toBe("SC");
  });

  test("renames by permanent node ID without exposing a type selector", async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    act(() => root.render(
      <HierarchyNodeEditor
        mode="rename"
        node={{ id: "school", type: "M", name: "School" }}
        onSave={onSave}
        onCancel={jest.fn()}
      />
    ));

    expect(container.querySelector('[data-testid="hierarchy-create-type"]')).toBeNull();
    const input = container.querySelector('[data-testid="hierarchy-editor-name"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      ).set;
      setter.call(input, "School & Office");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('button[type="submit"]').click();
    });

    expect(onSave).toHaveBeenCalledWith({
      nodeId: "school",
      name: "School & Office",
    });
  });

  test("does not render a create editor when the parent type has no allowed children", () => {
    act(() => root.render(
      <HierarchyNodeEditor
        parentId="unknown"
        parentType="UNKNOWN"
        onSave={jest.fn()}
        onCancel={jest.fn()}
      />
    ));
    expect(container.firstChild).toBeNull();
  });
});
