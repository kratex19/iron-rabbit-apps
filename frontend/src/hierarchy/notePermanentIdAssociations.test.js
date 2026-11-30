import {
  addHierarchyNode,
  createEmptyHierarchy,
  updateHierarchyNode,
} from "./hierarchyModel";
import {
  buildNotePermanentIdAssociations,
  getReviewedNoteHierarchyAssociation,
  validateNotePermanentIdAssociations,
} from "./notePermanentIdAssociations";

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

const proposal = {
  read_only: true,
  results: [
    {
      note_id: "note-work",
      path: ["Work"],
      legacy_node_id: "legacy-work",
      proposed_hierarchy_node_id: "permanent-work",
      approved_type: "M",
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    },
    {
      note_id: "note-projects",
      path: ["Work", "Projects"],
      legacy_node_id: "legacy-projects",
      proposed_hierarchy_node_id: "permanent-projects",
      approved_type: "SC",
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    },
    {
      note_id: "unresolved",
      path: ["Unknown"],
      association_status: "NOTE_PATH_UNRESOLVED",
    },
  ],
};

describe("reviewed note permanent-ID association record", () => {
  test("builds a separate note-ID keyed record from approved proposals only", () => {
    const record = buildNotePermanentIdAssociations(proposal);

    expect(record).toEqual({
      version: 1,
      by_note_id: {
        "note-work": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: true,
        },
        "note-projects": {
          hierarchy_node_id: "permanent-projects",
          approved_type: "SC",
          legacy_node_id: "legacy-projects",
          reviewed_path: ["Work", "Projects"],
          reviewed: true,
        },
      },
    });
    expect(record.by_note_id.unresolved).toBeUndefined();
  });

  test("does not mutate the proposal or its path arrays", () => {
    const original = JSON.parse(JSON.stringify(proposal));

    buildNotePermanentIdAssociations(proposal);

    expect(proposal).toEqual(original);
  });

  test("rejects duplicate note IDs in approved proposals", () => {
    const duplicate = {
      results: [
        proposal.results[0],
        { ...proposal.results[0], proposed_hierarchy_node_id: "permanent-projects" },
      ],
    };

    expect(() => buildNotePermanentIdAssociations(duplicate))
      .toThrow("A note can have only one permanent hierarchy association.");
  });

  test("rejects an approved proposal missing its verified path", () => {
    expect(() => buildNotePermanentIdAssociations({
      results: [{
        ...proposal.results[0],
        path: [],
      }],
    })).toThrow("A reviewed association requires its verified legacy path.");
  });

  test("validates associations against existing permanent IDs and approved types", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);

    expect(validateNotePermanentIdAssociations(record, hierarchy)).toEqual({
      valid: true,
      errors: [],
    });
  });

  test("rejects associations with missing targets or mismatched types", () => {
    const hierarchy = makeHierarchy();
    const record = {
      version: 1,
      by_note_id: {
        missing: {
          hierarchy_node_id: "missing-node",
          approved_type: "M",
          legacy_node_id: "legacy-missing",
          reviewed_path: ["Work"],
          reviewed: true,
        },
        mismatch: {
          hierarchy_node_id: "permanent-projects",
          approved_type: "L",
          legacy_node_id: "legacy-projects",
          reviewed_path: ["Work", "Projects"],
          reviewed: true,
        },
      },
    };

    const result = validateNotePermanentIdAssociations(record, hierarchy);

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "Association for note missing: target hierarchy node does not exist."
    );
    expect(result.errors).toContain(
      "Association for note mismatch: approved type does not match the target node."
    );
  });

  test("rejects unreviewed or malformed association entries", () => {
    const result = validateNotePermanentIdAssociations({
      version: 1,
      by_note_id: {
        unreviewed: {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: false,
        },
      },
    }, makeHierarchy());

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "Association for note unreviewed: must be explicitly reviewed."
    );
  });

  test("rejects unsupported record versions and missing hierarchy data", () => {
    expect(validateNotePermanentIdAssociations({ version: 2, by_note_id: {} }, makeHierarchy()).valid)
      .toBe(false);
    expect(validateNotePermanentIdAssociations({ version: 1, by_note_id: {} }, null).valid)
      .toBe(false);
  });

  test("handles an empty association record", () => {
    expect(validateNotePermanentIdAssociations({
      version: 1,
      by_note_id: {},
    }, makeHierarchy())).toEqual({ valid: true, errors: [] });
  });

  test("resolves multiple notes to the same category without changing either note", () => {
    const hierarchy = makeHierarchy();
    const record = {
      version: 1,
      by_note_id: {
        "note-one": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: true,
        },
        "note-two": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed: true,
        },
      },
    };
    const firstNote = { id: "note-one", category_path: ["Work"], title: "First" };
    const secondNote = { id: "note-two", category_path: ["Work"], title: "Second" };
    const firstBefore = { ...firstNote, category_path: [...firstNote.category_path] };
    const secondBefore = { ...secondNote, category_path: [...secondNote.category_path] };

    expect(getReviewedNoteHierarchyAssociation(firstNote, record, hierarchy))
      .toBe(record.by_note_id["note-one"]);
    expect(getReviewedNoteHierarchyAssociation(secondNote, record, hierarchy))
      .toBe(record.by_note_id["note-two"]);
    expect(firstNote).toEqual(firstBefore);
    expect(secondNote).toEqual(secondBefore);
  });

  test("does not resolve an association after a note's legacy path changes", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);
    const movedNote = {
      id: "note-projects",
      category_path: ["Work", "Archived Projects"],
    };

    expect(getReviewedNoteHierarchyAssociation(movedNote, record, hierarchy))
      .toBeNull();
  });

  test("does not resolve an association for an invalid record or unknown note", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);

    expect(getReviewedNoteHierarchyAssociation(
      { id: "note-work", category_path: ["Work"] },
      { version: 2, by_note_id: {} },
      hierarchy
    )).toBeNull();
    expect(getReviewedNoteHierarchyAssociation(
      { id: "not-reviewed", category_path: ["Work"] },
      record,
      hierarchy
    )).toBeNull();
  });
  test("rejects a reviewed association when the hierarchy target has been renamed", () => {
    const hierarchy = updateHierarchyNode(
      makeHierarchy(),
      "permanent-work",
      { name: "Employment" }
    );
    const record = buildNotePermanentIdAssociations(proposal);

    const result = validateNotePermanentIdAssociations(record, hierarchy);

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "Association for note note-work: reviewed path does not match the current hierarchy path."
    );
    expect(getReviewedNoteHierarchyAssociation(
      { id: "note-work", category_path: ["Work"] },
      record,
      hierarchy
    )).toBeNull();
  });

});