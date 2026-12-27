import {
  createEmptyHierarchy,
  addHierarchyNode,
  HIERARCHY_TYPES as T,
  trashHierarchyNode,
} from "./hierarchyModel";
import {
  permanentlyDeleteHierarchyTrashEntry,
  emptyHierarchyTrash,
} from "./hierarchyDataTransactions";

function makeRecord() {
  let hierarchy = createEmptyHierarchy();
  hierarchy = addHierarchyNode(hierarchy, { type: T.MAIN, name: "Active", id: "active" });
  hierarchy = addHierarchyNode(hierarchy, { type: T.SUBCATEGORY, name: "Keep", parentId: "active", id: "keep" });
  hierarchy = addHierarchyNode(hierarchy, { type: T.MAIN, name: "Archived", id: "archived" });
  const trashed = trashHierarchyNode(hierarchy, "archived");
  return {
    version: 1,
    hierarchy: trashed.state,
    trash: [trashed.trashEntry],
    note_associations: { version: 1, by_note_id: {} },
  };
}

describe("permanent hierarchy Trash deletion", () => {
  test("deletes only the selected Trash entry and preserves active hierarchy and associations", () => {
    const record = makeRecord();
    const result = permanentlyDeleteHierarchyTrashEntry(record, {
      root_id: "archived",
      trashed_at: record.trash[0].trashed_at,
    });
    expect(result.hierarchyData.hierarchy).toEqual(record.hierarchy);
    expect(result.hierarchyData.note_associations).toEqual(record.note_associations);
    expect(result.hierarchyData.trash).toEqual([]);
    expect(record.trash).toHaveLength(1);
  });

  test("emptying Trash preserves every active node and rejects malformed selection", () => {
    const record = makeRecord();
    const expectedEntries = record.trash.map(({ root_id, trashed_at }) => ({ root_id, trashed_at }));
    const result = emptyHierarchyTrash(record, expectedEntries);
    expect(result.deletedEntryCount).toBe(1);
    expect(result.hierarchyData.hierarchy).toEqual(record.hierarchy);
    expect(result.hierarchyData.trash).toEqual([]);
    expect(() => permanentlyDeleteHierarchyTrashEntry(record, {
      root_id: "missing", trashed_at: record.trash[0].trashed_at,
    })).toThrow("selected hierarchy Trash entry does not exist");
  });

  test("does not empty entries added or changed after the user confirmed", () => {
    const record = makeRecord();
    expect(() => emptyHierarchyTrash(record, [])).toThrow(
      "Hierarchy Trash changed after confirmation"
    );
    expect(record.trash).toHaveLength(1);
  });
});
