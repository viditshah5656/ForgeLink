import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConversationGroupManager } from './conversation-group-manager.mjs';

async function fixture(t, options = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forgelink-goal-rooms-'));
  const events = [];
  const manager = new ConversationGroupManager({ dataDir, onEvent: (event) => events.push(event), ...options });
  await manager.ready;
  t.after(async () => { await fs.rm(dataDir, { recursive: true, force: true }); });
  return { dataDir, manager, events };
}

test('multiple connected chats join one durable goal room and exchange targeted relay messages', async (t) => {
  const { manager, events } = await fixture(t);
  const created = await manager.create({
    title: 'Ship the release',
    objective: 'Implement, verify, and document the release',
    acceptanceCriteria: ['Tests pass', 'Review is complete'],
    coordinatorLabel: 'Lead chat',
    principal: 'oauth:chatgpt-client',
  });
  const worker = await manager.join({
    groupId: created.room.id,
    label: 'Verifier chat',
    role: 'verifier',
    principal: 'oauth:chatgpt-client',
  });
  await assert.rejects(manager.join({
    groupId: created.room.id,
    label: 'Untrusted chat',
    role: 'researcher',
    principal: 'oauth:another-client',
    joinCode: 'wrong',
  }), /joinCode/);
  const external = await manager.join({
    groupId: created.room.id,
    joinCode: created.joinCode,
    label: 'Review chat',
    role: 'reviewer',
    principal: 'oauth:another-client',
  });
  const posted = await manager.post({
    groupId: created.room.id,
    participantId: worker.participant.id,
    capabilityToken: worker.capabilityToken,
    kind: 'finding',
    content: 'The integration suite is green.',
    toParticipantIds: [created.participant.id],
  });
  const leadInbox = await manager.inbox({
    groupId: created.room.id,
    participantId: created.participant.id,
    capabilityToken: created.capabilityToken,
    afterSequence: 0,
  });
  assert.ok(leadInbox.messages.some((message) => message.id === posted.message.id));
  const reviewInbox = await manager.inbox({
    groupId: created.room.id,
    participantId: external.participant.id,
    capabilityToken: external.capabilityToken,
    afterSequence: 0,
  });
  assert.equal(reviewInbox.messages.some((message) => message.id === posted.message.id), false);
  const reviewStatus = await manager.status(created.room.id, {
    participantId: external.participant.id,
    capabilityToken: external.capabilityToken,
  });
  assert.equal(reviewStatus.messages.some((message) => message.id === posted.message.id), false);
  assert.ok(events.some((event) => event.type === 'participant.joined'));
  assert.ok(events.some((event) => event.type === 'message.posted'));
  const listed = await manager.list({ principal: 'oauth:chatgpt-client' });
  assert.equal(listed[0].participantCounts.active, 3);
});

test('worker bootstrap joins, reads context, and claims matching work atomically', async (t) => {
  const { manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Harden and release the backend', coordinatorLabel: 'Lead', principal: 'local' });
  const frontend = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Polish frontend', description: 'Improve the renderer layout', priority: 'normal',
  });
  const backend = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Backend security hardening', description: 'Audit authorization boundaries and server routing', priority: 'high',
  });
  const bootstrapped = await manager.workerBootstrap({
    groupId: lead.room.id,
    joinCode: lead.joinCode,
    label: 'Backend worker',
    role: 'builder',
    principal: 'external-connection',
    scope: 'backend protocol security authorization hardening',
    leaseMinutes: 120,
  });
  assert.equal(bootstrapped.mode, 'single-call-worker-bootstrap');
  assert.equal(bootstrapped.taskClaim.claimed, true);
  assert.equal(bootstrapped.taskClaim.task.id, backend.task.id);
  assert.equal(bootstrapped.room.tasks.find((task) => task.id === backend.task.id).state, 'claimed');
  assert.equal(bootstrapped.room.tasks.find((task) => task.id === frontend.task.id).state, 'open');
  assert.ok(bootstrapped.inbox.messages.length >= 1);
  assert.match(bootstrapped.nextAction, /Work the claimed task/);
});

