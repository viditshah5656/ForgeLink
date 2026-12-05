import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
import { CONNECTOR_PLATFORMS, LOCAL_MCP_ENDPOINT, buildConnectorProfile, normalizeMcpEndpoint } from './connector-catalog.mjs';

const publicEndpoint = 'https://forgelink.example.com/mcp';

test('all supported clients target one normalized ForgeLink MCP endpoint', () => {
  const profiles = CONNECTOR_PLATFORMS.map((platform) =>
    buildConnectorProfile(platform.id, platform.requiresPublicHttps ? publicEndpoint : LOCAL_MCP_ENDPOINT));
  assert.equal(profiles.length, 11);
  assert.ok(profiles.every((profile) => profile.endpoint.endsWith('/mcp')));
  assert.deepEqual(profiles.filter((profile) => profile.requiresPublicHttps).map((profile) => profile.platformId), ['chatgpt', 'claude', 'gemini-web']);
});
test('ChatGPT and Claude use endpoint-only keyless OAuth setup', () => {
  for (const platformId of ['chatgpt', 'claude']) {
    const profile = buildConnectorProfile(platformId, publicEndpoint);
    assert.equal(profile.value, publicEndpoint);
    assert.match(profile.instructions, /authoriz/i);
    assert.doesNotMatch(profile.value, /api[_-]?key|sk-[A-Za-z0-9]/i);
  }
});
test('Gemini Web uses a public HTTPS custom-app URL, not a CLI command', () => {
  const profile = buildConnectorProfile('gemini-web', publicEndpoint);
  assert.equal(profile.format, 'Endpoint URL');
  assert.equal(profile.value, publicEndpoint);
  assert.match(profile.instructions, /Settings.*Connected Apps.*Custom apps/i);
  assert.match(profile.instructions, /Keep Activity/i);
  assert.match(profile.instructions, /United States/i);
  assert.match(profile.instructions, /@/);
  assert.throws(() => buildConnectorProfile('gemini-web', LOCAL_MCP_ENDPOINT), /publicly reachable HTTPS/i);
});

test('Codex CLI profile uses the native HTTP MCP registration command', () => {
  const profile = buildConnectorProfile('codex-cli', LOCAL_MCP_ENDPOINT);
  assert.equal(profile.format, 'Terminal command');
  assert.match(profile.value, /^codex mcp add forgelink --url /);
  assert.ok(profile.value.includes(LOCAL_MCP_ENDPOINT));
  assert.doesNotMatch(profile.value, /api[_-]?key|sk-[A-Za-z0-9]/i);
});
test('Gemini CLI uses the supported HTTP MCP registration command', () => {
  const profile = buildConnectorProfile('gemini-cli', publicEndpoint);
  assert.match(profile.value, /^gemini mcp add --scope user --transport http forge-link /);
  assert.ok(!profile.value.includes("--trust"));
  assert.ok(profile.value.includes(publicEndpoint));
});
test('Cursor, VS Code, Windsurf and Cline use client-specific configuration shapes', () => {
  const cursor = JSON.parse(buildConnectorProfile('cursor', LOCAL_MCP_ENDPOINT).value);
  const vscode = JSON.parse(buildConnectorProfile('vscode', LOCAL_MCP_ENDPOINT).value);
  const windsurf = JSON.parse(buildConnectorProfile('windsurf', LOCAL_MCP_ENDPOINT).value);
  const cline = JSON.parse(buildConnectorProfile('cline', LOCAL_MCP_ENDPOINT).value);
  const generic = JSON.parse(buildConnectorProfile('generic', LOCAL_MCP_ENDPOINT).value);
  assert.equal(cursor.mcpServers.forgelink.url, LOCAL_MCP_ENDPOINT);
  assert.equal(vscode.servers.forgelink.url, LOCAL_MCP_ENDPOINT);
  assert.equal(vscode.servers.forgelink.type, 'http');
  assert.equal(windsurf.mcpServers.forgelink.serverUrl, LOCAL_MCP_ENDPOINT);
  assert.equal(cline.mcpServers.forgelink.type, 'streamableHttp');
  assert.equal(generic.mcpServers['forge-link'].url, LOCAL_MCP_ENDPOINT);
});
test('Claude Code profile uses an HTTP MCP registration command', () => {
  const profile = buildConnectorProfile('claude-code', LOCAL_MCP_ENDPOINT);
  assert.match(profile.value, /^claude mcp add --transport http forgelink /);
  assert.ok(profile.value.includes(LOCAL_MCP_ENDPOINT));
});
test('normalizes base URLs to the shared MCP path', () => {
  assert.equal(normalizeMcpEndpoint('https://example.com/'), 'https://example.com/mcp');
  assert.equal(normalizeMcpEndpoint('http://127.0.0.1:24024'), LOCAL_MCP_ENDPOINT);
});
test('prevents remote web clients from using loopback endpoints', () => {
  for (const platformId of ['chatgpt', 'claude', 'gemini-web']) {
    assert.throws(() => buildConnectorProfile(platformId, LOCAL_MCP_ENDPOINT), /publicly reachable HTTPS/i);
  }
});
test('rejects remote cleartext HTTP and endpoint-embedded credentials', () => {
  assert.throws(() => normalizeMcpEndpoint('http://example.com/mcp'), /must use HTTPS/i);
  assert.throws(() => normalizeMcpEndpoint('https://user:pass@example.com/mcp'), /Credentials must not be embedded/i);
  assert.throws(() => normalizeMcpEndpoint('https://example.com/mcp?token=secret'), /query string/i);
});
test('rejects unsupported schemes and connector identifiers', () => {
  assert.throws(() => normalizeMcpEndpoint('file:///tmp/mcp'), /HTTP\(S\)/i);
  assert.throws(() => buildConnectorProfile('unknown-client', publicEndpoint), /supported connector/i);
});
test('public Quick Tunnel forces OAuth mode instead of inheriting local no-auth', () => {
  const script = readFileSync(path.join(here, '..', 'start-mcp.ps1'), 'utf8');
  assert.match(script, /if\s*\(\$QuickPublic\)[\s\S]*?\$env:NO_AUTH\s*=\s*"0"/i);
});
test('universal connector helpers are packaged for Windows clients', () => {
  const targets = readFileSync(path.join(here, 'build-targets.cjs'), 'utf8');
  const launcher = readFileSync(path.join(here, '..', 'start-universal-ai-connector.ps1'), 'utf8');
  assert.match(targets, /start-universal-ai-connector\.ps1/);
  assert.match(targets, /stop-universal-ai-connector\.ps1/);
  assert.match(launcher, /backend-entry\.mjs/);
  assert.match(launcher, /NO_AUTH=0/);
});
test('rejects obvious private and loopback addresses for remote clients', () => {
  for (const endpoint of ['https://127.0.0.2/mcp', 'https://192.168.1.15/mcp', 'https://172.20.1.2/mcp', 'https://forgelink.local/mcp']) {
    for (const platformId of ['chatgpt', 'claude', 'gemini-web']) {
      assert.throws(() => buildConnectorProfile(platformId, endpoint), /publicly reachable HTTPS/i);
    }
  }
});
