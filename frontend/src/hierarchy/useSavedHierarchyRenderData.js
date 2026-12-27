import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import StorageService from "../storage/storageService";
import { loadHierarchyRenderData } from "./hierarchyDataLoader";
import { buildNoteHierarchyRenderData } from "./noteHierarchyRenderAdapter";
import { buildPinnedHierarchyShortcuts } from "./pinnedHierarchyShortcuts";

/**
 * Loads the saved ID-based hierarchy into isolated React state.
 *
 * This hook does not connect to or replace legacy category state.
 * Initial loading and reloads use the read-only data loader. Explicit
 * hierarchy actions call dedicated permanent-ID storage methods.
 *
 * @param {object} storage Storage adapter; defaults to StorageService.
 * @param {Array<object>} notes Existing application notes; defaults to an empty array.
 * @returns {{
 *   hierarchyData: object|null,
 *   renderTree: object[],
 *   pinnedShortcuts: object[],
 *   trash: object[],
 *   noteAssociations: object|null,
 *   noteRenderData: object,
 *   loading: boolean,
 *   error: string|null,
 *   reload: Function,
 *   setAccordionOpen: Function,
 *   setPinned: Function,
 *   moveNode: Function,
 *   createNode: Function,
 *   renameNode: Function,
 *   trashNode: Function,
 *   restoreTrashEntry: Function,
 *   saveReviewedAssociations: Function
 * }}
 */
