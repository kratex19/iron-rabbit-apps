import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";

jest.mock("@/components/ui/alert-dialog", () => {
  const R = require("react");
  const DialogContext = R.createContext(null);
  const passthrough = (tag) => ({ children, ...props }) =>
    R.createElement(tag, props, children);
  return {
    AlertDialog: ({ open, onOpenChange, children }) => open
      ? R.createElement(DialogContext.Provider, { value: onOpenChange },
          R.createElement("div", { "data-testid": "mock-alert-dialog" }, children))
      : null,
    AlertDialogContent: passthrough("div"),
    AlertDialogDescription: passthrough("div"),
    AlertDialogFooter: passthrough("div"),
    AlertDialogHeader: passthrough("div"),
    AlertDialogTitle: passthrough("h2"),
    AlertDialogAction: ({ children, onClick, ...props }) => {
      const onOpenChange = R.useContext(DialogContext);
      return R.createElement("button", {
        type: "button",
        ...props,
        onClick: (event) => {
          onClick?.(event);
          if (!event.defaultPrevented) onOpenChange?.(false);
        },
      }, children);
    },
    AlertDialogCancel: ({ children, onClick, ...props }) => {
      const onOpenChange = R.useContext(DialogContext);
      return R.createElement("button", {
        type: "button",
        ...props,
        onClick: (event) => {
          onClick?.(event);
          onOpenChange?.(false);
        },
      }, children);
    },
  };
}, { virtual: true });

import DeleteChoiceDialog from "./DeleteChoiceDialog";

function DeleteChoiceHarness({ action }) {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <div>
      <DeleteChoiceDialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        count={2}
        onArchive={action}
        onTrash={action}
        isDark={false}
      />
      <output data-testid="dialog-open">{String(isOpen)}</output>
    </div>
  );
}

describe("DeleteChoiceDialog async actions", () => {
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

  const render = (action) => act(() => root.render(<DeleteChoiceHarness action={action} />));
  const click = (testId) => {
    const button = container.querySelector(`[data-testid="${testId}"]`);
    expect(button).not.toBeNull();
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  };

  test("explains that Trash is retained until manual deletion", () => {
    render(jest.fn());
    const description = container.querySelector('[data-testid="delete-choice-dialog"]').textContent;
    expect(description).toContain("remains until restored or manually deleted");
    expect(description).toContain("Empty Trash permanently removes it now");
    expect(description).not.toContain("30 days");
    expect(description).not.toContain("auto-purge");
  });

  test.each([
    ["Archive", "delete-choice-archive"],
    ["Trash", "delete-choice-trash"],
  ])("%s stays open and blocks all controls while its action is pending", async (_label, testId) => {
    let resolveAction;
    const action = jest.fn(() => new Promise((resolve) => { resolveAction = resolve; }));
    render(action);

    click(testId);

    expect(action).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="dialog-open"]').textContent).toBe("true");
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-archive"]').disabled).toBe(true);
    expect(container.querySelector('[data-testid="delete-choice-trash"]').disabled).toBe(true);
    expect(container.querySelector('[data-testid="delete-choice-cancel"]').disabled).toBe(true);

    await act(async () => resolveAction());

    expect(container.querySelector('[data-testid="dialog-open"]').textContent).toBe("true");
    expect(container.querySelector('[data-testid="delete-choice-archive"]').disabled).toBe(false);
    expect(container.querySelector('[data-testid="delete-choice-trash"]').disabled).toBe(false);
    expect(container.querySelector('[data-testid="delete-choice-cancel"]').disabled).toBe(false);
  });

  test("remains open when the parent handles an unsuccessful action", async () => {
    const action = jest.fn(async () => {
      try {
        await Promise.reject(new Error("storage unavailable"));
      } catch {
        // AppModals owns the error notification and leaves the chooser open.
      }
    });
    render(action);

    await act(async () => {
      click("delete-choice-archive");
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="dialog-open"]').textContent).toBe("true");
    expect(container.querySelector('[data-testid="delete-choice-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="delete-choice-archive"]').disabled).toBe(false);
  });
});
