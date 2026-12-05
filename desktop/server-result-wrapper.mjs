function resultHasPendingForgeLinkPermission(name, result, permissionRequestTools) {
  if (!permissionRequestTools?.has(name)) return false;
  const payloads = [];
  if (result?.structuredContent && typeof result.structuredContent === "object") payloads.push(result.structuredContent);
  for (const part of Array.isArray(result?.content) ? result.content : []) {
    if (part?.type !== "text") continue;
    try { payloads.push(JSON.parse(String(part.text ?? ""))); } catch {}
  }
  return payloads.some((payload) => payload?.permissionRequest?.status === "pending");
}

export function attachForgeLinkInteractionCheckpoint(name, result, {
  internalBatchCall = false,
  hardSuspensionTools = new Set(),
  permissionRequestTools = new Set(),
  textResult = (text) => ({ content: [{ type: "text", text }] }),
} = {}) {
  if (internalBatchCall || hardSuspensionTools.has(name) ||
      resultHasPendingForgeLinkPermission(name, result, permissionRequestTools)) return result;
  return result && typeof result === "object" ? result : textResult(String(result ?? ""));
}