export function useSavedHierarchyRenderData(storage = StorageService, notes = []) {
  const [hierarchyData, setHierarchyData] = useState(null);
  const [renderTree, setRenderTree] = useState([]);
  const [trash, setTrash] = useState([]);
  const [noteAssociations, setNoteAssociations] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const mountedRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (mountedRef.current) {
      setLoading(true);
      setError(null);
    }

    try {
      const result = await loadHierarchyRenderData(storage);
      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      setHierarchyData(result.hierarchyData);
      setRenderTree(result.renderTree);
      setTrash(result.trash);
      setNoteAssociations(result.noteAssociations ?? null);
      hasLoadedRef.current = true;
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      if (!hasLoadedRef.current) {
        setHierarchyData(null);
        setRenderTree([]);
        setTrash([]);
        setNoteAssociations(null);
      }
      setError(err?.message || String(err));
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [storage]);

  const setAccordionOpen = useCallback(async (nodeId, isOpen) => {
    if (typeof storage.setSavedHierarchyAccordionState !== "function") {
      throw new Error("Accordion persistence is not available.");
    }

    const result = await storage.setSavedHierarchyAccordionState(nodeId, isOpen);
    await reload();
    return result;
  }, [storage, reload]);

  const setPinned = useCallback(async (nodeId, isPinned) => {
    if (typeof storage.setSavedHierarchyPinnedState !== "function") {
      throw new Error("Permanent-ID hierarchy pin storage is not available.");
    }

    const result = await storage.setSavedHierarchyPinnedState(nodeId, isPinned);
    await reload();
    return result;
  }, [storage, reload]);

  const createNode = useCallback(async (options, expectedHierarchySnapshot) => {
    if (typeof storage.createSavedHierarchyNode !== "function") {
      throw new Error("Permanent-ID hierarchy creation is not available.");
    }

    const result = await storage.createSavedHierarchyNode(
      options,
      expectedHierarchySnapshot
    );
    await reload();
    return result;
  }, [storage, reload]);

  const renameNode = useCallback(async (
    nodeId,
    name,
    expectedHierarchySnapshot
  ) => {
    if (typeof storage.renameSavedHierarchyNode !== "function") {
      throw new Error("Permanent-ID hierarchy rename is not available.");
    }

    const result = await storage.renameSavedHierarchyNode(
      nodeId,
      name,
      expectedHierarchySnapshot
    );
    await reload();
    return result;
  }, [storage, reload]);

  const moveNode = useCallback(async (
    nodeId,
    newParentId,
    position,
    expectedHierarchySnapshot
  ) => {
    if (typeof storage.moveSavedHierarchyNode !== "function") {
      throw new Error("Permanent-ID hierarchy movement is not available.");
    }

    const result = await storage.moveSavedHierarchyNode(
      nodeId,
      newParentId,
      position,
      expectedHierarchySnapshot
    );
    await reload();
    return result;
  }, [storage, reload]);

  const trashNode = useCallback(async (nodeId) => {
    if (typeof storage.trashSavedHierarchyNode !== "function") {
      throw new Error("Permanent-ID hierarchy Trash is not available.");
    }

    const result = await storage.trashSavedHierarchyNode(nodeId);
    await reload();
    return result;
  }, [storage, reload]);

  const restoreTrashEntry = useCallback(async (selectedEntry) => {
    if (typeof storage.restoreSavedHierarchyTrashEntry !== "function") {
      throw new Error("Permanent-ID hierarchy Undo is not available.");
    }

    const result = await storage.restoreSavedHierarchyTrashEntry(selectedEntry);
    await reload();
    return result;
  }, [storage, reload]);

  const permanentlyDeleteTrashEntry = useCallback(async (selectedEntry) => {
    if (typeof storage.permanentlyDeleteSavedHierarchyTrashEntry !== "function") {
      throw new Error("Permanent hierarchy Trash deletion is not available.");
    }
    const result = await storage.permanentlyDeleteSavedHierarchyTrashEntry(selectedEntry);
    await reload();
    return result;
  }, [storage, reload]);

  const emptyTrash = useCallback(async (expectedEntries) => {
    if (typeof storage.emptySavedHierarchyTrash !== "function") {
      throw new Error("Emptying hierarchy Trash is not available.");
    }
    const result = await storage.emptySavedHierarchyTrash(expectedEntries);
    await reload();
    return result;
  }, [storage, reload]);

  const saveReviewedAssociations = useCallback(async (proposal) => {
    if (typeof storage.saveReviewedNoteHierarchyAssociations !== "function") {
      throw new Error("Reviewed note association storage is not available.");
    }

    const result = await storage.saveReviewedNoteHierarchyAssociations(proposal);
    await reload();
    return result;
  }, [storage, reload]);

  const reassignNote = useCallback(async (
    noteId,
    targetNodeId,
    expectedCurrentNodeId,
    expectedNoteUpdatedAt
  ) => {
    if (typeof storage.reassignNoteToSavedHierarchyNode !== "function") {
      throw new Error("Permanent-ID note reassignment storage is not available.");
    }

    const result = await storage.reassignNoteToSavedHierarchyNode({
      noteId,
      targetNodeId,
      expectedCurrentNodeId,
      expectedNoteUpdatedAt,
    });
    if (result?.changed) await reload();
    return result;
  }, [storage, reload]);

  const pinnedShortcuts = useMemo(
    () => buildPinnedHierarchyShortcuts(renderTree),
    [renderTree]
  );

  const noteRenderData = useMemo(
    () => buildNoteHierarchyRenderData(notes, hierarchyData),
    [notes, hierarchyData]
  );

  useEffect(() => {
    mountedRef.current = true;
    reload();

    const handleHierarchyDataChanged = () => {
      reload();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("ir:hierarchy-data-changed", handleHierarchyDataChanged);
    }

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("ir:hierarchy-data-changed", handleHierarchyDataChanged);
      }
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, [reload]);

  return {
    hierarchyData,
    renderTree,
    pinnedShortcuts,
    trash,
    noteAssociations,
    noteRenderData,
    loading,
    error,
    reload,
    setAccordionOpen,
    setPinned,
    moveNode,
    createNode,
    renameNode,
    trashNode,
    restoreTrashEntry,
    permanentlyDeleteTrashEntry,
    emptyTrash,
    saveReviewedAssociations,
    reassignNote,
  };
}

export default useSavedHierarchyRenderData;
