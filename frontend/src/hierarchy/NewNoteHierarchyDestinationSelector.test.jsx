import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";
import NewNoteHierarchyDestinationSelector, {
  buildDestinationOptions,
} from "./NewNoteHierarchyDestinationSelector";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeHierarchyData() {
  return {
    hierarchy: {
      root_ids: ["main-work", "main-personal"],
      nodes: {
        "main-work": {
          id: "main-work",
          type: "M",
          name: "Work",
          children_ids: ["sub-projects"],
        },
        "sub-projects": {
          id: "sub-projects",
          type: "SC",
          name: "Projects",
          children_ids: ["level-current"],
        },
        "level-current": {
          id: "level-current",
          type: "L",
          name: "Current",
          children_ids: [],
        },
        "main-personal": {
          id: "main-personal",
          type: "M",
          name: "Personal",
          children_ids: [],
        },
      },
    },
  };
}

function mountSelector(props = {}) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onChange = jest.fn();

  act(() => {
    root.render(
      <NewNoteHierarchyDestinationSelector
        hierarchyData={makeHierarchyData()}
        onChange={onChange}
        {...props}
      />
    );
  });

  return {
    container,
    onChange,
    select: container.querySelector("select"),
    choose(value) {
      act(() => {
        this.select.value = value;
        this.select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    },
    unmount() {
      act(() => root.unmount());
    },
  };
}

describe("NewNoteHierarchyDestinationSelector", () => {
  test("builds permanent-ID choices for every reachable hierarchy node", () => {
    expect(buildDestinationOptions(makeHierarchyData())).toEqual([
      {
        id: "main-work",
        type: "M",
        path: ["Work"],
        label: "Work",
      },
      {
        id: "sub-projects",
        type: "SC",
        path: ["Work", "Projects"],
        label: "Work / Projects",
      },
      {
        id: "level-current",
        type: "L",
        path: ["Work", "Projects", "Current"],
        label: "Work / Projects / Current",
      },
      {
        id: "main-personal",
        type: "M",
        path: ["Personal"],
        label: "Personal",
      },
    ]);
  });

  test("emits the selected permanent ID, type, and expected path", () => {
    const mounted = mountSelector();

    mounted.choose("sub-projects");

    expect(mounted.onChange).toHaveBeenCalledWith({
      targetNodeId: "sub-projects",
      targetNodeType: "SC",
      expectedTargetPath: ["Work", "Projects"],
    });

    mounted.unmount();
  });

  test("clearing the selection emits null", () => {
    const mounted = mountSelector({
      value: {
        targetNodeId: "main-work",
        targetNodeType: "M",
        expectedTargetPath: ["Work"],
      },
    });

    mounted.choose("");

    expect(mounted.onChange).toHaveBeenCalledWith(null);
    mounted.unmount();
  });

  test("disables selection while hierarchy data is loading or unavailable", () => {
    const loading = mountSelector({ loading: true });
    expect(loading.select.disabled).toBe(true);
    loading.unmount();

    const unavailable = mountSelector({ hierarchyData: null });
    expect(unavailable.select.disabled).toBe(true);
    unavailable.unmount();
  });

  test("creates a Main Category independently and selects its permanent ID", async () => {
    const onCreateMainCategory = jest.fn().mockResolvedValue({ nodeId: "main-garden" });
    const mounted = mountSelector({ onCreateMainCategory });

    const input = mounted.container.querySelector('input[aria-label="New Main Category name"]');
    const button = mounted.container.querySelector('button');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      ).set;
      setter.call(input, "Garden");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      button.click();
    });

    expect(onCreateMainCategory).toHaveBeenCalledWith(
      "Garden",
      JSON.stringify(makeHierarchyData().hierarchy)
    );
    expect(mounted.onChange).toHaveBeenCalledWith({
      targetNodeId: "main-garden",
      targetNodeType: "M",
      expectedTargetPath: ["Garden"],
    });
    mounted.unmount();
  });

  test("does not offer malformed or unreachable hierarchy records", () => {
    const malformed = {
      hierarchy: {
        root_ids: ["missing", "valid"],
        nodes: {
          valid: {
            id: "valid",
            type: "M",
            name: "Valid",
            children_ids: ["loop"],
          },
          loop: {
            id: "loop",
            type: "SC",
            name: "Loop",
            children_ids: ["valid"],
          },
        },
      },
    };

    expect(buildDestinationOptions(malformed)).toEqual([
      { id: "valid", type: "M", path: ["Valid"], label: "Valid" },
      { id: "loop", type: "SC", path: ["Valid", "Loop"], label: "Valid / Loop" },
    ]);
  });
});
