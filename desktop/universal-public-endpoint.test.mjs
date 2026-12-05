import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isQuickTunnelUrl, normalizeStablePublicUrl, normalizeCloudflareTunnelToken, normalizeOAuthPassword } from './universal-public-endpoint.mjs';

test('normalizes an HTTPS public origin and accepts trailing slash', () => {
  assert.equal(normalizeStablePublicUrl('https://MCP.Example.com/'), 'https://mcp.example.com');
});
test('classifies active Quick Tunnel URLs as temporary without mistaking owned domains for Quick Tunnels', () => {
  assert.equal(isQuickTunnelUrl('https://word-word.trycloudflare.com'), true);
  assert.equal(isQuickTunnelUrl('https://trycloudflare.com'), true);
  assert.equal(isQuickTunnelUrl('https://mcp.example.com'), false);
  assert.equal(isQuickTunnelUrl('http://word-word.trycloudflare.com'), false);
  assert.equal(isQuickTunnelUrl('not-a-url'), false);
  assert.throws(() => normalizeStablePublicUrl('https://word-word.trycloudflare.com'), /temporary/i);
});

test('the public endpoint UI warns users that Quick Tunnel URLs live only while the tunnel is running', async () => {
  const main = await readFile(new URL('./main.mjs', import.meta.url), 'utf8');
  const renderer = await readFile(new URL('./renderer/src/main.js', import.meta.url), 'utf8');
  assert.match(main, /buildInstallationEndpoint\(relayOrigin, identity\.installationId\)/);
  assert.match(renderer, /runtime\.endpointStability==='temporary'/);
  assert.match(renderer, /A legacy Quick Tunnel can change after restart/i);
  assert.match(renderer, /No customer-owned domain, Cloudflare login, or tunnel token is required/i);
  assert.doesNotMatch(renderer, /connector-cloudflare-token|connector-fixed-host|apply-fixed-connector-settings/);
});
test('rejects non-HTTPS and local hostnames', () => {
  assert.throws(() => normalizeStablePublicUrl('http://mcp.example.com'), /HTTPS/);
  assert.throws(() => normalizeStablePublicUrl('https://localhost'), /public domain/i);
});
test('rejects path, credential, query, and nonstandard port in origin', () => {
  for (const value of ['https://mcp.example.com/mcp','https://user:pass@mcp.example.com','https://mcp.example.com?token=secret','https://mcp.example.com:8443']) assert.throws(() => normalizeStablePublicUrl(value));
});
test('requires a full hostname instead of a bare label or IP address', () => {
  assert.throws(() => normalizeStablePublicUrl('https://forgelink'));
  assert.throws(() => normalizeStablePublicUrl('https://192.0.2.3'));
});
test('requires a plausible Cloudflare tunnel token without whitespace', () => {
  assert.throws(() => normalizeCloudflareTunnelToken('short'));
  assert.throws(() => normalizeCloudflareTunnelToken('a'.repeat(40) + ' bad'));
  assert.equal(normalizeCloudflareTunnelToken('eyJ' + 'a'.repeat(40)).length, 43);
});
test('accepts long OAuth passwords and rejects unsafe or short inputs', () => {
  assert.equal(normalizeOAuthPassword('correct-horse-battery!'), 'correct-horse-battery!');
  assert.throws(() => normalizeOAuthPassword('short'));
  assert.throws(() => normalizeOAuthPassword(' leading-and-trailing '));
  assert.throws(() => normalizeOAuthPassword('twelve-characters\n'));
});
test('tracks the active connector password separately from the saved next-start password', async () => {
  const start = await readFile(new URL('../start-universal-ai-connector.ps1', import.meta.url), 'utf8');
  const stop = await readFile(new URL('../stop-universal-ai-connector.ps1', import.meta.url), 'utf8');
  assert.match(start, /active-authorization-password\.txt/);
  assert.match(start, /Set-Content -LiteralPath \$ActivePasswordFile -Value \$password/);
  assert.match(start, /Protect-File \$ActivePasswordFile \$identity/);
  assert.match(start, /Remove-Item -LiteralPath \$ActivePasswordFile/);
  assert.match(stop, /active-authorization-password\.txt/);
  assert.match(stop, /Remove-Item -LiteralPath \$activePasswordFile/);
});

test('public connector is not marked ready until OAuth discovery, DCR, and PKCE are advertised', async () => {
  const start = await readFile(new URL('../start-universal-ai-connector.ps1', import.meta.url), 'utf8');
  assert.match(start, /\.well-known\/oauth-protected-resource/);
  assert.match(start, /\.well-known\/oauth-authorization-server/);
  assert.match(start, /registration_endpoint/);
  assert.match(start, /authorization_endpoint/);
  assert.match(start, /token_endpoint/);
  assert.match(start, /code_challenge_methods_supported/);
  assert.match(start, /S256/);
  assert.match(start, /oauthVerified\s*=\s*\$true/);
});