test('task leases recover abandoned work and completion waits for work plus active-chat consensus', async (t) => {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  const { manager } = await fixture(t, { now: () => clock });
  const lead = await manager.create({ objective: 'Solve the hard problem', coordinatorLabel: 'Lead', principal: 'local' });
  const builder = await manager.join({ groupId: lead.room.id, label: 'Builder', role: 'builder', principal: 'local' });
  const createdTask = await manager.task('create', {
    groupId: lead.room.id,
    participantId: lead.participant.id,
    capabilityToken: lead.capabilityToken,
    title: 'Implement solution',
    description: 'Build and verify the implementation',
    priority: 'high',
  });
  await manager.task('claim', {
    groupId: lead.room.id,
    participantId: builder.participant.id,
    capabilityToken: builder.capabilityToken,
    taskId: createdTask.task.id,
    leaseMinutes: 5,
  });
  clock += 6 * 60_000;
  const recovered = await manager.status(lead.room.id, {
    participantId: lead.participant.id,
    capabilityToken: lead.capabilityToken,
  });
  assert.equal(recovered.tasks[0].state, 'open');
  await manager.task('claim', {
    groupId: lead.room.id,
    participantId: builder.participant.id,
    capabilityToken: builder.capabilityToken,
    taskId: createdTask.task.id,
  });
  await manager.task('complete', {
    groupId: lead.room.id,
    participantId: builder.participant.id,
    capabilityToken: builder.capabilityToken,
    taskId: createdTask.task.id,
    summary: 'Implementation and tests are complete.',
    evidence: ['npm test passed'],
  });
  await manager.control('propose_complete', {
    groupId: lead.room.id,
    participantId: builder.participant.id,
    capabilityToken: builder.capabilityToken,
    summary: 'Builder work is verified.',
    evidence: ['test output'],
  });
  await assert.rejects(manager.control('complete', {
    groupId: lead.room.id,
    participantId: lead.participant.id,
    capabilityToken: lead.capabilityToken,
    summary: 'Done',
    evidence: ['review'],
  }), /vote/);
  await manager.control('propose_complete', {
    groupId: lead.room.id,
    participantId: lead.participant.id,
    capabilityToken: lead.capabilityToken,
    summary: 'Acceptance criteria are met.',
    evidence: ['review complete'],
  });
  const completed = await manager.control('complete', {
    groupId: lead.room.id,
    participantId: lead.participant.id,
    capabilityToken: lead.capabilityToken,
    summary: 'The goal is fully complete.',
    evidence: ['tests passed', 'review complete'],
  });
  assert.equal(completed.room.status, 'completed');
  await assert.rejects(manager.post({
    groupId: lead.room.id,
    participantId: builder.participant.id,
    capabilityToken: builder.capabilityToken,
    content: 'More work',
  }), /completed/);
});

test('room state and hashed capabilities survive restart without exposing secrets', async (t) => {
  const { dataDir, manager } = await fixture(t);
  const created = await manager.create({ objective: 'Persist coordination', coordinatorLabel: 'Lead', principal: 'local' });
  await manager.post({
    groupId: created.room.id,
    participantId: created.participant.id,
    capabilityToken: created.capabilityToken,
    kind: 'checkpoint',
    content: 'Checkpoint before restart.',
  });
  const persisted = await fs.readFile(path.join(dataDir, 'conversation-groups.json'), 'utf8');
  assert.equal(persisted.includes(created.capabilityToken), false);
  assert.equal(persisted.includes(created.joinCode), false);
  const restored = new ConversationGroupManager({ dataDir });
  await restored.ready;
  const inbox = await restored.inbox({
    groupId: created.room.id,
    participantId: created.participant.id,
    capabilityToken: created.capabilityToken,
    afterSequence: 0,
  });
  assert.ok(inbox.messages.some((message) => message.content === 'Checkpoint before restart.'));
  await assert.rejects(restored.inbox({
    groupId: created.room.id,
    participantId: created.participant.id,
    capabilityToken: 'invalid',
  }), /Invalid goal-room participant capability/);
  await assert.rejects(restored.post({
    groupId: created.room.id,
    participantId: created.participant.id,
    capabilityToken: created.capabilityToken,
    content: 'API_KEY=abcdefghijklmnop',
  }), /credential-like/);
});

