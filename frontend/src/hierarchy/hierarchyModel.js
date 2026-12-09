
/**
 * IRON RABBIT — HIERARCHY MODEL
 *
 * First isolated implementation of the ID-based hierarchy engine.
 *
 * IMPORTANT:
 * - Does not modify the existing storage service.
 * - Does not modify existing notes or category_path.
 * - Permanent IDs must never change when items are renamed or moved.
 * - All hierarchy changes return a new state; the caller persists it.
 *
 */
/**
 * Current parent/child rules:
 * M  -> L, SC, BR
 * SC -> L, BR
 * L  -> L, SL, SC, BR
 * SL -> M, SC, L, SL, BR
 * BR -> M, SC, L, SL, BR
 *
 * Root items: M only.
 * Branches support independent, recursively nested hierarchies.
 */


export const HIERARCHY_TYPES = Object.freeze({
  MAIN: "M",
  SUBCATEGORY: "SC",
  LEVEL: "L",
  SUBLEVEL: "SL",
  BRANCH: "BR",
});

const TYPES = new Set(Object.values(HIERARCHY_TYPES));

export class HierarchyError extends Error {
  constructor(message, code = "HIERARCHY_ERROR") {
    super(message);
    this.name = "HierarchyError";
    this.code = code;
  }
}

function makeId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

function timestamp() {
  return new Date().toISOString();
}

function cloneValue(value, seen = new WeakMap()) {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (seen.has(value)) return seen.get(value);

  const copy = Array.isArray(value) ? [] : {};
  seen.set(value, copy);

  Object.keys(value).forEach(key => {
    copy[key] = cloneValue(value[key], seen);
  });

  return copy;
}

function cloneState(state) {
  return {
    version: state.version,
    root_ids: [...state.root_ids],
    nodes: Object.fromEntries(
      Object.entries(state.nodes).map(([id, node]) => [id, cloneValue(node)])
    ),
  };
}

function getNode(state, id) {
  const node = state.nodes[id];

  if (!node) {
    throw new HierarchyError(
      `Hierarchy item not found: ${id}`,
      "NODE_NOT_FOUND"
    );
  }

  return node;
}


function allowedChildren(parentType) {
  switch (parentType) {
    case null:
      return [HIERARCHY_TYPES.MAIN];

   case "M":
  return [
    HIERARCHY_TYPES.LEVEL,
    HIERARCHY_TYPES.SUBCATEGORY,
    HIERARCHY_TYPES.BRANCH,
  ];

    case "SC":
      return [
        HIERARCHY_TYPES.LEVEL,
        HIERARCHY_TYPES.BRANCH,
      ];

  case "L":
  return [
    HIERARCHY_TYPES.LEVEL,
    HIERARCHY_TYPES.SUBLEVEL,
    HIERARCHY_TYPES.SUBCATEGORY,
    HIERARCHY_TYPES.BRANCH,
  ];

    case "SL":
      return [
        HIERARCHY_TYPES.MAIN,
        HIERARCHY_TYPES.SUBCATEGORY,
        HIERARCHY_TYPES.LEVEL,
        HIERARCHY_TYPES.SUBLEVEL,
        HIERARCHY_TYPES.BRANCH,
      ];

    case "BR":
      return [
        HIERARCHY_TYPES.MAIN,
        HIERARCHY_TYPES.SUBCATEGORY,
        HIERARCHY_TYPES.LEVEL,
        HIERARCHY_TYPES.SUBLEVEL,
        HIERARCHY_TYPES.BRANCH,
      ];

    default:
      return [];
  }
}

/**
 * Return the hierarchy item types that may be created beneath a parent.
 * A null parent represents the root. Return a fresh array so callers cannot
 * mutate the model's internal parent/child rules.
 */
export function getAllowedHierarchyChildTypes(parentType = null) {
  return [...allowedChildren(parentType)];
}


function validateParent(state, parentId, childType) {
  if (!TYPES.has(childType)) {
    throw new HierarchyError(
      `Unknown hierarchy type: ${childType}`,
      "INVALID_TYPE"
    );
  }

  if (parentId == null) {
    if (childType !== "M") {
      throw new HierarchyError(
        "Only Main Categories can be root items.",
        "INVALID_ROOT"
      );
    }
    return null;
  }

  const parent = getNode(state, parentId);

  if (!allowedChildren(parent.type).includes(childType)) {
    throw new HierarchyError(
      `${childType} cannot be created beneath ${parent.type}.`,
      "INVALID_PARENT"
    );
  }

  return parent;
}

