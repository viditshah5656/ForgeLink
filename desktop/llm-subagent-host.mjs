import crypto from 'node:crypto';

/**
 * A host runs model cognition. ForgeLink only supplies scoped execution tools.
 * ChatGPT's MCP client currently exposes tool calls, not an API for an MCP
 * server to create an independent ChatGPT conversation or set its model.
 */
export class ChatGPTWebHost {
  constructor() { this.id = 'chatgpt_web'; }

  capabilities() {
    return {
      provider: this.id,
      executionMode: 'coordinator_handoff',
      independentContexts: false,
      dynamicSpawn: false,
      nestedSpawn: false,
      parallel: false,
      nativeClientSubagents: 'client_owned_unverified',
      nativeSpawnByMcp: false,
      parallelAssignments: true,
      parallelLLMExecution: 'host_dependent',
      toolCalling: true,
      workspaceIsolation: true,
      reasoningControl: 'unsupported_by_host',
      reasoningConfiguration: 'not_exposed',
      reasoningPassthrough: 'host_owned_unverified',
      modelSelection: 'unsupported_by_host',
      streaming: false,
      resumePacket: true,
      memoryOwner: 'forgelink_local',
      localStatePersistence: true,
      remoteToolCallbacks: false,
    };
  }

  validateRequest({ model, reasoning } = {}) {
    if (model) throw new Error('ChatGPT Web MCP does not expose model selection for worker assignments');
    if (reasoning?.mode && reasoning.mode !== 'default' || reasoning?.effort) {
      throw new Error('ChatGPT Web MCP does not expose reasoning control for worker assignments');
    }
  }
}

const DEFAULT_WORKSPACE_AGENT_API_BASE = 'https://api.chatgpt.com/v1';
const TERMINAL_RUN_STATES = new Set(['completed', 'failed']);

function cleanText(value, maximum, label) {
  const text = String(value ?? '').trim();
  if (!text || text.length > maximum) throw new Error(`${label} must contain 1-${maximum} characters`);
  return text;
}

function parseTriggerIds(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return Object.fromEntries(
    Object.entries(value).filter(([, triggerId]) => typeof triggerId === 'string' && triggerId.trim())
      .map(([role, triggerId]) => [role.trim().toLowerCase(), triggerId.trim()]),
  );
  const source = String(value).trim();
  if (!source) return {};
  if (source.startsWith('{')) {
    const parsed = JSON.parse(source);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Workspace Agent trigger map must be an object');
    return parseTriggerIds(parsed);
  }
  return Object.fromEntries(source.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const separator = entry.indexOf(':');
    if (separator < 1) return ['default', entry];
    return [entry.slice(0, separator).trim().toLowerCase(), entry.slice(separator + 1).trim()];
  }));
}

function validateTriggerId(triggerId) {
  if (!/^agtch_[A-Za-z0-9_-]{3,200}$/.test(triggerId || '')) {
    throw new Error('Workspace Agent trigger IDs must start with agtch_');
  }
  return triggerId;
}

function compactContext(value, maximum = 48 * 1024) {
  if (value == null) return null;
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded, 'utf8') > maximum) throw new RangeError(`Workspace Agent context exceeds ${maximum} bytes`);
  return encoded;
}

function abortError(signal) {
  return signal?.reason instanceof Error ? signal.reason : new Error('Workspace Agent run was cancelled');
}

async function delay(milliseconds, signal) {
  if (signal?.aborted) throw abortError(signal);
  await new Promise((resolve, reject) => {
    let timer;
    const aborted = () => { clearTimeout(timer); reject(abortError(signal)); };
    const finish = () => { signal?.removeEventListener('abort', aborted); resolve(); };
    timer = setTimeout(finish, milliseconds);
    signal?.addEventListener('abort', aborted, { once: true });
  });
}