test('task completion enforces claims, dependency gates, and bounded lease renewal', async (t) => {
  const { manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Enforce task ownership', coordinatorLabel: 'Lead', principal: 'local' });
  const worker = await manager.join({ groupId: lead.room.id, label: 'Worker', role: 'builder', principal: 'local' });
  const other = await manager.join({ groupId: lead.room.id, label: 'Other worker', role: 'builder', principal: 'local' });
  const prerequisite = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Prerequisite', description: 'Finish this first',
  });
  const dependent = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Dependent', description: 'Must wait', dependencies: [prerequisite.task.id],
  });

  await assert.rejects(manager.task('complete', {
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
    taskId: dependent.task.id, summary: 'Bypassed claim', evidence: [],
  }), /Claim an open task/);
  await assert.rejects(manager.task('complete', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    taskId: dependent.task.id, summary: 'Bypassed dependency', evidence: [],
  }), /dependencies are incomplete/);
  await manager.task('complete', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    taskId: prerequisite.task.id, summary: 'Prerequisite complete', evidence: ['reviewed'],
  });
  await manager.task('claim', {
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
    taskId: dependent.task.id,
  });
  await assert.rejects(manager.task('progress', {
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
    taskId: dependent.task.id, progress: 10, leaseMinutes: 1,
  }), /leaseMinutes/);
  await assert.rejects(manager.task('complete', {
    groupId: lead.room.id, participantId: other.participant.id, capabilityToken: other.capabilityToken,
    taskId: dependent.task.id, summary: 'Wrong assignee', evidence: [],
  }), /assignee or coordinator/);
  const completed = await manager.task('complete', {
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
    taskId: dependent.task.id, summary: 'Dependency respected', evidence: ['verified'],
  });
  assert.equal(completed.task.state, 'completed');
});

test('participant history is bounded even when chats repeatedly join and leave', async (t) => {
  const { manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Bound participant churn', coordinatorLabel: 'Lead', principal: 'local', maxParticipants: 32 });
  for (let index = 1; index < 32; index += 1) {
    const joined = await manager.join({ groupId: lead.room.id, label: `Worker ${index}`, role: 'researcher', principal: 'local' });
    await manager.control('leave', {
      groupId: lead.room.id, participantId: joined.participant.id, capabilityToken: joined.capabilityToken,
    });
  }
  await assert.rejects(manager.join({
    groupId: lead.room.id, label: 'One too many', role: 'researcher', principal: 'local',
  }), /participant history limit/);
  const listed = await manager.list({ principal: 'local' });
  assert.equal(listed[0].joinable, false);
});

test('restart recovers the last valid state from an interrupted atomic rename', async (t) => {
  const { dataDir, manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Recover persisted coordination', coordinatorLabel: 'Lead', principal: 'local' });
  const stateFile = path.join(dataDir, 'conversation-groups.json');
  const backupFile = `${stateFile}.bak`;
  await fs.rename(stateFile, backupFile);

  const restored = new ConversationGroupManager({ dataDir });
  await restored.ready;
  const status = await restored.status(lead.room.id, {
    participantId: lead.participant.id,
    capabilityToken: lead.capabilityToken,
  });
  assert.equal(status.objective, 'Recover persisted coordination');
  assert.equal(await fs.stat(stateFile).then(() => true), true);
  await assert.rejects(fs.stat(backupFile), /ENOENT/);
});

test('forced completion closes unfinished tasks and terminal rooms reject heartbeats', async (t) => {
  const { manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Finish decisively', coordinatorLabel: 'Lead', principal: 'local' });
  const worker = await manager.join({ groupId: lead.room.id, label: 'Worker', role: 'builder', principal: 'local' });
  const task = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Unfinished work', description: 'Will be closed by override',
  });
  await manager.task('claim', {
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
    taskId: task.task.id,
  });
  const completed = await manager.control('complete', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    force: true, overrideReason: 'Owner accepted the residual risk.', summary: 'Goal closed by owner.', evidence: ['override recorded'],
  });
  assert.equal(completed.room.status, 'completed');
  assert.equal(completed.room.tasks[0].state, 'cancelled');
  assert.equal(completed.room.tasks[0].leaseExpiresAt, null);
  await assert.rejects(manager.heartbeat({
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
  }), /completed/);
});

