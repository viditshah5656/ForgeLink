const SECRET_PATTERNS = [
  /(?:api[_-]?key|access[_-]?token|secret|password|passwd|client[_-]?secret)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{12,}/i,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{15,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bsk_live_[A-Za-z0-9]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
];
export const SECRET_SCAN_LIMITS = Object.freeze({ maxDepth: 32, maxNodes: 10_000, maxCharacters: 2_000_000 });
function collectStrings(value, state, depth = 0) {
  if (state.exceeded) return;
  state.nodes += 1;
  if (state.nodes > SECRET_SCAN_LIMITS.maxNodes || depth > SECRET_SCAN_LIMITS.maxDepth) {
    state.exceeded = true;
    return;
  }
  if (typeof value === "string") {
    state.characters += value.length;
    if (state.characters > SECRET_SCAN_LIMITS.maxCharacters) { state.exceeded = true; return; }
    state.strings.push(value);
    return;
  }
  if (!value || typeof value !== "object" || state.seen.has(value)) return;
  state.seen.add(value);
  const values = Array.isArray(value) ? value : Object.values(value);
  for (const item of values) {
    collectStrings(item, state, depth + 1);
    if (state.exceeded) return;
  }
}
/** Returns pattern identifiers only; never returns or logs matched secret values. */
export function scanArtifactSecrets(value) {
  const state = { strings: [], characters: 0, nodes: 0, seen: new WeakSet(), exceeded: false };
  collectStrings(value, state);
  if (state.exceeded) return ["scanner input bounds exceeded"];
  const joined = state.strings.join("\n");
  const findings = [];
  for (const pattern of SECRET_PATTERNS) { pattern.lastIndex = 0; if (pattern.test(joined)) findings.push(pattern.source); }
  return findings;
}
