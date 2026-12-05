import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import relayWorker, { ForgeLinkRelay } from "./worker.mjs";
import {
  decodeCompactInstallationId,
  encodeCompactInstallationId,
  isInstallationId,
  normalizeRelayOrigin,
  normalizeMcpLocalPath,
  normalizeEncodedSlashesInQuery,
  routePublicPath,
  rewriteResponseBody,
  rewriteResponseHeaders,
  validateLocalPath,
} from "./protocol.mjs";

const ID = "76d34d56-ea0e-45de-9c6a-0421c6fdcd41";
const ORIGIN = "https://forgelink-relay.example.workers.dev";
const COMPACT_ID = encodeCompactInstallationId(ID);
const PREFIX = "/i/" + ID;
const COMPACT_PREFIX = "/i/" + COMPACT_ID;

test("local path validation rejects traversal in the pathname but preserves encoded OAuth redirect URIs in the query", () => {
  const localOrigin = "http://127.0.0.1:24026";
  const search = "?client_id=provider-client&response_type=code&redirect_uri=https%3A%2F%2Fcallback.mistral.ai%2Fv1%2Fintegrations_auth%2Foauth2_callback&code_challenge=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&code_challenge_method=S256&scope=files%3Aread%20files%3Awrite%20offline_access";
  const target = validateLocalPath("/authorize" + search, localOrigin);
  assert.equal(target.origin, localOrigin);
  assert.equal(target.pathname, "/authorize");
  assert.equal(target.search, search);
  assert.throws(() => validateLocalPath("/files/%2e%2e/secrets", localOrigin), /Invalid local path/);
  assert.throws(() => validateLocalPath("/files%2f..%2fsecrets", localOrigin), /Invalid local path/);
  assert.throws(() => validateLocalPath("/files\\..\\secrets", localOrigin), /Invalid local path/);
});

test("MCP endpoint casing is canonicalized before local URL validation", () => {
  const localOrigin = "http://127.0.0.1:24026";
  for (const path of ["/mcp", "/MCP", "/McP/"]) {
    const target = validateLocalPath(normalizeMcpLocalPath(path), localOrigin);
    assert.equal(target.origin, localOrigin);
    assert.equal(target.pathname, "/mcp");
  }
  assert.equal(normalizeMcpLocalPath("/authorize"), "/authorize");
});

test("relay normalizes encoded slashes only in query values for older agents without changing parsed OAuth parameters", () => {
  const raw = "/authorize?client_id=provider-client&redirect_uri=https%3A%2F%2Fcallback.mistral.ai%2Fv1%2Fintegrations_auth%2Foauth2_callback&state=part%2Ftwo&scope=files%3Aread%20files%3Awrite";
  const normalized = normalizeEncodedSlashesInQuery(raw);
  assert.equal(normalized.split("?")[0], "/authorize");
  const before = new URLSearchParams(raw.slice(raw.indexOf("?") + 1));
  const after = new URLSearchParams(normalized.slice(normalized.indexOf("?") + 1));
  assert.deepEqual([...after.entries()], [...before.entries()]);
  assert.equal(after.get("redirect_uri"), "https://callback.mistral.ai/v1/integrations_auth/oauth2_callback");
  assert.equal(after.get("state"), "part/two");
  assert.equal(normalizeEncodedSlashesInQuery("/mcp?cursor=abc"), "/mcp?cursor=abc");
});

test("public OAuth authorization route forwards encoded callback query values for existing agents", async () => {
  const query = "?client_id=provider-client&redirect_uri=https%3A%2F%2Fcallback.mistral.ai%2Fv1%2Fintegrations_auth%2Foauth2_callback&state=part%2Ftwo&scope=files%3Aread%20files%3Awrite";
  let forwardedPath = "";
  const env = {
    INSTANCES: {
      idFromName: (id) => id,
      get: () => ({
        async fetch(request) {
          forwardedPath = request.headers.get("x-forgelink-relay-local-path") || "";
          return new Response("ok", { status: 200 });
        },
      }),
    },
  };
  const response = await relayWorker.fetch(new Request(ORIGIN + COMPACT_PREFIX + "/authorize" + query), env);
  assert.equal(response.status, 200);
  assert.equal(forwardedPath.split("?")[0], "/authorize");
  const before = new URLSearchParams(query.slice(1));
  const after = new URLSearchParams(forwardedPath.slice(forwardedPath.indexOf("?") + 1));
  assert.deepEqual([...after.entries()], [...before.entries()]);
  assert.equal(after.get("redirect_uri"), "https://callback.mistral.ai/v1/integrations_auth/oauth2_callback");
  assert.equal(after.get("state"), "part/two");
});