test('left capabilities, observer task mutation, and known room credentials are rejected', async (t) => {
  const { dataDir, manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Protect private room state', coordinatorLabel: 'Lead', principal: 'local' });
  const former = await manager.join({ groupId: lead.room.id, label: 'Former member', role: 'researcher', principal: 'local' });
  const observer = await manager.join({ groupId: lead.room.id, label: 'Observer', role: 'observer', principal: 'local' });
  const task = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Protected work', description: 'Must not be observer-owned',
  });
  await assert.rejects(manager.post({
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    content: `capabilityToken=${lead.capabilityToken}`,
  }), /Goal Room credential/);
  await assert.rejects(manager.task('claim', {
    groupId: lead.room.id, participantId: observer.participant.id, capabilityToken: observer.capabilityToken,
    taskId: task.task.id,
  }), /Observers cannot manage/);
  await manager.control('leave', {
    groupId: lead.room.id, participantId: former.participant.id, capabilityToken: former.capabilityToken,
  });
  await manager.post({
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    content: 'A future broadcast',
  });
  await assert.rejects(manager.status(lead.room.id, {
    participantId: former.participant.id, capabilityToken: former.capabilityToken,
  }), /no longer active/);
  const persisted = await fs.readFile(path.join(dataDir, 'conversation-groups.json'), 'utf8');
  assert.equal(persisted.includes(lead.capabilityToken), false);
});

test('expired leases cannot be revived and join-code rotation revokes prior external admission', async (t) => {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  const { manager } = await fixture(t, { now: () => clock });
  const lead = await manager.create({ objective: 'Revoke stale room access', coordinatorLabel: 'Lead', principal: 'local' });
  const worker = await manager.join({ groupId: lead.room.id, label: 'Worker', role: 'builder', principal: 'local' });
  const task = await manager.task('create', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    title: 'Lease-bound work', description: 'Expires safely',
  });
  await manager.task('claim', {
    groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken,
    taskId: task.task.id, leaseMinutes: 5,
  });
  clock += 6 * 60_000;
  await manager.heartbeat({ groupId: lead.room.id, participantId: worker.participant.id, capabilityToken: worker.capabilityToken });
  const afterExpiry = await manager.status(lead.room.id, { participantId: lead.participant.id, capabilityToken: lead.capabilityToken });
  assert.equal(afterExpiry.tasks.find((candidate) => candidate.id === task.task.id).state, 'open');

  const external = await manager.join({
    groupId: lead.room.id, joinCode: lead.joinCode, label: 'External reviewer', role: 'reviewer', principal: 'external',
  });
  assert.ok(external.participant.id);
  await manager.control('rotate_join_code', {
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
  });
  await assert.rejects(manager.join({
    groupId: lead.room.id, label: 'External follow-up', role: 'reviewer', principal: 'external',
  }), /joinCode/);
});

test('dashboard redacts direct messages and status always requires an active capability', async (t) => {
  const { manager } = await fixture(t);
  const lead = await manager.create({ objective: 'Keep dashboard relay safe', coordinatorLabel: 'Lead', principal: 'local' });
  const worker = await manager.join({ groupId: lead.room.id, label: 'Worker', role: 'researcher', principal: 'local' });
  const privateMessage = await manager.post({
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    content: 'This direct relay must remain private.', toParticipantIds: [worker.participant.id],
  });
  const broadcast = await manager.post({
    groupId: lead.room.id, participantId: lead.participant.id, capabilityToken: lead.capabilityToken,
    content: 'This broadcast is dashboard-safe.',
  });
  await assert.rejects(manager.status(lead.room.id), /Invalid goal-room participant capability/);
  const dashboard = await manager.dashboard({ limit: 10, messageLimit: 50 });
  const room = dashboard.find((candidate) => candidate.id === lead.room.id);
  assert.ok(room.messages.some((message) => message.id === broadcast.message.id));
  assert.equal(room.messages.some((message) => message.id === privateMessage.message.id), false);
  assert.equal(room.events.some((event) => event.messageId === privateMessage.message.id), false);
});
