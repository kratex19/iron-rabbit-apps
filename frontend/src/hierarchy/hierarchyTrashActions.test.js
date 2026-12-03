import { performHierarchyTrashAction } from "./hierarchyTrashActions";

describe("performHierarchyTrashAction", () => {
  test("trashes by permanent ID, then opens Trash and reports success", async () => {
    const calls = [];
    const trashNode = jest.fn(async (nodeId) => {
      calls.push(["trashNode", nodeId]);
    });
    const openTrash = jest.fn(() => calls.push(["openTrash"]));
    const showSuccess = jest.fn(() => calls.push(["showSuccess"]));
    const showError = jest.fn();
    const reload = jest.fn();

    const result = await performHierarchyTrashAction({
      nodeId: "permanent-node-123",
      trashNode,
      openTrash,
      showSuccess,
      showError,
      reload,
    });

    expect(result).toBe(true);
    expect(trashNode).toHaveBeenCalledTimes(1);
    expect(trashNode).toHaveBeenCalledWith("permanent-node-123");
    expect(calls).toEqual([
      ["trashNode", "permanent-node-123"],
      ["openTrash"],
      ["showSuccess"],
    ]);
    expect(showError).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  test("reports a Trash failure and reloads without opening Trash", async () => {
    const error = new Error("Trash operation failed");
    const calls = [];
    const trashNode = jest.fn(async (nodeId) => {
      calls.push(["trashNode", nodeId]);
      throw error;
    });
    const openTrash = jest.fn(() => calls.push(["openTrash"]));
    const showSuccess = jest.fn(() => calls.push(["showSuccess"]));
    const showError = jest.fn((receivedError) => {
      calls.push(["showError", receivedError]);
    });
    const reload = jest.fn(async () => calls.push(["reload"]));

    const result = await performHierarchyTrashAction({
      nodeId: "permanent-node-456",
      trashNode,
      openTrash,
      showSuccess,
      showError,
      reload,
    });

    expect(result).toBe(false);
    expect(trashNode).toHaveBeenCalledTimes(1);
    expect(trashNode).toHaveBeenCalledWith("permanent-node-456");
    expect(showError).toHaveBeenCalledTimes(1);
    expect(showError).toHaveBeenCalledWith(error);
    expect(calls).toEqual([
      ["trashNode", "permanent-node-456"],
      ["showError", error],
      ["reload"],
    ]);
    expect(openTrash).not.toHaveBeenCalled();
    expect(showSuccess).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
