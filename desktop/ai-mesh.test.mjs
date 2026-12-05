import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { ConversationGroupManager } from './conversation-group-manager.mjs';
import { registerAiMeshTools } from './ai-mesh-tools.mjs';
import ts from 'typescript';

test('ChatGPT, Gemini and Claude exchange private cross-provider messages and finish routed dependent tasks', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forgelink-ai-mesh-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const rooms = new ConversationGroupManager({ dataDir });
  await rooms.ready;
  const endpoints = new Map();
  const server = { registerTool(name, schema, handler) { endpoints.set(name, { schema, handler }); } };
  registerAiMeshTools({
    server, z, rooms, principal: 'oauth:coordinator', common: {},
    textResult: (result) => result,
  });
  assert.equal(endpoints.size, 8);
  const call = async (name, args) => {
    const tool = endpoints.get(name);
    assert.ok(tool, 'tool registered: ' + name);
    const parsed = z.object(tool.schema.inputSchema).parse(args);
    return JSON.parse(await tool.handler(parsed));
  };
  const lead = await call('ai_mesh_create', {
    objective: 'Implement and review the cross-provider feature',
    acceptanceCriteria: ['Evidence reviewed', 'All required tasks complete'],
    provider: 'chatgpt', model: 'gpt-6', capabilities: ['coding','integration'],
  });
  const room = lead.room.id;
  const leadAuth = { groupId: room, participantId: lead.participant.id, capabilityToken: lead.capabilityToken };
  const claudeWork = await call('ai_mesh_task', {
    ...leadAuth, action: 'create', title: 'Review code', description: 'Inspect the core logic',
    targetProvider: 'claude', targetRole: 'reviewer', requiredCapabilities: ['coding'],
  });
  const geminiWork = await call('ai_mesh_task', {
    ...leadAuth, action: 'create', title: 'Research compatibility',
    targetProvider: 'gemini', targetRole: 'researcher', requiredCapabilities: ['research'],
  });
  const integration = await call('ai_mesh_task', {
    ...leadAuth, action: 'create', title: 'Integrate all reports',
    dependencies: [claudeWork.task.id, geminiWork.task.id], targetProvider: 'chatgpt',
    targetRole: 'coordinator', requiredCapabilities: ['integration'],
  });
  const gemini = await call('ai_mesh_join', {
    groupId: room, joinCode: lead.joinCode, provider: 'gemini', model: 'gemini-test',
    label: 'Gemini researcher', role: 'researcher', capabilities: ['research'],
    scope: 'Research compatibility',
  });
  const claude = await call('ai_mesh_join', {
    groupId: room, joinCode: lead.joinCode, provider: 'claude', model: 'claude-test',
    label: 'Claude reviewer', role: 'reviewer', capabilities: ['coding'],
    scope: 'Review code',
  });
  assert.equal(gemini.taskClaim.claimed, true);
  assert.equal(gemini.taskClaim.task.id, geminiWork.task.id);
  assert.equal(claude.taskClaim.claimed, true);
  assert.equal(claude.taskClaim.task.id, claudeWork.task.id);
  const geminiAuth = { groupId: room, participantId: gemini.participant.id, capabilityToken: gemini.capabilityToken };
  const claudeAuth = { groupId: room, participantId: claude.participant.id, capabilityToken: claude.capabilityToken };
  await assert.rejects(call('ai_mesh_task', {
    ...geminiAuth, action: 'claim', taskId: integration.task.id,
  }), /targets a different provider/);

  const leadMessage = await call('ai_mesh_exchange', {
    ...leadAuth, outgoing: {
      kind: 'question', content: 'Claude, which change needs extra testing?',
      toProviders: ['claude'], taskId: claudeWork.task.id,
    }, afterSequence: 0,
  });
  const geminiInbox = await call('ai_mesh_exchange', { ...geminiAuth, afterSequence: 0 });
  assert.ok(!geminiInbox.inbox.messages.some((msg) => msg.id === leadMessage.posted.message.id));
  const claudeInbox = await call('ai_mesh_exchange', { ...claudeAuth, afterSequence: 0 });
  assert.ok(claudeInbox.inbox.messages.some((msg) => msg.id === leadMessage.posted.message.id));
  const reply = await call('ai_mesh_exchange', {
    ...claudeAuth, outgoing: {
      kind: 'answer', content: 'The authorization gate deserves a negative test.',
      toParticipantIds: [lead.participant.id], replyTo: leadMessage.posted.message.id,
      taskId: claudeWork.task.id,
    },
  });
  assert.ok(!geminiInbox.inbox.messages.some((msg) => msg.id === reply.posted.message.id));
  const leadInbox = await call('ai_mesh_exchange', { ...leadAuth, afterSequence: 0 });
  assert.ok(leadInbox.inbox.messages.some((msg) => msg.id === reply.posted.message.id));
  assert.equal(leadInbox.inbox.claimableTasks.some((item) => item.id === integration.task.id), false);

  const roomState = await call('ai_mesh_status', leadAuth);
  assert.equal(roomState.participants.find((p) => p.id === claude.participant.id).provider, 'claude');
  assert.equal(roomState.participants.find((p) => p.id === gemini.participant.id).model, 'gemini-test');
  assert.equal(roomState.participants.find((p) => p.id === claude.participant.id).providerIdentity, 'self_declared');
  const dashboard = await rooms.dashboardRoom(room);
  assert.ok(!dashboard.messages.some((msg) => msg.id === leadMessage.posted.message.id));
  assert.ok(!dashboard.messages.some((msg) => msg.id === reply.posted.message.id));
  await call('ai_mesh_task', { ...claudeAuth, action: 'complete', taskId: claudeWork.task.id,
    summary: 'Code reviewed; authorization tests recommended', evidence: ['review-claude'] });
  await call('ai_mesh_task', { ...geminiAuth, action: 'complete', taskId: geminiWork.task.id,
    summary: 'API support and host boundaries checked', evidence: ['research-gemini'] });
  const unblocked = await call('ai_mesh_exchange', { ...leadAuth });
  assert.ok(unblocked.inbox.claimableTasks.some((task) => task.id === integration.task.id));
  await call('ai_mesh_task', { ...leadAuth, action: 'claim', taskId: integration.task.id });
  await call('ai_mesh_task', { ...leadAuth, action: 'complete', taskId: integration.task.id,
    summary: 'Combined review and compatibility evidence', evidence: ['integration-report'] });
  for (const person of [claudeAuth, geminiAuth, leadAuth]) {
    await call('ai_mesh_control', { ...person, action: 'propose_complete', summary: 'Verified', evidence: ['evidence recorded'] });
  }
  const done = await call('ai_mesh_control', { ...leadAuth, action: 'complete',
    summary: 'All AI delegates finished and voted', evidence: ['integration-report'] });
  assert.equal(done.room.status, 'completed');

  const recovered = new ConversationGroupManager({ dataDir });
  await recovered.ready;
  const state = await recovered.status(room, claudeAuth);
  assert.equal(state.status, 'completed');
  assert.equal(state.tasks.find((item) => item.id === integration.task.id).state, 'completed');
  assert.equal(state.participants.find((p) => p.id === gemini.participant.id).provider, 'gemini');
  assert.ok(state.messages.some((msg) => msg.id === reply.posted.message.id));
  const recoveredGemini = await recovered.status(room, geminiAuth);
  assert.ok(!recoveredGemini.messages.some((msg) => msg.id === reply.posted.message.id));
});

