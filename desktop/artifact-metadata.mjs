const INTERNAL_METADATA_KEY = /(?:schema|revision|version|artifact.?id|workflow.?id|protocol.?id|swarm.?id|engine|bundle|hash|checksum|sha\d*|source.?hash|source.?paths?|changed.?files|files.?changed|bytes|tests?|screenshots?|validation|internal|implementation|removed|preserved|metadata.?footer|live.?host|focusedtests|imagehydration|chartrenderer|transactions?|runtime|sessions?|build|commits?|branches?|request.?id|tool.?count|phase|lifecycle|permission|tokens?|uuid|file.?path|source.?code|test.?results)/i;

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function labelFor(key) {
  return cleanText(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function isMachineValue(value) {
  if (/^[a-f\d]{8}-[a-f\d]{4}-[1-5][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value)) return true;
  if (/^[a-f\d]{32,}$/i.test(value)) return true;
  if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(value)) return true;
  if (/^(?:https?:\/\/|file:\/\/|data:)/i.test(value)) return true;
  if (/^[{[]/.test(value)) return true;
  return false;
}

/**
 * Select short, user-facing metadata suitable for the artifact header.
 * Internal trace IDs, hashes, paths, flags about implementation details,
 * long strings and nested values remain in the source metadata but never
 * become tiny header chips.
 */
export function visibleArtifactMetadata(metadata, limit = 4) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return [];
  const maximum = Number.isInteger(limit) ? Math.max(0, Math.min(limit, 6)) : 4;
  if (!maximum) return [];

  const entries = [];
  const seenLabels = new Set();
  for (const [key, rawValue] of Object.entries(metadata)) {
    if (entries.length >= maximum) break;
    const normalizedKey = cleanText(key).replace(/[^a-z\d]/gi, "").toLowerCase();
    if (!normalizedKey || normalizedKey.length > 40 || INTERNAL_METADATA_KEY.test(normalizedKey)) continue;
    if (rawValue === null || rawValue === undefined || typeof rawValue === "object" || typeof rawValue === "function") continue;
    if (typeof rawValue === "number" && !Number.isFinite(rawValue)) continue;

    let value = typeof rawValue === "boolean" ? (rawValue ? "Yes" : "No") : cleanText(rawValue);
    if (!value || value.length > 84 || /[\r\n\t]/.test(String(rawValue))) continue;
    if (isMachineValue(value)) continue;

    const label = labelFor(key);
    if (!label || label.length > 28 || seenLabels.has(label.toLowerCase())) continue;
    seenLabels.add(label.toLowerCase());
    entries.push({ key, label, value });
  }
  return entries;
}
