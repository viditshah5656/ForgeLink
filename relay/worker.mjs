import {
  base64ToBytes,
  bytesToBase64,
  encodeCompactInstallationId,
  isInstallationId,
  normalizeEncodedSlashesInQuery,
  routePublicPath,
  sanitizeHeaders,
} from "./protocol.mjs";

const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const RESPONSE_START_TIMEOUT_MS = 15000;
const ENROLLMENT_WINDOW_MS = 60 * 60 * 1000;
const ENROLLMENT_LIMIT_PER_IP = 20;
const OFFLINE_BODY = JSON.stringify({ error: "ForgeLink installation is offline or not yet connected." });
const RESPONSE_START_TIMEOUT_CODE = "FORGELINK_RELAY_RESPONSE_START_TIMEOUT";

// Public errors are intentionally allowlisted. Never reflect arbitrary local exception
// messages because they may contain request URLs, OAuth query data, or local paths.
const SAFE_AGENT_RESPONSE_ERRORS = new Set([
  "The request path was rejected by ForgeLink.",
  "The request method is not supported by the relay.",
  "The request body exceeds the relay safety limit.",
  "The request body could not be decoded.",
  "The OAuth response exceeded the relay safety limit.",
  "The local ForgeLink server could not complete the request.",
  "The local ForgeLink connection closed.",
  "The local ForgeLink connection failed.",
  "Invalid local response status.",
]);

function json(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[character]);
}

