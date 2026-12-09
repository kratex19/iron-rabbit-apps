
import React, { useState } from "react";
import { runCategoryMigrationAudit } from "./categoryMigrationAudit";

const isDevelopmentBuild = process.env.NODE_ENV === "development";

export default function CategoryMigrationAuditScreen() {
  const [status, setStatus] = useState("idle");
  const [summary, setSummary] = useState(null);
  const [errorMessage, setErrorMessage] = useState("");

  if (!isDevelopmentBuild) {
    return null;
  }

  const runAudit = async () => {
    setStatus("running");
    setSummary(null);
    setErrorMessage("");

    try {
      const result = await runCategoryMigrationAudit();
      setSummary(result.summary);
      setStatus("complete");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "An unknown audit error occurred."
      );
      setStatus("error");
    }
  };

  const countRows = summary
    ? [
        ["Notes examined", summary.notes.total],
        ["Notes with category paths", summary.notes.withCategoryPath],
        ["Legacy-only category records", summary.notes.withLegacyOnly],
        ["Notes without a category", summary.notes.withoutCategory],
        ["Malformed category paths", summary.notes.malformedCategoryPaths],
        ["Unique category paths", summary.notes.uniquePaths],
        ["Orphaned category paths", summary.notes.orphanedPaths],
        ["Ambiguous category paths", summary.notes.ambiguousPaths],
        ["Category-tree nodes", summary.tree.totalNodes],
        ["Nodes with IDs", summary.tree.nodesWithIds],
        ["Nodes without IDs", summary.tree.nodesWithoutIds],
        ["Duplicate node IDs", summary.tree.duplicateIds],
        ["Malformed nodes", summary.tree.malformedNodes],
        ["Repeated/cyclic references", summary.tree.repeatedNodeReferences],
        ["Maximum tree depth", summary.tree.maxDepth],
      ]
    : [];

  return (
    <main
      style={{
        maxWidth: "52rem",
        margin: "2rem auto",
        padding: "1.5rem",
        fontFamily: "system-ui, sans-serif",
        color: "#222",
      }}
    >
      <h1>Iron Rabbit — Category Migration Audit</h1>
      <p>
        Development-only diagnostic. This audit reads existing notes and the
        category tree. It does not save, migrate, rename, reparent, or generate IDs.
      </p>

      <button
        type="button"
        onClick={runAudit}
        disabled={status === "running"}
        style={{
          padding: "0.75rem 1rem",
          border: "1px solid #555",
          borderRadius: "0.4rem",
          cursor: status === "running" ? "wait" : "pointer",
        }}
      >
        {status === "running" ? "Running read-only audit…" : "Run read-only audit"}
      </button>

      {status === "error" && (
        <section role="alert" style={{ marginTop: "1.5rem" }}>
          <h2>Audit could not be completed</h2>
          <p>{errorMessage}</p>
        </section>
      )}

      {status === "complete" && summary && (
        <section aria-live="polite" style={{ marginTop: "1.5rem" }}>
          <h2>Audit summary</h2>
          <p>
            <strong>Read-only:</strong> {summary.readOnly ? "Yes" : "No"}
          </p>
          <p>
            <strong>Safe to proceed:</strong>{" "}
            {summary.safeToProceed ? "No issues detected by preflight" : "No — review issues first"}
          </p>
          <p>
            <strong>Generated:</strong> {summary.generatedAt}
          </p>

          <h3>Counts</h3>
          <dl>
            {countRows.map(([label, value]) => (
              <div
                key={label}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "1rem",
                  padding: "0.45rem 0",
                  borderBottom: "1px solid #ddd",
                }}
              >
                <dt>{label}</dt>
                <dd style={{ margin: 0, fontWeight: 600 }}>{value}</dd>
              </div>
            ))}
          </dl>

          <h3>Issue labels</h3>
          {summary.issues.length === 0 ? (
            <p>No preflight issues were detected.</p>
          ) : (
            <ul>
              {summary.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}

          <p>
            This screen displays aggregate counts and issue labels only. Detailed
            note titles, IDs, and category paths are not displayed.
          </p>
        </section>
      )}
    </main>
  );
}
