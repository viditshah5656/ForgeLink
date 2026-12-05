const HOSTED_TEMPORARY_SUFFIX = '.trycloudflare.com';

export function isQuickTunnelUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    const hostname = url.hostname.toLowerCase();
    return url.protocol === 'https:' && (hostname === 'trycloudflare.com' || hostname.endsWith(HOSTED_TEMPORARY_SUFFIX));
  } catch {
    return false;
  }
}

export function normalizeStablePublicUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) throw new Error('Enter the permanent public HTTPS hostname first.');
  let url;
  try { url = new URL(raw); } catch { throw new Error('Enter a valid HTTPS origin, for example https://mcp.example.com.'); }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'https:') throw new Error('The permanent public endpoint must use HTTPS.');
  if (url.username || url.password || url.search || url.hash) throw new Error('The public origin cannot contain credentials, a query, or a fragment.');
  if (url.pathname !== '/' && url.pathname !== '') throw new Error('Enter only the public hostname, without a path; ForgeLink adds /mcp automatically.');
  if (url.port) throw new Error('Use the standard HTTPS port; custom public ports are not supported.');
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') throw new Error('A fixed public endpoint must use a public domain, not localhost.');
  if (hostname === 'trycloudflare.com' || hostname.endsWith(HOSTED_TEMPORARY_SUFFIX)) throw new Error('Quick Tunnel URLs are temporary. Use a domain you control, routed through a Cloudflare named tunnel.');
  if (!hostname.includes('.') || /^\d+(?:\.\d+){3}$/.test(hostname) || hostname.startsWith('.') || hostname.endsWith('.')) throw new Error('Enter a full domain name you control, such as mcp.example.com.');
  return url.origin.toLowerCase();
}

export function normalizeCloudflareTunnelToken(value) {
  const token = String(value ?? '').trim();
  if (!token) throw new Error('Paste the Cloudflare named-tunnel token from Cloudflare Zero Trust.');
  if (token.length < 30 || /\s/.test(token)) throw new Error('The Cloudflare tunnel token looks invalid. Paste only the full token, not the installation command.');
  return token;
}

export function normalizeOAuthPassword(value) {
  const password = String(value ?? '');
  if (password.length < 12) throw new Error('The OAuth password must be at least 12 characters long.');
  if (password !== password.trim() || /[\r\n\0]/.test(password)) throw new Error('The OAuth password cannot have leading/trailing spaces or line breaks.');
  return password;
}