function renderConnectionPage(endpoint, landingUrl, statusPath, resourceMetadataPath, authorizationMetadataPath, connected, nonce) {
  const statusLabel = connected ? "Desktop agent connected" : "Waiting for desktop";
  const statusClass = connected ? "online" : "offline";
  const description = connected
    ? "Your computer has an authenticated channel to ForgeLink Relay. Your AI client still needs its own OAuth authorization."
    : "Keep ForgeLink open on the computer that owns this endpoint. This page checks the connection automatically.";
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f3f6fc">
<link rel="icon" type="image/png" sizes="32x32" href="${escapeHtml(landingUrl)}favicon.png">
<link rel="shortcut icon" href="${escapeHtml(landingUrl)}favicon.ico">
<link rel="apple-touch-icon" href="${escapeHtml(landingUrl)}apple-touch-icon.png">
<link rel="manifest" href="${escapeHtml(landingUrl)}manifest.webmanifest">
<title>ForgeLink · Workspace connection</title>
<style nonce="${nonce}">
:root{color-scheme:light;--page:#f5f7fb;--surface:#fff;--solid:#fff;--ink:#111827;--muted:#667085;--line:#e5e7eb;--soft:#f8fafc;--blue:#3657e8;--blue-strong:#2f4bd8;--blue-soft:#eef2ff;--green:#087f5b;--green-bg:#e7f7ef;--amber:#93600a;--amber-bg:#fff4d6;--red:#b4233b;--shadow:0 6px 24px rgba(16,24,40,.045)}
:root[data-theme="dark"]{color-scheme:dark;--page:#09111f;--surface:rgba(17,27,46,.88);--solid:#111b2e;--ink:#eef3ff;--muted:#a0b0ca;--line:rgba(163,183,218,.17);--soft:#142138;--blue:#91a6ff;--blue-strong:#718cff;--blue-soft:#1c2a4c;--green:#63ddb2;--green-bg:#14372f;--amber:#ffd08a;--amber-bg:#3b2d18;--red:#ff9bad;--shadow:0 28px 90px rgba(0,0,0,.3)}
*{box-sizing:border-box}html{min-height:100%;scroll-behavior:smooth}body{margin:0;min-height:100vh;padding:24px clamp(14px,3vw,42px) 30px;background:var(--page);color:var(--ink);font:14px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;transition:background .2s,color .2s}
.backdrop{position:fixed;inset:0;z-index:-1;pointer-events:none;background-image:linear-gradient(rgba(110,135,180,.045) 1px,transparent 1px),linear-gradient(90deg,rgba(110,135,180,.045) 1px,transparent 1px);background-size:34px 34px;mask-image:linear-gradient(to bottom,black,transparent 82%)}
.backdrop:before,.backdrop:after{content:"";position:absolute;width:420px;height:420px;border-radius:50%;filter:blur(95px);opacity:.2}.backdrop:before{background:#8a9fff;left:-170px;top:-220px}.backdrop:after{background:#b2a0ff;right:-180px;top:260px}
.shell{width:min(1056px,100%);margin:0 auto;display:grid;gap:16px}.topbar{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:0 2px 3px}.brand-link{display:flex;align-items:center;gap:12px;color:inherit;text-decoration:none;min-width:0}.brand-mark{width:40px;height:40px;display:grid;place-items:center;border-radius:12px;background:var(--blue-soft);border:1px solid var(--line);color:var(--blue-strong);flex-shrink:0;overflow:hidden}.brand-mark svg{width:25px;height:25px}.brand-name{display:block;font-size:17px;line-height:1.2;font-weight:800;letter-spacing:-.035em}.brand-sub{display:block;margin-top:4px;color:var(--muted);font-size:10px;letter-spacing:.11em;font-weight:750}.top-actions{display:flex;align-items:center;gap:9px}.theme-toggle{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border:1px solid var(--line);border-radius:999px;background:var(--surface);padding:0;color:var(--ink);font-size:16px;cursor:pointer}
.hero{position:relative;isolation:isolate;display:block;padding:28px clamp(22px,3vw,34px);border:1px solid var(--line);border-radius:18px;overflow:hidden;color:var(--ink);background:var(--surface);box-shadow:var(--shadow)}
.hero:after{content:none}
.eyebrow{display:flex;align-items:center;gap:8px;margin:0 0 9px;color:var(--muted);font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase}.eyebrow:before{content:"";display:block;width:17px;height:2px;border-radius:4px;background:var(--blue)}.hero h1{max-width:700px;margin:0 0 9px;font-size:clamp(27px,3vw,34px);line-height:1.15;letter-spacing:-.045em;font-weight:760}.hero-copy>p{max-width:680px;margin:0;color:var(--muted);font-size:13px;line-height:1.65}.headline-status{display:inline-flex;align-items:center;gap:9px;margin-top:16px;padding:7px 10px;border:1px solid var(--line);border-radius:999px;background:var(--soft);font-size:11px;font-weight:750}.headline-status .signal{width:8px;height:8px;border-radius:50%;background:#d97706}.headline-status.online .signal{background:#0f9f6e;box-shadow:0 0 0 4px var(--green-bg)}.headline-status.offline .signal{background:#d97706}.headline-status.error .signal{background:var(--red)}.hero-footnote{display:block;max-width:680px;margin-top:8px;color:var(--muted);font-size:11px}
.route-board{display:none;padding:20px;border:1px solid var(--line);border-radius:14px;background:var(--soft)}.route-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:20px;color:#adbcda;font-size:10px;font-weight:850;letter-spacing:.14em}.route-state{display:inline-flex;align-items:center;gap:7px;color:#f5cb82;letter-spacing:0;font-size:9px}.route-state:before{content:"";width:6px;height:6px;border-radius:50%;background:#edbb64}.route-state.online{color:#7af0c7}.route-state.online:before{background:#55e3b3}.route-nodes{display:grid;grid-template-columns:1fr 18px 1fr 18px 1fr;align-items:center;gap:5px}.route-node{text-align:center;min-width:0}.node-icon{display:grid;place-items:center;width:38px;height:38px;margin:0 auto 9px;border:1px solid rgba(255,255,255,.15);border-radius:12px;background:rgba(255,255,255,.08);font-size:17px;color:#d9e1ff}.node-label{display:block;color:#f4f7ff;font-size:10px;font-weight:780;white-space:nowrap}.node-detail{display:block;overflow:hidden;margin-top:4px;color:#a3b2d0;font-size:9px;text-overflow:ellipsis;white-space:nowrap}.route-arrow{color:#8194c6;text-align:center;font-size:16px}.route-foot{margin:18px 0 0;padding-top:14px;border-top:1px solid rgba(255,255,255,.11);color:#acbbd7;font-size:10px;line-height:1.7}.route-foot strong{color:#f4f6ff}
.main-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(340px,.92fr);gap:16px;align-items:stretch}.panel{min-width:0;border:1px solid var(--line);border-radius:16px;background:var(--surface);box-shadow:var(--shadow)}.endpoint-panel,.diagnostics-panel,.setup-panel{padding:21px}.section-kicker{display:block;margin-bottom:5px;color:var(--muted);font-size:10px;font-weight:850;letter-spacing:.14em;text-transform:uppercase}.section-title{margin:0;color:var(--ink);font-size:18px;line-height:1.25;letter-spacing:-.035em;font-weight:790}.section-subtitle{margin:7px 0 0;color:var(--muted);font-size:11px;line-height:1.7}.panel-top{display:flex;justify-content:space-between;align-items:flex-start;gap:15px}.protocol-badge{flex-shrink:0;padding:6px 9px;border:1px solid var(--line);border-radius:8px;background:var(--soft);color:var(--muted);font-size:10px;font-weight:850;letter-spacing:.04em}
.endpoint-label-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:22px 0 8px}.field-label{font-size:11px;font-weight:850;color:var(--ink)}.field-meta{color:var(--muted);font-size:10px}.endpoint-field{display:flex;align-items:center;gap:10px;min-width:0;padding:10px 10px 10px 13px;border:1px solid var(--line);border-radius:12px;background:var(--soft)}.endpoint-field code{display:block;min-width:0;flex:1;overflow-wrap:anywhere;color:var(--ink);font:11px/1.75 ui-monospace,SFMono-Regular,Consolas,monospace}.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:37px;padding:9px 12px;border:1px solid transparent;border-radius:10px;background:var(--blue-strong);color:#fff;font-family:inherit;font-size:11px;font-weight:800;line-height:1.2;white-space:nowrap;cursor:pointer;transition:transform .15s,box-shadow .15s}.btn:hover{transform:translateY(-1px);box-shadow:0 7px 16px rgba(60,82,205,.18)}.btn:active{transform:translateY(0)}.btn:disabled{opacity:.6;cursor:wait;transform:none}.btn:focus-visible,.theme-toggle:focus-visible,.client-tab:focus-visible{outline:3px solid rgba(95,125,255,.5);outline-offset:3px}.btn.secondary{border-color:var(--line);background:var(--solid);color:var(--ink)}.button-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:12px}.copy-feedback{min-height:16px;color:var(--green);font-size:10px}.feature-tags{display:flex;gap:7px;flex-wrap:wrap;margin-top:17px;padding-top:15px;border-top:1px solid var(--line)}.feature-tag{display:inline-flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;background:var(--soft);color:var(--muted);font-size:10px;font-weight:750}.feature-tag b{color:var(--green);font-size:11px}
.diagnostic-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.diagnostic-head .btn{min-height:33px;padding:7px 10px;font-size:10px}.latency-line{display:flex;justify-content:space-between;gap:14px;margin:13px 0 15px;color:var(--muted);font-size:10px}.latency-line strong{color:var(--ink);font-weight:800}.checks{display:grid;gap:9px}.check-row{display:grid;grid-template-columns:32px minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--solid)}.check-icon{display:grid;place-items:center;width:30px;height:30px;border-radius:10px;background:var(--soft);color:var(--muted);font-size:13px;font-weight:850}.check-row.good .check-icon{background:var(--green-bg);color:var(--green)}.check-row.warn .check-icon{background:var(--amber-bg);color:var(--amber)}.check-row.bad .check-icon{background:#fff0f2;color:var(--red)}:root[data-theme="dark"] .check-row.bad .check-icon{background:#3c202e}.check-copy{min-width:0}.check-copy strong{display:block;color:var(--ink);font-size:11px;font-weight:850}.check-copy span{display:block;overflow:hidden;margin-top:2px;color:var(--muted);font-size:10px;text-overflow:ellipsis;white-space:nowrap}.check-badge{padding:5px 7px;border-radius:7px;background:var(--soft);color:var(--muted);font-size:9px;font-weight:850;white-space:nowrap}.check-row.good .check-badge{background:var(--green-bg);color:var(--green)}.check-row.warn .check-badge{background:var(--amber-bg);color:var(--amber)}.check-row.bad .check-badge{background:#fff0f2;color:var(--red)}:root[data-theme="dark"] .check-row.bad .check-badge{background:#3c202e}.diagnostic-footer{margin:13px 0 0;color:var(--muted);font-size:10px}
.setup-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.step-note{flex-shrink:0;display:flex;align-items:center;gap:7px;color:var(--muted);font-size:10px}.step-note b{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;background:var(--blue-soft);color:var(--blue-strong)}.client-tabs{display:flex;gap:5px;width:max-content;max-width:100%;margin:20px 0 17px;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--soft)}.client-tab{border:0;border-radius:8px;background:transparent;padding:9px 13px;color:var(--muted);font:800 11px/1.2 inherit;cursor:pointer;white-space:nowrap}.client-tab[aria-selected="true"]{background:var(--solid);box-shadow:0 2px 6px rgba(24,38,72,.08);color:var(--ink)}:root[data-theme="dark"] .client-tab[aria-selected="true"]{box-shadow:0 2px 8px rgba(0,0,0,.22)}
.guide-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(230px,.8fr);gap:20px}.guide-main h3{margin:0 0 7px;font-size:14px;letter-spacing:-.02em}.guide-main p{margin:0;color:var(--muted);font-size:12px;line-height:1.7}.guide-main ol{display:grid;gap:8px;margin:14px 0 0;padding:0;list-style:none;counter-reset:steps}.guide-main li{display:grid;grid-template-columns:22px minmax(0,1fr);gap:9px;color:var(--muted);font-size:11px;line-height:1.6;counter-increment:steps}.guide-main li:before{content:counter(steps,decimal-leading-zero);color:var(--blue-strong);font-size:10px;font-weight:900}.guide-aside{padding:15px;border:1px solid var(--line);border-radius:13px;background:var(--soft)}.aside-label{display:flex;align-items:center;gap:7px;margin-bottom:8px;color:var(--ink);font-size:11px;font-weight:900}.guide-aside p{margin:0;color:var(--muted);font-size:11px;line-height:1.7}.guide-link{display:inline-flex;align-items:center;gap:7px;margin-top:13px;color:var(--blue-strong);font-size:11px;font-weight:850;text-decoration:none}.guide-link:hover{text-decoration:underline}.guide-bottom{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:17px;padding-top:15px;border-top:1px solid var(--line)}.guide-bottom p{margin:0;color:var(--muted);font-size:10px}.guide-bottom .btn{min-height:34px}
.bottom-bar{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:2px 4px;color:var(--muted);font-size:10px}.bottom-brand{display:inline-flex;align-items:center;gap:7px}.bottom-brand:before{content:"";display:block;width:6px;height:6px;border-radius:50%;background:var(--green)}.bottom-links{display:flex;align-items:center;gap:15px}.bottom-links a{color:inherit;text-decoration:none}.bottom-links a:hover{color:var(--blue-strong)}.copy-fallback{position:fixed;left:-9999px;top:0;opacity:0}
@keyframes pulse{0%,100%{box-shadow:0 0 0 4px rgba(85,227,179,.12)}50%{box-shadow:0 0 0 7px rgba(85,227,179,.035)}}
@media(max-width:850px){.hero{padding:24px}.main-grid{grid-template-columns:1fr}.hero h1{max-width:700px}.guide-grid{grid-template-columns:1fr}.guide-aside{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px}.aside-label{margin:0}.guide-aside p{grid-column:1/-1}.guide-aside .guide-link{margin-top:0;grid-column:2;grid-row:1}}
@media(max-width:560px){body{padding:14px 12px 22px}.shell{gap:13px}.topbar{align-items:center}.brand-mark{width:38px;height:38px}.brand-name{font-size:15px}.brand-sub{font-size:9px;letter-spacing:.08em}.hero{padding:21px 18px;border-radius:16px}.hero h1{font-size:28px}.route-board{padding:15px}.route-nodes{grid-template-columns:1fr 13px 1fr 13px 1fr;gap:3px}.node-icon{width:34px;height:34px}.node-label{font-size:9px}.node-detail{font-size:8px}.endpoint-panel,.diagnostics-panel,.setup-panel{padding:17px;border-radius:14px}.endpoint-field{align-items:stretch;flex-direction:column}.endpoint-field .btn{width:100%}.panel-top,.setup-header{flex-direction:column}.protocol-badge{align-self:flex-start}.diagnostic-head{align-items:flex-start}.check-row{grid-template-columns:30px minmax(0,1fr) auto;gap:8px;padding:8px}.check-badge{font-size:8px}.client-tabs{width:100%;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.client-tab{padding:10px 5px;font-size:10px}.guide-aside{display:block}.aside-label{margin-bottom:8px}.guide-aside p{margin-bottom:12px}.bottom-bar{align-items:flex-start;flex-direction:column}.bottom-links{gap:13px}}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
</style>
</head>
<body>
<div class="backdrop" aria-hidden="true"></div>
<main class="shell">
<header class="topbar">
<a class="brand-link" href="${escapeHtml(landingUrl)}" aria-label="ForgeLink Connection Center">
<span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 14.5 14.5 9.5"/><path d="M7.5 7.5l-2 2a4 4 0 0 0 0 5.7l1.3 1.3a4 4 0 0 0 5.7 0l1.2-1.2"/><path d="M16.5 16.5l2-2a4 4 0 0 0 0-5.7l-1.3-1.3a4 4 0 0 0-5.7 0l-1.2 1.2"/></svg></span>
<span><span class="brand-name">ForgeLink</span><span class="brand-sub">PRIVATE WORKSPACE BRIDGE</span></span>
</a>
<div class="top-actions"><button class="theme-toggle" id="theme-toggle" type="button" aria-label="Switch to dark theme" aria-pressed="false" title="Toggle appearance">◐</button></div>
</header>
<section class="hero">
<div class="hero-copy"><div class="eyebrow">Private MCP connection</div><h1>Your workspace connection</h1><p>Connect an AI client to your local ForgeLink runtime using this private HTTPS endpoint.</p>
<div class="headline-status ${statusClass}" id="headline-status" role="status" aria-live="polite"><span class="signal"></span><span id="status-title">${statusLabel}</span></div><span class="hero-footnote" id="status-description">${escapeHtml(description)}</span></div>
<div class="route-board"><div class="route-head"><span>SECURE ROUTE</span><span class="route-state ${connected ? "online" : ""}" id="route-state"><span id="route-state-text">${connected ? "CHANNEL ACTIVE" : "AWAITING DESKTOP"}</span></span></div>
<div class="route-nodes"><div class="route-node"><span class="node-icon">⌘</span><span class="node-label">Your computer</span><span class="node-detail" id="route-desktop-detail">${connected ? "Agent online" : "Waiting for agent"}</span></div><span class="route-arrow" aria-hidden="true">→</span><div class="route-node"><span class="node-icon">⌁</span><span class="node-label">ForgeLink relay</span><span class="node-detail" id="route-relay-detail">HTTPS · encrypted</span></div><span class="route-arrow" aria-hidden="true">→</span><div class="route-node"><span class="node-icon">✳</span><span class="node-label">AI client</span><span class="node-detail">OAuth authorization</span></div></div>
<div class="route-foot"><strong>Private by design.</strong> The desktop agent initiates the outbound connection; your local tools remain behind your machine's access controls.</div></div>
</section>
<div class="main-grid">
<section class="panel endpoint-panel" aria-labelledby="endpoint-title"><div class="panel-top"><div><span class="section-kicker">Connection endpoint</span><h2 class="section-title" id="endpoint-title">MCP server URL</h2><p class="section-subtitle">Paste this address into your AI client. Treat it as private.</p></div></div>
<div class="endpoint-label-row"><span class="field-label">HTTPS endpoint</span><span class="field-meta">Stable for this installation</span></div><div class="endpoint-field"><code id="mcp-endpoint">${escapeHtml(endpoint)}</code><button class="btn" id="copy-endpoint" type="button"><span aria-hidden="true">▣</span> Copy endpoint</button></div>
<div class="button-row"><span class="copy-feedback" id="copy-feedback" role="status" aria-live="polite">Ready to connect</span></div>
</section>
<aside class="panel diagnostics-panel" aria-labelledby="diagnostics-title"><div class="diagnostic-head"><div><span class="section-kicker">Live diagnostics</span><h2 class="section-title" id="diagnostics-title">Connection health</h2></div><button class="btn secondary" id="refresh-status" type="button"><span aria-hidden="true">↻</span> Check now</button></div>
<div class="latency-line"><span id="check-caption">Automatic check every 15 seconds</span><span>Round trip <strong id="latency-value">—</strong></span></div>
<div class="checks" aria-live="polite">
<div class="check-row checking" id="check-relay"><span class="check-icon" aria-hidden="true">⌁</span><div class="check-copy"><strong>Relay availability</strong><span id="relay-detail">Checking secure edge…</span></div><span class="check-badge" id="relay-badge">Checking</span></div>
<div class="check-row ${connected ? "good" : "warn"}" id="check-desktop"><span class="check-icon" aria-hidden="true">⌘</span><div class="check-copy"><strong>Desktop agent</strong><span id="desktop-detail">${connected ? "Authenticated channel established" : "Waiting for the local runtime"}</span></div><span class="check-badge" id="desktop-badge">${connected ? "Online" : "Offline"}</span></div>
<div class="check-row checking" id="check-oauth"><span class="check-icon" aria-hidden="true">⌑</span><div class="check-copy"><strong>OAuth discovery</strong><span id="oauth-detail">Checking metadata and session renewal…</span></div><span class="check-badge" id="oauth-badge">Checking</span></div></div>
<p class="diagnostic-footer" id="last-checked">Waiting for first live check…</p></aside></div>
<section class="panel setup-panel" aria-labelledby="setup-title"><div class="setup-header"><div><span class="section-kicker">Client setup</span><h2 class="section-title" id="setup-title">Connect your AI client</h2><p class="section-subtitle">Choose your client for the relevant steps. Availability and permissions are controlled by each provider.</p></div></div>
<div class="client-tabs" role="tablist" aria-label="AI client setup"><button class="client-tab" type="button" role="tab" data-client="chatgpt" aria-selected="true">ChatGPT</button><button class="client-tab" type="button" role="tab" data-client="gemini" aria-selected="false">Gemini</button><button class="client-tab" type="button" role="tab" data-client="other" aria-selected="false">Other MCP</button></div>
<div class="guide-grid" id="guide-panel" role="tabpanel" aria-live="polite"><div class="guide-main"><h3 id="guide-title">Add a custom MCP app</h3><p id="guide-intro">Connect ForgeLink from ChatGPT on the web.</p><ol id="guide-steps"><li>Open Apps or Plugins in ChatGPT settings; the label depends on your workspace UI.</li><li>Choose the option to add a custom MCP server and paste the URL above.</li><li>Select OAuth, authorize, then scan and review the available tools.</li></ol></div>
<aside class="guide-aside"><div class="aside-label"><span aria-hidden="true">ⓘ</span><span>Before you connect</span></div><p id="guide-note">Custom MCP creation depends on your ChatGPT plan and workspace permissions. If you do not see the option, review current availability requirements.</p><a class="guide-link" id="guide-docs" href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt" target="_blank" rel="noopener noreferrer">Official setup guide ↗</a></aside></div>
<div class="guide-bottom"><p>For security, the MCP endpoint requires an OAuth bearer token. Opening it directly in a browser is expected to return 401.</p><button class="btn secondary" id="copy-setup" type="button">Copy setup instructions</button></div></section>
<footer class="bottom-bar"><span class="bottom-brand">ForgeLink managed relay <span aria-hidden="true">·</span> OAuth protected</span><nav class="bottom-links" aria-label="Resources"><a href="https://modelcontextprotocol.io/" target="_blank" rel="noopener noreferrer">MCP standard ↗</a><a href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt" target="_blank" rel="noopener noreferrer">Connection help ↗</a></nav></footer>
</main>
<script nonce="${nonce}">
const endpoint=document.getElementById("mcp-endpoint").textContent.trim();
const landingUrl=${JSON.stringify(landingUrl)};
const statusPath=${JSON.stringify(statusPath)};
const resourceMetadataPath=${JSON.stringify(resourceMetadataPath)};
const authorizationMetadataPath=${JSON.stringify(authorizationMetadataPath)};
const guides={
chatgpt:{title:"Add a custom MCP app",intro:"Connect ForgeLink from ChatGPT on the web.",steps:["Open Apps or Plugins in ChatGPT settings; the label depends on your workspace UI.","Choose the option to add a custom MCP server and paste the MCP server URL above.","Select OAuth when prompted, complete authorization, then scan and review available tools."],note:"Custom MCP creation depends on your ChatGPT plan and workspace permissions. Full tool support and write access may require a supported workspace plan. If you do not see the option, review availability requirements.",url:"https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",label:"Official ChatGPT setup guide ↗"},
gemini:{title:"Add a custom connected app",intro:"Connect through Gemini's Connected Apps settings.",steps:["Open Gemini on the web and go to Settings → Connected Apps.","Under Custom apps, choose Add a custom app and paste the MCP server URL above.","Follow the authorization prompts, then mention or select the connected app when chatting."],note:"Google currently documents this feature for eligible U.S. personal accounts (18+) with Keep Activity enabled. If you are in another region or use a work/school account, the option may not be available yet.",url:"https://support.google.com/gemini/answer/17209137?hl=en-12",label:"Official Gemini setup guide ↗"},
other:{title:"Add a remote MCP server",intro:"Use these steps in any client that supports remote MCP over HTTPS with OAuth.",steps:["Create a new remote MCP server connection in your AI client.","Paste the full MCP server URL above as its endpoint.","Choose OAuth 2.1 / browser authorization, complete sign-in, and review requested permissions before enabling tools."],note:"The client must support remote MCP and OAuth discovery with PKCE S256. A regular browser tab is not an MCP client and will not send the required bearer token.",url:"https://modelcontextprotocol.io/",label:"MCP documentation ↗"}
};
let activeGuide="chatgpt";
function activateGuide(key){const guide=guides[key]||guides.chatgpt;activeGuide=key;document.querySelectorAll("[data-client]").forEach(tab=>{const selected=tab.dataset.client===key;tab.setAttribute("aria-selected",String(selected));tab.tabIndex=selected?0:-1;});document.getElementById("guide-title").textContent=guide.title;document.getElementById("guide-intro").textContent=guide.intro;const list=document.getElementById("guide-steps");list.replaceChildren();guide.steps.forEach(step=>{const item=document.createElement("li");item.textContent=step;list.append(item);});document.getElementById("guide-note").textContent=guide.note;const docs=document.getElementById("guide-docs");docs.href=guide.url;docs.textContent=guide.label;}
document.querySelectorAll("[data-client]").forEach(tab=>tab.addEventListener("click",()=>activateGuide(tab.dataset.client)));document.querySelectorAll("[data-client]").forEach(tab=>tab.tabIndex=tab.dataset.client==="chatgpt"?0:-1);activateGuide("chatgpt");
const themeButton=document.getElementById("theme-toggle");try{const saved=localStorage.getItem("forgelink-theme");if(saved==="dark"||saved==="light")document.documentElement.dataset.theme=saved;else if(window.matchMedia("(prefers-color-scheme: dark)").matches)document.documentElement.dataset.theme="dark";}catch{}
function updateThemeButton(){const dark=document.documentElement.dataset.theme==="dark";themeButton.textContent=dark?"☼":"◐";themeButton.setAttribute("aria-label",dark?"Switch to light theme":"Switch to dark theme");themeButton.setAttribute("aria-pressed",String(dark));document.querySelector('meta[name="theme-color"]').content=dark?"#09111f":"#f3f6fc";}updateThemeButton();themeButton.addEventListener("click",()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==="dark"?"light":"dark";try{localStorage.setItem("forgelink-theme",document.documentElement.dataset.theme);}catch{}updateThemeButton();});
async function copyValue(value,label){const feedback=document.getElementById("copy-feedback");try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(value);}else{const field=document.createElement("textarea");field.value=value;field.setAttribute("readonly","");field.className="copy-fallback";document.body.append(field);field.select();const copied=document.execCommand("copy");field.remove();if(!copied)throw new Error("Clipboard unavailable");}feedback.textContent=label+" copied";return true;}catch{feedback.textContent="Copy blocked by browser; select the URL and copy manually.";return false;}}
document.getElementById("copy-endpoint").addEventListener("click",async event=>{const button=event.currentTarget;button.disabled=true;button.textContent="Copying…";const ok=await copyValue(endpoint,"MCP endpoint");button.textContent=ok?"✓ Copied":"Try again";setTimeout(()=>{button.textContent="▣ Copy endpoint";button.disabled=false;},1400);});