test("installation id validation accepts UUIDv4 and rejects path injection", () => {
  assert.equal(isInstallationId(ID), true);
  assert.equal(isInstallationId("../" + ID), false);
  assert.equal(isInstallationId("76d34d56-ea0e-45de-9c6a-0421c6fdcd4g"), false);
});

test("compact installation slugs round-trip UUIDs and reject malformed or noncanonical input", () => {
  assert.equal(COMPACT_ID.length, 22);
  assert.equal(decodeCompactInstallationId(COMPACT_ID), ID);
  assert.equal(decodeCompactInstallationId("../" + COMPACT_ID), null);
  assert.equal(decodeCompactInstallationId("A".repeat(22)), null);
});

function makeTestEnvironment(connected) {
  const installation = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/status") return new Response(JSON.stringify({ connected, state: connected ? "connected" : "offline" }), { status: 200 });
      return new Response(JSON.stringify({ error: "invalid_token", error_description: "Missing Authorization header" }), {
        status: 401, headers: { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer error="invalid_token"' },
      });
    },
  };
  return { INSTANCES: { idFromName: (id) => id, get: () => installation } };
}

test("installation root is a responsive interactive connection center with live diagnostics and client setup", async () => {
  const env = makeTestEnvironment(true);
  const response = await relayWorker.fetch(new Request(ORIGIN + COMPACT_PREFIX + "/"), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  const csp = response.headers.get("content-security-policy") || "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /script-src 'nonce-[A-Za-z0-9_-]+'/);
  const html = await response.text();
  const embeddedScript = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/);
  assert.ok(embeddedScript, "connection page must include its nonce-protected client script");
  assert.doesNotThrow(() => new vm.Script(embeddedScript[1]), "embedded browser JavaScript must parse successfully");
  assert.match(embeddedScript[1], /statusUrl\.pathname\.slice/);
  assert.match(html, /ForgeLink · Workspace connection/);
  assert.match(html, /Your workspace connection/);
  assert.match(html, /PRIVATE WORKSPACE BRIDGE/);
  assert.match(html, /brand-mark/);
  assert.doesNotMatch(html, /logo\.png/);
  assert.match(html, /Desktop agent connected/);
  assert.match(html, /OAuth bearer token/);
  assert.match(html, /data-client="chatgpt"/);
  assert.match(html, /data-client="gemini"/);
  assert.match(html, /id="refresh-status"/);
  assert.match(html, /setInterval\(\(\)=>refreshStatus\(false\),15000\)/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /session renewal/);
  assert.ok(html.includes(ORIGIN + COMPACT_PREFIX + "/mcp"));
  assert.doesNotMatch(html, /agentToken|client_secret/);
});

test("status endpoint returns only safe live connection state without exposing agent credentials", async () => {
  const response = await relayWorker.fetch(new Request(ORIGIN + COMPACT_PREFIX + "/status"), makeTestEnvironment(true));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.connected, true);
  assert.equal(body.state, "connected");
  assert.equal(typeof body.checkedAt, "string");
  assert.deepEqual(Object.keys(body).sort(), ["checkedAt", "connected", "state"]);
});

test("installation root clearly shows offline state without weakening MCP endpoint authentication", async () => {
  const env = makeTestEnvironment(false);
  const rootResponse = await relayWorker.fetch(new Request(ORIGIN + COMPACT_PREFIX), env);
  assert.match(await rootResponse.text(), /Waiting for desktop/);
  const mcpResponse = await relayWorker.fetch(new Request(ORIGIN + COMPACT_PREFIX + "/mcp"), env);
  assert.equal(mcpResponse.status, 401);
  assert.match(mcpResponse.headers.get("www-authenticate") || "", /invalid_token/);
});

test("relay origin is normalized and custom paths or non-HTTPS origins are rejected", () => {
  assert.equal(normalizeRelayOrigin(ORIGIN + "/"), ORIGIN);
  assert.throws(() => normalizeRelayOrigin("http://relay.example"), /HTTPS/);
  assert.throws(() => normalizeRelayOrigin(ORIGIN + "/i/test"), /clean HTTPS origin/);
});

