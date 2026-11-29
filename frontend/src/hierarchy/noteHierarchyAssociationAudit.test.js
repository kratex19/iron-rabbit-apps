import { buildNoteHierarchyAssociationAudit } from "./noteHierarchyAssociationAudit";

describe("read-only note hierarchy association audit", () => {
  test("links notes to legacy IDs while leaving ambiguous node types for review", () => {
    const audit = {
      results: [
        {
          note_id: "note-main",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
        },
        {
          note_id: "note-project",
          path: ["Work", "Projects"],
          legacy_node_id: "legacy-projects",
          status: "MATCHED",
        },
      ],
    };
    const mapping = {
      results: [
        {
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "CONFIDENT_M",
          proposed_type: "M",
        },
        {
          path: ["Work", "Projects"],
          legacy_node_id: "legacy-projects",
          status: "SC_OR_L2_REVIEW_REQUIRED",
          proposed_type: null,
          review_reason: "Legacy UI labels this as L2.",
        },
      ],
    };

    const report = buildNoteHierarchyAssociationAudit({ audit, mapping });

    expect(report.read_only).toBe(true);
    expect(report.conversion_performed).toBe(false);
    expect(report.permanent_ids_assigned).toBe(false);
    expect(report.linked_to_legacy_node_count).toBe(2);
    expect(report.type_review_required_count).toBe(1);
    expect(report.results).toEqual([
      expect.objectContaining({
        note_id: "note-main",
        legacy_node_id: "legacy-work",
        target_hierarchy_node_id: null,
        association_status: "LEGACY_NODE_LINKED_TYPE_CONFIDENT",
        proposed_type: "M",
      }),
      expect.objectContaining({
        note_id: "note-project",
        legacy_node_id: "legacy-projects",
        target_hierarchy_node_id: null,
        association_status: "LEGACY_NODE_LINKED_TYPE_REVIEW_REQUIRED",
        proposed_type: null,
        review_reason: "Legacy UI labels this as L2.",
      }),
    ]);
  });

  test("includes archived and trashed notes without changing their lifecycle status", () => {
    const audit = {
      results: [
        {
          note_id: "active",
          path: ["Work"],
          legacy_node_id: "work",
          status: "MATCHED",
        },
        {
          note_id: "archived",
          path: ["Work"],
          legacy_node_id: "work",
          status: "MATCHED",
          archived: true,
        },
        {
          note_id: "trashed",
          path: ["Work"],
          legacy_node_id: "work",
          status: "MATCHED",
          trashed: true,
        },
      ],
    };
    const mapping = {
      results: [{
        path: ["Work"],
        legacy_node_id: "work",
        status: "CONFIDENT_M",
        proposed_type: "M",
      }],
    };
    const auditSnapshot = JSON.stringify(audit);
    const mappingSnapshot = JSON.stringify(mapping);

    const report = buildNoteHierarchyAssociationAudit({ audit, mapping });

    expect(report.note_count).toBe(3);
    expect(report.results[1].archived).toBe(true);
    expect(report.results[2].trashed).toBe(true);
    expect(report.results.every(item => item.association_status === "LEGACY_NODE_LINKED_TYPE_CONFIDENT")).toBe(true);
    expect(JSON.stringify(audit)).toBe(auditSnapshot);
    expect(JSON.stringify(mapping)).toBe(mappingSnapshot);
  });

  test("keeps uncategorized and unresolved note paths separate", () => {
    const report = buildNoteHierarchyAssociationAudit({
      audit: {
        results: [
          { note_id: "empty", path: [], status: "UNCATEGORIZED" },
          { note_id: "missing", path: ["Missing"], status: "PATH_NOT_FOUND" },
        ],
      },
      mapping: { results: [] },
    });

    expect(report.uncategorized_count).toBe(1);
    expect(report.unresolved_count).toBe(1);
    expect(report.status_counts).toEqual({
      UNCATEGORIZED: 1,
      NOTE_PATH_UNRESOLVED: 1,
    });
  });

  test("does not link when the mapping is absent or the legacy ID disagrees", () => {
    const report = buildNoteHierarchyAssociationAudit({
      audit: {
        results: [
          {
            note_id: "no-map",
            path: ["Unmapped"],
            legacy_node_id: "unmapped-id",
            status: "MATCHED",
          },
          {
            note_id: "wrong-id",
            path: ["Work"],
            legacy_node_id: "note-side-id",
            status: "MATCHED",
          },
        ],
      },
      mapping: {
        results: [{
          path: ["Work"],
          legacy_node_id: "tree-side-id",
          status: "CONFIDENT_M",
          proposed_type: "M",
        }],
      },
    });

    expect(report.results.map(item => item.association_status)).toEqual([
      "MAPPING_NOT_FOUND",
      "LEGACY_NODE_ID_UNRESOLVED",
    ]);
    expect(report.unresolved_count).toBe(2);
    expect(report.results.every(item => item.target_hierarchy_node_id === null)).toBe(true);
  });

  test("keeps duplicate, missing-ID, and malformed mapping nodes unresolved", () => {
    const audit = {
      results: [
        { note_id: "duplicate", path: ["Duplicate"], legacy_node_id: "dup", status: "MATCHED" },
        { note_id: "missing-id", path: ["NoId"], legacy_node_id: null, status: "MATCHED" },
        { note_id: "malformed", path: ["Broken"], legacy_node_id: null, status: "MATCHED" },
      ],
    };
    const mapping = {
      results: [
        { path: ["Duplicate"], legacy_node_id: "dup", status: "DUPLICATE_LEGACY_ID" },
        { path: ["NoId"], legacy_node_id: null, status: "MISSING_NODE_ID" },
        { path: ["Broken"], legacy_node_id: null, status: "MALFORMED_NODE" },
      ],
    };

    const report = buildNoteHierarchyAssociationAudit({ audit, mapping });

    expect(report.results.map(item => item.association_status)).toEqual([
      "LEGACY_NODE_ID_UNRESOLVED",
      "LEGACY_NODE_ID_UNRESOLVED",
      "LEGACY_NODE_ID_UNRESOLVED",
    ]);
    expect(report.unresolved_count).toBe(3);
  });

  test("handles absent inputs safely", () => {
    const report = buildNoteHierarchyAssociationAudit();

    expect(report.read_only).toBe(true);
    expect(report.note_count).toBe(0);
    expect(report.results).toEqual([]);
    expect(report.unresolved_count).toBe(0);
  });
});
