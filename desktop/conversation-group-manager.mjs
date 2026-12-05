import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_GROUPS = 100;
const MAX_PARTICIPANTS = 32;
const MAX_MESSAGES = 4000;
const MAX_TASKS = 500;
const MAX_EVENTS = 4000;
const MAX_PERSISTED_BYTES = 32 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 16 * 1024;
const TERMINAL_STATES = new Set(['completed', 'cancelled']);
const PARTICIPANT_ROLES = new Set(['coordinator', 'planner', 'researcher', 'builder', 'reviewer', 'verifier', 'observer']);
const MESSAGE_KINDS = new Set(['task', 'finding', 'question', 'answer', 'checkpoint', 'decision', 'blocker', 'completion', 'handoff', 'status']);
const TASK_STATES = new Set(['open', 'claimed', 'completed', 'failed', 'cancelled']);
const PROVIDER_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const SECRET_PATTERN = /-----BEGIN (?:[A-Z ]* )?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{12,}\b|\bBearer\s+[A-Za-z0-9._~+/-]+=*|(?:API[_-]?KEY|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|SECRET|PASSWORD)\s*[:=]\s*[^\s,;"']{8,}/i;

function clone(value) { return structuredClone(value); }
function iso(now) { return new Date(now()).toISOString(); }
function tokenHash(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function randomToken(bytes = 32) { return crypto.randomBytes(bytes).toString('base64url'); }

function safeText(value, name, maximumBytes = MAX_MESSAGE_BYTES, { required = true } = {}) {
  if (typeof value !== 'string') throw new TypeError(`${name} must be a string`);
  const clean = value.trim();
  if (required && !clean) throw new TypeError(`${name} is required`);
  if (Buffer.byteLength(clean, 'utf8') > maximumBytes) throw new RangeError(`${name} exceeds ${maximumBytes} bytes`);
  if (SECRET_PATTERN.test(clean)) throw new Error(`${name} contains credential-like content and was not stored`);
  return clean;
}

function containsKnownCapability(group, value) {
  if (typeof value !== 'string') return false;
  const hashes = new Set([group.joinCodeHash, ...group.participants.map((participant) => participant.capabilityHash)]);
  return value.match(/[A-Za-z0-9_-]{16,}/g)?.some((candidate) => hashes.has(tokenHash(candidate))) || false;
}

function safeList(value, name, { maximum = 50, itemBytes = 2048 } = {}) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > maximum) throw new TypeError(`${name} must be an array with at most ${maximum} items`);
  return value.map((item, index) => safeText(item, `${name}[${index}]`, itemBytes));
}

function safeRole(role, { coordinator = false } = {}) {
  const normalized = role == null ? (coordinator ? 'coordinator' : 'researcher') : String(role).trim().toLowerCase();
  if (!PARTICIPANT_ROLES.has(normalized)) throw new Error(`role must be one of: ${[...PARTICIPANT_ROLES].join(', ')}`);
  if (!coordinator && normalized === 'coordinator') throw new Error('A room can only assign the coordinator role through ownership transfer');
  return normalized;
}

function safeProvider(value, fallback = 'chatgpt') {
  const id = String(value == null ? fallback : value).trim().toLowerCase();
  if (!PROVIDER_ID.test(id)) throw new TypeError('provider must be a lowercase identifier of 1-64 characters');
  return id;
}
function safeCapabilities(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 20) throw new TypeError('capabilities must contain at most 20 identifiers');
  return [...new Set(value.map((entry) => safeProvider(entry, '')))];
}
function canClaim(task, participant) {
  return (!task.targetProvider || task.targetProvider === (participant.provider || 'chatgpt'))
    && (!task.targetRole || task.targetRole === participant.role)
    && (!task.targetParticipantId || task.targetParticipantId === participant.id)
    && (task.requiredCapabilities || []).every((cap) => (participant.capabilities || []).includes(cap));
}
function canReadMessage(message, participant) {
  if (message.fromParticipantId === participant.id) return true;
  if (message.toParticipantIds) return message.toParticipantIds.includes(participant.id);
  if (message.toProviders) return message.toProviders.includes(participant.provider || 'chatgpt');
  return true;
}

function assertInteger(value, name, minimum, maximum) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw new RangeError(`${name} must be an integer from ${minimum} to ${maximum}`);
  return value;
}

function safePrincipal(value) {
  const principal = String(value || 'private-local-connection').trim();
  if (!principal || principal.length > 300) throw new TypeError('principal is invalid');
  return principal;
}

function timingSafeHashMatch(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !supplied) return false;
  const actual = tokenHash(supplied);
  const left = Buffer.from(expected, 'hex');
  const right = Buffer.from(actual, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function publicParticipant(participant, now = Date.now()) {
  const lastSeen = Date.parse(participant.lastSeenAt || participant.joinedAt || 0);
  return {
    id: participant.id,
    label: participant.label,
    role: participant.role,
    provider: participant.provider || 'chatgpt',
    model: participant.model || null,
    capabilities: [...(participant.capabilities || [])],
    providerIdentity: 'self_declared',
    state: participant.state,
    joinedAt: participant.joinedAt,
    lastSeenAt: participant.lastSeenAt,
    lastMessageSequence: participant.lastMessageSequence || 0,
    online: participant.state === 'active' && Number.isFinite(lastSeen) && now - lastSeen < 2 * 60_000,
    completionVote: participant.completionVote || null,
  };
}

function publicTask(task) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    state: task.state,
    priority: task.priority,
    dependencies: [...task.dependencies],
    targetProvider: task.targetProvider || null,
    targetRole: task.targetRole || null,
    targetParticipantId: task.targetParticipantId || null,
    requiredCapabilities: [...(task.requiredCapabilities || [])],
    assigneeId: task.assigneeId,
    createdBy: task.createdBy,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    claimedAt: task.claimedAt,
    leaseExpiresAt: task.leaseExpiresAt,
    completedAt: task.completedAt,
    progress: task.progress,
    summary: task.summary,
    evidence: [...task.evidence],
    attempts: task.attempts,
  };
}

