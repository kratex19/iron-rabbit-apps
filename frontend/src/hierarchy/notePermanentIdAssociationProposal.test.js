import {
  addHierarchyNode,
  createEmptyHierarchy,
} from "./hierarchyModel";
import { buildNotePermanentIdAssociationProposal } from "./notePermanentIdAssociationProposal";

function makeHierarchy() {
  let state = createEmptyHierarchy();
  state = addHierarchyNode(state, {
    type: "M",
    name: "Work",
    id: "permanent-work",
  });
  state = addHierarchyNode(state, {
    type: "SC",
    name: "Projects",
    parentId: "permanent-work",
    id: "permanent-projects",
  });
  return state;
}

const legacyMapping = {
  results: [
    {
      legacy_node_id: "legacy-work",
      path: ["Work"],
      status: "CONFIDENT_M",
      proposed_type: "M",
    },
    {
      legacy_node_id: "legacy-projects",
      path: ["Work", "Projects"],
      status: "SC_OR_L2_REVIEW_REQUIRED",
      proposed_type: null,
    },
  ],
};

const reviewedNodeIdMap = {
  "legacy-work": {
    target_hierarchy_node_id: "permanent-work",
    approved_type: "M",
  },
  "legacy-projects": {
    target_hierarchy_node_id: "permanent-projects",
    approved_type: "SC",
  },
};