test("public MCP routes resolve only to the local path for the selected installation", () => {
  assert.deepEqual(routePublicPath("/i/" + ID + "/mcp"), {
    installationId: ID, prefix: PREFIX, localPath: "/mcp", mode: "proxy", clientMode: "installation-capability",
  });
  assert.equal(routePublicPath("/i/" + ID + "/authorize?client_id=x"), null);
  assert.equal(routePublicPath("/i/" + ID + "/authorize")?.localPath, "/authorize");
  assert.deepEqual(routePublicPath(COMPACT_PREFIX + "/mcp"), {
    installationId: ID, prefix: COMPACT_PREFIX, localPath: "/mcp", mode: "proxy", clientMode: "installation-capability",
  });
  assert.equal(routePublicPath("/i/" + ID + "/../../etc/passwd"), null);
  assert.equal(routePublicPath("/i/" + ID + "/%2e%2e/etc/passwd"), null);
  assert.equal(routePublicPath("/i/not-a-uuid/mcp"), null);
  assert.equal(routePublicPath("/i/" + ID + "/%2f%2fevil.example"), null);
  assert.equal(routePublicPath("/random"), null);
});

test("Gemini compatibility routes are scoped to one opaque installation capability", () => {
  assert.deepEqual(routePublicPath(COMPACT_PREFIX + "/gemini/mcp"), {
    installationId: ID,
    prefix: COMPACT_PREFIX,
    localPath: "/mcp",
    mode: "proxy",
    clientMode: "gemini-compat",
  });
  assert.deepEqual(routePublicPath(COMPACT_PREFIX + "/gemini/mcp/extra"), {
    installationId: ID,
    prefix: COMPACT_PREFIX,
    localPath: "/gemini/mcp/extra",
    mode: "proxy",
  });
});

test("resource protected-metadata discovery routes to the right local metadata endpoint", () => {
  assert.deepEqual(routePublicPath("/.well-known/oauth-protected-resource" + PREFIX + "/mcp"), {
    installationId: ID, prefix: PREFIX, localPath: "/.well-known/oauth-protected-resource/mcp", mode: "resource-metadata",
  });
  assert.deepEqual(routePublicPath("/.well-known/oauth-protected-resource" + COMPACT_PREFIX + "/mcp"), {
    installationId: ID, prefix: COMPACT_PREFIX, localPath: "/.well-known/oauth-protected-resource/mcp", mode: "resource-metadata",
  });
});

test("authorization-server and OpenID discovery are path-scoped per installation", () => {
  assert.equal(routePublicPath("/.well-known/oauth-authorization-server" + PREFIX)?.localPath, "/.well-known/oauth-authorization-server");
  assert.equal(routePublicPath("/.well-known/openid-configuration" + PREFIX)?.mode, "openid-configuration");
});

test("protected resource metadata advertises the stable per-install MCP URL and issuer", () => {
  const source = JSON.stringify({
    resource: ORIGIN + "/mcp",
    authorization_servers: [ORIGIN],
    scopes_supported: ["files:read", "files:write"],
    resource_name: "ForgeLink",
  });
  const output = rewriteResponseBody(new TextEncoder().encode(source), "application/json", "/.well-known/oauth-protected-resource/mcp", {
    publicOrigin: ORIGIN, prefix: PREFIX, mode: "resource-metadata",
  });
  const data = JSON.parse(new TextDecoder().decode(output));
  assert.equal(data.resource, ORIGIN + PREFIX + "/mcp");
  assert.deepEqual(data.authorization_servers, [ORIGIN + PREFIX]);
});

test("authorization-server metadata advertises path-scoped endpoints", () => {
  const source = JSON.stringify({
    issuer: ORIGIN,
    authorization_endpoint: ORIGIN + "/authorize",
    token_endpoint: ORIGIN + "/token",
    registration_endpoint: ORIGIN + "/register",
    revocation_endpoint: ORIGIN + "/revoke",
    code_challenge_methods_supported: ["S256"],
  });
  const output = rewriteResponseBody(new TextEncoder().encode(source), "application/json", "/.well-known/oauth-authorization-server", {
    publicOrigin: ORIGIN, prefix: PREFIX, mode: "authorization-metadata",
  });
  const data = JSON.parse(new TextDecoder().decode(output));
  assert.equal(data.issuer, ORIGIN + PREFIX);
  assert.equal(data.authorization_endpoint, ORIGIN + PREFIX + "/authorize");
  assert.equal(data.token_endpoint, ORIGIN + PREFIX + "/token");
  assert.equal(data.registration_endpoint, ORIGIN + PREFIX + "/register");
  assert.equal(data.revocation_endpoint, ORIGIN + PREFIX + "/revoke");
});

