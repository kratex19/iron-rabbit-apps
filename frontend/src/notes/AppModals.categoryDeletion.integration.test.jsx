import React, { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

// Keep AppModals and the two deletion dialogs real. Everything unrelated to
// this handoff is stubbed so the test exercises the actual modal wiring.
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock("uuid", () => ({ v4: () => "test-uuid" }));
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
jest.mock("@hello-pangea/dnd", () => {
  const R = require("react");
  return {
    DragDropContext: ({ children }) => R.createElement("div", null, children),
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
jest.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }) => require("react").createElement("button", props, children),
}), { virtual: true });
jest.mock("@/components/ui/dialog", () => {
  const R = require("react");
  return {
    Dialog: ({ open, children }) => open ? R.createElement("div", null, children) : null,
    DialogContent: ({ children, ...p }) => R.createElement("div", p, children),
    DialogHeader: ({ children }) => R.createElement("div", null, children),
    DialogTitle: ({ children, ...p }) => R.createElement("h2", p, children),
    DialogDescription: ({ children, ...p }) => R.createElement("div", p, children),
    DialogFooter: ({ children, ...p }) => R.createElement("div", p, children),
  };
}, { virtual: true });
jest.mock("@/components/ui/alert-dialog", () => {
  const R = require("react");
  return {
    AlertDialog: ({ open, onOpenChange, children }) => open
      ? R.createElement("div", { "data-testid": "mock-alert-dialog" }, [
          children,
          R.createElement("button", {
            key: "dismiss",
            type: "button",
            "data-testid": "mock-alert-dialog-dismiss",
            onClick: () => onOpenChange?.(false),
          }, "Dismiss dialog"),
        ])
      : null,
    AlertDialogContent: ({ children, ...p }) => R.createElement("div", p, children),
    AlertDialogDescription: ({ children, ...p }) => R.createElement("div", p, children),
    AlertDialogFooter: ({ children, ...p }) => R.createElement("div", p, children),
    AlertDialogHeader: ({ children, ...p }) => R.createElement("div", p, children),
    AlertDialogTitle: ({ children, ...p }) => R.createElement("h2", p, children),
    AlertDialogAction: ({ children, onClick, ...p }) => R.createElement("button", { type: "button", onClick, ...p }, children),
    AlertDialogCancel: ({ children, onClick, ...p }) => R.createElement("button", { type: "button", onClick, ...p }, children),
  };
}, { virtual: true });

jest.mock("./NoteModal", () => () => null);
jest.mock("./CalculatorWidget", () => () => null);
jest.mock("./ShareModal", () => () => null);
jest.mock("./SettingsModal", () => () => null);
jest.mock("./FullScreenNote", () => () => null);
jest.mock("../components/IconPicker", () => () => null);
jest.mock("./TilePacksModal", () => () => null);
jest.mock("./FloatingCalendarModal", () => () => null);
jest.mock("./FirstRunTour", () => () => null);
jest.mock("./InsightsModal", () => () => null);
jest.mock("./KidDashboardModal", () => () => null);
jest.mock("./ShoppingModeModal", () => () => null);
jest.mock("./StorageCleanupModal", () => () => null);
jest.mock("./TripJournalModal", () => () => null);
jest.mock("./BarcodeScannerModal", () => () => null);
jest.mock("./MealPlannerModal", () => () => null);
jest.mock("./PantryModal", () => () => null);
jest.mock("./RestaurantsGaloreDashboardModal", () => () => null);
jest.mock("./RestaurantDirectoryModal", () => () => null);
jest.mock("./RestaurantWorkspaces", () => {
  const Empty = () => null;
  return {
    RestaurantMenusModal: Empty, RestaurantMealsModal: Empty,
    RestaurantOrdersModal: Empty, RestaurantSpendingModal: Empty,
    RestaurantCouponsModal: Empty,
  };
});
jest.mock("./rg/RestaurantWorkspacesP3", () => {
  const Empty = () => null;
  return {
    RestaurantReviewsModal: Empty, RestaurantDeliveryModal: Empty,
    RestaurantStaffModal: Empty, RestaurantWishlistModal: Empty,
    RestaurantPhotosModal: Empty,
  };
});
jest.mock("./rg/RestaurantWorkspacesP4", () => {
  const Empty = () => null;
  return {
    RestaurantVoiceJournalModal: Empty, RestaurantSearchModal: Empty,
    RestaurantBeveragesModal: Empty, RestaurantDessertsModal: Empty,
    RestaurantAIInsightsModal: Empty,
  };
});
jest.mock("./rg/RestaurantWorkspacesP5", () => ({ RestaurantBackupModal: () => null }));
jest.mock("./rg/RestaurantWorkspacesP6", () => {
  const Empty = () => null;
  return {
    RestaurantSmartAssistantModal: Empty, RestaurantRecipesModal: Empty,
    RestaurantFamilyModal: Empty,
  };
});
jest.mock("./rg/RestaurantShoppingListModal", () => ({ RestaurantShoppingListModal: () => null }));
jest.mock("./rg/RestaurantMealPlanModal", () => ({ RestaurantMealPlanModal: () => null }));
jest.mock("./LanguagePicker", () => () => null);
jest.mock("./SecurityModal", () => () => null);
jest.mock("../security/LockScreen", () => () => null);
jest.mock("./OrganizationModal", () => () => null);
jest.mock("./MoveToCategoryModal", () => () => null);
jest.mock("./CopySuffixDialog", () => () => null);
jest.mock("./MultiSelectBar", () => () => null);
jest.mock("./BatchStudioSheet", () => () => null);
jest.mock("./RecentActionPill", () => () => null);
jest.mock("./ArchiveTrashModal", () => () => null);
jest.mock("./QuickAccessModal", () => () => null);
jest.mock("./BackupRestoreModal", () => () => null);
jest.mock("../hierarchy/HierarchyGlitchReportDialog", () => () => null);
jest.mock("../storage/storageService", () => ({}));
jest.mock("../hooks/useGroceryQuickAdd", () => ({
  useGroceryQuickAdd: () => () => {},
}));
jest.mock("../quickguide/QuickGuideProvider", () => ({
  useQuickGuideContext: () => ({ stagePendingImport: jest.fn() }),
}));

