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
    ["level-1", "L", "L1", "layers", "text-emerald-300"],
    ["level-2", "L", "L2", "layers", "text-emerald-300"],
    ["level-3", "L", "L3", "layers", "text-emerald-300"],
    ["level-4", "L", "L4", "layers", "text-emerald-300"],
    ["level-5", "L", "L5", "layers", "text-emerald-300"],
    ["level-6", "L", "L6", "layers", "text-emerald-300"],
    ["level-4078", "L", "L4,078", "layers", "text-emerald-300"],
    ["nested-subcategory", "Sc", "Sc", "folder-open", "text-cyan-300"],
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
    expect(container.querySelector(`[data-testid="hierarchy-icon-${id}"]`).getAttribute("class")).toContain(color);
    expect(container.querySelector(`[data-testid="hierarchy-type-${id}"]`).className).toContain(color);
    expect(container.textContent).toContain(`Example ${type}`);
  });

  test.each(["M", "SC", "L", "SL", "BR"])(
    "provides a default type icon when a saved icon is missing: %s",
    (type) => {
      const nodeId = `default-icon-${type}`;
      act(() => {
        root.render(
          <HierarchyRow
            node={{
              id: nodeId,
              type,
              label: type,
              name: `Example ${type}`,
              icon: null,
            }}
          />
        );
      });

      expect(container.querySelector(`[data-testid="hierarchy-icon-${nodeId}"]`))
        .not.toBeNull();
      expect(container.querySelector(`[data-testid="hierarchy-icon-placeholder-${nodeId}"]`))
        .toBeNull();
    }
  );

  test.each([true, false])("semantic hierarchy plus colors bypass neutral brightness (dark=%s)", (isDark) => {
    const types = ["M", "SC", "Sc", "L", "SL", "BR"];
    act(() => {
      root.render(
        <>
          {types.map(type => (
            <HierarchyRow
              key={type}
              node={{ id: type, type, label: type, name: type }}
              isDark={isDark}
              onCreateChild={() => {}}
              onTrash={() => {}}
            />
          ))}
        </>
      );
    });

    const brightnessNeutralClass = /text-(?:white|slate-|gray-|neutral-|zinc-)/;
    for (const type of types) {
      const green = container.querySelector(`[data-testid="hierarchy-create-child-${type}"]`);
      const blue = container.querySelector(`[data-testid="hierarchy-blue-plus-${type}"]`);
      const trash = container.querySelector(`[data-testid="hierarchy-trash-${type}"]`);
      expect(blue).not.toBeNull();
      expect(blue.className).toContain(isDark ? "text-sky-400" : "text-sky-600");
      expect(blue.className).not.toMatch(brightnessNeutralClass);
      expect(trash.className).toMatch(brightnessNeutralClass);

      if (type === "BR") {
        expect(green).toBeNull();
      } else {
        expect(green).not.toBeNull();
        expect(green.className).toContain(isDark ? "text-emerald-400" : "text-emerald-600");
        expect(green.className).not.toMatch(brightnessNeutralClass);
      }
    }
  });

  test.each([
    ["M", "red", "239,68,68"],
    ["SC", "blue", "96,165,250"],
    ["Sc", "cyan", "34,211,238"],
    ["L", "emerald", "52,211,153"],
    ["SL", "amber", "251,191,36"],
    ["BR", "purple", "168,85,247"],
  ])("brightens only type borders and preserves the existing new-row glow color for %s", (type, color, glow) => {
    for (const isDark of [true, false]) {
      act(() => {
        root.render(
          <HierarchyRow
            node={{ id: "border-test", type, label: type, name: "Example", hierarchy_new_glow: true }}
            isDark={isDark}
          />
        );
      });

      const frame = container.querySelector('[data-testid="hierarchy-row-frame-border-test"]');
      const badge = container.querySelector('[data-testid="hierarchy-type-border-test"]');
      const border = `border-${color}-400/75`;
      expect(frame.className).toContain(border);
      expect(badge.className).toContain(border);
      expect(frame.className).toContain(isDark ? "bg-white/[0.03]" : "bg-white");
      expect(badge.className).toContain(`bg-${color}-500/15`);
      expect(badge.className).toContain(`text-${color}-300`);
      expect(frame.className).toContain("hierarchy-new-row");
      expect(frame.style.getPropertyValue("--hierarchy-new-glow")).toBe(glow);
      expect(frame.className).not.toMatch(/border-white\/10|border-gray-200/);
    }
  });

  test.each([
    ["SC", "Sc", "Sc"],
    ["Sc", "BR", "BR"],
    ["L", "L", "L"],
    ["L", "BR", "BR"],
    ["SL", "L", "L"],
    ["SL", "BR", "BR"],
    ["L", "SC", "SL"],
    ["SL", null, "SL"],
  ])("green plus uses the permitted remembered type for %s (%s)", (type, remembered, expected) => {
    const onCreateChild = jest.fn();
    act(() => root.render(
      <HierarchyRow
        node={{ id: "quick-add", name: "Example", type, green_plus_last_child_type: remembered }}
        onCreateChild={onCreateChild}
      />
    ));
    const green = container.querySelector('[data-testid="hierarchy-create-child-quick-add"]');
    expect(green.getAttribute("aria-label")).toBe(`Add ${expected} child to Example`);
    act(() => green.click());
    expect(onCreateChild).toHaveBeenCalledWith("quick-add", type, expected);
  });

  test("semantic hierarchy plus on M offers only SC", () => {
    const onCreateChild = jest.fn();
    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "main-plus", type: "M", label: "M", name: "School Supplies" }}
          onCreateChild={onCreateChild}
        />
      );
    });

    const green = container.querySelector('[data-testid="hierarchy-create-child-main-plus"]');
    const blue = container.querySelector('[data-testid="hierarchy-blue-plus-main-plus"]');
    act(() => green.click());
    expect(onCreateChild).toHaveBeenCalledWith("main-plus", "M", "SC");
    act(() => blue.click());
    const select = container.querySelector('[data-testid="hierarchy-child-type-dropdown-main-plus"]');
    expect([...select.options].map(option => option.value)).toEqual(["", "SC"]);
    act(() => {
      select.value = "SC";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onCreateChild).toHaveBeenNthCalledWith(2, "main-plus", "M", "SC");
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

  test("all hierarchy row types receive accordion controls", () => {
    const onToggle = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "level", type: "L", label: "L1", name: "Writing", icon: "pencil", accordion_open: false }}
          onToggle={onToggle}
        />
      );
    });

    expect(container.querySelector('[data-testid="hierarchy-row-level"]')
      .getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[data-testid="hierarchy-chevron-level"]')).not.toBeNull();
  });

  test("keeps the drag handle, category content, and actions in one unbroken row", () => {
    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "main-frame", type: "M", label: "M", name: "Home", pinned: false }}
          onToggle={() => {}}
          dragHandleProps={{}}
          onCreateChild={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onReportGlitch={() => {}}
          onTrash={() => {}}
        />
      );
    });

    const frame = container.querySelector('[data-testid="hierarchy-row-frame-main-frame"]');
    const row = container.querySelector('[data-testid="hierarchy-row-main-frame"]');
    const drag = container.querySelector('[data-testid="hierarchy-drag-handle-main-frame"]');
    const actionGroup = container.querySelector('[data-testid="hierarchy-row-actions-main-frame"]');
    const add = container.querySelector('[data-testid="hierarchy-create-child-main-frame"]');
    const actions = [...actionGroup.querySelectorAll("button")];
    const type = container.querySelector('[data-testid="hierarchy-type-main-frame"]');
    const icon = container.querySelector('[data-testid="hierarchy-icon-main-frame"]');

    expect(frame.className).toContain("border");
    expect(row.parentElement).toBe(frame);
    expect(drag.parentElement).toBe(frame);
    expect(actionGroup.parentElement).toBe(frame);
    expect(row.contains(type)).toBe(true);
    expect(row.contains(icon)).toBe(true);
    expect(row.className).toContain("bg-transparent");
    expect(row.className).toContain("border-0");
    expect(row.className).toContain("rounded-none");
    expect(drag.className).toContain("bg-transparent");
    expect(drag.className).toContain("border-0");
    expect(drag.className).toContain("rounded-none");
    expect(add.className).toContain("text-emerald-400");
    actions.forEach(action => {
      expect(action.className).not.toMatch(/text-(amber|orange)-/);
      expect(action.className).toContain("bg-transparent");
      expect(action.className).toContain("border-0");
      expect(action.className).not.toMatch(/(?:^|\s)(?:rounded(?!-none)(?:-[^\s]+)?|bg-(?!transparent)[^\s]+)/);
    });
  });


  test("renders Trash as a separate accessible sibling control for a Main Category", () => {
    const onToggle = jest.fn();
    const onTrash = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "main-id", type: "M", label: "M", name: "School Supplies", icon: "folder", accordion_open: false }}
          onToggle={onToggle}
          onTrash={onTrash}
        />
      );
    });

    const row = container.querySelector('[data-testid="hierarchy-row-main-id"]');
    const trash = container.querySelector('[data-testid="hierarchy-trash-main-id"]');

    expect(row).not.toBeNull();
    expect(trash).not.toBeNull();
    expect(trash.getAttribute("aria-label")).toBe("Trash School Supplies");
    expect(row.contains(trash)).toBe(false);

    act(() => trash.click());

    expect(onTrash).toHaveBeenCalledTimes(1);
    expect(onTrash).toHaveBeenCalledWith("main-id");
    expect(onToggle).not.toHaveBeenCalled();
  });

  test("can expose the permanent-ID Trash action for a non-accordion node", () => {
    const onTrash = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "level-id", type: "L", label: "L1", name: "Pens", icon: "pencil" }}
          onTrash={onTrash}
        />
      );
    });

    const trash = container.querySelector('[data-testid="hierarchy-trash-level-id"]');
    expect(trash).not.toBeNull();

    act(() => trash.click());

    expect(onTrash).toHaveBeenCalledWith("level-id");
    expect(container.querySelector('[data-testid="hierarchy-row-level-id"]').tagName).toBe("DIV");
  });

  test("renders Report a Glitch as a separate accessible sibling control for a Main Category", () => {
    const onToggle = jest.fn();
    const onReportGlitch = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "main-id", type: "M", label: "M", name: "School Supplies", icon: "folder", accordion_open: false }}
          onToggle={onToggle}
          onReportGlitch={onReportGlitch}
        />
      );
    });

    const row = container.querySelector('[data-testid="hierarchy-row-main-id"]');
    const report = container.querySelector('[data-testid="hierarchy-report-glitch-main-id"]');

    expect(row).not.toBeNull();
    expect(report).not.toBeNull();
    expect(report.getAttribute("aria-label")).toBe("Report a glitch for School Supplies");
    expect(report.getAttribute("title")).toBe("Report a glitch for School Supplies");
    expect(row.contains(report)).toBe(false);

    act(() => report.click());

    expect(onReportGlitch).toHaveBeenCalledTimes(1);
    expect(onReportGlitch).toHaveBeenCalledWith("main-id");
    expect(onToggle).not.toHaveBeenCalled();
  });

  test("can expose Report a Glitch for a non-accordion node using its permanent ID", () => {
    const onReportGlitch = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "sublevel-id", type: "SL", label: "SL2", name: "Details", icon: "layers" }}
          onReportGlitch={onReportGlitch}
        />
      );
    });

    const report = container.querySelector('[data-testid="hierarchy-report-glitch-sublevel-id"]');
    expect(report).not.toBeNull();

    act(() => report.click());

    expect(onReportGlitch).toHaveBeenCalledTimes(1);
    expect(onReportGlitch).toHaveBeenCalledWith("sublevel-id");
    expect(container.querySelector('[data-testid="hierarchy-row-sublevel-id"]').tagName).toBe("DIV");
  });

  test("renders an accessible pin and unpin control using the permanent node ID", () => {
    const onTogglePin = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "writing-id", type: "L", label: "L1", name: "Writing", pinned: false }}
          onTogglePin={onTogglePin}
        />
      );
    });

    const row = container.querySelector('[data-testid="hierarchy-row-writing-id"]');
    const pin = container.querySelector('[data-testid="hierarchy-pin-toggle-writing-id"]');
    expect(pin).not.toBeNull();
    expect(pin.getAttribute("aria-label")).toBe("Pin Writing");
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    expect(row.contains(pin)).toBe(false);

    act(() => pin.click());
    expect(onTogglePin).toHaveBeenCalledWith("writing-id", true);

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: "writing-id", type: "L", label: "L1", name: "Writing", pinned: true }}
          onTogglePin={onTogglePin}
        />
      );
    });

    const unpin = container.querySelector('[data-testid="hierarchy-pin-toggle-writing-id"]');
    expect(unpin.getAttribute("aria-label")).toBe("Unpin Writing");
    expect(unpin.getAttribute("aria-pressed")).toBe("true");
    act(() => unpin.click());
    expect(onTogglePin).toHaveBeenNthCalledWith(2, "writing-id", false);
  });

  test.each(["M", "SC", "L", "SL", "BR"])("provides pin, Trash, and glitch actions for every hierarchy type: %s", (type) => {
    const nodeId = `node-${type}`;
    const onTogglePin = jest.fn();
    const onTrash = jest.fn();
    const onReportGlitch = jest.fn();

    act(() => {
      root.render(
        <HierarchyRow
          node={{ id: nodeId, type, label: type, name: `Example ${type}`, icon: "folder", pinned: false }}
          onTogglePin={onTogglePin}
          onTrash={onTrash}
          onReportGlitch={onReportGlitch}
        />
      );
    });

    const pin = container.querySelector(`[data-testid="hierarchy-pin-toggle-${nodeId}"]`);
    const trash = container.querySelector(`[data-testid="hierarchy-trash-${nodeId}"]`);
    const report = container.querySelector(`[data-testid="hierarchy-report-glitch-${nodeId}"]`);
    expect(pin).not.toBeNull();
    expect(trash).not.toBeNull();
    expect(report).not.toBeNull();

    act(() => {
      pin.click();
      trash.click();
      report.click();
    });

    expect(onTogglePin).toHaveBeenCalledWith(nodeId, true);
    expect(onTrash).toHaveBeenCalledWith(nodeId);
    expect(onReportGlitch).toHaveBeenCalledWith(nodeId);
  });

  test("returns no row for an unsupported hierarchy type", () => {
    act(() => {
      root.render(<HierarchyRow node={{ id: "bad", type: "UNKNOWN", name: "Invalid" }} />);
    });

    expect(container.firstChild).toBeNull();
  });

  test("renders create-child and rename as separate permanent-ID sibling actions", () => {
    const onCreateChild = jest.fn();
    const onRename = jest.fn();
    const node = {
      id: "subcategory-id",
      type: "SC",
      label: "SC",
      name: "Projects",
      accordion_open: false,
    };

    act(() => {
      root.render(
        <HierarchyRow
          node={node}
          onCreateChild={onCreateChild}
          onRename={onRename}
          onToggle={() => {}}
        />
      );
    });

    const row = container.querySelector('[data-testid="hierarchy-row-subcategory-id"]');
    const create = container.querySelector('[data-testid="hierarchy-create-child-subcategory-id"]');
    const rename = container.querySelector('[data-testid="hierarchy-rename-subcategory-id"]');

    expect(create).not.toBeNull();
    expect(rename).not.toBeNull();
    expect(row.contains(create)).toBe(false);
    expect(row.contains(rename)).toBe(false);
    expect(create.getAttribute("aria-label")).toBe("Add L child to Projects");
    expect(rename.getAttribute("aria-label")).toBe("Rename Projects");

    act(() => {
      create.click();
      rename.click();
    });

    expect(onCreateChild).toHaveBeenCalledWith("subcategory-id", "SC", "L");
    expect(onRename).toHaveBeenCalledWith(node);
  });
});
