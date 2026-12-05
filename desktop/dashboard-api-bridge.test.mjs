import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { isTrustedDashboardRenderer, prepareDashboardApiRequest, requestDashboardApi } from "./dashboard-api-bridge.mjs";

test("builds a loopback-only request and preserves the local control token", () => {
  const request = prepareDashboardApiRequest({
    path: "/directory?path=" + encodeURIComponent("C:\\Coding\\ForgeLink"),
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "x-forgelink-local-control": "local-owner-token" },
    body: JSON.stringify({ sample: true }),
  });
  assert.equal(new URL(request.url).origin, "http://127.0.0.1:24025");
  assert.equal(new URL(request.url).pathname, "/dashboard/api/directory");
  assert.equal(new URL(request.url).searchParams.get("path"), "C:\\Coding\\ForgeLink");
  assert.equal(request.method, "POST");
  assert.equal(request.headers["x-forgelink-local-control"], "local-owner-token");
});

test("rejects external paths, traversal, encoded traversal, fragments, and backslashes", () => {
  for (const route of ["https://example.com/", "//example.com/status", "/../status", "/%2e%2e/status",
    "/%252e%252e/status", "/status#fragment", "/status\\other", "/status//other"]) {
    assert.throws(() => prepareDashboardApiRequest({ path: route }), /Dashboard API path/);
  }
});

test("rejects unsupported methods, unapproved headers, header injection, and GET bodies", () => {
  assert.throws(() => prepareDashboardApiRequest({ path: "/status", method: "OPTIONS" }), /method is not allowed/);
  assert.throws(() => prepareDashboardApiRequest({ path: "/status", headers: { cookie: "a=b" } }), /header is not allowed/);
  assert.throws(() => prepareDashboardApiRequest({ path: "/status", headers: { accept: "application/json\r\nx-injected: yes" } }), /header value is invalid/);
  assert.throws(() => prepareDashboardApiRequest({ path: "/status", body: "{}" }), /GET dashboard API requests cannot include a body/);
  assert.throws(() => prepareDashboardApiRequest({ path: "/status", body: { unsafe: true }, method: "POST" }), /body must be a string/);
});

test("bounds request and response sizes", async () => {
  assert.throws(() => prepareDashboardApiRequest({ path: "/status", method: "POST", body: "x".repeat(1024 * 1024 + 1) }), /1 MiB limit/);
  await assert.rejects(requestDashboardApi({ path: "/status" }, {
    maxResponseBytes: 3, fetchImpl: async () => new Response("long response", { status: 200 }),
  }), /response exceeds the configured size limit/);
});

test("does not follow redirects and returns the bounded JSON response", async () => {
  let captured;
  const result = await requestDashboardApi({ path: "/status" }, {
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ server: "online" }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(captured.url, "http://127.0.0.1:24025/dashboard/api/status");
  assert.equal(captured.options.redirect, "manual");
  assert.deepEqual(JSON.parse(result.bodyText), { server: "online" });
  const redirect = await requestDashboardApi({ path: "/status" }, {
    fetchImpl: async () => new Response("redirect blocked", { status: 302, headers: { location: "https://example.com/" } }),
  });
  assert.equal(redirect.ok, false);
  assert.equal(redirect.status, 302);
});

function trustedFixture(url) {
  const frame = { url };
  const contents = { mainFrame: frame, getURL: () => url };
  return { event: { sender: contents, senderFrame: frame }, mainWindow: { webContents: contents, isDestroyed: () => false }, contents };
}

test("accepts only the exact packaged renderer main frame", () => {
  const fallbackPath = path.resolve("desktop", "renderer", "dist", "index.html");
  const url = pathToFileURL(fallbackPath).href;
  const fixture = trustedFixture(url);
  assert.equal(isTrustedDashboardRenderer(fixture.event, fixture.mainWindow, { fallbackPath }), true);
  assert.equal(isTrustedDashboardRenderer({ ...fixture.event, sender: {} }, fixture.mainWindow, { fallbackPath }), false);
  assert.equal(isTrustedDashboardRenderer({ sender: fixture.contents, senderFrame: { url } }, fixture.mainWindow, { fallbackPath }), false);
  assert.equal(isTrustedDashboardRenderer(fixture.event, fixture.mainWindow, { fallbackPath: path.resolve("elsewhere.html") }), false);
});

test("accepts only the exact configured loopback development URL", () => {
  const url = "http://localhost:5173/";
  const fixture = trustedFixture(url);
  assert.equal(isTrustedDashboardRenderer(fixture.event, fixture.mainWindow, { fallbackPath: "", developmentUrl: url }), true);
  assert.equal(isTrustedDashboardRenderer(fixture.event, fixture.mainWindow, { fallbackPath: "", developmentUrl: "http://localhost:5174/" }), false);
  assert.equal(isTrustedDashboardRenderer(fixture.event, fixture.mainWindow, { fallbackPath: "", developmentUrl: "https://localhost:5173/" }), false);
});
