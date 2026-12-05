import { isGeminiOAuthClient } from './gemini-mcp-profile.mjs';

export const ACCOUNT_PROVIDERS = Object.freeze({
  'google-gemini': {
    id: 'google-gemini',
    name: 'Google Gemini',
    vendor: 'Google',
    accent: '#4285F4',
    badge: 'Gemini',
  },
  'openai-chatgpt': {
    id: 'openai-chatgpt',
    name: 'ChatGPT',
    vendor: 'OpenAI',
    accent: '#10A37F',
    badge: 'OpenAI',
  },
  'anthropic-claude': {
    id: 'anthropic-claude',
    name: 'Claude',
    vendor: 'Anthropic',
    accent: '#D97757',
    badge: 'Anthropic',
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor',
    vendor: 'Anysphere',
    accent: '#38BDF8',
    badge: 'IDE',
  },
  vscode: {
    id: 'vscode',
    name: 'Visual Studio Code',
    vendor: 'Microsoft',
    accent: '#007ACC',
    badge: 'IDE',
  },
  windsurf: {
    id: 'windsurf',
    name: 'Windsurf',
    vendor: 'Codeium',
    accent: '#09B6A2',
    badge: 'IDE',
  },
  cline: {
    id: 'cline',
    name: 'Cline',
    vendor: 'Cline',
    accent: '#A855F7',
    badge: 'IDE Agent',
  },
  other: {
    id: 'other',
    name: 'Other MCP Client',
    vendor: 'External MCP',
    accent: '#94A3B8',
    badge: 'MCP',
  },
});

function extractRedirectHosts(redirectUris) {
  if (!Array.isArray(redirectUris)) return [];
  const hosts = new Set();
  for (const raw of redirectUris) {
    try {
      const parsed = new URL(String(raw));
      if (parsed.host) hosts.add(parsed.host.toLowerCase());
    } catch {}
  }
  return [...hosts];
}

export function classifyAccountProvider({
  providerId,
  clientName,
  clientId,
  redirectUris,
  clientInfo,
  userAgent,
} = {}) {
  if (providerId && ACCOUNT_PROVIDERS[providerId]) {
    return ACCOUNT_PROVIDERS[providerId];
  }

  const redirectHosts = extractRedirectHosts(redirectUris);
  const haystack = [
    clientName,
    clientId,
    clientInfo?.name,
    clientInfo?.title,
    clientInfo?.description,
    userAgent,
    ...redirectHosts,
  ]
    .filter((value) => typeof value === 'string' && value.trim())
    .join(' ')
    .toLowerCase();

  if (isGeminiOAuthClient({ client_name: clientName, redirect_uris: redirectUris }) ||
      /\b(gemini|bard|aistudio|generativelanguage|antigravity)\b/.test(haystack) ||
      redirectHosts.some((h) => h.includes('google.com') || h.includes('googleapis.com') || h.includes('gemini.'))) {
    return ACCOUNT_PROVIDERS['google-gemini'];
  }

  if (/\b(chatgpt|openai|codex)\b/.test(haystack) ||
      redirectHosts.some((h) => h.includes('chatgpt.com') || h.includes('openai.com'))) {
    return ACCOUNT_PROVIDERS['openai-chatgpt'];
  }

  if (/\b(claude|anthropic)\b/.test(haystack) ||
      redirectHosts.some((h) => h.includes('claude.ai') || h.includes('anthropic.com'))) {
    return ACCOUNT_PROVIDERS['anthropic-claude'];
  }

  if (/\bcursor\b/.test(haystack)) {
    return ACCOUNT_PROVIDERS.cursor;
  }

  if (/\b(vscode|visual studio code)\b/.test(haystack)) {
    return ACCOUNT_PROVIDERS.vscode;
  }

  if (/\b(windsurf|codeium)\b/.test(haystack)) {
    return ACCOUNT_PROVIDERS.windsurf;
  }

  if (/\bcline\b/.test(haystack)) {
    return ACCOUNT_PROVIDERS.cline;
  }

  return ACCOUNT_PROVIDERS.other;
}

export function mapLocalClientIdToProviderId(localClientId) {
  switch (String(localClientId || '').toLowerCase()) {
    case 'gemini-cli':
    case 'gemini-web':
      return 'google-gemini';
    case 'chatgpt':
    case 'codex-cli':
      return 'openai-chatgpt';
    case 'claude':
    case 'claude-code':
      return 'anthropic-claude';
    case 'cursor':
      return 'cursor';
    case 'vscode':
      return 'vscode';
    case 'windsurf':
      return 'windsurf';
    case 'cline':
      return 'cline';
    default:
      return 'other';
  }
}

function toIsoOrNull(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return null;
  try {
    return new Date(value).toISOString();
  } catch {
    return null;
  }
}

export class ConnectedAccountsTracker {
  constructor({ activeWindowMs = 15 * 60_000 } = {}) {
    this.activeWindowMs = Math.max(30_000, Number(activeWindowMs) || 15 * 60_000);
    this.activityByClientId = new Map();
    this.localSessions = new Map();
  }

