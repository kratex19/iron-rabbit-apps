/**
 * IRON RABBIT — CATEGORY MIGRATION PREFLIGHT
 *
 * READ-ONLY SAFETY TOOL.
 *
 * This module analyzes legacy category data before any migration is attempted.
 * It does not import StorageService, access IndexedDB, write settings, modify
 * notes, generate IDs, or mutate the supplied objects.
 *
 * Input:
 *   analyzeCategoryMigration({ notes, categoryTree })
 *
 * Legacy note format:
 *   note.category_path = ["Main", "Subcategory", "Level 1"]
 *   or legacy fallback fields: category / subcategory, only when category_path
 *   is completely absent.
 *
 * Legacy tree format:
 *   {
 *     "Main": {
 *       id: "cat-123",
 *       name: "Main",
 *       children: { ... }
 *     }
 *   }
 */

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value);

const cleanPath = (value) => {
  if (!Array.isArray(value)) return [];

  return value
    .filter((segment) => typeof segment === "string")
    .map((segment) => segment.trim())
    .filter(Boolean);
};

/**
 * An explicitly present category_path is authoritative.
 * Empty arrays mean uncategorized; malformed values are reported and never
 * replaced with legacy category/subcategory fields.
 */
const getNotePath = (note) => {
  if (
    note &&
    Object.prototype.hasOwnProperty.call(note, "category_path")
  ) {
    const modernPath = note.category_path;

    if (!Array.isArray(modernPath)) {
      return { path: [], source: "modern", malformed: true };
    }

    for (let index = 0; index < modernPath.length; index += 1) {
      if (
        !Object.prototype.hasOwnProperty.call(modernPath, index) ||
        typeof modernPath[index] !== "string" ||
        !modernPath[index].trim()
      ) {
        return { path: [], source: "modern", malformed: true };
      }
    }

    return {
      path: modernPath.map((segment) => segment.trim()),
      source: "modern",
      malformed: false,
    };
  }

  return {
    path: cleanPath([note?.category, note?.subcategory]),
    source: "legacy",
    malformed: false,
  };
};

const pathKey = (path) => JSON.stringify(path);

/**
 * Build an index of the existing nested category tree without changing it.
 * Repeated object references are reported as malformed/cyclic structure.
 */
const inspectTree = (categoryTree) => {
  const report = {
    totalNodes: 0,
    nodesWithIds: 0,
    nodesWithoutIds: 0,
    duplicateIds: [],
    maxDepth: 0,
    malformedNodes: [],
    repeatedNodeReferences: [],
    paths: new Map(),
  };

  const idLocations = new Map();
  const visitedObjects = new WeakSet();

  const visitSiblings = (siblings, parentPath = [], depth = 1) => {
    if (!isPlainObject(siblings)) {
      report.malformedNodes.push({
        path: parentPath,
        issue: "Expected a category object containing child nodes.",
      });
      return;
    }

    for (const [key, node] of Object.entries(siblings)) {
      const currentPath = [...parentPath, key];

      if (!isPlainObject(node)) {
        report.malformedNodes.push({
          path: currentPath,
          issue: "Category node is not an object.",
        });
        continue;
      }

      if (visitedObjects.has(node)) {
        report.repeatedNodeReferences.push(currentPath);
        continue;
      }
      visitedObjects.add(node);

      report.totalNodes += 1;
      report.maxDepth = Math.max(report.maxDepth, depth);

      if (typeof node.id === "string" && node.id.trim()) {
        report.nodesWithIds += 1;
        const locations = idLocations.get(node.id) || [];
        locations.push(currentPath);
        idLocations.set(node.id, locations);
      } else {
        report.nodesWithoutIds += 1;
      }

      const matchingPaths = report.paths.get(pathKey(currentPath)) || [];
      matchingPaths.push({
        id: typeof node.id === "string" ? node.id : null,
        name: typeof node.name === "string" ? node.name : key,
      });
      report.paths.set(pathKey(currentPath), matchingPaths);

      if (node.children === undefined || node.children === null) {
        continue;
      }

      if (!isPlainObject(node.children)) {
        report.malformedNodes.push({
          path: currentPath,
          issue: "The children property is not an object.",
        });
        continue;
      }

      visitSiblings(node.children, currentPath, depth + 1);
    }
  };

  if (!isPlainObject(categoryTree)) {
    report.malformedNodes.push({
      path: [],
      issue: "The category tree is not an object.",
    });
  } else {
    visitSiblings(categoryTree);
  }

  for (const [id, locations] of idLocations.entries()) {
    if (locations.length > 1) {
      report.duplicateIds.push({ id, locations });
    }
  }

  return report;
};