import AppModals from "./AppModals";
import CategoryGroup from "./CategoryGroup";
import { routeCategoryDeleteToChoice } from "./categoryDeletionRouting";
import { continueCategoryWarning } from "./categoryDeletionConfirmation";
import { applyStoredNoteLifecycle } from "./categoryDeletionStorage";
import { toast } from "sonner";
import { recoverCategoryLifecycleFailure } from "./categoryLifecycleRecovery";

function AppModalsDeletionHarness({ archiveAction, trashAction } = {}) {
  const [warning, setWarning] = useState(null);
  const [deleteChoice, setDeleteChoice] = useState(null);
  const [pendingCategoryDelete, setPendingCategoryDelete] = useState(null);
  const [result, setResult] = useState("none");
  const fetchData = jest.fn();

  const props = {
    notes: [],
    grouped: [],
    selectedIds: new Set(),
    settings: { trash_retention_days: 7 },
    autoLock: { locked: false, unlock: jest.fn(), refresh: jest.fn() },
    categoryDeleteWarning: warning,
    setCategoryDeleteWarning: setWarning,
    deleteChoice,
    setDeleteChoice,
    pendingCategoryDelete,
    setPendingCategoryDelete,
    handleCategoryWarningMove: jest.fn(),
    handleCategoryWarningContinue: () => {
      if (!warning) return;
      setPendingCategoryDelete({ path: warning.path });
      setDeleteChoice({ ids: warning.ids });
      setWarning(null);
    },
    performArchive: async (ids) => {
      try {
        if (archiveAction) await archiveAction(ids);
      } catch (err) {
        const recovery = recoverCategoryLifecycleFailure({
          error: err,
          path: pendingCategoryDelete?.path,
          ids,
          setPendingCategoryDelete,
          setCategoryDeleteWarning: setWarning,
          toast,
          fetchData,
        });
        if (recovery === "membership-changed") return;
        throw err;
      }
      setResult(JSON.stringify({
        action: "archive",
        ids,
        path: pendingCategoryDelete?.path || null,
      }));
      setPendingCategoryDelete(null);
    },
    performTrash: async (ids) => {
      try {
        if (trashAction) await trashAction(ids);
      } catch (err) {
        const recovery = recoverCategoryLifecycleFailure({
          error: err,
          path: pendingCategoryDelete?.path,
          ids,
          setPendingCategoryDelete,
          setCategoryDeleteWarning: setWarning,
          toast,
          fetchData,
        });
        if (recovery === "membership-changed") return;
        throw err;
      }
      setResult(JSON.stringify({
        action: "trash",
        ids,
        path: pendingCategoryDelete?.path || null,
      }));
      setPendingCategoryDelete(null);
    },
    fetchData,
    clearSelection: jest.fn(),
    setRecentAction: jest.fn(),
    undoRecentAction: jest.fn(),
    onClearHierarchyGlitchContext: jest.fn(),
    setClearStep: jest.fn(),
  };

  return (
    <div>
      <button
        type="button"
        data-testid="open-category-warning"
        onClick={() => setWarning({
          path: ["Home", "School"],
          ids: ["note-1", "note-2"],
          label: "School",
          kind: "subcategory",
        })}
      >
        Open category warning
      </button>
      <button
        type="button"
        data-testid="open-unrelated-delete"
        onClick={() => setDeleteChoice({ ids: ["unrelated-note"] })}
      >
        Open unrelated delete
      </button>
      <AppModals {...props} />
      <output data-testid="deletion-result">{result}</output>
      <output data-testid="pending-category-path">
        {pendingCategoryDelete?.path?.join(" / ") || "none"}
      </output>
    </div>
  );
}

