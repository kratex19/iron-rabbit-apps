import React, { useState } from "react";
import * as LucideIcons from "lucide-react";
import {
  getAllowedHierarchyChildTypes,
  getDefaultHierarchyChildType,
} from "./hierarchyModel";

/**
 * IRON RABBIT — isolated hierarchy row
 *
 * Presentational only: this component does not load or save hierarchy data,
 * alter accordion state, or connect itself to the existing Home screen.
 * Type colors identify the hierarchy role; the per-item Lucide icon is
 * supplied by that node's saved `icon` field. Optional actions are
 * rendered as sibling controls so they never become nested buttons.
 */

const TYPE_STYLES = Object.freeze({
  M: {
    text: "M",
    color: "text-red-300",
    background: "bg-red-500/15",
    border: "border-red-400/50",
  },
  SC: {
    text: "SC",
    color: "text-blue-300",
    background: "bg-blue-500/15",
    border: "border-blue-400/50",
  },
  Sc: {
    text: "Sc",
    color: "text-cyan-300",
    background: "bg-cyan-500/15",
    border: "border-cyan-400/50",
  },
  L: {
    text: "L",
    color: "text-emerald-300",
    background: "bg-emerald-500/15",
    border: "border-emerald-400/50",
  },
  SL: {
    text: "SL",
    color: "text-amber-300",
    background: "bg-amber-500/15",
    border: "border-amber-400/50",
  },
  BR: {
    text: "BR",
    color: "text-purple-300",
    background: "bg-purple-500/15",
    border: "border-purple-400/50",
  },
});

export function getHierarchyTypeStyle(type) {
  return TYPE_STYLES[type] || null;
}

const LEVEL_STYLES = Object.freeze([
  {
    color: "text-red-300",
    background: "bg-red-500/15",
    border: "border-red-400/50",
  },
  {
    color: "text-blue-300",
    background: "bg-blue-500/15",
    border: "border-blue-400/50",
  },
  {
    color: "text-emerald-300",
    background: "bg-emerald-500/15",
    border: "border-emerald-400/50",
  },
  {
    color: "text-yellow-300",
    background: "bg-yellow-500/15",
    border: "border-yellow-400/50",
  },
]);

function getNodeTypeStyle(node) {
  if (node.type !== "L") return TYPE_STYLES[node.type] || null;

  const match = typeof node.label === "string" ? node.label.match(/^L([1-9]\d*)$/) : null;
  if (!match) return TYPE_STYLES.L;

  return LEVEL_STYLES[(Number(match[1]) - 1) % LEVEL_STYLES.length];
}

const TYPE_DEFAULT_ICONS = Object.freeze({
  M: "folder",
  SC: "folder-open",
  Sc: "folder-open",
  L: "layers",
  SL: "list",
  BR: "git-branch",
});

function resolveLucideIcon(iconName) {
  if (typeof iconName !== "string" || !iconName.trim()) return null;

  const normalizedName = iconName
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

  return LucideIcons[iconName] || LucideIcons[normalizedName] || null;
}

/**
 * @param {{node: object, isDark?: boolean, onToggle?: Function, onTogglePin?: Function, onTrash?: Function, onReportGlitch?: Function, onCreateChild?: Function, onRename?: Function}} props
 * @returns {JSX.Element|null}
 */