test('provider-targeted messages and tasks reject malformed fields and cross-provider claims', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forgelink-ai-mesh-security-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const rooms = new ConversationGroupManager({ dataDir });
  const lead = await rooms.create({ objective: 'Secure inter-model messages', provider: 'chatgpt', principal: 'owner' });
  const a = { groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken };
  await assert.rejects(rooms.join({ groupId: lead.room.id, principal: 'other', label: 'Untrusted',
    role: 'researcher', provider: 'claude', joinCode: 'invalid' }), /joinCode/);
  await assert.rejects(rooms.join({ groupId: lead.room.id, principal: 'owner', label: 'Bad provider',
    role: 'researcher', provider: '../claude' }), /provider/);
  await assert.rejects(rooms.post({ ...a, content: 'secret-shaped', toProviders: ['claude'],
    toParticipantIds: [lead.participant.id] }), /either/);
  await assert.rejects(rooms.post({ ...a, content: 'sk-somelongsecretcredential123',
    toProviders: ['gemini'] }), /credential-like/);
  const task = await rooms.task('create', { ...a, title: 'Claude only',
    targetProvider: 'claude', requiredCapabilities: ['code'] });
  const gemini = await rooms.join({ groupId: lead.room.id, principal: 'owner', label: 'Gemini',
    provider: 'gemini', capabilities: ['code'] });
  await assert.rejects(rooms.task('claim', { groupId: lead.room.id, participantId: gemini.participant.id,
    capabilityToken: gemini.capabilityToken, taskId: task.task.id }), /targets a different provider/);
});

test('server source parses and advertises the cross-provider AI mesh tool family', async () => {
  const source = await fs.readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  const tree = ts.createSourceFile('server.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.deepEqual(tree.parseDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')), []);
  assert.match(source, /import \{ registerAiMeshTools \} from "\.\/desktop\/ai-mesh-tools\.mjs"/);
  assert.match(source, /registerAiMeshTools\(\{ server, z, rooms: conversationGroups, principal, common, textResult \}\)/);
  for (const name of ['ai_mesh_create', 'ai_mesh_join', 'ai_mesh_list', 'ai_mesh_status',
    'ai_mesh_exchange', 'ai_mesh_task', 'ai_mesh_heartbeat', 'ai_mesh_control']) {
    assert.ok(source.includes('"' + name + '"'), 'tool listed: ' + name);
  }
});