describe("AppModals category deletion handoff", () => {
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

  const click = (selector) => {
    const element = container.querySelector(selector);
    expect(element).not.toBeNull();
    act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  };

  test("keeps the chooser open and disables its controls while Archive is pending", async () => {
    let resolveArchive;
    const archiveAction = jest.fn(() => new Promise((resolve) => { resolveArchive = resolve; }));
    act(() => root.render(<AppModalsDeletionHarness archiveAction={archiveAction} />));

    click('[data-testid="open-unrelated-delete"]');
    click('[data-testid="delete-choice-archive"]');

    expect(archiveAction).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-archive"]').disabled).toBe(true);
    expect(container.querySelector('[data-testid="delete-choice-trash"]').disabled).toBe(true);
    expect(container.querySelector('[data-testid="delete-choice-cancel"]').disabled).toBe(true);

    await act(async () => resolveArchive());

    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="deletion-result"]').textContent)
      .toBe(JSON.stringify({ action: "archive", ids: ["unrelated-note"], path: null }));
  });

  test("keeps an ordinary Archive chooser open when storage rejects", async () => {
    const archiveAction = jest.fn(async () => {
      throw new Error("storage unavailable");
    });
    act(() => root.render(<AppModalsDeletionHarness archiveAction={archiveAction} />));

    click('[data-testid="open-unrelated-delete"]');
    await act(async () => {
      container.querySelector('[data-testid="delete-choice-archive"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(archiveAction).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-archive"]').disabled).toBe(false);
    expect(container.querySelector('[data-testid="delete-choice-trash"]').disabled).toBe(false);
  });

  test("keeps an ordinary Trash chooser open when storage rejects", async () => {
    const trashAction = jest.fn(async () => {
      throw new Error("storage unavailable");
    });
    act(() => root.render(<AppModalsDeletionHarness trashAction={trashAction} />));

    click('[data-testid="open-unrelated-delete"]');
    await act(async () => {
      container.querySelector('[data-testid="delete-choice-trash"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(trashAction).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-archive"]').disabled).toBe(false);
    expect(container.querySelector('[data-testid="delete-choice-trash"]').disabled).toBe(false);
  });

  test("returns to the category warning when category Trash fails", async () => {
    const trashAction = jest.fn(async () => {
      throw new Error("category lifecycle unavailable");
    });
    act(() => root.render(<AppModalsDeletionHarness trashAction={trashAction} />));

    click('[data-testid="open-category-warning"]');
    click('[data-testid="category-delete-warning-continue"]');
    await act(async () => {
      container.querySelector('[data-testid="delete-choice-trash"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(trashAction).toHaveBeenCalledWith(["note-1", "note-2"]);
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]').textContent).toContain("2 notes");
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("none");
  });

  test("returns to the category warning when category Archive fails", async () => {
    const archiveAction = jest.fn(async () => {
      throw new Error("category lifecycle unavailable");
    });
    act(() => root.render(<AppModalsDeletionHarness archiveAction={archiveAction} />));

    click('[data-testid="open-category-warning"]');
    click('[data-testid="category-delete-warning-continue"]');
    await act(async () => {
      container.querySelector('[data-testid="delete-choice-archive"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(archiveAction).toHaveBeenCalledWith(["note-1", "note-2"]);
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]').textContent).toContain("2 notes");
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("none");
  });

  test("Continue hands the category note IDs and path to Archive", async () => {
    act(() => root.render(<AppModalsDeletionHarness />));
    click('[data-testid="open-category-warning"]');
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]').textContent).toContain("2 notes");

    click('[data-testid="category-delete-warning-continue"]');
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-dialog"]').textContent).toContain("2 notes");

    await act(async () => {
      container.querySelector('[data-testid="delete-choice-archive"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="deletion-result"]').textContent)
      .toBe(JSON.stringify({ action: "archive", ids: ["note-1", "note-2"], path: ["Home", "School"] }));
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("none");
  });

  test("Continue hands the category note IDs and path to Trash", async () => {
    act(() => root.render(<AppModalsDeletionHarness />));
    click('[data-testid="open-category-warning"]');
    click('[data-testid="category-delete-warning-continue"]');

    await act(async () => {
      container.querySelector('[data-testid="delete-choice-trash"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="deletion-result"]').textContent)
      .toBe(JSON.stringify({ action: "trash", ids: ["note-1", "note-2"], path: ["Home", "School"] }));
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("none");
  });

  test("cancel clears the pending category path before an unrelated deletion", async () => {
    act(() => root.render(<AppModalsDeletionHarness />));
    click('[data-testid="open-category-warning"]');
    click('[data-testid="category-delete-warning-continue"]');
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("Home / School");

    click('[data-testid="mock-alert-dialog-dismiss"]');
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
    expect(container.querySelector('[data-testid="pending-category-path"]').textContent).toBe("none");

    click('[data-testid="open-unrelated-delete"]');
    await act(async () => {
      container.querySelector('[data-testid="delete-choice-archive"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="deletion-result"]').textContent)
      .toBe(JSON.stringify({ action: "archive", ids: ["unrelated-note"], path: null }));
  });
});


function HomeCategoryDeletionHarness({ action, fail = false, targetPath = ["Home"] }) {
  const [warning, setWarning] = useState(null);
  const [deleteChoice, setDeleteChoice] = useState(null);
  const [pendingCategoryDelete, setPendingCategoryDelete] = useState(null);
  const [result, setResult] = useState("none");
  const inFlightPaths = useRef(new Set());
  const note = {
    id: "home-note-1",
    title: "Home category note",
    category: "Home",
    subcategory: "",
    category_path: targetPath,
  };
  const storage = {
    getAllNotes: jest.fn().mockResolvedValue([note]),
    transitionAllNotesUnderCategory: jest.fn(async (path, transitionAction) => {
      if (fail) throw new Error("category lifecycle storage failure");
      expect(path).toEqual(targetPath);
      expect(transitionAction).toBe(action);
      return new Map([["home-note-1", { archived_at: null, deleted_at: null }]]);
    }),
    restoreNoteLifecycleIfUnchanged: jest.fn().mockResolvedValue(true),
  };
  const cleanupPinnedRefs = jest.fn().mockResolvedValue(null);
  const fetchData = jest.fn();
  const routeDelete = async (path) => {
    const routed = await routeCategoryDeleteToChoice({
      storage,
      rawPath: path,
      cleanupPinnedRefs,
      inFlightPaths: inFlightPaths.current,
    });
    if (routed.status === "warning") setWarning(routed.warning);
  };
  const runLifecycle = async (transitionAction, ids) => {
    try {
      await applyStoredNoteLifecycle({
        storage,
        ids,
        transitionAction,
        transitionNote: jest.fn(),
        cleanupPinnedRefs,
        path: pendingCategoryDelete?.path,
      });
      setResult(JSON.stringify({ action: transitionAction, ids, path: pendingCategoryDelete?.path }));
      setPendingCategoryDelete(null);
    } catch (error) {
      const recovery = recoverCategoryLifecycleFailure({
        error,
        path: pendingCategoryDelete?.path,
        ids,
        setPendingCategoryDelete,
        setCategoryDeleteWarning: setWarning,
        toast,
        fetchData,
      });
      if (recovery === "membership-changed") return;
      throw error;
    }
  };
  const props = {
    notes: [note],
    grouped: [],
    selectedIds: new Set(),
    settings: { trash_retention_days: 7 },
    autoLock: { locked: false, unlock: jest.fn(), refresh: jest.fn() },
    categoryDeleteWarning: warning,
    setCategoryDeleteWarning: setWarning,
    deleteChoice,
    setDeleteChoice,
    pendingCategoryDelete,
    setPendingCategoryDelete,
    handleCategoryWarningMove: jest.fn(),
    handleCategoryWarningContinue: async () => {
      const status = await continueCategoryWarning({
        storage,
        warning,
        setWarning,
        setPendingCategoryDelete,
        setDeleteChoice,
        toast,
        onError: jest.fn(),
      });
      return status;
    },
    performArchive: (ids) => runLifecycle("archive", ids),
    performTrash: (ids) => runLifecycle("trash", ids),
    fetchData,
    clearSelection: jest.fn(),
    setRecentAction: jest.fn(),
    undoRecentAction: jest.fn(),
    onClearHierarchyGlitchContext: jest.fn(),
    setClearStep: jest.fn(),
  };

  return (
    <div>
      <CategoryGroup
        category="Home"
        notes={[note]}
        isDark={false}
        isOpen
        onDeleteCategory={() => routeDelete(targetPath)}
        onDeleteSubcategory={routeDelete}
      />
      <AppModals {...props} />
      <output data-testid="home-category-delete-result">{result}</output>
      <output data-testid="home-category-warning-count">{warning?.ids?.length ?? 0}</output>
      <output data-testid="home-category-pending-path">
        {pendingCategoryDelete?.path?.join(" / ") || "none"}
      </output>
    </div>
  );
}

describe("Home category deletion end-to-end wiring", () => {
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

  const click = async (selector) => {
    const element = container.querySelector(selector);
    expect(element).not.toBeNull();
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
  };

  test.each(["archive", "trash"])(
    "Home category button routes through the real warning and %s flow",
    async (action) => {
      act(() => root.render(<HomeCategoryDeletionHarness action={action} />));

      await click('[data-testid="category-delete-Home"]');
      expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="category-delete-warning-dialog"]').textContent)
        .toContain("1 note");

      await click('[data-testid="category-delete-warning-continue"]');
      expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();

      await click(action === "archive"
        ? '[data-testid="delete-choice-archive"]'
        : '[data-testid="delete-choice-trash"]');

      expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
      expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).toBeNull();
      expect(container.querySelector('[data-testid="home-category-delete-result"]').textContent)
        .toBe(JSON.stringify({ action, ids: ["home-note-1"], path: ["Home"] }));
      expect(container.querySelector('[data-testid="home-category-pending-path"]').textContent).toBe("none");
    }
  );

  test.each(["archive", "trash"])(
    "nested subcategory delete button preserves its full path through %s",
    async (action) => {
      const targetPath = ["Home", "School", "Art"];
      act(() => root.render(
        <HomeCategoryDeletionHarness action={action} targetPath={targetPath} />
      ));

      await click('[data-testid="nested-subgroup-toggle-School"]');
      await click('[data-testid="subcategory-delete-Art"]');
      expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();

      await click('[data-testid="category-delete-warning-continue"]');
      await click(action === "archive"
        ? '[data-testid="delete-choice-archive"]'
        : '[data-testid="delete-choice-trash"]');

      expect(container.querySelector('[data-testid="home-category-delete-result"]').textContent)
        .toBe(JSON.stringify({ action, ids: ["home-note-1"], path: targetPath }));
      expect(container.querySelector('[data-testid="home-category-pending-path"]').textContent).toBe("none");
    }
  );

  test.each(["archive", "trash"])(
    "a failed category %s returns to the warning with the confirmed note count",
    async (action) => {
      act(() => root.render(<HomeCategoryDeletionHarness action={action} fail />));

      await click('[data-testid="category-delete-Home"]');
      await click('[data-testid="category-delete-warning-continue"]');
      await click(action === "archive"
        ? '[data-testid="delete-choice-archive"]'
        : '[data-testid="delete-choice-trash"]');

      expect(container.querySelector('[data-testid="delete-choice-dialog"]')).toBeNull();
      expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="category-delete-warning-dialog"]').textContent)
        .toContain("1 note");
      expect(container.querySelector('[data-testid="home-category-warning-count"]').textContent).toBe("1");
      expect(container.querySelector('[data-testid="home-category-pending-path"]').textContent).toBe("none");
      expect(container.querySelector('[data-testid="home-category-delete-result"]').textContent).toBe("none");
    }
  );
});
