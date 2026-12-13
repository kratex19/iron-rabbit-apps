import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";

jest.mock("@/components/ui/badge", () => ({
  Badge: ({ children, ...props }) => require("react").createElement("span", props, children),
}), { virtual: true });

jest.mock("../components/AccordionBody", () => ({
  __esModule: true,
  default: ({ open, children }) => open
    ? require("react").createElement("div", null, children)
    : null,
}));

jest.mock("./AccordionNoteItem", () => ({
  __esModule: true,
  default: ({ note }) => require("react").createElement("div", null, note.title),
}));


jest.mock("@/components/ui/popover", () => {
  const ReactActual = require("react");
  return {
    Popover: ({ children }) => ReactActual.createElement("div", null, children),
    PopoverContent: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    PopoverTrigger: ({ children, ...props }) => ReactActual.createElement("div", props, children),
  };
}, { virtual: true });

jest.mock("@hello-pangea/dnd", () => {
  const ReactActual = require("react");
  return {
    DragDropContext: ({ children }) => ReactActual.createElement("div", null, children),
    Droppable: ({ children }) => children(
      { innerRef: () => {}, droppableProps: {}, placeholder: null },
      { isDraggingOver: false }
    ),
    Draggable: ({ children }) => children(
      { innerRef: () => {}, draggableProps: {}, dragHandleProps: {} },
      { isDragging: false }
    ),
  };
});

jest.mock("@/components/ui/alert-dialog", () => {
  const ReactActual = require("react");
  return {
    AlertDialog: ({ open, onOpenChange, children }) => open
      ? ReactActual.createElement("div", { "data-testid": "mock-alert-dialog" }, [
          children,
          ReactActual.createElement("button", {
            key: "dismiss",
            type: "button",
            "data-testid": "mock-alert-dialog-dismiss",
            onClick: () => onOpenChange?.(false),
          }, "Dismiss dialog"),
        ])
      : null,
    AlertDialogContent: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogDescription: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogFooter: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogHeader: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogTitle: ({ children, ...props }) => ReactActual.createElement("h2", props, children),
    AlertDialogAction: ({ children, onClick, ...props }) => ReactActual.createElement("button", {
      type: "button", onClick, ...props,
    }, children),
    AlertDialogCancel: ({ children, onClick, ...props }) => ReactActual.createElement("button", {
      type: "button", onClick, ...props,
    }, children),
  };
}, { virtual: true });

import CategoryGroup from "./CategoryGroup";
import CategoryDeleteWarningDialog from "./CategoryDeleteWarningDialog";
import DeleteChoiceDialog from "./DeleteChoiceDialog";
import RecentActionPill from "./RecentActionPill";
import {
  captureNoteCategorySnapshot,
  moveNoteToUncategorized,
  removePinnedRefsForPath,
  restoreNoteCategorySnapshot,
  restorePinnedRefs,
} from "./categoryDeletionHelpers";

function CategoryDeletionFlowHarness() {
  const [note, setNote] = useState({
    id: "note-1",
    title: "Watercolor study",
    category: "Home",
    subcategory: "School",
    category_path: ["Home", "School", "Art"],
    content: "Keep this note",
  });
  const [settings, setSettings] = useState({
    pinned_subcategory_paths: [
      ["Home", "School"],
      ["Home", "School", "Art"],
      ["Work", "Office"],
    ],
  });
  const [warningPath, setWarningPath] = useState(null);
  const [recentAction, setRecentAction] = useState(null);

  const moveToUncategorized = () => {
    if (!warningPath) return;
    const undoSnap = captureNoteCategorySnapshot(note);
    const moved = moveNoteToUncategorized(note);
    const { patch, pinSnap } = removePinnedRefsForPath(settings, warningPath);
    setNote(moved);
    if (patch) setSettings(patch);
    setWarningPath(null);
    setRecentAction({ undoSnap, pinSnap, count: 1, type: "uncategorize" });
  };

  const undo = () => {
    if (!recentAction) return;
    setNote((current) => restoreNoteCategorySnapshot(current, recentAction.undoSnap));
    if (recentAction.pinSnap) {
      setSettings((current) => ({
        ...current,
        ...restorePinnedRefs(current, recentAction.pinSnap),
      }));
    }
    setRecentAction(null);
  };

  return (
    <div>
      <CategoryGroup
        category="Home"
        notes={[note]}
        isDark={false}
        isOpen
        hierarchyOpenPaths={new Set(["Home\u241ESchool"])}
        onDeleteSubcategory={setWarningPath}
      />
      <CategoryDeleteWarningDialog
        isOpen={!!warningPath}
        onClose={() => setWarningPath(null)}
        targetLabel={warningPath?.[warningPath.length - 1] || ""}
        targetKind="subcategory"
        count={1}
        onMoveToUncategorized={moveToUncategorized}
        onContinueToTrash={() => setWarningPath(null)}
        isDark={false}
      />
      <div data-testid="note-category-path">{note.category_path.join(" / ") || "Uncategorized"}</div>
      <div data-testid="pinned-paths">{settings.pinned_subcategory_paths.map((p) => p.join(" / ")).join("; ")}</div>
      <RecentActionPill
        action={recentAction}
        onUndo={undo}
        onDismiss={() => setRecentAction(null)}
        isDark={false}
      />
    </div>
  );
}

