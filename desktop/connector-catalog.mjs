export const LOCAL_MCP_ENDPOINT = 'http://127.0.0.1:24024/mcp';
export const QUICK_PUBLIC_COMMAND = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\\start-mcp.ps1" -QuickPublic';

export const CONNECTOR_PLATFORMS = Object.freeze([
  { id: 'chatgpt', name: 'ChatGPT', category: 'Remote web app', badge: 'HTTPS + OAuth', requiresPublicHttps: true,
    description: 'Connect ChatGPT to the running ForgeLink HTTPS endpoint. Authorization is handled by ForgeLink OAuth; no OpenAI model API key is placed in the configuration.',
    setup: 'ChatGPT Settings → Apps / Connectors → Add custom connector. Paste the current HTTPS endpoint and complete authorization.' },
  { id: 'claude', name: 'Claude', category: 'Remote web app', badge: 'HTTPS + OAuth', requiresPublicHttps: true,
    description: 'Connect Claude to the same ForgeLink MCP endpoint with OAuth authorization.',
    setup: 'Claude Settings → Connectors → Add a custom connector. Paste the current HTTPS endpoint and authorize.' },
  { id: 'gemini-web', name: 'Gemini Web', category: 'Remote web app', badge: 'HTTPS + OAuth', requiresPublicHttps: true,
    description: 'Connect the Gemini web app to ForgeLink using its custom MCP app connection. This is separate from Gemini CLI.',
    setup: 'Eligibility currently varies by rollout: Google documents custom MCP apps for personal Google Accounts in the United States, age 18+, with Keep Activity enabled. In Gemini web, open Settings → Connected Apps → Custom apps, add the public HTTPS ForgeLink MCP URL, and follow the connection flow. Use @ in a prompt and select ForgeLink to invoke it. If Custom apps is missing, this Google account is not currently eligible; use Gemini CLI or another MCP-capable client instead.' },
  { id: 'gemini-cli', name: 'Gemini CLI', category: 'Developer CLI', badge: 'HTTP MCP', requiresPublicHttps: false, managedLocally: true,
    description: 'Generate the Gemini CLI command for a Streamable HTTP MCP server. Use the live HTTPS endpoint for a remote setup or loopback for same-machine use.',
    setup: 'Run the generated command in the terminal where Gemini CLI is installed, then check its MCP server status.' },
  { id: 'cursor', name: 'Cursor', category: 'IDE', badge: 'MCP HTTP', requiresPublicHttps: false, managedLocally: true,
    description: 'Generate Cursor MCP configuration for the shared ForgeLink endpoint.',
    setup: 'Add the generated JSON to Cursor’s MCP configuration and reload the MCP server list.' },
  { id: 'vscode', name: 'Visual Studio Code', category: 'IDE', badge: 'MCP HTTP', requiresPublicHttps: false, managedLocally: true,
    description: 'Generate the VS Code MCP server entry for the current ForgeLink endpoint.',
    setup: 'Add the generated JSON to .vscode/mcp.json or your supported VS Code MCP configuration and start the server.' },
  { id: 'windsurf', name: 'Windsurf', category: 'IDE', badge: 'MCP HTTP', requiresPublicHttps: false, managedLocally: true,
    description: 'Generate Windsurf’s serverUrl configuration shape.',
    setup: 'Add the generated entry to ~/.codeium/windsurf/mcp_config.json, then reload Windsurf.' },
  { id: 'cline', name: 'Cline', category: 'IDE agent', badge: 'Streamable HTTP', requiresPublicHttps: false, managedLocally: true,
    description: 'Generate Cline’s explicit Streamable HTTP configuration.',
    setup: 'Open Cline MCP Servers → Configure MCP Servers and merge the generated entry into mcpServers.' },
  { id: 'claude-code', name: 'Claude Code', category: 'Developer CLI', badge: 'HTTP MCP', requiresPublicHttps: false,
    description: 'Generate the CLI command to register ForgeLink as an HTTP MCP server.',
    setup: 'Run the generated command in the terminal where Claude Code is installed.' },
  { id: 'codex-cli', name: 'OpenAI Codex CLI', category: 'Developer CLI', badge: 'HTTP MCP', requiresPublicHttps: false,
    description: 'Connect OpenAI Codex CLI to the same ForgeLink MCP tool surface using its native MCP configuration.',
    setup: 'Run the generated command in the terminal where Codex CLI is installed, then verify with codex mcp list. Use the public HTTPS endpoint for remote OAuth access or loopback for same-computer use.' },
  { id: 'generic', name: 'Other MCP clients', category: 'Universal', badge: 'Standard MCP', requiresPublicHttps: false,
    description: 'Generate a basic HTTP MCP server entry for any client that supports Streamable HTTP.',
    setup: 'Merge the entry into the client’s MCP server settings. Remote clients require a reachable HTTPS URL and supported OAuth flow.' },
]);

