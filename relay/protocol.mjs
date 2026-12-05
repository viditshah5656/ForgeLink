export const INSTALLATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isInstallationId(value) {
  return typeof value === "string" && INSTALLATION_ID_RE.test(value);
}

// A UUIDv4 is 128 bits; base64url expresses it in 22 URL-safe characters without a lookup table.
export function encodeCompactInstallationId(value) {
  if (!isInstallationId(value)) throw new Error("Invalid ForgeLink installation identity.");
  const hex = value.toLowerCase().replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let index = 0; index < bytes.length; index++) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeCompactInstallationId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(value)) return null;
  try {
    const bytes = base64ToBytes(value.replace(/-/g, "+").replace(/_/g, "/") + "==");
    if (bytes.byteLength !== 16) return null;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
    return isInstallationId(id) && encodeCompactInstallationId(id) === value ? id : null;
  } catch {
    return null;
  }
}

function parsePublicInstallationSegment(segment) {
  if (isInstallationId(segment)) return { installationId: segment.toLowerCase(), publicSegment: segment.toLowerCase() };
  const installationId = decodeCompactInstallationId(segment);
  return installationId ? { installationId, publicSegment: segment } : null;
}

export function routePublicPath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("?") || pathname.includes("#") || pathname.includes("\\") || /%(?:2e|2f|5c)/i.test(pathname) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(pathname)) return null;
  let match = /^\/\.well-known\/oauth-protected-resource\/i\/([^/]+)\/mcp\/?$/.exec(pathname);
  let resolved = match ? parsePublicInstallationSegment(match[1]) : null;
  if (match && resolved) {
    return { installationId: resolved.installationId, prefix: "/i/" + resolved.publicSegment, localPath: "/.well-known/oauth-protected-resource/mcp", mode: "resource-metadata" };
  }
  match = /^\/\.well-known\/oauth-authorization-server\/i\/([^/]+)\/?$/.exec(pathname);
  resolved = match ? parsePublicInstallationSegment(match[1]) : null;
  if (match && resolved) {
    return { installationId: resolved.installationId, prefix: "/i/" + resolved.publicSegment, localPath: "/.well-known/oauth-authorization-server", mode: "authorization-metadata" };
  }
  match = /^\/\.well-known\/openid-configuration\/i\/([^/]+)\/?$/.exec(pathname);
  resolved = match ? parsePublicInstallationSegment(match[1]) : null;
  if (match && resolved) {
    return { installationId: resolved.installationId, prefix: "/i/" + resolved.publicSegment, localPath: "/.well-known/openid-configuration", mode: "openid-configuration" };
  }
  // Gemini Custom Apps cannot complete an MCP OAuth account-linking challenge
  // while creating a connector. This is a separate opaque capability URL;
  // the relay adds a trusted marker only for this route.
  match = /^\/i\/([^/]+)\/gemini\/mcp\/?$/.exec(pathname);
  resolved = match ? parsePublicInstallationSegment(match[1]) : null;
  if (match && resolved) {
    return { installationId: resolved.installationId, prefix: "/i/" + resolved.publicSegment, localPath: "/mcp", mode: "proxy", clientMode: "gemini-compat" };
  }
  match = /^\/i\/([^/]+)(\/.*)?$/.exec(pathname);
  resolved = match ? parsePublicInstallationSegment(match[1]) : null;
  if (match && resolved) {
    const localPath = match[2] || "/";
    return {
      installationId: resolved.installationId,
      prefix: "/i/" + resolved.publicSegment,
      localPath,
      mode: "proxy",
      // The installation segment is a 132-bit opaque capability. Treat the
      // canonical MCP path as authenticated by that capability so every
      // supported client can use one endpoint without an OAuth UI flow.
      ...(localPath === "/mcp" || localPath === "/mcp/" ? { clientMode: "installation-capability" } : {}),
    };
  }
  return null;
}

export function normalizeRelayOrigin(value) {
  let parsed;
  try { parsed = new URL(String(value)); } catch { throw new Error("Relay URL must be an absolute HTTPS origin."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw new Error("Relay URL must be a clean HTTPS origin without a path, credentials, query, or fragment.");
  }
  return parsed.origin;
}

export function normalizeMcpLocalPath(value) {
  return typeof value === "string" && /^\/mcp\/?$/i.test(value) ? "/mcp" : value;
}

export function validateLocalPath(value, localOrigin) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("#")) {
    throw new Error("Invalid local path.");
  }
  const queryOrFragmentIndex = value.search(/[?#]/);
  const rawPathname = queryOrFragmentIndex < 0 ? value : value.slice(0, queryOrFragmentIndex);
  // Encoded slashes/dots are unsafe in the route pathname, but are ordinary data
  // inside query values such as OAuth redirect_uri. Never validate the query as a path.
  if (rawPathname.includes("\\") || /%(?:2e|2f|5c)/i.test(rawPathname)
      || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPathname)) {
    throw new Error("Invalid local path.");
  }
  const target = new URL(value, localOrigin);
  if (target.origin !== localOrigin) throw new Error("Invalid local origin.");
  return target;
}

export function normalizeEncodedSlashesInQuery(value) {
  if (typeof value !== "string") throw new Error("Invalid local path.");
  const queryIndex = value.indexOf("?");
  if (queryIndex < 0) return value;
  // Compatibility with older installed agents that mistakenly scan the query
  // for encoded slashes. Decoding %2F only after '?' preserves URLSearchParams
  // values while leaving the routed pathname byte-for-byte unchanged.
  return value.slice(0, queryIndex + 1) + value.slice(queryIndex + 1).replace(/%2f/gi, "/");
}

