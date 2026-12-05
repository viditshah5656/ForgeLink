import fs from "node:fs";
import path from "node:path";
import {
  base64ToBytes, bytesToBase64, encodeCompactInstallationId, isInstallationId, normalizeRelayOrigin,
  rewriteResponseBody, rewriteResponseHeaders, sanitizeHeaders, normalizeMcpLocalPath, validateLocalPath,
} from "./protocol.mjs";

if (!process.env.FORGELINK_RELAY_AGENT_CONFIG) {
  console.error("[ForgeLink Relay Agent] Missing protected agent-config path.");
  process.exit(2);
}
const CONFIG_PATH = path.resolve(process.env.FORGELINK_RELAY_AGENT_CONFIG);
const STATUS_PATH = path.join(path.dirname(CONFIG_PATH), "relay-agent-status.json");
const DEFAULT_LOCAL_PORT = 24026;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const MAX_BUFFERED_RESPONSE_BYTES = 8 * 1024 * 1024;
const RESPONSE_CHUNK_BYTES = 48 * 1024;
// Durable Object WebSocket hibernation can defer delivery to a quiet outbound
// agent until its next frame. Keep this below remote MCP client setup timeouts.
const HEARTBEAT_MS = 2000;
const CONNECT_BACKOFF_MAX_MS = 30000;
const inFlight = new Map();
let stopping = false;
let currentSocket = null;
let connected = false;
let reconnectDelay = 1000;
let lastHeartbeatAt = null;

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function readConfig() {
  const value = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  if (value?.version !== 1 || !isInstallationId(value.installationId)) throw new Error("The protected relay identity is invalid.");
  if (typeof value.agentToken !== "string" || !/^[A-Za-z0-9_-]{40,128}$/.test(value.agentToken)) throw new Error("The protected relay credential is invalid.");
  const relayOrigin = normalizeRelayOrigin(value.relayOrigin);
  const localPort = Number(value.localPort || DEFAULT_LOCAL_PORT);
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) throw new Error("The local MCP port is invalid.");
  return { installationId: value.installationId.toLowerCase(), agentToken: value.agentToken, relayOrigin, localPort };
}
const config = readConfig();
const localOrigin = "http://127.0.0.1:" + config.localPort;
const installationPrefix = "/i/" + encodeCompactInstallationId(config.installationId);
const publicAgentUrl = config.relayOrigin.replace(/^https:/i, "wss:") + "/api/agent/" + config.installationId;

function writeStatus(state, extra = {}) {
  const value = { version: 1, state, installationId: config.installationId, pid: process.pid, connected, lastHeartbeatAt, updatedAt: new Date().toISOString(), ...extra };
  const temp = STATUS_PATH + "." + process.pid + ".tmp";
  try { fs.writeFileSync(temp, JSON.stringify(value), { encoding: "utf8", mode: 0o600 }); fs.renameSync(temp, STATUS_PATH); }
  catch { try { fs.rmSync(temp, { force: true }); } catch {} }
}
function socketIsOpen(socket) { return socket && socket.readyState === WebSocket.OPEN; }
function safeSend(socket, payload) {
  if (!socketIsOpen(socket)) return false;
  try { socket.send(JSON.stringify(payload)); return true; } catch { return false; }
}
async function waitForDrain(socket) {
  while (!stopping && socketIsOpen(socket) && socket.bufferedAmount > 512 * 1024) await delay(10);
  if (!socketIsOpen(socket) || stopping) throw new Error("Relay disconnected.");
}