function renumberPositions(state, ids) {
  ids.forEach((id, index) => {
    state.nodes[id].position = index;
  });
}

export function createEmptyHierarchy() {
  return {
    version: 1,
    root_ids: [],
    nodes: {},
  };
}

/**
 * Add a new hierarchy item.
 * Returns a new state and leaves the original unchanged.
 */
export function addHierarchyNode(
  state,
  { type, name, parentId = null, position, id = makeId() }
) {
  const cleanName = typeof name === "string" ? name.trim() : "";

  if (!cleanName) {
    throw new HierarchyError("An item name is required.", "EMPTY_NAME");
  }

  if (state.nodes[id]) {
    throw new HierarchyError("Duplicate permanent ID.", "DUPLICATE_ID");
  }

  const next = cloneState(state);
  const parent = validateParent(next, parentId, type);
  const siblings = parent ? parent.children_ids : next.root_ids;

  const insertAt = Number.isInteger(position)
    ? Math.max(0, Math.min(position, siblings.length))
    : siblings.length;

  const now = timestamp();

  next.nodes[id] = {
    id,
    type,
    name: cleanName,
    parent_id: parentId,
    children_ids: [],
    position: insertAt,

    accordion_open: false,
    favorite: false,
    pinned: false,

    icon: null,
    appearance: {},
    description: "",

    seo: {
      slug: null,
      canonical_url: null,
      title: null,
      description: null,
      keywords: [],
    },

    ecommerce: {
      enabled: false,
      sku: null,
      product_id: null,
      attributes: {},
    },

    created_at: now,
    updated_at: now,
  };

  siblings.splice(insertAt, 0, id);
  renumberPositions(next, siblings);

  return next;
}

/**
 * Insert a Subcategory beneath a selected Level and move that Level's
 * direct Level children beneath the new Subcategory.
 *
 * Existing Branches and Subcategories remain direct children of the
 * selected Level. Reparented Levels retain their permanent IDs and all
 * descendants; only their immediate parent changes. The operation is
 * immutable: the supplied state is never modified.
 */
export function insertSubcategoryAfter(
  state,
  selectedLevelId,
  { name, id = makeId() } = {}
) {
  const selectedLevel = getNode(state, selectedLevelId);

  if (selectedLevel.type !== HIERARCHY_TYPES.LEVEL) {
    throw new HierarchyError(
      "A Subcategory can only be inserted beneath a Level.",
      "INVALID_INSERTION_PARENT"
    );
  }

  // Create the Subcategory first so all validation and duplicate-ID checks
  // happen before any reparenting is performed.
  const next = addHierarchyNode(state, {
    type: HIERARCHY_TYPES.SUBCATEGORY,
    name,
    parentId: selectedLevelId,
    position: 0,
    id,
  });

  const nextSelectedLevel = next.nodes[selectedLevelId];
  const subcategory = next.nodes[id];

  // Move only direct Level children. Branches and existing Subcategories
  // stay attached to the selected Level in their original relative order.
  const levelChildIds = nextSelectedLevel.children_ids.filter(childId =>
    next.nodes[childId]?.type === HIERARCHY_TYPES.LEVEL
  );

  nextSelectedLevel.children_ids =
    nextSelectedLevel.children_ids.filter(childId =>
      next.nodes[childId]?.type !== HIERARCHY_TYPES.LEVEL
    );

  levelChildIds.forEach(childId => {
    const child = next.nodes[childId];
    child.parent_id = id;
    child.position = subcategory.children_ids.length;
    child.updated_at = timestamp();
    subcategory.children_ids.push(childId);
  });

  renumberPositions(next, nextSelectedLevel.children_ids);

  return next;
}

/**
 * Insert a Branch immediately after a selected Level.
 *
 * The new Branch becomes a direct child of the selected Level and is
 * placed before its existing children. Existing Levels, Subcategories,
 * Branches, descendants, parent relationships, and IDs are preserved.
 *
 * The Branch may subsequently contain its own independent hierarchy.
 * The operation is immutable: the supplied state is never modified.
 */
