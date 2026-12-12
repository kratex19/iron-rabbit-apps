import React from "react";
import * as LucideIcons from "lucide-react";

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
  if (!node || !TYPE_STYLES[node.type]) return null;

  const typeStyle = getNodeTypeStyle(node);
  const ItemIcon = resolveLucideIcon(node.icon) || resolveLucideIcon(TYPE_DEFAULT_ICONS[node.type]);
  const isAccordion = node.type === "M" || node.type === "SC";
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
        <span
          className={`shrink-0 text-xs ${isDark ? "text-slate-400" : "text-gray-500"}`}
          aria-hidden="true"
        >
          {isOpen ? "−" : "+"}
        </span>
      )}
    </>
  );

  const className = `flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left ${isDark ? "border-white/10 bg-white/[0.03]" : "border-gray-200 bg-white"}`;
  const canTrash = typeof onTrash === "function";
  const canReportGlitch = typeof onReportGlitch === "function";
  const canTogglePin = typeof onTogglePin === "function";
  const canCreateChild = typeof onCreateChild === "function";
  const canRename = typeof onRename === "function";
  const TrashIcon = LucideIcons.Trash2 || LucideIcons.Trash;
  const BugIcon = LucideIcons.Bug;
  const PlusIcon = LucideIcons.Plus;
  const PencilIcon = LucideIcons.Pencil;
  const PinIcon = LucideIcons.Pin || LucideIcons.Star;
  const hasActions = canTrash || canReportGlitch || canTogglePin || canCreateChild || canRename;
  const hasDragHandle = !!dragHandleProps;
  const rowClassName = (hasActions || hasDragHandle) ? className.replace("w-full", "min-w-0 flex-1") : className;
  const actionButtonClass = `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${isDark ? "border-white/10 text-slate-300 hover:bg-white/[0.06]" : "border-gray-200 text-gray-600 hover:bg-black/[0.03]"}`;

  const rowControl = canToggle ? (
    <button
      type="button"
      className={`${rowClassName} ${isDark ? "hover:bg-white/[0.06]" : "hover:bg-black/[0.03]"}`}
      onClick={() => onToggle(node.id)}
      aria-expanded={isOpen}
      data-testid={`hierarchy-row-${node.id}`}
    >
      {row}
    </button>
  ) : (
    <div className={rowClassName} data-testid={`hierarchy-row-${node.id}`}>
      {row}
    </div>
  );

  if (!hasActions && !hasDragHandle) return rowControl;

  return (
    <div className="flex min-w-0 items-center gap-1" data-testid={`hierarchy-row-actions-${node.id}`}>
      {hasDragHandle && (
        <button
          type="button"
          ref={dragHandleRef}
          {...dragHandleProps}
          className={actionButtonClass}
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
      {canCreateChild && (
        <button
          type="button"
          className={`${actionButtonClass} ${isDark
            ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/60 hover:bg-emerald-500/20"
            : "border-emerald-600/30 bg-emerald-50 text-emerald-700 hover:border-emerald-600/50 hover:bg-emerald-100"}`}
          onClick={event => onCreateChild(node.id, node.type, event.currentTarget)}
          aria-label={`Add child to ${node.name}`}
          title={`Add child to ${node.name}`}
          data-testid={`hierarchy-create-child-${node.id}`}
        >
          {PlusIcon ? <PlusIcon className="h-4 w-4" aria-hidden="true" /> : "+"}
        </button>
      )}
      {canRename && (
        <button
          type="button"
          className={actionButtonClass}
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
          className={actionButtonClass}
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
          className={actionButtonClass}
          onClick={() => onReportGlitch(node.id)}
          aria-label={`Report a glitch for ${node.name}`}
          title={`Report a glitch for ${node.name}`}
          data-testid={`hierarchy-report-glitch-${node.id}`}
        >
          {BugIcon ? <BugIcon className="h-4 w-4" aria-hidden="true" /> : "!"}
        </button>
      )}
      {canTrash && (
        <button
          type="button"
          className={actionButtonClass}
          onClick={() => onTrash(node.id)}
          aria-label={`Trash ${node.name}`}
          title={`Trash ${node.name}`}
          data-testid={`hierarchy-trash-${node.id}`}
        >
          {TrashIcon ? <TrashIcon className="h-4 w-4" aria-hidden="true" /> : "Trash"}
        </button>
      )}
    </div>
  );
}
