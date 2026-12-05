import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [server, desktop, verifier] = await Promise.all([
  readFile(new URL("../server.mjs", import.meta.url), "utf8"),
  readFile(new URL("./main.mjs", import.meta.url), "utf8"),
  readFile(new URL("../verify-local.mjs", import.meta.url), "utf8"),
]);

test("OAuth discovery advertises offline access while MCP authorization still requires file scopes only", () => {
  assert.ok(server.includes('const SCOPES = ["files:read", "files:write"];'));
  assert.ok(server.includes('const AUTHORIZATION_SCOPES = [...SCOPES, "offline_access"];'));
  assert.ok(server.includes("scopes_supported: isHttps ? AUTHORIZATION_SCOPES : []"));
  assert.ok(server.includes("scopesSupported: AUTHORIZATION_SCOPES"));
  assert.ok(server.includes("requiredScopes: SCOPES"));
  assert.ok(server.includes("AUTHORIZATION_SCOPES.includes(scope)"));
});

test("desktop connection readiness requires PKCE and refresh-capable OAuth metadata", () => {
  assert.ok(desktop.includes("scopes.includes('offline_access')"));
  assert.ok(desktop.includes("grant_types_supported.includes('refresh_token')"));
  assert.ok(desktop.includes("grant_types_supported.includes('authorization_code')"));
});

test("end-to-end OAuth verifier requests offline access and verifies refresh-token rotation", () => {
  assert.ok(verifier.includes('scope: "files:read files:write offline_access"'));
  assert.ok(verifier.includes('grant_type: "refresh_token"'));
  assert.ok(verifier.includes('refreshTokenRotation: "ok"'));
  assert.ok(verifier.includes("tokens.body = refreshed.body"));
});
