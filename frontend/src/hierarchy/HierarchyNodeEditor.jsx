import React, { useEffect, useRef, useState } from "react";
import { getAllowedHierarchyChildTypes } from "./hierarchyModel";

const TYPE_NAMES = {
  M: "Main Category",
  SC: "Subcategory",
  Sc: "Nested Subcategory",
  L: "Level",
  SL: "Sublevel",
  BR: "Branch",
};

// Only move an editor when its Save control would be behind or below the FAB.
export function getHierarchySaveClearance(saveRect, fabRect, viewportHeight) {
  const gap = 12;
  if (!saveRect || !fabRect || saveRect.height <= 0 ||
      fabRect.width <= 0 || fabRect.height <= 0 ||
      !Number.isFinite(viewportHeight)) return 0;
  if (saveRect.right <= fabRect.left || saveRect.left >= fabRect.right ||
      saveRect.bottom + gap <= fabRect.top) return 0;
  return Math.max(0, Math.ceil(viewportHeight - fabRect.top + gap));
}

/**
 * Small inline editor for permanent-ID hierarchy creation and renaming.
 * Parent/type rules always come from hierarchyModel, never duplicated here.
 */
export default function HierarchyNodeEditor({
  mode = "create",
  node = null,
  parentId = null,
  parentType = null,
  desiredType = null,
  isDark = true,
  onSave,
  onCancel,
}) {
  const allowedTypes = mode === "create"
    ? getAllowedHierarchyChildTypes(parentType)
    : [];
  const [name, setName] = useState(mode === "rename" ? node?.name || "" : "");
  const [type, setType] = useState(
    allowedTypes.includes(desiredType) ? desiredType : (allowedTypes[0] || "")
  );
  const [error, setError] = useState("");

  const formRef = useRef(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form?.closest('[data-testid="notes-grouped-permanent-hierarchy"]')) return;
    const doc = form.ownerDocument;
    const view = doc.defaultView;
    const fab = doc.querySelector('[data-testid="fab-add-note"]');
    const save = form.querySelector('button[type="submit"]');
    if (!view || !fab || !save) return;

    // Let the input's autofocus settle before checking the Save position.
    const frame = view.requestAnimationFrame(() => {
      const clearance = getHierarchySaveClearance(
        save.getBoundingClientRect(), fab.getBoundingClientRect(), view.innerHeight
      );
      if (clearance > 0 && typeof save.scrollIntoView === "function") {
        save.style.scrollMarginBottom = `${clearance}px`;
        const reducedMotion = view.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
        save.scrollIntoView({
          block: "end",
          inline: "nearest",
          behavior: reducedMotion ? "auto" : "smooth",
        });
      }
    });
    return () => view.cancelAnimationFrame(frame);
  }, []);

  if (mode === "create" && allowedTypes.length === 0) return null;
  if (mode === "rename" && (!node || typeof node.id !== "string")) return null;

  const darkText = isDark ? "text-slate-100" : "text-gray-900";
  const fieldClass = `w-full rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500 ${isDark ? "border-white/15 bg-slate-900 text-slate-100" : "border-gray-300 bg-white text-gray-900"}`;

  const handleSubmit = async event => {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Enter a name before saving.");
      return;
    }
    if (mode === "create" && !allowedTypes.includes(type)) {
      setError("Choose a valid hierarchy item type.");
      return;
    }
    if (typeof onSave !== "function") {
      setError("Hierarchy changes are not available right now.");
      return;
    }

    setError("");
    try {
      if (mode === "rename") {
        await onSave({ nodeId: node.id, name: cleanName });
      } else {
        await onSave({ type, name: cleanName, parentId });
      }
    } catch (saveError) {
      setError(saveError?.message || "Could not save this hierarchy item.");
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className={`min-w-0 space-y-2 rounded-lg border p-3 ${isDark ? "border-white/15 bg-slate-900/70" : "border-gray-200 bg-gray-50"}`}
      data-testid={mode === "rename" ? `hierarchy-rename-editor-${node.id}` : `hierarchy-create-editor-${parentId || "root"}`}
      aria-label={mode === "rename" ? `Rename ${node.name}` : "Create hierarchy item"}
    >
      <div className={`text-xs font-semibold ${darkText}`}>
        {mode === "rename" ? "Rename item" : "Create hierarchy item"}
      </div>
      {mode === "create" && (
        <label className={`block space-y-1 text-xs ${darkText}`}>
          <span>Item type</span>
          <select
            className={fieldClass}
            value={type}
            onChange={event => setType(event.target.value)}
            aria-label="Hierarchy item type"
            data-testid="hierarchy-create-type"
          >
            {allowedTypes.map(itemType => (
              <option key={itemType} value={itemType}>
                {itemType} — {TYPE_NAMES[itemType] || itemType}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className={`block space-y-1 text-xs ${darkText}`}>
        <span>{mode === "rename" ? "New name" : "Name"}</span>
        <input
          className={fieldClass}
          value={name}
          onChange={event => {
            setName(event.target.value);
            if (error) setError("");
          }}
          autoFocus
          maxLength={120}
          aria-label={mode === "rename" ? "New hierarchy item name" : "Hierarchy item name"}
          data-testid="hierarchy-editor-name"
        />
      </label>
      {error ? (
        <div role="alert" className="text-xs text-red-500" data-testid="hierarchy-editor-error">
          {error}
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className={`rounded-md px-3 py-2 text-xs font-medium ${isDark ? "text-slate-300 hover:bg-white/10" : "text-gray-600 hover:bg-black/5"}`}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!name.trim() || (mode === "create" && !type)}
          className="rounded-md border border-transparent bg-[#635bf1] px-3 py-2 text-xs font-semibold enabled:hover:bg-[#6254e8] disabled:cursor-not-allowed disabled:border-indigo-400/60 disabled:bg-[#4952a8] disabled:opacity-100"
          style={{ color: "#ffffff", WebkitTextFillColor: "#ffffff" }}
        >
          Save
        </button>
      </div>
    </form>
  );
}
