// Provider-neutral AI collaboration MCP surface; provider/model labels are self-declared.
export function registerAiMeshTools({ server, z, rooms, principal, common, textResult }) {
  const provider = z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/);
  const auth = { groupId: z.string().uuid(), participantId: z.string().uuid(), capabilityToken: z.string().min(20).max(200) };
  const identity = { provider, model: z.string().min(1).max(120).optional(), capabilities: z.array(provider).max(20).optional().default([]) };
  const message = z.object({
    kind: z.enum(['task','finding','question','answer','checkpoint','decision','blocker','completion','handoff','status']).optional().default('status'),
    content: z.string().min(1).max(16000), toParticipantIds: z.array(z.string().uuid()).min(1).max(32).optional(),
    toProviders: z.array(provider).min(1).max(20).optional(), taskId: z.string().uuid().optional(), replyTo: z.string().uuid().optional(),
  });
  const reg = (name, description, inputSchema, fn, readOnly = false) => server.registerTool(name, {
    description, inputSchema, annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false }, ...common,
  }, async (input) => textResult(JSON.stringify(await fn(input), null, 2)));

  reg('ai_mesh_create',
    'Create a durable shared goal among ChatGPT, Claude, Gemini or other MCP-connected AI hosts. Coordinate tasks and private messages; a dormant model cannot be awakened merely by queuing a message.',
    {
      title: z.string().min(1).max(240).optional(), objective: z.string().min(1).max(16000),
      acceptanceCriteria: z.array(z.string().min(1).max(4096)).max(30).optional().default([]),
      coordinatorLabel: z.string().min(1).max(160).optional().default('AI coordinator'),
      maxParticipants: z.number().int().min(2).max(32).optional().default(12),
      completionRule: z.enum(['coordinator_and_all_active','coordinator_only']).optional().default('coordinator_and_all_active'),
      ...identity,
    }, (args) => rooms.create({ ...args, principal }));

  reg('ai_mesh_join',
    'PRIMARY AI worker entry: register self-declared provider/model/capabilities, read context and private inbox, and claim the highest-ranked eligible unblocked task in one call. Keep the returned capabilityToken private.',
    {
      groupId: z.string().uuid(), joinCode: z.string().min(10).max(200).optional(), label: z.string().min(1).max(160),
      role: z.enum(['planner','researcher','builder','reviewer','verifier','observer']).optional().default('researcher'),
      scope: z.string().max(8192).optional().default(''), taskId: z.string().uuid().optional(),
      claimAssignedTask: z.boolean().optional().default(true), leaseMinutes: z.number().int().min(5).max(360).optional().default(30),
      ...identity,
    }, (args) => rooms.workerBootstrap({ ...args, principal }));

  reg('ai_mesh_list', 'Discover AI collaboration rooms visible to this trusted MCP principal.',
    { limit: z.number().int().min(1).max(100).optional().default(25) },
    async ({limit}) => ({ rooms: await rooms.list({ principal, limit }), stats: await rooms.stats() }), true);

  reg('ai_mesh_status', 'Inspect participants, declared AI providers/models, task dependencies, progress and visible messages.',
    { ...auth, messages: z.number().int().min(0).max(200).optional().default(50), events: z.number().int().min(0).max(200).optional().default(30) },
    ({groupId,participantId,capabilityToken,messages,events}) => rooms.status(groupId, {participantId,capabilityToken,messages,events}), true);

  reg('ai_mesh_exchange',
    'Send a broadcast, provider-targeted or participant-private message, then receive the private inbox and eligible tasks. The AI host must actively call to respond; this does not initiate a new host turn.',
    {
      ...auth, outgoing: message.optional(), afterSequence: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional().default(100),
      waitMs: z.number().int().min(0).max(10000).optional().default(0),
    }, async ({outgoing,...args}) => {
      const posted = outgoing ? await rooms.post({...args,...outgoing}) : null;
      const inbox = await rooms.inbox(args);
      return { posted, inbox };
    });

  reg('ai_mesh_task',
    'Create, claim, progress, complete, fail, retry or cancel AI work with provider/role/participant/capability routing and dependency/lease/evidence enforcement.',
    {
      action: z.enum(['create','claim','progress','complete','fail','retry','cancel']), ...auth,
      taskId: z.string().uuid().optional(), title: z.string().min(1).max(300).optional(), description: z.string().min(1).max(8192).optional(),
      priority: z.enum(['low','normal','high','critical']).optional(), dependencies: z.array(z.string().uuid()).max(50).optional(),
      targetProvider: provider.optional(), targetRole: z.enum(['coordinator','planner','researcher','builder','reviewer','verifier','observer']).optional(),
      targetParticipantId: z.string().uuid().optional(), requiredCapabilities: z.array(provider).max(20).optional(),
      leaseMinutes: z.number().int().min(5).max(360).optional(), progress: z.number().int().min(0).max(100).optional(),
      summary: z.string().min(1).max(8192).optional(), evidence: z.array(z.string().min(1).max(4096)).max(30).optional(),
    }, ({action,...args}) => rooms.task(action,args));

  reg('ai_mesh_heartbeat', 'Renew this AI worker presence and its claimed-task leases.',
    { ...auth, leaseMinutes: z.number().int().min(5).max(360).optional().default(30) },
    (args) => rooms.heartbeat(args));

  reg('ai_mesh_control', 'Propose evidence-backed completion or leave; coordinator can pause, resume, update, block, complete or cancel the cross-provider goal.',
    {
      action: z.enum(['propose_complete','complete','pause','resume','block','cancel','update_goal','rotate_join_code','leave']), ...auth,
      summary: z.string().min(1).max(16000).optional(), evidence: z.array(z.string().min(1).max(4096)).max(50).optional(),
      objective: z.string().min(1).max(16000).optional(), acceptanceCriteria: z.array(z.string().min(1).max(4096)).max(30).optional(),
      force: z.boolean().optional().default(false), overrideReason: z.string().min(1).max(4096).optional(),
    }, ({action,...args}) => rooms.control(action,args));
}