export default function HierarchyRow({
  node,
  isDark = true,
  onToggle = null,
  onTogglePin = null,
  onTrash = null,
  onReportGlitch = null,
  onCreateChild = null,
  onRename = null,
  dragHandleProps = null,
  dragHandleRef = null,
}) {
  const [blueOpen, setBlueOpen] = useState(false);
  if (!node || !TYPE_STYLES[node.type]) return null;

  const typeStyle = getNodeTypeStyle(node);
  const ItemIcon = resolveLucideIcon(node.icon) || resolveLucideIcon(TYPE_DEFAULT_ICONS[node.type]);
  const isAccordion = ["M", "SC", "Sc", "L", "SL", "BR"].includes(node.type);
  const canToggle = isAccordion && typeof onToggle === "function";
  const isOpen = node.accordion_open === true;
  const typeLabel = node.label || typeStyle.text;

  const row = (
    <>
      <span
        className={`inline-flex min-w-8 h-7 items-center justify-center rounded-md border px-1.5 text-[10px] font-bold tracking-wide ${typeStyle.color} ${typeStyle.background} ${typeStyle.border}`}
        data-testid={`hierarchy-type-${node.id}`}
        aria-label={`Hierarchy type ${typeLabel}`}
      >
        {typeLabel}
      </span>
      {ItemIcon ? (
        <ItemIcon
          className={`h-4 w-4 shrink-0 ${typeStyle.color}`}
          strokeWidth={2}
          aria-hidden="true"
          data-testid={`hierarchy-icon-${node.id}`}
        />
      ) : (
        <span
          className={`h-4 w-4 shrink-0 rounded-sm border ${typeStyle.border} ${typeStyle.background}`}
          aria-hidden="true"
          data-testid={`hierarchy-icon-placeholder-${node.id}`}
        />
      )}
      <span className={`min-w-0 flex-1 truncate text-sm font-medium ${isDark ? "text-slate-100" : "text-gray-900"}`}>
        {node.name}
      </span>
      {canToggle && (
        LucideIcons.ChevronDown ? (
          <LucideIcons.ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-300 ease-out ${isOpen ? "rotate-180" : ""} ${isDark ? "text-slate-400" : "text-gray-500"}`}
            aria-hidden="true"
            data-testid={`hierarchy-chevron-${node.id}`}
          />
        ) : (
          <span aria-hidden="true">{isOpen ? "−" : "+"}</span>
        )
      )}
    </>
  );

  const canTrash = typeof onTrash === "function";
  const canReportGlitch = typeof onReportGlitch === "function";
  const canTogglePin = typeof onTogglePin === "function";
  const canCreateChild = typeof onCreateChild === "function";
  const canRename = typeof onRename === "function";
  const allowedChildTypes = getAllowedHierarchyChildTypes(node.type);
  const greenChildType = getDefaultHierarchyChildType(
    node.type,
    node.green_plus_last_child_type
  );
  const TrashIcon = LucideIcons.Trash2 || LucideIcons.Trash;
  const BugIcon = LucideIcons.Bug;
  const PlusIcon = LucideIcons.Plus;
  const PencilIcon = LucideIcons.Pencil;
  const PinIcon = LucideIcons.Pin || LucideIcons.Star;
  const hasActions = canTrash || canReportGlitch || canTogglePin || canCreateChild || canRename;
  const hasDragHandle = !!dragHandleProps;
  const rowShellClass = `relative flex min-w-0 w-full items-center gap-0.5 rounded-lg border p-1 focus-within:ring-1 focus-within:ring-indigo-400/70 sm:gap-1 sm:p-1.5 ${isDark ? "border-white/10 bg-white/[0.03]" : "border-gray-200 bg-white"}`;
  const hierarchyNewGlowStyle = node.hierarchy_new_glow
    ? {
        "--hierarchy-new-glow": ({
          M: "239,68,68",
          SC: "96,165,250",
          Sc: "34,211,238",
          L: "52,211,153",
          SL: "251,191,36",
          BR: "168,85,247",
        })[node.type] || "20,184,166",
      }
    : undefined;
  // Home brightness intentionally overrides neutral text classes. Keep the
  // layout shared but apply neutral colors only to non-semantic actions.
  const actionButtonBaseClass = "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-none border-0 bg-transparent p-0 text-sm outline-none transition-colors focus-visible:outline-none sm:h-8 sm:w-8";
  const actionButtonClass = `${actionButtonBaseClass} ${isDark ? "text-slate-400 hover:text-slate-100" : "text-gray-500 hover:text-gray-900"}`;
  const actionGroupClass = "flex shrink-0 items-center gap-0 sm:gap-0.5";

  const rowControl = canToggle ? (
    <button
      type="button"
      className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-none border-0 bg-transparent px-1.5 py-2 text-left outline-none focus-visible:outline-none sm:gap-2 sm:px-2 ${isDark ? "text-slate-100" : "text-gray-900"}`}
      onClick={() => onToggle(node.id)}
      aria-expanded={isOpen}
      data-testid={`hierarchy-row-${node.id}`}
    >
      {row}
    </button>
  ) : (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-2 sm:gap-2 sm:px-2" data-testid={`hierarchy-row-${node.id}`}>
      {row}
    </div>
  );

  return (
    <div
      className={`${rowShellClass}${node.hierarchy_new_glow ? " hierarchy-new-row" : ""}`}
      style={hierarchyNewGlowStyle}
      data-testid={`hierarchy-row-frame-${node.id}`}
      data-has-actions={hasActions || hasDragHandle ? "true" : "false"}
    >
      {hasDragHandle && (
        <button
          type="button"
          ref={dragHandleRef}
          {...dragHandleProps}
          className={`${actionButtonClass} ${isDark ? "text-slate-500 hover:text-slate-200" : "text-gray-400 hover:text-gray-700"}`}
          aria-label={`Move ${node.name}`}
          title={`Move ${node.name}`}
          data-testid={`hierarchy-drag-handle-${node.id}`}
        >
          {LucideIcons.GripVertical ? (
            <LucideIcons.GripVertical className="h-4 w-4" aria-hidden="true" />
          ) : "⋮⋮"}
        </button>
      )}
      {rowControl}
      {(hasActions || hasDragHandle) && (
        <div className={actionGroupClass} data-testid={`hierarchy-row-actions-${node.id}`}>
          {canCreateChild && node.type !== "BR" && greenChildType && (
            <button
              type="button"
              className={`${actionButtonBaseClass} ${isDark ? "text-emerald-400 hover:text-emerald-300" : "text-emerald-600 hover:text-emerald-700"}`}
              onClick={() => onCreateChild(node.id, node.type, greenChildType)}
              aria-label={`Add ${greenChildType} child to ${node.name}`}
              title={`Add ${greenChildType} child to ${node.name}`}
              data-testid={`hierarchy-create-child-${node.id}`}
            >
              {PlusIcon ? <PlusIcon className="h-4 w-4" aria-hidden="true" /> : "+"}
            </button>
          )}
          {canCreateChild && allowedChildTypes.length > 0 && (
            <span className="relative inline-flex shrink-0">
              <button
                type="button"
                className={`${actionButtonBaseClass} ${isDark ? "text-sky-400 hover:text-sky-300" : "text-sky-600 hover:text-sky-700"}`}
                onClick={() => setBlueOpen(open => !open)}
                aria-label={`Choose child type for ${node.name}`}
                title={`Choose child type for ${node.name}`}
                data-testid={`hierarchy-blue-plus-${node.id}`}
              >
                {PlusIcon ? <PlusIcon className="h-4 w-4" aria-hidden="true" /> : "+"}
              </button>
              {blueOpen && (
                <select
                  autoFocus
                  value=""
                  onChange={event => {
                    const childType = event.target.value;
                    if (allowedChildTypes.includes(childType)) {
                      onCreateChild(node.id, node.type, childType);
                    }
                    setBlueOpen(false);
                  }}
                  onBlur={() => setBlueOpen(false)}
                  aria-label={`Permitted child types for ${node.name}`}
                  data-testid={`hierarchy-child-type-dropdown-${node.id}`}
                  className={`absolute right-0 top-full z-30 mt-1 h-8 w-28 rounded-md border px-1 text-xs shadow-lg ${isDark ? "border-sky-400/40 bg-slate-900 text-sky-200" : "border-sky-300 bg-white text-sky-700"}`}
                >
                  <option value="">Type</option>
                  {allowedChildTypes.map(childType => (
                    <option key={childType} value={childType}>{childType}</option>
                  ))}
                </select>
              )}
            </span>
          )}
          {canRename && (
            <button
              type="button"
              className={`${actionButtonClass} ${isDark ? "hover:text-indigo-300" : "hover:text-indigo-700"}`}
              onClick={() => onRename(node)}
              aria-label={`Rename ${node.name}`}
              title={`Rename ${node.name}`}
              data-testid={`hierarchy-rename-${node.id}`}
            >
              {PencilIcon ? <PencilIcon className="h-4 w-4" aria-hidden="true" /> : "✎"}
            </button>
          )}
          {canTogglePin && (
            <button
              type="button"
              className={`${actionButtonClass} ${node.pinned === true
                ? (isDark ? "text-violet-300" : "text-violet-700")
                : ""}`}
              onClick={() => onTogglePin(node.id, node.pinned !== true)}
              aria-label={node.pinned === true ? `Unpin ${node.name}` : `Pin ${node.name}`}
              title={node.pinned === true ? `Unpin ${node.name}` : `Pin ${node.name}`}
              aria-pressed={node.pinned === true}
              data-testid={`hierarchy-pin-toggle-${node.id}`}
            >
              {PinIcon ? <PinIcon className="h-4 w-4" aria-hidden="true" /> : "★"}
            </button>
          )}
          {canReportGlitch && (
            <button
              type="button"
              className={`${actionButtonClass} ${isDark ? "hover:text-sky-300" : "hover:text-sky-700"}`}
              onClick={() => onReportGlitch(node.id)}
              aria-label={`Report a glitch for ${node.name}`}
              title={`Report a glitch for ${node.name}`}
              id={`hierarchy-report-glitch-${node.id}`}
              data-testid={`hierarchy-report-glitch-${node.id}`}
            >
              {BugIcon ? <BugIcon className="h-4 w-4" aria-hidden="true" /> : "!"}
            </button>
          )}
          {canTrash && (
            <button
              type="button"
              className={`${actionButtonClass} ${isDark ? "hover:text-rose-300" : "hover:text-rose-700"}`}
              onClick={() => onTrash(node.id)}
              aria-label={`Trash ${node.name}`}
              title={`Trash ${node.name}`}
              data-testid={`hierarchy-trash-${node.id}`}
            >
              {TrashIcon ? <TrashIcon className="h-4 w-4" aria-hidden="true" /> : "Trash"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