/**
 * Analyze legacy notes and the legacy category tree.
 *
 * The returned report contains plain data suitable for display or testing.
 * The function is synchronous, deterministic, and read-only.
 */
export function analyzeCategoryMigration({
  notes = [],
  categoryTree = {},
} = {}) {
  const safeNotes = Array.isArray(notes) ? notes : [];
  const treeReport = inspectTree(categoryTree);

  const noteReport = {
    total: safeNotes.length,
    withCategoryPath: 0,
    withLegacyOnly: 0,
    withoutCategory: 0,
    maxDepth: 0,
    uniquePaths: 0,
    orphanedPaths: [],
    ambiguousPaths: [],
    malformedCategoryPaths: [],
  };

  const uniquePaths = new Set();

  safeNotes.forEach((note, index) => {
    const pathResult = getNotePath(note);
    const { path } = pathResult;

    if (pathResult.malformed) {
      noteReport.malformedCategoryPaths.push({
        noteId: note?.id ?? null,
        title: note?.title ?? null,
        noteIndex: index,
        issue: "The explicitly present category_path is malformed.",
      });
      return;
    }

    if (pathResult.source === "modern" && path.length > 0) {
      noteReport.withCategoryPath += 1;
    } else if (pathResult.source === "legacy" && path.length > 0) {
      noteReport.withLegacyOnly += 1;
    } else {
      noteReport.withoutCategory += 1;
      return;
    }

    noteReport.maxDepth = Math.max(noteReport.maxDepth, path.length);
    uniquePaths.add(pathKey(path));

    const matches = treeReport.paths.get(pathKey(path)) || [];
    const noteReference = {
      noteId: note?.id ?? null,
      title: note?.title ?? null,
      noteIndex: index,
      path,
    };

    if (matches.length === 0) {
      noteReport.orphanedPaths.push(noteReference);
    } else if (matches.length > 1) {
      noteReport.ambiguousPaths.push({
        ...noteReference,
        matches,
      });
    }
  });

  noteReport.uniquePaths = uniquePaths.size;

  const issues = [];
  if (treeReport.nodesWithoutIds > 0) {
    issues.push("Some category-tree nodes do not have IDs.");
  }
  if (treeReport.duplicateIds.length > 0) {
    issues.push("Some category-tree nodes share duplicate IDs.");
  }
  if (treeReport.malformedNodes.length > 0) {
    issues.push("The category tree contains malformed nodes.");
  }
  if (treeReport.repeatedNodeReferences.length > 0) {
    issues.push("The category tree contains repeated or cyclic node references.");
  }
  if (noteReport.malformedCategoryPaths.length > 0) {
    issues.push("Some notes have malformed category_path values.");
  }
  if (noteReport.orphanedPaths.length > 0) {
    issues.push("Some note category paths do not exist in the category tree.");
  }
  if (noteReport.ambiguousPaths.length > 0) {
    issues.push("Some note category paths resolve to multiple tree nodes.");
  }

  return {
    readOnly: true,
    safeToProceed: issues.length === 0,
    notes: noteReport,
    tree: {
      totalNodes: treeReport.totalNodes,
      nodesWithIds: treeReport.nodesWithIds,
      nodesWithoutIds: treeReport.nodesWithoutIds,
      duplicateIds: treeReport.duplicateIds,
      maxDepth: treeReport.maxDepth,
      malformedNodes: treeReport.malformedNodes,
      repeatedNodeReferences: treeReport.repeatedNodeReferences,
    },
    issues,
  };
}

export default analyzeCategoryMigration;
