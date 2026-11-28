import React from "react";
import { Badge } from "../components/ui/badge";
import { ChevronDown, Pin } from "lucide-react";

/**
 * A pinned subcategory is a shortcut to its original hierarchy location.
 * It does not render a second copy of the notes contained in that path.
 */
export default function PinnedSubcategoryShortcut({
  path,
  label,
  noteCount,
  isDark,
  greenAccent,
  onOpen,
  onUnpin,
}) {
  const testLabel = path[path.length - 1];

  return (
    <div
      className={`relative rounded-md border overflow-hidden bg-transparent mb-1.5 ${isDark ? "border-white/10" : "border-gray-200"}`}
      data-testid={`pinned-sub-item-${testLabel}`}
    >
      <button
        type="button"
        onClick={() => onOpen(path)}
        aria-label={`Open ${label} in its original hierarchy`}
        title="Open this subcategory in its original hierarchy"
        className={`w-full flex items-center gap-2 px-2.5 py-2 pr-9 text-left transition-colors ${isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]"}`}
        data-testid={`pinned-sub-toggle-${testLabel}`}
      >
        <div
          className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 shadow"
          style={{ background: greenAccent }}
          aria-hidden="true"
        >
          <Pin className="w-3 h-3 text-white" strokeWidth={2.6} fill="currentColor" />
        </div>
        <span className={`text-sm truncate flex-1 ${isDark ? "text-white font-medium" : "text-gray-800 font-medium"}`}>
          {label}
        </span>
        <Badge
          variant="outline"
          className={`text-[10px] flex-shrink-0 ${isDark ? "" : "text-gray-800 border-gray-300"}`}
        >
          {noteCount}
        </Badge>
        <ChevronDown className={`w-3.5 h-3.5 -rotate-90 flex-shrink-0 ${isDark ? "text-slate-400" : "text-gray-500"}`} />
      </button>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onUnpin(path);
        }}
        aria-label={`Unpin ${testLabel} from top`}
        title="Pinned subcategory — tap to unpin"
        className="absolute right-1 top-1 w-7 h-7 inline-flex items-center justify-center rounded-md text-emerald-400 hover:bg-emerald-500/10"
        data-testid={`pinned-sub-unpin-${testLabel}`}
      >
        <Pin className="w-3.5 h-3.5" strokeWidth={2.4} fill="currentColor" />
      </button>
    </div>
  );
}