  recordMcpActivity({
    clientId = null,
    clientInfo = null,
    userAgent = '',
    method = '',
    toolName = null,
    transport = 'HTTPS + OAuth 2.1',
    endpoint = null,
    nowMs = Date.now(),
  } = {}) {
    const cleanMethod = typeof method === 'string' && method.trim() ? method.trim() : null;
    const cleanTool = typeof toolName === 'string' && toolName.trim() ? toolName.trim() : null;
    const cleanUa = typeof userAgent === 'string' && userAgent.trim() ? userAgent.trim().slice(0, 240) : null;
    const cleanClientInfo = clientInfo && typeof clientInfo === 'object'
      ? {
          name: typeof clientInfo.name === 'string' ? clientInfo.name.trim().slice(0, 120) : null,
          title: typeof clientInfo.title === 'string' ? clientInfo.title.trim().slice(0, 120) : null,
          version: typeof clientInfo.version === 'string' ? clientInfo.version.trim().slice(0, 60) : null,
          description: typeof clientInfo.description === 'string' ? clientInfo.description.trim().slice(0, 200) : null,
        }
      : null;

    if (clientId) {
      const prev = this.activityByClientId.get(clientId) || {
        clientId,
        requestCount: 0,
        firstSeenAtMs: nowMs,
        recentTools: [],
      };
      const nextRecentTools = cleanTool
        ? [cleanTool, ...(prev.recentTools || []).filter((t) => t !== cleanTool)].slice(0, 5)
        : (prev.recentTools || []);
      this.activityByClientId.set(clientId, {
        ...prev,
        clientInfo: cleanClientInfo || prev.clientInfo || null,
        userAgent: cleanUa || prev.userAgent || null,
        lastMethod: cleanMethod || prev.lastMethod || null,
        lastTool: cleanTool || prev.lastTool || null,
        recentTools: nextRecentTools,
        transport: transport || prev.transport || 'HTTPS + OAuth 2.1',
        endpoint: endpoint || prev.endpoint || null,
        requestCount: prev.requestCount + 1,
        lastSeenAtMs: nowMs,
      });
      return;
    }

    const sessionName = cleanClientInfo?.title || cleanClientInfo?.name || cleanUa;
    if (!sessionName) return;
    const provider = classifyAccountProvider({ clientInfo: cleanClientInfo, userAgent: cleanUa });
    const sessionKey = `${provider.id}:${sessionName.toLowerCase()}`;
    const prev = this.localSessions.get(sessionKey) || {
      sessionKey,
      requestCount: 0,
      firstSeenAtMs: nowMs,
      recentTools: [],
    };
    const nextRecentTools = cleanTool
      ? [cleanTool, ...(prev.recentTools || []).filter((t) => t !== cleanTool)].slice(0, 5)
      : (prev.recentTools || []);
    this.localSessions.set(sessionKey, {
      ...prev,
      providerId: provider.id,
      clientInfo: cleanClientInfo || prev.clientInfo || null,
      userAgent: cleanUa || prev.userAgent || null,
      lastMethod: cleanMethod || prev.lastMethod || null,
      lastTool: cleanTool || prev.lastTool || null,
      recentTools: nextRecentTools,
      transport: transport || prev.transport || 'Streamable HTTP',
      endpoint: endpoint || prev.endpoint || null,
      requestCount: prev.requestCount + 1,
      lastSeenAtMs: nowMs,
    });
  }

