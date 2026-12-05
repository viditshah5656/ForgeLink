import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeMcpEndpoint } from './connector-catalog.mjs';

export const MANAGED_LOCAL_MCP_CLIENTS = Object.freeze([
  { id: 'gemini-cli', name: 'Gemini CLI', container: 'mcpServers', entryName: 'forgelink', endpointField: 'httpUrl' },
  { id: 'cursor', name: 'Cursor', container: 'mcpServers', entryName: 'forgelink', endpointField: 'url' },
  { id: 'vscode', name: 'Visual Studio Code', container: 'servers', entryName: 'forgelink', endpointField: 'url', type: 'http' },
  { id: 'windsurf', name: 'Windsurf', container: 'mcpServers', entryName: 'forgelink', endpointField: 'serverUrl' },
  { id: 'cline', name: 'Cline', container: 'mcpServers', entryName: 'forgelink', endpointField: 'url', type: 'streamableHttp' },
]);

function definitionFor(clientId) {
  const def = MANAGED_LOCAL_MCP_CLIENTS.find((item) => item.id === clientId);
  if (!def) throw new Error('That client is not in ForgeLink’s allowlisted local MCP manager.');
  return def;
}

export function resolveLocalMcpClientConfigPath(clientId, options = {}) {
  const def = definitionFor(clientId);
  if (options.configPathOverride) return path.resolve(options.configPathOverride);
  const home = options.home || os.homedir();
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  switch (def.id) {
    case 'gemini-cli': return path.join(home, '.gemini', 'settings.json');
    case 'cursor': return path.join(home, '.cursor', 'mcp.json');
    case 'vscode': {
      if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Code', 'User', 'mcp.json');
      if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json');
      return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Code', 'User', 'mcp.json');
    }
    case 'windsurf': return path.join(home, '.codeium', 'windsurf', 'mcp_config.json');
    case 'cline': return path.join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json');
    default: throw new Error('Unsupported local MCP client.');
  }
}

function stripJsonComments(input) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    const next = input[i + 1];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; output += char; continue; }
    if (char === '/' && next === '/') {
      while (i + 1 < input.length && input[i + 1] !== '\n') i += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 1;
      output += ' ';
      continue;
    }
    output += char;
  }
  return output;
}

function stripTrailingCommas(input) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; output += char; continue; }
    if (char === ',') {
      let next = i + 1;
      while (next < input.length && /\s/.test(input[next])) next += 1;
      if (input[next] === '}' || input[next] === ']') continue;
    }
    output += char;
  }
  return output;
}

function parseJsonOrJsonc(raw, filename) {
  try {
    const withoutBom = raw.replace(/^\uFEFF/, '');
    return JSON.parse(stripTrailingCommas(stripJsonComments(withoutBom)));
  } catch {
    throw new Error('ForgeLink left ' + filename + ' untouched because its JSON/JSONC is invalid. Repair that file, then retry.');
  }
}

async function readConfig(filename) {
  try {
    const raw = await fsp.readFile(filename, 'utf8');
    const value = parseJsonOrJsonc(raw, filename);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('ForgeLink left ' + filename + ' untouched because its top-level JSON value is not an object.');
    }
    return { config: value, exists: true };
  } catch (error) {
    if (error?.code === 'ENOENT') return { config: {}, exists: false };
    throw error;
  }
}

function getContainer(config, def, create = false) {
  let container = config[def.container];
  if (container == null && create) container = config[def.container] = {};
  if (!container || typeof container !== 'object' || Array.isArray(container)) {
    if (container == null && !create) return null;
    throw new Error('ForgeLink left this client config untouched because its "' + def.container + '" field is not an object.');
  }
  return container;
}

function makeEntry(def, endpoint) {
  return { ...(def.type ? { type: def.type } : {}), [def.endpointField]: endpoint };
}

function entryEndpoint(def, entry) {
  return entry && typeof entry === 'object' && typeof entry[def.endpointField] === 'string'
    ? entry[def.endpointField] : null;
}

export async function inspectLocalMcpClient({ clientId, managedByForgeLink = false, configPathOverride, home, env, platform } = {}) {
  const def = definitionFor(clientId);
  const configPath = resolveLocalMcpClientConfigPath(clientId, { configPathOverride, home, env, platform });
  const { config, exists } = await readConfig(configPath);
  const container = getContainer(config, def, false);
  const entry = container?.[def.entryName] || null;
  const endpoint = entryEndpoint(def, entry);
  return {
    id: def.id,
    name: def.name,
    configPath,
    fileExists: exists,
    managedByForgeLink: Boolean(managedByForgeLink && entry),
    configured: Boolean(managedByForgeLink && entry),
    conflict: Boolean(entry && !managedByForgeLink),
    endpoint,
  };
}

async function createBackup(filename) {
  if (!fs.existsSync(filename)) return null;
  const backupPath = filename + '.forgelink-backup';
  if (!fs.existsSync(backupPath)) await fsp.copyFile(filename, backupPath, fs.constants.COPYFILE_EXCL);
  return backupPath;
}

async function writeJsonAtomically(filename, value) {
  await fsp.mkdir(path.dirname(filename), { recursive: true });
  const temporary = filename + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  try {
    await fsp.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    await fsp.rename(temporary, filename);
  } catch (error) {
    await fsp.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function setLocalMcpClientEnabled({
  clientId, endpoint, enabled, managedByForgeLink = false, configPathOverride, home, env, platform,
} = {}) {
  const def = definitionFor(clientId);
  const desiredEndpoint = normalizeMcpEndpoint(endpoint);
  const configPath = resolveLocalMcpClientConfigPath(clientId, { configPathOverride, home, env, platform });
  const { config, exists } = await readConfig(configPath);
  const container = getContainer(config, def, false);
  const entry = container?.[def.entryName] || null;
  const currentEndpoint = entryEndpoint(def, entry);

  if (enabled === true) {
    if (entry && !managedByForgeLink) {
      throw new Error('An existing "' + def.entryName + '" entry is not managed by ForgeLink in ' + configPath + '. Rename that entry first or remove it manually in the client; ForgeLink will not overwrite it.');
    }
    await createBackup(configPath);
    const target = getContainer(config, def, true);
    target[def.entryName] = makeEntry(def, desiredEndpoint);
    await writeJsonAtomically(configPath, config);
    return await inspectLocalMcpClient({ clientId, managedByForgeLink: true, configPathOverride });
  }

  if (entry && !managedByForgeLink) {
    throw new Error('ForgeLink will not remove an existing "' + def.entryName + '" entry that it did not manage.');
  }
  if (entry) {
    await createBackup(configPath);
    delete container[def.entryName];
    await writeJsonAtomically(configPath, config);
  }
  return await inspectLocalMcpClient({ clientId, managedByForgeLink: false, configPathOverride });
}