function parseIPv4(hostname) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return null;
  const parts = hostname.split('.').map(Number);
  return parts.some((part) => part > 255) ? null : parts;
}

function isLoopbackHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  const bare = host.replace(/^\[|\]$/g, '');
  if (bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1') return true;
  const parts = parseIPv4(bare);
  return Boolean(parts && parts[0] === 127);
}

function isObviouslyPrivateHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  const bare = host.replace(/^\[|\]$/g, '');
  if (isLoopbackHostname(host) || bare.endsWith('.local') || bare.endsWith('.internal') || bare.endsWith('.lan')) return true;
  if (bare.includes(':')) {
    return bare === '::' || bare.startsWith('fc') || bare.startsWith('fd') ||
      /^fe[89ab]/i.test(bare) || bare.startsWith('::ffff:');
  }
  const parts = parseIPv4(bare);
  if (!parts) return false;
  const [first, second] = parts;
  return first === 0 || first === 10 || first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127) || first >= 224;
}

export function normalizeMcpEndpoint(value, options = {}) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('Enter a ForgeLink MCP endpoint.');
  let url;
  try { url = new URL(raw); }
  catch { throw new Error('Enter a full endpoint URL, such as http://127.0.0.1:24024/mcp.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('ForgeLink connectors support HTTP(S) MCP endpoints only.');
  if (url.username || url.password) throw new Error('Credentials must not be embedded in the endpoint URL.');
  if (url.search || url.hash) throw new Error('The endpoint must not contain a query string or fragment.');
  const hostname = url.hostname.toLowerCase();
  const isLoopback = isLoopbackHostname(hostname);
  const isObviouslyPrivate = isObviouslyPrivateHostname(hostname);
  if (url.protocol !== 'https:' && !isLoopback) {
    throw new Error('Remote endpoints must use HTTPS. Plain HTTP is allowed only for loopback addresses.');
  }
  if (options.requirePublicHttps && (url.protocol !== 'https:' || isObviouslyPrivate)) {
    throw new Error('This client needs a publicly reachable HTTPS endpoint with ForgeLink OAuth enabled.');
  }
  let pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname.endsWith('/mcp')) pathname = (pathname || '') + '/mcp';
  url.pathname = pathname;
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function buildConnectorProfile(platformId, endpoint) {
  const platform = CONNECTOR_PLATFORMS.find((item) => item.id === platformId);
  if (!platform) throw new Error('Choose a supported connector platform.');
  const normalizedEndpoint = normalizeMcpEndpoint(endpoint, { requirePublicHttps: platform.requiresPublicHttps });
  const base = { platformId, name: platform.name, endpoint: normalizedEndpoint, instructions: platform.setup, requiresPublicHttps: platform.requiresPublicHttps };
  if (platformId === 'chatgpt' || platformId === 'claude' || platformId === 'gemini-web') {
    return { ...base, format: 'Endpoint URL', value: normalizedEndpoint };
  }
  if (platformId === 'gemini-cli') {
    return { ...base, format: 'Terminal command', value: 'gemini mcp add --scope user --transport http forge-link "' + normalizedEndpoint + '"' };
  }
  if (platformId === 'cursor') {
    return { ...base, format: 'Cursor mcpServers JSON', value: JSON.stringify({ mcpServers: { forgelink: { url: normalizedEndpoint } } }, null, 2) };
  }
  if (platformId === 'vscode') {
    return { ...base, format: 'VS Code servers JSON', value: JSON.stringify({ servers: { forgelink: { type: 'http', url: normalizedEndpoint } } }, null, 2) };
  }
  if (platformId === 'windsurf') {
    return { ...base, format: 'Windsurf mcpServers JSON', value: JSON.stringify({ mcpServers: { forgelink: { serverUrl: normalizedEndpoint } } }, null, 2) };
  }
  if (platformId === 'cline') {
    return { ...base, format: 'Cline MCP JSON', value: JSON.stringify({ mcpServers: { forgelink: { type: 'streamableHttp', url: normalizedEndpoint } } }, null, 2) };
  }
  if (platformId === 'claude-code') {
    return { ...base, format: 'Terminal command', value: 'claude mcp add --transport http forgelink "' + normalizedEndpoint + '"' };
  }
  if (platformId === 'codex-cli') {
    return { ...base, format: 'Terminal command', value: 'codex mcp add forgelink --url "' + normalizedEndpoint + '"' };
  }
  return { ...base, format: 'Generic Streamable HTTP JSON', value: JSON.stringify({ mcpServers: { 'forge-link': { type: 'http', url: normalizedEndpoint } } }, null, 2) };
}