export class ConversationGroupManager {
  constructor({ dataDir, onEvent = () => {}, now = () => Date.now() } = {}) {
    if (!dataDir) throw new TypeError('dataDir is required');
    if (typeof onEvent !== 'function') throw new TypeError('onEvent must be a function');
    this.dataDir = path.resolve(dataDir);
    this.file = path.join(this.dataDir, 'conversation-groups.json');
    this.onEvent = onEvent;
    this.now = now;
    this.groups = new Map();
    this.waiters = new Map();
    this.persistChain = Promise.resolve();
    this.ready = this._load();
  }

  async _load() {
    await fs.mkdir(this.dataDir, { recursive: true });
    const backup = `${this.file}.bak`;
    const readDocument = async (candidate) => {
      const stat = await fs.stat(candidate);
      if (stat.size > MAX_PERSISTED_BYTES) throw new Error('Goal-room state exceeds the 32 MiB safety limit');
      return JSON.parse(await fs.readFile(candidate, 'utf8'));
    };
    let document;
    let recoveredBackup = false;
    let primaryError;
    try { document = await readDocument(this.file); }
    catch (error) { primaryError = error; }
    if (!document) {
      try { document = await readDocument(backup); recoveredBackup = true; }
      catch (backupError) {
        if (primaryError?.code === 'ENOENT' && backupError?.code === 'ENOENT') return;
        throw new Error(`Could not load goal-room state: ${String(primaryError?.message || backupError?.message || primaryError || backupError).slice(0, 1000)}`);
      }
    }
    if (document?.version !== 1 || !Array.isArray(document.groups)) throw new Error('Persisted goal-room state has an unsupported format');
    if (recoveredBackup) {
      await fs.rm(this.file, { force: true });
      await fs.rename(backup, this.file);
    } else {
      await fs.rm(backup, { force: true });
    }
    for (const stored of document.groups.slice(-MAX_GROUPS)) {
      const group = clone(stored);
      group.messages ||= [];
      group.tasks ||= [];
      group.events ||= [];
      group.participants ||= [];
      group.allowedPrincipals ||= [group.ownerPrincipal || 'private-local-connection'];
      group.nextSequence = Math.max(Number(group.nextSequence) || 1, ...group.messages.map((message) => Number(message.sequence) + 1 || 1));
      group.nextEventSequence = Math.max(Number(group.nextEventSequence) || 1, ...group.events.map((event) => Number(event.sequence) + 1 || 1));
      this._reclaimExpiredTasks(group, { emit: false });
      this.groups.set(group.id, group);
    }
    if (this.groups.size) await this._persist();
  }

