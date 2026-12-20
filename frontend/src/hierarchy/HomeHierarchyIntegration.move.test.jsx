import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import HomeHierarchyIntegration from "./HomeHierarchyIntegration";

jest.mock("./HomeHierarchyTree", () => function MockHomeHierarchyTree(props) {
  return (
    <button
      type="button"
      data-testid="invoke-hierarchy-move"
      data-move-callback-available={typeof props.onMoveNode === "function"}
      onClick={() => props.onMoveNode?.("node-child", "node-parent", 2)}
    >
      Move node
    </button>
  );
});

describe("HomeHierarchyIntegration movement bridge", () => {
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

  test("forwards permanent IDs, destination position, and current hierarchy snapshot", () => {
    const hierarchySnapshot = {
      revision: 12,
      roots: [{ id: "node-parent" }],
    };
    const onMoveNode = jest.fn();

    act(() => root.render(
      <HomeHierarchyIntegration
        hierarchySnapshot={hierarchySnapshot}
        onMoveNode={onMoveNode}
      />
    ));

    act(() => {
      container.querySelector('[data-testid="invoke-hierarchy-move"]').click();
    });

    expect(container.querySelector('[data-testid="invoke-hierarchy-move"]')
      .getAttribute("data-move-callback-available")).toBe("true");
    expect(onMoveNode).toHaveBeenCalledTimes(1);
    expect(onMoveNode).toHaveBeenCalledWith(
      "node-child",
      "node-parent",
      2,
      hierarchySnapshot
    );
  });

  test("does not expose a move callback when storage movement is unavailable", () => {
    act(() => root.render(<HomeHierarchyIntegration />));

    const moveControl = container.querySelector('[data-testid="invoke-hierarchy-move"]');
    expect(moveControl).not.toBeNull();
    expect(moveControl.getAttribute("data-move-callback-available")).toBe("false");
    act(() => moveControl.click());
  });
});
