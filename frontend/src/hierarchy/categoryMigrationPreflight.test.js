
import { analyzeCategoryMigration } from "./categoryMigrationPreflight";

describe("Iron Rabbit category migration preflight", () => {
  test("reports a clean tree and matching note paths", () => {
    const notes = [
      {
        id: "note-1",
        title: "Pencils",
        category_path: ["School Supplies", "Writing", "Pencils"],
      },
    ];

    const categoryTree = {
      "School Supplies": {
        id: "main-1",
        name: "School Supplies",
        children: {
          Writing: {
            id: "level-1",
            name: "Writing",
            children: {
              Pencils: {
                id: "level-2",
                name: "Pencils",
                children: {},
              },
            },
          },
        },
      },
    };

    const report = analyzeCategoryMigration({ notes, categoryTree });

    expect(report.readOnly).toBe(true);
    expect(report.safeToProceed).toBe(true);
    expect(report.notes.total).toBe(1);
    expect(report.notes.withCategoryPath).toBe(1);
    expect(report.notes.withLegacyOnly).toBe(0);
    expect(report.notes.withoutCategory).toBe(0);
    expect(report.notes.maxDepth).toBe(3);
    expect(report.notes.uniquePaths).toBe(1);
    expect(report.notes.orphanedPaths).toEqual([]);
    expect(report.notes.ambiguousPaths).toEqual([]);
    expect(report.tree.totalNodes).toBe(3);
    expect(report.tree.nodesWithIds).toBe(3);
    expect(report.tree.nodesWithoutIds).toBe(0);
    expect(report.tree.maxDepth).toBe(3);
    expect(report.issues).toEqual([]);
  });

  test("recognizes legacy category and subcategory fields", () => {
    const report = analyzeCategoryMigration({
      notes: [
        {
          id: "legacy-note",
          category: "Home",
          subcategory: "Kitchen",
        },
      ],
      categoryTree: {
        Home: {
          id: "home-id",
          children: {
            Kitchen: {
              id: "kitchen-id",
              children: {},
            },
          },
        },
      },
    });

    expect(report.notes.withCategoryPath).toBe(0);
    expect(report.notes.withLegacyOnly).toBe(1);
    expect(report.notes.orphanedPaths).toEqual([]);
    expect(report.safeToProceed).toBe(true);
  });

  test("reports notes without any category", () => {
    const report = analyzeCategoryMigration({
      notes: [{ id: "uncategorized-note", title: "Loose note" }],
      categoryTree: {},
    });

    expect(report.notes.total).toBe(1);
    expect(report.notes.withoutCategory).toBe(1);
    expect(report.notes.uniquePaths).toBe(0);
    expect(report.notes.orphanedPaths).toEqual([]);
    expect(report.safeToProceed).toBe(true);
  });

  test("reports orphaned note paths", () => {
    const report = analyzeCategoryMigration({
      notes: [
        {
          id: "orphan-note",
          title: "Missing location",
          category_path: ["Work", "Projects"],
        },
      ],
      categoryTree: {
        Home: {
          id: "home-id",
          children: {},
        },
      },
    });

    expect(report.safeToProceed).toBe(false);
    expect(report.notes.orphanedPaths).toHaveLength(1);
    expect(report.notes.orphanedPaths[0]).toMatchObject({
      noteId: "orphan-note",
      path: ["Work", "Projects"],
    });
    expect(report.issues).toContain(
      "Some note category paths do not exist in the category tree."
    );
  });

  test("reports tree nodes that are missing IDs", () => {
    const report = analyzeCategoryMigration({
      notes: [],
      categoryTree: {
        Home: {
          name: "Home",
          children: {},
        },
      },
    });

    expect(report.tree.totalNodes).toBe(1);
    expect(report.tree.nodesWithoutIds).toBe(1);
    expect(report.tree.nodesWithIds).toBe(0);
    expect(report.safeToProceed).toBe(false);
    expect(report.issues).toContain(
      "Some category-tree nodes do not have IDs."
    );
  });

  test("reports duplicate IDs in different tree locations", () => {
    const report = analyzeCategoryMigration({
      notes: [],
      categoryTree: {
        Home: {
          id: "duplicate-id",
          children: {},
        },
        Work: {
          id: "duplicate-id",
          children: {},
        },
      },
    });

    expect(report.tree.duplicateIds).toEqual([
      {
        id: "duplicate-id",
        locations: [["Home"], ["Work"]],
      },
    ]);
    expect(report.safeToProceed).toBe(false);
  });

  test("reports malformed category nodes and children", () => {
    const report = analyzeCategoryMigration({
      notes: [],
      categoryTree: {
        Home: null,
        Work: {
          id: "work-id",
          children: [],
        },
      },
    });

    expect(report.tree.malformedNodes).toHaveLength(2);
    expect(report.safeToProceed).toBe(false);
    expect(report.issues).toContain(
      "The category tree contains malformed nodes."
    );
  });

  test("reports repeated or cyclic object references without looping", () => {
    const sharedNode = {
      id: "shared-id",
      children: {},
    };

    const categoryTree = {
      Home: sharedNode,
      Work: sharedNode,
    };

    const report = analyzeCategoryMigration({
      notes: [],
      categoryTree,
    });

    expect(report.tree.totalNodes).toBe(1);
    expect(report.tree.repeatedNodeReferences).toEqual([["Work"]]);
    expect(report.safeToProceed).toBe(false);
    expect(report.issues).toContain(
      "The category tree contains repeated or cyclic node references."
    );
  });

  test("does not mutate notes or the category tree", () => {
    const notes = [
      {
        id: "note-1",
        category_path: ["Home", "Kitchen"],
      },
      {
        id: "note-2",
        category: "Work",
      },
    ];

    const categoryTree = {
      Home: {
        id: "home-id",
        children: {
          Kitchen: {
            id: "kitchen-id",
            children: {},
          },
        },
      },
      Work: {
        id: "work-id",
        children: {},
      },
    };

    const notesBefore = JSON.stringify(notes);
    const treeBefore = JSON.stringify(categoryTree);

    analyzeCategoryMigration({ notes, categoryTree });

    expect(JSON.stringify(notes)).toBe(notesBefore);
    expect(JSON.stringify(categoryTree)).toBe(treeBefore);
  });

  test("handles invalid top-level inputs without throwing", () => {
    expect(() =>
      analyzeCategoryMigration({
        notes: null,
        categoryTree: null,
      })
    ).not.toThrow();

    const report = analyzeCategoryMigration({
      notes: null,
      categoryTree: null,
    });

    expect(report.readOnly).toBe(true);
    expect(report.safeToProceed).toBe(false);
    expect(report.notes.total).toBe(0);
    expect(report.tree.totalNodes).toBe(0);
  });

  test("uses the non-empty category_path instead of legacy fields", () => {
    const report = analyzeCategoryMigration({
      notes: [
        {
          id: "note-1",
          category: "Old Category",
          subcategory: "Old Subcategory",
          category_path: ["Current Category"],
        },
      ],
      categoryTree: {
        "Current Category": {
          id: "current-id",
          children: {},
        },
      },
    });

    expect(report.notes.withCategoryPath).toBe(1);
    expect(report.notes.withLegacyOnly).toBe(0);
    expect(report.notes.orphanedPaths).toEqual([]);
    expect(report.safeToProceed).toBe(true);
  });


  test("does not fall back to legacy fields when an explicitly empty category_path is present", () => {
    const report = analyzeCategoryMigration({
      notes: [{
        id: "empty-modern-path",
        category: "Home",
        subcategory: "Kitchen",
        category_path: [],
      }],
      categoryTree: {
        Home: {
          id: "home-id",
          children: {
            Kitchen: { id: "kitchen-id", children: {} },
          },
        },
      },
    });

    expect(report.notes.withCategoryPath).toBe(0);
    expect(report.notes.withLegacyOnly).toBe(0);
    expect(report.notes.withoutCategory).toBe(1);
    expect(report.notes.uniquePaths).toBe(0);
    expect(report.notes.orphanedPaths).toEqual([]);
    expect(report.notes.malformedCategoryPaths).toEqual([]);
    expect(report.safeToProceed).toBe(true);
  });

  test.each([
    ["null", null],
    ["string", "Home"],
    ["array with a non-string segment", ["Home", null]],
    ["array with a blank segment", ["Home", "  "]],
  ])("does not fall back to legacy fields when category_path is malformed (%s)", (_label, categoryPath) => {
    const report = analyzeCategoryMigration({
      notes: [{
        id: "malformed-modern-path",
        category: "Home",
        subcategory: "Kitchen",
        category_path: categoryPath,
      }],
      categoryTree: {
        Home: {
          id: "home-id",
          children: {
            Kitchen: { id: "kitchen-id", children: {} },
          },
        },
      },
    });

    expect(report.notes.withLegacyOnly).toBe(0);
    expect(report.notes.orphanedPaths).toEqual([]);
    expect(report.notes.withoutCategory).toBe(0);
    expect(report.notes.malformedCategoryPaths).toHaveLength(1);
    expect(report.safeToProceed).toBe(false);
    expect(report.issues).toContain(
      "Some notes have malformed category_path values."
    );
  });

});
