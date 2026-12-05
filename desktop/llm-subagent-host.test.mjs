import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ChatGPTWebHost, WorkspaceAgentHost } from './llm-subagent-host.mjs';
import { WebSubagentManager } from './web-subagent-manager.mjs';

async function ready(manager, count) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (manager.webAssignments().length === count) return manager.webAssignments();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Assignments did not become ready');
}

test('ChatGPT Web handoff reports unavailable independent contexts and rejects unsupported reasoning', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-capabilities-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manager = new WebSubagentManager({ dataDir: path.join(root, 'state') });
  const capabilities = (await manager.providers()).providers[0].capabilities;
  assert.equal(capabilities.independentContexts, false);
  assert.equal(capabilities.reasoningControl, 'unsupported_by_host');
  assert.equal(capabilities.reasoningConfiguration, 'not_exposed');
  assert.throws(() => manager.submit([{ root, prompt: 'work', reasoning: { mode: 'enabled', effort: 'high' } }]), /reasoning control/);
  assert.throws(() => manager.submit([{ root, prompt: 'work', model: 'some-model' }]), /model selection/);
  const submitted = manager.submit([{ root, prompt: 'work' }]);
  const [assignment] = await ready(manager, 1);
  assert.equal(assignment.independentContext, false);
  assert.equal(assignment.reasoning.mode, 'default');
  await manager.finishWebTask(submitted.agents[0].id, { summary: 'done' }, { capabilityToken: submitted.agents[0].capabilityToken });
  await manager.wait(submitted.agents[0].id, 1000);
});

test('five independent mock host contexts run concurrently with separate workspaces and scoped tools', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-parallel-'));
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-state-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(dataDir, { recursive: true, force: true }); });
  for (let index = 0; index < 5; index++) await writeFile(path.join(root, `file-${index}.txt`), `content-${index}\n`);
  const contexts = [];
  let manager;
  const host = {
    capabilities: () => ({ provider: 'chatgpt_web', executionMode: 'independent_host_bridge', independentContexts: true,
      reasoningControl: 'supported', reasoningConfiguration: 'host_reported', modelSelection: 'unsupported_by_host' }),
    async createSubagent(context) {
      contexts.push(context);
      await assert.rejects(manager.invokeWebTool(context.agentId, 'fs_read', { path: context.readScopes[0], startLine: 1, endLine: 1 }), /Host-managed worker tools/);
      await assert.rejects(manager.finishWebTask(context.agentId, { summary: 'forged coordinator result' }), /Host-managed worker result/);
      return { contextId: `context-${context.agentId}`, context, reasoning: context.reasoning };
    },
    async waitForSubagent({ context }) {
      const own = context.readScopes[0];
      const read = await context.executeTool('fs_read', { path: own, startLine: 1, endLine: 1 });
      assert.match(read.lines[0].text, /content-/);
      const other = `file-${(Number(own.match(/\d+/)[0]) + 1) % 5}.txt`;
      await assert.rejects(context.executeTool('fs_read', { path: other, startLine: 1, endLine: 1 }), /scope|allowed|forbidden|outside/i);
      return { status: 'completed', summary: `Read ${own}` };
    },
    async cancelSubagent() {},
  };
  manager = new WebSubagentManager({ dataDir, host, concurrency: 5 });
  const batch = manager.submit(Array.from({ length: 5 }, (_, index) => ({ root,
    prompt: `Read file ${index}`, readPaths: [`file-${index}.txt`], reasoning: { mode: 'enabled', effort: 'high' } })));
  const results = await Promise.all(batch.agents.map(({ id }) => manager.wait(id, 5000)));
  assert.ok(results.every((record) => record.state === 'completed'), JSON.stringify(results));
  assert.equal(contexts.length, 5);
  assert.equal(new Set(contexts.map((context) => context.workspaceRoot)).size, 5);
  assert.ok(contexts.every((context) => context.reasoning.effort === 'high'));
  assert.deepEqual(manager.webAssignments(), []);
});

