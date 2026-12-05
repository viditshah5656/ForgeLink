import test from "node:test";
import assert from "node:assert/strict";
import gateway from "./_worker.js";
const OLD = "https://forgelink-relay.viditshah5656.workers.dev";
const PUBLIC = "https://forgelink.pages.dev";

test("OAuth resource metadata advertises the branded Pages origin", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (request, options) => {
    assert.equal(new URL(request.url).origin, OLD);
    assert.equal(new URL(request.url).pathname, "/.well-known/oauth-protected-resource/i/abc/mcp");
    assert.equal(options.redirect, "manual");
    return new Response(JSON.stringify({ resource: OLD + "/i/abc/mcp", authorization_servers: [OLD + "/i/abc"], resource_name: "ForgeLink" }), { headers: { "content-type": "application/json", etag: "old" } });
  };
  try {
    const response = await gateway.fetch(new Request(PUBLIC + "/.well-known/oauth-protected-resource/i/abc/mcp"));
    const body = await response.json();
    assert.equal(body.resource, PUBLIC + "/i/abc/mcp");
    assert.deepEqual(body.authorization_servers, [PUBLIC + "/i/abc"]);
    assert.equal(body.resource_name, "ForgeLink");
    assert.equal(response.headers.get("etag"), null);
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally { globalThis.fetch = previousFetch; }
});
test("OAuth redirects and authorization challenges use the public origin", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 302, headers: {
    location: OLD + "/i/abc/authorize?client_id=test",
    "www-authenticate": 'Bearer resource_metadata="' + OLD + '/.well-known/oauth-protected-resource/i/abc/mcp"',
  } });
  try {
    const response = await gateway.fetch(new Request(PUBLIC + "/i/abc/mcp"));
    assert.equal(response.headers.get("location"), PUBLIC + "/i/abc/authorize?client_id=test");
    assert.equal(response.headers.get("www-authenticate"), 'Bearer resource_metadata="' + PUBLIC + '/.well-known/oauth-protected-resource/i/abc/mcp"');
  } finally { globalThis.fetch = previousFetch; }
});
test("MCP responses are forwarded unmodified", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("mcp-stream", { headers: { "content-type": "application/json" } });
  try { assert.equal(await (await gateway.fetch(new Request(PUBLIC + "/i/abc/mcp"))).text(), "mcp-stream"); }
  finally { globalThis.fetch = previousFetch; }
});
test("Pages root serves the website with restrictive security headers", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("site assets must not hit the MCP relay"); };
  const requested = [];
  const env = { ASSETS: { fetch: async request => { requested.push(new URL(request.url).pathname); return new Response("<h1>Your workspace</h1>", { headers: { "content-type": "text/html; charset=utf-8" } }); } } };
  try {
    const response = await gateway.fetch(new Request(PUBLIC + "/"), env);
    assert.equal(response.status, 200); assert.deepEqual(requested, ["/index.html"]);
    assert.match(await response.text(), /Your workspace/);
    assert.match(response.headers.get("content-security-policy") || "", /default-src 'self'/);
    assert.match(response.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
  } finally { globalThis.fetch = previousFetch; }
});
test("Docs clean paths resolve to the expected static pages", async () => {
  const requested = [];
  const env = { ASSETS: { fetch: async request => { requested.push(new URL(request.url).pathname); return new Response("security docs"); } } };
  const response = await gateway.fetch(new Request(PUBLIC + "/docs/security/"), env);
  assert.equal(await response.text(), "security docs"); assert.deepEqual(requested, ["/security.html"]);
});
test("OAuth authorize remains proxied and does not return public-site assets", async () => {
  const previousFetch = globalThis.fetch;
  let target;
  globalThis.fetch = async request => { target = new URL(request.url); return new Response(JSON.stringify({ error: "invalid_request" }), { status: 400, headers: { "content-type": "application/json" } }); };
  try {
    const response = await gateway.fetch(new Request(PUBLIC + "/i/install-123/authorize"), { ASSETS: { fetch: async () => { throw new Error("authorization must be proxied"); } } });
    assert.equal(response.status, 400); assert.equal(target.origin, OLD); assert.equal(target.pathname, "/i/install-123/authorize");
    assert.match(await response.text(), /invalid_request/);
  } finally { globalThis.fetch = previousFetch; }
});
test("static-site writes are rejected", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("POST must not reach relay"); };
  try {
    const response = await gateway.fetch(new Request(PUBLIC + "/", { method: "POST", body: "test" }), { ASSETS: { fetch: async () => new Response("") } });
    assert.equal(response.status, 405); assert.equal(response.headers.get("allow"), "GET, HEAD");
  } finally { globalThis.fetch = previousFetch; }
});