export function insertBranchAfter(
  state,
  selectedLevelId,
  { name, id = makeId() } = {}
) {
  const selectedLevel = getNode(state, selectedLevelId);

  if (selectedLevel.type !== HIERARCHY_TYPES.LEVEL) {
    throw new HierarchyError(
      "A Branch can only be inserted beneath a Level.",
      "INVALID_INSERTION_PARENT"
    );
  }

  return addHierarchyNode(state, {
    type: HIERARCHY_TYPES.BRANCH,
    name,
    parentId: selectedLevelId,
    position: 0,
    id,
  });
}

/**
 * Rename or update optional attributes.
 * Permanent ID and item type cannot be changed here.
 */
export function updateHierarchyNode(state, id, changes) {
  const current = getNode(state, id);
  const next = cloneState(state);
  const node = next.nodes[id];

  if ("id" in changes && changes.id !== id) {
    throw new HierarchyError(
      "Permanent IDs cannot be changed.",
      "IMMUTABLE_ID"
    );
  }

  if ("type" in changes && changes.type !== current.type) {
    throw new HierarchyError(
      "Changing item type requires a migration.",
      "IMMUTABLE_TYPE"
    );
  }

  if ("name" in changes) {
    const name = String(changes.name || "").trim();

    if (!name) {
      throw new HierarchyError("An item name is required.", "EMPTY_NAME");
    }

    node.name = name;
  }

  const fields = [
    "accordion_open",
    "favorite",
    "pinned",
    "icon",
    "appearance",
    "description",
    "seo",
    "ecommerce",
  ];

  fields.forEach(field => {
    if (field in changes) {
      const value = changes[field];

      if (["appearance", "seo", "ecommerce"].includes(field)) {
        node[field] = { ...node[field], ...cloneValue(value) };
      } else {
        node[field] = value;
      }
    }
  });

  node.updated_at = timestamp();
  return next;
}

/**
 * Move an item while preserving its ID and all descendants.
 */
export function moveHierarchyNode(state, id, newParentId, position) {
  const moving = getNode(state, id);

  validateParent(state, newParentId, moving.type);

  // Confirm the existing parent references this item exactly once.
  const oldParent = moving.parent_id == null
    ? null
    : getNode(state, moving.parent_id);
  const oldSiblings = oldParent ? oldParent.children_ids : state.root_ids;

  if (!Array.isArray(oldSiblings) ||
      oldSiblings.filter(siblingId => siblingId === id).length !== 1) {
    throw new HierarchyError(
      "The current parent does not reference this item exactly once.",
      "BROKEN_PARENT_REFERENCE"
    );
  }

  // Walk and validate the entire proposed ancestry before making changes.
  const visited = new Set();
  let cursor = newParentId;

  while (cursor != null) {
    if (cursor === id) {
      throw new HierarchyError(
        "An item cannot be moved beneath itself or its descendants.",
        "HIERARCHY_CYCLE"
      );
    }

    if (visited.has(cursor)) {
      throw new HierarchyError(
        "The proposed parent chain contains a cycle.",
        "HIERARCHY_CYCLE"
      );
    }
    visited.add(cursor);

    const current = state.nodes[cursor];
    if (!current) {
      throw new HierarchyError(
        `Proposed parent chain references a missing item: ${cursor}`,
        "BROKEN_PARENT_CHAIN"
      );
    }

    const parentId = current.parent_id;
    const siblings = parentId == null
      ? state.root_ids
      : state.nodes[parentId]?.children_ids;

    if (!Array.isArray(siblings) ||
        siblings.filter(siblingId => siblingId === cursor).length !== 1) {
      throw new HierarchyError(
        "The proposed parent chain contains a broken parent reference.",
        "BROKEN_PARENT_CHAIN"
      );
    }

    cursor = parentId;
  }

  const next = cloneState(state);
  const node = next.nodes[id];

  const nextOldParent = node.parent_id == null
    ? null
    : getNode(next, node.parent_id);
  const nextOldSiblings = nextOldParent
    ? nextOldParent.children_ids
    : next.root_ids;

  nextOldSiblings.splice(nextOldSiblings.indexOf(id), 1);

  const newParent = newParentId == null
    ? null
    : getNode(next, newParentId);
  const newSiblings = newParent ? newParent.children_ids : next.root_ids;

  const insertAt = Number.isInteger(position)
    ? Math.max(0, Math.min(position, newSiblings.length))
    : newSiblings.length;

  node.parent_id = newParentId;
  node.updated_at = timestamp();
  newSiblings.splice(insertAt, 0, id);

  renumberPositions(next, nextOldSiblings);
  if (newSiblings !== nextOldSiblings) {
    renumberPositions(next, newSiblings);
  }

  return next;
}


