import React, { act } from "react";
import { createRoot } from "react-dom/client";

// Keep this focused component test independent of Badge's app-wide alias imports.
jest.mock("../components/ui/badge", () => ({
  Badge: ({ children, ...props }) => jest.requireActual("react").createElement("span", props, children),
}));

import PinnedSubcategoryShortcut from "./PinnedSubcategoryShortcut";

describe("PinnedSubcategoryShortcut", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  test("opens the original hierarchy using the complete path", () => {
    const path = ["Home", "School", "Art", "Painting"];
    const onOpen = jest.fn();
    const onUnpin = jest.fn();

    act(() => {
      root.render(
        <PinnedSubcategoryShortcut
          path={path}
          label="Home › School › Art › Painting"
          noteCount={3}
          isDark
          greenAccent="#16a34a"
          onOpen={onOpen}
          onUnpin={onUnpin}
        />
      );
    });

    const shortcut = container.querySelector('[data-testid="pinned-sub-toggle-Painting"]');
    expect(shortcut).not.toBeNull();

    act(() => {
      shortcut.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(path);
    expect(onUnpin).not.toHaveBeenCalled();
  });

  test("unpins without also opening the hierarchy shortcut", () => {
    const path = ["Home", "School", "Art"];
    const onOpen = jest.fn();
    const onUnpin = jest.fn();

    act(() => {
      root.render(
        <PinnedSubcategoryShortcut
          path={path}
          label="Home › School › Art"
          noteCount={2}
          isDark={false}
          greenAccent="#16a34a"
          onOpen={onOpen}
          onUnpin={onUnpin}
        />
      );
    });

    const unpin = container.querySelector('[data-testid="pinned-sub-unpin-Art"]');
    expect(unpin).not.toBeNull();

    act(() => {
      unpin.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onUnpin).toHaveBeenCalledTimes(1);
    expect(onUnpin).toHaveBeenCalledWith(path);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