function publicEndpoint(origin, prefix, suffix) {
  return origin + prefix + suffix;
}

export function rewriteResponseHeaders(input, options) {
  const headers = input instanceof Headers ? new Headers(input) : new Headers(input || {});
  const origin = options.publicOrigin;
  const prefix = options.prefix;
  const location = headers.get("location");
  if (location) {
    try {
      const parsed = new URL(location, origin);
      const fromLocalOrigin = Boolean(options.localOrigin && parsed.origin === options.localOrigin);
      if ((parsed.origin === origin || fromLocalOrigin) && parsed.pathname.startsWith("/") && !parsed.pathname.startsWith(prefix + "/") && parsed.pathname !== prefix) {
        if (fromLocalOrigin) {
          const publicBase = new URL(origin);
          parsed.protocol = publicBase.protocol;
          parsed.hostname = publicBase.hostname;
          parsed.port = publicBase.port;
        }
        if (options.mode === "openid-configuration" && parsed.pathname === "/.well-known/oauth-authorization-server") {
          parsed.pathname = "/.well-known/oauth-authorization-server" + prefix;
        } else {
          parsed.pathname = prefix + (parsed.pathname === "/" ? "/" : parsed.pathname);
        }
        headers.set("location", parsed.toString());
      }
    } catch {}
  }
  const authenticate = headers.get("www-authenticate");
  if (authenticate) {
    const metadataUrl = origin + "/.well-known/oauth-protected-resource" + prefix + "/mcp";
    const rewritten = authenticate.replace(/resource_metadata=(?:"[^"]*"|[^,\s]+)/gi, 'resource_metadata="' + metadataUrl + '"');
    if (rewritten !== authenticate) headers.set("www-authenticate", rewritten);
  }
  const setCookie = headers.get("set-cookie");
  if (setCookie) {
    // The public relay prefixes every local route with /i/<installation>. Keep
    // scoped cookies (for example a private video viewer session) on that same
    // installation route instead of sending them to a different relay tenant.
    const rewritten = setCookie.replace(/;\s*Path=(\/[^;\s]*)/gi, (_match, cookiePath) => {
      const normalizedPath = cookiePath === "/" ? "/" : cookiePath;
      return "; Path=" + prefix + normalizedPath;
    });
    if (rewritten !== setCookie) headers.set("set-cookie", rewritten);
  }
  return Object.fromEntries(headers.entries());
}

export function rewriteJsonResponse(localPath, bodyText, options) {
  let data;
  try { data = JSON.parse(bodyText); } catch { return bodyText; }
  const origin = options.publicOrigin;
  const prefix = options.prefix;
  if (options.mode === "resource-metadata" || localPath === "/.well-known/oauth-protected-resource/mcp" || localPath === "/mcp/.well-known/oauth-protected-resource") {
    data.resource = publicEndpoint(origin, prefix, "/mcp");
    data.authorization_servers = [publicEndpoint(origin, prefix, "")];
    if (!Array.isArray(data.scopes_supported) || !data.scopes_supported.length) data.scopes_supported = ["files:read", "files:write"];
  } else if (options.mode === "authorization-metadata" || localPath === "/.well-known/oauth-authorization-server") {
    data.issuer = publicEndpoint(origin, prefix, "");
    data.authorization_endpoint = publicEndpoint(origin, prefix, "/authorize");
    data.token_endpoint = publicEndpoint(origin, prefix, "/token");
    if (data.registration_endpoint) data.registration_endpoint = publicEndpoint(origin, prefix, "/register");
    if (data.revocation_endpoint) data.revocation_endpoint = publicEndpoint(origin, prefix, "/revoke");
  }
  return JSON.stringify(data);
}

export function rewriteHtmlResponse(bodyText, options) {
  const prefix = options.prefix;
  // The local OAuth approval page posts to /approve. Keep that navigation in the same installation.
  return String(bodyText).replace(/(\b(?:action|href|src)\s*=\s*["'])\/(?!\/)/gi, "$1" + prefix + "/");
}

export function rewriteResponseBody(bodyBytes, contentType, localPath, options) {
  const type = String(contentType || "").toLowerCase();
  const shouldRewriteJson = options.mode === "resource-metadata" || options.mode === "authorization-metadata"
    || localPath === "/.well-known/oauth-protected-resource/mcp"
    || localPath === "/.well-known/oauth-authorization-server";
  const shouldRewriteHtml = type.includes("text/html");
  if (!shouldRewriteJson && !shouldRewriteHtml) return bodyBytes;
  const decoder = new TextDecoder();
  const text = decoder.decode(bodyBytes);
  const output = shouldRewriteJson
    ? rewriteJsonResponse(localPath, text, options)
    : rewriteHtmlResponse(text, options);
  return new TextEncoder().encode(output);
}

export function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function bytesToBase64(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

export function sanitizeHeaders(input) {
  const output = {};
  const denied = new Set([
    "connection", "content-length", "host", "keep-alive", "proxy-authenticate",
    "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade",
  ]);
  for (const [name, value] of Object.entries(input || {})) {
    const lower = name.toLowerCase();
    if (denied.has(lower) || lower.startsWith("x-forgelink-relay-")) continue;
    output[name] = value;
  }
  return output;
}