/**
 * Move a complete hierarchy subtree into a caller-managed Trash entry.
 *
 * The active hierarchy loses the selected node and its descendants, but
 * every node is preserved in the returned entry with its permanent ID,
 * parent relationship, child order, and metadata. This function does not
 * permanently delete anything and does not mutate the supplied state.
 *
 * The caller must persist both the returned state and trashEntry together.
 */
export function trashHierarchyNode(state, id) {
  const validation = validateHierarchy(state);
  if (!validation.valid) {
    throw new HierarchyError(
      `Cannot trash from an invalid hierarchy: ${validation.errors.join("; ")}`,
      "INVALID_HIERARCHY"
    );
  }

  const root = getNode(state, id);
  const originalParentId = root.parent_id ?? null;
  const originalSiblings = originalParentId == null
    ? state.root_ids
    : getNode(state, originalParentId).children_ids;
  const originalPosition = originalSiblings.indexOf(id);

  if (originalPosition < 0 ||
      originalSiblings.filter(siblingId => siblingId === id).length !== 1) {
    throw new HierarchyError(
      "The current parent does not reference this item exactly once.",
      "BROKEN_PARENT_REFERENCE"
    );
  }

  const subtreeIds = [];
  const visiting = new Set();
  const visited = new Set();

  const collect = nodeId => {
    if (visiting.has(nodeId) || visited.has(nodeId)) {
      throw new HierarchyError(
        "The selected subtree contains a cycle or repeated child.",
        "INVALID_SUBTREE"
      );
    }
    const node = state.nodes[nodeId];
    if (!node) {
      throw new HierarchyError(
        `The selected subtree references a missing item: ${nodeId}`,
        "INVALID_SUBTREE"
      );
    }

    visiting.add(nodeId);
    visited.add(nodeId);
    subtreeIds.push(nodeId);
    for (const childId of node.children_ids) collect(childId);
    visiting.delete(nodeId);
  };

  collect(id);

  const nodes = {};
  for (const nodeId of subtreeIds) {
    nodes[nodeId] = JSON.parse(JSON.stringify(state.nodes[nodeId]));
  }

  const next = cloneState(state);
  const nextSiblings = originalParentId == null
    ? next.root_ids
    : getNode(next, originalParentId).children_ids;
  nextSiblings.splice(nextSiblings.indexOf(id), 1);
  renumberPositions(next, nextSiblings);
  for (const nodeId of subtreeIds) delete next.nodes[nodeId];

  return {
    state: next,
    trashEntry: {
      root_id: id,
      original_parent_id: originalParentId,
      original_position: originalPosition,
      nodes,
      trashed_at: timestamp(),
    },
  };
}

/**
 * Restore a previously trashed subtree to its original parent and position.
 * Restoration is rejected if IDs now collide or the original parent no
 * longer exists / cannot contain the subtree root. No partial restore occurs.
 */