function sendBridgeError(socket, requestId, message = "Local relay request failed.") {
  safeSend(socket, { type: "http_response_error", requestId, error: message });
}
async function sendResponse(socket, message) {
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (!requestId || requestId.length > 128 || inFlight.has(requestId)) return;
  let target;
  try { target = validateLocalPath(normalizeMcpLocalPath(message.path), localOrigin); }
  catch { sendBridgeError(socket, requestId, "The request path was rejected by ForgeLink."); return; }
  const method = String(message.method || "GET").toUpperCase();
  if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(method)) {
    sendBridgeError(socket, requestId, "The request method is not supported by the relay."); return;
  }
  let body = null;
  try {
    if (typeof message.body === "string" && message.body) {
      body = base64ToBytes(message.body);
      if (body.byteLength > MAX_REQUEST_BYTES) { sendBridgeError(socket, requestId, "The request body exceeds the relay safety limit."); return; }
    }
  } catch { sendBridgeError(socket, requestId, "The request body could not be decoded."); return; }

  const controller = new AbortController();
  inFlight.set(requestId, controller);
  try {
    const headers = new Headers(sanitizeHeaders(message.headers || {}));
    headers.delete("accept-encoding");
    const response = await fetch(target, {
      method, headers,
      body: ["GET", "HEAD"].includes(method) || body === null ? undefined : body,
      redirect: "manual", signal: controller.signal,
    });
    const mode = String(message.mode || "proxy");
    const rewriteOptions = { publicOrigin: config.relayOrigin, localOrigin, prefix: installationPrefix, mode };
    const contentType = String(response.headers.get("content-type") || "");
    const shouldBuffer = mode === "resource-metadata" || mode === "authorization-metadata"
      || mode === "openid-configuration" || contentType.toLowerCase().includes("text/html");
    let bufferedBody = null;
    if (shouldBuffer && response.body && method !== "HEAD" && ![204, 304].includes(response.status)) {
      bufferedBody = new Uint8Array(await response.arrayBuffer());
      if (bufferedBody.byteLength > MAX_BUFFERED_RESPONSE_BYTES) {
        sendBridgeError(socket, requestId, "The OAuth response exceeded the relay safety limit."); return;
      }
      bufferedBody = rewriteResponseBody(bufferedBody, contentType, target.pathname + target.search, rewriteOptions);
    }
    const responseHeaders = sanitizeHeaders(rewriteResponseHeaders(response.headers, rewriteOptions));
    if (!safeSend(socket, { type: "http_response_start", requestId, status: response.status, headers: responseHeaders })) {
      throw new Error("Relay disconnected before response headers were sent.");
    }
    let sentBytes = 0;
    async function emitChunk(bytes) {
      for (let offset = 0; offset < bytes.byteLength; offset += RESPONSE_CHUNK_BYTES) {
        await waitForDrain(socket);
        const slice = bytes.subarray(offset, Math.min(offset + RESPONSE_CHUNK_BYTES, bytes.byteLength));
        if (!safeSend(socket, { type: "http_response_chunk", requestId, body: bytesToBase64(slice) })) throw new Error("Relay disconnected while streaming.");
        sentBytes += slice.byteLength;
      }
    }
    if (bufferedBody) await emitChunk(bufferedBody);
    else if (response.body && method !== "HEAD" && ![204, 304].includes(response.status)) {
      const reader = response.body.getReader();
      try {
        while (!stopping && socketIsOpen(socket)) {
          const { value, done } = await reader.read();
          if (done) break;
          await emitChunk(value instanceof Uint8Array ? value : new Uint8Array(value));
        }
      } finally { try { reader.releaseLock(); } catch {} }
    }
    safeSend(socket, { type: "http_response_end", requestId, bytesSent: sentBytes });
  } catch {
    if (!controller.signal.aborted && !stopping) sendBridgeError(socket, requestId, "The local ForgeLink server could not complete the request.");
  } finally { inFlight.delete(requestId); }
}
function abortRequests(reason = "Relay disconnected.") {
  for (const [requestId, controller] of inFlight) {
    try { controller.abort(reason); } catch {}
    inFlight.delete(requestId);
  }
}
async function handleMessage(socket, event) {
  let raw = event?.data;
  try {
    if (typeof raw !== "string") {
      if (raw && typeof raw.text === "function") raw = await raw.text();
      else if (raw instanceof ArrayBuffer) raw = new TextDecoder().decode(raw);
      else raw = String(raw ?? "");
    }
    const message = JSON.parse(raw);
    if (!message || typeof message !== "object") return;
    if (message.type === "authenticated") {
      connected = true; reconnectDelay = 1000; lastHeartbeatAt = new Date().toISOString();
      writeStatus("connected", { relayOrigin: config.relayOrigin, localPort: config.localPort }); return;
    }
    if (message.type === "auth_error") {
      writeStatus("authentication-error"); try { socket.close(1008, "Relay authentication failed"); } catch {} return;
    }
    if (message.type === "heartbeat_ack") {
      lastHeartbeatAt = new Date().toISOString();
      writeStatus("connected", { relayOrigin: config.relayOrigin, localPort: config.localPort }); return;
    }
    if (message.type === "http_request") { void sendResponse(socket, message); return; }
    if (message.type === "http_cancel" && typeof message.requestId === "string") {
      try { inFlight.get(message.requestId)?.abort("Remote client cancelled the request."); } catch {}
    }
  } catch {
    // Ignore malformed relay frames without logging payloads or credentials.
  }
}
async function runOneConnection() {
  return await new Promise((resolve) => {
    let settled = false;
    let heartbeatTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      connected = false; abortRequests(); currentSocket = null;
      writeStatus(stopping ? "stopped" : "reconnecting"); resolve();
    };
    let socket;
    try { socket = new WebSocket(publicAgentUrl); } catch { finish(); return; }
    currentSocket = socket;
    socket.addEventListener("open", () => {
      safeSend(socket, { type: "authenticate", token: config.agentToken });
      heartbeatTimer = setInterval(() => { safeSend(socket, { type: "heartbeat" }); }, HEARTBEAT_MS);
      writeStatus("authenticating", { relayOrigin: config.relayOrigin, localPort: config.localPort });
    });
    socket.addEventListener("message", (event) => { void handleMessage(socket, event); });
    socket.addEventListener("close", finish);
    socket.addEventListener("error", () => { /* Close drives reconnect; no URL or credential details are logged. */ });
  });
}
async function main() {
  if (typeof WebSocket !== "function" || typeof fetch !== "function") throw new Error("Built-in WebSocket and fetch support is required.");
  writeStatus("connecting", { relayOrigin: config.relayOrigin, localPort: config.localPort });
  while (!stopping) {
    await runOneConnection();
    if (stopping) break;
    await delay(reconnectDelay);
    reconnectDelay = Math.min(CONNECT_BACKOFF_MAX_MS, reconnectDelay * 2);
  }
  connected = false; abortRequests(); writeStatus("stopped");
}
process.on("SIGINT", () => { stopping = true; try { currentSocket?.close(1000, "ForgeLink is shutting down"); } catch {} });
process.on("SIGTERM", () => { stopping = true; try { currentSocket?.close(1000, "ForgeLink is shutting down"); } catch {} });
main().catch(() => { writeStatus("error"); process.exitCode = 1; });