describe("read-only permanent note ID association proposal", () => {
  test("proposes links only when legacy IDs, reviewed types, and target IDs agree", () => {
    const audit = {
      results: [
        {
          note_id: "main-note",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
          note_updated_at: "2026-12-02T12:00:00.000Z",
        },
        {
          note_id: "project-note",
          path: ["Work", "Projects"],
          legacy_node_id: "legacy-projects",
          status: "MATCHED",
        },
      ],
    };
    const hierarchyState = makeHierarchy();

    const report = buildNotePermanentIdAssociationProposal({
      audit,
      legacyMapping,
      hierarchyState,
      reviewedNodeIdMap,
    });

    expect(report.read_only).toBe(true);
    expect(report.notes_modified).toBe(false);
    expect(report.storage_written).toBe(false);
    expect(report.category_paths_changed).toBe(false);
    expect(report.permanent_ids_assigned).toBe(false);
    expect(report.proposed_link_count).toBe(2);
    expect(report.results.map(item => item.proposed_hierarchy_node_id)).toEqual([
      "permanent-work",
      "permanent-projects",
    ]);
    expect(report.results.map(item => item.reviewed_target_path)).toEqual([
      ["Work"],
      ["Work", "Projects"],
    ]);
    expect(report.results[0].note_updated_at).toBe("2026-12-02T12:00:00.000Z");
    expect(report.results.every(item =>
      item.association_status === "PERMANENT_ID_LINK_PROPOSED"
    )).toBe(true);
  });

  test("records the permanent target path independently when its name differs from the legacy path", () => {
    const hierarchyState = addHierarchyNode(createEmptyHierarchy(), {
      type: "M",
      name: "Career",
      id: "permanent-career",
    });
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [{
          note_id: "legacy-work-note",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
        }],
      },
      legacyMapping,
      hierarchyState,
      reviewedNodeIdMap: {
        "legacy-work": {
          target_hierarchy_node_id: "permanent-career",
          approved_type: "M",
        },
      },
    });

    expect(report.results[0]).toMatchObject({
      path: ["Work"],
      reviewed_target_path: ["Career"],
      proposed_hierarchy_node_id: "permanent-career",
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    });
  });

  test("requires explicit review and rejects nonexistent targets", () => {
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [
          { note_id: "needs-review", path: ["Work", "Projects"], legacy_node_id: "legacy-projects", status: "MATCHED" },
          { note_id: "bad-target", path: ["Work"], legacy_node_id: "legacy-work", status: "MATCHED" },
        ],
      },
      legacyMapping,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: {
        "legacy-work": {
          target_hierarchy_node_id: "does-not-exist",
          approved_type: "M",
        },
      },
    });

    expect(report.results.map(item => item.association_status)).toEqual([
      "EXPLICIT_REVIEW_REQUIRED",
      "TARGET_NODE_NOT_FOUND",
    ]);
    expect(report.proposed_link_count).toBe(0);
  });

  test("does not treat inherited reviewer selections as explicit approvals", () => {
    const inheritedReviewMap = Object.create({
      "legacy-work": {
        target_hierarchy_node_id: "permanent-work",
        approved_type: "M",
      },
    });
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [{
          note_id: "work-note",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
        }],
      },
      legacyMapping,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: inheritedReviewMap,
    });

    expect(report.results[0].association_status).toBe("EXPLICIT_REVIEW_REQUIRED");
    expect(report.proposed_link_count).toBe(0);
  });

  test("rejects duplicate legacy IDs and conflicting target assignments", () => {
    const duplicateLegacy = {
      results: [
        legacyMapping.results[0],
        { ...legacyMapping.results[0], path: ["Work Copy"] },
      ],
    };
    const duplicateTargetMap = {
      "legacy-work": {
        target_hierarchy_node_id: "permanent-work",
        approved_type: "M",
      },
      "legacy-projects": {
        target_hierarchy_node_id: "permanent-work",
        approved_type: "M",
      },
    };
    const audit = {
      results: [
        { note_id: "one", path: ["Work"], legacy_node_id: "legacy-work", status: "MATCHED" },
        { note_id: "two", path: ["Work", "Projects"], legacy_node_id: "legacy-projects", status: "MATCHED" },
      ],
    };

    const conflict = buildNotePermanentIdAssociationProposal({
      audit,
      legacyMapping,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: duplicateTargetMap,
    });
    expect(conflict.results.map(item => item.association_status)).toEqual([
      "TARGET_MAPPING_CONFLICT",
      "TARGET_MAPPING_CONFLICT",
    ]);

    const duplicate = buildNotePermanentIdAssociationProposal({
      audit: { results: [audit.results[0]] },
      legacyMapping: duplicateLegacy,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap,
    });
    expect(duplicate.results[0].association_status).toBe("LEGACY_NODE_MAPPING_CONFLICT");
  });


  test("rejects a note path that does not match its verified legacy ID", () => {
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [{
          note_id: "wrong-path",
          path: ["Work", "Other"],
          legacy_node_id: "legacy-projects",
          status: "MATCHED",
        }],
      },
      legacyMapping,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap,
    });

    expect(report.results[0].association_status).toBe("LEGACY_NODE_PATH_MISMATCH");
    expect(report.proposed_link_count).toBe(0);
  });

  test("rejects approved type that does not match the permanent target", () => {
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [{
          note_id: "project-note",
          path: ["Work", "Projects"],
          legacy_node_id: "legacy-projects",
          status: "MATCHED",
        }],
      },
      legacyMapping,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: {
        ...reviewedNodeIdMap,
        "legacy-projects": {
          target_hierarchy_node_id: "permanent-projects",
          approved_type: "L",
        },
      },
    });

    expect(report.results[0].association_status).toBe("APPROVED_TYPE_MISMATCH");
    expect(report.results[0].actual_target_type).toBe("SC");
  });

  test("preserves uncategorized, unresolved, archived, and trashed note context", () => {
    const audit = {
      results: [
        { note_id: "empty", path: [], status: "UNCATEGORIZED" },
        { note_id: "missing", path: ["Missing"], status: "PATH_NOT_FOUND" },
        {
          note_id: "archived",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
          archived: true,
        },
        {
          note_id: "trashed",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
          trashed: true,
        },
      ],
    };
    const snapshot = JSON.stringify(audit);
    const report = buildNotePermanentIdAssociationProposal({
      audit,
      legacyMapping,
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap,
    });

    expect(report.results.map(item => item.association_status)).toEqual([
      "UNCATEGORIZED",
      "NOTE_PATH_UNRESOLVED",
      "PERMANENT_ID_LINK_PROPOSED",
      "PERMANENT_ID_LINK_PROPOSED",
    ]);
    expect(report.results[2].archived).toBe(true);
    expect(report.results[3].trashed).toBe(true);
    expect(JSON.stringify(audit)).toBe(snapshot);
  });

  test("blocks all proposals when the permanent hierarchy is invalid", () => {
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [{
          note_id: "note",
          legacy_node_id: "legacy-work",
          status: "MATCHED",
        }],
      },
      legacyMapping,
      hierarchyState: {
        version: 1,
        root_ids: ["missing-root"],
        nodes: {},
      },
      reviewedNodeIdMap,
    });

    expect(report.hierarchy_valid).toBe(false);
    expect(report.results[0].association_status).toBe("HIERARCHY_INVALID");
    expect(report.proposed_link_count).toBe(0);
  });

  test("does not mutate any audit, legacy mapping, review, or hierarchy input", () => {
    const audit = {
      results: [{
        note_id: "unchanged-note",
        path: ["Work"],
        legacy_node_id: "legacy-work",
        status: "MATCHED",
        archived: true,
        trashed: false,
      }],
    };
    const mapping = JSON.parse(JSON.stringify(legacyMapping));
    const reviews = JSON.parse(JSON.stringify(reviewedNodeIdMap));
    const hierarchy = makeHierarchy();
    const before = JSON.stringify({ audit, mapping, reviews, hierarchy });

    const report = buildNotePermanentIdAssociationProposal({
      audit,
      legacyMapping: mapping,
      hierarchyState: hierarchy,
      reviewedNodeIdMap: reviews,
    });

    expect(report.results[0]).toMatchObject({
      note_id: "unchanged-note",
      path: ["Work"],
      legacy_node_id: "legacy-work",
      archived: true,
      trashed: false,
      proposed_hierarchy_node_id: "permanent-work",
    });
    expect(JSON.stringify({ audit, mapping, reviews, hierarchy })).toBe(before);
    expect(report.notes_modified).toBe(false);
    expect(report.storage_written).toBe(false);
    expect(report.category_paths_changed).toBe(false);
    expect(report.permanent_ids_assigned).toBe(false);
  });

  test("handles absent inputs without writing or inventing associations", () => {
    const report = buildNotePermanentIdAssociationProposal();

    expect(report.read_only).toBe(true);
    expect(report.note_count).toBe(0);
    expect(report.results).toEqual([]);
    expect(report.proposed_link_count).toBe(0);
    expect(report.storage_written).toBe(false);
  });
});
