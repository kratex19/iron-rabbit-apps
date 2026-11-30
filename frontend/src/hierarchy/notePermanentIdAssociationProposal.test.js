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

describe("read-only permanent note ID association proposal", () => {
  test("proposes links only when an explicit reviewed mapping targets real hierarchy IDs", () => {
    const audit = {
      results: [
        {
          note_id: "main-note",
          path: ["Work"],
          legacy_node_id: "legacy-work",
          status: "MATCHED",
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
      hierarchyState,
      reviewedNodeIdMap: {
        "legacy-work": "permanent-work",
        "legacy-projects": "permanent-projects",
      },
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
    expect(report.results.every(item =>
      item.association_status === "PERMANENT_ID_LINK_PROPOSED"
    )).toBe(true);
  });

  test("does not guess missing mappings or accept nonexistent targets", () => {
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [
          {
            note_id: "needs-review",
            path: ["Work", "Projects"],
            legacy_node_id: "legacy-projects",
            status: "MATCHED",
          },
          {
            note_id: "bad-target",
            path: ["Work"],
            legacy_node_id: "legacy-work",
            status: "MATCHED",
          },
        ],
      },
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: {
        "legacy-work": "does-not-exist",
      },
    });

    expect(report.results.map(item => item.association_status)).toEqual([
      "REVIEWED_MAPPING_REQUIRED",
      "TARGET_NODE_NOT_FOUND",
    ]);
    expect(report.proposed_link_count).toBe(0);
    expect(report.unresolved_count).toBe(2);
  });

  test("rejects multiple legacy IDs mapped to the same permanent target", () => {
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [
          { note_id: "one", legacy_node_id: "legacy-one", status: "MATCHED" },
          { note_id: "two", legacy_node_id: "legacy-two", status: "MATCHED" },
        ],
      },
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: {
        "legacy-one": "permanent-work",
        "legacy-two": "permanent-work",
      },
    });

    expect(report.results.map(item => item.association_status)).toEqual([
      "TARGET_MAPPING_CONFLICT",
      "TARGET_MAPPING_CONFLICT",
    ]);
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
      hierarchyState: makeHierarchy(),
      reviewedNodeIdMap: { "legacy-work": "permanent-work" },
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
    const invalidHierarchy = {
      version: 1,
      root_ids: ["missing-root"],
      nodes: {},
    };
    const report = buildNotePermanentIdAssociationProposal({
      audit: {
        results: [{
          note_id: "note",
          legacy_node_id: "legacy-work",
          status: "MATCHED",
        }],
      },
      hierarchyState: invalidHierarchy,
      reviewedNodeIdMap: { "legacy-work": "permanent-work" },
    });

    expect(report.hierarchy_valid).toBe(false);
    expect(report.results[0].association_status).toBe("HIERARCHY_INVALID");
    expect(report.proposed_link_count).toBe(0);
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
