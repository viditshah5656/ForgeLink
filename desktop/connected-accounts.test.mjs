import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNT_PROVIDERS,
  ConnectedAccountsTracker,
  classifyAccountProvider,
  mapLocalClientIdToProviderId,
  summarizeConnectedAccounts,
} from './connected-accounts.mjs';

test('classifies Google Gemini, ChatGPT OpenAI, Claude, and IDE clients separately', () => {
  assert.equal(
    classifyAccountProvider({ clientName: 'Gemini Web', redirectUris: ['https://gemini.google.com/oauth/callback'] }).id,
    'google-gemini',
  );
  assert.equal(
    classifyAccountProvider({ clientName: 'Google', redirectUris: ['https://oauth-redirect.googleusercontent.com', 'https://oauth-redirect-test.googleusercontent.com'] }).id,
    'google-gemini',
  );
  assert.equal(
    classifyAccountProvider({ clientName: 'ChatGPT', redirectUris: ['https://chatgpt.com/connector_platform_oauth_redirect'] }).id,
    'openai-chatgpt',
  );
  assert.equal(
    classifyAccountProvider({ clientName: 'Claude', redirectUris: ['https://claude.ai/api/mcp/auth_callback'] }).id,
    'anthropic-claude',
  );
  assert.equal(
    classifyAccountProvider({ clientInfo: { name: 'Cursor' } }).id,
    'cursor',
  );
  assert.equal(
    classifyAccountProvider({ clientInfo: { name: 'Visual Studio Code' } }).id,
    'vscode',
  );
  assert.equal(
    classifyAccountProvider({ clientName: 'Custom Automation' }).id,
    'other',
  );
});

test('maps local CLI and IDE client IDs to provider IDs', () => {
  assert.equal(mapLocalClientIdToProviderId('gemini-cli'), 'google-gemini');
  assert.equal(mapLocalClientIdToProviderId('codex-cli'), 'openai-chatgpt');
  assert.equal(mapLocalClientIdToProviderId('claude-code'), 'anthropic-claude');
  assert.equal(mapLocalClientIdToProviderId('cursor'), 'cursor');
  assert.equal(mapLocalClientIdToProviderId('unknown'), 'other');
  assert.ok(ACCOUNT_PROVIDERS['google-gemini'].name === 'Google Gemini');
  assert.ok(ACCOUNT_PROVIDERS['openai-chatgpt'].vendor === 'OpenAI');
});

test('tracker builds separate account records without exposing raw tokens', () => {
  const now = Date.UTC(2026, 10, 19, 12, 0, 0);
  const tracker = new ConnectedAccountsTracker({ activeWindowMs: 10 * 60_000 });

  tracker.recordMcpActivity({
    clientId: 'client-gemini-1',
    clientInfo: { name: 'Gemini Web', version: '2.0.0' },
    method: 'tools/call',
    toolName: 'backend_status',
    endpoint: 'https://relay.example.com/mcp',
    nowMs: now - 60_000,
  });

  const snap = tracker.snapshot({
    oauthClients: [
      {
        client_id: 'client-gemini-1',
        client_name: 'Google Gemini',
        redirect_uris: ['https://gemini.google.com/callback'],
        client_id_issued_at: Math.floor((now - 3600_000) / 1000),
      },
      {
        client_id: 'client-openai-1',
        client_name: 'ChatGPT',
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        client_id_issued_at: Math.floor((now - 7200_000) / 1000),
      },
    ],
    accessTokens: [
      { clientId: 'client-gemini-1', scopes: ['files:read', 'files:write'], expiresAt: now + 3600_000 },
    ],
    refreshTokens: [
      { clientId: 'client-openai-1', scopes: ['files:read', 'files:write'], expiresAt: now + 86400_000 },
    ],
    nowMs: now,
  });

  assert.equal(snap.accounts.length, 2);
  const gemini = snap.accounts.find((a) => a.providerId === 'google-gemini');
  const chatgpt = snap.accounts.find((a) => a.providerId === 'openai-chatgpt');
  assert.ok(gemini);
  assert.ok(chatgpt);
  assert.equal(gemini.status, 'connected');
  assert.equal(gemini.requestCount, 1);
  assert.equal(gemini.lastTool, 'backend_status');
  assert.deepEqual(gemini.redirectHosts, ['gemini.google.com']);
  assert.equal(chatgpt.status, 'authorized');
  assert.deepEqual(chatgpt.redirectHosts, ['chatgpt.com']);
  assert.equal(JSON.stringify(snap).includes('access_token'), false);
  assert.equal(JSON.stringify(snap).includes('refresh_token'), false);

  const summary = summarizeConnectedAccounts(snap.accounts);
  assert.equal(summary.total, 2);
  assert.equal(summary.connectedCount, 1);
  assert.equal(summary.authorizedCount, 1);
  assert.equal(summary.providerCount, 2);
});
