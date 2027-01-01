import { createHierarchyScrollStabilizer, getHierarchyScrollFloor } from "./hierarchyScrollStabilizer";

describe("Home hierarchy scroll position stabilization", () => {
  test("does not reserve space at the top of the page", () => {
    expect(getHierarchyScrollFloor({
      scrollTop: 0, viewportHeight: 500, scrollHeight: 900, hierarchyHeight: 650,
    })).toBe(0);
  });

  test("reserves the current height at the bottom and only the needed height elsewhere", () => {
    const dimensions = { viewportHeight: 500, scrollHeight: 1200, hierarchyHeight: 650 };
    expect(getHierarchyScrollFloor({ ...dimensions, scrollTop: 700 })).toBe(650);
    expect(getHierarchyScrollFloor({ ...dimensions, scrollTop: 400 })).toBe(350);
    expect(getHierarchyScrollFloor({
      viewportHeight: 500, scrollHeight: 1600, hierarchyHeight: 200, scrollTop: 100,
    })).toBe(0);
  });

  function makeFixture(nested = false) {
    const page = { scrollTop: 700, clientHeight: 500, scrollHeight: 1200 };
    const listeners = new Map();
    const target = {
      addEventListener: jest.fn((name, handler) => listeners.set(name, handler)),
      removeEventListener: jest.fn((name, handler) => {
        if (listeners.get(name) === handler) listeners.delete(name);
      }),
    };
    const body = {};
    const scroller = nested ? { ...page, ...target, parentElement: body } : page;
    const parent = nested ? scroller : body;
    const element = {
      parentElement: parent,
      ownerDocument: {
        scrollingElement: page,
        documentElement: page,
        body,
        defaultView: { ...target, getComputedStyle: () => ({ overflowY: "auto" }) },
      },
      style: { minHeight: "" },
      getBoundingClientRect: () => ({ height: 650 }),
    };
    return { element, page, scroller, target, scroll: () => listeners.get("scroll")?.() };
  }

  test.each([false, true])("reserves the scroll floor and releases it as the user scrolls upward (nested=%s)", nested => {
    const { element, scroller, target, scroll } = makeFixture(nested);
    const stabilizer = createHierarchyScrollStabilizer(element);
    stabilizer.reserve();
    expect(element.style.minHeight).toBe("650px");
    expect(target.addEventListener).toHaveBeenCalledTimes(1);

    scroller.scrollTop = 600;
    scroll();
    expect(element.style.minHeight).toBe("550px");
    scroller.scrollTop = 650;
    scroll();
    expect(element.style.minHeight).toBe("550px");
    scroller.scrollTop = 0;
    scroll();
    expect(element.style.minHeight).toBe("");
    expect(target.removeEventListener).toHaveBeenCalledTimes(1);
  });

  test("a new collapse recalculates the floor without duplicating listeners; unmount releases it", () => {
    const { element, scroller, target } = makeFixture();
    const stabilizer = createHierarchyScrollStabilizer(element);
    stabilizer.reserve();
    scroller.scrollTop = 400;
    stabilizer.reserve();
    expect(element.style.minHeight).toBe("350px");
    expect(target.addEventListener).toHaveBeenCalledTimes(1);
    stabilizer.dispose();
    expect(element.style.minHeight).toBe("");
    expect(target.removeEventListener).toHaveBeenCalledTimes(1);
  });
});