test('structured resume packet survives manager restart without model reasoning', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-checkpoint-'));
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-checkpoint-state-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(dataDir, { recursive: true, force: true }); });
  await writeFile(path.join(root, 'work.txt'), 'work\n');
  const manager = new WebSubagentManager({ dataDir });
  const worker = manager.submit([{ root, prompt: 'Inspect work.txt', readPaths: ['work.txt'] }]).agents[0];
  const id = worker.id;
  await ready(manager, 1);
  await manager.checkpointWebTask(id, { completedWork: ['Read work.txt'], remainingWork: ['Report findings'], nextRecommendedAction: 'Report findings' }, { capabilityToken: worker.capabilityToken });
  const replacement = new WebSubagentManager({ dataDir });
  const packet = await replacement.resumePacket(id);
  assert.equal(packet.agentId, id);
  assert.deepEqual(packet.completedWork, ['Read work.txt']);
  assert.equal(packet.nextRecommendedAction, 'Report findings');
  assert.equal(packet.reasoning.actual, 'not_exposed');
  assert.equal(Object.hasOwn(packet, 'hiddenReasoning'), false);
  await manager.finishWebTask(id, { summary: 'done' }, { capabilityToken: worker.capabilityToken });
  await manager.wait(id, 1000);
});

test('an independent host cannot silently drop requested reasoning effort', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-reasoning-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let cancelled = 0;
  const host = {
    capabilities: () => ({ independentContexts: true, reasoningControl: 'supported', modelSelection: 'unsupported_by_host' }),
    async createSubagent() { return { contextId: 'separate-context', reasoning: { mode: 'default' } }; },
    async waitForSubagent() { throw new Error('Must not run without reasoning attestation'); },
    async cancelSubagent() { cancelled++; },
  };
  const manager = new WebSubagentManager({ dataDir: path.join(root, 'state'), host });
  const id = manager.submit([{ root, prompt: 'Reason carefully', reasoning: { mode: 'enabled', effort: 'high' } }]).agents[0].id;
  const result = await manager.wait(id, 1000);
  assert.equal(result.state, 'failed');
  assert.match(result.result.summary, /did not attest the requested reasoning configuration/);
  assert.equal(cancelled, 1);
});

