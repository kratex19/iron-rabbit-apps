import {
  destinationSelectionState,
  legacyPathChangeState,
} from "./newNoteDestinationSync";

describe("new-note destination synchronization", () => {
  test("copies the permanent destination path into the legacy display fields", () => {
    const destination = {
      targetNodeId: "permanent-projects",
      targetNodeType: "SC",
      expectedTargetPath: ["Work", "Projects", "2027"],
    };

    const state = destinationSelectionState(destination);

    expect(state).toEqual({
      destination,
      path: ["Work", "Projects", "2027"],
      category: "Work",
      subcategory: "Projects",
    });

    // The display path is its own array and cannot mutate the picker value.
    state.path.push("Changed");
    expect(destination.expectedTargetPath).toEqual(["Work", "Projects", "2027"]);
  });

  test("clearing the permanent destination clears the legacy path display", () => {
    expect(destinationSelectionState(null)).toEqual({
      destination: null,
      path: [],
      category: "",
      subcategory: "",
    });
  });

  test("manual legacy path changes clear the permanent destination for new notes", () => {
    expect(legacyPathChangeState(["Personal", "Research"], true)).toEqual({
      path: ["Personal", "Research"],
      category: "Personal",
      subcategory: "Research",
      clearPermanentDestination: true,
    });
  });

  test("manual legacy path changes preserve existing-note destination behavior", () => {
    expect(legacyPathChangeState(["Work"], false)).toEqual({
      path: ["Work"],
      category: "Work",
      subcategory: "",
      clearPermanentDestination: false,
    });
  });

  test("normalizes a malformed legacy path to an empty path", () => {
    expect(legacyPathChangeState(null, true)).toEqual({
      path: [],
      category: "",
      subcategory: "",
      clearPermanentDestination: true,
    });
  });
});