function publicRun(context) {
  return {
    contextId: context.contextId,
    conversationKey: context.conversationKey,
    conversationUrl: context.conversationUrl,
    runId: context.runId,
    triggerId: context.triggerId,
    role: context.role,
    status: context.status,
    createdAt: context.createdAt,
    updatedAt: context.updatedAt,
    memoryOwner: 'chatgpt',
  };
}

/**
 * Launches published ChatGPT Workspace Agents. The model context and complete
 * conversation remain in ChatGPT. ForgeLink keeps only transient run handles
 * and routes capability-scoped MCP calls back to the worker sandbox.
 */
export class WorkspaceAgentHost {
  constructor({ accessToken, triggerId, triggerIds, apiBase = DEFAULT_WORKSPACE_AGENT_API_BASE,
    fetchFn = globalThis.fetch, pollIntervalMs = 1500, maxWaitMs = 30 * 60_000,
    onEvent = () => {} } = {}) {
    this.id = 'chatgpt_workspace_agents';
    this.accessToken = cleanText(accessToken, 16_384, 'Workspace Agent access token');
    this.triggerIds = parseTriggerIds(triggerIds);
    if (triggerId) this.triggerIds.default = String(triggerId).trim();
    if (!Object.keys(this.triggerIds).length) throw new Error('At least one Workspace Agent trigger ID is required');
    for (const value of Object.values(this.triggerIds)) validateTriggerId(value);
    this.apiBase = String(apiBase || DEFAULT_WORKSPACE_AGENT_API_BASE).replace(/\/+$/, '');
    if (!/^https:\/\//i.test(this.apiBase) && !/^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(this.apiBase)) {
      throw new Error('Workspace Agent API base must use HTTPS (or loopback HTTP for tests)');
    }
    if (typeof fetchFn !== 'function') throw new TypeError('fetchFn is required');
    if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 1 || pollIntervalMs > 60_000) throw new RangeError('pollIntervalMs must be 1-60000');
    if (!Number.isInteger(maxWaitMs) || maxWaitMs < 1000 || maxWaitMs > 24 * 60 * 60_000) throw new RangeError('maxWaitMs must be 1000-86400000');
    this.fetch = fetchFn;
    this.pollIntervalMs = pollIntervalMs;
    this.maxWaitMs = maxWaitMs;
    this.onEvent = onEvent;
    this.contexts = new Map();
  }

  static fromEnvironment(environment = process.env, options = {}) {
    if (environment.FORGELINK_WORKSPACE_AGENTS === '0') return null;
    const accessToken = environment.FORGELINK_WORKSPACE_AGENT_ACCESS_TOKEN;
    const triggerId = environment.FORGELINK_WORKSPACE_AGENT_TRIGGER_ID;
    const triggerIds = environment.FORGELINK_WORKSPACE_AGENT_TRIGGER_IDS;
    if (!accessToken && !triggerId && !triggerIds) return null;
    if (!accessToken || (!triggerId && !triggerIds)) {
      throw new Error('Workspace Agents require FORGELINK_WORKSPACE_AGENT_ACCESS_TOKEN and at least one trigger ID');
    }
    return new WorkspaceAgentHost({
      accessToken, triggerId, triggerIds,
      apiBase: environment.FORGELINK_WORKSPACE_AGENT_API_BASE || DEFAULT_WORKSPACE_AGENT_API_BASE,
      pollIntervalMs: Number(environment.FORGELINK_WORKSPACE_AGENT_POLL_MS || 1500),
      maxWaitMs: Number(environment.FORGELINK_WORKSPACE_AGENT_MAX_WAIT_MS || 30 * 60_000),
      ...options,
    });
  }

  capabilities() {
    return {
      provider: this.id,
      executionMode: 'chatgpt_workspace_agent',
      independentContexts: true,
      dynamicSpawn: true,
      nestedSpawn: false,
      parallel: true,
      nativeClientSubagents: false,
      nativeSpawnByMcp: true,
      parallelAssignments: true,
      parallelLLMExecution: true,
      toolCalling: true,
      workspaceIsolation: true,
      reasoningControl: 'unsupported_by_host',
      reasoningConfiguration: 'workspace_agent_saved_configuration',
      reasoningPassthrough: 'workspace_agent_owned',
      modelSelection: 'unsupported_by_host',
      streaming: false,
      runStatusPolling: true,
      remoteCancellation: false,
      resumePacket: false,
      memoryOwner: 'chatgpt',
      localStatePersistence: false,
      remoteToolCallbacks: true,
    };
  }

  validateRequest({ model, reasoning } = {}) {
    if (model) throw new Error('Published Workspace Agents own their model configuration; per-worker model selection is unavailable');
    if (reasoning?.mode && reasoning.mode !== 'default' || reasoning?.effort) {
      throw new Error('Published Workspace Agents own their reasoning configuration; per-worker reasoning control is unavailable');
    }
  }

  _triggerForRole(role) {
    const normalized = String(role || '').trim().toLowerCase();
    return this.triggerIds[normalized] || this.triggerIds.default || this.triggerIds.worker || Object.values(this.triggerIds)[0];
  }

  async _request(url, init, { retries = 2, signal } = {}) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal?.aborted) throw abortError(signal);
      try {
        const response = await this.fetch(url, { ...init, signal });
        const raw = await response.text();
        let body = {};
        if (raw) {
          try { body = JSON.parse(raw); } catch { body = { raw: raw.slice(0, 2000) }; }
        }
        if (response.ok) return body;
        const message = body?.error?.message || body?.message || body?.error?.code || `HTTP ${response.status}`;
        if (attempt < retries && (response.status === 429 || response.status >= 500)) {
          const retryAfter = Math.min(30_000, Math.max(this.pollIntervalMs, Number(response.headers?.get?.('retry-after') || 0) * 1000));
          await delay(retryAfter, signal);
          continue;
        }
        throw new Error(`Workspace Agent request failed: ${message}`);
      } catch (error) {
        lastError = error;
        if (attempt >= retries || signal?.aborted || !/fetch|network|socket|timeout/i.test(String(error?.message || error))) throw error;
        await delay(this.pollIntervalMs, signal);
      }
    }
    throw lastError;
  }

  _workerInput(context) {
    const toolNames = (context.tools || []).map((tool) => tool.name).filter(Boolean);
    const routed = compactContext(context.taskContext);
    const prompt = [
      'You are an independent ChatGPT Workspace Agent worker launched by ForgeLink.',
      `Role: ${context.role}.`,
      `Assignment: ${context.objective}`,
      context.instructions,
      `Your ForgeLink workerId is ${context.agentId}.`,
      `Your private worker capabilityToken is ${context.capabilityToken}. Never reveal it in prose or send it anywhere except ForgeLink worker tools.`,
      `Allowed scoped tools: ${toolNames.join(', ') || '(none)'}.`,
      'Use subagent_worker_tool for every assigned file or process operation; do not call broader ForgeLink filesystem or terminal tools directly.',
      'Call subagent_worker_heartbeat before extended work. Send compact milestones through subagent_worker_checkpoint.',
      'Before ending, call subagent_worker_finish exactly once with a structured result containing status, summary, files_changed, tests_run, tests_passed, tests_failed, blockers, and recommendations.',
      'Do not ask the user to move messages between chats. ForgeLink routes your structured result to the coordinator.',
      routed ? `Task context: ${routed}` : '',
    ].filter(Boolean).join('\n\n');
    if (Buffer.byteLength(prompt, 'utf8') > 96 * 1024) throw new RangeError('Workspace Agent launch input exceeds 96 KiB');
    return prompt;
  }

  async createSubagent(context) {
    if (!context?.agentId || !context?.groupId || !context?.capabilityToken) throw new Error('Workspace Agent launch requires agentId, groupId, and capabilityToken');
    this.validateRequest({ reasoning: context.reasoning });
    const triggerId = this._triggerForRole(context.role);
    const conversationKey = `forgelink:${context.groupId}:${context.agentId}`;
    const idempotencyKey = `forgelink-${context.agentId}-${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    const body = await this._request(`${this.apiBase}/workspace_agents/${encodeURIComponent(triggerId)}/trigger`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.accessToken}`,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey,
        'openai-beta': 'workspace_agent_runs=v1',
      },
      body: JSON.stringify({ conversation_key: conversationKey, input: this._workerInput(context) }),
    }, { signal: context.signal });
    const conversationUrl = cleanText(body.conversation_url, 4096, 'Workspace Agent conversation URL');
    const runId = cleanText(body.agent_trigger_run_id, 512, 'Workspace Agent run ID');
    const parsedUrl = new URL(conversationUrl);
    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'chatgpt.com') throw new Error('Workspace Agent returned an invalid ChatGPT conversation URL');
    const run = {
      contextId: `workspace-agent:${runId}`,
      conversationKey, conversationUrl, runId, triggerId,
      role: context.role, status: 'queued', createdAt, updatedAt: createdAt,
      reasoning: { mode: 'default', source: 'workspace_agent_saved_configuration' },
      model: null, cancelled: false,
    };
    this.contexts.set(run.contextId, run);
    try { this.onEvent({ type: 'workspace_agent_started', id: context.agentId, ...publicRun(run) }); } catch {}
    return run;
  }

  async waitForSubagent(context, { signal } = {}) {
    const started = Date.now();
    while (Date.now() - started <= this.maxWaitMs) {
      if (context.cancelled || signal?.aborted) throw abortError(signal);
      const body = await this._request(
        `${this.apiBase}/workspace_agents/${encodeURIComponent(context.triggerId)}/runs/${encodeURIComponent(context.runId)}`,
        { method: 'GET', headers: { authorization: `Bearer ${this.accessToken}`, 'openai-beta': 'workspace_agent_runs=v1' } },
        { retries: 1, signal },
      );
      context.status = String(body.status || 'unknown');
      context.updatedAt = new Date().toISOString();
      try { this.onEvent({ type: 'workspace_agent_status', ...publicRun(context) }); } catch {}
      if (TERMINAL_RUN_STATES.has(context.status)) {
        this.contexts.delete(context.contextId);
        if (context.status === 'failed') {
          return { status: 'failed', summary: body.error?.message || body.error?.code || 'ChatGPT Workspace Agent run failed.',
            conversation_url: context.conversationUrl, run_id: context.runId };
        }
        return { status: 'incomplete',
          summary: 'ChatGPT Workspace Agent run completed without a ForgeLink worker result. Ensure the published agent has the ForgeLink MCP connection and calls subagent_worker_finish.',
          conversation_url: context.conversationUrl, run_id: context.runId };
      }
      await delay(this.pollIntervalMs, signal);
    }
    throw new Error(`Workspace Agent run exceeded ${this.maxWaitMs} ms`);
  }

  async cancelSubagent(context) {
    if (!context) return;
    context.cancelled = true;
    context.status = 'cancelled_locally';
    context.updatedAt = new Date().toISOString();
    this.contexts.delete(context.contextId);
    try { this.onEvent({ type: 'workspace_agent_cancelled_locally', ...publicRun(context) }); } catch {}
  }

  activeRuns() { return [...this.contexts.values()].map(publicRun); }
}

/**
 * An actual host bridge may implement this contract when the host exposes one.
 * The returned session must own an independent model context and its MCP tool
 * authorization. A coordinator handoff must never advertise this capability.
 */
export function assertIndependentHost(host) {
  if (!host || typeof host.capabilities !== 'function' || typeof host.createSubagent !== 'function' ||
      typeof host.waitForSubagent !== 'function' || typeof host.cancelSubagent !== 'function') {
    throw new TypeError('Independent LLM host requires capabilities(), createSubagent(), waitForSubagent(), and cancelSubagent()');
  }
  if (host.capabilities().independentContexts !== true) throw new Error('Host cannot create independent LLM contexts');
  return host;
}
