import {
  addHierarchyNode,
  createEmptyHierarchy,
  updateHierarchyNode,
} from "./hierarchyModel";
import {
  buildNotePermanentIdAssociations,
  reassignReviewedNoteHierarchyAssociation,
  getReviewedNoteHierarchyAssociation,
  resolveReviewedNoteHierarchyAssociations,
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
      reviewed_target_path: ["Work"],
      association_status: "PERMANENT_ID_LINK_PROPOSED",
    },
    {
      note_id: "note-projects",
      path: ["Work", "Projects"],
      legacy_node_id: "legacy-projects",
      proposed_hierarchy_node_id: "permanent-projects",
      approved_type: "SC",
      reviewed_target_path: ["Work", "Projects"],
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
  test("safely preserves a reviewed association for a special-character note ID", () => {
    const specialProposal = {
      results: [{
        note_id: "__proto__",
        path: ["Work"],
        legacy_node_id: "legacy-work",
        proposed_hierarchy_node_id: "permanent-work",
        approved_type: "M",
        reviewed_target_path: ["Work"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };

    const record = buildNotePermanentIdAssociations(specialProposal);

    expect(Object.prototype.hasOwnProperty.call(record.by_note_id, "__proto__")).toBe(true);
    expect(record.by_note_id["__proto__"]).toMatchObject({
      hierarchy_node_id: "permanent-work",
      approved_type: "M",
      reviewed: true,
    });
  });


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
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
        "note-projects": {
          hierarchy_node_id: "permanent-projects",
          approved_type: "SC",
          legacy_node_id: "legacy-projects",
          reviewed_path: ["Work", "Projects"],
          reviewed_target_path: ["Work", "Projects"],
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

  test("rejects different legacy categories assigned to the same permanent target", () => {
    const hierarchy = makeHierarchy();
    const associations = {
      version: 1,
      by_note_id: {
        "note-work": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
        "note-other": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-other",
          reviewed_path: ["Other"],
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
      },
    };

    const result = validateNotePermanentIdAssociations(associations, hierarchy);

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "Association for note note-other: target hierarchy node is already assigned to a different legacy category."
    );
  });

  test("allows an explicitly reassigned note to retain its original legacy mapping at a new target", () => {
    const hierarchy = makeHierarchy();
    const associations = {
      version: 1,
      by_note_id: {
        "note-work": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed_target_path: ["Work"],
          reviewed: true,
        },
        "note-other": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-other",
          reviewed_path: ["Other"],
          reviewed_target_path: ["Work"],
          reviewed: true,
          manually_reassigned: true,
        },
      },
    };

    expect(validateNotePermanentIdAssociations(associations, hierarchy))
      .toEqual({ valid: true, errors: [] });
  });

  test("reassigns a reviewed note to a permanent target without changing its legacy path", () => {
    let hierarchy = makeHierarchy();
    hierarchy = addHierarchyNode(hierarchy, {
      type: "SC",
      name: "Research",
      parentId: "permanent-work",
      id: "permanent-research",
    });
    const record = buildNotePermanentIdAssociations(proposal);
    const note = {
      id: "note-projects",
      category_path: ["Work", "Projects"],
      title: "Keep this note unchanged",
    };
    const originalNote = JSON.parse(JSON.stringify(note));
    const originalRecord = JSON.parse(JSON.stringify(record));

    const reassigned = reassignReviewedNoteHierarchyAssociation(
      record,
      note.id,
      "permanent-research",
      hierarchy
    );

    expect(reassigned.by_note_id["note-projects"]).toMatchObject({
      hierarchy_node_id: "permanent-research",
      approved_type: "SC",
      legacy_node_id: "legacy-projects",
      reviewed_path: ["Work", "Projects"],
      reviewed_target_path: ["Work", "Research"],
      reviewed: true,
      manually_reassigned: true,
    });
    expect(getReviewedNoteHierarchyAssociation(
      note,
      reassigned,
      hierarchy
    )).toBe(reassigned.by_note_id["note-projects"]);
    expect(validateNotePermanentIdAssociations(reassigned, hierarchy))
      .toEqual({ valid: true, errors: [] });
    expect(note).toEqual(originalNote);
    expect(record).toEqual(originalRecord);
  });

  test("rejects reassignment to a missing permanent hierarchy target", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);

    expect(() => reassignReviewedNoteHierarchyAssociation(
      record,
      "note-work",
      "missing-target",
      hierarchy
    )).toThrow("The destination permanent hierarchy node does not exist.");
  });

  test("rejects reassignment when the note has no reviewed association", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);

    expect(() => reassignReviewedNoteHierarchyAssociation(
      record,
      "unreviewed-note",
      "permanent-work",
      hierarchy
    )).toThrow("The note does not have a reviewed permanent-ID association.");
  });

  test("rejects a malformed manual reassignment marker", () => {
    const hierarchy = makeHierarchy();
    const associations = {
      version: 1,
      by_note_id: {
        "note-work": {
          hierarchy_node_id: "permanent-work",
          approved_type: "M",
          legacy_node_id: "legacy-work",
          reviewed_path: ["Work"],
          reviewed_target_path: ["Work"],
          reviewed: true,
          manually_reassigned: "yes",
        },
      },
    };

    const result = validateNotePermanentIdAssociations(associations, hierarchy);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "Association for note note-work: manual reassignment marker must be true or false."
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
          reviewed_target_path: ["Work"],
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

  test("resolves reviewed associations for legacy category and subcategory fields", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);
    const legacyNote = {
      id: "note-projects",
      category: "Work",
      subcategory: "Projects",
      title: "Older note format",
    };
    const notes = [legacyNote];
    const originalNotes = JSON.parse(JSON.stringify(notes));

    expect(getReviewedNoteHierarchyAssociation(
      legacyNote,
      record,
      hierarchy
    )).toBe(record.by_note_id["note-projects"]);

    expect(resolveReviewedNoteHierarchyAssociations(
      notes,
      record,
      hierarchy
    ).by_note_id["note-projects"]).toBe(record.by_note_id["note-projects"]);

    expect(notes).toEqual(originalNotes);
  });

  test("allows a legacy note path to map to a differently named permanent target", () => {
    const hierarchy = createEmptyHierarchy();
    const renamedHierarchy = addHierarchyNode(hierarchy, {
      type: "M",
      name: "Career",
      id: "permanent-career",
    });
    const mappedProposal = {
      results: [{
        note_id: "legacy-work-note",
        path: ["Work"],
        legacy_node_id: "legacy-work",
        proposed_hierarchy_node_id: "permanent-career",
        approved_type: "M",
        reviewed_target_path: ["Career"],
        association_status: "PERMANENT_ID_LINK_PROPOSED",
      }],
    };
    const record = buildNotePermanentIdAssociations(mappedProposal);
    const note = { id: "legacy-work-note", category_path: ["Work"] };

    expect(validateNotePermanentIdAssociations(record, renamedHierarchy))
      .toEqual({ valid: true, errors: [] });
    expect(getReviewedNoteHierarchyAssociation(note, record, renamedHierarchy))
      .toBe(record.by_note_id["legacy-work-note"]);
    expect(record.by_note_id["legacy-work-note"]).toMatchObject({
      reviewed_path: ["Work"],
      reviewed_target_path: ["Career"],
    });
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
      "Association for note note-work: reviewed target path does not match or cannot be verified against the current hierarchy path."
    );
    expect(getReviewedNoteHierarchyAssociation(
      { id: "note-work", category_path: ["Work"] },
      record,
      hierarchy
    )).toBeNull();
  });


  test("resolves a collection of notes without changing their saved data", () => {
    const hierarchy = makeHierarchy();
    const record = buildNotePermanentIdAssociations(proposal);
    const notes = [
      { id: "note-work", category_path: ["Work"], title: "Work note" },
      { id: "note-projects", category_path: ["Work", "Projects"], title: "Project note" },
      { id: "changed-path", category_path: ["Work", "Old Projects"] },
      { id: "unknown-note", category_path: ["Work"] },
      { category_path: ["Work"] },
    ];
    const originalNotes = JSON.parse(JSON.stringify(notes));

    const result = resolveReviewedNoteHierarchyAssociations(
      notes,
      record,
      hierarchy
    );

    expect(Object.keys(result.by_note_id)).toEqual([
      "note-work",
      "note-projects",
    ]);
    expect(result.by_note_id["note-work"])
      .toBe(record.by_note_id["note-work"]);
    expect(result.by_note_id["note-projects"])
      .toBe(record.by_note_id["note-projects"]);
    expect(notes).toEqual(originalNotes);
  });

  test("returns no matches when the association record is invalid", () => {
    const result = resolveReviewedNoteHierarchyAssociations(
      [{ id: "note-work", category_path: ["Work"] }],
      { version: 2, by_note_id: {} },
      makeHierarchy()
    );

    expect(result).toEqual({ by_note_id: {} });
  });

  test("requires notes to be provided as an array", () => {
    expect(() => resolveReviewedNoteHierarchyAssociations(
      null,
      buildNotePermanentIdAssociations(proposal),
      makeHierarchy()
    )).toThrow("Notes must be provided as an array.");
  });


  test("safely ignores older notes with missing or malformed category paths", () => {
    const record = buildNotePermanentIdAssociations(proposal);
    const notes = [
      { id: "note-work" },
      { id: "note-work", category_path: null },
      { id: "note-work", category_path: "Work" },
      { id: "note-work", category_path: ["Work", null] },
    ];

    expect(resolveReviewedNoteHierarchyAssociations(
      notes,
      record,
      makeHierarchy()
    )).toEqual({ by_note_id: {} });
  });

  test("does not mistake inherited object properties for reviewed note IDs", () => {
    const record = buildNotePermanentIdAssociations(proposal);
    const notes = [
      { id: "toString", category_path: ["Work"] },
      { id: "__proto__", category_path: ["Work"] },
      { id: "constructor", category_path: ["Work"] },
    ];

    expect(resolveReviewedNoteHierarchyAssociations(
      notes,
      record,
      makeHierarchy()
    )).toEqual({ by_note_id: {} });
    expect(getReviewedNoteHierarchyAssociation(
      notes[0],
      record,
      makeHierarchy()
    )).toBeNull();
  });


});