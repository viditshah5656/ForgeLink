const UPSTREAM_ORIGIN = "https://forgelink-relay.viditshah5656.workers.dev";
const PUBLIC_SITE_FILES = new Map([
  ["/", "/index.html"], ["/index.html", "/index.html"], ["/site.css", "/site.css"], ["/site.js", "/site.js"],
  ["/favicon.svg", "/favicon.svg"], ["/robots.txt", "/robots.txt"],
  ["/docs", "/docs.html"], ["/docs/", "/docs.html"], ["/docs/index.html", "/docs.html"],
  ["/docs/quickstart", "/quickstart.html"], ["/docs/quickstart/", "/quickstart.html"],
  ["/docs/security", "/security.html"], ["/docs/security/", "/security.html"],
]);
function rewriteOrigin(value, publicOrigin) { return String(value).split(UPSTREAM_ORIGIN).join(publicOrigin); }
function isDiscoveryPath(pathname) {
  return pathname.startsWith("/.well-known/oauth-protected-resource") ||
    pathname.startsWith("/.well-known/oauth-authorization-server") ||
    pathname.startsWith("/.well-known/openid-configuration");
}
function secureSiteResponse(response, pathname) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; upgrade-insecure-requests");
  if (pathname === "/" || pathname === "/index.html" || pathname.startsWith("/docs")) headers.set("Cache-Control", "no-cache");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
export default {
  async fetch(request, env) {
    const incomingUrl = new URL(request.url);
    const assetPath = PUBLIC_SITE_FILES.get(incomingUrl.pathname);
    if (assetPath && (request.method === "GET" || request.method === "HEAD")) {
      if (!env?.ASSETS?.fetch) return new Response("ForgeLink website assets are not configured.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
      const assetUrl = new URL(assetPath, incomingUrl.origin);
      return secureSiteResponse(await env.ASSETS.fetch(new Request(assetUrl.href, request)), incomingUrl.pathname);
    }
    if (assetPath) return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    const upstreamUrl = new URL(UPSTREAM_ORIGIN);
    upstreamUrl.pathname = incomingUrl.pathname;
    upstreamUrl.search = incomingUrl.search;
    const upstreamResponse = await fetch(new Request(upstreamUrl, request), { redirect: "manual" });
    if (upstreamResponse.status === 101 || request.method === "HEAD" || [204, 304].includes(upstreamResponse.status)) return upstreamResponse;
    const headers = new Headers(upstreamResponse.headers);
    for (const [name, value] of headers.entries()) {
      const rewritten = rewriteOrigin(value, incomingUrl.origin);
      if (rewritten !== value) headers.set(name, rewritten);
    }
    const contentType = String(headers.get("content-type") || "").toLowerCase();
    const rewriteJson = isDiscoveryPath(incomingUrl.pathname) && contentType.includes("json");
    const rewriteHtml = contentType.includes("text/html");
    if (!rewriteJson && !rewriteHtml) return new Response(upstreamResponse.body, { status: upstreamResponse.status, statusText: upstreamResponse.statusText, headers });
    const body = rewriteOrigin(await upstreamResponse.text(), incomingUrl.origin);
    headers.delete("content-length"); headers.delete("content-encoding"); headers.delete("etag"); headers.delete("content-md5");
    headers.set("cache-control", "no-store");
    if ((incomingUrl.pathname.endsWith("/authorize") || incomingUrl.pathname.endsWith("/authorize/")) && rewriteHtml) {
      headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'; connect-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
      headers.set("Referrer-Policy", "no-referrer"); headers.set("X-Frame-Options", "DENY"); headers.set("X-Content-Type-Options", "nosniff");
    }
    return new Response(body, { status: upstreamResponse.status, statusText: upstreamResponse.statusText, headers });
  },
};