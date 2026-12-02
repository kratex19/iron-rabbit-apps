/**
 * Atomic settings-record mutation for LocalForage's IndexedDB store.
 *
 * The updater receives the latest stored settings inside a single read/write
 * transaction and returns { settings, result, write }. It must be synchronous.
 */
export const updateSettingsInIndexedDb = ({ dbInfo, key = "app_settings", updater }) => {
  if (!dbInfo?.db || typeof dbInfo.storeName !== "string" || !dbInfo.storeName) {
    return Promise.reject(new TypeError("An initialized IndexedDB settings store is required."));
  }
  if (typeof updater !== "function") {
    return Promise.reject(new TypeError("A synchronous settings updater is required."));
  }

  return new Promise((resolve, reject) => {
    let transaction;
    let nextSettings;
    let result;
    let shouldWrite = false;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error("The settings transaction failed."));
    };

    try {
      transaction = dbInfo.db.transaction(dbInfo.storeName, "readwrite");
      const store = transaction.objectStore(dbInfo.storeName);
      const request = store.get(key);

      request.onsuccess = () => {
        try {
          const current = request.result || {};
          const outcome = updater(current);
          if (!outcome || typeof outcome !== "object" || !Object.prototype.hasOwnProperty.call(outcome, "settings")) {
            throw new TypeError("The settings updater must return a settings value.");
          }
          nextSettings = outcome.settings;
          result = outcome.result;
          shouldWrite = outcome.write !== false;
          if (shouldWrite) store.put(nextSettings, key);
        } catch (error) {
          try {
            transaction.abort();
          } catch {
            fail(error);
          }
          if (!transaction.aborted) fail(error);
        }
      };

      request.onerror = () => {
        try {
          transaction.abort();
        } catch {
          fail(request.error);
        }
      };
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve({ settings: nextSettings, result, wrote: shouldWrite });
      };
      transaction.onerror = () => fail(transaction.error);
      transaction.onabort = () => fail(transaction.error);
    } catch (error) {
      try {
        transaction?.abort?.();
      } catch {
        // Preserve the original transaction error.
      }
      fail(error);
    }
  });
};
