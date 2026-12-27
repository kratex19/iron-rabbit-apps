
// storage/storageService.js
// Modular storage service - offline-first with future cloud sync support
// All cloud functionality is isolated behind this interface

import localforage from 'localforage';
import {
  createHierarchyDataNode,
  renameHierarchyDataNode,
  trashHierarchyDataNode,
  restoreHierarchyDataTrashEntry,
  permanentlyDeleteHierarchyTrashEntry,
  emptyHierarchyTrash,
  setHierarchyDataAccordionState,
  setHierarchyDataPinnedState,
  moveHierarchyDataNode,
  saveReviewedNoteHierarchyAssociations,
} from '../hierarchy/hierarchyDataTransactions';
import { validateSavedHierarchyDataRecord } from '../hierarchy/hierarchyDataLoader';
import { createEmptyHierarchy } from '../hierarchy/hierarchyModel';
import { buildLegacyHierarchyMigrationAudit } from '../hierarchy/hierarchyMigrationAudit';
import { runReviewedNoteHierarchyAssociationTransaction } from './notePermanentIdAssociationTransaction';
import { runNoteHierarchyReassignmentTransaction } from "./noteHierarchyReassignmentTransaction";
import { runNewNoteHierarchyAssociationTransaction } from "./newNoteHierarchyAssociationTransaction";
import { moveAllNotesToUncategorizedInIndexedDb, moveNoteToUncategorizedInIndexedDb, restoreNoteCategoryForUndoInIndexedDb, restoreNoteCategoryIfUnchangedInIndexedDb, restoreNoteLifecycleIfUnchangedInIndexedDb, transitionAllNotesUnderCategoryInIndexedDb, transitionNoteLifecycleInIndexedDb, updateSettingsAtomicallyInIndexedDb } from "./noteLifecycleTransactions";

// Configure separate stores for different data types
const notesStore = localforage.createInstance({
  name: 'IronRabbit',
  storeName: 'notes',
  description: 'User notes storage'
});

const settingsStore = localforage.createInstance({
  name: 'IronRabbit',
  storeName: 'settings',
  description: 'App settings storage'
});

const templatesStore = localforage.createInstance({
  name: 'IronRabbit',
  storeName: 'templates',
  description: 'Note templates storage'
});

const filesStore = localforage.createInstance({
  name: 'IronRabbit',
  storeName: 'files',
  description: 'Note attachments (blobs)'
});

const metadataStore = localforage.createInstance({
  name: 'IronRabbit',
  storeName: 'metadata',
  description: 'App metadata storage'
});

// Dedicated, versioned storage for the ID-based hierarchy and its Trash.
// Kept separate from legacy settings.category_tree and note category_path.
const hierarchyStore = localforage.createInstance({
  name: 'IronRabbit',
  storeName: 'hierarchy',
  description: 'ID-based hierarchy and hierarchy Trash'
});

// Notify mounted hierarchy readers after a successful change to the dedicated
// ID-based hierarchy record. Listeners reload from storage and validate it.
function notifyHierarchyDataChanged() {
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event("ir:hierarchy-data-changed"));
    }
  } catch {
    // Storage remains usable in non-browser/test environments.
  }
}

// Serialize hierarchy read-modify-write transactions. Each caller receives its
// own result/error; a rejected operation must not poison the queue for later
// hierarchy actions.
let hierarchyMutationQueue = Promise.resolve();

function runHierarchyMutation(operation) {
  const result = hierarchyMutationQueue.then(operation);
  hierarchyMutationQueue = result.catch(() => undefined);
  return result;
}

async function persistHierarchyData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Hierarchy data must be an object.");
  }
  await hierarchyStore.setItem("hierarchy_data", data);
  notifyHierarchyDataChanged();
  return data;
}