test("OAuth HTML root form actions are kept inside the installation path", () => {
  const html = '<form action="/approve"><a href="/login">Login</a><img src="/logo.png"><a href="https://provider.example/callback">External</a></form>';
  const output = rewriteResponseBody(new TextEncoder().encode(html), "text/html; charset=utf-8", "/authorize", {
    publicOrigin: ORIGIN, prefix: PREFIX, mode: "proxy",
  });
  const text = new TextDecoder().decode(output);
  assert.match(text, new RegExp('action="' + PREFIX + '/approve"'));
  assert.match(text, new RegExp('href="' + PREFIX + '/login"'));
  assert.match(text, new RegExp('src="' + PREFIX + '/logo.png"'));
  assert.match(text, /https:\/\/provider\.example\/callback/);
});

test("root OAuth redirects and challenges are rewritten per installation", () => {
  const headers = rewriteResponseHeaders({
    location: "http://127.0.0.1:24026/approve?pending=abc",
    "www-authenticate": 'Bearer resource_metadata="' + ORIGIN + '/.well-known/oauth-protected-resource"',
    "set-cookie": "oauth_state=abc; Path=/; HttpOnly",
  }, { publicOrigin: ORIGIN, localOrigin: "http://127.0.0.1:24026", prefix: PREFIX, mode: "proxy" });
  assert.equal(headers.location, ORIGIN + PREFIX + "/approve?pending=abc");
  assert.equal(headers["www-authenticate"], 'Bearer resource_metadata="' + ORIGIN + "/.well-known/oauth-protected-resource" + PREFIX + '/mcp"');
  assert.match(headers["set-cookie"], new RegExp("Path=" + PREFIX.replaceAll("/", "\\/") + "/"));
});

test("scoped local viewer cookies stay scoped to their public installation route", () => {
  const headers = rewriteResponseHeaders({
    "set-cookie": "forgelink_video_session=abc; Path=/share/video_abc; HttpOnly; Secure; SameSite=Lax",
  }, { publicOrigin: ORIGIN, localOrigin: "http://127.0.0.1:24026", prefix: PREFIX, mode: "proxy" });
  assert.equal(headers["set-cookie"], "forgelink_video_session=abc; Path=" + PREFIX + "/share/video_abc; HttpOnly; Secure; SameSite=Lax");
});

test("OpenID discovery redirect points to the RFC path-scoped OAuth metadata URL", () => {
  const headers = rewriteResponseHeaders({ location: "/.well-known/oauth-authorization-server" }, {
    publicOrigin: ORIGIN, prefix: PREFIX, mode: "openid-configuration",
  });
  assert.equal(headers.location, ORIGIN + "/.well-known/oauth-authorization-server" + PREFIX);
});

test("external OAuth callback redirects remain provider-neutral and unchanged", () => {
  const callbacks = [
    "https://callback.mistral.ai/v1/integrations_auth/oauth2_callback?code=fake-code&state=fake-state",
    "https://ai.example.net/oauth/callback?code=fake-code&state=fake-state",
    "http://127.0.0.1:49152/callback?code=fake-code&state=fake-state",
  ];
  for (const callback of callbacks) {
    const headers = rewriteResponseHeaders({ location: callback }, {
      publicOrigin: ORIGIN, localOrigin: "http://127.0.0.1:24026", prefix: PREFIX, mode: "proxy",
    });
    assert.equal(headers.location, callback, "provider-owned callback URL must not be rewritten");
  }
});

test("explicit local-agent failures are not mislabeled as response-header timeouts", async () => {
  let relay;
  const socket = {
    readyState: 1,
    deserializeAttachment: () => ({ role: "agent", authorized: true }),
    send(raw) {
      const message = JSON.parse(raw);
      if (message.type !== "http_request") return;
      queueMicrotask(() => {
        void relay.webSocketMessage(socket, JSON.stringify({
          type: "http_response_error",
          requestId: message.requestId,
          error: "The local ForgeLink server could not complete the request.",
        }));
      });
    },
  };
  relay = new ForgeLinkRelay({ getWebSockets: () => [socket] }, {});
  const response = await relay.fetch(new Request("https://relay.internal/http", {
    headers: {
      "x-forgelink-relay-id": ID,
      "x-forgelink-relay-prefix": PREFIX,
      "x-forgelink-relay-origin": ORIGIN,
      "x-forgelink-relay-local-path": "/authorize?client_id=synthetic&code=never-expose",
      "x-forgelink-relay-mode": "proxy",
    },
  }));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {
    error: "The local ForgeLink server could not complete the request.",
  });
});
