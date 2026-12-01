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
    AlertDialog: ({ open, children }) => open
      ? ReactActual.createElement("div", { "data-testid": "mock-alert-dialog" }, children)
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
