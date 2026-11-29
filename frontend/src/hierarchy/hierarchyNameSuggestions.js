/**
 * IRON RABBIT — HIERARCHY NAME SUGGESTIONS
 *
 * Pure suggestion builder shared by Main Categories, Subcategories,
 * Levels, Sublevels, Branches, and restored hierarchy items.
 *
 * Suggestions never rename an item. The caller applies a selected name
 * through updateHierarchyNode().
 */

const normalize = value => String(value ?? "").trim().toLocaleLowerCase();

const words = value =>
  normalize(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const similarityScore = (left, right) => {
  const a = new Set(words(left));
  const b = new Set(words(right));
  if (!a.size || !b.size) return 0;

  let overlap = 0;
  a.forEach(word => {
    if (b.has(word)) overlap += 1;
  });

  return overlap / new Set([...a, ...b]).size;
};

const typeMatches = (entry, type) => !entry.type || entry.type === type;

const addUnique = (list, seen, suggestion) => {
  const key = normalize(suggestion.name);
  if (!key || seen.has(key)) return;
  seen.add(key);
  list.push(suggestion);
};

/**
 * Build grouped name suggestions for one hierarchy node.
 *
 * @param {object} args
 * @param {object} args.node The selected hierarchy node.
 * @param {object} [args.nodes] Active hierarchy node map.
 * @param {Array<object>} [args.nameHistory] Optional user name history:
 *   { name, type, usage_count, last_used_at }.
 * @param {number} [args.limit=6] Maximum suggestions per generated group.
 * @returns {{original: object|null, current: object|null, similar: object[],
 *   most_used: object[], recently_used: object[]}}
 */
export function getHierarchyNameSuggestions({
  node,
  nodes = {},
  nameHistory = [],
  limit = 6,
} = {}) {
  if (!node || typeof node !== "object" || !node.type) {
    return {
      original: null,
      current: null,
      similar: [],
      most_used: [],
      recently_used: [],
    };
  }

  const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 6;
  const originalName = node.restore_metadata?.original_name;
  const original = originalName
    ? { name: originalName, source: "original", type: node.type }
    : null;
  const current = node.name
    ? { name: node.name, source: "current", type: node.type }
    : null;

  const seen = new Set(
    [originalName, node.name].map(normalize).filter(Boolean)
  );

  const candidates = Object.values(nodes)
    .filter(candidate =>
      candidate &&
      candidate.id !== node.id &&
      candidate.type === node.type &&
      typeof candidate.name === "string" &&
      candidate.name.trim()
    )
    .map(candidate => ({
      name: candidate.name.trim(),
      source: "similar",
      type: node.type,
      score: similarityScore(node.name || originalName, candidate.name),
    }))
    .filter(candidate => candidate.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const similar = [];
  candidates.forEach(candidate => {
    if (similar.length < safeLimit) addUnique(similar, seen, candidate);
  });

  const history = Array.isArray(nameHistory)
    ? nameHistory.filter(entry =>
        entry &&
        typeof entry.name === "string" &&
        entry.name.trim() &&
        typeMatches(entry, node.type)
      )
    : [];

  // Keep a separate exclusion set for Recently Used before adding
  // Most Used names. This allows the same name to appear in both rankings.
  const recentlySeen = new Set(seen);

  const mostUsed = [];
  [...history]
    .sort((a, b) => (Number(b.usage_count) || 0) - (Number(a.usage_count) || 0))
    .forEach(entry => {
      if (mostUsed.length < safeLimit) {
        addUnique(mostUsed, seen, {
          name: entry.name.trim(),
          source: "most_used",
          type: node.type,
          usage_count: Number(entry.usage_count) || 0,
        });
      }
    });

  // Most-used and recently-used are independent rankings. A name may
  // legitimately appear in both groups, while duplicates within each group
  // and names already shown as Original, Current, or Similar are suppressed.
  const recentlyUsed = [];
  [...history]
    .sort((a, b) =>
      String(b.last_used_at || "").localeCompare(String(a.last_used_at || ""))
    )
    .forEach(entry => {
      if (recentlyUsed.length < safeLimit) {
        addUnique(recentlyUsed, recentlySeen, {
          name: entry.name.trim(),
          source: "recently_used",
          type: node.type,
          last_used_at: entry.last_used_at || null,
        });
      }
    });

  return { original, current, similar, most_used: mostUsed, recently_used: recentlyUsed };
}
