import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, utilityProcess } from 'electron';
import squirrelStartup from 'electron-squirrel-startup';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { normalizeTerminalMode, normalizeSystemControlMode, normalizeAutomationMode, redactSensitive } from './shared.mjs';
import { platformName } from './platform-runtime.mjs';
import { deriveRuntimeState } from './runtime-health.mjs';
import { buildInstallationEndpoint, encodeCompactInstallationId, isRelayAgentFresh, normalizeManagedRelayOrigin, validateInstallationIdentity } from './universal-relay-identity.mjs';
import {
  LOCAL_SECURITY_MAINTENANCE_TTL_MS,
  applyLocalSecurityMaintenanceEnv,
  normalizeLocalSecurityMaintenanceState,
  parseMaintenanceDurationMs,
  formatMaintenanceDurationLabel,
} from './local-security-maintenance.mjs';
import {
  buildTunnelProfile,
  chooseNextHealthPort,
  maskConnection,
  normalizeConfiguration,
  normalizeSecrets,
  sanitizeConfiguration,
  validateConnectionInput,
} from './tunnel-connections.mjs';
import { isTrustedDashboardRenderer, requestDashboardApi } from './dashboard-api-bridge.mjs';
import { MANAGED_LOCAL_MCP_CLIENTS, inspectLocalMcpClient, setLocalMcpClientEnabled } from './universal-client-config.mjs';
import { ACCOUNT_PROVIDERS, mapLocalClientIdToProviderId, summarizeConnectedAccounts } from './connected-accounts.mjs';
import { createIsolatedBrowserRuntime } from './isolated-browser-runtime.mjs';


// Development sessions have a separate Chromium profile and local-only service ports.
// An installed ForgeLink instance may stay connected to ChatGPT while npm run dev runs.
const IS_DEV_STANDALONE = !app.isPackaged && process.env.FORGELINK_DEV_SHARED_PROFILE !== '1';
if (IS_DEV_STANDALONE) {
  const devData = path.join(app.getPath('appData'), 'ForgeLink Development');
  fs.mkdirSync(devData, { recursive: true });
  app.setPath('userData', devData);
}

const moduleDir = path.join(app.getAppPath(), '.vite', 'build');
const PORT = IS_DEV_STANDALONE ? 25024 : 24024;
const DASHBOARD_PORT = IS_DEV_STANDALONE ? 25025 : 24025;
const HEALTH_PORT = IS_DEV_STANDALONE ? 25124 : 24124;
const BROWSER_AGENT_PORT = IS_DEV_STANDALONE ? 25127 : 24127;
const links = Object.freeze({
  tunnels: 'https://platform.openai.com/settings/organization/tunnels',
  keys: 'https://platform.openai.com/settings/organization/api-keys',
  chatgpt: 'https://chatgpt.com/#settings/Connectors',
  guide: 'https://developers.openai.com/api/docs/guides/secure-mcp-tunnels',
  github: 'https://github.com/viditshah5656/local-files-mcp',
});

let mainWindow;
let isolatedBrowser;
let browserEngineError = null;
let backendProcess;
const tunnelProcesses = new Map();
const tunnelRuntime = new Map();
let accessPromptToken;
let accessPromptTimer;
let accessPromptInProgress = false;
let maintenanceApprovalInProgress = false;
const approvedDriveRoots = new Set();
let runtimeStatus = { state: 'stopped', message: 'Ready to start', updatedAt: Date.now(), checkedAt: null, backend: { healthy: false }, connections: {} };
let runtimeHealthTimer;
let runtimeHealthInFlight = false;
let runtimeStartInFlight = false;
let activeStartPromise = null;
let backendUnhealthyChecks = 0;
let runtimeRecoveryAttempted = false;
let canonicalRuntimeActive = false;
let canonicalRuntimePid = null;
let canonicalRuntimeOwned = false;
let localSecurityMaintenance = { enabled: false, expiresAt: null, durationMs: null };
let localSecurityMaintenanceTimer;
let localSecurityMaintenanceChanging = false;
const isHeadless = process.argv.includes('--headless') || app.commandLine.hasSwitch('headless');
let isQuitting = false;
let cachedHeadlessBackground = false;
let cachedAutomationMode = isHeadless ? 'headless' : 'off';

if (squirrelStartup) app.quit();

function dataPath(...parts) {
  return path.join(app.getPath('userData'), ...parts);
}

const managedRelaySupported = ['win32', 'darwin'].includes(process.platform);
const legacyConnectorRoot = process.platform === 'win32' ? 'C:\\Coding' : null;
async function selectedConnectorRoot() {
  const access = await readJson(dataPath('access-config.json'), {});
  return access?.allowedRoots?.[0] || legacyConnectorRoot;
}
const UNIVERSAL_CONNECTOR_HEALTH_INTERVAL_MS = 5_000;
let universalConnectorStartPromise = null;
let universalConnectorStartChild = null;
let universalConnectorServerProcess = null;
let universalRelayAgentProcess = null;
let universalConnectorLastError = null;
let universalConnectorHealthTimer;
let universalConnectorHealthInFlight = false;
let universalConnectorManuallyStopped = false;

function universalConnectorResourcePath(name) {
  return path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), name);
}
function universalConnectorDataDir() {
  if (process.platform === 'darwin') return dataPath('universal-connector');
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'ForgeLinkUniversalConnector');
}
function universalConnectorStatusPath() { return path.join(universalConnectorDataDir(), 'status.json'); }
function universalConnectorPasswordPath() { return path.join(universalConnectorDataDir(), 'authorization-password.txt'); }
function universalConnectorActivePasswordPath() { return path.join(universalConnectorDataDir(), 'active-authorization-password.txt'); }
function universalConnectorPublicConfigPath() { return path.join(universalConnectorDataDir(), 'public-endpoint.json'); } // legacy setup, retained only for cleanup compatibility
function universalConnectorTokenPath() { return path.join(universalConnectorDataDir(), 'cloudflare-tunnel-token.txt'); } // legacy setup, retained only for cleanup compatibility
function universalConnectorAgentConfigPath() { return path.join(universalConnectorDataDir(), 'relay-agent.json'); }
function universalConnectorAgentStatusPath() { return path.join(universalConnectorDataDir(), 'relay-agent-status.json'); }
function universalConnectorRelayConfigPath() { return universalConnectorResourcePath(path.join('relay', 'relay-public-config.json')); }
async function readManagedRelayOrigin() {
  const config = await readJson(universalConnectorRelayConfigPath(), null);
  if (!config || typeof config.relayOrigin !== 'string' || !config.relayOrigin.trim()) {
    throw new Error('This installer does not yet contain the publisher-managed relay address. The existing endpoint has not been stopped.');
  }
  return normalizeManagedRelayOrigin(config.relayOrigin);
}
async function enrollUniversalConnectorIdentity(relayOrigin) {
  const response = await fetch(relayOrigin + '/api/enroll', {
    method: 'POST',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 429) throw new Error('ForgeLink relay enrollment is temporarily rate-limited. Try again later.');
  if (!response.ok) throw new Error('ForgeLink could not register this installation with the managed relay (HTTP ' + response.status + ').');
  let registration;
  try { registration = await response.json(); }
  catch { throw new Error('ForgeLink relay enrollment returned invalid registration data.'); }
  if (registration.relayOrigin !== relayOrigin || registration.localPort !== 24026) {
    throw new Error('ForgeLink relay enrollment returned an unexpected installation configuration.');
  }
  const identity = validateInstallationIdentity({
    version: registration.version,
    installationId: registration.installationId,
    agentToken: registration.agentToken,
    relayOrigin,
    localPort: registration.localPort,
    createdAt: registration.createdAt,
    enrolled: true,
  }, relayOrigin);
  await writeUniversalConnectorProtectedFile(universalConnectorAgentConfigPath(), JSON.stringify(identity, null, 2));
  return identity;
}
async function getOrCreateUniversalConnectorIdentity(relayOrigin, { create = false } = {}) {
  const filename = universalConnectorAgentConfigPath();
  const current = await readJson(filename, null);
  if (current?.enrolled === true) {
    const identity = validateInstallationIdentity(current, relayOrigin);
    if (current.relayOrigin !== identity.relayOrigin || current.localPort !== identity.localPort) {
      const updated = { ...identity, enrolled: true };
      await writeUniversalConnectorProtectedFile(filename, JSON.stringify(updated, null, 2));
      return updated;
    }
    return identity;
  }
  if (!create) return null;
  // The relay issues and registers the private credential before the ID is exposed publicly.
  // A client cannot claim another installation by winning a first-connection race.
  return await enrollUniversalConnectorIdentity(relayOrigin);
}
function isProcessAlive(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value < 1) return false;
  try { process.kill(value, 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
}
function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: Number(port) });
    let finished = false;
    const finish = (value) => { if (finished) return; finished = true; socket.destroy(); resolve(value); };
    socket.setTimeout(700);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}
async function getUniversalConnectorStatus() {
  const config = await readJson(dataPath('universal-connector-config.json'), { autoStart: true });
  let saved = await readJson(universalConnectorStatusPath(), null);
  let relayOrigin = null;
  let identity = null;
  try {
    relayOrigin = await readManagedRelayOrigin();
    identity = await getOrCreateUniversalConnectorIdentity(relayOrigin, { create: false });
  } catch {}
  const localPort = Number(saved?.port || 24026);
  const expectedManagedPublicBase = relayOrigin && identity
    ? relayOrigin + '/i/' + encodeCompactInstallationId(identity.installationId) : null;
  const savedServerAlive = Boolean(saved?.oauthVerified === true && isProcessAlive(saved.serverPid) && await isPortListening(localPort));
  // A ChatGPT-initiated backend refresh deliberately replaces the Node process.
  // Confirm the replacement through its OAuth surface and repair the stale PID
  // record so the durable relay identity remains continuously usable.
  const restartedManagedServer = Boolean(expectedManagedPublicBase && saved?.serverPublicBaseUrl === expectedManagedPublicBase && saved?.oauthVerified === true && !savedServerAlive
    && await isPortListening(localPort) && await isLocalOAuthReady());
  if (restartedManagedServer) saved = await refreshManagedConnectorServerStatus(saved, localPort);
  const localServerAlive = savedServerAlive || restartedManagedServer;
  const agentSnapshot = await readJson(universalConnectorAgentStatusPath(), null);
  const agentFresh = Boolean(relayOrigin && identity && agentSnapshot && isRelayAgentFresh(agentSnapshot, identity.installationId)
    && isProcessAlive(agentSnapshot.pid));
  const legacyRunning = Boolean(!relayOrigin && saved?.oauthVerified === true && isProcessAlive(saved.serverPid) && await isPortListening(localPort));
  const running = Boolean((relayOrigin && identity && localServerAlive && agentFresh) || legacyRunning);
  const endpoint = relayOrigin && identity
    ? buildInstallationEndpoint(relayOrigin, identity.installationId)
    : legacyRunning ? saved.endpoint : null;
  const publicUrl = relayOrigin && identity
    ? relayOrigin + '/i/' + encodeCompactInstallationId(identity.installationId)
    : legacyRunning ? saved.publicUrl : null;
  const endpointStability = identity && relayOrigin ? 'stable'
    : legacyRunning && /\.trycloudflare\.com(?:\/|$)/i.test(saved?.publicUrl || '') ? 'temporary'
    : endpoint ? 'stable' : 'unconfigured';
  return {
    supported: managedRelaySupported,
    running,
    starting: Boolean(universalConnectorStartPromise),
    autoStart: config?.autoStart !== false,
    endpoint,
    publicUrl,
    fixedEndpointConfigured: Boolean(identity && relayOrigin),
    endpointStability,
    tunnelTokenConfigured: false,
    oauthPasswordConfigured: fs.existsSync(universalConnectorPasswordPath()),
    installationId: identity?.installationId || null,
    agentConnected: agentFresh,
    localServiceRunning: localServerAlive || legacyRunning,
    root: saved?.root || await selectedConnectorRoot(),
    port: localPort,
    error: universalConnectorLastError,
    message: running ? 'Stable installation endpoint connected'
      : universalConnectorStartPromise ? 'Connecting this installation to the managed relay'
      : endpoint ? 'Stable URL assigned; waiting for this PC to connect'
      : universalConnectorLastError || 'Managed relay address is not configured in this build',
  };
}
function runUniversalConnectorPowerShell(scriptName, args = []) {
  if (process.platform !== 'win32') return Promise.reject(new Error('The managed Cloudflare named-tunnel launcher is currently supported on Windows only.'));
  const scriptPath = universalConnectorResourcePath(scriptName);
  if (!fs.existsSync(scriptPath)) return Promise.reject(new Error('The packaged connector helper is missing: ' + scriptName + '. Rebuild ForgeLink to include it.'));
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args], {
      cwd: path.dirname(scriptPath),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (scriptName === 'start-universal-ai-connector.ps1') universalConnectorStartChild = child;
    let stdout = '';
    let stderr = '';
    const append = (current, chunk) => (current + chunk.toString()).slice(-12000);
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.once('error', (error) => reject(new Error('Could not start the connector helper: ' + (error?.message || 'process launch failed'))));
    child.once('close', (code) => {
      if (universalConnectorStartChild === child) universalConnectorStartChild = null;
      if (code === 0) resolve(stdout.trim());
      else reject(new Error((stderr || stdout || ('Connector helper exited with code ' + code)).trim().slice(-1800)));
    });
  });
}
async function connectorDelay(ms) { return await new Promise((resolve) => setTimeout(resolve, ms)); }

async function isLocalOAuthReady() {
  try {
    const response = await fetch('http://127.0.0.1:24026/.well-known/oauth-authorization-server', { signal: AbortSignal.timeout(1800) });
    if (!response.ok) return false;
    const metadata = await response.json();
    const scopes = Array.isArray(metadata.scopes_supported) ? metadata.scopes_supported : [];
    const grants = Array.isArray(metadata.grant_types_supported) ? metadata.grant_types_supported : [];
    const pkce = Array.isArray(metadata.code_challenge_methods_supported) && metadata.code_challenge_methods_supported.includes('S256');
    const authEndpoints = ['authorization_endpoint', 'token_endpoint', 'registration_endpoint'].every((key) => {
      try { const url = new URL(metadata[key]); return url.protocol === 'http:' || url.protocol === 'https:'; } catch { return false; }
    });
    return pkce && authEndpoints && scopes.includes('files:read') && scopes.includes('files:write')
      && scopes.includes('offline_access') && grants.includes('authorization_code') && grants.includes('refresh_token');
  } catch { return false; }
}