  async _persist() {
    this.persistChain = this.persistChain.catch(() => {}).then(async () => {
      const document = { version: 1, savedAt: iso(this.now), groups: [...this.groups.values()].slice(-MAX_GROUPS) };
      const text = JSON.stringify(document);
      if (Buffer.byteLength(text, 'utf8') > MAX_PERSISTED_BYTES) throw new Error('Goal-room state would exceed the 32 MiB persistence limit');
      const temporary = `${this.file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      const backup = `${this.file}.bak`;
      await fs.writeFile(temporary, text, { mode: 0o600 });
      await fs.rm(backup, { force: true });
      let movedOriginal = false;
      try {
        try { await fs.rename(this.file, backup); movedOriginal = true; }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        await fs.rename(temporary, this.file);
        await fs.rm(backup, { force: true });
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        if (movedOriginal) await fs.rename(backup, this.file).catch(() => {});
        throw error;
      }
    });
    return this.persistChain;
  }

  _get(groupId) {
    const group = this.groups.get(String(groupId || ''));
    if (!group) throw new Error(`Goal room not found: ${groupId}`);
    return group;
  }

  _assertActive(group) {
    if (TERMINAL_STATES.has(group.status)) throw new Error(`Goal room is ${group.status}`);
    if (group.status !== 'active') throw new Error(`Goal room is ${group.status}; its coordinator must resume it before new work`);
  }

  _participant(group, participantId, capabilityToken, { coordinator = false, allowLeft = false } = {}) {
    const participant = group.participants.find((candidate) => candidate.id === participantId);
    if (!participant || !timingSafeHashMatch(participant.capabilityHash, capabilityToken)) throw new Error('Invalid goal-room participant capability');
    if (!allowLeft && participant.state !== 'active') throw new Error('Goal-room participant is no longer active');
    if (coordinator && participant.id !== group.ownerParticipantId) throw new Error('Only the goal-room coordinator can perform this action');
    participant.lastSeenAt = iso(this.now);
    return participant;
  }

  _safeText(group, value, name, maximumBytes = MAX_MESSAGE_BYTES, options) {
    const clean = safeText(value, name, maximumBytes, options);
    if (containsKnownCapability(group, clean)) throw new Error(`${name} contains a Goal Room credential and was not stored`);
    return clean;
  }

  _safeList(group, value, name, options) {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > (options?.maximum ?? 50)) throw new TypeError(`${name} must be an array with at most ${options?.maximum ?? 50} items`);
    return value.map((item, index) => this._safeText(group, item, `${name}[${index}]`, options?.itemBytes ?? 2048));
  }

  _emit(group, type, details = {}) {
    const event = { id: crypto.randomUUID(), sequence: group.nextEventSequence++, groupId: group.id, type, at: iso(this.now), ...details };
    group.events.push(event);
    if (group.events.length > MAX_EVENTS) group.events.splice(0, group.events.length - MAX_EVENTS);
    group.updatedAt = event.at;
    try { this.onEvent(clone(event)); } catch { /* Observers cannot break room state. */ }
    const waiters = this.waiters.get(group.id);
    if (waiters?.size) {
      for (const resolve of waiters) resolve();
      waiters.clear();
    }
    return event;
  }

  _postSystem(group, content, { kind = 'status', taskId = null } = {}) {
    const message = {
      id: crypto.randomUUID(), sequence: group.nextSequence++, kind,
      content: safeText(content, 'system message', MAX_MESSAGE_BYTES),
      fromParticipantId: null, fromLabel: 'ForgeLink', toParticipantIds: null,
      taskId, replyTo: null, createdAt: iso(this.now),
    };
    group.messages.push(message);
    if (group.messages.length > MAX_MESSAGES) group.messages.splice(0, group.messages.length - MAX_MESSAGES);
    this._emit(group, 'message.posted', { messageId: message.id, messageSequence: message.sequence, kind, system: true, taskId });
    return message;
  }

  _reclaimExpiredTasks(group, { emit = true } = {}) {
    const now = this.now();
    const reclaimed = [];
    for (const task of group.tasks) {
      if (task.state !== 'claimed' || !task.leaseExpiresAt || Date.parse(task.leaseExpiresAt) > now) continue;
      const previousAssigneeId = task.assigneeId;
      task.state = 'open';
      task.assigneeId = null;
      task.claimedAt = null;
      task.leaseExpiresAt = null;
      task.updatedAt = iso(this.now);
      task.summary = 'Previous claim expired; task returned to the shared queue.';
      reclaimed.push(task.id);
      if (emit) this._emit(group, 'task.reclaimed', { taskId: task.id, previousAssigneeId });
    }
    return reclaimed;
  }

  _visibleMessages(group, participantId, afterSequence, limit) {
    const participant = group.participants.find((item) => item.id === participantId);
    return group.messages
      .filter((message) => message.sequence > afterSequence && canReadMessage(message, participant))
      .slice(0, limit).map(clone);
  }

  _snapshot(group, { messages = 30, events = 20, includeJoinable = false, participantId = null } = {}) {
    this._reclaimExpiredTasks(group);
    const tasks = group.tasks.map(publicTask);
    const counts = Object.fromEntries([...TASK_STATES].map((state) => [state, tasks.filter((task) => task.state === state).length]));
    const participants = group.participants.map((participant) => publicParticipant(participant, this.now()));
    const activeParticipants = participants.filter((participant) => participant.state === 'active' && participant.role !== 'observer');
    const completionVotes = activeParticipants.filter((participant) => participant.completionVote).length;
    const visibleMessages = participantId
      ? group.messages.filter((message) => canReadMessage(message, group.participants.find((item) => item.id === participantId)))
      : group.messages;
    return {
      id: group.id,
      title: group.title,
      objective: group.objective,
      acceptanceCriteria: [...group.acceptanceCriteria],
      status: group.status,
      pursuitMode: group.pursuitMode,
      completionRule: group.completionRule,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
      completedAt: group.completedAt,
      completionSummary: group.completionSummary,
      completionEvidence: [...(group.completionEvidence || [])],
      ownerParticipantId: group.ownerParticipantId,
      participants,
      participantCounts: {
        total: participants.length,
        active: participants.filter((participant) => participant.state === 'active').length,
        online: participants.filter((participant) => participant.online).length,
        requiredCompletionVotes: activeParticipants.length,
        completionVotes,
      },
      tasks,
      taskCounts: counts,
      messages: visibleMessages.slice(-Math.max(0, Math.min(200, messages))).map(clone),
      events: group.events.slice(-Math.max(0, Math.min(200, events))).map(clone),
      lastMessageSequence: Math.max(0, group.nextSequence - 1),
      joinable: includeJoinable ? group.status === 'active'
        && group.participants.filter((participant) => participant.state === 'active').length < group.maxParticipants
        && group.participants.length < MAX_PARTICIPANTS : undefined,
      protocol: {
        durable: true,
        continueUntil: 'goal_completed_or_owner_cancelled',
        chatTurnsAreHostControlled: true,
        nextAction: group.status === 'active' ? 'Read the participant inbox, claim or advance useful work, post a checkpoint, and continue while the host permits this turn.' : null,
      },
    };
  }

  async create({ title, objective, acceptanceCriteria = [], coordinatorLabel, principal, provider, model, capabilities, maxParticipants = 12, completionRule = 'coordinator_and_all_active' } = {}) {
    await this.ready;
    if (this.groups.size >= MAX_GROUPS) throw new Error(`Goal-room limit reached (${MAX_GROUPS})`);
    const ownerToken = randomToken();
    const joinCode = randomToken(18);
    const createdAt = iso(this.now);
    const participant = {
      id: crypto.randomUUID(), label: safeText(coordinatorLabel || 'Coordinator chat', 'coordinatorLabel', 160), role: 'coordinator', provider: safeProvider(provider), model: model == null ? null : safeText(model, 'model', 120), capabilities: safeCapabilities(capabilities), state: 'active',
      joinedAt: createdAt, lastSeenAt: createdAt, capabilityHash: tokenHash(ownerToken), lastMessageSequence: 0, completionVote: null,
    };
    const group = {
      version: 1,
      id: crypto.randomUUID(),
      title: safeText(title || objective, 'title', 240),
      objective: safeText(objective, 'objective', 16 * 1024),
      acceptanceCriteria: safeList(acceptanceCriteria, 'acceptanceCriteria', { maximum: 30, itemBytes: 4096 }),
      status: 'active',
      pursuitMode: 'until_goal_complete',
      completionRule: completionRule === 'coordinator_only' ? 'coordinator_only' : 'coordinator_and_all_active',
      createdAt,
      updatedAt: createdAt,
      completedAt: null,
      completionSummary: null,
      completionEvidence: [],
      ownerParticipantId: participant.id,
      ownerPrincipal: safePrincipal(principal),
      allowedPrincipals: [safePrincipal(principal)],
      joinCodeHash: tokenHash(joinCode),
      maxParticipants: assertInteger(maxParticipants, 'maxParticipants', 2, MAX_PARTICIPANTS),
      participants: [participant],
      tasks: [],
      messages: [],
      events: [],
      nextSequence: 1,
      nextEventSequence: 1,
    };
    this.groups.set(group.id, group);
    this._emit(group, 'room.created', { participantId: participant.id, objective: group.objective });
    this._postSystem(group, `Goal room created: ${group.objective}`);
    await this._persist();
    return {
      room: this._snapshot(group, { participantId: participant.id }),
      participant: publicParticipant(participant, this.now()),
      capabilityToken: ownerToken,
      joinCode,
      handoff: {
        groupId: group.id,
        joinCode,
        instruction: 'In each additional AI host connected to ForgeLink, call ai_mesh_join (or goal_room_join) with this groupId and joinCode. Keep its participantId and capabilityToken private.',
      },
    };
  }

  async join({ groupId, joinCode, label, role, provider, model, capabilities, principal } = {}) {
    await this.ready;
    const group = this._get(groupId);
    this._assertActive(group);
    if (group.participants.length >= MAX_PARTICIPANTS) throw new Error(`Goal-room participant history limit reached (${MAX_PARTICIPANTS})`);
    if (group.participants.filter((participant) => participant.state === 'active').length >= group.maxParticipants) throw new Error('Goal room is full');
    const normalizedPrincipal = safePrincipal(principal);
    const sameTrustedConnection = group.allowedPrincipals.includes(normalizedPrincipal);
    if (!sameTrustedConnection && !timingSafeHashMatch(group.joinCodeHash, joinCode)) throw new Error('A valid joinCode is required for this connection');
    if (!sameTrustedConnection) group.allowedPrincipals.push(normalizedPrincipal);
    const capabilityToken = randomToken();
    const joinedAt = iso(this.now);
    const participant = {
      id: crypto.randomUUID(), label: safeText(label, 'label', 160), role: safeRole(role), provider: safeProvider(provider), model: model == null ? null : safeText(model, 'model', 120), capabilities: safeCapabilities(capabilities), state: 'active', joinedAt, lastSeenAt: joinedAt,
      capabilityHash: tokenHash(capabilityToken), lastMessageSequence: 0, completionVote: null,
    };
    group.participants.push(participant);
    this._emit(group, 'participant.joined', { participantId: participant.id, label: participant.label, role: participant.role });
    this._postSystem(group, `${participant.label} joined as ${participant.role}.`);
    await this._persist();
    return {
      room: this._snapshot(group, { participantId: participant.id }), participant: publicParticipant(participant, this.now()), capabilityToken,
      instructions: [
        'Keep participantId and capabilityToken private to this chat.',
        'Read goal_room_inbox before duplicating work, claim an open task or create a useful task, and post bounded findings/checkpoints for the other chats.',
        'Continue while the ChatGPT host permits the current turn. ForgeLink persists the room between turns and restarts but cannot initiate a new ChatGPT model turn by itself.',
      ],
    };
  }

  async workerBootstrap({
    groupId, joinCode, label, role = 'researcher', provider, model, capabilities, principal, taskId,
    scope = '', claimAssignedTask = true, leaseMinutes = 30,
  } = {}) {
    const joined = await this.join({ groupId, joinCode, label, role, provider, model, capabilities, principal });
    const auth = {
      groupId,
      participantId: joined.participant.id,
      capabilityToken: joined.capabilityToken,
    };
    const inbox = await this.inbox({ ...auth, afterSequence: 0, limit: 100, waitMs: 0 });
    let taskClaim = { attempted: false, claimed: false, task: null, reason: 'Task claiming was disabled.' };

    if (claimAssignedTask && role !== 'observer') {
      const openTasks = inbox.openTasks.filter((task) => {
        if (taskId && task.id !== taskId) return false;
        if (!canClaim(task, joined.participant)) return false;
        return task.dependencies.every((dependencyId) => joined.room.tasks.find((candidate) => candidate.id === dependencyId)?.state === 'completed');
      });
      const scopeTerms = String(scope || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((term) => term.length >= 4);
      const priorityWeight = { critical: 4, high: 3, normal: 2, low: 1 };
      const ranked = openTasks.map((task) => {
        const haystack = `${task.title} ${task.description || ''}`.toLowerCase();
        const matches = scopeTerms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0);
        return { task, score: matches * 10 + (priorityWeight[task.priority] || 0) };
      }).sort((a, b) => b.score - a.score || String(a.task.createdAt).localeCompare(String(b.task.createdAt)));
      const selected = ranked[0]?.task;
      if (selected) {
        try {
          const claimed = await this.task('claim', { ...auth, taskId: selected.id, leaseMinutes });
          taskClaim = { attempted: true, claimed: true, task: claimed.task, reason: null };
        } catch (error) {
          taskClaim = { attempted: true, claimed: false, task: publicTask(selected), reason: error.message };
        }
      } else {
        taskClaim = {
          attempted: true,
          claimed: false,
          task: null,
          reason: taskId ? 'The requested task is not currently open and unblocked.' : 'No open, unblocked task is currently available.',
        };
      }
    }

    const room = await this.status(groupId, {
      participantId: joined.participant.id,
      capabilityToken: joined.capabilityToken,
      messages: 25,
      events: 20,
    });
    return {
      mode: 'single-call-worker-bootstrap',
      participant: joined.participant,
      capabilityToken: joined.capabilityToken,
      room,
      inbox,
      taskClaim,
      nextAction: taskClaim.claimed
        ? 'Work the claimed task, then relay one evidence-backed checkpoint with goal_room_post.'
        : 'Use the room context to create or claim the correct bounded task before implementation.',
    };
  }

  async list({ principal, limit = 50 } = {}) {
    await this.ready;
    assertInteger(limit, 'limit', 1, 100);
    const normalized = safePrincipal(principal);
    return [...this.groups.values()].reverse()
      .filter((group) => group.allowedPrincipals.includes(normalized))
      .slice(0, limit)
      .map((group) => this._snapshot(group, { messages: 0, events: 0, includeJoinable: true }));
  }

  async status(groupId, { participantId, capabilityToken, messages = 50, events = 30 } = {}) {
    await this.ready;
    const group = this._get(groupId);
    this._participant(group, participantId, capabilityToken);
    return this._snapshot(group, { messages, events, participantId });
  }

  async post({ groupId, participantId, capabilityToken, kind = 'status', content, toParticipantIds, toProviders, taskId = null, replyTo = null } = {}) {
    await this.ready;
    const group = this._get(groupId);
    this._assertActive(group);
    const participant = this._participant(group, participantId, capabilityToken);
    if (!MESSAGE_KINDS.has(kind)) throw new Error(`kind must be one of: ${[...MESSAGE_KINDS].join(', ')}`);
    let recipients = null;
    if (toParticipantIds != null) {
      if (!Array.isArray(toParticipantIds) || !toParticipantIds.length || toParticipantIds.length > MAX_PARTICIPANTS) throw new TypeError('toParticipantIds must be a nonempty participant ID array');
      recipients = [...new Set(toParticipantIds.map(String))];
      for (const id of recipients) if (!group.participants.some((candidate) => candidate.id === id && candidate.state === 'active')) throw new Error(`Active recipient not found: ${id}`);
    }
    if (toParticipantIds != null && toProviders != null) throw new Error('Choose either toParticipantIds or toProviders');
    const providers = toProviders == null ? null : safeCapabilities(toProviders);
    if (providers && !providers.length) throw new TypeError('toProviders requires at least one provider');
    if (taskId && !group.tasks.some((task) => task.id === taskId)) throw new Error(`Task not found: ${taskId}`);
    if (replyTo && !group.messages.some((message) => message.id === replyTo)) throw new Error(`Message not found: ${replyTo}`);
    const message = {
      id: crypto.randomUUID(), sequence: group.nextSequence++, kind,
      content: this._safeText(group, content, 'content', MAX_MESSAGE_BYTES),
      fromParticipantId: participant.id, fromLabel: participant.label, fromProvider: participant.provider || 'chatgpt', toParticipantIds: recipients, toProviders: providers,
      taskId, replyTo, createdAt: iso(this.now),
    };
    group.messages.push(message);
    if (group.messages.length > MAX_MESSAGES) group.messages.splice(0, group.messages.length - MAX_MESSAGES);
    this._emit(group, 'message.posted', { messageId: message.id, messageSequence: message.sequence, participantId: participant.id, kind, taskId });
    await this._persist();
    return { message: clone(message), lastMessageSequence: message.sequence, roomStatus: group.status };
  }

  async inbox({ groupId, participantId, capabilityToken, afterSequence, limit = 100, waitMs = 0 } = {}) {
    await this.ready;
    const group = this._get(groupId);
    const participant = this._participant(group, participantId, capabilityToken);
    assertInteger(limit, 'limit', 1, 200);
    assertInteger(waitMs, 'waitMs', 0, 30_000);
    const cursor = afterSequence == null ? participant.lastMessageSequence || 0 : assertInteger(afterSequence, 'afterSequence', 0, Number.MAX_SAFE_INTEGER);
    let messages = this._visibleMessages(group, participant.id, cursor, limit);
    if (!messages.length && waitMs > 0 && !TERMINAL_STATES.has(group.status)) {
      await new Promise((resolve) => {
        if (!this.waiters.has(group.id)) this.waiters.set(group.id, new Set());
        const set = this.waiters.get(group.id);
        let timer;
        const done = () => { clearTimeout(timer); set.delete(done); resolve(); };
        set.add(done);
        timer = setTimeout(done, waitMs);
        timer.unref?.();
      });
      messages = this._visibleMessages(group, participant.id, cursor, limit);
    }
    const nextSequence = messages.length ? messages.at(-1).sequence : cursor;
    participant.lastMessageSequence = Math.max(participant.lastMessageSequence || 0, nextSequence);
    participant.lastSeenAt = iso(this.now);
    this._reclaimExpiredTasks(group);
    await this._persist();
    return {
      groupId: group.id,
      status: group.status,
      objective: group.objective,
      acceptanceCriteria: [...group.acceptanceCriteria],
      messages,
      nextSequence,
      hasMore: this._visibleMessages(group, participant.id, nextSequence, 1).length > 0,
      openTasks: group.tasks.filter((task) => task.state === 'open').map(publicTask),
      claimableTasks: group.tasks.filter((task) => task.state === 'open' && canClaim(task, participant)
        && task.dependencies.every((id) => group.tasks.find((item) => item.id === id)?.state === 'completed')).map(publicTask),
      myTasks: group.tasks.filter((task) => task.assigneeId === participant.id && task.state === 'claimed').map(publicTask),
      completion: this._snapshot(group, { messages: 0, events: 0 }).participantCounts,
      continuation: group.status === 'active'
        ? 'Continue useful work now: claim or advance a task, relay a checkpoint, then check the inbox again while this AI host turn remains available.'
        : `Room is ${group.status}; do not start new work until resumed.`,
    };
  }

  async heartbeat({ groupId, participantId, capabilityToken, leaseMinutes = 30 } = {}) {
    await this.ready;
    const group = this._get(groupId);
    this._assertActive(group);
    this._reclaimExpiredTasks(group);
    const participant = this._participant(group, participantId, capabilityToken);
    const minutes = assertInteger(leaseMinutes, 'leaseMinutes', 5, 360);
    const expiresAt = new Date(this.now() + minutes * 60_000).toISOString();
    for (const task of group.tasks) {
      if (task.state === 'claimed' && task.assigneeId === participant.id) {
        task.leaseExpiresAt = expiresAt;
        task.updatedAt = iso(this.now);
      }
    }
    await this._persist();
    return { participant: publicParticipant(participant, this.now()), leaseExpiresAt: expiresAt, roomStatus: group.status };
  }

  async task(action, input = {}) {
    await this.ready;
    const group = this._get(input.groupId);
    this._assertActive(group);
    this._reclaimExpiredTasks(group);
    const participant = this._participant(group, input.participantId, input.capabilityToken);
    if (participant.role === 'observer') throw new Error('Observers cannot manage Goal Room tasks');
    let task;
    if (action !== 'create') {
      task = group.tasks.find((candidate) => candidate.id === input.taskId);
      if (!task) throw new Error(`Task not found: ${input.taskId}`);
    }
    if (action === 'create') {
      if (group.tasks.length >= MAX_TASKS) throw new Error(`Goal-room task limit reached (${MAX_TASKS})`);
      if (input.dependencies != null && (!Array.isArray(input.dependencies) || input.dependencies.length > 50)) throw new TypeError('dependencies must be an array with at most 50 items');
      const dependencies = input.dependencies == null ? [] : [...new Set(input.dependencies.map(String))];
      for (const dependency of dependencies) if (!group.tasks.some((candidate) => candidate.id === dependency)) throw new Error(`Dependency task not found: ${dependency}`);
      const now = iso(this.now);
      task = {
        id: crypto.randomUUID(), title: this._safeText(group, input.title, 'title', 300), description: this._safeText(group, input.description || input.title, 'description', 8192),
        state: 'open', priority: ['low', 'normal', 'high', 'critical'].includes(input.priority) ? input.priority : 'normal', dependencies,
        targetProvider: input.targetProvider == null ? null : safeProvider(input.targetProvider),
        targetRole: input.targetRole == null ? null : safeRole(input.targetRole, { coordinator: true }),
        targetParticipantId: input.targetParticipantId == null ? null : String(input.targetParticipantId),
        requiredCapabilities: safeCapabilities(input.requiredCapabilities),
        assigneeId: null, createdBy: participant.id, createdAt: now, updatedAt: now, claimedAt: null, leaseExpiresAt: null,
        completedAt: null, progress: 0, summary: '', evidence: [], attempts: 0,
      };
      if (task.targetParticipantId && !group.participants.some((item) => item.id === task.targetParticipantId && item.state === 'active'))
        throw new Error('Target participant is not active in the room');
      group.tasks.push(task);
      for (const candidate of group.participants) candidate.completionVote = null;
      this._emit(group, 'task.created', { taskId: task.id, participantId: participant.id, priority: task.priority });
      this._postSystem(group, `${participant.label} created task: ${task.title}`, { kind: 'task', taskId: task.id });
    } else if (action === 'claim') {
      if (task.state !== 'open') throw new Error(`Task is ${task.state}, not open`);
      if (!canClaim(task, participant)) throw new Error('Task targets a different provider, role, participant, or capabilities');
      const incomplete = task.dependencies.filter((id) => group.tasks.find((candidate) => candidate.id === id)?.state !== 'completed');
      if (incomplete.length) throw new Error(`Task dependencies are incomplete: ${incomplete.join(', ')}`);
      const leaseMinutes = assertInteger(input.leaseMinutes ?? 30, 'leaseMinutes', 5, 360);
      task.state = 'claimed';
      task.assigneeId = participant.id;
      task.claimedAt = iso(this.now);
      task.leaseExpiresAt = new Date(this.now() + leaseMinutes * 60_000).toISOString();
      task.updatedAt = task.claimedAt;
      task.attempts += 1;
      this._emit(group, 'task.claimed', { taskId: task.id, participantId: participant.id, leaseExpiresAt: task.leaseExpiresAt });
    } else if (action === 'progress') {
      if (task.state !== 'claimed' || (task.assigneeId !== participant.id && participant.id !== group.ownerParticipantId)) throw new Error('Only the assignee or coordinator can update a claimed task');
      const leaseMinutes = task.assigneeId === participant.id ? assertInteger(input.leaseMinutes ?? 30, 'leaseMinutes', 5, 360) : null;
      task.progress = assertInteger(input.progress, 'progress', 0, 100);
      task.summary = this._safeText(group, input.summary || task.summary || `Progress ${task.progress}%`, 'summary', 8192);
      task.updatedAt = iso(this.now);
      if (leaseMinutes != null) task.leaseExpiresAt = new Date(this.now() + leaseMinutes * 60_000).toISOString();
      this._emit(group, 'task.progress', { taskId: task.id, participantId: participant.id, progress: task.progress });
    } else if (action === 'complete') {
      if (!['claimed', 'open'].includes(task.state)) throw new Error(`Task is ${task.state}, not completable`);
      if (task.state === 'open' && participant.id !== group.ownerParticipantId) throw new Error('Claim an open task before completing it');
      if (task.state === 'claimed' && task.assigneeId !== participant.id && participant.id !== group.ownerParticipantId) throw new Error('Only the assignee or coordinator can complete this task');
      const incomplete = task.dependencies.filter((id) => group.tasks.find((candidate) => candidate.id === id)?.state !== 'completed');
      if (incomplete.length) throw new Error(`Task dependencies are incomplete: ${incomplete.join(', ')}`);
      task.state = 'completed';
      task.progress = 100;
      task.summary = this._safeText(group, input.summary, 'summary', 8192);
      task.evidence = this._safeList(group, input.evidence, 'evidence', { maximum: 30, itemBytes: 4096 });
      task.assigneeId ||= participant.id;
      task.leaseExpiresAt = null;
      task.completedAt = iso(this.now);
      task.updatedAt = task.completedAt;
      this._emit(group, 'task.completed', { taskId: task.id, participantId: participant.id });
      this._postSystem(group, `${participant.label} completed task: ${task.title}. ${task.summary}`, { kind: 'checkpoint', taskId: task.id });
    } else if (action === 'fail') {
      if (task.state !== 'claimed' || (task.assigneeId !== participant.id && participant.id !== group.ownerParticipantId)) throw new Error('Only the assignee or coordinator can fail a claimed task');
      task.state = 'failed';
      task.summary = this._safeText(group, input.summary, 'summary', 8192);
      task.leaseExpiresAt = null;
      task.updatedAt = iso(this.now);
      this._emit(group, 'task.failed', { taskId: task.id, participantId: participant.id });
    } else if (action === 'retry') {
      if (participant.id !== group.ownerParticipantId && task.createdBy !== participant.id) throw new Error('Only the coordinator or task creator can retry a task');
      if (!['failed', 'cancelled'].includes(task.state)) throw new Error(`Task is ${task.state}, not retryable`);
      task.state = 'open'; task.assigneeId = null; task.claimedAt = null; task.leaseExpiresAt = null; task.completedAt = null; task.progress = 0;
      task.summary = this._safeText(group, input.summary || 'Task reopened for another attempt.', 'summary', 8192);
      task.updatedAt = iso(this.now);
      for (const candidate of group.participants) candidate.completionVote = null;
      this._emit(group, 'task.retried', { taskId: task.id, participantId: participant.id });
    } else if (action === 'cancel') {
      if (participant.id !== group.ownerParticipantId && task.createdBy !== participant.id) throw new Error('Only the coordinator or task creator can cancel a task');
      if (task.state === 'completed') throw new Error('Completed tasks cannot be cancelled');
      task.state = 'cancelled'; task.leaseExpiresAt = null; task.updatedAt = iso(this.now);
      task.summary = this._safeText(group, input.summary || 'Task cancelled.', 'summary', 8192);
      this._emit(group, 'task.cancelled', { taskId: task.id, participantId: participant.id });
    } else {
      throw new Error('Unsupported goal-room task action');
    }
    await this._persist();
    return { task: publicTask(task), roomStatus: group.status, taskCounts: this._snapshot(group, { messages: 0, events: 0 }).taskCounts };
  }

  async control(action, input = {}) {
    await this.ready;
    const group = this._get(input.groupId);
    const participant = this._participant(group, input.participantId, input.capabilityToken, { coordinator: !['propose_complete', 'leave'].includes(action) });
    if (action === 'propose_complete') {
      this._assertActive(group);
      const unfinished = group.tasks.filter((task) => !['completed', 'cancelled'].includes(task.state));
      if (unfinished.length) throw new Error(`Cannot propose completion while ${unfinished.length} task(s) remain unfinished`);
      participant.completionVote = {
        at: iso(this.now), summary: this._safeText(group, input.summary, 'summary', 8192), evidence: this._safeList(group, input.evidence, 'evidence', { maximum: 30, itemBytes: 4096 }),
      };
      this._emit(group, 'completion.proposed', { participantId: participant.id });
      this._postSystem(group, `${participant.label} believes the goal is complete and submitted evidence.`, { kind: 'completion' });
    } else if (action === 'complete') {
      if (group.status !== 'active') throw new Error(`Goal room is ${group.status}; resume it before completion`);
      const unfinished = group.tasks.filter((task) => !['completed', 'cancelled'].includes(task.state));
      const voters = group.participants.filter((candidate) => candidate.state === 'active' && candidate.role !== 'observer');
      const missingVotes = voters.filter((candidate) => !candidate.completionVote);
      const force = input.force === true;
      if (unfinished.length && !force) throw new Error(`Cannot complete goal while ${unfinished.length} task(s) remain unfinished`);
      if (group.completionRule === 'coordinator_and_all_active' && missingVotes.length && !force) throw new Error(`Completion still needs ${missingVotes.length} active participant vote(s)`);
      const overrideReason = force ? this._safeText(group, input.overrideReason, 'overrideReason', 4096) : null;
      if (force) for (const task of unfinished) {
        task.state = 'cancelled';
        task.leaseExpiresAt = null;
        task.updatedAt = iso(this.now);
        task.summary ||= `Cancelled by forced goal completion: ${overrideReason}`;
        this._emit(group, 'task.cancelled', { taskId: task.id, participantId: participant.id, reason: 'forced_goal_completion' });
      }
      group.status = 'completed';
      group.completedAt = iso(this.now);
      group.completionSummary = this._safeText(group, input.summary, 'summary', 16 * 1024);
      group.completionEvidence = this._safeList(group, input.evidence, 'evidence', { maximum: 50, itemBytes: 4096 });
      this._emit(group, 'room.completed', { participantId: participant.id, forced: force, overrideReason });
      this._postSystem(group, `Goal completed: ${group.completionSummary}`, { kind: 'completion' });
    } else if (action === 'pause') {
      if (TERMINAL_STATES.has(group.status)) throw new Error(`Goal room is ${group.status}`);
      group.status = 'paused';
      this._emit(group, 'room.paused', { participantId: participant.id, reason: this._safeText(group, input.summary || 'Paused by coordinator.', 'summary', 4096) });
    } else if (action === 'resume') {
      if (!['paused', 'blocked'].includes(group.status)) throw new Error(`Goal room is ${group.status}, not resumable`);
      group.status = 'active';
      this._emit(group, 'room.resumed', { participantId: participant.id, summary: this._safeText(group, input.summary || 'Work resumed.', 'summary', 4096) });
    } else if (action === 'block') {
      if (TERMINAL_STATES.has(group.status)) throw new Error(`Goal room is ${group.status}`);
      group.status = 'blocked';
      const reason = this._safeText(group, input.summary, 'summary', 8192);
      this._emit(group, 'room.blocked', { participantId: participant.id, reason });
      this._postSystem(group, `Goal blocked: ${reason}`, { kind: 'blocker' });
    } else if (action === 'cancel') {
      if (TERMINAL_STATES.has(group.status)) throw new Error(`Goal room is already ${group.status}`);
      group.status = 'cancelled';
      group.completedAt = iso(this.now);
      group.completionSummary = this._safeText(group, input.summary || 'Cancelled by coordinator.', 'summary', 8192);
      for (const task of group.tasks) if (!['completed', 'cancelled'].includes(task.state)) { task.state = 'cancelled'; task.leaseExpiresAt = null; task.updatedAt = iso(this.now); }
      this._emit(group, 'room.cancelled', { participantId: participant.id, reason: group.completionSummary });
    } else if (action === 'update_goal') {
      if (input.objective != null) group.objective = this._safeText(group, input.objective, 'objective', 16 * 1024);
      if (input.acceptanceCriteria != null) group.acceptanceCriteria = this._safeList(group, input.acceptanceCriteria, 'acceptanceCriteria', { maximum: 30, itemBytes: 4096 });
      for (const candidate of group.participants) candidate.completionVote = null;
      this._emit(group, 'goal.updated', { participantId: participant.id });
    } else if (action === 'rotate_join_code') {
      const joinCode = randomToken(18);
      group.joinCodeHash = tokenHash(joinCode);
      group.allowedPrincipals = [group.ownerPrincipal];
      this._emit(group, 'join_code.rotated', { participantId: participant.id });
      await this._persist();
      return { room: this._snapshot(group, { participantId: participant.id }), joinCode };
    } else if (action === 'leave') {
      if (participant.id === group.ownerParticipantId) throw new Error('Coordinator must cancel the room or transfer ownership before leaving');
      participant.state = 'left';
      participant.leftAt = iso(this.now);
      for (const task of group.tasks) if (task.state === 'claimed' && task.assigneeId === participant.id) {
        task.state = 'open'; task.assigneeId = null; task.claimedAt = null; task.leaseExpiresAt = null; task.updatedAt = iso(this.now);
      }
      this._emit(group, 'participant.left', { participantId: participant.id });
    } else {
      throw new Error('Unsupported goal-room control action');
    }
    await this._persist();
    return { room: this._snapshot(group, { participantId: participant.id }) };
  }

  async dashboard({ limit = 20, messageLimit = 40 } = {}) {
    await this.ready;
    assertInteger(limit, 'limit', 1, 100);
    assertInteger(messageLimit, 'messageLimit', 0, 200);
    return [...this.groups.values()].reverse().slice(0, limit).map((group) => {
      const snapshot = this._snapshot(group, { messages: messageLimit, events: 10 });
      snapshot.messages = snapshot.messages.filter((message) => !message.toParticipantIds && !message.toProviders);
      snapshot.events = snapshot.events.filter((event) => event.type !== 'message.posted');
      return snapshot;
    });
  }

  async dashboardRoom(groupId, { messages = 200 } = {}) {
    const rooms = await this.dashboard({ limit: 100, messageLimit: messages });
    const room = rooms.find((candidate) => candidate.id === String(groupId));
    if (!room) throw new Error(`Goal room not found: ${groupId}`);
    return room;
  }

  async stats() {
    await this.ready;
    const groups = [...this.groups.values()];
    return {
      rooms: groups.length,
      active: groups.filter((group) => group.status === 'active').length,
      blocked: groups.filter((group) => group.status === 'blocked').length,
      completed: groups.filter((group) => group.status === 'completed').length,
      participants: groups.reduce((sum, group) => sum + group.participants.filter((participant) => participant.state === 'active').length, 0),
      openTasks: groups.reduce((sum, group) => sum + group.tasks.filter((task) => ['open', 'claimed'].includes(task.state)).length, 0),
      pursuitMode: 'durable_host_coordinated',
    };
  }
}

export const GOAL_ROOM_LIMITS = Object.freeze({
  groups: MAX_GROUPS,
  participantsPerGroup: MAX_PARTICIPANTS,
  messagesPerGroup: MAX_MESSAGES,
  tasksPerGroup: MAX_TASKS,
  messageBytes: MAX_MESSAGE_BYTES,
});