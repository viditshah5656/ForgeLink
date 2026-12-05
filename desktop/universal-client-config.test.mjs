import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MANAGED_LOCAL_MCP_CLIENTS,
  resolveLocalMcpClientConfigPath,
  inspectLocalMcpClient,
  setLocalMcpClientEnabled,
} from './universal-client-config.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'forgelink-mcp-config-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, file: path.join(root, 'client-settings.json') };
}

test('every supported local client has a stable, user-scoped config path', () => {
  assert.equal(MANAGED_LOCAL_MCP_CLIENTS.length, 5);
  assert.match(resolveLocalMcpClientConfigPath('gemini-cli', { home: 'C:\\Users\\Vidit', platform: 'win32', env: {} }), /\\.gemini\\settings\.json$/);
  assert.match(resolveLocalMcpClientConfigPath('cursor', { home: 'C:\\Users\\Vidit', platform: 'win32', env: {} }), /\\.cursor\\mcp\.json$/);
  assert.match(resolveLocalMcpClientConfigPath('vscode', { home: 'C:\\Users\\Vidit', platform: 'win32', env: { APPDATA: 'C:\\Users\\Vidit\\AppData\\Roaming' } }), /Code\\User\\mcp\.json$/);
  assert.match(resolveLocalMcpClientConfigPath('windsurf', { home: 'C:\\Users\\Vidit', platform: 'win32', env: {} }), /\\.codeium\\windsurf\\mcp_config\.json$/);
  assert.match(resolveLocalMcpClientConfigPath('cline', { home: 'C:\\Users\\Vidit', platform: 'win32', env: {} }), /\\.cline\\data\\settings\\cline_mcp_settings\.json$/);
});

test('Connect writes each client-specific HTTP configuration shape and preserves other MCP servers', async (t) => {
  const endpoint = 'https://example.trycloudflare.com/mcp';
  for (const client of MANAGED_LOCAL_MCP_CLIENTS) {
    const { file } = await fixture(t);
    await fs.writeFile(file, JSON.stringify({ mcpServers: { other: { url: 'https://other.example/mcp' } }, servers: { other: { type: 'http', url: 'https://other.example/mcp' } } }, null, 2));
    const result = await setLocalMcpClientEnabled({ clientId: client.id, endpoint, enabled: true, configPathOverride: file });
    assert.equal(result.configured, true);
    const written = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(written[client.container].forgelink[client.endpointField], endpoint, client.id);
    if (client.type) assert.equal(written[client.container].forgelink.type, client.type);
    const backup = await fs.readFile(file + '.forgelink-backup', 'utf8');
    assert.match(backup, /https:\/\/other\.example\/mcp/);
  }
});

test('Disconnect removes only ForgeLink and preserves unrelated client settings', async (t) => {
  const { file } = await fixture(t);
  await fs.writeFile(file, JSON.stringify({ mcpServers: { forgelink: { httpUrl: 'https://old.example/mcp' }, other: { url: 'https://other.example/mcp' } } }, null, 2));
  const result = await setLocalMcpClientEnabled({ clientId: 'gemini-cli', endpoint: 'https://new.example/mcp', enabled: false, managedByForgeLink: true, configPathOverride: file });
  assert.equal(result.configured, false);
  const written = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(written.mcpServers.forgelink, undefined);
  assert.equal(written.mcpServers.other.url, 'https://other.example/mcp');
});

test('refuses to overwrite any existing same-named connector not owned by ForgeLink', async (t) => {
  const { file } = await fixture(t);
  await fs.writeFile(file, JSON.stringify({ mcpServers: { forgelink: { url: 'https://existing.example/mcp' }, other: { command: 'other' } } }, null, 2));
  await assert.rejects(
    setLocalMcpClientEnabled({ clientId: 'cursor', endpoint: 'https://new.example/mcp', enabled: true, configPathOverride: file }),
    /Rename that entry first/i,
  );
  const written = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(written.mcpServers.forgelink.url, 'https://existing.example/mcp');
});

test('parses VS Code JSONC comments and trailing commas while preserving settings on write', async (t) => {
  const { file } = await fixture(t);
  await fs.writeFile(file, '{\n // keep user settings\n "servers": {"other": {"type": "http", "url": "https://other.example/mcp",},},\n}\n');
  await setLocalMcpClientEnabled({ clientId: 'vscode', endpoint: 'https://example.trycloudflare.com/mcp', enabled: true, configPathOverride: file });
  const written = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(written.servers.other.url, 'https://other.example/mcp');
  assert.equal(written.servers.forgelink.url, 'https://example.trycloudflare.com/mcp');
});

test('invalid configuration is left untouched', async (t) => {
  const { file } = await fixture(t);
  const original = '{ this is not JSON';
  await fs.writeFile(file, original);
  await assert.rejects(
    setLocalMcpClientEnabled({ clientId: 'cline', endpoint: 'https://example.trycloudflare.com/mcp', enabled: true, configPathOverride: file }),
    /left .* untouched/i,
  );
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('rejects unknown clients and non-HTTP remote endpoints', async (t) => {
  const { file } = await fixture(t);
  await assert.rejects(setLocalMcpClientEnabled({ clientId: 'powershell', endpoint: 'https://example.com/mcp', enabled: true, configPathOverride: file }), /allowlisted/i);
  await assert.rejects(setLocalMcpClientEnabled({ clientId: 'cursor', endpoint: 'http://example.com/mcp', enabled: true, configPathOverride: file }), /HTTPS/i);
});
