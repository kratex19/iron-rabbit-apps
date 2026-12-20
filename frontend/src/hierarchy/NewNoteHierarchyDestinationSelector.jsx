import React, { useMemo, useState } from "react";

/**
 * Isolated destination picker for the permanent-ID hierarchy.
 * It can create a new Main Category independently of the note title; other
 * hierarchy editing remains the responsibility of the hierarchy editor.
 */

function buildDestinationOptions(hierarchyData) {
  const hierarchy = hierarchyData?.hierarchy;
  const nodes = hierarchy?.nodes;
  const rootIds = hierarchy?.root_ids;

  if (!nodes || typeof nodes !== "object" || !Array.isArray(rootIds)) return [];

  const options = [];
  const visited = new Set();

  const visit = (nodeId, ancestorNames = []) => {
    if (typeof nodeId !== "string" || visited.has(nodeId)) return;
    const node = nodes[nodeId];
    if (!node || node.id !== nodeId || typeof node.name !== "string") return;

    visited.add(nodeId);
    const path = [...ancestorNames, node.name];

    // New notes can be placed at a Main Category or Subcategory destination.
    // Deeper hierarchy placement can be added as its own explicitly tested step.
    if (node.type === "M" || node.type === "SC") {
      options.push({
        id: node.id,
        type: node.type,
        path,
        label: path.join(" / "),
      });
    }

    const children = Array.isArray(node.children_ids) ? node.children_ids : [];
    children.forEach(childId => visit(childId, path));
  };

  rootIds.forEach(rootId => visit(rootId));
  return options;
}

export { buildDestinationOptions };

export default function NewNoteHierarchyDestinationSelector({
  hierarchyData,
  value = null,
  onChange,
  disabled = false,
  loading = false,
  error = null,
  isDark = false,
  onCreateMainCategory,
  creatingMainCategory = false,
}) {
  const [newMainCategoryName, setNewMainCategoryName] = useState("");
  const [createError, setCreateError] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const options = useMemo(
    () => buildDestinationOptions(hierarchyData),
    [hierarchyData]
  );

  const selectedId = value?.targetNodeId || "";
  const hierarchyAvailable =
    !!hierarchyData?.hierarchy &&
    !!hierarchyData.hierarchy.nodes &&
    typeof hierarchyData.hierarchy.nodes === "object" &&
    Array.isArray(hierarchyData.hierarchy.root_ids);
  const unavailable = disabled || loading || !!error || !hierarchyAvailable;
  const canCreateMainCategory =
    typeof onCreateMainCategory === "function" && !unavailable && !creatingMainCategory && !isCreating;

  const handleCreateMainCategory = async () => {
    const name = newMainCategoryName.trim();
    if (!name || !canCreateMainCategory) return;

    const expectedHierarchySnapshot = JSON.stringify(hierarchyData?.hierarchy);
    setCreateError("");
    setIsCreating(true);
    try {
      const result = await onCreateMainCategory(name, expectedHierarchySnapshot);
      const createdNodeId = result?.nodeId || result?.id;
      if (typeof createdNodeId === "string" && createdNodeId) {
        onChange?.({
          targetNodeId: createdNodeId,
          targetNodeType: "M",
          expectedTargetPath: [name],
        });
        setNewMainCategoryName("");
      } else {
        setCreateError("The Main Category was not created. Please try again.");
      }
    } catch (creationError) {
      setCreateError(
        creationError?.message || "Could not create the Main Category. Please try again."
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleChange = event => {
    const selected = options.find(option => option.id === event.target.value);
    onChange?.(selected ? {
      targetNodeId: selected.id,
      targetNodeType: selected.type,
      expectedTargetPath: [...selected.path],
    } : null);
  };

  return (
    <div className="space-y-1.5" data-testid="new-note-hierarchy-destination">
      <label
        htmlFor="new-note-hierarchy-destination-select"
        className={`block text-sm font-medium ${isDark ? "text-slate-200" : "text-gray-700"}`}
      >
        Save note under
      </label>
      <select
        id="new-note-hierarchy-destination-select"
        data-testid="new-note-hierarchy-destination-select"
        value={selectedId}
        onChange={handleChange}
        disabled={unavailable}
        aria-describedby="new-note-hierarchy-destination-status"
        className={`w-full rounded-md border px-3 py-2 text-sm ${isDark
          ? "border-slate-600 bg-slate-900 text-slate-100"
          : "border-gray-300 bg-white text-gray-900"}`}
      >
        <option
          value=""
          label={loading ? "Loading categories…" : options.length ? "Choose a category…" : "No saved categories yet"}
        />
        {options.map(option => (
          <option
            key={option.id}
            value={option.id}
            label={`${option.label} (${option.type})`}
          />
        ))}
      </select>
      {typeof onCreateMainCategory === "function" && (
        <div className="flex items-center gap-2 pt-2" data-testid="new-note-create-main-category">
          <input
            type="text"
            value={newMainCategoryName}
            onChange={event => setNewMainCategoryName(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleCreateMainCategory();
              }
            }}
            disabled={unavailable || creatingMainCategory || isCreating}
            aria-label="New Main Category name"
            placeholder="New Main Category name"
            className={`min-w-0 flex-1 rounded-md border px-3 py-2 text-sm ${isDark
              ? "border-slate-600 bg-slate-900 text-slate-100"
              : "border-gray-300 bg-white text-gray-900"}`}
          />
          <button
            type="button"
            onClick={handleCreateMainCategory}
            disabled={!newMainCategoryName.trim() || !canCreateMainCategory}
            className="shrink-0 rounded-md border border-emerald-500/60 px-3 py-2 text-sm font-medium text-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creatingMainCategory || isCreating ? "Creating…" : "Create M"}
          </button>
        </div>
      )}
      <p
        id="new-note-hierarchy-destination-status"
        className={`text-xs ${isDark ? "text-slate-400" : "text-gray-500"}`}
        role={error || createError ? "alert" : "status"}
      >
        {error || createError || "Choose an existing Main Category or Subcategory. The note title stays separate."}
      </p>
    </div>
  );
}
