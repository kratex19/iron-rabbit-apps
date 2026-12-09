import React from "react";
import { ChevronRight, Pin } from "lucide-react";

/**
 * A permanent-ID hierarchy pin is a shortcut to its original tree node.
 * It never clones nodes, notes, descendants, or legacy category paths.
 */
export default function PinnedHierarchyShortcut({
  shortcut,
  isDark = true,
  onOpen,
  onUnpin,
}) {
  if (!shortcut || typeof shortcut.nodeId !== "string" || !shortcut.nodeId) {
    return null;
  }

  const path = Array.isArray(shortcut.path) ? shortcut.path : [];
  const ancestry = path
    .map(entry => String(entry?.name ?? "").trim())
    .filter(Boolean)
    .join(" › ");
  const typeLabel = String(shortcut.label || shortcut.type || "Item");

  return (
    <div
      className={`flex min-w-0 items-center gap-1 rounded-md border px-2 py-1.5 mb-1.5 ${isDark ? "border-white/10 bg-white/[0.02]" : "border-gray-200 bg-white"}`}
      data-testid={`pinned-hierarchy-item-${shortcut.nodeId}`}
      data-hierarchy-node-id={shortcut.nodeId}
    >
      <button
        type="button"
        onClick={() => onOpen?.(shortcut.nodeId)}
        className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left ${isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]"}`}
        aria-label={`Open pinned ${shortcut.name} in its original hierarchy`}
        title={ancestry}
        data-testid={`pinned-hierarchy-open-${shortcut.nodeId}`}
      >
        <span className="inline-flex h-6 min-w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 px-1 text-[10px] font-semibold text-emerald-500">
          {typeLabel}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm font-medium ${isDark ? "text-slate-100" : "text-gray-900"}`}>
            {shortcut.name}
          </span>
          <span className={`block truncate text-[10px] ${isDark ? "text-slate-500" : "text-gray-500"}`}>
            {ancestry}
          </span>
        </span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => onUnpin?.(shortcut.nodeId)}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${isDark ? "text-emerald-300 hover:bg-emerald-500/10" : "text-emerald-700 hover:bg-emerald-50"}`}
        aria-label={`Unpin ${shortcut.name}`}
        title={`Unpin ${shortcut.name}`}
        data-testid={`pinned-hierarchy-unpin-${shortcut.nodeId}`}
      >
        <Pin className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true" />
      </button>
    </div>
  );
}
