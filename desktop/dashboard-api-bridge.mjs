import path from "node:path";
import { fileURLToPath } from "node:url";

const ALLOWED_METHODS = new Set(["GET", "POST", "DELETE"]);
const ALLOWED_HEADERS = new Set([
  "accept", "content-type", "x-forgelink-local-control", "x-forgelink-access-token",
]);

export const MAX_DASHBOARD_REQUEST_BODY_BYTES = 1024 * 1024;
export const MAX_DASHBOARD_RESPONSE_BODY_BYTES = 4 * 1024 * 1024;

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizePort(port) {
  const value = Number(port);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new TypeError("A valid dashboard port is required.");
  return value;
}

function validateRequestPath(rawPath) {
  if (typeof rawPath !== "string" || rawPath.length < 2 || rawPath.length > 4096 ||
      rawPath[0] !== "/" || rawPath.startsWith("//") || rawPath.includes("\\") ||
      rawPath.includes("#") || /[\u0000-\u001f\u007f]/.test(rawPath)) {
    throw new TypeError("Dashboard API path is invalid.");
  }
  const rawPathname = rawPath.split(/[?#]/, 1)[0];
  if (!rawPathname || rawPathname.includes("//")) throw new TypeError("Dashboard API path is invalid.");

  for (const segment of rawPathname.split("/")) {
    if (!segment) continue;
    let decoded = segment;
    for (let pass = 0; pass < 3; pass += 1) {
      if (decoded === "." || decoded === ".." || decoded.includes("\\") || decoded.includes("/")) {
        throw new TypeError("Dashboard API path contains an unsafe segment.");
      }
      let next;
      try { next = decodeURIComponent(decoded); }
      catch { throw new TypeError("Dashboard API path contains invalid encoding."); }
      if (next === decoded) break;
      decoded = next;
    }
    if (decoded === "." || decoded === ".." || decoded.includes("\\") || decoded.includes("/")) {
      throw new TypeError("Dashboard API path contains an unsafe segment.");
    }
  }
  return rawPath;
}

export function prepareDashboardApiRequest(input, { port = 24025 } = {}) {
  if (!isPlainRecord(input)) throw new TypeError("A dashboard API request object is required.");
  const dashboardPort = normalizePort(port);
  const rawPath = validateRequestPath(input.path);
  const base = "http://127.0.0.1:" + dashboardPort + "/dashboard/api";
  const url = new URL(base + rawPath);
  if (url.origin !== new URL(base).origin || !url.pathname.startsWith("/dashboard/api/") || url.pathname.includes("//")) {
    throw new TypeError("Dashboard API requests must remain inside the local dashboard API.");
  }
  if (input.method !== undefined && typeof input.method !== "string") throw new TypeError("Dashboard API method must be a string.");
  const method = String(input.method || "GET").toUpperCase();
  if (!ALLOWED_METHODS.has(method)) throw new TypeError("Dashboard API method is not allowed.");

  const headers = { accept: "application/json" };
  if (input.headers !== undefined && !isPlainRecord(input.headers)) throw new TypeError("Dashboard API headers must be an object.");
  for (const [rawName, rawValue] of Object.entries(input.headers || {})) {
    const name = rawName.toLowerCase();
    if (!ALLOWED_HEADERS.has(name)) throw new TypeError("Dashboard API header is not allowed: " + name);
    if (typeof rawValue !== "string" || rawValue.length > 4096 || /[\r\n\u0000]/.test(rawValue)) {
      throw new TypeError("Dashboard API header value is invalid.");
    }
    if (name === "content-type" && !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(rawValue)) {
      throw new TypeError("Only JSON dashboard API request bodies are supported.");
    }
    headers[name] = rawValue;
  }

  let body;
  if (input.body !== undefined && input.body !== null) {
    if (typeof input.body !== "string") throw new TypeError("Dashboard API request body must be a string.");
    if (Buffer.byteLength(input.body, "utf8") > MAX_DASHBOARD_REQUEST_BODY_BYTES) throw new TypeError("Dashboard API request body exceeds the 1 MiB limit.");
    if (method === "GET") throw new TypeError("GET dashboard API requests cannot include a body.");
    body = input.body;
    if (!headers["content-type"]) headers["content-type"] = "application/json";
  }
  return { url: url.href, method, headers, ...(body === undefined ? {} : { body }) };
}

export function isTrustedDashboardRenderer(event, mainWindow, { fallbackPath, developmentUrl = "" } = {}) {
  try {
    if (!mainWindow || mainWindow.isDestroyed?.() === true) return false;
    const contents = mainWindow.webContents;
    const frame = event?.senderFrame;
    if (!contents || event?.sender !== contents || !frame || frame !== contents.mainFrame) return false;
    const frameUrl = String(frame.url || "");
    if (!frameUrl || frameUrl !== contents.getURL()) return false;
    const actual = new URL(frameUrl);
    if (actual.protocol === "file:") {
      if (typeof fallbackPath !== "string" || !fallbackPath) return false;
      const actualPath = path.resolve(fileURLToPath(actual));
      const expectedPath = path.resolve(fallbackPath);
      return process.platform === "win32" ? actualPath.toLowerCase() === expectedPath.toLowerCase() : actualPath === expectedPath;
    }
    if (!developmentUrl) return false;
    const expected = new URL(developmentUrl);
    const isLoopback = expected.hostname === "localhost" || expected.hostname === "127.0.0.1" || expected.hostname === "[::1]";
    return expected.protocol === "http:" && isLoopback && actual.origin === expected.origin && actual.pathname === expected.pathname;
  } catch { return false; }
}

async function readBoundedResponseText(response, maxBytes) {
  const announcedBytes = Number(response.headers?.get("content-length") || 0);
  if (announcedBytes > maxBytes) {
    try { await response.body?.cancel?.(); } catch {}
    throw new Error("Dashboard API response exceeds the configured size limit.");
  }
  const reader = response.body?.getReader?.();
  if (!reader) return "";
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error("Dashboard API response exceeds the configured size limit.");
      }
      chunks.push(part.value);
    }
  } finally { try { reader.releaseLock(); } catch {} }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function requestDashboardApi(input, {
  port = 24025, fetchImpl = globalThis.fetch, timeoutMs = 5000,
  maxResponseBytes = MAX_DASHBOARD_RESPONSE_BODY_BYTES,
} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("A Fetch implementation is required.");
  const request = prepareDashboardApiRequest(input, { port });
  const timeout = Math.max(250, Math.min(15000, Number(timeoutMs) || 5000));
  const responseLimit = Math.max(1, Math.min(8 * 1024 * 1024, Number(maxResponseBytes) || MAX_DASHBOARD_RESPONSE_BODY_BYTES));
  const response = await fetchImpl(request.url, {
    method: request.method, headers: request.headers,
    ...(request.body === undefined ? {} : { body: request.body }),
    redirect: "manual", signal: AbortSignal.timeout(timeout),
  });
  return {
    ok: response.ok, status: response.status,
    contentType: String(response.headers?.get("content-type") || ""),
    bodyText: await readBoundedResponseText(response, responseLimit),
  };
}
