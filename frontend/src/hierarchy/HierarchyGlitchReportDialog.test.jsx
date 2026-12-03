import React, { act } from "react";
import { createRoot } from "react-dom/client";
import HierarchyGlitchReportDialog from "./HierarchyGlitchReportDialog";

jest.mock("sonner", () => ({
  toast: { success: jest.fn() },
}));

jest.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, onOpenChange, children }) => open ? (
    <div data-testid="dialog-root">
      <button data-testid="dialog-dismiss" onClick={() => onOpenChange(false)}>Dismiss</button>
      {children}
    </div>
  ) : null,
  DialogContent: ({ children, ...props }) => <div {...props}>{children}</div>,
  DialogDescription: ({ children, ...props }) => <p {...props}>{children}</p>,
  DialogFooter: ({ children, ...props }) => <footer {...props}>{children}</footer>,
  DialogHeader: ({ children, ...props }) => <header {...props}>{children}</header>,
  DialogTitle: ({ children, ...props }) => <h2 {...props}>{children}</h2>,
}));

jest.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }) => <button {...props}>{children}</button>,
}));

describe("HierarchyGlitchReportDialog", () => {
  let container;
  let root;
  let originalLocationDescriptor;

  const context = {
    item_id: "level-17",
    item_name: "Pencils",
    item_type: "L",
    parent_id: "subcategory-writing",
    path: [
      { id: "main-school", name: "School Supplies", type: "M", display_label: "M" },
      { id: "subcategory-writing", name: "Writing", type: "SC", display_label: "SC" },
      { id: "level-17", name: "Pencils", type: "L", display_label: "L1" },
    ],
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    originalLocationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    if (originalLocationDescriptor) {
      Object.defineProperty(window, "location", originalLocationDescriptor);
    }
  });

  test("does not render while there is no selected hierarchy context", () => {
    act(() => root.render(
      <HierarchyGlitchReportDialog context={null} onClose={jest.fn()} />
    ));

    expect(container.querySelector('[data-testid="hierarchy-glitch-report-dialog"]')).toBeNull();
  });

  test("shows the selected item, permanent ID, and root-to-item hierarchy path", () => {
    act(() => root.render(
      <HierarchyGlitchReportDialog context={context} onClose={jest.fn()} isDark />
    ));

    expect(container.querySelector('[data-testid="hierarchy-glitch-report-dialog"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="hierarchy-glitch-context"]').textContent)
      .toContain("Permanent ID: level-17");
    expect(container.textContent).toContain("M: School Supplies");
    expect(container.textContent).toContain("SC: Writing");
    expect(container.textContent).toContain("L1: Pencils");
  });

  test("cancel closes the dialog, clears the description, and notifies the owner", () => {
    const onClose = jest.fn();

    act(() => root.render(
      <HierarchyGlitchReportDialog context={context} onClose={onClose} />
    ));

    const description = container.querySelector('[data-testid="hierarchy-glitch-description"]');
    act(() => {
      description.value = "The wrong level opened.";
      description.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(description.value).toBe("The wrong level opened.");

    act(() => container.querySelector('[data-testid="hierarchy-glitch-cancel"]').click());
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.render(
      <HierarchyGlitchReportDialog context={context} onClose={onClose} />
    ));
    expect(container.querySelector('[data-testid="hierarchy-glitch-description"]').value).toBe("");
  });

  test("opening a second report after closing the first resets item context and description", () => {
    const onClose = jest.fn();
    const secondContext = {
      item_id: "level-22",
      item_name: "Markers",
      item_type: "L",
      parent_id: "subcategory-art",
      path: [
        { id: "main-school", name: "School Supplies", type: "M", display_label: "M" },
        { id: "subcategory-art", name: "Art", type: "SC", display_label: "SC" },
        { id: "level-22", name: "Markers", type: "L", display_label: "L1" },
      ],
    };

    act(() => root.render(
      <HierarchyGlitchReportDialog context={context} onClose={onClose} />
    ));

    const firstDescription = container.querySelector('[data-testid="hierarchy-glitch-description"]');
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      ).set;
      setValue.call(firstDescription, "The first report description.");
      firstDescription.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(firstDescription.value).toBe("The first report description.");
    expect(container.textContent).toContain("Pencils");

    act(() => container.querySelector('[data-testid="hierarchy-glitch-cancel"]').click());
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.render(
      <HierarchyGlitchReportDialog context={secondContext} onClose={onClose} />
    ));

    expect(container.textContent).toContain("Markers");
    expect(container.textContent).not.toContain("Pencils");
    expect(container.querySelector('[data-testid="hierarchy-glitch-description"]').value).toBe("");
  });

  test("dialog dismissal uses the same close callback", () => {
    const onClose = jest.fn();

    act(() => root.render(
      <HierarchyGlitchReportDialog context={context} onClose={onClose} />
    ));

    act(() => container.querySelector('[data-testid="dialog-dismiss"]').click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("prepares a reviewable email with permanent IDs, ancestry, and the description", () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { href: "" },
    });
    const { toast } = require("sonner");
    const onClose = jest.fn();

    act(() => root.render(
      <HierarchyGlitchReportDialog context={context} onClose={onClose} />
    ));

    const description = container.querySelector('[data-testid="hierarchy-glitch-description"]');
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      ).set;
      setValue.call(description, "The item moved under the wrong subcategory.");
      description.dispatchEvent(new Event("input", { bubbles: true }));
    });

    act(() => container.querySelector('[data-testid="hierarchy-glitch-email"]').click());

    expect(window.location.href).toMatch(/^mailto:support@ironrabbitapps\.com\?/);
    const params = new URLSearchParams(window.location.href.split("?")[1]);
    expect(params.get("subject")).toContain("Pencils");
    expect(params.get("body")).toContain("Permanent item ID: level-17");
    expect(params.get("body")).toContain("Parent ID: subcategory-writing");
    expect(params.get("body")).toContain("M: School Supplies [ID: main-school]");
    expect(params.get("body")).toContain("SC: Writing [ID: subcategory-writing]");
    expect(params.get("body")).toContain("L1: Pencils [ID: level-17]");
    expect(params.get("body")).toContain("The item moved under the wrong subcategory.");
    expect(toast.success).toHaveBeenCalledWith("Opening your email app with the report details...");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
