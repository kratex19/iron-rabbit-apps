
/**
 * IRON RABBIT — CATEGORY MIGRATION AUDIT RUNNER
 *
 * READ-ONLY BRIDGE BETWEEN THE LIVE LOCAL STORAGE AND THE PREFLIGHT ANALYZER.
 *
 * This module reads notes and the existing category tree through StorageService.
 * It does not save settings, notes, categories, or metadata. It does not migrate,
 * normalize, rename, reparent, or generate IDs.
 *
 * Usage (from application code or a temporary development-only trigger):
 *   const result = await runCategoryMigrationAudit();
 *
 * The returned report contains note identifiers/titles only where the analyzer
 * identifies orphaned or ambiguous paths. Do not share detailed output publicly.
 */

import StorageService from "../storage/storageService";
import { analyzeCategoryMigration } from "./categoryMigrationPreflight";

export async function runCategoryMigrationAudit({
  storage = StorageService,
  logger = console,
} = {}) {
  if (
    !storage ||
    typeof storage.getAllNotes !== "function" ||
    typeof storage.getCategoryTreeForAudit !== "function"
  ) {
    throw new Error(
      "Category audit requires getAllNotes() and getCategoryTreeForAudit() read methods."
    );
  }

  // These are the only storage calls made by this runner.
  // getCategoryTreeForAudit() performs a direct read and cannot initialize defaults.
  const [notes, categoryTree] = await Promise.all([
    storage.getAllNotes(),
    storage.getCategoryTreeForAudit(),
  ]);

  const report = analyzeCategoryMigration({ notes, categoryTree });

  const summary = {
    generatedAt: new Date().toISOString(),
    readOnly: report.readOnly,
    safeToProceed: report.safeToProceed,
    notes: {
      total: report.notes.total,
      withCategoryPath: report.notes.withCategoryPath,
      withLegacyOnly: report.notes.withLegacyOnly,
      withoutCategory: report.notes.withoutCategory,
      malformedCategoryPaths: report.notes.malformedCategoryPaths.length,
      uniquePaths: report.notes.uniquePaths,
      orphanedPaths: report.notes.orphanedPaths.length,
      ambiguousPaths: report.notes.ambiguousPaths.length,
    },
    tree: {
      totalNodes: report.tree.totalNodes,
      nodesWithIds: report.tree.nodesWithIds,
      nodesWithoutIds: report.tree.nodesWithoutIds,
      duplicateIds: report.tree.duplicateIds.length,
      malformedNodes: report.tree.malformedNodes.length,
      repeatedNodeReferences: report.tree.repeatedNodeReferences.length,
      maxDepth: report.tree.maxDepth,
    },
    issues: [...report.issues],
  };

  // Log only aggregate counts and issue labels; do not print note titles,
  // note IDs, or full category paths to the browser console.
  if (logger && typeof logger.info === "function") {
    logger.info("[Iron Rabbit] Category migration audit summary", summary);
  }
  if (
    summary.issues.length > 0 &&
    logger &&
    typeof logger.warn === "function"
  ) {
    logger.warn(
      "[Iron Rabbit] Category migration audit found issues. Detailed report is returned to the caller."
    );
  }

  return {
    summary,
    report,
  };
}

export default runCategoryMigrationAudit;