export function restoreHierarchyNode(state, trashEntry) {
  if (!trashEntry || typeof trashEntry !== "object" ||
      !trashEntry.nodes || typeof trashEntry.nodes !== "object" ||
      Array.isArray(trashEntry.nodes)) {
    throw new HierarchyError("Invalid hierarchy Trash entry.", "INVALID_TRASH_ENTRY");
  }

  const validation = validateHierarchy(state);
  if (!validation.valid) {
    throw new HierarchyError(
      `Cannot restore into an invalid hierarchy: ${validation.errors.join("; ")}`,
      "INVALID_HIERARCHY"
    );
  }

  const { root_id: rootId, original_parent_id: parentId } = trashEntry;
  const restoredNodes = trashEntry.nodes;
  const root = restoredNodes[rootId];

  if (!root || root.id !== rootId) {
    throw new HierarchyError("Trash entry is missing its root item.", "INVALID_TRASH_ENTRY");
  }

  for (const [nodeId, node] of Object.entries(restoredNodes)) {
    if (!node || node.id !== nodeId || state.nodes[nodeId]) {
      throw new HierarchyError(
        `Cannot restore hierarchy item because its ID is invalid or already in use: ${nodeId}`,
        "RESTORE_ID_CONFLICT"
      );
    }
  }

  if ((root.parent_id ?? null) !== parentId) {
    throw new HierarchyError(
      "Trash entry parent information does not match its root item.",
      "INVALID_TRASH_ENTRY"
    );
  }

  if (parentId == null) {
    if (root.type !== HIERARCHY_TYPES.MAIN) {
      throw new HierarchyError("Only Main Categories can be restored at the root.", "INVALID_ROOT");
    }
  } else {
    validateParent(state, parentId, root.type);
  }

  const next = cloneState(state);
  for (const [nodeId, node] of Object.entries(restoredNodes)) {
    next.nodes[nodeId] = JSON.parse(JSON.stringify(node));
  }

  const siblings = parentId == null
    ? next.root_ids
    : getNode(next, parentId).children_ids;
  const requestedPosition = Number.isInteger(trashEntry.original_position)
    ? trashEntry.original_position
    : siblings.length;
  const insertAt = Math.max(0, Math.min(requestedPosition, siblings.length));
  siblings.splice(insertAt, 0, rootId);
  renumberPositions(next, siblings);

  const restoredValidation = validateHierarchy(next);
  if (!restoredValidation.valid) {
    throw new HierarchyError(
      `Restored subtree failed validation: ${restoredValidation.errors.join("; ")}`,
      "INVALID_RESTORED_SUBTREE"
    );
  }

  return next;
}

/**
 * Restore an archived hierarchy subtree into a safe temporary path.
 *
 * Unlike restoreHierarchyNode(), this does not depend on the former parent.
 * The archived root keeps its permanent ID; temporary scaffolding receives
 * new IDs. Only the archived root is given a "-Restore" display name, while
 * its original name is retained in restore_metadata for the name selector.
 *
 * Supported archived roots:
 * M  -> M-Restore
 * SC -> M-Restore / SC-Restore
 * L  -> M-Restore / SC-Restore / L1-Restore
 * SL -> M-Restore / SC-Restore / L1-Restore / SL1-Restore
 * BR -> M-Restore / BR-Restore
 *
 * The operation is immutable and validates the complete result before return.
 */