async function managedConnectorBackendPid(port = 24026) {
  try {
    const dashboardPort = Number(port) + 1;
    const response = await fetch(`http://127.0.0.1:${dashboardPort}/dashboard/api/status`, { signal: AbortSignal.timeout(1200) });
    if (!response.ok) return null;
    const payload = await response.json();
    const pid = Number(payload?.pid);
    return Number.isInteger(pid) && pid > 0 && isProcessAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

async function refreshManagedConnectorServerStatus(saved, port = 24026) {
  const pid = await managedConnectorBackendPid(port);
  if (!pid || !saved?.oauthVerified) return saved;
  const refreshed = {
    ...saved,
    serverPid: pid,
    serverStartedAtUtc: new Date().toISOString(),
    port: Number(port),
    oauthVerified: true,
  };
  await writeUniversalConnectorProtectedFile(universalConnectorStatusPath(), JSON.stringify(refreshed, null, 2));
  return refreshed;
}

function spawnManagedConnectorUtility(scriptPath, args, env, logPrefix, serviceName) {
  const dataDir = universalConnectorDataDir();
  const stdout = fs.createWriteStream(path.join(dataDir, logPrefix + '.out.log'), { flags: 'a' });
  const stderr = fs.createWriteStream(path.join(dataDir, logPrefix + '.err.log'), { flags: 'a' });
  const child = utilityProcess.fork(scriptPath, args, { env, stdio: 'pipe', serviceName });
  child.stdout?.pipe(stdout);
  child.stderr?.pipe(stderr);
  child.once('exit', () => { stdout.end(); stderr.end(); });
  return child;
}

async function syncUniversalConnectorAccessConfig(overrideAccess = null) {
  try {
    const dataDir = universalConnectorDataDir();
    await fsp.mkdir(dataDir, { recursive: true });
    const primaryAccess = overrideAccess || await readJson(dataPath('access-config.json'), null);
    if (!primaryAccess || typeof primaryAccess !== 'object') return false;
    const targetPath = path.join(dataDir, 'access-config.json');
    const existing = await readJson(targetPath, {});
    const merged = {
      ...existing,
      allowedRoots: Array.isArray(primaryAccess.allowedRoots) && primaryAccess.allowedRoots.length
        ? primaryAccess.allowedRoots
        : (process.platform === 'darwin' ? [] : (existing.allowedRoots || [legacyConnectorRoot])),
      readOnlyRoots: Array.isArray(primaryAccess.readOnlyRoots) ? primaryAccess.readOnlyRoots : (existing.readOnlyRoots || []),
      terminalMode: normalizeTerminalMode(primaryAccess.terminalMode ?? existing.terminalMode),
      systemControlMode: normalizeSystemControlMode(primaryAccess.systemControlMode ?? existing.systemControlMode),
      automationMode: normalizeAutomationMode(primaryAccess.automationMode ?? existing.automationMode),
    };
    await writeUniversalConnectorProtectedFile(targetPath, JSON.stringify(merged, null, 2));
    return true;
  } catch {
    return false;
  }
}

async function ensureUniversalConnectorLocalServer(identity, root) {
  const dataDir = universalConnectorDataDir();
  await fsp.mkdir(dataDir, { recursive: true });
  await protectUniversalConnectorPath(dataDir, true);
  const accessSynced = await syncUniversalConnectorAccessConfig();
  if (process.platform === 'darwin' && !accessSynced) throw new Error('Save your workspace access settings before starting the connector.');
  let previous = await readJson(universalConnectorStatusPath(), null);
  let previousServerAlive = Boolean(previous?.oauthVerified === true && isProcessAlive(previous.serverPid)
    && await isPortListening(Number(previous.port || 24026)));
  if (!previousServerAlive && previous?.oauthVerified === true && await isPortListening(Number(previous.port || 24026)) && await isLocalOAuthReady()) {
    previous = await refreshManagedConnectorServerStatus(previous, Number(previous.port || 24026));
    previousServerAlive = Boolean(previous?.oauthVerified === true && isProcessAlive(previous.serverPid));
  }
  const publicBaseUrl = identity.relayOrigin + '/i/' + encodeCompactInstallationId(identity.installationId);
  let password = '';
  try { password = (await fsp.readFile(universalConnectorPasswordPath(), 'utf8')).trim(); }
  catch (error) { if (error?.code !== 'ENOENT') throw error; }
  if (!password) {
    try { password = (await fsp.readFile(universalConnectorActivePasswordPath(), 'utf8')).trim(); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
  if (!password) {
    if (previousServerAlive) throw new Error('The local OAuth password is missing while the existing MCP server is still running. The existing service was left untouched.');
    password = crypto.randomBytes(32).toString('base64url');
  }
  if (password.length < 20 || /[\r\n]/.test(password)) throw new Error('The saved local OAuth password is invalid. It was not replaced.');
  await writeUniversalConnectorProtectedFile(universalConnectorPasswordPath(), password);
  await writeUniversalConnectorProtectedFile(universalConnectorActivePasswordPath(), password);
  const envText = [
    '# Managed local ForgeLink MCP runtime. Credentials remain on this device.',
    'ALLOWED_ROOT=' + root,
    'PORT=24026',
    'DASHBOARD_PORT=24027',
    'PUBLIC_URL=' + publicBaseUrl,
    'OAUTH_LOGIN_PASSWORD=' + password,
    'NO_AUTH=0',
  ].join('\n') + '\n';
  await writeUniversalConnectorProtectedFile(path.join(dataDir, '.env'), envText);

  const previousServerMatchesPublicBase = previousServerAlive && previous?.serverPublicBaseUrl === publicBaseUrl;
  if (previousServerAlive && !previousServerMatchesPublicBase) {
    // A legacy Quick Tunnel uses different OAuth metadata. Replace it only after this install enrolled with the managed relay.
    if (process.platform !== 'win32') throw new Error('The running OAuth service belongs to a different endpoint. Quit that instance before starting this connector.');
    await runUniversalConnectorPowerShell('stop-universal-ai-connector.ps1');
    previousServerAlive = false;
  }
  if (previousServerAlive) {
    if (!(await isLocalOAuthReady())) throw new Error('The existing local MCP listener failed OAuth discovery. The existing service was left untouched.');
    return { status: previous, password, reused: true };
  }
  if (await isPortListening(24026)) throw new Error('Port 24026 is already used by an unverified process. ForgeLink left that process untouched.');
  if (await isPortListening(24027)) throw new Error('Port 24027 is already used by another process. ForgeLink left that process untouched.');

  const env = {
    ...process.env,
    MCP_DATA_DIR: dataDir,
    MCP_ASSET_DIR: app.isPackaged ? process.resourcesPath : app.getAppPath(),
    PORT: '24026',
    DASHBOARD_PORT: '24027',
    ALLOWED_ROOT: root,
    PUBLIC_URL: publicBaseUrl,
    OAUTH_LOGIN_PASSWORD: password,
    NO_AUTH: '0',
    FORGELINK_MANAGED_CONNECTOR_STATUS_FILE: universalConnectorStatusPath(),
  };
  const child = spawnManagedConnectorUtility(serverScriptPath(), ['--public-url=' + publicBaseUrl], env, 'server', 'ForgeLink managed public MCP');
  universalConnectorServerProcess = child;
  let exited = false;
  child.once('exit', () => { exited = true; if (universalConnectorServerProcess === child) universalConnectorServerProcess = null; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (exited) throw new Error('The local OAuth MCP server exited during startup. Check the private server logs in the connector data directory.');
    if (await isPortListening(24026) && await isLocalOAuthReady()) {
      const now = new Date().toISOString();
      const status = {
        ...(previous || {}),
        endpoint: 'http://127.0.0.1:24026/mcp',
        publicUrl: 'http://127.0.0.1:24026',
        root,
        port: 24026,
        serverPid: child.pid,
        serverStartedAtUtc: now,
        serverPath: serverScriptPath(),
        serverPublicBaseUrl: publicBaseUrl,
        oauthVerified: true,
      };
      await writeUniversalConnectorProtectedFile(universalConnectorStatusPath(), JSON.stringify(status, null, 2));
      return { status, password, reused: false };
    }
    await connectorDelay(300);
  }
  try { child.kill(); } catch {}
  throw new Error('The local MCP server did not pass OAuth readiness checks within 30 seconds. Check the private server logs.');
}

async function startManagedRelayAgent(identity) {
  if (universalRelayAgentProcess && isProcessAlive(universalRelayAgentProcess.pid)) return universalRelayAgentProcess;
  const script = universalConnectorResourcePath(path.join('relay', 'agent.mjs'));
  if (!fs.existsSync(script)) throw new Error('The managed relay agent is missing from this installer. Rebuild ForgeLink with the relay runtime included.');
  const env = { ...process.env, FORGELINK_RELAY_AGENT_CONFIG: universalConnectorAgentConfigPath() };
  const agent = spawnManagedConnectorUtility(script, [], env, 'relay-agent', 'ForgeLink managed relay agent');
  universalRelayAgentProcess = agent;
  agent.once('exit', () => { if (universalRelayAgentProcess === agent) universalRelayAgentProcess = null; });
  return agent;
}

async function isStableRelayPublicEndpointReady(identity) {
  const origin = identity.relayOrigin;
  const id = identity.installationId;
  const expectedEndpoint = buildInstallationEndpoint(origin, id);
  try {
    const compactId = encodeCompactInstallationId(id);
    const resourceResponse = await fetch(origin + '/.well-known/oauth-protected-resource/i/' + compactId + '/mcp', { signal: AbortSignal.timeout(2500) });
    const authorizationResponse = await fetch(origin + '/.well-known/oauth-authorization-server/i/' + compactId, { signal: AbortSignal.timeout(2500) });
    if (!resourceResponse.ok || !authorizationResponse.ok) return false;
    const resource = await resourceResponse.json();
    const authorization = await authorizationResponse.json();
    const prefix = origin + '/i/' + compactId;
    const scopes = Array.isArray(authorization.scopes_supported) ? authorization.scopes_supported : [];
    const methods = Array.isArray(authorization.code_challenge_methods_supported) ? authorization.code_challenge_methods_supported : [];
    return resource.resource === expectedEndpoint
      && Array.isArray(resource.authorization_servers) && resource.authorization_servers.includes(prefix)
      && authorization.issuer === prefix
      && authorization.authorization_endpoint === prefix + '/authorize'
      && authorization.token_endpoint === prefix + '/token'
      && authorization.registration_endpoint === prefix + '/register'
      && methods.includes('S256') && scopes.includes('files:read') && scopes.includes('files:write')
      && scopes.includes('offline_access')
      && Array.isArray(authorization.grant_types_supported)
      && authorization.grant_types_supported.includes('authorization_code')
      && authorization.grant_types_supported.includes('refresh_token');
  } catch { return false; }
}

async function waitForStableRelay(identity, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await readJson(universalConnectorAgentStatusPath(), null);
    if (status && isRelayAgentFresh(status, identity.installationId) && isProcessAlive(status.pid)
        && await isStableRelayPublicEndpointReady(identity)) return status;
    await connectorDelay(400);
  }
  return null;
}

async function startUniversalConnector() {
  if (!managedRelaySupported) throw new Error('The managed public endpoint requires macOS or Windows.');
  if (universalConnectorStartPromise) return await universalConnectorStartPromise;
  universalConnectorManuallyStopped = false;
  const work = (async () => {
    universalConnectorLastError = null;
    try {
      // Resolve the publisher-managed relay before touching any current service.
      const relayOrigin = await readManagedRelayOrigin();
      const root = await selectedConnectorRoot();
      if (!root) throw new Error('Choose and save a workspace folder in Settings before starting the public endpoint.');
      const identity = await getOrCreateUniversalConnectorIdentity(relayOrigin, { create: true });
      const current = await getUniversalConnectorStatus();
      if (current.running) {
        await syncManagedUniversalClients(current.endpoint);
        return { ok: true, status: current };
      }
      const local = await ensureUniversalConnectorLocalServer(identity, root);
      await startManagedRelayAgent(identity);
      const relayAgentStatus = await waitForStableRelay(identity);
      if (!relayAgentStatus) {
        throw new Error('This installation has a stable URL assigned, but the relay is not connected yet. ForgeLink will retry in the background; the existing endpoint was not deliberately stopped.');
      }
      const endpoint = buildInstallationEndpoint(relayOrigin, identity.installationId);
      const publicUrl = relayOrigin + '/i/' + encodeCompactInstallationId(identity.installationId);
      const oldStatus = await readJson(universalConnectorStatusPath(), null);
      const stableStatus = {
        ...(oldStatus || local.status || {}),
        endpoint,
        publicUrl,
        root,
        port: 24026,
        serverPid: local.status.serverPid,
        serverStartedAtUtc: local.status.serverStartedAtUtc,
        serverPath: local.status.serverPath,
        oauthVerified: true,
        installationId: identity.installationId,
        relayOrigin,
        relayAgentPid: relayAgentStatus.pid,
      };
      await writeUniversalConnectorProtectedFile(universalConnectorStatusPath(), JSON.stringify(stableStatus, null, 2));
      await writeUniversalConnectorProtectedFile(universalConnectorActivePasswordPath(), local.password);
      await syncManagedUniversalClients(endpoint);
      universalConnectorLastError = null;
      return { ok: true, status: await getUniversalConnectorStatus() };
    } catch (error) {
      universalConnectorLastError = publicError(error);
      throw error;
    }
  })();
  universalConnectorStartPromise = work;
  try { return await work; }
  finally { if (universalConnectorStartPromise === work) universalConnectorStartPromise = null; }
}
async function stopUniversalConnector() {
  if (!managedRelaySupported) throw new Error('The managed public endpoint requires macOS or Windows.');
  if (universalConnectorStartPromise) throw new Error('The public endpoint is still starting. Stop it after startup completes.');
  universalConnectorManuallyStopped = true;
  const agent = universalRelayAgentProcess;
  const server = universalConnectorServerProcess;
  universalRelayAgentProcess = null;
  universalConnectorServerProcess = null;
  try { if (agent) agent.kill(); } catch {}
  try { if (server) server.kill(); } catch {}
  if (process.platform === 'darwin') {
    const deadline = Date.now() + 5000;
    while (await isPortListening(24026) && Date.now() < deadline) await connectorDelay(120);
    if (await isPortListening(24026)) throw new Error('The OAuth service is still running. Quit its owning instance and try again.');
    await fsp.rm(universalConnectorStatusPath(), { force: true });
  }
  if (process.platform === 'win32' && fs.existsSync(universalConnectorStatusPath())) {
    await runUniversalConnectorPowerShell('stop-universal-ai-connector.ps1');
  } else {
    await fsp.rm(universalConnectorAgentStatusPath(), { force: true }).catch(() => {});
    await fsp.rm(universalConnectorActivePasswordPath(), { force: true }).catch(() => {});
  }
  await syncManagedUniversalClients('http://127.0.0.1:24024/mcp');
  universalConnectorLastError = null;
  return { ok: true, status: await getUniversalConnectorStatus() };
}

async function reconcileUniversalConnectorHealth() {
  if (universalConnectorHealthInFlight || universalConnectorManuallyStopped || isQuitting || !managedRelaySupported) return;
  universalConnectorHealthInFlight = true;
  try {
    const config = await readJson(dataPath('universal-connector-config.json'), { autoStart: true });
    if (config?.autoStart === false) return;
    const status = await getUniversalConnectorStatus();
    if (status.running || universalConnectorStartPromise) return;
    await startUniversalConnector();
  } catch (error) {
    // The next bounded check retries with the persisted installation identity.
    universalConnectorLastError = publicError(error);
  } finally {
    universalConnectorHealthInFlight = false;
  }
}

function startUniversalConnectorHealthMonitor() {
  if (universalConnectorHealthTimer) clearInterval(universalConnectorHealthTimer);
  universalConnectorHealthTimer = setInterval(() => { void reconcileUniversalConnectorHealth(); }, UNIVERSAL_CONNECTOR_HEALTH_INTERVAL_MS);
  universalConnectorHealthTimer.unref?.();
  void reconcileUniversalConnectorHealth();
}

function stopUniversalConnectorHealthMonitor() {
  if (universalConnectorHealthTimer) clearInterval(universalConnectorHealthTimer);
  universalConnectorHealthTimer = undefined;
}
async function getUniversalConnectorCredentials() {
  const status = await getUniversalConnectorStatus();
  if (!status.localServiceRunning) throw new Error('Start the managed endpoint before revealing its OAuth password.');
  const password = (await fsp.readFile(universalConnectorActivePasswordPath(), 'utf8')).trim();
  if (!password) throw new Error('The local OAuth password is not available yet. Start the managed endpoint first.');
  return { ok: true, endpoint: status.endpoint, password };
}
async function protectUniversalConnectorPath(target, isDirectory = false) {
  if (process.platform === 'win32') {
    const identityResult = spawnSync('whoami.exe', [], { encoding: 'utf8', windowsHide: true });
    const identity = String(identityResult.stdout || '').trim();
    if (identityResult.status !== 0 || !identity || /[\r\n]/.test(identity)) throw new Error('Could not resolve the current Windows identity to protect connector secrets.');
    const permission = isDirectory ? `${identity}:(OI)(CI)F` : `${identity}:(F)`;
    const result = spawnSync('icacls.exe', [target, '/inheritance:r', '/grant:r', permission], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error('Could not restrict access to the connector configuration. Check Windows file permissions.');
  } else {
    await fsp.chmod(target, isDirectory ? 0o700 : 0o600);
  }
}
async function writeUniversalConnectorProtectedFile(target, content) {
  const directory = path.dirname(target);
  await fsp.mkdir(directory, { recursive: true });
  await protectUniversalConnectorPath(directory, true);
  await fsp.writeFile(target, content, { encoding: 'utf8', mode: 0o600 });
  await protectUniversalConnectorPath(target, false);
}
async function getUniversalConnectorSettings() {
  const status = await getUniversalConnectorStatus();
  return {
    ok: true,
    managed: true,
    publicUrl: status.publicUrl || '',
    tokenConfigured: false,
    passwordConfigured: fs.existsSync(universalConnectorPasswordPath()),
    installationId: status.installationId || null,
  };
}
async function saveUniversalConnectorSettings() {
  throw new Error('ForgeLink assigns and manages the stable URL for this installation. End users do not configure a domain or tunnel token.');
}
async function setUniversalConnectorAutoStart(enabled) {
  const autoStart = enabled === true;
  const current = await readJson(dataPath('universal-connector-config.json'), { version: 1, managedClients: {} });
  await writeJson(dataPath('universal-connector-config.json'), { ...current, version: 1, autoStart });
  return { ok: true, status: await getUniversalConnectorStatus() };
}

async function getUniversalConnectorClientsStatus() {
  const config = await readJson(dataPath('universal-connector-config.json'), { version: 1, managedClients: {} });
  return await Promise.all(MANAGED_LOCAL_MCP_CLIENTS.map(async (client) => {
    try {
      return await inspectLocalMcpClient({
        clientId: client.id,
        managedByForgeLink: config.managedClients?.[client.id] === true,
      });
    } catch (error) {
      return { id: client.id, name: client.name, configured: false, conflict: false, configPath: null, error: publicError(error) };
    }
  }));
}

async function fetchConnectedAccountsFromPort(port) {
  try {
    const response = await requestDashboardApi({ path: '/connected-accounts', method: 'GET' }, { port, timeoutMs: 2000 });
    if (!response?.ok) return [];
    const parsed = JSON.parse(response.bodyText || '{}');
    return Array.isArray(parsed.accounts) ? parsed.accounts.map((item) => ({ ...item, dashboardPort: port })) : [];
  } catch {
    return [];
  }
}

async function getConnectedAccounts() {
  const [primaryAccounts, universalListening, localClients] = await Promise.all([
    fetchConnectedAccountsFromPort(DASHBOARD_PORT),
    isPortListening(24027),
    getUniversalConnectorClientsStatus().catch(() => []),
  ]);
  const universalAccounts = universalListening ? await fetchConnectedAccountsFromPort(24027) : [];
  const merged = [];
  const seenIds = new Set();

  for (const account of [...universalAccounts, ...primaryAccounts]) {
    if (!account || !account.id || seenIds.has(account.id)) continue;
    seenIds.add(account.id);
    merged.push(account);
  }

  for (const client of localClients) {
    if (!client || !client.configured) continue;
    const providerId = mapLocalClientIdToProviderId(client.id);
    const provider = ACCOUNT_PROVIDERS[providerId] || ACCOUNT_PROVIDERS.other;
    const id = `local:${client.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    merged.push({
      id,
      source: 'local-config',
      revocable: true,
      localClientId: client.id,
      providerId: provider.id,
      providerName: provider.name,
      vendor: provider.vendor,
      accent: provider.accent,
      accountLabel: client.name || provider.name,
      clientId: null,
      clientName: client.name || null,
      clientVersion: null,
      connectionType: 'Local Client Config',
      transport: client.endpoint && client.endpoint.startsWith('https://') ? 'HTTPS + OAuth' : 'Local HTTP MCP',
      status: 'configured',
      scopes: ['local:mcp'],
      redirectHosts: [],
      endpoint: client.endpoint || null,
      configPath: client.configPath || null,
      authorizedAt: null,
      lastSeenAt: null,
      tokenExpiresAt: null,
      refreshExpiresAt: null,
      requestCount: 0,
      lastMethod: null,
      lastTool: null,
      userAgent: null,
    });
  }

  return {
    accounts: merged,
    summary: summarizeConnectedAccounts(merged),
    timestamp: new Date().toISOString(),
  };
}

async function setUniversalConnectorClient(input) {
  const clientId = String(input?.clientId || '');
  const enabled = input?.enabled === true;
  const connectorStatus = await getUniversalConnectorStatus();
  const endpoint = String(input?.endpoint || connectorStatus.endpoint || 'http://127.0.0.1:24024/mcp');
  const current = await readJson(dataPath('universal-connector-config.json'), { version: 1, managedClients: {} });
  const wasManaged = current.managedClients?.[clientId] === true;
  const result = await setLocalMcpClientEnabled({
    clientId,
    endpoint,
    enabled,
    managedByForgeLink: wasManaged,
  });
  const managedClients = { ...(current.managedClients || {}) };
  if (enabled) managedClients[clientId] = true;
  else delete managedClients[clientId];
  await writeJson(dataPath('universal-connector-config.json'), {
    ...current,
    version: 1,
    managedClients,
  });
  const clientStatus = await inspectLocalMcpClient({ clientId, managedByForgeLink: enabled });
  return { ok: true, client: clientStatus, priorResult: result };
}

async function syncManagedUniversalClients(endpoint) {
  const config = await readJson(dataPath('universal-connector-config.json'), { version: 1, managedClients: {} });
  for (const client of MANAGED_LOCAL_MCP_CLIENTS) {
    if (config.managedClients?.[client.id] !== true) continue;
    try {
      await setLocalMcpClientEnabled({
        clientId: client.id,
        endpoint,
        enabled: true,
        managedByForgeLink: true,
      });
    } catch (error) {
      console.warn('[ForgeLink] Could not refresh the managed ' + client.name + ' endpoint:', publicError(error));
    }
  }
}

function publicError(error) {
  return redactSensitive(error);
}

function loginItemQuery() {
  return process.platform === 'win32' ? { path: process.execPath } : {};
}

function linuxAutostartPath() {
  const configHome = process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config');
  return path.join(configHome, 'autostart', 'forgelink.desktop');
}

function applyLinuxLaunchAtLogin(desired) {
  const autostart = linuxAutostartPath();
  if (desired) {
    fs.mkdirSync(path.dirname(autostart), { recursive: true });
    const executable = String(process.execPath).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    const icon = path.join(process.resourcesPath, 'logo.png').replaceAll('\\', '\\\\');
    const entry = [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      'Name=ForgeLink',
      `Exec="${executable}"`,
      `Icon=${icon}`,
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      'Comment=Start ForgeLink when this Linux desktop session begins',
      '',
    ].join('\n');
    fs.writeFileSync(autostart, entry, { mode: 0o600 });
  } else {
    fs.rmSync(autostart, { force: true });
  }
  return {
    enabled: desired,
    effective: desired ? fs.existsSync(autostart) : !fs.existsSync(autostart),
    packaged: true,
    supported: true,
    path: autostart,
  };
}

function applyLaunchAtLogin(enabled) {
  const desired = enabled === true;
  const supported = ['win32', 'darwin', 'linux'].includes(process.platform);
  if (!app.isPackaged || !supported) {
    return { enabled: desired, effective: false, packaged: app.isPackaged, supported, path: null };
  }
  if (process.platform === 'linux') return applyLinuxLaunchAtLogin(desired);
  const registration = process.platform === 'win32'
    ? { openAtLogin: desired, path: process.execPath }
    : { openAtLogin: desired };
  app.setLoginItemSettings(registration);
  const effective = app.getLoginItemSettings(loginItemQuery()).openAtLogin === true;
  return { enabled: desired, effective, packaged: true, supported: true, path: process.execPath };
}

function localSecurityMaintenanceState() {
  return normalizeLocalSecurityMaintenanceState(localSecurityMaintenance);
}

function localSecurityMaintenanceMarkerPath() {
  return dataPath('local-security-maintenance.json');
}

function clearLocalSecurityMaintenanceTimer() {
  if (localSecurityMaintenanceTimer) clearTimeout(localSecurityMaintenanceTimer);
  localSecurityMaintenanceTimer = undefined;
}

async function persistLocalSecurityMaintenanceMarker() {
  const state = localSecurityMaintenanceState();
  if (!state.enabled) {
    await fsp.rm(localSecurityMaintenanceMarkerPath(), { force: true }).catch(() => {});
    return;
  }
  await writeJson(localSecurityMaintenanceMarkerPath(), {
    version: 1,
    enabled: true,
    expiresAt: state.expiresAt,
    durationMs: state.durationMs || LOCAL_SECURITY_MAINTENANCE_TTL_MS,
  });
}

const MAX_TIMER_DELAY_MS = 2_147_483_647;

function scheduleLocalSecurityMaintenanceExpiry() {
  clearLocalSecurityMaintenanceTimer();
  const state = localSecurityMaintenanceState();
  if (!state.enabled || !state.expiresAt) return;
  const remaining = state.expiresAt - Date.now();
  if (remaining <= 0) {
    void setLocalSecurityMaintenance(false, { automatic: true }).catch((error) => {
      publishStatus('error', 'Protected-source maintenance could not auto-disable cleanly.', publicError(error));
    });
    return;
  }
  const delay = Math.min(remaining, MAX_TIMER_DELAY_MS);
  localSecurityMaintenanceTimer = setTimeout(() => {
    const currentState = localSecurityMaintenanceState();
    if (!currentState.enabled) return;
    if (currentState.expiresAt && currentState.expiresAt > Date.now()) {
      scheduleLocalSecurityMaintenanceExpiry();
    } else {
      void setLocalSecurityMaintenance(false, { automatic: true }).catch((error) => {
        publishStatus('error', 'Protected-source maintenance could not auto-disable cleanly.', publicError(error));
      });
    }
  }, delay);
  localSecurityMaintenanceTimer.unref?.();
}

async function dashboardBackendPid() {
  try {
    const response = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/api/status`, { signal: AbortSignal.timeout(1200) });
    if (!response.ok) return null;
    const payload = await response.json();
    const pid = Number(payload?.pid);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function waitForBackendStopped(timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const backend = await probeMcpBackend(700);
    if (!backend.healthy) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

async function stopBackendOnly() {
  const ownedBackendPid = canonicalRuntimeOwned ? canonicalRuntimePid : null;
  canonicalRuntimeActive = false;
  canonicalRuntimePid = null;
  canonicalRuntimeOwned = false;
  if (ownedBackendPid) {
    if (process.platform === 'win32') {
      try { await stopPowerShellBackend(); } catch (error) { publishStatus('error', 'The local backend could not be stopped cleanly.', publicError(error)); }
    } else {
      try { process.kill(ownedBackendPid, 'SIGTERM'); } catch {}
    }
  }
  if (accessPromptTimer) clearInterval(accessPromptTimer);
  accessPromptTimer = undefined;
  accessPromptToken = undefined;
  if (backendProcess) {
    try { backendProcess.kill(); } catch {}
  }
  backendProcess = undefined;
  if (ownedBackendPid && process.platform === 'darwin') await waitForBackendStopped(4000);
  await ensureBackendPortsFree(2000);
}

async function ensureBackendStoppedForMaintenance() {
  const detectedPid = await dashboardBackendPid();
  await stopBackendOnly();
  let backend = await probeMcpBackend(900);
  if (backend.healthy) {
    if (process.platform === 'win32') {
      await stopPowerShellBackend();
    } else if (detectedPid) {
      try { process.kill(detectedPid, 'SIGTERM'); } catch {}
    }
  }
  if (!(await waitForBackendStopped())) {
    backend = await probeMcpBackend(900);
    if (backend.healthy) throw new Error('The existing ForgeLink backend is still running. Maintenance state was not changed.');
  }
}

async function setLocalSecurityMaintenance(enabled, { automatic = false, durationMs } = {}) {
  if (localSecurityMaintenanceChanging) throw new Error('A maintenance mode transition is already in progress.');
  const current = localSecurityMaintenanceState();
  if (enabled === current.enabled) return { ok: true, maintenance: current, status: runtimeStatus, automatic };

  localSecurityMaintenanceChanging = true;
  try {
    publishStatus('starting', enabled ? 'Activating protected-source maintenance…' : 'Ending protected-source maintenance…', 'Restarting backend safely while preserving active ChatGPT tunnels.');
    await ensureBackendStoppedForMaintenance();
    const effectiveDurationMs = enabled ? parseMaintenanceDurationMs(durationMs, LOCAL_SECURITY_MAINTENANCE_TTL_MS) : null;
    localSecurityMaintenance = enabled
      ? { enabled: true, expiresAt: Date.now() + effectiveDurationMs, durationMs: effectiveDurationMs }
      : { enabled: false, expiresAt: null, durationMs: null };
    await persistLocalSecurityMaintenanceMarker();
    scheduleLocalSecurityMaintenanceExpiry();

    const { config } = await loadConnectionState();
    let status = runtimeStatus;
    if (config.connections.some((connection) => connection.enabled)) status = await startRuntime();
    publishStatus(runtimeStatus.state, runtimeStatus.message, runtimeStatus.detail);
    return { ok: true, maintenance: localSecurityMaintenanceState(), status: runtimeStatus, automatic };
  } catch (error) {
    localSecurityMaintenance = { enabled: false, expiresAt: null, durationMs: null };
    clearLocalSecurityMaintenanceTimer();
    await persistLocalSecurityMaintenanceMarker();
    if (enabled) {
      try {
        const { config } = await loadConnectionState();
        if (config.connections.some((connection) => connection.enabled)) await startRuntime();
      } catch {}
    }
    publishStatus(runtimeStatus.state, runtimeStatus.message, runtimeStatus.detail);
    throw error;
  } finally {
    localSecurityMaintenanceChanging = false;
  }
}

async function clearStaleLocalSecurityMaintenanceOnStartup() {
  const marker = await readJson(localSecurityMaintenanceMarkerPath(), null);
  if (!marker?.enabled) return;
  localSecurityMaintenance = { enabled: false, expiresAt: null, durationMs: null };
  await fsp.rm(localSecurityMaintenanceMarkerPath(), { force: true }).catch(() => {});
  const detectedPid = await dashboardBackendPid();
  const backend = await probeMcpBackend(900);
  if (!backend.healthy) return;
  if (process.platform === 'win32') {
    try { await stopPowerShellBackend(); } catch {}
  } else if (detectedPid) {
    try { process.kill(detectedPid, 'SIGTERM'); } catch {}
  }
  await waitForBackendStopped();
}

function publishStatus(state, message, detail = '', health = {}) {
  runtimeStatus = {
    ...runtimeStatus,
    state,
    message,
    detail,
    updatedAt: Date.now(),
    maintenance: localSecurityMaintenanceState(),
    ...health,
  };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('runtime:status', runtimeStatus);
}

async function readJson(filename, fallback = null) {
  try { return JSON.parse((await fsp.readFile(filename, 'utf8')).replace(/^\uFEFF/, '')); } catch { return fallback; }
}

async function readBackendRestartStatus() {
  const candidates = [
    dataPath('.backend-restart-status.json'),
    path.join(app.getAppPath(), '.backend-restart-status.json'),
  ];
  for (const file of candidates) {
    const data = await readJson(file, null);
    if (data) return data;
  }
  return null;
}

async function writeJson(filename, value) {
  await fsp.mkdir(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${process.pid}.tmp`;
  await fsp.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await fsp.rename(temporary, filename);
}

async function validateFolder(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Choose at least one folder.');
  const folder = await fsp.realpath(path.resolve(input));
  const stat = await fsp.stat(folder);
  if (!stat.isDirectory()) throw new Error(`${folder} is not a folder.`);
  return folder;
}

function isDriveRoot(folder) {
  const root = path.parse(folder).root;
  return Boolean(root) && root.toLowerCase() === folder.toLowerCase();
}

async function findLegacyConnectionState() {
  const appData = app.getPath('appData');
  const currentUserData = app.getPath('userData');
  const candidates = new Set([
    // Product/package names used by ForgeLink builds. A packaged install can
    // reuse the signed-in Windows user's existing encrypted profile without
    // ever copying that profile into the installer.
    'ForgeLink by Vidit Shah',
    'ForgeLink',
    'forgelink',
    // Historical names supported for one-time migration.
    'Local Files for ChatGPT',
    'Local Files Desktop',
    'local-files-desktop',
    'Local-Files-for-ChatGPT',
  ]);
  const looksLikeForgeLinkProfile = (name) =>
    /^(?:forgelink(?:[ _-].*)?|local[ _-]?files(?:[ _-].*)?)$/i.test(String(name || '').trim());
  try {
    for (const entry of await fsp.readdir(appData, { withFileTypes: true })) {
      // Do not inspect arbitrary applications in AppData. Discovery is scoped
      // to ForgeLink and its historical product names only.
      if (entry.isDirectory() && looksLikeForgeLinkProfile(entry.name)) candidates.add(entry.name);
    }
  } catch {}
  for (const name of candidates) {
    const legacyDir = path.join(appData, name);
    if (path.resolve(legacyDir).toLowerCase() === path.resolve(currentUserData).toLowerCase()) continue;
    const legacyConfig = await readJson(path.join(legacyDir, 'desktop-config.json'), null);
    const normalized = normalizeConfiguration(legacyConfig);
    if (normalized.connections.length) {
      const legacySecrets = await readJson(path.join(legacyDir, 'desktop-secrets.json'), null);
      return { config: normalized, secrets: normalizeSecrets(legacySecrets, normalized.connections), source: legacyDir };
    }
  }

  // The previous standalone tunnel launcher stored the tunnel profile here.
  // It never stored the API key in this YAML, so the imported profile will
  // deliberately require the key to be entered once in the ForgeLink UI.
  const legacyProfilePath = path.join(appData, 'tunnel-client', 'local-files.yaml');
  try {
    const profile = await fsp.readFile(legacyProfilePath, 'utf8');
    const tunnelId = profile.match(/tunnel_id:\s*["']?([^"'\r\n]+)/)?.[1]?.trim();
    if (tunnelId) {
      const connection = {
        id: 'primary',
        name: 'Existing ChatGPT account',
        tunnelId,
        healthPort: 24124,
        enabled: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      return {
        config: normalizeConfiguration({ version: 2, connections: [connection] }),
        secrets: normalizeSecrets({ version: 2, connections: {} }, [connection]),
        source: path.join(appData, 'tunnel-client'),
      };
    }
  } catch {}

  return null;
}

async function readLegacyRuntimeKey() {
  if (process.platform !== 'win32') return '';
  const keyCandidates = [
    path.join(app.getPath('appData'), 'tunnel-client', 'api-key.dpapi'),
    path.join(os.homedir(), '.mcp-filesystem-chatgpt', 'tunnel-client-data', 'api-key.dpapi'),
    path.join(app.getAppPath(), 'tunnel-client-data', 'api-key.dpapi'),
  ];
  const keyFile = keyCandidates.find((candidate) => fs.existsSync(candidate));
  if (!keyFile) return '';
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-Command', '-',
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FORGELINK_LEGACY_KEY_FILE: keyFile } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
      child.on('error', reject);
      child.on('close', (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr.trim() || 'Could not decrypt the legacy runtime key.')));
      child.stdin.end('$ErrorActionPreference="Stop"; $s=ConvertTo-SecureString -String ((Get-Content -Raw -LiteralPath $env:FORGELINK_LEGACY_KEY_FILE).Trim()); $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }');
    });
    return String(result || '').trim();
  } catch (error) {
    try {
      await fsp.writeFile(
        dataPath('tunnel-client-data', 'runtime-key-migration.log'),
        JSON.stringify({ at: new Date().toISOString(), keyFile, error: String(error?.message || error || 'unknown') }) + '\\n',
        { mode: 0o600 },
      );
    } catch {}
    return '';
  }
}

async function loadConnectionState() {
  let rawConfig = await readJson(dataPath('desktop-config.json'), null);
  let rawSecrets = await readJson(dataPath('desktop-secrets.json'), null);
  let config = normalizeConfiguration(rawConfig);
  let secrets = normalizeSecrets(rawSecrets, config.connections);
  if (IS_DEV_STANDALONE) {
    // A development profile must never migrate the installed app's tunnel IDs,
    // encrypted account credentials or broad filesystem grants.
    if (!rawConfig || config.connections.length) {
      config = normalizeConfiguration({
        ...config,
        allowedRoots: [app.getAppPath()],
        connections: [],
        terminalMode: 'off',
        systemControlMode: 'off',
        headlessBackground: false,
        launchAtLogin: false,
        browserAgentEnabled: false,
      });
      secrets = normalizeSecrets(null, []);
      await writeJson(dataPath('desktop-config.json'), config);
      await writeJson(dataPath('desktop-secrets.json'), secrets);
    }
    cachedHeadlessBackground = config.headlessBackground === true;
    cachedAutomationMode = isHeadless ? 'headless' : normalizeAutomationMode(config.automationMode);
    return { config, secrets };
  }
  cachedHeadlessBackground = config.headlessBackground === true;
  cachedAutomationMode = isHeadless ? 'headless' : normalizeAutomationMode(config.automationMode);

  // ForgeLink was renamed from the previous desktop app. Preserve the old
  // tunnel/account profile automatically instead of presenting a blank setup.
  if (!config.connections.length) {
    const legacy = await findLegacyConnectionState();
    if (legacy) {
      config = legacy.config;
      secrets = legacy.secrets;
      rawConfig = null;
      rawSecrets = null;
      await writeJson(dataPath('desktop-config.json'), config);
      await writeJson(dataPath('desktop-secrets.json'), secrets);
    }
  }

  // The old setup stored the runtime key as a Windows DPAPI SecureString.
  // Migrate that credential into Electron safeStorage once, without ever
  // writing the plaintext key to disk or exposing it to the renderer.
  if (config.connections.length) {
    let migratedAny = false;
    for (const connection of config.connections) {
      if (!secrets.connections?.[connection.id]?.apiKey) {
        const legacyKey = await readLegacyRuntimeKey();
        if (legacyKey && safeStorage.isEncryptionAvailable()) {
          secrets.connections[connection.id] = {
            ...(secrets.connections[connection.id] || {}),
            apiKey: safeStorage.encryptString(legacyKey).toString('base64'),
          };
          migratedAny = true;
        }
      }
    }
    if (migratedAny) {
      await writeJson(dataPath('desktop-secrets.json'), secrets);
    }
  }

  const needsConfigMigration = JSON.stringify(rawConfig) !== JSON.stringify(config);
  const needsSecretMigration = JSON.stringify(rawSecrets) !== JSON.stringify(secrets);
  if (needsConfigMigration && rawConfig !== null) await writeJson(dataPath('desktop-config.json'), config);
  if (needsSecretMigration && rawSecrets !== null) await writeJson(dataPath('desktop-secrets.json'), secrets);
  return { config, secrets };
}

async function loadConfiguration() {
  return (await loadConnectionState()).config;
}

function runtimeIsActive() {
  return ['starting', 'running', 'degraded'].includes(runtimeStatus.state);
}

function safeConnectionLogName(id) {
  return String(id || 'connection').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}

async function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    const finish = (available) => {
      try { server.close(); } catch {}
      resolve(available);
    };
    server.once('error', () => finish(false));
    server.once('listening', () => finish(true));
    server.listen(port, '127.0.0.1');
  });
}

async function chooseHealthPort(configConnections, preferredPort, reservedPorts) {
  if (Number.isInteger(preferredPort) && !reservedPorts.has(preferredPort) && await isPortAvailable(preferredPort)) return preferredPort;
  const next = chooseNextHealthPort(configConnections, reservedPorts);
  if (await isPortAvailable(next)) return next;
  for (let port = next + 1; port <= 24223; port += 1) {
    if (reservedPorts.has(port)) continue;
    if (await isPortAvailable(port)) return port;
  }
  throw new Error('No free local health port is available for another tunnel.');
}

async function saveSharedConfiguration(input) {
  const { config } = await loadConnectionState();
  const roots = [];
  for (const root of Array.isArray(input?.roots) ? input.roots : []) roots.push(await validateFolder(root));
  const uniqueRoots = [...new Map(roots.map((root) => [process.platform === 'win32' ? root.toLowerCase() : root, root])).values()];
  if (!uniqueRoots.length) throw new Error('Choose at least one folder for ChatGPT.');
  const previousAccess = await readJson(dataPath('access-config.json'), {});
  const rootKey = (root) => process.platform === 'win32' ? String(root).toLowerCase() : String(root);
  const selectedKeys = new Set(uniqueRoots.map(rootKey));
  const previousSetupKeys = new Set((Array.isArray(config.allowedRoots) ? config.allowedRoots : []).map(rootKey));
  for (const root of uniqueRoots) {
    if (isDriveRoot(root) && !previousSetupKeys.has(rootKey(root)) && !approvedDriveRoots.has(rootKey(root))) {
      throw new Error('To add an entire drive, select it in the native folder picker and confirm the whole-drive warning first.');
    }
  }
  const dynamicWriteRoots = (Array.isArray(previousAccess.allowedRoots) ? previousAccess.allowedRoots : []).filter((root) => !previousSetupKeys.has(rootKey(root)) && !selectedKeys.has(rootKey(root)));
  const dynamicReadOnlyRoots = (Array.isArray(previousAccess.readOnlyRoots) ? previousAccess.readOnlyRoots : []).filter((root) => !selectedKeys.has(rootKey(root)) && !dynamicWriteRoots.some((writeRoot) => rootKey(writeRoot) === rootKey(root)));
  const terminalMode = normalizeTerminalMode(input?.terminalMode);
  const systemControlMode = normalizeSystemControlMode(input?.systemControlMode ?? config.systemControlMode);
  const automationMode = normalizeAutomationMode(input?.automationMode ?? config.automationMode);
  const headlessBackground = input?.headlessBackground != null
    ? input.headlessBackground === true
    : config.headlessBackground === true;
  const nextConfig = {
    ...config,
    version: 2,
    allowedRoots: uniqueRoots,
    terminalMode,
    systemControlMode,
    automationMode,
    headlessBackground,
    launchAtLogin: input?.launchAtLogin === true,
  };
  cachedAutomationMode = automationMode;
  cachedHeadlessBackground = headlessBackground;
  const access = { allowedRoots: [...uniqueRoots, ...dynamicWriteRoots], readOnlyRoots: dynamicReadOnlyRoots, terminalMode, systemControlMode, automationMode };
  const wasRunning = runtimeIsActive();
  if (wasRunning) await stopRuntime();
  const password = crypto.randomBytes(32).toString('base64url');
  const env = `# Created by ForgeLink.\\nALLOWED_ROOT=${uniqueRoots[0]}\\nPORT=${PORT}\\nDASHBOARD_PORT=${DASHBOARD_PORT}\\nOAUTH_LOGIN_PASSWORD=${password}\\n`;
  await Promise.all([
    writeJson(dataPath('desktop-config.json'), nextConfig),
    writeJson(dataPath('access-config.json'), access),
    syncUniversalConnectorAccessConfig(access),
    fsp.writeFile(dataPath('.env'), env, { mode: 0o600 }),
  ]);
  for (const root of uniqueRoots) approvedDriveRoots.delete(rootKey(root));
  applyLaunchAtLogin(nextConfig.launchAtLogin);
  if (wasRunning || process.platform === 'darwin') await startRuntime();
  return { configuration: sanitizeConfiguration(nextConfig, Object.fromEntries(tunnelRuntime)) };
}

async function saveConnection(input) {
  const { config, secrets } = await loadConnectionState();
  const existing = config.connections.find((connection) => connection.id === String(input?.id || ''));
  const id = existing?.id || crypto.randomUUID();
  const existingSecret = secrets.connections?.[id]?.apiKey || '';
  const { name, tunnelId, apiKey } = validateConnectionInput(input, existingSecret);
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure system storage is not available. Sign in to your computer and try again.');

  const wasRunning = runtimeIsActive();
  if (wasRunning) await stopRuntime();
  const now = Date.now();
  const healthPort = existing?.healthPort || await chooseHealthPort(config.connections, undefined, new Set(config.connections.map((connection) => connection.healthPort)));
  const connection = {
    ...(existing || {}),
    id,
    name,
    tunnelId,
    healthPort,
    enabled: input?.enabled !== false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const nextConfig = {
    ...normalizeConfiguration(config),
    version: 2,
    connections: existing ? config.connections.map((item) => item.id === id ? connection : item) : [...config.connections, connection],
  };
  const nextSecrets = normalizeSecrets(secrets, nextConfig.connections);
  nextSecrets.connections[id] = {
    ...(nextSecrets.connections[id] || {}),
    ...(apiKey ? { apiKey: safeStorage.encryptString(apiKey).toString('base64') } : {}),
  };
  const profileDir = dataPath('tunnel-client-data', 'profiles');
  await fsp.mkdir(profileDir, { recursive: true });
  const profileName = `forge-${safeConnectionLogName(id)}`;
  await Promise.all([
    writeJson(dataPath('desktop-config.json'), nextConfig),
    writeJson(dataPath('desktop-secrets.json'), nextSecrets),
    fsp.writeFile(path.join(profileDir, `${profileName}.yaml`), buildTunnelProfile(connection, healthPort), { mode: 0o600 }),
  ]);
  if (wasRunning) {
    try { await startRuntime(); } catch (error) { publishStatus('error', `Saved ${name}, but the tunnel service did not fully reconnect.`, publicError(error)); }
  }
  return { configuration: sanitizeConfiguration(nextConfig, Object.fromEntries(tunnelRuntime)) };
}

async function deleteConnection(id) {
  const { config, secrets } = await loadConnectionState();
  const target = config.connections.find((connection) => connection.id === String(id || ''));
  if (!target) throw new Error('That ChatGPT connection no longer exists.');
  const wasRunning = runtimeIsActive();
  if (wasRunning) await stopRuntime();
  const nextConfig = { ...config, version: 2, connections: config.connections.filter((connection) => connection.id !== target.id) };
  const nextSecrets = normalizeSecrets(secrets, nextConfig.connections);
  delete nextSecrets.connections[target.id];
  const profilePath = path.join(dataPath('tunnel-client-data', 'profiles'), `forge-${safeConnectionLogName(target.id)}.yaml`);
  await Promise.all([
    writeJson(dataPath('desktop-config.json'), nextConfig),
    writeJson(dataPath('desktop-secrets.json'), nextSecrets),
    fsp.rm(profilePath, { force: true }),
  ]);
  if (wasRunning && (process.platform === 'darwin' || nextConfig.connections.some((connection) => connection.enabled))) {
    try { await startRuntime(); } catch (error) { publishStatus('error', 'The remaining tunnel profiles were saved, but reconnection failed.', publicError(error)); }
  }
  return { configuration: sanitizeConfiguration(nextConfig, Object.fromEntries(tunnelRuntime)) };
}

async function setConnectionEnabled(id, enabled) {
  const { config } = await loadConnectionState();
  const target = config.connections.find((connection) => connection.id === String(id || ''));
  if (!target) throw new Error('That ChatGPT connection no longer exists.');
  const wasRunning = runtimeIsActive();
  if (wasRunning) await stopRuntime();
  const nextConfig = {
    ...config,
    version: 2,
    connections: config.connections.map((connection) => connection.id === target.id ? { ...connection, enabled: enabled === true, updatedAt: Date.now() } : connection),
  };
  await writeJson(dataPath('desktop-config.json'), nextConfig);
  if (wasRunning && (process.platform === 'darwin' || nextConfig.connections.some((connection) => connection.enabled))) await startRuntime();
  return { configuration: sanitizeConfiguration(nextConfig, Object.fromEntries(tunnelRuntime)), status: runtimeStatus };
}

function tunnelBinaryPath() {
  const name = process.platform === 'win32' ? 'tunnel-client.exe' : 'tunnel-client';
  return app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.resolve(app.getAppPath(), 'vendor', 'tunnel-client', `${process.platform}-${process.arch}`, name);
}

function serverScriptPath() {
  return app.isPackaged ? path.join(process.resourcesPath, 'backend-entry.mjs') : path.join(app.getAppPath(), 'server.mjs');
}

function lifecycleScriptPath() {
  return app.isPackaged ? path.join(process.resourcesPath, 'start-mcp.ps1') : path.join(app.getAppPath(), 'start-mcp.ps1');
}

function powerShellExecutable() {
  return process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'pwsh';
}

function backendLifecycleEnv(base = process.env) {
  const logs = dataPath('tunnel-client-data');
  fs.mkdirSync(logs, { recursive: true });
  return {
    ...base,
    FORGELINK_SERVER_SCRIPT: serverScriptPath(),
    FORGELINK_NODE_EXE: process.execPath,
    ELECTRON_RUN_AS_NODE: '1',
    FORGELINK_ENV_FILE: dataPath('.env'),
    FORGELINK_SERVER_OUT: path.join(logs, 'server.log'),
    FORGELINK_SERVER_ERR: path.join(logs, 'server.err.log'),
  };
}

async function writeBackendBootstrap(env) {
  const lifecycleEnv = backendLifecycleEnv(env);
  const keys = [
    'MCP_ACCESS_PROMPT_TOKEN','MCP_DATA_DIR','MCP_ASSET_DIR','PORT','DASHBOARD_PORT',
    'NO_AUTH','PUBLIC_URL','FORGELINK_SERVER_SCRIPT','FORGELINK_NODE_EXE',
    'ELECTRON_RUN_AS_NODE','FORGELINK_ENV_FILE','FORGELINK_SERVER_OUT','FORGELINK_SERVER_ERR',
    'FORGELINK_LOCAL_SECURITY_MAINTENANCE','FORGELINK_LOCAL_SECURITY_MAINTENANCE_EXPIRES_AT',
    'FORGELINK_WORKSPACE_AGENTS','FORGELINK_WORKSPACE_AGENT_ACCESS_TOKEN',
    'FORGELINK_WORKSPACE_AGENT_TRIGGER_ID','FORGELINK_WORKSPACE_AGENT_TRIGGER_IDS',
    'FORGELINK_WORKSPACE_AGENT_API_BASE','FORGELINK_WORKSPACE_AGENT_POLL_MS',
    'FORGELINK_WORKSPACE_AGENT_MAX_WAIT_MS',
  ];
  const payload = Object.fromEntries(keys.filter((key) => lifecycleEnv[key] != null).map((key) => [key, String(lifecycleEnv[key])]));
  const file = dataPath(`backend-bootstrap-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
  await fsp.writeFile(file, JSON.stringify(payload), { mode: 0o600 });
  return file;
}

function spawnPowerShellLifecycle(args, env, logName) {
  const script = lifecycleScriptPath();
  if (!fs.existsSync(script)) throw new Error('The ForgeLink PowerShell launcher is missing. Reinstall the application.');
  return spawnLogged(
    powerShellExecutable(),
    ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
    backendLifecycleEnv(env),
    logName,
  );
}

function waitForProcessExit(child, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child?.off?.('error', onError);
      child?.off?.('exit', onExit);
      if (error) reject(error);
      else resolve(code);
    };
    const onError = (error) => finish(error);
    const onExit = (code) => finish(null, code);
    child?.once?.('error', onError);
    child?.once?.('exit', onExit);
    const timer = setTimeout(() => finish(new Error('The ForgeLink PowerShell lifecycle command timed out.')), timeoutMs);
  });
}

async function waitForDashboardBackendPid(timeoutMs = 45000, shouldAbort = () => false) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shouldAbort()) return null;
    try {
      const response = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/api/status`, { signal: AbortSignal.timeout(1200) });
      if (response.ok) {
        const payload = await response.json();
        const pid = Number(payload.pid);
        if (Number.isInteger(pid) && pid > 0 && (await probeMcpBackend(1200)).healthy) return pid;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return null;
}

async function stopPowerShellBackend() {
  const bootstrapFile = await writeBackendBootstrap(process.env);
  try {
    const child = spawnPowerShellLifecycle(['-Stop', '-BootstrapFile', bootstrapFile], process.env, 'backend-stop');
    const code = await waitForProcessExit(child, 30000);
    if (code !== 0) throw new Error(`ForgeLink backend stop failed with exit code ${code ?? 'unknown'}.`);
  } finally {
    await fsp.rm(bootstrapFile, { force: true }).catch(() => {});
  }
}

function spawnLogged(file, args, env, logName) {
  const logs = dataPath('tunnel-client-data');
  fs.mkdirSync(logs, { recursive: true });
  const output = fs.openSync(path.join(logs, `${logName}.log`), 'a');
  const errors = fs.openSync(path.join(logs, `${logName}.err.log`), 'a');
  // In a packaged Electron app app.getAppPath() points inside app.asar,
  // which is not a valid Windows working directory for native child processes.
  // Use the unpacked resources directory so spawn() does not fail with ENOENT.
  const cwd = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', output, errors] });
  fs.closeSync(output);
  fs.closeSync(errors);
  return child;
}

function spawnBackend(env) {
  const logs = dataPath('tunnel-client-data');
  fs.mkdirSync(logs, { recursive: true });
  const output = fs.createWriteStream(path.join(logs, 'server.log'), { flags: 'a' });
  const errors = fs.createWriteStream(path.join(logs, 'server.err.log'), { flags: 'a' });
  const child = utilityProcess.fork(serverScriptPath(), ['--no-auth', `--public-url=http://localhost:${PORT}`], {
    env,
    stdio: 'pipe',
    serviceName: 'ForgeLink local backend',
  });
  child.stdout?.pipe(output);
  child.stderr?.pipe(errors);
  child.once('exit', () => { output.end(); errors.end(); });
  return child;
}

function ensureDevelopmentArtifactBundle() {
  if (app.isPackaged) return;
  const root = app.getAppPath();
  const source = path.join(root, 'desktop', 'artifact-ui-client.js');
  const bundle = path.join(root, 'desktop', 'artifact-ui-client.bundle.js');
  const sourceContents = fs.readFileSync(source);
  const bundleHeader = fs.existsSync(bundle) ? fs.readFileSync(bundle, 'utf8').slice(0, 256) : '';
  if (sourceContents.length === 0 && bundleHeader.includes('FORGELINK_SOURCE_SHA256:')) {
    console.warn('[ForgeLink] Artifact UI source is empty; keeping the last built bundle so the backend can start.');
    return;
  }
  const sourceHash = crypto.createHash('sha256').update(sourceContents).digest('hex');
  const marker = `FORGELINK_SOURCE_SHA256:${sourceHash}`;
  if (bundleHeader.includes(marker)) return;
  if (bundleHeader.includes('FORGELINK_SOURCE_SHA256:') && fs.statSync(bundle).mtimeMs > fs.statSync(source).mtimeMs) {
    console.warn('[ForgeLink] Artifact UI source is older than its built bundle; keeping the newer bundle.');
    return;
  }

  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-artifact-ui-native.mjs')], {
    cwd: root,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Could not rebuild ForgeLink's artifact UI before starting the backend: ${result.error?.message || result.stderr?.trim() || `exit code ${result.status}`}`);
  }
}

async function ensureBackendPortsFree(timeoutMs = 5000) {
  if (backendProcess) {
    try { backendProcess.kill(); } catch {}
    backendProcess = undefined;
  }
  // Never terminate another process simply because it owns an endpoint.
  // This also prevents development launches from killing the installed MCP service.
  for (const port of [PORT, DASHBOARD_PORT]) {
    if (await isPortListening(port)) {
      throw new Error(`Local service port ${port} is already occupied. Stop the owning instance or use the isolated development profile.`);
    }
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const b = await probeMcpBackend(200);
    const d = await probeLoopback('/dashboard/api/status', DASHBOARD_PORT, 200);
    if (!b.healthy && !d.healthy) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return true;
}

async function startBackendAsCurrentUser(env) {
  ensureDevelopmentArtifactBundle();
  await ensureBackendPortsFree();
  const child = spawnBackend(env);
  backendProcess = child;
  let exitCode = null;
  child.once('error', (error) => {
    publishStatus('error', 'The local service could not be launched.', publicError(error));
  });
  child.once('exit', async (code) => {
    exitCode = code;
    if (backendProcess === child) backendProcess = undefined;

    const restart = await readBackendRestartStatus();
    const isRestarting = restart &&
      ['requested', 'handoff_pending', 'waiting_for_old_process_exit', 'starting_new_process', 'waiting_for_ready'].includes(restart.status) &&
      (Date.now() - Date.parse(restart.at || 0) < 60000);

    if (isRestarting) {
      publishStatus('starting', 'Restarting ForgeLink backend…', 'ChatGPT Web initiated an in-place backend restart. Reconnecting refreshed backend…');
      const mcpReady = await waitForMcpBackend(35000);
      if (mcpReady) {
        canonicalRuntimeActive = true;
        canonicalRuntimeOwned = true;
        await reconcileRuntimeHealth({ force: true });
        publishStatus('running', 'ForgeLink is running normally', 'Backend refreshed and reconnected to ChatGPT Web.');
      }
      return;
    }

    if (runtimeIsActive()) publishStatus('error', 'The local service stopped unexpectedly.', `Exit code ${code ?? 'unknown'}`);
  });
  const pid = await waitForUtilityProcessPid(child, 5000);
  if (!pid) {
    try { child.kill(); } catch {}
    const exitDetail = exitCode == null ? '' : ` It exited with code ${exitCode}.`;
    throw new Error(`The local MCP process did not spawn successfully.${exitDetail} Check Logs & Diagnostics for server.err.log.`);
  }
  const ready = await waitFor(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/api/status`, (response, text) => {
    if (!response.ok) return false;
    try { return Number(JSON.parse(text).pid) === pid; } catch { return false; }
  }, 15000);
  const mcpReady = ready && await waitForMcpBackend(15000);
  if (!ready || !mcpReady) {
    try { child.kill(); } catch {}
    throw new Error(`The local MCP server did not answer MCP tools/list for PID ${pid}. Check Logs & Diagnostics for server.err.log.`);
  }
  return pid;
}

async function waitForUtilityProcessPid(child, timeoutMs = 5000) {
  const currentPid = Number(child?.pid);
  if (Number.isInteger(currentPid) && currentPid > 0) return currentPid;

  return await new Promise((resolve) => {
    let settled = false;
    let timer;
    const finish = (pid) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child?.off?.('spawn', onSpawn);
      child?.off?.('exit', onExit);
      resolve(pid);
    };
    const onSpawn = () => {
      const pid = Number(child?.pid);
      finish(Number.isInteger(pid) && pid > 0 ? pid : null);
    };
    const onExit = () => finish(null);

    child?.once?.('spawn', onSpawn);
    child?.once?.('exit', onExit);
    timer = setTimeout(() => finish(null), timeoutMs);

    // Close the tiny race where spawn happened after the first check but
    // before the listeners above were attached.
    const pidAfterListeners = Number(child?.pid);
    if (Number.isInteger(pidAfterListeners) && pidAfterListeners > 0) finish(pidAfterListeners);
  });
}

async function waitFor(url, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
      const text = await response.text();
      if (predicate(response, text)) return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

async function probeLoopback(pathname, port, timeoutMs = 1400) {
  const startedAt = Date.now();
  try {
    const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
      headers: { accept: 'text/plain, application/json' },
    });
    const body = (await response.text()).replaceAll('"', '').trim();
    return {
      healthy: response.ok,
      status: response.status,
      latencyMs: Date.now() - startedAt,
      body: body.slice(0, 64),
    };
  } catch (error) {
    return {
      healthy: false,
      latencyMs: Date.now() - startedAt,
      error: String(error?.name || error?.code || 'UNREACHABLE').slice(0, 64),
    };
  }
}

async function probeMcpBackend(timeoutMs = 1400) {
  const startedAt = Date.now();
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'forgelink-health', method: 'tools/list', params: {} }),
      redirect: 'manual',
    });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      const dataLine = text.split(/\r?\n/).find((line) => line.startsWith('data:'));
      if (dataLine) {
        try { payload = JSON.parse(dataLine.slice(5).trim()); } catch {}
      }
    }
    const tools = payload?.result?.tools;
    const healthy = response.ok && Array.isArray(tools) && !payload?.error;
    return {
      healthy,
      status: response.status,
      latencyMs: Date.now() - startedAt,
      body: healthy ? `${tools.length} MCP tools` : 'MCP tools/list unavailable',
    };
  } catch (error) {
    return {
      healthy: false,
      latencyMs: Date.now() - startedAt,
      error: String(error?.name || error?.code || 'UNREACHABLE').slice(0, 64),
    };
  }
}

async function waitForMcpBackend(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await probeMcpBackend()).healthy) return true;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

async function reconcileRuntimeHealth({ force = false } = {}) {
  if (runtimeHealthInFlight) return runtimeStatus;
  runtimeHealthInFlight = true;
  try {
    const { config } = await loadConnectionState();

    const enabledConnections = IS_DEV_STANDALONE ? [] : config.connections.filter((connection) => connection.enabled);
    if (!enabledConnections.length) {
      if (IS_DEV_STANDALONE || process.platform === 'darwin') {
        const backend = await probeMcpBackend();
        const ready = backend.healthy;
        if (force || runtimeStatus.state !== (ready ? 'running' : 'stopped')) {
          publishStatus(ready ? 'running' : 'stopped', ready ? 'Local MCP service ready' : 'Local MCP service offline',
            'Local clients connect to the loopback MCP endpoint.', {
              checkedAt: new Date().toISOString(),
              backend: { healthy: ready, status: backend.status ?? null, latencyMs: backend.latencyMs },
              connections: {},
            });
        }
        return runtimeStatus;
      }
      if (force || runtimeStatus.state !== 'stopped') publishStatus('stopped', 'No enabled ChatGPT tunnel connections.', 'Add and enable a tunnel profile.');
      return runtimeStatus;
    }

    const backend = await probeMcpBackend();
    const checkedAt = new Date().toISOString();
    const connectionResults = await Promise.all(enabledConnections.map(async (connection) => {
      const current = tunnelRuntime.get(connection.id) || {};
      const healthPort = Number(current.healthPort || connection.healthPort);
      const health = await probeLoopback('/readyz', healthPort);
      const ready = health.healthy && health.body === 'ready';
      const next = {
        ...current,
        state: ready ? 'running' : (current.state === 'starting' ? 'starting' : 'stopped'),
        message: ready ? 'Connected securely' : 'Not connected',
        healthPort,
        name: connection.name,
        tunnelIdMasked: maskConnection(connection).tunnelIdMasked,
        checkedAt,
        latencyMs: health.latencyMs,
        healthStatus: health.status ?? null,
        ownership: tunnelProcesses.has(connection.id) ? 'managed' : 'detected',
      };
      tunnelRuntime.set(connection.id, next);
      return next;
    }));

    const live = connectionResults.filter((connection) => connection.state === 'running').length;
    const derived = deriveRuntimeState({
      backendHealthy: backend.healthy,
      liveConnections: live,
      enabledConnections: enabledConnections.length,
    });

    // Do not let a health poll turn an in-progress launch into "degraded" or
    // "stopped" while Windows elevation and the backend are still starting.
    if (runtimeStartInFlight || (runtimeStatus.state === 'starting' && Date.now() - (runtimeStatus.updatedAt || 0) < 20000)) return runtimeStatus;
    publishStatus(derived.state, derived.message, derived.detail, {
      checkedAt,
      backend: { healthy: backend.healthy, status: backend.status ?? null, latencyMs: backend.latencyMs },
      connections: Object.fromEntries(connectionResults.map((connection) => [connection.id, connection])),
    });
    if (backend.healthy) {
      backendUnhealthyChecks = 0;
      runtimeRecoveryAttempted = false;
    } else if (canonicalRuntimeActive && !runtimeRecoveryAttempted && ++backendUnhealthyChecks >= 3) {
      runtimeRecoveryAttempted = true;
      void startRuntime().catch((error) => publishStatus('error', 'The local backend could not be restored.', publicError(error)));
    }
    return runtimeStatus;
  } finally {
    runtimeHealthInFlight = false;
  }
}

function startRuntimeHealthMonitor() {
  if (runtimeHealthTimer) clearInterval(runtimeHealthTimer);
  runtimeHealthTimer = setInterval(() => { void reconcileRuntimeHealth(); }, 1500);
  void reconcileRuntimeHealth({ force: true });
}

function stopRuntimeHealthMonitor() {
  if (runtimeHealthTimer) clearInterval(runtimeHealthTimer);
  runtimeHealthTimer = undefined;
}

async function stopRuntime() {
  await stopBackendOnly();
  for (const child of tunnelProcesses.values()) {
    try { child.kill(); } catch {}
  }
  tunnelProcesses.clear();
  tunnelRuntime.clear();
  publishStatus('stopped', 'Service stopped', 'All configured tunnel clients are disconnected.', {
    checkedAt: new Date().toISOString(),
    backend: { healthy: false, status: null, latencyMs: null },
    connections: {},
  });
  return runtimeStatus;
}

async function handleAccessPrompt() {
  if (accessPromptInProgress || !accessPromptToken || !['running', 'degraded'].includes(runtimeStatus.state)) return;
  accessPromptInProgress = true;
  try {
    const headers = { 'x-forgelink-access-token': accessPromptToken };
    const response = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/api/access-requests`, { headers, signal: AbortSignal.timeout(1500) });
    if (!response.ok) return;
    const { requests = [] } = await response.json();
    const request = requests[0];
    if (!request) return;

    const wholeDrive = request.isDriveRoot === true;
    const extraConfirmation = request.requiresExtraConfirmation === true;
    const operatingSystem = platformName(process.platform);
    const accessLabel = request.access === 'read_write' ? 'read and modify files' : 'read files';
    const persistentRequest = request.persistent === true;
    const detail = [
      `Requested folder: ${request.path}`,
      `Requested permission: ${accessLabel}`,
      persistentRequest ? 'The permanent option is saved on this computer and remains until removed in ForgeLink.' : 'If approved, access lasts 15 minutes and is not saved after the app closes.',
      'There is no background disk upload, but files ChatGPT explicitly reads can be sent through your ChatGPT session.',
      request.justification ? `ChatGPT says: ${request.justification}` : '',
      extraConfirmation ? `WARNING: This is a broad or system-sensitive location${wholeDrive ? ' (an entire drive root)' : ''}. It may contain personal files, browser data, application settings, or operating-system files. ${operatingSystem} still enforces this account’s file permissions.` : '',
    ].filter(Boolean).join('\n\n');
    const buttons = persistentRequest
      ? request.access === 'read_write'
        ? ['Deny', 'Allow read-only for 15 minutes', 'Allow read and modify for 15 minutes', 'Always allow read and modify']
        : ['Deny', 'Allow read-only for 15 minutes', 'Always allow read-only']
      : request.access === 'read_write'
        ? ['Deny', 'Allow read-only for 15 minutes', 'Allow read and modify for 15 minutes']
        : ['Deny', 'Allow read-only for 15 minutes'];
    const promptOptions = { type: extraConfirmation || persistentRequest ? 'warning' : 'question', title: 'ChatGPT is requesting folder access', message: persistentRequest ? 'Choose whether to grant lasting filesystem access.' : 'Approve this temporary filesystem permission?', detail, buttons, defaultId: 0, cancelId: 0, noLink: true };
    const choice = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showMessageBox(mainWindow, promptOptions)
      : await dialog.showMessageBox(promptOptions);
    let decision = 'deny';
    let persistent = false;
    if (persistentRequest) {
      if (request.access === 'read_write' && choice.response === 1) decision = 'read';
      if (request.access === 'read_write' && choice.response === 2) decision = 'read_write';
      if (request.access === 'read_write' && choice.response === 3) { decision = 'read_write'; persistent = true; }
      if (request.access === 'read' && choice.response === 1) decision = 'read';
      if (request.access === 'read' && choice.response === 2) { decision = 'read'; persistent = true; }
    } else {
      if (choice.response === 1) decision = 'read';
      if (choice.response === 2) decision = 'read_write';
    }

    if (extraConfirmation && decision !== 'deny') {
      const confirmed = mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, { type: 'warning', title: wholeDrive ? 'Confirm whole-drive access' : 'Confirm broad folder access', message: `You are granting ${persistent ? 'persistent' : 'temporary'} ${decision === 'read_write' ? 'read and modify' : 'read-only'} access to ${request.path}.`, detail: `This may expose a broad set of private or operating-system files to ChatGPT through the selected tools. ${persistent ? 'The grant will be saved on this computer until removed in ForgeLink.' : 'The grant expires after 15 minutes.'} Continue only if you understand and want this access.`, buttons: ['Cancel', wholeDrive ? 'Confirm whole-drive access' : 'Confirm broad access'], defaultId: 0, cancelId: 0, noLink: true })
        : await dialog.showMessageBox({ type: 'warning', title: wholeDrive ? 'Confirm whole-drive access' : 'Confirm broad folder access', message: `You are granting ${persistent ? 'persistent' : 'temporary'} ${decision === 'read_write' ? 'read and modify' : 'read-only'} access to ${request.path}.`, detail: `This may expose a broad set of private or operating-system files to ChatGPT through the selected tools. ${persistent ? 'The grant will be saved on this computer until removed in ForgeLink.' : 'The grant expires after 15 minutes.'} Continue only if you understand and want this access.`, buttons: ['Cancel', wholeDrive ? 'Confirm whole-drive access' : 'Confirm broad access'], defaultId: 0, cancelId: 0, noLink: true });
      if (confirmed.response !== 1) decision = 'deny';
    }

    await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/api/access-requests/${encodeURIComponent(request.id)}/resolve`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ decision, persistent }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Requests expire automatically; keep the local owner-facing prompt loop alive.
  } finally {
    accessPromptInProgress = false;
  }
}

async function handleSecurityMaintenanceApproval() {
  if (maintenanceApprovalInProgress || !accessPromptToken || !['running', 'degraded'].includes(runtimeStatus.state)) return;
  if (localSecurityMaintenanceState().enabled) return;

  maintenanceApprovalInProgress = true;
  try {
    const headers = { 'x-forgelink-access-token': accessPromptToken };
    const response = await fetch(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/api/security-maintenance-request`, {
      headers,
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return;
    const payload = await response.json();
    const request = payload?.request;
    if (!request || request.status !== 'approved') return;

    const rawDuration = request.durationMs ?? request.grant?.durationMs ?? request.duration ?? (request.durationMinutes ? request.durationMinutes * 60_000 : undefined);
    const durationMs = parseMaintenanceDurationMs(rawDuration, LOCAL_SECURITY_MAINTENANCE_TTL_MS);

    await setLocalSecurityMaintenance(true, { automatic: false, durationMs });
  } catch {
    // Older backends do not expose the ChatGPT maintenance handoff endpoint.
    // Once the protected bootstrap is installed, an approved request is consumed
    // here by the local desktop enforcer and the runtime restarts into maintenance.
  } finally {
    maintenanceApprovalInProgress = false;
  }
}

function startAccessPromptPolling() {
  if (accessPromptTimer) clearInterval(accessPromptTimer);
  accessPromptTimer = setInterval(() => {
    void handleAccessPrompt();
    void handleSecurityMaintenanceApproval();
  }, 1000);
  void handleAccessPrompt();
  void handleSecurityMaintenanceApproval();
}

async function detectExistingTransport() {
  // A backend and its tunnels are separate processes. Detect the backend
  // independently so a manually-started (or previously adopted) backend does
  // not prevent ForgeLink from starting the configured tunnels itself.
  //
  // ForgeLink owns the backend whenever it starts it. If another compatible
  // backend is already listening, we adopt it rather than creating a second
  // server on the same ports.
  const backend = await probeMcpBackend();
  if (!backend.healthy) return null;

  const tunnel = await probeLoopback('/readyz', HEALTH_PORT);
  canonicalRuntimeActive = true;
  canonicalRuntimePid = null;
  canonicalRuntimeOwned = false;
  return {
    backend: { healthy: true, status: backend.status, latencyMs: backend.latencyMs },
    tunnel: tunnel.healthy && tunnel.body === 'ready'
      ? { healthPort: HEALTH_PORT, ready: true, status: tunnel.status }
      : { healthPort: HEALTH_PORT, ready: false, status: tunnel.status ?? null },
    ownership: 'detected',
  };
}


let devRuntimeStartPromise = null;
async function startDevLocalRuntime() {
  if (!IS_DEV_STANDALONE) throw new Error('The local-only developer service is available only in development.');
  if (devRuntimeStartPromise) return devRuntimeStartPromise;
  devRuntimeStartPromise = (async () => {
    if (backendProcess && (await probeMcpBackend()).healthy) return runtimeStatus;
    accessPromptToken = crypto.randomBytes(32).toString('hex');
    const env = applyLocalSecurityMaintenanceEnv({
      ...process.env,
      MCP_ACCESS_PROMPT_TOKEN: accessPromptToken,
      MCP_DATA_DIR: app.getPath('userData'),
      MCP_ASSET_DIR: app.getAppPath(),
      ALLOWED_ROOT: app.getAppPath(),
      PORT: String(PORT),
      DASHBOARD_PORT: String(DASHBOARD_PORT),
      FORGELINK_BROWSER_AGENT_PORT: String(BROWSER_AGENT_PORT),
      NO_AUTH: '1',
      PUBLIC_URL: 'http://localhost:' + PORT,
    }, localSecurityMaintenanceState());
    delete env.OPENAI_API_KEY;
    publishStatus('starting', 'Starting local development MCP service…');
    const pid = await startBackendAsCurrentUser(env);
    canonicalRuntimeActive = true;
    canonicalRuntimePid = pid;
    canonicalRuntimeOwned = true;
    publishStatus('running', 'Local ForgeLink development service ready', 'Local-only MCP and dashboard. Your installed ForgeLink connection is unchanged.', {
      checkedAt: new Date().toISOString(),
      backend: { healthy: true, status: 200 },
      connections: {},
    });
    return runtimeStatus;
  })();
  try { return await devRuntimeStartPromise; }
  finally { devRuntimeStartPromise = null; }
}

async function startRuntime() {
  if (IS_DEV_STANDALONE) return startDevLocalRuntime();
  if (activeStartPromise) {
    return await activeStartPromise;
  }
  if (runtimeStatus.state === 'running' && (await probeMcpBackend()).healthy) return runtimeStatus;
  runtimeStartInFlight = true;
  activeStartPromise = (async () => {
    try {
      return await startRuntimeWithLock();
    } catch (error) {
      publishStatus('error', publicError(error));
      throw error;
    } finally {
      runtimeStartInFlight = false;
      activeStartPromise = null;
    }
  })();
  return await activeStartPromise;
}

async function startRuntimeWithLock() {
  // A reachable tunnel does not mean the MCP backend is running. The health
  // monitor reports that combination as degraded, and repair must continue.
  if (runtimeStatus.state === 'running' && (await probeMcpBackend()).healthy) return runtimeStatus;
  const { config, secrets } = await loadConnectionState();
  const enabledConnections = config.connections.filter((connection) => connection.enabled);
  const localOnly = process.platform === 'darwin' && !enabledConnections.length;
  if (process.platform === 'darwin' && !config.allowedRoots?.length) throw new Error('Choose and save a workspace folder in Settings first.');
  if (!enabledConnections.length && !localOnly) throw new Error('Add and enable at least one ChatGPT tunnel connection first.');
  if (!localOnly && !safeStorage.isEncryptionAvailable()) throw new Error('Secure system storage is not available. Sign in to your computer and try again.');
  const client = tunnelBinaryPath();
  if (!localOnly && !fs.existsSync(client)) throw new Error('The secure tunnel component is missing. Reinstall the application.');

  // First detect an already-running backend. The backend is shared by all
  // ChatGPT accounts; each configured tunnel is still started independently
  // below. This is the key lifecycle rule: opening ForgeLink is sufficient.
  const detectedTransport = await detectExistingTransport();
  let existingCanonical = detectedTransport?.tunnel?.ready
    ? enabledConnections.find((connection) => Number(connection.healthPort) === HEALTH_PORT) || enabledConnections[0]
    : null;

  let backendRunsAsCurrentUser = false;

  if (!detectedTransport) {
    await stopBackendOnly();
    publishStatus('starting', `Starting ForgeLink with ${enabledConnections.length} ChatGPT tunnel${enabledConnections.length === 1 ? '' : 's'}…`);
    accessPromptToken = crypto.randomBytes(32).toString('hex');
    const commonEnv = applyLocalSecurityMaintenanceEnv({ ...process.env, MCP_ACCESS_PROMPT_TOKEN: accessPromptToken, MCP_DATA_DIR: app.getPath('userData'), MCP_ASSET_DIR: app.isPackaged ? process.resourcesPath : app.getAppPath(), PORT: String(PORT), DASHBOARD_PORT: String(DASHBOARD_PORT), NO_AUTH: '1', PUBLIC_URL: `http://localhost:${PORT}` }, localSecurityMaintenanceState());
    delete commonEnv.OPENAI_API_KEY;
    if (process.platform === 'darwin') commonEnv.ALLOWED_ROOT = config.allowedRoots[0];
    // Older packaged backend bundles expect the desktop .env file to exist even
    // though the runtime configuration is supplied through the child environment.
    // Keep the app self-healing so a migrated/install-existing profile can start
    // without requiring the user to save the connection again.
    const desktopEnvPath = dataPath('.env');
    if (!fs.existsSync(desktopEnvPath)) {
      const primaryRoot = config.allowedRoots?.[0] || (process.platform === 'win32' ? 'C:\\\\Coding' : process.cwd());
      await fsp.writeFile(
        desktopEnvPath,
        `# ForgeLink managed runtime configuration.\nALLOWED_ROOT=${primaryRoot}\nPORT=${PORT}\nDASHBOARD_PORT=${DASHBOARD_PORT}\nNO_AUTH=1\nPUBLIC_URL=http://localhost:${PORT}\n`,
        { mode: 0o600 },
      );
    }
    let backendPid;
    try {
      backendPid = await startBackendAsCurrentUser(commonEnv);
      backendRunsAsCurrentUser = true;
    } catch (directError) {
      if (process.platform === 'win32') {
        const bootstrapFile = await writeBackendBootstrap(commonEnv);
        try {
          backendProcess = spawnPowerShellLifecycle(['-LocalOnly', '-BootstrapFile', bootstrapFile], commonEnv, 'backend-launcher');
          const launcher = backendProcess;
          let launcherExitCode = null;
          launcher.once('exit', (code) => { launcherExitCode = code; });
          backendPid = await waitForDashboardBackendPid(10000, () => launcherExitCode !== null);
        } finally {
          await fsp.rm(bootstrapFile, { force: true }).catch(() => {});
        }
        if (!backendPid) throw directError;
      } else {
        throw directError;
      }
    }

    canonicalRuntimeActive = true;
    canonicalRuntimePid = backendPid;
    canonicalRuntimeOwned = true;
    const survivingTunnel = await probeLoopback('/readyz', HEALTH_PORT);
    if (enabledConnections.length && survivingTunnel.healthy && survivingTunnel.body === 'ready') {
      existingCanonical = enabledConnections.find((connection) => Number(connection.healthPort) === HEALTH_PORT) || enabledConnections[0];
      tunnelRuntime.set(existingCanonical.id, {
        state: 'running',
        message: 'Connected securely',
        healthPort: HEALTH_PORT,
        tunnelIdMasked: maskConnection(existingCanonical).tunnelIdMasked,
        name: existingCanonical.name,
        ownership: 'detected',
        checkedAt: new Date().toISOString(),
      });
    }
  } else {
    backendProcess = undefined;
    publishStatus(
      'starting',
      `Using the existing MCP backend and starting ${enabledConnections.length} configured ChatGPT tunnel${enabledConnections.length === 1 ? '' : 's'}…`,
      detectedTransport.tunnel.ready
        ? 'The existing backend and primary tunnel are already healthy; ForgeLink is reconciling every configured account.'
        : 'The existing backend is healthy; ForgeLink will start every configured tunnel automatically.',
    );
    if (existingCanonical) {
      tunnelRuntime.set(existingCanonical.id, {
        state: 'running',
        message: 'Connected securely',
        healthPort: HEALTH_PORT,
        tunnelIdMasked: maskConnection(existingCanonical).tunnelIdMasked,
        name: existingCanonical.name,
        ownership: 'detected',
        checkedAt: new Date().toISOString(),
      });
    }
  }

  if (localOnly) {
    publishStatus('running', 'Local MCP service ready', 'Connect local clients at http://127.0.0.1:' + PORT + '/mcp.');
    startAccessPromptPolling();
    return runtimeStatus;
  }
  const profileDir = dataPath('tunnel-client-data', 'profiles');
  await fsp.mkdir(profileDir, { recursive: true });
  const reservedPorts = new Set();
  const runtimeConnections = [];
  for (const connection of enabledConnections) {
    if (existingCanonical && connection.id === existingCanonical.id) continue;
    const healthPort = await chooseHealthPort(config.connections, connection.healthPort, reservedPorts);
    reservedPorts.add(healthPort);
    runtimeConnections.push({ connection, healthPort });
  }

  const startOne = async ({ connection, healthPort }) => {
    const existingHealth = await probeLoopback('/readyz', healthPort);
    if (existingHealth.healthy && existingHealth.body === 'ready') {
      tunnelRuntime.set(connection.id, {
        state: 'running',
        message: 'Connected securely',
        healthPort,
        tunnelIdMasked: maskConnection(connection).tunnelIdMasked,
        name: connection.name,
        ownership: 'detected',
        checkedAt: new Date().toISOString(),
      });
      return connection.id;
    }

    if (process.platform === 'win32' && existingHealth.status != null) {
      try {
        const checkCmd = `Get-NetTCPConnection -LocalPort ${healthPort} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`;
        const pidRes = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', checkCmd], { encoding: 'utf8', timeout: 3000 });
        const stalePid = parseInt(pidRes.stdout?.trim() || '', 10);
        if (stalePid && stalePid > 0 && stalePid !== process.pid) {
          spawnSync('taskkill.exe', ['/PID', String(stalePid), '/F', '/T'], { stdio: 'ignore', timeout: 3000 });
        }
      } catch {}
    }

    let secret = secrets.connections?.[connection.id]?.apiKey;
    let apiKey = '';

    // Backward-compatible recovery: the original ForgeLink setup encrypted
    // the same runtime key with Windows DPAPI. If this connection was imported
    // from that setup and the new safeStorage record is absent, recover it once
    // and immediately persist it in the new encrypted store.
    if (!secret) {
      const legacyKey = await readLegacyRuntimeKey();
      if (legacyKey && safeStorage.isEncryptionAvailable()) {
        secret = safeStorage.encryptString(legacyKey).toString('base64');
        secrets.connections[connection.id] = {
          ...(secrets.connections[connection.id] || {}),
          apiKey: secret,
        };
        await writeJson(dataPath('desktop-secrets.json'), secrets);
      }
    }

    if (!secret) throw new Error(`No encrypted runtime key is saved for ${connection.name}. Open Edit and save the runtime API key once.`);
    try { apiKey = safeStorage.decryptString(Buffer.from(secret, 'base64')); }
    catch { throw new Error(`The runtime key for ${connection.name} could not be decrypted on this computer.`); }

    const profileName = `forge-${safeConnectionLogName(connection.id)}`;
    const profilePath = path.join(profileDir, `${profileName}.yaml`);
    const runtimeConnection = { ...connection, healthPort };
    await fsp.writeFile(profilePath, buildTunnelProfile(runtimeConnection, healthPort), { mode: 0o600 });

    const tunnelEnv = { ...process.env, CONTROL_PLANE_API_KEY: apiKey };
    delete tunnelEnv.OPENAI_API_KEY;
    apiKey = undefined;
    tunnelRuntime.set(connection.id, {
      state: 'starting',
      message: 'Connecting…',
      healthPort,
      tunnelIdMasked: maskConnection(connection).tunnelIdMasked,
      name: connection.name,
    });

    const child = spawnLogged(client, ['run', '--profile', profileName, '--profile-dir', profileDir, '--log.level', 'warn'], tunnelEnv, `tunnel-${safeConnectionLogName(connection.id)}`);
    delete tunnelEnv.CONTROL_PLANE_API_KEY;
    tunnelProcesses.set(connection.id, child);
    child.once('exit', (code) => {
      if (tunnelProcesses.get(connection.id) === child) tunnelProcesses.delete(connection.id);
      const existing = tunnelRuntime.get(connection.id) || {};
      tunnelRuntime.set(connection.id, { ...existing, state: 'error', message: 'Tunnel stopped', detail: `Exit code ${code ?? 'unknown'}`, healthPort });
      if (runtimeIsActive()) {
        const statuses = [...tunnelRuntime.values()];
        const live = statuses.filter((status) => status.state === 'running').length;
        publishStatus(
          live ? 'degraded' : 'error',
          live ? `${live}/${enabledConnections.length} tunnel connections are live.` : 'All tunnel connections stopped.',
          statuses.map((status) => `${status.name}: ${status.state}`).join(' · '),
        );
      }
    });

    const tunnelReady = await waitFor(`http://127.0.0.1:${healthPort}/readyz`, (response, text) => response.ok && text.replaceAll('"', '').trim() === 'ready', 35000);
    if (!tunnelReady) {
      try { child.kill(); } catch {}
      tunnelProcesses.delete(connection.id);
      tunnelRuntime.set(connection.id, { ...tunnelRuntime.get(connection.id), state: 'error', message: 'Tunnel did not become ready', detail: 'Check the tunnel ID, runtime key, and OpenAI tunnel permissions.', healthPort });
      throw new Error(`${connection.name} tunnel did not become ready. Check its tunnel ID, runtime key, and OpenAI tunnel permissions.`);
    }
    tunnelRuntime.set(connection.id, { ...tunnelRuntime.get(connection.id), state: 'running', message: 'Connected securely', healthPort });
    return connection.id;
  };

  const results = await Promise.allSettled(runtimeConnections.map(startOne));
  const successful = results.filter((result) => result.status === 'fulfilled').length + (existingCanonical ? 1 : 0);
  const failed = results.filter((result) => result.status === 'rejected');
  const details = [
    backendRunsAsCurrentUser ? `Backend uses your signed-in ${platformName(process.platform)} account permissions.` : '',
    ...[...tunnelRuntime.values()].map((status) => `${status.name}: ${status.state}`),
  ].filter(Boolean).join(' · ');
  if (!successful) {
    await stopRuntime();
    const message = failed[0]?.reason?.message || 'No tunnel connection became ready.';
    throw new Error(message);
  }
  const state = successful === enabledConnections.length ? 'running' : 'degraded';
  publishStatus(state, `${successful}/${enabledConnections.length} ChatGPT tunnel connections live`, details);
  startAccessPromptPolling();
  return runtimeStatus;
}

async function stateForRenderer() {
  const { config, secrets } = await loadConnectionState();
  const runtimeConnections = Object.fromEntries(tunnelRuntime.entries());
  const sanitized = sanitizeConfiguration(config, runtimeConnections);
  sanitized.connections = sanitized.connections.map((connection) => ({
    ...connection,
    hasRuntimeKey: Boolean(secrets.connections?.[connection.id]?.apiKey),
  }));
  return {
    platform: process.platform,
    architecture: process.arch,
    version: app.getVersion(),
    packaged: app.isPackaged,
    configured: config.connections.length > 0,
    configuration: sanitized,
    connections: config.connections.map((connection) => ({
      ...connection,
      tunnelIdMasked: maskConnection(connection).tunnelIdMasked,
      runtime: runtimeConnections[connection.id] || { state: 'stopped' },
    })),
    runtime: { ...runtimeStatus, connections: runtimeConnections },
    tunnelBundled: fs.existsSync(tunnelBinaryPath()),
    launchAtLogin: config.launchAtLogin === true,
    launchAtLoginEffective: app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin')
      ? app.getLoginItemSettings(loginItemQuery()).openAtLogin === true
      : false,
    automationMode: cachedAutomationMode,
    headlessBackground: cachedHeadlessBackground,
    isHeadless,
    maintenance: localSecurityMaintenanceState(),
    browserAgent: isolatedBrowser ? await isolatedBrowser.status() : { online: false, enabled: false, error: browserEngineError },
  };
}


async function setLocalSafetyTrip(tripped, reason) {
  if (tripped) isolatedBrowser?.closeAll();
  const wasRunning = runtimeIsActive();
  if (wasRunning) await stopRuntime();
  await writeJson(dataPath('safety-state.json'), {
    version: 1,
    tripped: tripped === true,
    trippedAt: tripped ? new Date().toISOString() : null,
    tripReason: tripped ? String(reason || 'Local owner emergency stop') : null,
  });
  const status = wasRunning ? await startRuntime() : runtimeStatus;
  return { ok: true, tripped: tripped === true, status };
}

function requireBrowserOwnerRenderer(event) {
  const developmentUrl = typeof MAIN_WINDOW_VITE_DEV_SERVER_URL !== 'undefined' ? MAIN_WINDOW_VITE_DEV_SERVER_URL : '';
  if (!isTrustedDashboardRenderer(event, mainWindow, {
    fallbackPath: rendererFallbackPath(),
    developmentUrl,
  })) throw new Error('Isolated browser owner controls require the trusted ForgeLink desktop.');
}

function registerIpc() {
  ipcMain.handle('app:get-state', stateForRenderer);
  ipcMain.handle('browser-agent:status', async (event) => {
    requireBrowserOwnerRenderer(event);
    return isolatedBrowser ? isolatedBrowser.status() : { online: false, enabled: false, error: browserEngineError };
  });
  ipcMain.handle('browser-agent:set-enabled', async (event, enabled) => {
    requireBrowserOwnerRenderer(event);
    try {
      const config = await loadConfiguration();
      const next = enabled === true;
      if (!next) isolatedBrowser?.closeAll();
      await writeJson(dataPath('desktop-config.json'), { ...config, browserAgentEnabled: next });
      return { ok: true, status: isolatedBrowser ? await isolatedBrowser.status() : { online: false, enabled: next, error: browserEngineError } };
    } catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('browser-agent:owner-action', async (event, input) => {
    requireBrowserOwnerRenderer(event);
    try {
      if (!isolatedBrowser) throw new Error('Isolated browser engine has not started.');
      if (!['reveal', 'hide', 'close_all', 'close', 'snapshot'].includes(input?.action)) throw new Error('Unknown local browser control.');
      const result = ['close','snapshot'].includes(input.action)
        ? await isolatedBrowser.run(input.action, { sessionId: input.sessionId })
        : await isolatedBrowser.owner({ action: input.action, sessionId: input.sessionId });
      return { ok: true, result };
    } catch(error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('dashboard:request', async (event, request) => {
    const developmentUrl = typeof MAIN_WINDOW_VITE_DEV_SERVER_URL !== 'undefined'
      ? MAIN_WINDOW_VITE_DEV_SERVER_URL
      : '';
    if (!isTrustedDashboardRenderer(event, mainWindow, {
      fallbackPath: rendererFallbackPath(),
      developmentUrl,
    })) throw new Error('Dashboard API access is limited to the trusted ForgeLink renderer.');
    return requestDashboardApi(request, { port: DASHBOARD_PORT });
  });
  ipcMain.handle('folders:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: 'Choose folders ChatGPT may use', properties: ['openDirectory', 'multiSelections', 'createDirectory'] });
    if (result.canceled) return [];
    const roots = [];
    for (const folder of result.filePaths) {
      const validated = await validateFolder(folder);
      if (isDriveRoot(validated)) {
        const approval = await dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: 'Allow an entire drive?',
          message: `ChatGPT will be able to access files across ${validated}.`,
          detail: 'This includes personal files and potentially application or operating-system data. File tools can read, create, edit, move, and delete files under this drive, subject to your Windows account permissions. Use a project folder instead when possible.',
          buttons: ['Cancel', 'Allow this drive'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (approval.response !== 1) continue;
        approvedDriveRoots.add(process.platform === 'win32' ? validated.toLowerCase() : validated);
      }
      roots.push(validated);
    }
    return roots;
  });
  ipcMain.handle('config:save', async (_event, input) => {
    try {
      const { config } = await loadConnectionState();
      const first = config.connections[0];
      return {
        ok: true,
        ...(await saveConnection({
          id: input?.id || first?.id,
          name: input?.name || first?.name || 'Primary ChatGPT account',
          tunnelId: input?.tunnelId,
          apiKey: input?.apiKey,
          enabled: true,
        })),
      };
    } catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('config:save-shared', async (_event, input) => {
    try { return { ok: true, ...(await saveSharedConfiguration(input)) }; }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('connections:save', async (_event, input) => {
    try { return { ok: true, ...(await saveConnection(input)) }; }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('connections:delete', async (_event, id) => {
    try { return { ok: true, ...(await deleteConnection(id)) }; }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('connections:set-enabled', async (_event, id, enabled) => {
    try { return { ok: true, ...(await setConnectionEnabled(id, enabled)) }; }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('runtime:start', async () => {
    try { return { ok: true, status: await startRuntime() }; }
    catch (error) { publishStatus('error', publicError(error)); return { ok: false, error: publicError(error), status: runtimeStatus }; }
  });
  ipcMain.handle('runtime:stop', async () => ({ ok: true, status: await stopRuntime() }));
  ipcMain.handle('universal-connector:status', async () => {
    try { return await getUniversalConnectorStatus(); }
    catch (error) { return { supported: managedRelaySupported, running: false, starting: Boolean(universalConnectorStartPromise), autoStart: true, endpoint: null, error: publicError(error) }; }
  });
  ipcMain.handle('universal-connector:start', async () => {
    try { return await startUniversalConnector(); }
    catch (error) { return { ok: false, error: publicError(error), status: await getUniversalConnectorStatus().catch(() => null) }; }
  });
  ipcMain.handle('universal-connector:stop', async () => {
    try { return await stopUniversalConnector(); }
    catch (error) { return { ok: false, error: publicError(error), status: await getUniversalConnectorStatus().catch(() => null) }; }
  });
  ipcMain.handle('universal-connector:credentials', async () => {
    try { return await getUniversalConnectorCredentials(); }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('universal-connector:settings', async () => {
    try { return await getUniversalConnectorSettings(); }
    catch (error) { return { ok: false, error: publicError(error), publicUrl: '', tokenConfigured: false, passwordConfigured: false }; }
  });
  ipcMain.handle('universal-connector:settings-save', async (_event, input) => {
    try { return await saveUniversalConnectorSettings(input, { applyNow: input?.applyNow === true }); }
    catch (error) { return { ok: false, error: publicError(error), status: await getUniversalConnectorStatus().catch(() => null) }; }
  });
  ipcMain.handle('universal-connector:auto-start', async (_event, enabled) => {
    try { return await setUniversalConnectorAutoStart(enabled); }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('universal-connector:clients-status', async () => {
    try { return await getUniversalConnectorClientsStatus(); }
    catch (error) { return []; }
  });
  ipcMain.handle('universal-connector:client-set', async (_event, input) => {
    try { return await setUniversalConnectorClient(input); }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('connected-accounts:list', async () => {
    try { return await getConnectedAccounts(); }
    catch (error) { return { accounts: [], summary: summarizeConnectedAccounts([]), error: publicError(error), timestamp: new Date().toISOString() }; }
  });
  ipcMain.handle('connected-accounts:revoke', async (_event, input) => {
    try {
      if (input?.localClientId) {
        await setUniversalConnectorClient({ clientId: input.localClientId, enabled: false });
        return { ok: true, accounts: await getConnectedAccounts() };
      }
      const clientId = String(input?.clientId || '').trim();
      const targetPort = Number(input?.dashboardPort || DASHBOARD_PORT);
      if (!clientId) throw new Error('A valid clientId is required.');
      if (targetPort === DASHBOARD_PORT && accessPromptToken) {
        const res = await requestDashboardApi({
          path: '/connected-accounts/revoke',
          method: 'POST',
          headers: { 'x-forgelink-local-control': accessPromptToken },
          body: JSON.stringify({ clientId }),
        }, { port: targetPort });
        if (!res.ok) throw new Error('Could not revoke this OAuth client.');
        return { ok: true, accounts: await getConnectedAccounts() };
      }
      throw new Error('Revoking tokens on the standalone universal connector must be done from that service or by stopping the public endpoint.');
    } catch (error) {
      return { ok: false, error: publicError(error) };
    }
  });
  ipcMain.handle('safety:trip', async () => {
    try { return await setLocalSafetyTrip(true, 'Local owner emergency stop'); }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('safety:local-control-token', async () => ({ token: accessPromptToken || null }));
  ipcMain.handle('security:set-local-maintenance', async (_event, enabled) => {
    try {
      const next = enabled === true;
      if (next) {
        return {
          ok: false,
          error: 'Protected-source maintenance can only be enabled from the ForgeLink approval card in ChatGPT.',
          maintenance: localSecurityMaintenanceState(),
        };
      }
      return await setLocalSecurityMaintenance(false);
    } catch (error) {
      return { ok: false, error: publicError(error), maintenance: localSecurityMaintenanceState() };
    }
  });
  ipcMain.handle('safety:reset', async () => {
    const approval = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Reset ForgeLink safety trip?',
      message: 'Remote mutation is currently blocked by the safety circuit breaker.',
      detail: 'Reset only if you have reviewed the recent Safety Events and understand why the breaker tripped. UI automation will remain disabled after reset.',
      buttons: ['Cancel', 'Reset safety trip'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (approval.response !== 1) return { ok: false, cancelled: true };
    try { return await setLocalSafetyTrip(false); }
    catch (error) { return { ok: false, error: publicError(error) }; }
  });
  ipcMain.handle('links:dashboard', async () => shell.openExternal(`http://127.0.0.1:${DASHBOARD_PORT}/dashboard/`));
  ipcMain.handle('links:open', async (_event, name) => {
    if (!(name in links)) throw new Error('Unknown link.');
    return shell.openExternal(links[name]);
  });
  ipcMain.handle('app:launch-at-login', async (_event, enabled) => {
    try {
      const desired = enabled === true;
      const config = await loadConfiguration();
      await writeJson(dataPath('desktop-config.json'), { ...config, launchAtLogin: desired });
      const registration = applyLaunchAtLogin(desired);
      return { ok: true, ...registration };
    } catch (error) {
      return { ok: false, error: publicError(error) };
    }
  });
  ipcMain.handle('app:set-automation-mode', async (_event, mode) => {
    try {
      const normalized = normalizeAutomationMode(mode);
      const config = await loadConfiguration();
      const nextConfig = { ...config, automationMode: normalized };
      await writeJson(dataPath('desktop-config.json'), nextConfig);
      cachedAutomationMode = normalized;
      if (normalized === 'off') isolatedBrowser?.closeAll();
      const access = await readJson(dataPath('access-config.json'), null);
      if (access) {
        await writeJson(dataPath('access-config.json'), { ...access, automationMode: normalized });
      }
      return { ok: true, automationMode: normalized };
    } catch (error) {
      return { ok: false, error: publicError(error) };
    }
  });
  ipcMain.handle('app:set-headless-background', async (_event, enabled) => {
    try {
      const desired = enabled === true;
      const config = await loadConfiguration();
      const nextConfig = { ...config, headlessBackground: desired };
      await writeJson(dataPath('desktop-config.json'), nextConfig);
      cachedHeadlessBackground = desired;
      return { ok: true, headlessBackground: desired };
    } catch (error) {
      return { ok: false, error: publicError(error) };
    }
  });
  ipcMain.handle('window:action', (_event, action) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
    else if (action === 'close') {
      if (cachedHeadlessBackground) {
        mainWindow.hide();
      } else {
        mainWindow.close();
      }
    }
    else return false;
    return true;
  });
}

function applyWindowsFrost(window) {
  if (process.platform !== 'win32' || !window || window.isDestroyed()) return;

  try {
    if (typeof window.setBackgroundMaterial === 'function') {
      window.setBackgroundMaterial('acrylic');
    }

    const handle = window.getNativeWindowHandle();
    const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : handle.readUInt32LE(0).toString();

    // Native Win32 fallback: force Desktop Acrylic behind the entire
    // transparent frameless Electron window. This prevents sharp desktop
    // transparency when Electron's higher-level backdrop is insufficient.
    const script = String.raw`
Add-Type @'
using System;
using System.Runtime.InteropServices;

public static class ForgeLinkWindowEffects {
    [StructLayout(LayoutKind.Sequential)]
    private struct ACCENT_POLICY {
        public int AccentState;
        public int AccentFlags;
        public int GradientColor;
        public int AnimationId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWCOMPOSITIONATTRIBDATA {
        public int Attribute;
        public IntPtr Data;
        public int SizeOfData;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowCompositionAttribute(
        IntPtr hwnd,
        ref WINDOWCOMPOSITIONATTRIBDATA data
    );

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(
        IntPtr hwnd,
        int attribute,
        ref int value,
        int valueSize
    );

    public static void Apply(IntPtr hwnd) {
        int backdrop = 3; // DWMSBT_TRANSIENTWINDOW = Desktop Acrylic
        DwmSetWindowAttribute(hwnd, 38, ref backdrop, sizeof(int));

        int corners = 2; // DWMWCP_ROUND
        DwmSetWindowAttribute(hwnd, 33, ref corners, sizeof(int));

        var accent = new ACCENT_POLICY {
            AccentState = 4, // ACCENT_ENABLE_ACRYLICBLURBEHIND
            AccentFlags = 0x20 | 0x40 | 0x80 | 0x100,
            GradientColor = unchecked((int)0xA8000000),
            AnimationId = 0
        };

        int size = Marshal.SizeOf<ACCENT_POLICY>();
        IntPtr accentPtr = Marshal.AllocHGlobal(size);
        try {
            Marshal.StructureToPtr(accent, accentPtr, false);
            var data = new WINDOWCOMPOSITIONATTRIBDATA {
                Attribute = 19, // WCA_ACCENT_POLICY
                Data = accentPtr,
                SizeOfData = size
            };
            SetWindowCompositionAttribute(hwnd, ref data);
        }
        finally {
            Marshal.FreeHGlobal(accentPtr);
        }
    }
}
'@

[ForgeLinkWindowEffects]::Apply([IntPtr]::new(${hwnd}))
`;

    const result = spawnSync(
      process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, encoding: 'utf8', timeout: 5000 }
    );

    if (result.error) console.warn('[ForgeLink] Native frost fallback failed:', result.error.message);
    if (result.status !== 0 && result.stderr) console.warn('[ForgeLink] Native frost fallback:', result.stderr.trim());
  } catch (error) {
    console.warn('[ForgeLink] Native frost setup failed:', error);
  }
}

function rendererFallbackPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'dist', 'index.html')
    : path.join(app.getAppPath(), 'desktop', 'renderer', 'dist', 'index.html');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1160,
    height: 780,
    minWidth: 900,
    minHeight: 650,
    frame: false,
    transparent: true,
    backgroundMaterial: process.platform === 'win32' ? 'acrylic' : undefined,
    show: false,
    backgroundColor: '#00000000',
    title: 'ForgeLink by Vidit Shah',
    webPreferences: {
      preload: path.join(moduleDir, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.removeMenu();
  if (process.platform === 'win32' && typeof mainWindow.setBackgroundMaterial === 'function') mainWindow.setBackgroundMaterial('acrylic');
  mainWindow.once('ready-to-show', () => {
    applyWindowsFrost(mainWindow);
    if (!isHeadless) {
      mainWindow.show();
      setTimeout(() => applyWindowsFrost(mainWindow), 120);
    }
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting && cachedHeadlessBackground) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:') && !url.startsWith('http://localhost:')) event.preventDefault();
  });
  const developmentUrl = typeof MAIN_WINDOW_VITE_DEV_SERVER_URL !== 'undefined' ? MAIN_WINDOW_VITE_DEV_SERVER_URL : '';
  const fallbackPath = rendererFallbackPath();
  let fallbackStarted = false;
  const loadFallback = async (reason) => {
    if (fallbackStarted || mainWindow?.isDestroyed()) return;
    fallbackStarted = true;
    if (!fs.existsSync(fallbackPath)) {
      console.error('[ForgeLink] Renderer fallback is missing:', fallbackPath, reason || '');
      return;
    }
    console.warn('[ForgeLink] Loading the local renderer fallback:', reason || 'development URL unavailable');
    await mainWindow.loadFile(fallbackPath);
  };
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (!isMainFrame || fallbackStarted || !developmentUrl) return;
    void loadFallback(`${errorDescription} (${errorCode}) at ${validatedUrl}`).catch((error) => {
      console.error('[ForgeLink] Renderer fallback failed:', error);
    });
  });
  if (developmentUrl) {
    void mainWindow.loadURL(developmentUrl).catch((error) => loadFallback(error.message));
  } else {
    void loadFallback('no Vite development URL').catch((error) => {
      console.error('[ForgeLink] Renderer fallback failed:', error);
    });
  }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.show();
    applyWindowsFrost(mainWindow);
    setTimeout(() => applyWindowsFrost(mainWindow), 120);
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on('second-instance', () => { showMainWindow(); });
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId(IS_DEV_STANDALONE ? 'com.viditshah.forgelink.development' : 'com.viditshah.forgelink');
    const config = await loadConfiguration();
    cachedHeadlessBackground = config?.headlessBackground === true;
    cachedAutomationMode = isHeadless ? 'headless' : normalizeAutomationMode(config?.automationMode);
    isolatedBrowser = createIsolatedBrowserRuntime({ BrowserWindow, userData: app.getPath('userData'), listenPort: BROWSER_AGENT_PORT });
    registerIpc();
    createWindow();
    await isolatedBrowser.start().catch((error) => { browserEngineError = publicError(error); console.error('[ForgeLink] Isolated browser engine:', browserEngineError); });
    applyLaunchAtLogin(config?.launchAtLogin === true);
    await clearStaleLocalSecurityMaintenanceOnStartup();
    startRuntimeHealthMonitor();
    if (IS_DEV_STANDALONE || config?.connections?.some((connection) => connection.enabled) || (process.platform === 'darwin' && config?.allowedRoots?.length)) {
      startRuntime()
        .catch((error) => publishStatus('error', publicError(error)))
        .finally(() => { void reconcileRuntimeHealth({ force: true }); });
    }
    const universalConnectorConfig = await readJson(dataPath('universal-connector-config.json'), { autoStart: true });
    let managedRelayConfigured = false;
    try { await readManagedRelayOrigin(); managedRelayConfigured = true; } catch {}
    if (managedRelaySupported && managedRelayConfigured && !IS_DEV_STANDALONE) {
      startUniversalConnectorHealthMonitor();
      if (universalConnectorConfig?.autoStart !== false) {
        void startUniversalConnector().catch((error) => console.warn('[ForgeLink] Managed public connector auto-start failed:', publicError(error)));
      }
    }
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  if (process.platform === 'darwin') {
    universalRelayAgentProcess?.kill();
    universalConnectorServerProcess?.kill();
  }
  isolatedBrowser?.closeAll();
  void isolatedBrowser?.stop().catch(() => {});
  if (process.platform === 'win32' && !IS_DEV_STANDALONE) {
    try {
      try { if (universalRelayAgentProcess) universalRelayAgentProcess.kill(); } catch {}
      try { if (universalConnectorServerProcess) universalConnectorServerProcess.kill(); } catch {}
      universalRelayAgentProcess = null;
      universalConnectorServerProcess = null;
      if (universalConnectorStartChild?.pid) {
        spawnSync('taskkill.exe', ['/PID', String(universalConnectorStartChild.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
      }
      const stopScript = universalConnectorResourcePath('stop-universal-ai-connector.ps1');
      if (fs.existsSync(stopScript) && fs.existsSync(universalConnectorStatusPath())) {
        const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', stopScript], { windowsHide: true, stdio: 'ignore', timeout: 8000 });
      }
    } catch {}
  }
  stopRuntimeHealthMonitor();
  stopUniversalConnectorHealthMonitor();
  clearLocalSecurityMaintenanceTimer();
  localSecurityMaintenance = { enabled: false, expiresAt: null };
  try { fs.rmSync(localSecurityMaintenanceMarkerPath(), { force: true }); } catch {}
  if (process.platform === 'win32' && canonicalRuntimeOwned && canonicalRuntimePid) {
    try { spawnSync('taskkill.exe', ['/PID', String(canonicalRuntimePid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
  }
  canonicalRuntimeActive = false;
  canonicalRuntimePid = null;
  canonicalRuntimeOwned = false;
  for (const child of tunnelProcesses.values()) {
    try { child.kill(); } catch {}
  }
  if (backendProcess) {
    try { backendProcess.kill(); } catch {}
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !cachedHeadlessBackground) app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else showMainWindow();
});
