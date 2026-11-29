/**
 * IRON RABBIT — SAVED HIERARCHY DATA LOADER
 *
 * Read-only adapter between persisted hierarchy_data and the render tree.
 *
 * SAFETY:
 * - Reads only through the supplied getHierarchyData() method.
 * - Never migrates legacy category paths.
 * - Never creates, repairs, or saves hierarchy data.
 * - Validates the saved active hierarchy before rendering.
 * - Preserves the saved record and its Trash entries without mutation.
 */

import { validateHierarchy } from "./hierarchyModel";
import { buildHierarchyRenderTree } from "./hierarchyTreeView";

const INVALID_RECORD_MESSAGE =
  "Saved hierarchy record does not contain a valid hierarchy.";

export async function loadHierarchyRenderData(storage) {
  if (!storage || typeof storage.getHierarchyData !== "function") {
    throw new TypeError("Hierarchy storage must provide getHierarchyData().");
  }

  // This is intentionally the only storage operation performed by this loader.
  const hierarchyData = await storage.getHierarchyData();

  if (hierarchyData == null) {
    return {
      hierarchyData: null,
      renderTree: [],
      trash: [],
    };
  }

  if (
    typeof hierarchyData !== "object" ||
    Array.isArray(hierarchyData) ||
    hierarchyData.version !== 1 ||
    !hierarchyData.hierarchy ||
    !Array.isArray(hierarchyData.trash)
  ) {
    throw new Error(INVALID_RECORD_MESSAGE);
  }

  const validation = validateHierarchy(hierarchyData.hierarchy);
  if (!validation.valid) {
    throw new Error(INVALID_RECORD_MESSAGE);
  }

  // Build presentation data only after the complete saved hierarchy validates.
  // Neither validation nor tree construction writes to or repairs the source.
  const renderTree = buildHierarchyRenderTree(hierarchyData.hierarchy);

  return {
    hierarchyData,
    renderTree,
    trash: hierarchyData.trash,
  };
}