  snapshot({
    oauthClients = [],
    accessTokens = [],
    refreshTokens = [],
    endpoint = null,
    nowMs = Date.now(),
  } = {}) {
    const accounts = [];
    const tokensByClient = new Map();

    for (const token of accessTokens) {
      if (!token || !token.clientId) continue;
      const bucket = tokensByClient.get(token.clientId) || { access: [], refresh: [] };
      bucket.access.push(token);
      tokensByClient.set(token.clientId, bucket);
    }
    for (const token of refreshTokens) {
      if (!token || !token.clientId) continue;
      const bucket = tokensByClient.get(token.clientId) || { access: [], refresh: [] };
      bucket.refresh.push(token);
      tokensByClient.set(token.clientId, bucket);
    }

    for (const client of oauthClients) {
      if (!client || !client.client_id) continue;
      const clientId = String(client.client_id);
      const activity = this.activityByClientId.get(clientId) || null;
      const bucket = tokensByClient.get(clientId) || { access: [], refresh: [] };
      const validAccess = bucket.access.filter((t) => Number(t.expiresAt) > nowMs);
      const validRefresh = bucket.refresh.filter((t) => Number(t.expiresAt) > nowMs);
      const latestAccessExpiry = validAccess.reduce((max, t) => Math.max(max, Number(t.expiresAt) || 0), 0);
      const latestRefreshExpiry = validRefresh.reduce((max, t) => Math.max(max, Number(t.expiresAt) || 0), 0);
      const scopes = [...new Set([
        ...validAccess.flatMap((t) => Array.isArray(t.scopes) ? t.scopes : []),
        ...validRefresh.flatMap((t) => Array.isArray(t.scopes) ? t.scopes : []),
        ...(typeof client.scope === 'string' ? client.scope.split(/\s+/).filter(Boolean) : []),
      ])];

      const provider = classifyAccountProvider({
        clientName: client.client_name,
        clientId,
        redirectUris: client.redirect_uris,
        clientInfo: activity?.clientInfo,
        userAgent: activity?.userAgent,
      });

      const recentlyActive = Boolean(activity?.lastSeenAtMs && (nowMs - activity.lastSeenAtMs) <= this.activeWindowMs);
      const hasValidTokens = validAccess.length > 0 || validRefresh.length > 0;
      const status = recentlyActive
        ? 'connected'
        : hasValidTokens
          ? 'authorized'
          : 'expired';

      const issuedAtMs = Number(client.client_id_issued_at) ? Number(client.client_id_issued_at) * 1000 : null;
      const redirectHosts = extractRedirectHosts(client.redirect_uris);
      const accountLabel = activity?.clientInfo?.title || client.client_name || activity?.clientInfo?.name || provider.name;

      accounts.push({
        id: `oauth:${clientId}`,
        source: 'oauth',
        revocable: true,
        providerId: provider.id,
        providerName: provider.name,
        vendor: provider.vendor,
        accent: provider.accent,
        accountLabel,
        clientId,
        clientName: client.client_name || activity?.clientInfo?.name || null,
        clientVersion: activity?.clientInfo?.version || null,
        connectionType: 'OAuth 2.1 (Remote)',
        transport: activity?.transport || 'HTTPS + OAuth 2.1',
        status,
        scopes,
        redirectHosts,
        endpoint: activity?.endpoint || endpoint || null,
        authorizedAt: toIsoOrNull(issuedAtMs || activity?.firstSeenAtMs),
        lastSeenAt: toIsoOrNull(activity?.lastSeenAtMs),
        tokenExpiresAt: toIsoOrNull(latestAccessExpiry),
        refreshExpiresAt: toIsoOrNull(latestRefreshExpiry),
        requestCount: activity?.requestCount || 0,
        lastMethod: activity?.lastMethod || null,
        lastTool: activity?.lastTool || null,
        recentTools: activity?.recentTools || [],
        userAgent: activity?.userAgent || null,
      });
    }

    for (const session of this.localSessions.values()) {
      const provider = ACCOUNT_PROVIDERS[session.providerId] || ACCOUNT_PROVIDERS.other;
      const recentlyActive = Boolean(session.lastSeenAtMs && (nowMs - session.lastSeenAtMs) <= this.activeWindowMs);
      accounts.push({
        id: `session:${session.sessionKey}`,
        source: 'mcp-session',
        revocable: false,
        providerId: provider.id,
        providerName: provider.name,
        vendor: provider.vendor,
        accent: provider.accent,
        accountLabel: session.clientInfo?.title || session.clientInfo?.name || provider.name,
        clientId: null,
        clientName: session.clientInfo?.name || null,
        clientVersion: session.clientInfo?.version || null,
        connectionType: 'Direct MCP Session',
        transport: session.transport || 'Streamable HTTP',
        status: recentlyActive ? 'connected' : 'idle',
        scopes: ['local:full'],
        redirectHosts: [],
        endpoint: session.endpoint || endpoint || null,
        authorizedAt: toIsoOrNull(session.firstSeenAtMs),
        lastSeenAt: toIsoOrNull(session.lastSeenAtMs),
        tokenExpiresAt: null,
        refreshExpiresAt: null,
        requestCount: session.requestCount || 0,
        lastMethod: session.lastMethod || null,
        lastTool: session.lastTool || null,
        recentTools: session.recentTools || [],
        userAgent: session.userAgent || null,
      });
    }

    accounts.sort((a, b) => {
      const rank = { connected: 0, authorized: 1, configured: 2, idle: 3, expired: 4 };
      const diff = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
      if (diff !== 0) return diff;
      const aTime = Date.parse(a.lastSeenAt || a.authorizedAt || '') || 0;
      const bTime = Date.parse(b.lastSeenAt || b.authorizedAt || '') || 0;
      return bTime - aTime;
    });

    return {
      accounts,
      summary: summarizeConnectedAccounts(accounts),
      timestamp: new Date(nowMs).toISOString(),
    };
  }
}

export function summarizeConnectedAccounts(accounts = []) {
  const byProvider = {};
  let connectedCount = 0;
  let authorizedCount = 0;
  let configuredCount = 0;
  for (const account of accounts) {
    if (!account) continue;
    if (account.status === 'connected') connectedCount += 1;
    else if (account.status === 'authorized') authorizedCount += 1;
    else if (account.status === 'configured') configuredCount += 1;
    const pid = account.providerId || 'other';
    if (!byProvider[pid]) {
      byProvider[pid] = {
        providerId: pid,
        providerName: account.providerName || pid,
        vendor: account.vendor || '',
        total: 0,
        connected: 0,
      };
    }
    byProvider[pid].total += 1;
    if (account.status === 'connected' || account.status === 'authorized') {
      byProvider[pid].connected += 1;
    }
  }
  return {
    total: accounts.length,
    connectedCount,
    authorizedCount,
    configuredCount,
    providerCount: Object.keys(byProvider).length,
    byProvider,
  };
}