export function restoreArchivedHierarchy(state, archiveEntry, options = {}) {
  const validation = validateHierarchy(state);
  if (!validation.valid) {
    throw new HierarchyError(
      `Cannot restore into an invalid hierarchy: ${validation.errors.join("; ")}`,
      "INVALID_HIERARCHY"
    );
  }

  if (!archiveEntry || typeof archiveEntry !== "object" ||
      !archiveEntry.nodes || typeof archiveEntry.nodes !== "object" ||
      Array.isArray(archiveEntry.nodes)) {
    throw new HierarchyError("Invalid archived hierarchy entry.", "INVALID_ARCHIVE_ENTRY");
  }

  const rootId = archiveEntry.root_id;
  const archivedNodes = archiveEntry.nodes;
  const archivedRoot = archivedNodes[rootId];

  if (!archivedRoot || archivedRoot.id !== rootId) {
    throw new HierarchyError("Archive entry is missing its root item.", "INVALID_ARCHIVE_ENTRY");
  }

  if ((archivedRoot.parent_id ?? null) !== (archiveEntry.original_parent_id ?? null)) {
    throw new HierarchyError("Archive parent metadata does not match the archived root.", "INVALID_ARCHIVE_ENTRY");
  }

  for (const [nodeId, node] of Object.entries(archivedNodes)) {
    if (!node || node.id !== nodeId || state.nodes[nodeId]) {
      throw new HierarchyError(
        `Cannot restore archived hierarchy item because its ID is invalid or already in use: ${nodeId}`,
        "RESTORE_ID_CONFLICT"
      );
    }
  }

  const rootType = archivedRoot.type;
  if (![HIERARCHY_TYPES.MAIN, HIERARCHY_TYPES.SUBCATEGORY,
        HIERARCHY_TYPES.LEVEL, HIERARCHY_TYPES.SUBLEVEL,
        HIERARCHY_TYPES.BRANCH].includes(rootType)) {
    throw new HierarchyError("Unsupported archived hierarchy root type.", "INVALID_ARCHIVE_ROOT");
  }

  const next = cloneState(state);
  const createdContainerIds = [];
  let idCounter = 0;
  const idFactory = typeof options.idFactory === "function"
    ? options.idFactory
    : () => `restore-${Date.now()}-${++idCounter}`;

  const createContainer = (type, name, parentId = null) => {
    const id = idFactory();
    if (typeof id !== "string" || !id.trim() || next.nodes[id] || archivedNodes[id]) {
      throw new HierarchyError("Restoration container ID is invalid or already in use.", "RESTORE_ID_CONFLICT");
    }
    const updated = addHierarchyNode(next, { type, name, parentId, id });
    next.root_ids = updated.root_ids;
    next.nodes = updated.nodes;
    createdContainerIds.push(id);
    return id;
  };

  let restoreParentId = null;
  if (rootType === HIERARCHY_TYPES.SUBCATEGORY ||
      rootType === HIERARCHY_TYPES.LEVEL ||
      rootType === HIERARCHY_TYPES.SUBLEVEL ||
      rootType === HIERARCHY_TYPES.BRANCH) {
    restoreParentId = createContainer(HIERARCHY_TYPES.MAIN, "M-Restore");
  }

  if (rootType === HIERARCHY_TYPES.LEVEL ||
      rootType === HIERARCHY_TYPES.SUBLEVEL) {
    restoreParentId = createContainer(HIERARCHY_TYPES.SUBCATEGORY, "SC-Restore", restoreParentId);
  }

  if (rootType === HIERARCHY_TYPES.SUBLEVEL) {
    restoreParentId = createContainer(HIERARCHY_TYPES.LEVEL, "L1-Restore", restoreParentId);
  }

  for (const [nodeId, node] of Object.entries(archivedNodes)) {
    next.nodes[nodeId] = JSON.parse(JSON.stringify(node));
  }

  const restoredRoot = next.nodes[rootId];
  const originalName = restoredRoot.name;
  restoredRoot.parent_id = restoreParentId;
  restoredRoot.name = rootType === HIERARCHY_TYPES.LEVEL
    ? "L1-Restore"
    : rootType === HIERARCHY_TYPES.SUBLEVEL
      ? "SL1-Restore"
      : `${rootType}-Restore`;
  restoredRoot.restore_metadata = {
    ...(restoredRoot.restore_metadata || {}),
    original_name: originalName,
    archived_at: archiveEntry.trashed_at || null,
    restored_at: timestamp(),
  };
  restoredRoot.updated_at = timestamp();

  const siblings = restoreParentId == null
    ? next.root_ids
    : getNode(next, restoreParentId).children_ids;
  restoredRoot.position = siblings.length;
  siblings.push(rootId);
  renumberPositions(next, siblings);

  const restoredValidation = validateHierarchy(next);
  if (!restoredValidation.valid) {
    throw new HierarchyError(
      `Archived hierarchy restoration failed validation: ${restoredValidation.errors.join("; ")}`,
      "INVALID_RESTORED_SUBTREE"
    );
  }

  return {
    state: next,
    restored_root_id: createdContainerIds[0] || rootId,
    created_container_ids: createdContainerIds,
  };
}

export function getHierarchyNode(state, id) {
  const node = state.nodes[id];
  return node ? cloneValue(node) : null;
}

export function getHierarchyChildren(state, parentId = null) {
  const ids = parentId == null
    ? state.root_ids
    : getNode(state, parentId).children_ids;

  return ids.map(id => cloneValue(state.nodes[id]));
}

/**
 * Calculate a display label.
 * Display labels are derived; they are never permanent IDs or names.
 */
export function getHierarchyDisplayLabel(state, id) {
  const node = getNode(state, id);

  if (node.type === "M" || node.type === "SC" || node.type === "BR") {
    return node.type;
  }

  const parent = node.parent_id == null
    ? null
    : getNode(state, node.parent_id);

  const siblings = parent
    ? parent.children_ids
    : state.root_ids;

  const sameTypeIndex = siblings
    .slice(0, siblings.indexOf(id))
    .filter(siblingId => state.nodes[siblingId].type === node.type)
    .length;

  if (node.type === "SL") {
    return `SL${sameTypeIndex + 1}`;
  }

  if (node.type === "L") {
    // Level labels describe depth, not sibling order. Every Level directly
    // beneath an M, SC, or BR starts its own sequence at L1.
    if (parent?.type === "M" || parent?.type === "SC" || parent?.type === "BR") {
      return "L1";
    }

    const parentLabel = parent
      ? getHierarchyDisplayLabel(state, parent.id)
      : "";

    const match = /^L(\d+)$/.exec(parentLabel);

    return match
      ? `L${Number(match[1]) + 1}`
      : "L1";
  }

  return node.type;
}

