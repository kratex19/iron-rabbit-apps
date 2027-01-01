/**
 * Reserve just enough of Home's current hierarchy height to keep the page's
 * existing scroll position valid while an accordion removes content.
 * This is a visual floor, not a hierarchy node, saved preference, or drop area.
 */
export function getHierarchyScrollFloor({ scrollTop, scrollHeight, viewportHeight, hierarchyHeight }) {
  if (![scrollTop, scrollHeight, viewportHeight, hierarchyHeight].every(Number.isFinite) ||
      scrollTop <= 0 || viewportHeight <= 0 || hierarchyHeight <= 0) return 0;
  const remainingScroll = Math.max(0, scrollHeight - viewportHeight - scrollTop);
  return Math.max(0, Math.ceil(hierarchyHeight - remainingScroll));
}

function findScrollHost(element) {
  const doc = element.ownerDocument;
  const view = doc?.defaultView;
  if (!view) return null;

  // Home normally scrolls the document. Respect a real, independently
  // scrollable ancestor if the hierarchy is ever rendered inside one.
  for (let parent = element.parentElement;
    parent && parent !== doc.body && parent !== doc.documentElement;
    parent = parent.parentElement) {
    if (parent.clientHeight > 0 &&
        parent.scrollHeight > parent.clientHeight &&
        /^(auto|scroll|overlay)$/.test(view.getComputedStyle(parent).overflowY)) {
      return { root: parent, target: parent };
    }
  }
  const root = doc.scrollingElement || doc.documentElement;
  return root ? { root, target: view } : null;
}

export function createHierarchyScrollStabilizer(element) {
  let host = null;
  let floor = 0;
  let lastScrollTop = 0;

  const dispose = () => {
    host?.target.removeEventListener("scroll", handleScroll);
    host = null;
    floor = 0;
    lastScrollTop = 0;
    element.style.minHeight = "";
  };

  const handleScroll = () => {
    if (!host) return;
    const scrollTop = Math.max(0, host.root.scrollTop);
    if (scrollTop <= 0) {
      dispose();
      return;
    }

    // Reduce the reserved height by no more than the distance the user
    // has moved upward. Never expand it on a downward scroll: that could
    // create unlimited blank scrollable space below the final real row.
    if (scrollTop < lastScrollTop) {
      floor = Math.max(0, floor - (lastScrollTop - scrollTop));
      if (floor === 0) {
        dispose();
        return;
      }
      element.style.minHeight = `${floor}px`;
    }
    lastScrollTop = scrollTop;
  };

  const reserve = () => {
    const nextHost = findScrollHost(element);
    if (!nextHost) {
      dispose();
      return;
    }
    if (host && host.root !== nextHost.root) dispose();

    const { root, target } = nextHost;
    const nextFloor = getHierarchyScrollFloor({
      scrollTop: root.scrollTop,
      scrollHeight: root.scrollHeight,
      viewportHeight: root.clientHeight,
      hierarchyHeight: element.getBoundingClientRect().height,
    });
    if (nextFloor === 0) {
      dispose();
      return;
    }

    // Set synchronously before React closes the accordion. The existing
    // height animation can then run without the scroll range being clamped.
    floor = nextFloor;
    lastScrollTop = root.scrollTop;
    element.style.minHeight = `${floor}px`;
    if (!host) {
      host = nextHost;
      target.addEventListener("scroll", handleScroll, { passive: true });
    }
  };

  return { reserve, dispose };
}
