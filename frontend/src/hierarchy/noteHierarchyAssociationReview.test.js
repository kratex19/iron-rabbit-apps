import {
  addHierarchyNode,
  createEmptyHierarchy,
} from "./hierarchyModel";
import { buildNoteHierarchyAssociationReview } from "./noteHierarchyAssociationReview";

function makeHierarchyData() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, {
    type: "M",
    name: "Work",
    id: "permanent-work",
  });
  hierarchy = addHierarchyNode(hierarchy, {
    type: "SC",
    name: "Projects",
    parentId: "permanent-work",
    id: "permanent-projects",
  });
  return { version: 1, hierarchy, trash: [], note_associations: { version: 1, by_note_id: {} } };
}

const legacyTree = {
  Work: {
    id: "legacy-work",
    children: {
      Projects: {
        id: "legacy-projects",
        children: {},
      },
    },
  },
};

const notes = [
  { id: "work-note", title: "Work note", category_path: ["Work"] },
  { id: "project-note", title: "Project note", category_path: ["Work", "Projects"] },
];

describe("read-only note hierarchy association review session", () => {
  test("prepares review rows and target choices without selecting or approving anything", () => {
    const original = JSON.stringify({ legacyTree, notes });
    const session = buildNoteHierarchyAssociationReview({
      legacyTree,
      notes,
      hierarchyData: makeHierarchyData(),
    });

    expect(session).toMatchObject({
      read_only: true,
      notes_modified: false,
      category_paths_changed: false,
      storage_written: false,
      permanent_ids_assigned: false,
    });
    expect(session.reviewableLegacyNodes).toHaveLength(2);
    expect(session.reviewableLegacyNodes[0]).toMatchObject({
      legacy_node_id: "legacy-work",
      legacy_path: ["Work"],
      legacy_status: "CONFIDENT_M",
      reviewer_selection: null,
    });
    expect(session.reviewableLegacyNodes[1]).toMatchObject({
      legacy_node_id: "legacy-projects",
      legacy_path: ["Work", "Projects"],
      review_required: true,
      reviewer_selection: null,
    });
    expect(session.hierarchyTargets).toEqual([
      { id: "permanent-work", name: "Work", type: "M", parent_id: null, path: ["Work"] },
      { id: "permanent-projects", name: "Projects", type: "SC", parent_id: "permanent-work", path: ["Work", "Projects"] },
    ]);
    expect(session.proposal.proposed_link_count).toBe(0);
    expect(session.proposal.results.map(row => row.association_status)).toEqual([
      "EXPLICIT_REVIEW_REQUIRED",
      "EXPLICIT_REVIEW_REQUIRED",
    ]);
    expect(JSON.stringify({ legacyTree, notes })).toBe(original);
  });

  test("builds proposed links only from explicit target and type selections", () => {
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
    const session = buildNoteHierarchyAssociationReview({
      legacyTree,
      notes,
      hierarchyData: makeHierarchyData(),
      reviewedNodeIdMap,
    });

    expect(session.reviewableLegacyNodes.map(row => row.reviewer_selection))
      .toEqual([reviewedNodeIdMap["legacy-work"], reviewedNodeIdMap["legacy-projects"]]);
    expect(session.proposal.proposed_link_count).toBe(2);
    expect(session.proposal.results.map(row => row.proposed_hierarchy_node_id)).toEqual([
      "permanent-work",
      "permanent-projects",
    ]);
    expect(session.storage_written).toBe(false);
  });

  test("distinguishes duplicate target names with their complete hierarchy paths", () => {
    let hierarchy = createEmptyHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: "M",
      name: "Work",
      id: "root-work",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: "M",
      name: "Home",
      id: "root-home",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: "SC",
      name: "Projects",
      parentId: "root-work",
      id: "work-projects",
    });
    hierarchy = addHierarchyNode(hierarchy, {
      type: "SC",
      name: "Projects",
      parentId: "root-home",
      id: "home-projects",
    });

    const session = buildNoteHierarchyAssociationReview({
      legacyTree: {},
      notes: [],
      hierarchyData: { version: 1, hierarchy, trash: [], note_associations: { version: 1, by_note_id: {} } },
    });

    expect(session.hierarchyTargets).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "work-projects",
        name: "Projects",
        path: ["Work", "Projects"],
      }),
      expect.objectContaining({
        id: "home-projects",
        name: "Projects",
        path: ["Home", "Projects"],
      }),
    ]));
  });

  test("keeps notes unresolved when hierarchy data is missing or invalid", () => {
    const session = buildNoteHierarchyAssociationReview({
      legacyTree,
      notes,
      hierarchyData: null,
      reviewedNodeIdMap: {
        "legacy-work": {
          target_hierarchy_node_id: "permanent-work",
          approved_type: "M",
        },
      },
    });

    expect(session.proposal.hierarchy_valid).toBe(false);
    expect(session.proposal.proposed_link_count).toBe(0);
    expect(session.proposal.results.every(row =>
      row.association_status === "HIERARCHY_INVALID"
    )).toBe(true);
  });

  test("does not silently map malformed legacy nodes or nodes without IDs", () => {
    const session = buildNoteHierarchyAssociationReview({
      legacyTree: {
        Broken: null,
        MissingId: { children: {} },
      },
      notes: [
        { id: "broken-note", category_path: ["Broken"] },
        { id: "missing-note", category_path: ["MissingId"] },
      ],
      hierarchyData: makeHierarchyData(),
    });

    expect(session.reviewableLegacyNodes).toEqual([]);
    expect(session.proposal.proposed_link_count).toBe(0);
    expect(session.proposal.results.map(row => row.association_status)).toEqual([
      "NOTE_PATH_UNRESOLVED",
      "NOTE_PATH_UNRESOLVED",
    ]);
  });
});
