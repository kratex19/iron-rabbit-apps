import { buildLegacyHierarchyMigrationAudit } from "./hierarchyMigrationAudit";

describe("legacy hierarchy migration audit", () => {
  test("matches exact note paths to legacy node IDs without changing source data", () => {
    const legacyTree = {
      Work: {
        id: "legacy-work",
        name: "Work",
        children: {
          Projects: {
            id: "legacy-projects",
            name: "Projects",
            children: {},
          },
        },
      },
    };
    const notes = [{
      id: "note-1",
      category_path: ["Work", "Projects"],
      title: "Project note",
      updated_at: "2026-12-02T12:00:00.000Z",
    }];
    const treeSnapshot = JSON.stringify(legacyTree);
    const notesSnapshot = JSON.stringify(notes);

    const audit = buildLegacyHierarchyMigrationAudit({ legacyTree, notes });

    expect(audit.read_only).toBe(true);
    expect(audit.matched_count).toBe(1);
    expect(audit.results[0]).toMatchObject({
      note_id: "note-1",
      path: ["Work", "Projects"],
      legacy_node_id: "legacy-projects",
      status: "MATCHED",
      note_updated_at: "2026-12-02T12:00:00.000Z",
    });
    expect(JSON.stringify(legacyTree)).toBe(treeSnapshot);
    expect(JSON.stringify(notes)).toBe(notesSnapshot);
  });

  test("uses legacy category and subcategory fields when category_path is absent", () => {
    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: {
        Home: {
          id: "home",
          children: {
            Garden: { id: "garden", children: {} },
          },
        },
      },
      notes: [{ id: "n1", category: "Home", subcategory: "Garden" }],
    });

    expect(audit.results[0].path).toEqual(["Home", "Garden"]);
    expect(audit.results[0].status).toBe("MATCHED");
    expect(audit.results[0].legacy_node_id).toBe("garden");
  });

  test("does not fall back to valid legacy fields when a nonempty modern path is unresolved", () => {
    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: {
        Home: {
          id: "home",
          children: {
            Garden: { id: "garden", children: {} },
          },
        },
      },
      notes: [{
        id: "n1",
        category_path: ["Missing Modern Path"],
        category: "Home",
        subcategory: "Garden",
      }],
    });

    expect(audit.results[0]).toMatchObject({
      note_id: "n1",
      path: ["Missing Modern Path"],
      status: "PATH_NOT_FOUND",
    });
    expect(audit.results[0].legacy_node_id).toBeUndefined();
    expect(audit.matched_count).toBe(0);
    expect(audit.unresolved_count).toBe(1);
  });

  test("reports uncategorized notes separately from unresolved paths", () => {
    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: {},
      notes: [
        { id: "empty", category: "Home", subcategory: "Garden", category_path: [] },
        { id: "missing", category_path: ["Missing"] },
      ],
    });

    expect(audit.uncategorized_count).toBe(1);
    expect(audit.unresolved_count).toBe(1);
    expect(audit.status_counts).toEqual({
      UNCATEGORIZED: 1,
      PATH_NOT_FOUND: 1,
    });
  });

  test.each([
    ["null", null],
    ["string", "Home"],
    ["array with a non-string segment", ["Home", null]],
    ["array with a blank segment", ["Home", "  "]],
  ])("does not fall back to legacy fields for malformed category_path (%s)", (_label, categoryPath) => {
    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: {
        Home: {
          id: "home",
          children: {
            Garden: { id: "garden", children: {} },
          },
        },
      },
      notes: [{
        id: "malformed-modern",
        category: "Home",
        subcategory: "Garden",
        category_path: categoryPath,
      }],
    });

    expect(audit.results[0]).toMatchObject({
      note_id: "malformed-modern",
      path: [],
      status: "MALFORMED_CATEGORY_PATH",
    });
    expect(audit.uncategorized_count).toBe(0);
    expect(audit.unresolved_count).toBe(1);
  });

  test("flags duplicate legacy IDs instead of guessing which node owns a note", () => {
    const legacyTree = {
      First: { id: "duplicate", children: {} },
      Second: { id: "duplicate", children: {} },
    };

    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree,
      notes: [{ id: "n1", category_path: ["First"] }],
    });

    expect(audit.results[0].status).toBe("DUPLICATE_LEGACY_ID");
    expect(audit.results[0].legacy_node_id).toBe("duplicate");
  });

  test("flags malformed nodes and nodes without IDs", () => {
    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: {
        Broken: null,
        NoId: { name: "No ID", children: {} },
      },
      notes: [
        { id: "n1", category_path: ["Broken"] },
        { id: "n2", category_path: ["NoId"] },
      ],
    });

    expect(audit.results.map(result => result.status)).toEqual([
      "MALFORMED_NODE",
      "MISSING_NODE_ID",
    ]);
  });

  test("includes archived and trashed notes in the audit", () => {
    const legacyTree = {
      Archive: { id: "archive", children: {} },
    };

    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree,
      notes: [
        { id: "active", category_path: ["Archive"] },
        { id: "archived", category_path: ["Archive"], archived_at: "2026-01-01" },
        { id: "trashed", category_path: ["Archive"], deleted_at: "2026-01-02" },
      ],
    });

    expect(audit.note_count).toBe(3);
    expect(audit.results.map(result => result.status)).toEqual([
      "MATCHED",
      "MATCHED",
      "MATCHED",
    ]);
    expect(audit.results[1].archived).toBe(true);
    expect(audit.results[2].trashed).toBe(true);
  });

  test("normalizes whitespace and counts every audit status", () => {
    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: {
        Work: { id: "work", children: {} },
      },
      notes: [
        { id: "n1", category_path: [" Work "] },
        { id: "n2", category_path: ["Work", "Missing"] },
      ],
    });

    expect(audit.results[0].status).toBe("MATCHED");
    expect(audit.results[0].path).toEqual(["Work"]);
    expect(audit.status_counts.MATCHED).toBe(1);
    expect(audit.status_counts.PATH_NOT_FOUND).toBe(1);
  });

  test("reports cyclic node references without recursing indefinitely", () => {
    const loopNode = { id: "loop-id", children: {} };
    loopNode.children.Back = loopNode;

    const audit = buildLegacyHierarchyMigrationAudit({
      legacyTree: { Loop: loopNode },
      notes: [
        { id: "valid-parent", category_path: ["Loop"] },
        { id: "cyclic-path", category_path: ["Loop", "Back"] },
      ],
    });

    expect(audit.results.map(result => result.status)).toEqual([
      "MATCHED",
      "CYCLIC_NODE_REFERENCE",
    ]);
    expect(audit.matched_count).toBe(1);
    expect(audit.unresolved_count).toBe(1);
    expect(loopNode.children.Back).toBe(loopNode);
  });

});