/**
 * Validate the complete hierarchy without throwing on malformed input.
 * Checks IDs, root/child references, parent consistency, allowed types,
 * duplicate references, and cycles. This function is read-only.
 */
export function validateHierarchy(state) {
  const errors = [];

  if (!state || typeof state !== "object") {
    return { valid: false, errors: ["Invalid hierarchy state."] };
  }

  if (!Array.isArray(state.root_ids)) {
    errors.push("Root IDs must be an array.");
  }

  if (!state.nodes || typeof state.nodes !== "object" || Array.isArray(state.nodes)) {
    errors.push("Hierarchy nodes must be an object.");
    return { valid: false, errors };
  }

  const hasNode = id => Object.prototype.hasOwnProperty.call(state.nodes, id);
  const rootIds = Array.isArray(state.root_ids) ? state.root_ids : [];
  const rootSeen = new Set();

  for (const rootId of rootIds) {
    if (rootSeen.has(rootId)) {
      errors.push(`Duplicate root reference: ${rootId}`);
    }
    rootSeen.add(rootId);

    const root = hasNode(rootId) ? state.nodes[rootId] : null;
    if (!root) {
      errors.push(`Missing root: ${rootId}`);
    } else if (root.parent_id != null) {
      errors.push(`Root has a parent: ${rootId}`);
    } else if (root.type !== HIERARCHY_TYPES.MAIN) {
      errors.push(`Invalid root type: ${rootId}`);
    }
  }

  for (const [id, node] of Object.entries(state.nodes)) {
    if (typeof id !== "string" || !id.trim()) {
      errors.push("Hierarchy node IDs must be non-empty strings.");
    }

    if (!node || typeof node !== "object" || Array.isArray(node)) {
      errors.push(`Malformed node: ${id}`);
      continue;
    }

    if (typeof node.id !== "string" || !node.id.trim()) {
      errors.push(`Invalid permanent node ID: ${id}`);
    }

    if (id !== node.id) {
      errors.push(`Node ID mismatch: ${id}`);
    }

    if (!TYPES.has(node.type)) {
      errors.push(`Invalid node type: ${id}`);
    }

    if (!Array.isArray(node.children_ids)) {
      errors.push(`Malformed child collection: ${id}`);
    } else {
      const childSeen = new Set();

      for (const childId of node.children_ids) {
        if (childSeen.has(childId)) {
          errors.push(`Duplicate child reference: ${childId} in ${id}`);
          continue;
        }
        childSeen.add(childId);

        const child = hasNode(childId) ? state.nodes[childId] : null;
        if (!child) {
          errors.push(`Missing child: ${childId}`);
          continue;
        }

        if (child.parent_id !== id) {
          errors.push(`Parent mismatch: ${childId}`);
        }

        if (TYPES.has(node.type) && !allowedChildren(node.type).includes(child.type)) {
          errors.push(`Invalid child type: ${childId}`);
        }
      }
    }

    if (node.parent_id != null) {
      const parent = hasNode(node.parent_id) ? state.nodes[node.parent_id] : null;

      if (!parent) {
        errors.push(`Missing parent: ${id}`);
      } else if (!Array.isArray(parent.children_ids) || !parent.children_ids.includes(id)) {
        errors.push(`Parent does not reference child: ${id}`);
      }
    } else if (!rootSeen.has(id)) {
      errors.push(`Orphan root: ${id}`);
    }
  }

  // Walk parent pointers independently of child arrays so malformed or
  // incomplete child references cannot conceal a circular relationship.
  const completed = new Set();
  for (const startId of Object.keys(state.nodes)) {
    if (completed.has(startId)) continue;

    const path = new Set();
    let cursor = startId;

    while (cursor != null && hasNode(cursor) && !completed.has(cursor)) {
      if (path.has(cursor)) {
        errors.push(`Circular parent relationship detected at: ${cursor}`);
        break;
      }
      path.add(cursor);
      const currentNode = state.nodes[cursor];
      if (!currentNode || typeof currentNode !== "object" || Array.isArray(currentNode)) {
        break;
      }
      cursor = currentNode.parent_id ?? null;
    }

    path.forEach(id => completed.add(id));
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