document.getElementById("copy-setup").addEventListener("click",()=>{const guide=guides[activeGuide];const numbered=guide.steps.map((step,index)=>(index+1)+". "+step).join("\\n");copyValue("ForgeLink · "+guide.title+"\\nMCP endpoint: "+endpoint+"\\n\\n"+numbered+"\\n\\n"+guide.note,"Setup instructions");});
function setCheck(name,state,badge,detail){const row=document.getElementById("check-"+name);row.className="check-row "+state;document.getElementById(name+"-badge").textContent=badge;document.getElementById(name+"-detail").textContent=detail;row.querySelector(".check-icon").textContent=state==="good"?"✓":state==="warn"?"!":state==="bad"?"×":"·";}
function updateConnection(online){const badge=document.getElementById("headline-status");badge.className="headline-status "+(online?"online":"offline");document.getElementById("status-title").textContent=online?"Desktop agent connected":"Waiting for desktop";document.getElementById("status-description").textContent=online?"Your computer has an authenticated channel to ForgeLink Relay. Your AI client still needs its own OAuth authorization.":"Keep ForgeLink open on the computer that owns this endpoint. This page will keep checking automatically.";document.getElementById("route-state").className="route-state "+(online?"online":"");document.getElementById("route-state-text").textContent=online?"CHANNEL ACTIVE":"AWAITING DESKTOP";document.getElementById("route-desktop-detail").textContent=online?"Agent online":"Waiting for agent";const node=document.getElementById("check-desktop");node.className="check-row "+(online?"good":"warn");document.getElementById("desktop-detail").textContent=online?"Authenticated channel established":"Waiting for the local runtime";document.getElementById("desktop-badge").textContent=online?"Online":"Offline";}
let checkInFlight=false;
async function refreshStatus(manual){if(checkInFlight)return;checkInFlight=true;const button=document.getElementById("refresh-status");if(manual){button.disabled=true;button.textContent="Checking…";}const started=performance.now();try{const responses=await Promise.allSettled([fetch("/healthz",{cache:"no-store",headers:{accept:"application/json"}}),fetch(statusPath,{cache:"no-store",headers:{accept:"application/json"}}),fetch(resourceMetadataPath,{cache:"no-store",headers:{accept:"application/json"}}),fetch(authorizationMetadataPath,{cache:"no-store",headers:{accept:"application/json"}})]);const getJson=async result=>{if(result.status!=="fulfilled"||!result.value.ok)throw new Error("HTTP check failed");return await result.value.json();};let relayData=null,agentData=null,resourceData=null,authData=null;try{relayData=await getJson(responses[0]);}catch{}try{agentData=await getJson(responses[1]);}catch{}try{resourceData=await getJson(responses[2]);}catch{}try{authData=await getJson(responses[3]);}catch{}const relayOk=relayData&&relayData.status==="ok";setCheck("relay",relayOk?"good":"bad",relayOk?"Reachable":"Unavailable",relayOk?"HTTPS edge is responding securely":"The relay health endpoint did not respond");const online=Boolean(agentData&&agentData.connected===true);updateConnection(online);if(!agentData)setCheck("desktop","bad","No status","The installation status could not be read");const statusUrl=new URL(statusPath,window.location.origin);const expectedIssuer=new URL(endpoint).origin+statusUrl.pathname.slice(0,statusUrl.pathname.lastIndexOf("/status"));const resourceOk=resourceData&&resourceData.resource===endpoint&&Array.isArray(resourceData.authorization_servers)&&resourceData.authorization_servers.includes(expectedIssuer);const authOk=authData&&authData.issuer===expectedIssuer&&Array.isArray(authData.code_challenge_methods_supported)&&authData.code_challenge_methods_supported.includes("S256")&&Boolean(authData.registration_endpoint);const scopes=Array.isArray(authData&&authData.scopes_supported)?authData.scopes_supported:[];const grants=Array.isArray(authData&&authData.grant_types_supported)?authData.grant_types_supported:[];const refreshOk=scopes.includes("offline_access")&&grants.includes("refresh_token");if(resourceOk&&authOk&&refreshOk)setCheck("oauth","good","Ready","OAuth discovery, PKCE and session renewal are advertised");else if(resourceOk&&authOk)setCheck("oauth","warn","Upgrade advised","OAuth is reachable; desktop update needed to advertise refresh-token support");else setCheck("oauth","bad","Not ready","OAuth discovery or PKCE validation failed");document.getElementById("route-relay-detail").textContent=relayOk?"HTTPS · reachable":"Relay unavailable";document.getElementById("latency-value").textContent=Math.max(0,Math.round(performance.now()-started))+" ms";document.getElementById("last-checked").textContent="Last checked "+new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date())+" · refreshes every 15s";document.getElementById("check-caption").textContent=manual?"Manual diagnostic complete":"Live diagnostic";}catch{setCheck("relay","bad","Unavailable","Could not reach the relay");document.getElementById("last-checked").textContent="Diagnostic failed. Check your network and try again.";}finally{checkInFlight=false;if(manual){button.disabled=false;button.textContent="↻ Check now";}}}
document.getElementById("refresh-status").addEventListener("click",()=>refreshStatus(true));refreshStatus(false);setInterval(()=>refreshStatus(false),15000);
</script>
</body>
</html>`;
}

function cleanInternalHeaders(headers, details) {
  const output = new Headers(headers);
  for (const name of [...output.keys()]) {
    if (name.toLowerCase().startsWith("x-forgelink-relay-") || name.toLowerCase() === "x-forgelink-client-mode") output.delete(name);
  }
  output.set("x-forgelink-relay-id", details.installationId);
  output.set("x-forgelink-relay-prefix", details.prefix);
  output.set("x-forgelink-relay-origin", details.publicOrigin);
  output.set("x-forgelink-relay-local-path", details.localPath);
  output.set("x-forgelink-relay-mode", details.mode);
  if (["gemini-compat", "installation-capability"].includes(details.clientMode)) output.set("x-forgelink-client-mode", details.clientMode);
  return output;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return json(JSON.stringify({ status: "ok", service: "ForgeLink Relay", protocol: 1 }), 200, {
        "Access-Control-Allow-Origin": "*",
      });
    }

    if (url.pathname === "/api/enroll") {
      if (request.method !== "POST") return json(JSON.stringify({ error: "POST required." }), 405, { Allow: "POST" });
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const ipHash = await sha256Hex(ip);
      const limiter = env.INSTANCES.get(env.INSTANCES.idFromName("enroll-rate:" + ipHash));
      const limitResponse = await limiter.fetch(new Request("https://relay.internal/rate-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ now: Date.now(), windowMs: ENROLLMENT_WINDOW_MS, limit: ENROLLMENT_LIMIT_PER_IP }),
      }));
      if (!limitResponse.ok) {
        return json(JSON.stringify({ error: "Enrollment rate limit reached. Try again later." }), 429, { "Retry-After": "3600" });
      }

      const installationId = crypto.randomUUID().toLowerCase();
      const agentToken = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      const instance = env.INSTANCES.get(env.INSTANCES.idFromName(installationId));
      const registration = await instance.fetch(new Request("https://relay.internal/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentToken }),
      }));
      if (!registration.ok) return json(JSON.stringify({ error: "Could not register this ForgeLink installation." }), 503);
      return json(JSON.stringify({
        version: 1, installationId, agentToken, relayOrigin: url.origin,
        localPort: 24026, createdAt: new Date().toISOString(),
      }), 201);
    }

    const statusMatch = /^\/i\/([^/]+)\/status\/?$/.exec(url.pathname);
    if (statusMatch) {
      if (request.method !== "GET") return json(JSON.stringify({ error: "GET required." }), 405, { Allow: "GET" });
      const statusRoute = routePublicPath("/i/" + statusMatch[1] + "/mcp");
      if (!statusRoute) return json(JSON.stringify({ error: "Unknown ForgeLink installation." }), 404);
      const statusResponse = await env.INSTANCES.get(env.INSTANCES.idFromName(statusRoute.installationId))
        .fetch(new Request("https://relay.internal/status"));
      if (!statusResponse.ok) return json(JSON.stringify({ error: "Connection status unavailable." }), 503);
      let connectionStatus = {};
      try { connectionStatus = await statusResponse.json(); } catch {}
      return json(JSON.stringify({
        connected: connectionStatus.connected === true,
        state: connectionStatus.connected === true ? "connected" : "offline",
        checkedAt: new Date().toISOString(),
      }));
    }

    const landingMatch = /^\/i\/([^/]+)\/?$/.exec(url.pathname);
    if (landingMatch) {
      if (request.method !== "GET") return json(JSON.stringify({ error: "GET required." }), 405, { Allow: "GET" });
      const landingRoute = routePublicPath("/i/" + landingMatch[1] + "/mcp");
      if (!landingRoute) return json(JSON.stringify({ error: "Unknown ForgeLink installation." }), 404);
      const instance = env.INSTANCES.get(env.INSTANCES.idFromName(landingRoute.installationId));
      const statusResponse = await instance.fetch(new Request("https://relay.internal/status"));
      let connectionStatus = {};
      try { connectionStatus = await statusResponse.json(); } catch {}
      const endpoint = url.origin + landingRoute.prefix + "/mcp";
      const landingUrl = url.origin + landingRoute.prefix + "/";
      const statusPath = landingRoute.prefix + "/status";
      const resourceMetadataPath = "/.well-known/oauth-protected-resource" + landingRoute.prefix + "/mcp";
      const authorizationMetadataPath = "/.well-known/oauth-authorization-server" + landingRoute.prefix;
      const pageNonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(18)));
      return new Response(renderConnectionPage(endpoint, landingUrl, statusPath, resourceMetadataPath, authorizationMetadataPath, connectionStatus.connected === true, pageNonce), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'none'; style-src 'nonce-" + pageNonce + "'; script-src 'nonce-" + pageNonce + "'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    const agentMatch = /^\/api\/agent\/([0-9a-f-]{36})$/i.exec(url.pathname);
    if (agentMatch && isInstallationId(agentMatch[1])) {
      if (request.method !== "GET" || request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json(JSON.stringify({ error: "WebSocket upgrade required." }), 426, { Upgrade: "websocket" });
      }
      const stub = env.INSTANCES.get(env.INSTANCES.idFromName(agentMatch[1].toLowerCase()));
      // Preserve the original WebSocket upgrade request for the Durable Object.
      return stub.fetch(request);
    }

    const route = routePublicPath(url.pathname);
    if (!route) return json(JSON.stringify({ error: "Unknown ForgeLink Relay route." }), 404);

    const headers = cleanInternalHeaders(request.headers, {
      installationId: route.installationId,
      prefix: route.prefix,
      publicOrigin: url.origin,
      localPath: normalizeEncodedSlashesInQuery(route.localPath + url.search),
      mode: route.mode,
      clientMode: route.clientMode,
    });
    const bodyAllowed = !["GET", "HEAD"].includes(request.method.toUpperCase());
    if (bodyAllowed && Number(request.headers.get("content-length") || 0) > MAX_REQUEST_BYTES) {
      return json(JSON.stringify({ error: "Request body exceeds the relay safety limit." }), 413);
    }
    const forwarded = new Request("https://relay.internal/http", {
      method: request.method,
      headers,
      body: bodyAllowed ? request.body : undefined,
      redirect: "manual",
    });
    return env.INSTANCES.get(env.INSTANCES.idFromName(route.installationId)).fetch(forwarded);
  },
};

export class ForgeLinkRelay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.pending = new Map();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/enroll" && request.method === "POST") return await this.registerAgent(request);
    if (url.pathname === "/rate-limit" && request.method === "POST") return await this.applyEnrollmentRateLimit(request);
    if (url.pathname === "/status" && request.method === "GET") {
      const connected = this.ctx.getWebSockets("agent").some((socket) => {
        try { return socket.readyState === 1 && socket.deserializeAttachment()?.authorized === true; } catch { return false; }
      });
      return json(JSON.stringify({ connected, state: connected ? "connected" : "offline" }));
    }
    if (/^\/api\/agent\/[0-9a-f-]{36}$/i.test(url.pathname) && request.method === "GET") return this.acceptAgent(request);
    if (url.pathname !== "/http") return json(JSON.stringify({ error: "Unknown relay-internal route." }), 404);

    const installationId = request.headers.get("x-forgelink-relay-id") || "";
    const prefix = request.headers.get("x-forgelink-relay-prefix") || "";
    const publicOrigin = request.headers.get("x-forgelink-relay-origin") || "";
    const localPathWithQuery = request.headers.get("x-forgelink-relay-local-path") || "/";
    const mode = request.headers.get("x-forgelink-relay-mode") || "proxy";
    const expectedPublicPrefixes = ["/i/" + installationId.toLowerCase(), "/i/" + encodeCompactInstallationId(installationId)];
    if (!isInstallationId(installationId) || !expectedPublicPrefixes.includes(prefix)) {
      return json(JSON.stringify({ error: "Invalid relay route." }), 400);
    }
    let parsedOrigin;
    try { parsedOrigin = new URL(publicOrigin); } catch { return json(JSON.stringify({ error: "Invalid relay origin." }), 400); }
    if (parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== publicOrigin) {
      return json(JSON.stringify({ error: "Invalid relay origin." }), 400);
    }

    const sockets = this.ctx.getWebSockets("agent").filter((socket) => {
      try { return socket.readyState === 1 && socket.deserializeAttachment()?.authorized === true; } catch { return false; }
    });
    const socket = sockets[sockets.length - 1];
    if (!socket) {
      return json(OFFLINE_BODY, 503, { "Retry-After": "5" });
    }

    let bodyBytes = new Uint8Array(0);
    if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
      bodyBytes = new Uint8Array(await request.arrayBuffer());
      if (bodyBytes.byteLength > MAX_REQUEST_BYTES) return json(JSON.stringify({ error: "Request body exceeds the relay safety limit." }), 413);
    }
    const requestId = crypto.randomUUID();
    let controller;
    let startResolve;
    let startReject;
    const startPromise = new Promise((resolve, reject) => { startResolve = resolve; startReject = reject; });
    const thisControllerCancel = () => {
      this.pending.delete(requestId);
      try { if (socket.readyState === 1) socket.send(JSON.stringify({ type: "http_cancel", requestId })); } catch {}
    };
    const stream = new ReadableStream({
      start(value) { controller = value; },
      cancel: thisControllerCancel,
    });
    const record = {
      socket,
      started: false,
      startResolve,
      startReject,
      streamController: controller,
    };
    this.pending.set(requestId, record);
    const message = {
      type: "http_request",
      requestId,
      method: request.method,
      path: localPathWithQuery,
      headers: sanitizeHeaders(Object.fromEntries(request.headers.entries())),
      body: bodyBytes.byteLength ? bytesToBase64(bodyBytes) : "",
      installationId,
      prefix,
      publicOrigin,
      mode,
    };
    try {
      socket.send(JSON.stringify(message));
    } catch {
      this.pending.delete(requestId);
      return json(OFFLINE_BODY, 503, { "Retry-After": "5" });
    }

    let responseStart;
    let timeoutId;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          const timeoutError = new Error("Relay response headers timed out.");
          timeoutError.code = RESPONSE_START_TIMEOUT_CODE;
          reject(timeoutError);
        }, RESPONSE_START_TIMEOUT_MS);
      });
      responseStart = await Promise.race([startPromise, timeoutPromise]);
    } catch (error) {
      this.pending.delete(requestId);
      try { controller.error(error); } catch {}
      try { socket.send(JSON.stringify({ type: "http_cancel", requestId })); } catch {}
      const timedOut = error?.code === RESPONSE_START_TIMEOUT_CODE;
      const safeError = typeof error?.message === "string" && SAFE_AGENT_RESPONSE_ERRORS.has(error.message)
        ? error.message
        : "The local ForgeLink service failed before returning response headers.";
      return timedOut
        ? json(JSON.stringify({ error: "The local ForgeLink service did not respond in time." }), 504)
        : json(JSON.stringify({ error: safeError }), 502);
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    }
    const headers = new Headers(responseStart.headers || {});
    headers.set("Cache-Control", "no-store");
    return new Response(stream, { status: responseStart.status || 200, headers });
  }

  async registerAgent(request) {
    let payload;
    try { payload = await request.json(); } catch { return json(JSON.stringify({ error: "Invalid enrollment payload." }), 400); }
    const token = payload?.agentToken;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,128}$/.test(token)) {
      return json(JSON.stringify({ error: "Invalid enrollment credential." }), 400);
    }
    if (await this.ctx.storage.get("agentKeyHash")) {
      return json(JSON.stringify({ error: "This installation is already registered." }), 409);
    }
    await this.ctx.storage.put("agentKeyHash", await sha256Hex(token));
    return json(JSON.stringify({ registered: true }), 201);
  }

  async applyEnrollmentRateLimit(request) {
    let payload;
    try { payload = await request.json(); } catch { return json(JSON.stringify({ error: "Invalid rate-limit request." }), 400); }
    const now = Number(payload?.now);
    const windowMs = Number(payload?.windowMs);
    const limit = Number(payload?.limit);
    if (!Number.isSafeInteger(now) || windowMs !== ENROLLMENT_WINDOW_MS || limit !== ENROLLMENT_LIMIT_PER_IP) {
      return json(JSON.stringify({ error: "Invalid rate-limit policy." }), 400);
    }
    const key = "enrollmentRateState";
    let state = await this.ctx.storage.get(key);
    if (!state || now < state.windowStart || now - state.windowStart >= windowMs) state = { windowStart: now, count: 0 };
    if (state.count >= limit) return json(JSON.stringify({ allowed: false }), 429);
    state.count += 1;
    await this.ctx.storage.put(key, state);
    return json(JSON.stringify({ allowed: true }), 200);
  }

  async acceptAgent(request) {
    if (request.method !== "GET" || request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return json(JSON.stringify({ error: "WebSocket upgrade required." }), 426, { Upgrade: "websocket" });
    }
    if (!(await this.ctx.storage.get("agentKeyHash"))) {
      return json(JSON.stringify({ error: "Installation has not been enrolled." }), 401);
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ role: "agent", authorized: false });
    this.ctx.acceptWebSocket(server, ["agent"]);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, rawMessage) {
    let message;
    try {
      const text = typeof rawMessage === "string" ? rawMessage : new TextDecoder().decode(rawMessage);
      message = JSON.parse(text);
    } catch {
      try { socket.close(1003, "JSON messages required"); } catch {}
      return;
    }

    const attachment = socket.deserializeAttachment() || { role: "agent", authorized: false };
    if (attachment.authorized !== true) {
      if (message.type !== "authenticate" || typeof message.token !== "string" || message.token.length < 40 || message.token.length > 256) {
        try { socket.close(1008, "Authentication required"); } catch {}
        return;
      }
      const digest = await sha256Hex(message.token);
      const savedDigest = await this.ctx.storage.get("agentKeyHash");
      if (!savedDigest || !constantTimeEqual(savedDigest, digest)) {
        try { socket.send(JSON.stringify({ type: "auth_error", error: "Invalid relay identity." })); socket.close(1008, "Invalid relay identity"); } catch {}
        return;
      }
      // Enrollment registers the credential before the installation ID is exposed publicly.
      // Exactly one active desktop agent is allowed for an installation.
      for (const other of this.ctx.getWebSockets("agent")) {
        if (other !== socket && other.readyState === 1) {
          try { other.close(1012, "A newer ForgeLink agent connected"); } catch {}
        }
      }
      socket.serializeAttachment({ role: "agent", authorized: true });
      try { socket.send(JSON.stringify({ type: "authenticated" })); } catch {}
      return;
    }

    if (message.type === "heartbeat") {
      try { socket.send(JSON.stringify({ type: "heartbeat_ack" })); } catch {}
      return;
    }
    if (typeof message.requestId !== "string") return;
    const entry = this.pending.get(message.requestId);
    if (!entry || entry.socket !== socket) return;

    if (message.type === "http_response_start") {
      if (entry.started) return;
      const status = Number(message.status);
      if (!Number.isInteger(status) || status < 100 || status > 599) {
        try { entry.streamController.error(new Error("Invalid local response status.")); } catch {}
        this.pending.delete(message.requestId);
        return;
      }
      entry.started = true;
      entry.startResolve({ status, headers: sanitizeHeaders(message.headers || {}) });
      return;
    }
    if (message.type === "http_response_chunk") {
      if (!entry.started || typeof message.body !== "string") return;
      try { entry.streamController.enqueue(base64ToBytes(message.body)); } catch {}
      return;
    }
    if (message.type === "http_response_end") {
      if (!entry.started) {
        entry.startResolve({ status: 204, headers: {} });
      }
      try { entry.streamController.close(); } catch {}
      this.pending.delete(message.requestId);
      return;
    }
    if (message.type === "http_response_error") {
      const error = new Error(String(message.error || "Local relay request failed."));
      if (!entry.started) entry.startReject(error);
      try { entry.streamController.error(error); } catch {}
      this.pending.delete(message.requestId);
    }
  }

  async webSocketClose(socket) {
    this.failSocketRequests(socket, "The local ForgeLink connection closed.");
  }

  async webSocketError(socket) {
    this.failSocketRequests(socket, "The local ForgeLink connection failed.");
  }

  failSocketRequests(socket, reason) {
    for (const [requestId, entry] of this.pending) {
      if (entry.socket !== socket) continue;
      const error = new Error(reason);
      if (!entry.started) entry.startReject(error);
      try { entry.streamController.error(error); } catch {}
      this.pending.delete(requestId);
    }
  }
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}
