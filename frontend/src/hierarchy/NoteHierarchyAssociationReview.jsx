import React, { useMemo, useState } from "react";
import { buildNoteHierarchyAssociationReview } from "./noteHierarchyAssociationReview";

const HIERARCHY_TYPE_OPTIONS = [
  { value: "M", label: "Main Category (M)" },
  { value: "SC", label: "Subcategory (SC)" },
  { value: "L", label: "Level (L)" },
  { value: "SL", label: "Sublevel (SL)" },
  { value: "BR", label: "Branch (BR)" },
];

function selectionFor(reviewSelections, legacyNodeId) {
  return reviewSelections[legacyNodeId] || {
    target_hierarchy_node_id: "",
    approved_type: "",
  };
}

/**
 * Explicit, isolated reviewer interface. Nothing is saved until the reviewer
 * chooses a permanent target, approves its type, and presses Save reviewed links.
 */
export default function NoteHierarchyAssociationReview({
  notes = [],
  legacyTree = {},
  hierarchyData,
  onSave,
  isDark = true,
}) {
  const [reviewSelections, setReviewSelections] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [savedMessage, setSavedMessage] = useState(null);

  const session = useMemo(
    () => buildNoteHierarchyAssociationReview({
      notes,
      legacyTree,
      hierarchyData,
      reviewedNodeIdMap: reviewSelections,
    }),
    [notes, legacyTree, hierarchyData, reviewSelections]
  );

  const updateSelection = (legacyNodeId, field, value) => {
    setReviewSelections(current => ({
      ...current,
      [legacyNodeId]: {
        ...selectionFor(current, legacyNodeId),
        [field]: value,
      },
    }));
    setError(null);
    setSavedMessage(null);
  };

  const handleSave = async () => {
    if (saving || session.proposal.proposed_link_count === 0) return;
    if (typeof onSave !== "function") {
      setError("Association saving is not available.");
      return;
    }

    setSaving(true);
    setError(null);
    setSavedMessage(null);
    try {
      const result = await onSave(session.proposal);
      setSavedMessage(
        `Saved ${result?.savedNoteIds?.length ?? session.proposal.proposed_link_count} reviewed note association(s).`
      );
      setReviewSelections({});
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const proposedRows = session.proposal.results.filter(
    row => row.association_status === "PERMANENT_ID_LINK_PROPOSED"
  );
  const proposedIdCounts = proposedRows.reduce((counts, row) => {
    const noteId = row.note_id;
    if (typeof noteId === "string" && noteId.trim()) {
      counts[noteId] = (counts[noteId] || 0) + 1;
    }
    return counts;
  }, {});
  const duplicateProposedNoteIds = Object.keys(proposedIdCounts)
    .filter(noteId => proposedIdCounts[noteId] > 1);
  const duplicateProposedNoteCount = duplicateProposedNoteIds.reduce(
    (count, noteId) => count + proposedIdCounts[noteId],
    0
  );
  const missingProposedNoteIdCount = proposedRows.filter(
    row => typeof row.note_id !== "string" || !row.note_id.trim()
  ).length;
  const hasUnsafeProposedNoteIds =
    duplicateProposedNoteIds.length > 0 || missingProposedNoteIdCount > 0;
  const blockedProposedNoteCount =
    duplicateProposedNoteCount + missingProposedNoteIdCount;

  const targetLabel = target => `${(target.path || [target.name]).join(" / ")} — ${target.type} [${target.id}]`;

  return (
    <section
      aria-label="Review note hierarchy associations"
      className={`mt-4 rounded-lg border p-3 ${isDark ? "border-white/15 bg-white/[0.03] text-slate-100" : "border-gray-200 bg-white text-gray-900"}`}
      data-testid="note-hierarchy-association-review"
    >
      <h3 className="text-sm font-semibold">Review note category links</h3>
      <p className="mt-1 text-xs opacity-75">
        Match each legacy category to a permanent hierarchy item. Both the target and its type require your explicit approval. Notes and their existing category paths are never changed.
      </p>

      {!session.proposal.hierarchy_valid && (
        <p role="alert" className="mt-3 text-sm">
          The saved permanent hierarchy is not valid. No associations can be reviewed or saved.
        </p>
      )}

      {session.reviewableLegacyNodes.length === 0 ? (
        <p className="mt-3 text-sm opacity-75">
          No legacy category nodes are currently eligible for review. Missing, malformed, or duplicate legacy IDs are kept unresolved.
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {session.reviewableLegacyNodes.map(node => {
            const selection = selectionFor(reviewSelections, node.legacy_node_id);
            const proposalRows = session.proposal.results.filter(
              row => row.legacy_node_id === node.legacy_node_id
            );
            const status = proposalRows.find(
              row => row.association_status !== "UNCATEGORIZED"
            )?.association_status || "NO_NOTES";
            const statusText = {
              PERMANENT_ID_LINK_PROPOSED: "Ready to save",
              EXPLICIT_REVIEW_REQUIRED: "Choose a target and approve its type",
              TARGET_NODE_NOT_FOUND: "Selected target no longer exists",
              TARGET_MAPPING_CONFLICT: "Target is selected for more than one legacy category",
              APPROVED_TYPE_MISMATCH: "Approved type does not match the selected target",
              TARGET_PATH_UNVERIFIABLE: "Selected target path cannot be verified",
              NOTE_PATH_UNRESOLVED: "One or more notes have unresolved legacy paths",
              LEGACY_NODE_NOT_VERIFIABLE: "Legacy category cannot be verified",
              NO_NOTES: "No notes currently use this category",
            }[status] || status.replaceAll("_", " ").toLowerCase();

            return (
              <article
                key={node.legacy_node_id}
                className={`rounded-md border p-3 ${isDark ? "border-white/10 bg-black/10" : "border-gray-200 bg-gray-50"}`}
                data-testid={`association-review-row-${node.legacy_node_id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{node.legacy_path.join(" / ")}</p>
                    <p className="mt-0.5 text-xs opacity-70">
                      Legacy ID: <code>{node.legacy_node_id}</code> · {node.note_count} note(s)
                    </p>
                    {node.review_reason && (
                      <p className="mt-1 text-xs opacity-75">{node.review_reason}</p>
                    )}
                  </div>
                  <span className="text-xs opacity-75" data-testid={`association-review-status-${node.legacy_node_id}`}>
                    {statusText}
                  </span>
                </div>

                <label className="mt-3 block text-xs font-medium" htmlFor={`association-target-${node.legacy_node_id}`}>
                  Permanent hierarchy target
                </label>
                <select
                  id={`association-target-${node.legacy_node_id}`}
                  value={selection.target_hierarchy_node_id}
                  onChange={event => updateSelection(
                    node.legacy_node_id,
                    "target_hierarchy_node_id",
                    event.target.value
                  )}
                  disabled={!session.proposal.hierarchy_valid || saving}
                  className={`mt-1 w-full rounded-md border p-2 text-sm ${isDark ? "border-white/20 bg-slate-950 text-white" : "border-gray-300 bg-white text-gray-900"}`}
                  data-testid={`association-target-select-${node.legacy_node_id}`}
                >
                  <option value="">Select a permanent item…</option>
                  {session.hierarchyTargets.map(target => (
                    <option key={target.id} value={target.id}>{targetLabel(target)}</option>
                  ))}
                </select>

                <label className="mt-2 block text-xs font-medium" htmlFor={`association-type-${node.legacy_node_id}`}>
                  I explicitly approve this hierarchy type
                </label>
                <select
                  id={`association-type-${node.legacy_node_id}`}
                  value={selection.approved_type}
                  onChange={event => updateSelection(
                    node.legacy_node_id,
                    "approved_type",
                    event.target.value
                  )}
                  disabled={!session.proposal.hierarchy_valid || saving}
                  className={`mt-1 w-full rounded-md border p-2 text-sm ${isDark ? "border-white/20 bg-slate-950 text-white" : "border-gray-300 bg-white text-gray-900"}`}
                  data-testid={`association-type-select-${node.legacy_node_id}`}
                >
                  <option value="">Select approved type…</option>
                  {HIERARCHY_TYPE_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </article>
            );
          })}
        </div>
      )}

      {hasUnsafeProposedNoteIds && (
        <p role="alert" className="mt-3 text-sm" data-testid="duplicate-proposed-note-ids">
          Some proposed notes have missing or duplicate permanent IDs. Resolve those records before saving any reviewed links.
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-sm">{error}</p>}
      {savedMessage && <p role="status" className="mt-3 text-sm">{savedMessage}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || hasUnsafeProposedNoteIds || !session.proposal.hierarchy_valid || session.proposal.proposed_link_count === 0}
          className="rounded-md border border-current/20 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
          data-testid="save-reviewed-note-associations"
        >
          {saving ? "Saving…" : `Save ${session.proposal.proposed_link_count} reviewed link(s)`}
        </button>
        <span className="text-xs opacity-70">
          {session.proposal.unresolved_count} unresolved note(s) remain untouched. {blockedProposedNoteCount > 0 ? `${blockedProposedNoteCount} proposed note(s) blocked by missing or duplicate IDs.` : ""}
        </span>
      </div>
    </section>
  );
}
