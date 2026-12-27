import React, { useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { RotateCcw, Trash2, AlertTriangle } from "lucide-react";

function getEntryRoot(entry) {
  if (!entry || typeof entry !== "object" || !entry.nodes ||
      typeof entry.root_id !== "string") return null;
  return entry.nodes[entry.root_id] || null;
}

function formatTrashedAt(value) {
  if (typeof value !== "string" || !value.trim()) return "Date unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function countSubtreeNodes(entry) {
  return entry?.nodes && typeof entry.nodes === "object"
    ? Object.keys(entry.nodes).length
    : 0;
}

/**
 * Dedicated view for permanent-ID hierarchy Trash.
 *
 * This component intentionally does not use the legacy note Archive/Trash
 * storage, does not permanently delete entries, and does not own persistence.
 * The parent supplies the current Trash entries and the restore callback.
 */
export default function HierarchyTrashModal({
  isOpen,
  onClose,
  trash = [],
  onRestore,
  onPermanentlyDelete,
  onEmptyTrash,
  isDark = true,
  loading = false,
  error = null,
}) {
  const [restoringIndex, setRestoringIndex] = useState(null);
  const [restoreError, setRestoreError] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);

  const entries = useMemo(
    () => Array.isArray(trash) ? trash : [],
    [trash]
  );

  const handleRestore = async (entry, index) => {
    if (typeof onRestore !== "function" || restoringIndex !== null || busy) return;

    setRestoringIndex(index);
    setRestoreError(null);
    try {
      await onRestore({
        root_id: entry?.root_id,
        trashed_at: entry?.trashed_at,
      });
    } catch (err) {
      setRestoreError(err?.message || "The hierarchy item could not be restored.");
    } finally {
      setRestoringIndex(null);
    }
  };

  const confirmDestructiveAction = async () => {
    if (!confirmation || busy) return;
    setBusy(true);
    setRestoreError(null);
    try {
      if (confirmation.kind === "empty") await onEmptyTrash?.(confirmation.entries);
      else await onPermanentlyDelete?.(confirmation.entry);
      setConfirmation(null);
    } catch (err) {
      setRestoreError(err?.message || "The hierarchy Trash action could not be completed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose?.()}>
      <DialogContent
        className={`max-h-[85vh] max-w-lg overflow-y-auto ${isDark
          ? "border-white/10 bg-[#0B1221] text-white"
          : "border-gray-200 bg-white text-gray-900"}`}
        data-testid="hierarchy-trash-modal"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-5 w-5 text-amber-400" />
            Hierarchy Trash
          </DialogTitle>
          <DialogDescription className={isDark ? "text-slate-400" : "text-gray-500"}>
            Trashed hierarchy items are kept separately from deleted notes.
            Restore returns the complete subtree and its saved note associations.
          </DialogDescription>
        </DialogHeader>

        {entries.length > 0 && typeof onEmptyTrash === "function" && (
          <Button
            type="button"
            variant="destructive"
            onClick={() => setConfirmation({
              kind: "empty",
              entries: entries.map(entry => ({
                root_id: entry?.root_id,
                trashed_at: entry?.trashed_at,
              })),
            })}
            disabled={busy || restoringIndex !== null}
            data-testid="hierarchy-trash-empty-action"
          >
            Empty Hierarchy Trash
          </Button>
        )}

        {(error || restoreError) && (
          <div
            role="alert"
            className={`flex items-start gap-2 rounded-md border p-3 text-sm ${isDark
              ? "border-red-400/30 bg-red-500/10 text-red-200"
              : "border-red-200 bg-red-50 text-red-800"}`}
            data-testid="hierarchy-trash-error"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{restoreError || error}</span>
          </div>
        )}

        {loading ? (
          <div className={`py-8 text-center text-sm ${isDark ? "text-slate-400" : "text-gray-500"}`}>
            Loading hierarchy Trash…
          </div>
        ) : entries.length === 0 ? (
          <div
            className={`py-8 text-center text-sm ${isDark ? "text-slate-500" : "text-gray-400"}`}
            data-testid="hierarchy-trash-empty"
          >
            Hierarchy Trash is empty.
          </div>
        ) : (
          <div className="space-y-2" data-testid="hierarchy-trash-list">
            {entries.map((entry, index) => {
              const root = getEntryRoot(entry);
              const nodeCount = countSubtreeNodes(entry);
              const rootId = typeof entry?.root_id === "string"
                ? entry.root_id
                : "Unknown ID";
              const restoring = restoringIndex === index;

              return (
                <section
                  key={`${rootId}-${entry?.trashed_at || index}`}
                  className={`space-y-2 rounded-lg border p-3 ${isDark
                    ? "border-white/10 bg-white/[0.04]"
                    : "border-gray-200 bg-gray-50"}`}
                  data-testid={`hierarchy-trash-entry-${index}`}
                  data-hierarchy-root-id={rootId}
                >
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-sm font-semibold ${isDark ? "text-white" : "text-gray-900"}`}>
                        {root?.name || "Unnamed hierarchy item"}
                      </div>
                      <div className={`mt-1 text-xs ${isDark ? "text-slate-400" : "text-gray-500"}`}>
                        {root?.type || "Unknown type"} · {nodeCount} item{nodeCount === 1 ? "" : "s"}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleRestore(entry, index)}
                      disabled={restoringIndex !== null || busy || typeof onRestore !== "function"}
                      data-testid={`hierarchy-trash-restore-${index}`}
                    >
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                      {restoring ? "Restoring…" : "Restore"}
                    </Button>
                    {typeof onPermanentlyDelete === "function" && (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => setConfirmation({ kind: "entry", entry: {
                          root_id: entry?.root_id,
                          trashed_at: entry?.trashed_at,
                        }, name: root?.name || "this hierarchy item" })}
                        disabled={busy || restoringIndex !== null}
                        data-testid={`hierarchy-trash-delete-${index}`}
                      >
                        Permanently delete
                      </Button>
                    )}
                  </div>

                  <div className={`space-y-0.5 break-all font-mono text-[10px] ${isDark ? "text-slate-500" : "text-gray-500"}`}>
                    <div>Root ID: {rootId}</div>
                    <div>Original parent ID: {entry?.original_parent_id ?? "Root level"}</div>
                  </div>
                  <div className={`text-[11px] ${isDark ? "text-slate-400" : "text-gray-500"}`}>
                    Trashed {formatTrashedAt(entry?.trashed_at)}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {confirmation && (
          <section
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirm permanent hierarchy deletion"
            className={`rounded-lg border p-3 ${isDark ? "border-red-400/40 bg-red-500/10" : "border-red-300 bg-red-50"}`}
            data-testid="hierarchy-trash-delete-confirmation"
          >
            <p className="text-sm font-medium">
              {confirmation.kind === "empty"
                ? `Permanently delete all ${entries.length} hierarchy Trash entries?`
                : `Permanently delete ${confirmation.name}?`}
            </p>
            <p className="mt-1 text-xs opacity-75">
              This cannot be undone. Notes are not deleted by this action.
            </p>
            <div className="mt-3 flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy}
                onClick={() => setConfirmation(null)} data-testid="hierarchy-trash-delete-cancel">
                Cancel
              </Button>
              <Button type="button" variant="destructive" disabled={busy}
                onClick={confirmDestructiveAction} data-testid="hierarchy-trash-delete-confirm">
                {busy ? "Deleting…" : "Permanently delete"}
              </Button>
            </div>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
