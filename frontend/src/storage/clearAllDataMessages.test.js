import { CLEAR_ALL_DATA_DESCRIPTION, CLEAR_ALL_DATA_FAILURE_MESSAGE } from "./clearAllDataMessages";

describe("Clear All Data messages", () => {
  test("warns that a failed clear may be partial and points to the backup", () => {
    expect(CLEAR_ALL_DATA_FAILURE_MESSAGE).toMatch(/partially cleared/i);
    expect(CLEAR_ALL_DATA_FAILURE_MESSAGE).toMatch(/check your backup/i);
  });

  test("describes the full scope of the Clear All Data action and backup precaution", () => {
    expect(CLEAR_ALL_DATA_DESCRIPTION).toMatch(/notes, templates, files, images, videos, categories, and settings/i);
    expect(CLEAR_ALL_DATA_DESCRIPTION).toMatch(/stored on this device/i);
    expect(CLEAR_ALL_DATA_DESCRIPTION).toMatch(/cannot be undone/i);
    expect(CLEAR_ALL_DATA_DESCRIPTION).toMatch(/export a backup/i);
  });
});
