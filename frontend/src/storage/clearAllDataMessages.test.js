import { CLEAR_ALL_DATA_FAILURE_MESSAGE } from "./clearAllDataMessages";

describe("Clear All Data messages", () => {
  test("warns that a failed clear may be partial and points to the backup", () => {
    expect(CLEAR_ALL_DATA_FAILURE_MESSAGE).toMatch(/partially cleared/i);
    expect(CLEAR_ALL_DATA_FAILURE_MESSAGE).toMatch(/check your backup/i);
  });
});
