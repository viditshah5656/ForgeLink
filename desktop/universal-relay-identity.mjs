export const INSTALLATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeManagedRelayOrigin(value) {
  let url;
  try { url = new URL(String(value || "")); }
  catch { throw new Error("The managed ForgeLink relay is not configured in this installer."); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash
      || /\.trycloudflare\.com$/i.test(url.hostname) || url.hostname === "localhost") {
    throw new Error("The managed ForgeLink relay must be a stable HTTPS origin configured by the publisher.");
  }
  return url.origin;
}

export function isInstallationId(value) {
  return typeof value === "string" && INSTALLATION_ID_RE.test(value);
}

export function encodeCompactInstallationId(installationId) {
  if (!isInstallationId(installationId)) throw new Error("The saved ForgeLink installation identity is invalid.");
  return Buffer.from(installationId.toLowerCase().replace(/-/g, ""), "hex").toString("base64url");
}

export function buildInstallationEndpoint(relayOrigin, installationId) {
  const origin = normalizeManagedRelayOrigin(relayOrigin);
  if (!isInstallationId(installationId)) throw new Error("The saved ForgeLink installation identity is invalid.");
  return origin + "/i/" + encodeCompactInstallationId(installationId) + "/mcp";
}

export function createInstallationIdentity(cryptoModule, relayOrigin, now = new Date()) {
  const origin = normalizeManagedRelayOrigin(relayOrigin);
  const installationId = cryptoModule.randomUUID();
  const agentToken = cryptoModule.randomBytes(32).toString("base64url");
  if (!isInstallationId(installationId) || !/^[A-Za-z0-9_-]{40,128}$/.test(agentToken)) {
    throw new Error("Could not create a secure ForgeLink installation identity.");
  }
  return {
    version: 1,
    installationId,
    agentToken,
    relayOrigin: origin,
    localPort: 24026,
    createdAt: now.toISOString(),
  };
}

export function validateInstallationIdentity(value, relayOrigin) {
  const origin = normalizeManagedRelayOrigin(relayOrigin);
  if (!value || value.version !== 1 || !isInstallationId(value.installationId)
      || typeof value.agentToken !== "string" || !/^[A-Za-z0-9_-]{40,128}$/.test(value.agentToken)) {
    throw new Error("The protected ForgeLink installation identity is invalid. It was not replaced.");
  }
  const savedOrigin = normalizeManagedRelayOrigin(value.relayOrigin);
  if (savedOrigin !== origin) {
    return { ...value, installationId: value.installationId.toLowerCase(), relayOrigin: origin, localPort: 24026 };
  }
  return { ...value, installationId: value.installationId.toLowerCase(), relayOrigin: origin, localPort: 24026 };
}

export function isRelayAgentFresh(status, installationId, nowMs = Date.now(), maxAgeMs = 45000) {
  if (!status || status.state !== "connected" || status.connected !== true
      || !isInstallationId(installationId) || String(status.installationId || "").toLowerCase() !== installationId.toLowerCase()) return false;
  if (!Number.isInteger(Number(status.pid)) || Number(status.pid) < 1) return false;
  const heartbeatMs = Date.parse(status.lastHeartbeatAt || "");
  return Number.isFinite(heartbeatMs) && heartbeatMs <= nowMs + 5000 && nowMs - heartbeatMs <= maxAgeMs;
}
