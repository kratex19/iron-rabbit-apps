import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";

jest.mock("@/components/ui/alert-dialog", () => {
  const ReactActual = require("react");
  const DialogContext = ReactActual.createContext(null);

  return {
    AlertDialog: ({ open, onOpenChange, children }) => open
      ? ReactActual.createElement(
          DialogContext.Provider,
          { value: { onOpenChange } },
          ReactActual.createElement("div", { "data-testid": "alert-dialog" }, [
            children,
            ReactActual.createElement("button", {
              key: "dismiss",
              type: "button",
              "data-testid": "mock-dismiss-dialog",
              onClick: () => onOpenChange?.(false),
            }, "Dismiss dialog"),
          ])
        )
      : null,
    AlertDialogContent: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogDescription: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogFooter: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogHeader: ({ children, ...props }) => ReactActual.createElement("div", props, children),
    AlertDialogTitle: ({ children, ...props }) => ReactActual.createElement("h2", props, children),
    AlertDialogAction: ({ children, onClick, ...props }) => {
      const context = ReactActual.useContext(DialogContext);
      return ReactActual.createElement("button", {
        type: "button",
        ...props,
        onClick: (event) => {
          onClick?.(event);
          if (!event.defaultPrevented) context?.onOpenChange?.(false);
        },
      }, children);
    },
    AlertDialogCancel: ({ children, onClick, ...props }) => {
      const context = ReactActual.useContext(DialogContext);
      return ReactActual.createElement("button", {
        type: "button",
        ...props,
        onClick: (event) => {
          onClick?.(event);
          if (!event.defaultPrevented) context?.onOpenChange?.(false);
        },
      }, children);
    },
  };
}, { virtual: true });

import CategoryDeleteWarningDialog from "./CategoryDeleteWarningDialog";

function DialogHarness({ action, actionType = "continue" }) {
  const [isOpen, setIsOpen] = useState(true);

  return (
    <CategoryDeleteWarningDialog
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      targetLabel="School"
      targetKind="subcategory"
      count={2}
      onMoveToUncategorized={actionType === "move" ? action : jest.fn()}
      onContinueToTrash={actionType === "continue" ? action : jest.fn()}
      isDark={false}
    />
  );
}

describe("CategoryDeleteWarningDialog async actions", () => {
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

  test("cannot be dismissed while an async action is pending", async () => {
    let resolveAction;
    const pendingAction = new Promise((resolve) => {
      resolveAction = resolve;
    });
    const action = jest.fn(() => pendingAction);

    act(() => root.render(<DialogHarness action={action} actionType="continue" />));

    const continueButton = container.querySelector('[data-testid="category-delete-warning-continue"]');
    await act(async () => {
      continueButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    act(() => {
      container.querySelector('[data-testid="mock-dismiss-dialog"]')
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();

    await act(async () => {
      resolveAction();
      await pendingAction;
    });
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
  });

  test.each([
    ["continue to trash", "continue", "category-delete-warning-continue"],
    ["move to Uncategorized", "move", "category-delete-warning-move-uncategorized"],
  ])("keeps the warning open and disables all controls while %s is pending", async (_label, actionType, actionTestId) => {
    let resolveAction;
    const pendingAction = new Promise((resolve) => {
      resolveAction = resolve;
    });
    const action = jest.fn(() => pendingAction);

    act(() => root.render(<DialogHarness action={action} actionType={actionType} />));

    const actionButton = container.querySelector(`[data-testid="${actionTestId}"]`);
    const continueButton = container.querySelector('[data-testid="category-delete-warning-continue"]');
    const moveButton = container.querySelector('[data-testid="category-delete-warning-move-uncategorized"]');
    const cancelButton = container.querySelector('[data-testid="category-delete-warning-cancel"]');
    expect(actionButton).not.toBeNull();
    expect(continueButton).not.toBeNull();
    expect(moveButton).not.toBeNull();
    expect(cancelButton).not.toBeNull();

    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => {
      actionButton.dispatchEvent(clickEvent);
      await Promise.resolve();
    });

    expect(clickEvent.defaultPrevented).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    expect(continueButton.disabled).toBe(true);
    expect(moveButton.disabled).toBe(true);
    expect(cancelButton.disabled).toBe(true);

    await act(async () => {
      resolveAction();
      await pendingAction;
    });

    expect(container.querySelector('[data-testid="category-delete-warning-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="category-delete-warning-continue"]').disabled).toBe(false);
    expect(container.querySelector('[data-testid="category-delete-warning-move-uncategorized"]').disabled).toBe(false);
    expect(container.querySelector('[data-testid="category-delete-warning-cancel"]').disabled).toBe(false);
  });
});
