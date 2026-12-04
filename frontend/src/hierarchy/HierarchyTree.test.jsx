import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HierarchyTree from "./HierarchyTree";

describe("isolated recursive hierarchy tree", () => {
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

  const makeTree = (mainOpen = false, subcategoryOpen = false) => [
    {
      id: "main",
      type: "M",
      name: "School Supplies",
      label: "M",
      icon: "folder",
      depth: 0,
      accordion_open: mainOpen,
      children: [
        {
          id: "level",
          type: "L",
          name: "Writing",
          label: "L1",
          icon: "pencil",
          depth: 1,
          accordion_open: false,
          children: [
            {
              id: "subcategory",
              type: "SC",
              name: "Pencils",
              label: "SC",
              icon: "palette",
              depth: 2,
              accordion_open: subcategoryOpen,
              children: [
                {
                  id: "sublevel",
                  type: "SL",
                  name: "Details",
                  label: "SL1",
                  icon: "layers",
                  depth: 3,
                  accordion_open: false,
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    },
  ];

  test("renders root rows and keeps Main Category descendants collapsed by default", () => {
    act(() => {
      root.render(<HierarchyTree tree={makeTree()} />);
    });

    expect(container.querySelector('[data-testid="hierarchy-tree"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="level"]')).toBeNull();
  });

  test("keeps Subcategory descendants collapsed while its Main Category is open", () => {
    act(() => {
      root.render(<HierarchyTree tree={makeTree(true, false)} onToggle={() => {}} />);
    });

    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="level"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="subcategory"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-row-subcategory"]')
      .getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[data-hierarchy-node-id="sublevel"]')).toBeNull();
  });

  test("renders every recursive level when its accordion ancestors are open", () => {
    act(() => {
      root.render(<HierarchyTree tree={makeTree(true, true)} />);
    });

    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="level"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="subcategory"]')).not.toBeNull();
    expect(container.querySelector('[data-hierarchy-node-id="sublevel"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-type-sublevel"]').textContent).toBe("SL1");
  });

  test("forwards accordion toggles using the permanent node ID", () => {
    const onToggle = jest.fn();

    act(() => {
      root.render(<HierarchyTree tree={makeTree()} onToggle={onToggle} />);
    });

    act(() => {
      container.querySelector('[data-testid="hierarchy-row-main"]').click();
    });

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith("main");
  });

  test("forwards Trash actions using the exact permanent node ID", () => {
    const onTrash = jest.fn();

    act(() => {
      root.render(<HierarchyTree tree={makeTree()} onTrash={onTrash} />);
    });

    act(() => {
      container.querySelector('[data-testid="hierarchy-trash-main"]').click();
    });

    expect(onTrash).toHaveBeenCalledTimes(1);
    expect(onTrash).toHaveBeenCalledWith("main");
  });

  test("forwards Trash actions for recursively rendered non-accordion nodes", () => {
    const onTrash = jest.fn();

    act(() => {
      root.render(<HierarchyTree tree={makeTree(true)} onTrash={onTrash} />);
    });

    act(() => {
      container.querySelector('[data-testid="hierarchy-trash-level"]').click();
    });

    expect(onTrash).toHaveBeenCalledTimes(1);
    expect(onTrash).toHaveBeenCalledWith("level");
  });

  test("forwards Report a Glitch actions using the exact root permanent node ID", () => {
    const onReportGlitch = jest.fn();
    const onToggle = jest.fn();

    act(() => {
      root.render(
        <HierarchyTree
          tree={makeTree()}
          onReportGlitch={onReportGlitch}
          onToggle={onToggle}
        />,
      );
    });

    act(() => {
      container.querySelector('[data-testid="hierarchy-report-glitch-main"]').click();
    });

    expect(onReportGlitch).toHaveBeenCalledTimes(1);
    expect(onReportGlitch).toHaveBeenCalledWith("main");
    expect(onToggle).not.toHaveBeenCalled();
  });

  test("forwards Report a Glitch actions for recursively rendered nodes by permanent ID", () => {
    const onReportGlitch = jest.fn();
    const onToggle = jest.fn();

    act(() => {
      root.render(
        <HierarchyTree
          tree={makeTree(true, true)}
          onReportGlitch={onReportGlitch}
          onToggle={onToggle}
        />,
      );
    });

    act(() => {
      container.querySelector('[data-testid="hierarchy-report-glitch-sublevel"]').click();
    });

    expect(onReportGlitch).toHaveBeenCalledTimes(1);
    expect(onReportGlitch).toHaveBeenCalledWith("sublevel");
    expect(onToggle).not.toHaveBeenCalled();
  });

  test("renders pinned shortcuts separately with their original hierarchy path", () => {
    const pinnedShortcuts = [
      {
        nodeId: "subcategory",
        type: "SC",
        name: "Pencils",
        label: "SC",
        path: [
          { id: "main", type: "M", name: "School Supplies", label: "M" },
          { id: "level", type: "L", name: "Writing", label: "L1" },
          { id: "subcategory", type: "SC", name: "Pencils", label: "SC" },
        ],
      },
    ];

    act(() => {
      root.render(
        <HierarchyTree tree={makeTree()} pinnedShortcuts={pinnedShortcuts} />
      );
    });

    const section = container.querySelector('[data-testid="pinned-hierarchy-shortcuts"]');
    expect(section).not.toBeNull();
    expect(section.textContent).toContain("Pencils");
    expect(section.textContent).toContain("M / L1 / SC");
    expect(container.querySelector('[data-hierarchy-node-id="main"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pinned-hierarchy-shortcut-subcategory"]'))
      .not.toBeNull();
  });

  test("opens a pinned shortcut through its permanent node ID callback", () => {
    const onPinnedShortcutClick = jest.fn();
    const pinnedShortcuts = [
      {
        nodeId: "subcategory",
        type: "SC",
        name: "Pencils",
        label: "SC",
        path: [{ id: "main", type: "M", label: "M" }, { id: "subcategory", type: "SC", label: "SC" }],
      },
    ];

    act(() => {
      root.render(
        <HierarchyTree
          tree={makeTree()}
          pinnedShortcuts={pinnedShortcuts}
          onPinnedShortcutClick={onPinnedShortcutClick}
        />
      );
    });

    act(() => {
      container.querySelector('[data-testid="open-pinned-hierarchy-subcategory"]').click();
    });

    expect(onPinnedShortcutClick).toHaveBeenCalledTimes(1);
    expect(onPinnedShortcutClick).toHaveBeenCalledWith("subcategory");
  });

  test("forwards pin and unpin actions from recursively rendered rows", () => {
    const onTogglePin = jest.fn();

    act(() => {
      root.render(
        <HierarchyTree tree={makeTree(true, true)} onTogglePin={onTogglePin} />
      );
    });

    act(() => {
      container.querySelector('[data-testid="hierarchy-pin-toggle-sublevel"]').click();
    });

    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onTogglePin).toHaveBeenCalledWith("sublevel", true);
  });

  test("renders associated notes with the existing note accordion and forwards note actions", async () => {
    const note = {
      id: "note-1",
      title: "Writing tools",
      content: "Pens and pencils",
      category_path: ["School Supplies", "Writing"],
      color: "purple",
      created_at: "2026-11-01T10:00:00.000Z",
      updated_at: "2026-11-01T10:00:00.000Z",
    };
    const onEdit = jest.fn();
    const onDelete = jest.fn();
    const onShare = jest.fn();
    const onFullScreen = jest.fn();
    const onToggleNotePin = jest.fn();

    await act(async () => {
      root.render(
        <HierarchyTree
          tree={makeTree(true)}
          notesByHierarchyNodeId={{ main: [note] }}
          onEdit={onEdit}
          onDelete={onDelete}
          onShare={onShare}
          onFullScreen={onFullScreen}
          onToggleNotePin={onToggleNotePin}
        />
      );
    });

    expect(container.querySelector('[data-testid="accordion-note-note-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-note-main-0"]').textContent)
      .toContain("Writing tools");

    await act(async () => {
      container.querySelector('[data-testid="accordion-note-title-note-1"]').click();
    });

    await act(async () => {
      container.querySelector('[data-testid="accordion-fullscreen-note-1"]').click();
      container.querySelector('[data-testid="accordion-edit-note-1"]').click();
      container.querySelectorAll('[data-testid="accordion-note-note-1"] button')[4].click();
      container.querySelector('[data-testid="note-delete-note-1"]').click();
      container.querySelector('[data-testid="toggle-pin-note-1"]').click();
    });

    expect(onFullScreen).toHaveBeenCalledWith(note);
    expect(onEdit).toHaveBeenCalledWith(note);
    expect(onShare).toHaveBeenCalledWith(note);
    expect(onDelete).toHaveBeenCalledWith("note-1");
    expect(onToggleNotePin).toHaveBeenCalledWith("note-1");
  });

  test("renders an empty tree safely", () => {
    act(() => {
      root.render(<HierarchyTree tree={[]} />);
    });

    expect(container.querySelector('[data-testid="hierarchy-tree"]').children).toHaveLength(0);
  });
});