test('cancelling a host-managed worker cancels its independent context', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forgelink-host-cancel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let created;
  let cancelled;
  const host = {
    capabilities: () => ({ independentContexts: true, reasoningControl: 'unsupported_by_host', modelSelection: 'unsupported_by_host' }),
    async createSubagent() { created = { contextId: 'cancel-test-context' }; return created; },
    async waitForSubagent(_context, { signal }) {
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
    },
    async cancelSubagent(context) { cancelled = context; },
  };
  const manager = new WebSubagentManager({ dataDir: path.join(root, 'state'), host });
  const id = manager.submit([{ root, prompt: 'Wait until cancelled' }]).agents[0].id;
  for (let attempt = 0; attempt < 100 && !created; attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(created);
  assert.equal(manager.cancel(id).state, 'cancelled');
  for (let attempt = 0; attempt < 100 && !cancelled; attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(cancelled.contextId, created.contextId);
});

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

test('Workspace Agent host launches a role-specific ChatGPT conversation and retains no completed run locally', async () => {
  const requests = [];
  const host = new WorkspaceAgentHost({
    accessToken: 'workspace-agent-access-token',
    triggerIds: { default: 'agtch_default', builder: 'agtch_builder' },
    pollIntervalMs: 1,
    fetchFn: async (url, init) => {
      requests.push({ url, init });
      if (init.method === 'POST') return jsonResponse({
        conversation_url: 'https://chatgpt.com/c/worker-builder', agent_trigger_run_id: 'apirun_builder',
      }, 202);
      return jsonResponse({ status: 'completed' });
    },
  });
  const context = await host.createSubagent({
    agentId: 'worker-123', groupId: 'goal-456', role: 'builder', objective: 'Implement the isolated feature.',
    instructions: 'Work only in the assigned scope.', capabilityToken: 'a'.repeat(43),
    tools: [{ name: 'fs_read' }, { name: 'fs_write' }], taskContext: { dependency: 'approved design' },
  });
  assert.equal(context.conversationKey, 'forgelink:goal-456:worker-123');
  assert.equal(context.conversationUrl, 'https://chatgpt.com/c/worker-builder');
  assert.match(requests[0].url, /workspace_agents\/agtch_builder\/trigger$/);
  const launch = JSON.parse(requests[0].init.body);
  assert.equal(launch.conversation_key, 'forgelink:goal-456:worker-123');
  assert.match(launch.input, /capabilityToken is a{43}/);
  assert.match(launch.input, /subagent_worker_finish/);
  const result = await host.waitForSubagent(context);
  assert.equal(result.status, 'incomplete');
  assert.match(result.summary, /without a ForgeLink worker result/);
  assert.equal(host.activeRuns().length, 0);
});

test('Workspace Agent workers accept only their own cloud-delivered capability and avoid persisted checkpoints', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forgelink-workspace-agent-root-'));
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'forgelink-workspace-agent-state-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(dataDir, { recursive: true, force: true }); });
  await writeFile(path.join(root, 'one.txt'), 'one\n');
  await writeFile(path.join(root, 'two.txt'), 'two\n');
  const workerTokens = new Map();
  let sequence = 0;
  const host = new WorkspaceAgentHost({
    accessToken: 'workspace-agent-access-token', triggerId: 'agtch_workers', pollIntervalMs: 2, maxWaitMs: 10_000,
    fetchFn: async (_url, init) => {
      if (init.method === 'POST') {
        const input = JSON.parse(init.body).input;
        const workerId = input.match(/workerId is ([^\.\s]+)/)?.[1];
        const token = input.match(/capabilityToken is ([A-Za-z0-9_-]{43})/)?.[1];
        workerTokens.set(workerId, token);
        sequence++;
        return jsonResponse({ conversation_url: `https://chatgpt.com/c/worker-${sequence}`, agent_trigger_run_id: `apirun_${sequence}` }, 202);
      }
      return jsonResponse({ status: 'in_progress' });
    },
  });
  const manager = new WebSubagentManager({ dataDir, host, concurrency: 2, persistCheckpoints: false });
  const submitted = manager.submit([
    { root, prompt: 'Read one.txt', role: 'researcher', readPaths: ['one.txt'] },
    { root, prompt: 'Read two.txt', role: 'reviewer', readPaths: ['two.txt'] },
  ], 'parallel-goal');
  for (let attempt = 0; attempt < 200 && manager.liveWorkers().length !== 2; attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
  const workers = manager.liveWorkers();
  assert.equal(workers.length, 2);
  assert.ok(workers.every((worker) => worker.conversationUrl?.startsWith('https://chatgpt.com/c/worker-')));
  assert.equal(manager.stats().memoryOwner, 'chatgpt');
  assert.equal(manager.stats().localStatePersistence, false);
  await assert.rejects(manager.finishWebTask(submitted.agents[0].id, { summary: 'forged' }, { capabilityToken: 'b'.repeat(43) }), /Invalid worker capability/);
  await Promise.all(submitted.agents.map((worker) => manager.finishWebTask(worker.id, {
    status: 'completed', summary: `Finished ${worker.id}`, tests_run: ['node --test'], tests_passed: true,
  }, { capabilityToken: workerTokens.get(worker.id) })));
  const results = await Promise.all(submitted.agents.map((worker) => manager.wait(worker.id, 1000)));
  assert.ok(results.every((worker) => worker.state === 'completed'), JSON.stringify(results));
  await assert.rejects(import('node:fs/promises').then(({ readFile }) => readFile(path.join(dataDir, 'checkpoints', `${submitted.agents[0].id}.json`))), /ENOENT/);
});
