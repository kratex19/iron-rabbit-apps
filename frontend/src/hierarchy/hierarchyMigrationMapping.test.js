import { buildLegacyHierarchyMigrationAudit } from "./hierarchyMigrationAudit";
import { buildLegacyHierarchyMappingProposal } from "./hierarchyMigrationMapping";

describe("legacy hierarchy mapping proposal", () => {
  test("proposes M and SC only where legacy path position is reliable", () => {
    const legacyTree = {
      Work: {
        id: "m-work",
        children: {
          Projects: {
            id: "sc-projects",
            children: {
              "2026": {
                id: "deep-2026",
                children: {},
              },
            },
          },
        },
      },
    };
    const notes = [
      { id: "n1", category_path: ["Work"] },
      { id: "n2", category_path: ["Work", "Projects"] },
      { id: "n3", category_path: ["Work", "Projects", "2026"] },
    ];
    const audit = buildLegacyHierarchyMigrationAudit({ legacyTree, notes });

    const proposal = buildLegacyHierarchyMappingProposal({ legacyTree, audit });

    expect(proposal.read_only).toBe(true);
    expect(proposal.conversion_performed).toBe(false);
    expect(proposal.results).toEqual([
      expect.objectContaining({
        path: ["Work"],
        proposed_type: "M",
        status: "CONFIDENT_M",
        note_count: 1,
      }),
      expect.objectContaining({
        path: ["Work", "Projects"],
        proposed_type: null,
        status: "SC_OR_L2_REVIEW_REQUIRED",
        note_count: 1,
      }),
      expect.objectContaining({
        path: ["Work", "Projects", "2026"],
        proposed_type: null,
        status: "TYPE_REVIEW_REQUIRED",
        note_count: 1,
      }),
    ]);
    expect(proposal.confident_count).toBe(1);
    expect(proposal.review_required_count).toBe(2);
  });

  test("does not guess types for ambiguous second-position or deeper legacy nodes", () => {
    const legacyTree = {
      Main: {
        id: "main",
        children: {
          Sub: {
            id: "sub",
            children: {
              LevelOrBranch: {
                id: "deep",
                children: {
                  AnotherLevel: { id: "deeper", children: {} },
                },
              },
            },
          },
        },
      },
    };

    const proposal = buildLegacyHierarchyMappingProposal({
      legacyTree,
      audit: { results: [] },
    });

    expect(proposal.results.slice(2).map(node => node.proposed_type)).toEqual([
      null,
      null,
    ]);
    expect(proposal.review_required_count).toBe(3);
    expect(proposal.results.find(node => node.path.join("/") === "Main/Sub/LevelOrBranch")
      .review_reason).toMatch(/cannot distinguish/i);
  });

  test("flags duplicate and missing IDs instead of proposing types", () => {
    const legacyTree = {
      First: { id: "duplicate", children: {} },
      Second: { id: "duplicate", children: {} },
      NoId: { children: {} },
    };

    const proposal = buildLegacyHierarchyMappingProposal({
      legacyTree,
      audit: { results: [] },
    });

    const statusByPath = Object.fromEntries(
      proposal.results.map(node => [node.path.join("/"), node.status])
    );
    expect(statusByPath).toEqual({
      "First": "DUPLICATE_LEGACY_ID",
      "NoId": "MISSING_NODE_ID",
      "Second": "DUPLICATE_LEGACY_ID",
    });
    expect(proposal.results.every(node => node.proposed_type === null)).toBe(true);
    expect(proposal.unresolved_count).toBe(3);
  });

  test("reports malformed nodes without changing the source tree or audit", () => {
    const legacyTree = {
      Broken: null,
      Main: { id: "main", children: {} },
    };
    const audit = { results: [] };
    const treeSnapshot = JSON.stringify(legacyTree);
    const auditSnapshot = JSON.stringify(audit);

    const proposal = buildLegacyHierarchyMappingProposal({ legacyTree, audit });

    expect(proposal.results[0].status).toBe("MALFORMED_NODE");
    expect(proposal.results[1].status).toBe("CONFIDENT_M");
    expect(JSON.stringify(legacyTree)).toBe(treeSnapshot);
    expect(JSON.stringify(audit)).toBe(auditSnapshot);
  });

  test("handles absent tree and audit inputs safely", () => {
    const proposal = buildLegacyHierarchyMappingProposal();

    expect(proposal.read_only).toBe(true);
    expect(proposal.node_count).toBe(0);
    expect(proposal.results).toEqual([]);
  });
});