describe("pinned nested-subcategory deletion UI flow", () => {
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

  test("trash → Move to Uncategorized → Undo restores note path and pinned paths", () => {
    act(() => root.render(<CategoryDeletionFlowHarness />));

    const deleteButton = container.querySelector('[data-testid="subcategory-delete-School"]');
    expect(deleteButton).not.toBeNull();

    act(() => {
      deleteButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-move-uncategorized"]')).not.toBeNull();

    act(() => {
      container.querySelector('[data-testid="category-delete-warning-move-uncategorized"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="note-category-path"]').textContent).toBe("Uncategorized");
    expect(container.querySelector('[data-testid="pinned-paths"]').textContent).toBe("Work / Office");
    expect(container.querySelector('[data-testid="recent-action-pill"]')).not.toBeNull();

    act(() => {
      container.querySelector('[data-testid="recent-action-undo"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="note-category-path"]').textContent)
      .toBe("Home / School / Art");
    expect(container.querySelector('[data-testid="pinned-paths"]').textContent)
      .toBe("Home / School; Home / School / Art; Work / Office");
    expect(container.querySelector('[data-testid="recent-action-pill"]')).toBeNull();
  });
});


function CategoryDeleteHandoffHarness() {
  const [warning, setWarning] = useState({
    path: ["Home", "School"],
    ids: ["note-home-school"],
  });
  const [pendingCategoryDelete, setPendingCategoryDelete] = useState(null);
  const [deleteChoice, setDeleteChoice] = useState(null);
  const [lastArchive, setLastArchive] = useState("none");

  const continueToDeleteChoice = () => {
    if (!warning) return;
    setPendingCategoryDelete({ path: warning.path });
    setDeleteChoice({ ids: warning.ids });
    setWarning(null);
  };

  const cancelDeleteChoice = () => {
    setDeleteChoice(null);
    setPendingCategoryDelete(null);
  };

  const archive = () => {
    setLastArchive(JSON.stringify({
      ids: deleteChoice?.ids || [],
      path: pendingCategoryDelete?.path || null,
    }));
    setDeleteChoice(null);
    setPendingCategoryDelete(null);
  };

  return (
    <div>
      <CategoryDeleteWarningDialog
        isOpen={warning !== null}
        onClose={() => setWarning(null)}
        targetLabel="School"
        targetKind="subcategory"
        count={warning?.ids?.length || 0}
        onMoveToUncategorized={() => setWarning(null)}
        onContinueToTrash={continueToDeleteChoice}
        isDark={false}
      />
      <DeleteChoiceDialog
        isOpen={deleteChoice !== null}
        onClose={cancelDeleteChoice}
        count={deleteChoice?.ids?.length || 0}
        onArchive={archive}
        onTrash={archive}
        isDark={false}
      />
      <button
        type="button"
        data-testid="open-unrelated-delete"
        onClick={() => setDeleteChoice({ ids: ["unrelated-note"] })}
      >
        Open unrelated delete
      </button>
      <div data-testid="last-archive">{lastArchive}</div>
      <div data-testid="pending-category-path">
        {pendingCategoryDelete?.path?.join(" / ") || "none"}
      </div>
    </div>
  );
}

describe("category deletion warning-to-chooser handoff", () => {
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

  test("Continue opens the Archive/Trash chooser with the selected category handoff", () => {
    act(() => root.render(<CategoryDeleteHandoffHarness />));

    const continueButton = container.querySelector('[data-testid="category-delete-warning-continue"]');
    expect(continueButton).not.toBeNull();

    act(() => continueButton.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent)
      .toBe("Home / School");
  });

  test("cancel clears the pending category path before an unrelated delete", () => {
    act(() => root.render(<CategoryDeleteHandoffHarness />));

    act(() => {
      container.querySelector('[data-testid="category-delete-warning-continue"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();

    act(() => {
      container.querySelector('[data-testid="mock-alert-dialog-dismiss"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("none");

    act(() => {
      container.querySelector('[data-testid="open-unrelated-delete"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      container.querySelector('[data-testid="delete-choice-archive"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="last-archive"]').textContent)
      .toBe(JSON.stringify({ ids: ["unrelated-note"], path: null }));
  });

  test("a repeated Continue action cannot reopen or duplicate the handoff after the warning closes", () => {
    act(() => root.render(<CategoryDeleteHandoffHarness />));

    act(() => {
      container.querySelector('[data-testid="category-delete-warning-continue"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent)
      .toBe("Home / School");
  });
});

function DeepSubcategoryDeletePathHarness() {
  const [receivedPath, setReceivedPath] = useState(null);
  const note = {
    id: "deep-note-1",
    title: "Landscape study",
    category: "Home",
    subcategory: "School",
    category_path: ["Home", "School", "Art", "Painting"],
    content: "Preserve this note",
  };

  return (
    <div>
      <CategoryGroup
        category="Home"
        notes={[note]}
        isDark={false}
        isOpen
        hierarchyOpenPaths={new Set([
          "Home\\u241ESchool",
          "Home\\u241ESchool\\u241EArt",
        ])}
        onDeleteSubcategory={setReceivedPath}
      />
      <div data-testid="received-deep-delete-path">
        {receivedPath ? receivedPath.join(" / ") : "not-called"}
      </div>
    </div>
  );
}

describe("deep nested subcategory deletion path", () => {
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

  test("Trash passes every ancestor segment for a fourth-level subcategory", () => {
    act(() => root.render(<DeepSubcategoryDeletePathHarness />));

    const deleteButton = container.querySelector('[data-testid="subcategory-delete-Painting"]');
    expect(deleteButton).not.toBeNull();

    act(() => {
      deleteButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="received-deep-delete-path"]').textContent)
      .toBe("Home / School / Art / Painting");
  });
});
