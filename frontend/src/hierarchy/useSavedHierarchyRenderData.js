import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import StorageService from "../storage/storageService";
import { loadHierarchyRenderData } from "./hierarchyDataLoader";
import { buildNoteHierarchyRenderData } from "./noteHierarchyRenderAdapter";

/**
 * Loads the saved ID-based hierarchy into isolated React state.
 *
 * This hook does not connect to or replace legacy category state.
 * Its only storage operation is getHierarchyData(), through the
 * read-only hierarchy data loader.
 *
 * @param {object} storage Storage adapter; defaults to StorageService.
 * @param {Array<object>} notes Existing application notes; defaults to an empty array.
 * @returns {{
 *   hierarchyData: object|null,
 *   renderTree: object[],
 *   trash: object[],
 *   noteAssociations: object|null,
 *   noteRenderData: object,
 *   loading: boolean,
 *   error: string|null,
 *   reload: Function,
 *   setAccordionOpen: Function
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
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      setHierarchyData(null);
      setRenderTree([]);
      setTrash([]);
      setNoteAssociations(null);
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
    trash,
    noteAssociations,
    noteRenderData,
    loading,
    error,
    reload,
    setAccordionOpen,
  };
}

export default useSavedHierarchyRenderData;