function createAssociationSaveError(message, code, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

/**
 * Validate the review envelope and use one native IndexedDB transaction for
 * note freshness checks, legacy mapping checks, and hierarchy association save.
 */
async function saveReviewedNoteHierarchyAssociationsAtomically(proposal) {
  if (
    !proposal
    || proposal.read_only !== true
    || proposal.notes_modified !== false
    || proposal.storage_written !== false
    || proposal.category_paths_changed !== false
    || proposal.permanent_ids_assigned !== false
    || proposal.hierarchy_valid !== true
    || !Array.isArray(proposal.results)
  ) {
    throw createAssociationSaveError(
      "A valid read-only association review proposal is required.",
      "INVALID_ASSOCIATION_REVIEW_PROPOSAL"
    );
  }

  await Promise.all([
    notesStore.ready(),
    settingsStore.ready(),
    hierarchyStore.ready(),
  ]);

  const stores = [notesStore, settingsStore, hierarchyStore];
  if (stores.some(store => store.driver() !== store.INDEXEDDB || !store._dbInfo?.db)) {
    throw createAssociationSaveError(
      "Saving reviewed note associations requires IndexedDB. Nothing was changed.",
      "ATOMIC_ASSOCIATION_SAVE_UNAVAILABLE"
    );
  }

  const requiredStoreNames = ["notes", "settings", "hierarchy"];
  const dbInfo = stores
    .map(store => store._dbInfo)
    .find(info => {
      const db = info?.db;
      return db
        && db.name === "IronRabbit"
        && requiredStoreNames.every(name => db.objectStoreNames.contains(name));
    });

  if (!dbInfo?.db) {
    throw createAssociationSaveError(
      "The notes, settings, and hierarchy stores are not available in one IndexedDB database. Nothing was changed.",
      "ATOMIC_ASSOCIATION_SAVE_UNAVAILABLE"
    );
  }

  return runReviewedNoteHierarchyAssociationTransaction({
    db: dbInfo.db,
    proposal,
    buildAudit: buildLegacyHierarchyMigrationAudit,
    saveAssociations: saveReviewedNoteHierarchyAssociations,
    notify: notifyHierarchyDataChanged,
  });
}

/**
 * Reassign one note's reviewed permanent-ID destination with a single native
 * IndexedDB transaction. The note and hierarchy are both re-read under the
 * transaction; legacy category fields are never written or rewritten.
 */
async function reassignNoteHierarchyAssociationAtomically({
  noteId,
  targetNodeId,
  expectedCurrentNodeId,
  expectedNoteUpdatedAt,
}) {
  await Promise.all([notesStore.ready(), hierarchyStore.ready()]);

  const stores = [notesStore, hierarchyStore];
  if (stores.some(store =>
    store.driver() !== store.INDEXEDDB || !store._dbInfo?.db
  )) {
    throw createAssociationSaveError(
      "Permanent-ID note reassignment requires IndexedDB. Nothing was changed.",
      "ATOMIC_NOTE_REASSIGNMENT_UNAVAILABLE"
    );
  }

  const requiredStoreNames = ["notes", "hierarchy"];
  const dbInfo = stores.map(store => store._dbInfo).find(info => {
    const db = info?.db;
    return db
      && db.name === "IronRabbit"
      && requiredStoreNames.every(name => db.objectStoreNames.contains(name));
  });

  if (!dbInfo?.db) {
    throw createAssociationSaveError(
      "The notes and hierarchy stores are not available in one IndexedDB database. Nothing was changed.",
      "ATOMIC_NOTE_REASSIGNMENT_UNAVAILABLE"
    );
  }

  return runNoteHierarchyReassignmentTransaction({
    db: dbInfo.db,
    noteId,
    targetNodeId,
    expectedCurrentNodeId,
    expectedNoteUpdatedAt,
    notify: notifyHierarchyDataChanged,
  });
}

/**
 * Atomically save a new note and its explicit permanent-ID hierarchy
 * association. Existing saveNote() remains a full-object legacy passthrough.
 */
async function saveNewNoteWithHierarchyAssociationAtomically({
  note,
  targetNodeId,
  targetNodeType,
  expectedTargetPath,
  expectedNoteUpdatedAt = null,
  updateExistingNote = false,
}) {
  await Promise.all([notesStore.ready(), hierarchyStore.ready()]);

  const stores = [notesStore, hierarchyStore];
  if (stores.some(store =>
    store.driver() !== store.INDEXEDDB || !store._dbInfo?.db
  )) {
    throw createAssociationSaveError(
      "Saving a new note with a permanent-ID hierarchy association requires IndexedDB. Nothing was changed.",
      "ATOMIC_NEW_NOTE_SAVE_UNAVAILABLE"
    );
  }

  const requiredStoreNames = ["notes", "hierarchy"];
  const dbInfo = stores.map(store => store._dbInfo).find(info => {
    const db = info?.db;
    return db
      && db.name === "IronRabbit"
      && requiredStoreNames.every(name => db.objectStoreNames.contains(name));
  });

  if (!dbInfo?.db) {
    throw createAssociationSaveError(
      "The notes and hierarchy stores are not available in one IndexedDB database. Nothing was changed.",
      "ATOMIC_NEW_NOTE_SAVE_UNAVAILABLE"
    );
  }

  return runNewNoteHierarchyAssociationTransaction({
    db: dbInfo.db,
    note,
    targetNodeId,
    targetNodeType,
    expectedTargetPath,
    expectedNoteUpdatedAt,
    updateExistingNote,
    notify: notifyHierarchyDataChanged,
  });
}

// ==================== STORAGE INTERFACE ====================
// This is the abstract interface. Future cloud sync will implement this same API.

export const StorageService = {
  // ========== NOTES ==========
  async getAllNotes() {
    const notes = [];
    await notesStore.iterate((value) => {
      notes.push(value);
    });
    return notes;
  },

  async getNote(id) {
    return await notesStore.getItem(id);
  },

  // Category-wide Archive/Trash scans and updates every matching active note
  // inside one IndexedDB read/write transaction. This avoids relying on a
  // previously captured list of note IDs, which can omit newly added notes.
  async transitionAllNotesUnderCategory(targetPath, action, expectedNoteIds) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category-wide Archive/Trash requires IndexedDB. No notes were changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return transitionAllNotesUnderCategoryInIndexedDb({
      dbInfo: notesStore._dbInfo,
      targetPath,
      action,
      expectedNoteIds,
    });
  },

  // Category-wide move to Uncategorized uses the same single-transaction
  // membership scan and write, returning snapshots for Undo/rollback.
  async moveAllNotesToUncategorized(targetPath, updatedAt, expectedNoteIds) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category-wide Uncategorized moves require IndexedDB. No notes were changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return moveAllNotesToUncategorizedInIndexedDb({
      dbInfo: notesStore._dbInfo,
      targetPath,
      expectedNoteIds,
      updatedAt: () => updatedAt || new Date().toISOString(),
    });
  },

  // Category membership and Archive/Trash must be checked and written inside
  // one IndexedDB read/write transaction. Fail closed on fallback drivers:
  // a separate getItem/setItem sequence would reintroduce the stale-selection
  // race this method exists to prevent.
  async transitionNoteLifecycleIfCategoryMatches(noteId, targetPath, action) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category-scoped Archive/Trash requires IndexedDB. The note was not changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return transitionNoteLifecycleInIndexedDb({
      dbInfo: notesStore._dbInfo,
      noteId,
      targetPath,
      action,
    });
  },

  async restoreNoteLifecycleIfUnchanged(noteId, previous) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category-scoped lifecycle Undo requires IndexedDB. The note was not changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return restoreNoteLifecycleIfUnchangedInIndexedDb({
      dbInfo: notesStore._dbInfo,
      noteId,
      previous,
    });
  },

  // Category membership and the move to Uncategorized are one IndexedDB
  // read/write transaction. Fail closed when atomic storage is unavailable.
  async moveNoteToUncategorizedIfCategoryMatches(noteId, targetPath, updatedAt) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category-scoped Uncategorized moves require IndexedDB. The note was not changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return moveNoteToUncategorizedInIndexedDb({
      dbInfo: notesStore._dbInfo,
      noteId,
      targetPath,
      updatedAt: () => updatedAt || new Date().toISOString(),
    });
  },

  // Undo only if the note is still in the exact Uncategorized state created
  // by the failed operation. The check and restoration are one transaction.
  async restoreNoteCategoryIfUnchanged(noteId, snapshot, rollbackTimestamp, expectedUpdatedAt) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category rollback requires IndexedDB. The note was not changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return restoreNoteCategoryIfUnchangedInIndexedDb({
      dbInfo: notesStore._dbInfo,
      noteId,
      snapshot,
      expectedUpdatedAt,
      originalUpdatedAt: rollbackTimestamp?.updatedAt,
      hadOriginalUpdatedAt: rollbackTimestamp?.hadUpdatedAt === true,
    });
  },

  // User Undo restores category fields only while the note is still
  // Uncategorized; an already-restored note is treated as complete on retry.
  async restoreNoteCategoryForUndo(noteId, snapshot, updatedAt) {
    await notesStore.ready();
    if (notesStore.driver() !== notesStore.INDEXEDDB || !notesStore._dbInfo?.db) {
      const error = new Error(
        "Atomic category Undo requires IndexedDB. The note was not changed."
      );
      error.code = "ATOMIC_NOTE_LIFECYCLE_UNAVAILABLE";
      throw error;
    }
    return restoreNoteCategoryForUndoInIndexedDb({
      dbInfo: notesStore._dbInfo,
      noteId,
      snapshot,
      updatedAt: () => updatedAt || new Date().toISOString(),
    });
  },

  /**
   * Save a brand-new note and its explicitly selected permanent-ID hierarchy
   * destination together. This does not alter note title or legacy category
   * fields and does not change the existing saveNote() contract.
   */
  async saveNewNoteWithHierarchyAssociation(selection) {
    return runHierarchyMutation(() =>
      saveNewNoteWithHierarchyAssociationAtomically(selection)
    );
  },

  /** Atomically save an edited note and its explicitly selected permanent-ID
   * destination. Legacy category fields remain part of the note unchanged. */
  async saveNoteWithHierarchyAssociation(selection) {
    return runHierarchyMutation(() =>
      saveNewNoteWithHierarchyAssociationAtomically(selection)
    );
  },

  async saveNote(note) {
    // 🔒 LOCKED (star-mode expanded text persistence) — see /app/memory/LOCKED_SURFACES.md
    // Password required to modify: 2020
    // Must remain a full-object passthrough so `ui_brightness` and any other
    // per-note fields survive save/restore. Do NOT filter or whitelist fields.
    await notesStore.setItem(note.id, note);
    return note;
  },

  async deleteNote(id) {
    // Clean up any attached files so we don't orphan Blobs
    const note = await notesStore.getItem(id);
    if (note?.attachments?.length) {
      for (const att of note.attachments) {
        await filesStore.removeItem(att.id);
      }
    }
    // Featured Image blob is stored in the same filesStore under a
    // separate pointer — clean it up too so deletion never leaks a blob.
    if (note?.featured_image?.attachment_id) {
      try { await filesStore.removeItem(note.featured_image.attachment_id); } catch { /* best-effort */ }
    }
    await notesStore.removeItem(id);
    return true;
  },

  async reorderNotes(noteIds) {
    for (let i = 0; i < noteIds.length; i++) {
      const note = await notesStore.getItem(noteIds[i]);
      if (note) {
        note.order = i;
        await notesStore.setItem(note.id, note);
      }
    }
    return true;
  },

  // Persist a user-defined ordering of category names. Categories not in the
  // stored list fall back to alphabetical / creation order.
  async saveCategoryOrder(orderedNames) {
    await this.saveSettings({ category_order: orderedNames });
    return true;
  },
  async getCategoryOrder() {
    const settings = await this.getSettings();
    return Array.isArray(settings?.category_order) ? settings.category_order : [];
  },

  // Move a note into a different category / subcategory (drag & drop).
  //
  // Hierarchy consistency rule (see Repair #1):
  //   `category_path` is the authoritative representation. `category`
  //   and `subcategory` MUST always mirror the first two levels.
  //   Callers pass a destination as (newCategory, newSubcategory); an
  //   explicit deeper destination path may be supplied via
  //   `options.categoryPath` (used by Undo to restore a note back to
  //   its ORIGINAL deep path). When `categoryPath` is not supplied it
  //   is derived from the two legacy args:
  //     ("",       "")       → []
  //     ("Personal","")      → ["Personal"]
  //     ("Personal","Projects") → ["Personal","Projects"]
  //   The returned `prev` snapshot includes the full previous
  //   `category_path` so callers can round-trip Undo correctly even
  //   when the source note had a deep path such as
  //   ["Work","Projects","2026","January"].
  async moveNoteToCategory(noteId, newCategory, newSubcategory = "", options = {}) {
    const note = await notesStore.getItem(noteId);
    if (!note) return null;
    const prevPath = Array.isArray(note.category_path) ? note.category_path.slice() : [];
    const prev = {
      category: note.category || "",
      subcategory: note.subcategory || "",
      category_path: prevPath,
    };
    let nextPath;
    if (Array.isArray(options.categoryPath)) {
      nextPath = options.categoryPath.filter((s) => typeof s === "string" && s.trim() !== "");
    } else if (!newCategory) {
      nextPath = [];
    } else if (!newSubcategory) {
      nextPath = [newCategory];
    } else {
      nextPath = [newCategory, newSubcategory];
    }
    note.category_path = nextPath;
    note.category = nextPath[0] || "";
    note.subcategory = nextPath[1] || "";
    note.updated_at = new Date().toISOString();
    await notesStore.setItem(note.id, note);
    return prev;
  },

  // ========== ARCHIVE / TRASH ==========
  // Notes carry two lifecycle timestamps:
  //   archived_at : non-null => kept indefinitely, hidden from default views
  //   deleted_at  : non-null => in Trash; permanently purged on Empty Trash
  //                            or when older than settings.trash_retention_days
  // A note is "active" when both are null.
  async archiveNote(noteId) {
    const note = await notesStore.getItem(noteId);
    if (!note) return null;
    const now = new Date().toISOString();
    const prev = { archived_at: note.archived_at || null, deleted_at: note.deleted_at || null };
    await notesStore.setItem(noteId, { ...note, archived_at: now, deleted_at: null, updated_at: now });
    return prev;
  },
  async moveNoteToTrash(noteId) {
    const note = await notesStore.getItem(noteId);
    if (!note) return null;
    const now = new Date().toISOString();
    const prev = { archived_at: note.archived_at || null, deleted_at: note.deleted_at || null };
    await notesStore.setItem(noteId, { ...note, deleted_at: now, archived_at: null, updated_at: now });
    return prev;
  },
  async restoreNote(noteId) {
    const note = await notesStore.getItem(noteId);
    if (!note) return null;
    const now = new Date().toISOString();
    const prev = { archived_at: note.archived_at || null, deleted_at: note.deleted_at || null };
    await notesStore.setItem(noteId, { ...note, archived_at: null, deleted_at: null, updated_at: now });
    return prev;
  },
  async restoreLifecycle(noteId, prev) {
    // Used by Undo — restores archived_at / deleted_at to a previously captured snapshot.
    const note = await notesStore.getItem(noteId);
    if (!note) return;
    const now = new Date().toISOString();
    await notesStore.setItem(noteId, {
      ...note,
      archived_at: prev?.archived_at || null,
      deleted_at: prev?.deleted_at || null,
      updated_at: now,
    });
  },
  async emptyTrash() {
    const all = await this.getAllNotes();
    const trashed = all.filter(n => n.deleted_at);
    for (const n of trashed) await notesStore.removeItem(n.id);
    return trashed.length;
  },

  // ========== CATEGORIES ==========
  async getCategories() {
    const notes = await this.getAllNotes();
    const categories = {};
    notes.forEach(note => {
      const cat = note.category || '';
      const subcat = note.subcategory || '';
      if (cat) {
        if (!categories[cat]) categories[cat] = new Set();
        if (subcat) categories[cat].add(subcat);
      }
    });
    const result = {};
    Object.keys(categories).forEach(cat => {
      result[cat] = Array.from(categories[cat]);
    });
    return result;
  },

  // ========== SETTINGS ==========
  async getSettings() {
    const settings = await settingsStore.getItem('app_settings');
    if (!settings) {
      const defaults = {
        id: 'app_settings',
        logo_url: '',
        header_bg: 'https://images.unsplash.com/photo-1771814536315-ae11952227fc?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NDk1Nzd8MHwxfHNlYXJjaHw0fHxkYXJrJTIwZnV0dXJpc3RpYyUyMGFic3RyYWN0JTIwdGV4dHVyZXxlbnwwfHx8fDE3NzMxNjM2OTR8MA&ixlib=rb-4.1.0&q=85',
        website_url: 'https://ironrabbitapps.com',
        company_name: 'Iron Rabbit',
        view_mode: 'list',
        attachment_limits: { max_images: 10, max_files: 10, max_mb: 10 },
      };

      // If two tabs initialize settings simultaneously, create the defaults
      // only when the IndexedDB record is still empty inside the write
      // transaction. A concurrent settings patch must never be overwritten.
      if (
        settingsStore.driver() === settingsStore.INDEXEDDB
        && settingsStore._dbInfo?.db
      ) {
        return updateSettingsAtomicallyInIndexedDb({
          dbInfo: settingsStore._dbInfo,
          settingsKey: "app_settings",
          update: (current) => (
            Object.keys(current).length > 0 ? current : defaults
          ),
        });
      }

      await settingsStore.setItem('app_settings', defaults);
      return defaults;
    }
    return settings;
  },

  async saveSettings(settings) {
    await settingsStore.ready();
    // On IndexedDB, merge partial settings patches in the same transaction
    // that reads the current record. This prevents concurrent components or
    // tabs from overwriting unrelated settings with a stale snapshot.
    if (settingsStore.driver() === settingsStore.INDEXEDDB && settingsStore._dbInfo?.db) {
      return this.updateSettingsAtomically((current) => ({ ...current, ...settings }));
    }

    // Preserve the existing LocalStorage fallback for browsers where
    // IndexedDB is unavailable; atomic transaction support is not exposed
    // by that driver.
    const current = await this.getSettings();
    const updated = { ...current, ...settings };
    await settingsStore.setItem('app_settings', updated);
    try {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ir:settings-changed", { detail: updated }));
      }
    } catch { /* noop — happens in SSR / test envs */ }
    return updated;
  },

  async updateSettingsAtomically(update) {
    await settingsStore.ready();
    // Ensure the normal application defaults exist before applying a partial
    // atomic patch. The transaction below then merges against that full record.
    await this.getSettings();
    if (settingsStore.driver() !== settingsStore.INDEXEDDB || !settingsStore._dbInfo?.db) {
      const error = new Error(
        "Atomic settings updates require IndexedDB. Settings were not changed."
      );
      error.code = "ATOMIC_SETTINGS_UNAVAILABLE";
      throw error;
    }
    const updated = await updateSettingsAtomicallyInIndexedDb({
      dbInfo: settingsStore._dbInfo,
      settingsKey: "app_settings",
      update,
    });
    try {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ir:settings-changed", { detail: updated }));
      }
    } catch { /* noop — happens in SSR / test envs */ }
    return updated;
  },

  // ========== TEMPLATES ==========
  async getTemplates() {
    const templates = [];
    await templatesStore.iterate((value) => {
      templates.push(value);
    });
    return templates;
  },

  async saveTemplate(template) {
    await templatesStore.setItem(template.id, template);
    return template;
  },

  async deleteTemplate(id) {
    await templatesStore.removeItem(id);
    return true;
  },

  // ========== FILE UPLOADS (as base64 data URLs) ==========
  async uploadImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  },

  // ========== FILE ATTACHMENTS (Blob-based, for notes) ==========
  // Files are stored as Blobs in a dedicated IndexedDB store.
  // Notes reference them by id — see note.attachments = [{ id, name, type, size }]

  ALLOWED_ATTACHMENT_TYPES: [
    'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'application/pdf'
  ],
  // Attachment limits — kept as regular properties so callers (Attachments,
  // NoteModal) can read them, but they can be updated at runtime by
  // configureAttachmentLimits() from persisted app settings.
  MAX_ATTACHMENT_BYTES: 10 * 1024 * 1024, // 10 MB per file
  MAX_ATTACHMENTS_PER_NOTE: 20,            // total cap (images + files) — legacy
  MAX_IMAGES_PER_NOTE: 10,                 // configurable image cap
  MAX_FILES_PER_NOTE: 10,                  // configurable non-image (PDF) cap

  isImageMimeType(type) {
    return typeof type === 'string' && type.startsWith('image/');
  },

  // Apply user-adjusted limits (from Settings). Falls back to defaults for
  // any value missing/invalid. Called on app boot and whenever the user
  // saves the numbers in the Settings modal.
  configureAttachmentLimits(limits = {}) {
    const clamp = (v, min, max, fallback) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(min, Math.min(max, Math.floor(n)));
    };
    const images = clamp(limits.max_images, 1, 50, 10);
    const files  = clamp(limits.max_files,  0, 50, 10);
    const mb     = clamp(limits.max_mb,     1, 100, 10);
    this.MAX_IMAGES_PER_NOTE = images;
    this.MAX_FILES_PER_NOTE = files;
    this.MAX_ATTACHMENT_BYTES = mb * 1024 * 1024;
    this.MAX_ATTACHMENTS_PER_NOTE = images + files;
    return { max_images: images, max_files: files, max_mb: mb };
  },

  async saveAttachment(file) {
    if (!this.ALLOWED_ATTACHMENT_TYPES.includes(file.type)) {
      throw new Error(`Unsupported file type: ${file.type || 'unknown'}. Allowed: images (JPG, PNG, GIF, WebP) and PDF.`);
    }
    if (file.size > this.MAX_ATTACHMENT_BYTES) {
      const mb = (this.MAX_ATTACHMENT_BYTES / (1024 * 1024)).toFixed(0);
      throw new Error(`File too large. Max ${mb} MB per attachment.`);
    }
    const id = 'att_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    // Store the Blob directly — localforage handles it natively
    await filesStore.setItem(id, {
      blob: file,
      name: file.name,
      type: file.type,
      size: file.size,
      created_at: new Date().toISOString(),
    });
    return { id, name: file.name, type: file.type, size: file.size };
  },

  async getAttachmentUrl(id) {
    const entry = await filesStore.getItem(id);
    if (!entry?.blob) return null;
    return URL.createObjectURL(entry.blob);
  },

  async getAttachmentBlob(id) {
    const entry = await filesStore.getItem(id);
    return entry?.blob || null;
  },

  async getAttachmentMeta(id) {
    const entry = await filesStore.getItem(id);
    if (!entry) return null;
    return { id, name: entry.name, type: entry.type, size: entry.size, created_at: entry.created_at };
  },

  async deleteAttachment(id) {
    await filesStore.removeItem(id);
    return true;
  },

  // Returns metadata for every stored attachment blob, sorted largest first.
  // Optionally cross-references with the notes list to attach a
  // { note_id, note_title } pair for each entry so the cleanup wizard can
  // show which note the attachment belongs to.
  async listAllAttachments({ notes } = {}) {
    const rows = [];
    await filesStore.iterate((entry, key) => {
      rows.push({
        id: key,
        name: entry?.name || 'file',
        type: entry?.type || 'application/octet-stream',
        size: Number(entry?.size) || 0,
        created_at: entry?.created_at || null,
      });
    });
    if (Array.isArray(notes) && notes.length) {
      const byAttId = new Map();
      for (const n of notes) {
        for (const a of (n.attachments || [])) {
          byAttId.set(a.id, { note_id: n.id, note_title: n.title || 'Untitled', archived: !!n.archived_at, deleted: !!n.deleted_at });
        }
        // Featured Image lives in the same filesStore under a separate
        // pointer — index it so the Storage Cleanup wizard doesn't flag
        // it as an orphan.
        const fid = n.featured_image?.attachment_id;
        if (fid) {
          byAttId.set(fid, { note_id: n.id, note_title: n.title || 'Untitled', archived: !!n.archived_at, deleted: !!n.deleted_at });
        }
      }
      for (const r of rows) {
        const link = byAttId.get(r.id);
        if (link) Object.assign(r, link);
        else Object.assign(r, { note_id: null, note_title: null, orphan: true });
      }
    }
    rows.sort((a, b) => b.size - a.size);
    return rows;
  },

  // Remove attachment blobs by id AND detach them from their host notes.
  // Passes notes-modified back so UI can refresh.
  async removeAttachmentsByIds(ids, { notes, saveNote } = {}) {
    if (!Array.isArray(ids) || ids.length === 0) return { removed: 0, notesUpdated: 0 };
    const idSet = new Set(ids);
    let removed = 0;
    for (const id of ids) {
      try { await filesStore.removeItem(id); removed++; } catch { /* ignore */ }
    }
    let notesUpdated = 0;
    if (Array.isArray(notes) && typeof saveNote === 'function') {
      for (const n of notes) {
        if (!Array.isArray(n.attachments) || n.attachments.length === 0) continue;
        const filtered = n.attachments.filter(a => !idSet.has(a.id));
        if (filtered.length !== n.attachments.length) {
          await saveNote({ ...n, attachments: filtered });
          notesUpdated++;
        }
      }
    }
    return { removed, notesUpdated };
  },

  // Restore previously-removed attachments. Each snapshot must contain
  // { id, blob, name, type, size, created_at, hostAttachments } where
  // hostAttachments is a { [noteId]: attachmentRecord } map captured
  // BEFORE removal. Re-writes blobs directly to filesStore (bypassing
  // the MIME/size validators) and re-attaches to each host note using
  // the note's CURRENT state (freshly read) so we don't clobber other
  // edits made during the undo window.
  async restoreAttachments(snapshots, { saveNote } = {}) {
    if (!Array.isArray(snapshots) || snapshots.length === 0) return { restored: 0, notesUpdated: 0 };
    let restored = 0;
    for (const s of snapshots) {
      if (!s?.id || !s?.blob) continue;
      try {
        await filesStore.setItem(s.id, {
          blob: s.blob,
          name: s.name,
          type: s.type,
          size: s.size,
          created_at: s.created_at || new Date().toISOString(),
        });
        restored++;
      } catch { /* ignore */ }
    }
    let notesUpdated = 0;
    if (typeof saveNote === 'function') {
      const additionsByNote = new Map(); // noteId -> [attachmentRecord, ...]
      for (const s of snapshots) {
        for (const [noteId, rec] of Object.entries(s.hostAttachments || {})) {
          if (!additionsByNote.has(noteId)) additionsByNote.set(noteId, []);
          additionsByNote.get(noteId).push(rec);
        }
      }
      for (const [noteId, additions] of additionsByNote) {
        const fresh = await notesStore.getItem(noteId);
        if (!fresh) continue;
        const existing = Array.isArray(fresh.attachments) ? fresh.attachments : [];
        const existingIds = new Set(existing.map(a => a.id));
        const additionsToApply = additions.filter(a => !existingIds.has(a.id));
        if (additionsToApply.length === 0) continue;
        await saveNote({ ...fresh, attachments: [...existing, ...additionsToApply] });
        notesUpdated++;
      }
    }
    return { restored, notesUpdated };
  },

  // Called when a note is deleted so we don't orphan blobs
  async deleteAttachmentsForNote(note) {
    if (!note?.attachments?.length) return;
    for (const att of note.attachments) {
      await filesStore.removeItem(att.id);
    }
  },

  // ========== BACKUP & RESTORE ==========
  async exportAllData() {
    const notes = await this.getAllNotes();
    const settings = await this.getSettings();
    const templates = await this.getTemplates();
    const hierarchyData = await hierarchyStore.getItem('hierarchy_data');
    const exportedAt = new Date().toISOString();

    // Preset title overrides live in localStorage (fast, cross-tab). Include
    // them in backups so custom preset names follow the user to a new phone.
    let presetTitleOverrides = {};
    try {
      const raw = localStorage.getItem("iron_rabbit_preset_title_overrides_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") presetTitleOverrides = parsed;
      }
    } catch { /* localStorage disabled — ship an empty map */ }

    // Export attachments as base64 so the backup is a single portable JSON
    const files = {};
    await filesStore.iterate((entry, key) => {
      files[key] = entry; // preserve name/type/size/created_at
    });
    // Convert each blob to base64 (blobs don't survive JSON.stringify natively)
    const fileEntries = await Promise.all(
      Object.entries(files).map(async ([id, entry]) => {
        const b64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(entry.blob);
        });
        return [id, { name: entry.name, type: entry.type, size: entry.size, created_at: entry.created_at, data: b64 }];
      })
    );
    const filesSerialized = Object.fromEntries(fileEntries);

    return {
      version: '1.1',
      app: 'Iron Rabbit',
      exported_at: exportedAt,
      data: {
        notes,
        settings,
        templates,
        // Omit only when no ID-based hierarchy has been created yet.
        ...(hierarchyData !== null && hierarchyData !== undefined ? { hierarchy_data: hierarchyData } : {}),
        files: filesSerialized,
        preset_title_overrides: presetTitleOverrides,
      }
    };
  },

  async importAllData(backupData, mode = "replace") {
    return runHierarchyMutation(async () => {
    if (!backupData || !backupData.data) {
      throw new Error('Invalid backup file');
    }

    const { notes = [], settings, templates = [], files = {}, preset_title_overrides } = backupData.data;
    const hasHierarchyData = Object.prototype.hasOwnProperty.call(backupData.data, "hierarchy_data");
    let hierarchyDataChanged = false;

    // Validate a supplied hierarchy before any replace-mode clearing or other
    // import writes. A malformed hierarchy must never destroy a valid local one.
    if (hasHierarchyData) {
      const hierarchyValidation = validateSavedHierarchyDataRecord(
        backupData.data.hierarchy_data
      );
      if (!hierarchyValidation.valid) {
        throw new Error(
          `Backup contains invalid hierarchy data: ${hierarchyValidation.error || "invalid hierarchy record"}`
        );
      }
    }

    // Replace mode wipes existing data; merge mode preserves and overwrites by id.
    if (mode === "replace") {
      await notesStore.clear();
      await templatesStore.clear();
      await filesStore.clear();
      // Do not clear the hierarchy here. A validated incoming record replaces
      // it below in one write, so an interrupted restore cannot erase the local tree.
    }

    // Restore attachments (base64 → Blob)
    for (const [id, entry] of Object.entries(files)) {
      try {
        const res = await fetch(entry.data);
        const blob = await res.blob();
        await filesStore.setItem(id, {
          blob,
          name: entry.name,
          type: entry.type,
          size: entry.size,
          created_at: entry.created_at,
        });
      } catch (err) {
        console.error(`Failed to restore attachment ${id}:`, err);
      }
    }

    // Import notes (setItem overwrites by id in both modes)
    for (const note of notes) {
      await notesStore.setItem(note.id, note);
    }

    // Import templates
    for (const template of templates) {
      await templatesStore.setItem(template.id, template);
    }

    // Import settings — in merge mode preserve unspecified user keys
    if (settings) {
      if (mode === "merge") {
        // Reuse the atomic partial-settings merge so concurrent settings
        // updates are preserved during a backup merge.
        await this.saveSettings(settings);
      } else {
        await settingsStore.setItem('app_settings', settings);
      }
    }

    // Restore the ID-based hierarchy as one atomic record. In merge mode,
    // an existing local hierarchy wins; import only when none exists.
    if (hasHierarchyData) {
      if (mode === "replace") {
        await hierarchyStore.setItem("hierarchy_data", backupData.data.hierarchy_data);
        hierarchyDataChanged = true;
      } else {
        const existingHierarchy = await hierarchyStore.getItem("hierarchy_data");
        if (existingHierarchy === null || existingHierarchy === undefined) {
          await hierarchyStore.setItem("hierarchy_data", backupData.data.hierarchy_data);
          hierarchyDataChanged = true;
        }
      }
    }

    // Restore custom preset title overrides (localStorage-backed) — merge
    // mode keeps existing local names, replace mode overwrites everything.
    if (preset_title_overrides && typeof preset_title_overrides === "object") {
      try {
        const key = "iron_rabbit_preset_title_overrides_v1";
        let next = preset_title_overrides;
        if (mode === "merge") {
          const raw = localStorage.getItem(key);
          const existing = raw ? (JSON.parse(raw) || {}) : {};
          next = { ...existing, ...preset_title_overrides };
        }
        // Coerce to strings + drop empties
        const clean = {};
        for (const [k, v] of Object.entries(next)) {
          if (typeof v === "string" && v.trim()) clean[k] = v.trim();
        }
        localStorage.setItem(key, JSON.stringify(clean));
        // Broadcast so any mounted picker refreshes without reload
        window.dispatchEvent(new CustomEvent("iron-rabbit-preset-overrides-changed"));
      } catch (err) {
        console.error("Failed to restore preset title overrides:", err);
      }
    }

    if (hierarchyDataChanged) notifyHierarchyDataChanged();

    const summary = {
      notesRestored: notes.length,
      templatesRestored: templates.length,
      filesRestored: Object.keys(files).length,
    };
    // Keep legacy keys too for any older callers
    return { ...summary, notes: summary.notesRestored, templates: summary.templatesRestored, files: summary.filesRestored };
    });
  },

  async clearAllData() {
    return runHierarchyMutation(async () => {
      await notesStore.clear();
      await settingsStore.clear();
      await templatesStore.clear();
      await filesStore.clear();
      await metadataStore.clear();
      await hierarchyStore.clear();
      notifyHierarchyDataChanged();
      return true;
    });
  },

  // ========== MIGRATION FROM BACKEND ==========
  async migrateFromBackend(backendUrl, force = false) {
    const alreadyMigrated = await metadataStore.getItem('migrated_from_backend');
    if (alreadyMigrated && !force) return { migrated: false, reason: 'already_migrated' };

    // Set flag immediately to prevent concurrent duplicate runs (StrictMode)
    if (!force) await metadataStore.setItem('migrated_from_backend', true);

    try {
      const [notesRes, settingsRes, templatesRes] = await Promise.all([
        fetch(`${backendUrl}/api/notes`).then(r => r.ok ? r.json() : []).catch(() => []),
        fetch(`${backendUrl}/api/settings`).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch(`${backendUrl}/api/templates`).then(r => r.ok ? r.json() : []).catch(() => []),
      ]);

      const existingIds = new Set();
      await notesStore.iterate((value, key) => { existingIds.add(key); });

      let notesCount = 0;
      for (const note of notesRes) {
        if (!existingIds.has(note.id)) {
          await notesStore.setItem(note.id, note);
          notesCount++;
        }
      }

      let templatesCount = 0;
      const existingTemplateIds = new Set();
      await templatesStore.iterate((value, key) => { existingTemplateIds.add(key); });
      for (const template of templatesRes) {
        if (!existingTemplateIds.has(template.id)) {
          await templatesStore.setItem(template.id, template);
          templatesCount++;
        }
      }

      if (force) await metadataStore.setItem('migrated_from_backend', true);
      return { migrated: true, notes: notesCount, templates: templatesCount };
    } catch (err) {
      console.error('Migration failed:', err);
      return { migrated: false, reason: 'error', error: err.message };
    }
  },

  // ========== STORAGE QUOTA ==========
  async getStorageInfo() {
    if ('storage' in navigator && 'estimate' in navigator.storage) {
      try {
        const estimate = await navigator.storage.estimate();
        return {
          usage: estimate.usage || 0,
          quota: estimate.quota || 0,
          usageMB: ((estimate.usage || 0) / (1024 * 1024)).toFixed(2),
          quotaMB: ((estimate.quota || 0) / (1024 * 1024)).toFixed(2),
          percentUsed: estimate.quota ? ((estimate.usage / estimate.quota) * 100).toFixed(2) : 0,
        };
      } catch (err) {
        console.error('Storage estimate error:', err);
      }
    }
    return { usage: 0, quota: 0, usageMB: '0', quotaMB: 'Unknown', percentUsed: 0 };
  },

  // ========== METADATA ==========
  async getMetadata(key) {
    return await metadataStore.getItem(key);
  },

  async setMetadata(key, value) {
    await metadataStore.setItem(key, value);
    return value;
  },

  // ========== GROCERY TRIP JOURNAL ==========
  // Trips are stored as an array in `settings.grocery_trips`.
  // Shape: { id, date (ISO), item_count, total_spent, items: [{text, price, dept}], notes }
  async getGroceryTrips() {
    const settings = await this.getSettings();
    return Array.isArray(settings?.grocery_trips) ? settings.grocery_trips : [];
  },
  async saveGroceryTrip(trip) {
    const trips = await this.getGroceryTrips();
    const withId = { id: trip.id || `trip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ...trip };
    trips.push(withId);
    // Cap history at 500 trips
    const trimmed = trips.slice(-500);
    await this.saveSettings({ grocery_trips: trimmed });
    return withId;
  },
  async deleteGroceryTrip(id) {
    const trips = await this.getGroceryTrips();
    const next = trips.filter(t => t.id !== id);
    await this.saveSettings({ grocery_trips: next });
    return true;
  },
  async updateGroceryTrip(id, updates) {
    const trips = await this.getGroceryTrips();
    const next = trips.map(t => t.id === id ? { ...t, ...updates } : t);
    await this.saveSettings({ grocery_trips: next });
    return next.find(t => t.id === id);
  },

  // ========== MEAL PLAN + RECIPES ==========
  // Meal plan is a 7-day map keyed by ISO date (yyyy-mm-dd) →
  // { breakfast: recipeId|null, lunch: recipeId|null, dinner: recipeId|null }
  async getMealPlan() {
    const settings = await this.getSettings();
    return settings?.meal_plan || {};
  },
  async saveMealPlan(plan) {
    await this.saveSettings({ meal_plan: plan });
    return plan;
  },
  async getCustomRecipes() {
    const settings = await this.getSettings();
    return Array.isArray(settings?.custom_recipes) ? settings.custom_recipes : [];
  },
  async saveCustomRecipe(recipe) {
    const list = await this.getCustomRecipes();
    const withId = { id: recipe.id || `recipe_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ...recipe };
    const idx = list.findIndex(r => r.id === withId.id);
    if (idx >= 0) list[idx] = withId;
    else list.push(withId);
    await this.saveSettings({ custom_recipes: list });
    return withId;
  },
  async deleteCustomRecipe(id) {
    const list = await this.getCustomRecipes();
    await this.saveSettings({ custom_recipes: list.filter(r => r.id !== id) });
    return true;
  },

  // ========== PANTRY ==========
  // Pantry items are stored in `settings.pantry_items[]`.
  // Shape: { id, name, qty, unit, dept, added_at, expires_at?, opened_at?, notes? }
  async getPantryItems() {
    const settings = await this.getSettings();
    return Array.isArray(settings?.pantry_items) ? settings.pantry_items : [];
  },
  async savePantryItem(item) {
    const list = await this.getPantryItems();
    const generatedId = `pantry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const withId = {
      added_at: new Date().toISOString(),
      ...item,
      id: item.id || generatedId,
    };
    const idx = list.findIndex(p => p.id === withId.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...withId };
    else list.push(withId);
    await this.saveSettings({ pantry_items: list });
    return withId;
  },
  async deletePantryItem(id) {
    const list = await this.getPantryItems();
    await this.saveSettings({ pantry_items: list.filter(p => p.id !== id) });
    return true;
  },
  async updatePantryItem(id, updates) {
    const list = await this.getPantryItems();
    const next = list.map(p => p.id === id ? { ...p, ...updates } : p);
    await this.saveSettings({ pantry_items: next });
    return next.find(p => p.id === id);
  },

  // ========================================
  // Category Tree Methods
  // ========================================
  // The category_tree represents the legacy global hierarchy.
  // Notes continue to use category_path until the ID-based UI migration.

  // ========================================
  // ID-Based Hierarchy Storage
  // ========================================
  // A single record contains both the active hierarchy and its Trash entries.
  // Saving them together prevents a successful tree change with a stale Trash.
  async getHierarchyData() {
    return await hierarchyStore.getItem("hierarchy_data");
  },

  async saveHierarchyData(data) {
    return runHierarchyMutation(() => persistHierarchyData(data));
  },

  /**
   * Apply a permanent-ID hierarchy Trash transaction and persist the complete
   * hierarchy/Trash/association record with one storage write.
   */
  async trashSavedHierarchyNode(nodeId) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) {
        throw new Error("No saved hierarchy data is available to Trash.");
      }
      const result = trashHierarchyDataNode(current, nodeId);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Undo one permanent-ID hierarchy Trash entry and persist the complete
   * restored record with one storage write. Conflicts leave storage unchanged.
   */
  async restoreSavedHierarchyTrashEntry(trashIndex) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) {
        throw new Error("No saved hierarchy data is available to restore.");
      }
      const result = restoreHierarchyDataTrashEntry(current, trashIndex);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /** Permanently delete one confirmed hierarchy Trash entry. This changes
   * only hierarchy_data and cannot delete notes from the notes store. */
  async permanentlyDeleteSavedHierarchyTrashEntry(selectedEntry) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) throw new Error("No saved hierarchy data is available.");
      const result = permanentlyDeleteHierarchyTrashEntry(current, selectedEntry);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /** Permanently empty hierarchy Trash while preserving active nodes and
   * associations. The caller must obtain explicit user confirmation. */
  async emptySavedHierarchyTrash(expectedEntries) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) throw new Error("No saved hierarchy data is available.");
      const result = emptyHierarchyTrash(current, expectedEntries);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Save explicitly reviewed note associations with one complete-record write.
   * Existing associations are retained unless the proposal replaces that note ID.
   */
  async saveReviewedNoteHierarchyAssociations(proposal) {
    return runHierarchyMutation(() =>
      saveReviewedNoteHierarchyAssociationsAtomically(proposal)
    );
  },

  /**
   * Move one active note to a permanent-ID hierarchy node.
   * The note and hierarchy are revalidated and committed atomically.
   */
  async reassignNoteToSavedHierarchyNode({
    noteId,
    targetNodeId,
    expectedCurrentNodeId,
    expectedNoteUpdatedAt,
  }) {
    return runHierarchyMutation(() =>
      reassignNoteHierarchyAssociationAtomically({
        noteId,
        targetNodeId,
        expectedCurrentNodeId,
        expectedNoteUpdatedAt,
      })
    );
  },

  /**
   * Create a permanent-ID hierarchy node and persist the complete record.
   * An optional hierarchy snapshot prevents a stale editor from overwriting
   * changes made since it loaded the tree.
   */
  async createSavedHierarchyNode(options, expectedHierarchySnapshot) {
    return runHierarchyMutation(async () => {
      let current = await this.getHierarchyData();
      if (current == null) {
        if (options?.type !== "M" || options?.parentId != null) {
          throw new Error("The first saved hierarchy item must be a Main Category.");
        }
        current = {
          version: 1,
          hierarchy: createEmptyHierarchy(),
          trash: [],
          note_associations: { version: 1, by_note_id: {} },
        };
      }
      if (
        expectedHierarchySnapshot !== undefined &&
        (typeof expectedHierarchySnapshot !== "string" ||
          JSON.stringify(current.hierarchy) !== expectedHierarchySnapshot)
      ) {
        const staleSnapshotError = new Error(
          "The hierarchy changed before this item could be created. Review the current hierarchy and try again."
        );
        staleSnapshotError.code = "STALE_HIERARCHY_SNAPSHOT";
        throw staleSnapshotError;
      }
      const result = createHierarchyDataNode(current, options);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Rename a permanent-ID hierarchy node and refresh reviewed target paths.
   * Original reviewed paths and legacy note category paths are preserved.
   */
  async renameSavedHierarchyNode(nodeId, name, expectedHierarchySnapshot) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) {
        throw new Error("No saved hierarchy data is available.");
      }
      if (
        expectedHierarchySnapshot !== undefined &&
        (typeof expectedHierarchySnapshot !== "string" ||
          JSON.stringify(current.hierarchy) !== expectedHierarchySnapshot)
      ) {
        const staleSnapshotError = new Error(
          "The hierarchy changed before this rename could be saved. Review the current hierarchy and try again."
        );
        staleSnapshotError.code = "STALE_HIERARCHY_SNAPSHOT";
        throw staleSnapshotError;
      }
      const result = renameHierarchyDataNode(current, nodeId, name);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Persist accordion state by permanent hierarchy node ID.
   */
  async setSavedHierarchyAccordionState(nodeId, isOpen) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) {
        throw new Error("No saved hierarchy data is available.");
      }
      const result = setHierarchyDataAccordionState(current, nodeId, isOpen);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Persist pinned state by permanent hierarchy node ID.
   */
  async setSavedHierarchyPinnedState(nodeId, isPinned) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) {
        throw new Error("No saved hierarchy data is available.");
      }
      const result = setHierarchyDataPinnedState(current, nodeId, isPinned);
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Move a permanent-ID hierarchy subtree and persist the complete record.
   * The transaction preserves node IDs and reviewed note associations.
   */
  async moveSavedHierarchyNode(
    nodeId,
    newParentId,
    position,
    expectedHierarchySnapshot
  ) {
    return runHierarchyMutation(async () => {
      const current = await this.getHierarchyData();
      if (current == null) {
        throw new Error("No saved hierarchy data is available.");
      }
      if (
        expectedHierarchySnapshot !== undefined &&
        (typeof expectedHierarchySnapshot !== "string" ||
          JSON.stringify(current.hierarchy) !== expectedHierarchySnapshot)
      ) {
        const staleSnapshotError = new Error(
          "The hierarchy changed before this move could be saved. Review the current hierarchy and try again."
        );
        staleSnapshotError.code = "STALE_HIERARCHY_SNAPSHOT";
        throw staleSnapshotError;
      }
      const result = moveHierarchyDataNode(
        current,
        nodeId,
        newParentId,
        position
      );
      await persistHierarchyData(result.hierarchyData);
      return result;
    });
  },

  /**
   * Read the existing category tree without initializing default settings.

   * Audit-only method: one direct read, with no writes or default creation.
   */
  async getCategoryTreeForAudit() {
    const settings = await settingsStore.getItem('app_settings');
    return settings?.category_tree || {};
  },

  async getCategoryTree() {
    const settings = await this.getSettings();
    return settings?.category_tree || {};
  },

  /**
   * Save the global category tree to settings
   * @param {Object} tree - Category tree object
   */
  async saveCategoryTree(tree) {
    await this.saveSettings({ category_tree: tree });
  },

  /**
   * Add a category to the tree at the specified parent path
   * @param {Array<string>|null} parentPath - Path to parent (null for root)
   * @param {string} categoryName - Name of new category
   * @returns {Promise<Object>} Updated tree
   */
  async addCategoryToTree(parentPath, categoryName) {
    const tree = await this.getCategoryTree();
    
    // Navigate to parent location
    let current = tree;
    if (parentPath && parentPath.length > 0) {
      for (const segment of parentPath) {
        if (!current[segment]) {
          // Parent doesn't exist, create it
          current[segment] = {
            id: `cat-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            name: segment,
            children: {}
          };
        }
        current = current[segment].children;
      }
    }
    
    // Add new category if it doesn't exist
    if (!current[categoryName]) {
      current[categoryName] = {
        id: `cat-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: categoryName,
        children: {}
      };
    }
    
    await this.saveCategoryTree(tree);
    return tree;
  },

  /**
   * Remove a category from the tree
   * @param {Array<string>} categoryPath - Full path to category to remove
   * @returns {Promise<Object>} Updated tree
   */
  async removeCategoryFromTree(categoryPath) {
    if (!categoryPath || categoryPath.length === 0) return;
    
    const tree = await this.getCategoryTree();
    
    // Navigate to parent
    let current = tree;
    const parents = [];
    for (let i = 0; i < categoryPath.length - 1; i++) {
      const segment = categoryPath[i];
      if (!current[segment]) return tree; // Path doesn't exist
      parents.push({ obj: current, key: segment });
      current = current[segment].children;
    }
    
    // Remove the target category
    const targetName = categoryPath[categoryPath.length - 1];
    delete current[targetName];
    
    await this.saveCategoryTree(tree);
    return tree;
  },

  /**
   * Migrate existing note category_path values into global tree
   * Called once on first load after upgrade
   * @returns {Promise<void>}
   */
  async migrateCategoryTree() {
    const settings = await this.getSettings();
    if (settings?.category_tree) return; // Already migrated
    
    console.log('[StorageService] Migrating category tree from existing notes...');
    
    const notes = await this.getAllNotes();
    const tree = {};
    let pathCount = 0;
    
    // Extract all unique paths from notes
    notes.forEach(note => {
      if (!note.category_path || note.category_path.length === 0) return;
      
      let current = tree;
      note.category_path.forEach((segment, depth) => {
        const trimmed = String(segment || "").trim();
        if (!trimmed) return;
        
        if (!current[trimmed]) {
          current[trimmed] = {
            id: `cat-migrated-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            name: trimmed,
            children: {}
          };
          pathCount++;
        }
        current = current[trimmed].children;
      });
    });
    
    await this.saveCategoryTree(tree);
    console.log(`[StorageService] Migrated ${pathCount} categories from ${notes.length} notes`);
  }
};

export default StorageService;
