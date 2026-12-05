# LLM subagent execution architecture

ForgeLink provides the execution substrate: MCP transport, scoped tools, private workspace snapshots, scheduling, resource reservations, task dependencies, communication, artifacts, checkpoints, cancellation, review, and guarded integration. The LLM host provides reasoning and decides what work to perform.

## Automatic ChatGPT Workspace Agent teams

ForgeLink can automatically create genuine, parallel ChatGPT web-worker conversations when a ChatGPT workspace has published Workspace Agents with API channels. This is the automatic path for one large goal divided among planner, researcher, builder, reviewer, and verifier workers. Each agent conversation and its full working context live in ChatGPT; ForgeLink does not persist a copy of the worker conversation or its checkpoints.

1. In ChatGPT, create one or more Workspace Agents and connect ForgeLink as an MCP app for each worker that needs ForgeLink tools. Give the worker agent an API channel and publish it.
2. Create a Workspace Agent access token with the Workspace Agents scope. Configure `FORGELINK_WORKSPACE_AGENT_ACCESS_TOKEN` and either `FORGELINK_WORKSPACE_AGENT_TRIGGER_ID` or `FORGELINK_WORKSPACE_AGENT_TRIGGER_IDS` in ForgeLink's private runtime `.env`. A role map can use `planner`, `researcher`, `builder`, `reviewer`, and `verifier` keys.
3. In the coordinator chat, ask for a divided team. It calls `agent_providers_list`; when `independentContexts` is true, it submits all non-overlapping assignments through `subagent_batch` in one call. ForgeLink triggers the published agents concurrently and displays their ChatGPT conversation links in **Agent Runtime**.
4. A launched worker uses only `subagent_worker_tool`, `subagent_worker_heartbeat`, `subagent_worker_checkpoint`, and `subagent_worker_finish` with its private capability token. Completion requires `subagent_worker_finish`; an API run that ends without it is treated as incomplete instead of fabricated as success.

The [Workspace Agents trigger API](https://developers.openai.com/workspace-agents/trigger-runs) queues a run using a stable `conversation_key`, returns a ChatGPT `conversation_url`, and supports status polling. It does not return the final response text, which is why ForgeLink requires the worker to submit its structured result through the scoped MCP tool. The published Workspace Agent, not ForgeLink, owns model selection, reasoning configuration, approvals, and persistent chat context.

## ChatGPT Web native subagents

For a connection with no OpenAI Platform API key, run `start-mcp.ps1 -QuickPublic` and, if your ChatGPT plan permits custom MCP, add the printed temporary `/mcp` HTTPS URL to ChatGPT as a Server URL connection. ForgeLink OAuth protects this route. The default Secure MCP Tunnel route requires a separate runtime key; the quick public URL changes after each restart. OpenAI's [current custom MCP availability](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt) does not list the Free plan. Native ChatGPT subagent availability and usage also depend on the account.

Eligible ChatGPT Work accounts can run [native subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) in the web chat. Ask the parent ChatGPT conversation directly to spawn agents for independent tasks. ChatGPT hosts their separate model contexts and handles spawning, messages, waiting, and synthesis. Its subagents inherit the tools available to the parent chat. ForgeLink supplies the connected MCP tools, approved folders, private workspaces, and review gate; it does not run or pay for a separate model API. ChatGPT account eligibility and usage limits still apply.

The workable handoff is:

1. In ChatGPT Work on the web, connect ForgeLink and explicitly ask ChatGPT to spawn subagents. Choose the parent model and intelligence level in ChatGPT if those controls are available to your account.
2. The parent calls `subagent_batch` to prepare one scoped assignment per child. The submit result gives each worker ID a distinct `capabilityToken`. After a worker is ready, call `subagent_worker_native_spawn_packet` with that ID and token to obtain the child prompt, scope, and tool metadata. `subagent_worker_assignments` lists ready assignments but does not expose their tokens. A durable `swarm_create`/`swarm_plan`/`swarm_start` graph can be used when dependencies, messages, and artifacts matter; its worker handoff follows the existing swarm flow.
3. The parent gives each native subagent only its own spawn packet through ChatGPT's native spawn action. The child passes both `workerId` and `capabilityToken` to `subagent_worker_tool`, `subagent_worker_checkpoint`, `subagent_worker_heartbeat`, and `subagent_worker_finish`. A child can call `subagent_worker_spawn_child` with its token to create a narrower read-only assignment for a nested native child, then pass that child's own spawn packet through ChatGPT's native spawn action. Write children are unavailable while an active parent holds the overlapping write scope. A child can use connected ForgeLink tools if ChatGPT exposes them in that subagent thread. Keep tokens in native task handoffs and out of logs, artifacts, and final reports.
4. ChatGPT waits for the native child results and synthesizes them. The parent inspects ForgeLink status and diffs, then uses `subagent_batch` review/apply/discard or `swarm_review`/`swarm_integrate` for selected write changes.

When Workspace Agents are not configured, `subagent_batch` only prepares up to 15 ForgeLink workspace and tool assignments. Its scheduler slots are **not** ChatGPT subagents. The actual independent contexts then exist only if ChatGPT's native collaboration action spawns them. The [MCP server contract](https://developers.openai.com/plugins/concepts/mcp-server) describes discovery and invocation of server tools; it does not give an ordinary MCP server a documented call to spawn ChatGPT threads or select their model or reasoning level. ForgeLink cannot inspect the native agent tree or authenticate which ChatGPT thread made an MCP call. The token is a bearer capability for one direct worker's scoped calls, not proof of which native agent holds it. Native children inherit the parent chat's other available tools, so this MCP handoff does not remove or independently sandbox those tools for each child.

`agent_providers_list` reports the active host. With only the default `ChatGPTWebHost`, it reports `independentContexts: false`. With `WorkspaceAgentHost` configured, it reports `independentContexts: true`, `parallelLLMExecution: true`, `memoryOwner: chatgpt`, and `localStatePersistence: false`. Explicit per-worker model or effort requests remain rejected because a published Workspace Agent owns those settings.

## Separate ChatGPT conversations: durable goal rooms

Goal rooms complement native subagents without pretending that MCP owns ChatGPT's scheduler. Multiple user-opened ChatGPT Web conversations can explicitly join one durable ForgeLink room, exchange bounded relay messages, claim shared leased tasks, and vote on evidence-backed completion. ForgeLink persists that coordination across backend restarts and shows it on the desktop Goal Rooms page.

The boundary remains the same: ForgeLink cannot discover arbitrary tabs, read private chat history, inject a prompt, or wake a dormant conversation. Each chat must call `goal_room_join`, and ChatGPT controls when that conversation receives another model turn. See [MULTI-CHAT-GOAL-ROOMS.md](./MULTI-CHAT-GOAL-ROOMS.md) for the protocol and tool surface.

## Independent host bridge contract

`desktop/llm-subagent-host.mjs` defines the capability contract. When a host actually supports independent contexts, it implements `createSubagent`, `waitForSubagent`, and `cancelSubagent`. ForgeLink passes one task, a bounded routed context, one workspace, and callbacks for only that worker's tools, heartbeat, and checkpoint. The host must return a unique independent context ID and attest any requested model or reasoning configuration. ForgeLink rejects missing or conflicting attestation. Coordinator MCP tools cannot invoke a host-managed worker's tool callbacks or submit its result.

`WorkspaceAgentHost` is ForgeLink's production independent ChatGPT host bridge. Its tests use a local API double; live execution requires a published Workspace Agent, its scoped access token, and a configured ForgeLink MCP connection in the agent. ChatGPT Work's native subagent workflow remains a separate, ChatGPT-controlled fallback.

## Worker lifecycle

1. The coordinator creates a task or durable swarm plan with explicit read and write paths.
2. ForgeLink validates dependencies, write-scope disjointness, approved roots, and resource budgets.
3. ForgeLink creates a private snapshot and scoped tool layer for each scheduled worker.
4. The LLM host works from only the assigned task, routed dependencies, and permitted tools.
5. Workers exchange bounded messages, granted blackboard keys, and artifacts. The task graph routes declared dependency artifacts and explicit input references.
6. A completed write worker keeps its private diff. `swarm_review` issues a token for the current diff. `swarm_integrate` applies selected paths only after the token, path grants, and source baseline pass validation.

The task graph supports dynamic planning, child tasks, retries, priority, pause, cancellation, and resource waits. Cancellation aborts the worker and its owned processes. The private workspace is a file isolation boundary; a process granted terminal access still has the backend user's operating-system permissions.

## Checkpoints and recovery

The compatibility handoff host stores an initial on-disk resume packet. `subagent_worker_checkpoint` stores structured progress, and `subagent_worker_resume_packet` reads it after a backend restart. In automatic Workspace Agent mode, ForgeLink keeps checkpoints only in process while the worker is connected; the authoritative continuation context is the worker's ChatGPT conversation. Hidden model reasoning and full conversations are never stored locally.

After a backend restart, the durable swarm manager returns interrupted tasks to pending. A resume packet helps a new LLM context reconstruct the work, but it does not restore an in-memory worker session or authorize unattended source integration. Interrupted write tasks must recreate an integratable workspace; the review gate remains in force.

`swarm_checkpoint` reads a compact deterministic view of the persisted task graph, artifact references and hashes, message references, blackboard revisions, wait edges, and integration state. The coordinator can use it to decide which tasks to retry or reassign.

## MCP and host limits

The server uses the installed `@modelcontextprotocol/sdk` streamable HTTP transport and normal MCP tool schemas. Tool descriptions expose what the MCP handoff does and report host limits. ForgeLink enforces file and tool scopes in the worker tool layer. In the default coordinator handoff, the one ChatGPT conversation can see all its assignments; MCP does not provide ForgeLink with a distinct authenticated ChatGPT subagent identity for each assignment. Independent host adapters keep worker tool callbacks private to their own contexts.

No separate OpenAI Platform API key is required for the ChatGPT Work native handoff. Automatic Workspace Agent mode instead needs a Workspace Agent access token, which is different from a Platform API key. Availability and usage depend on the connected ChatGPT account and workspace. If neither published Workspace Agents nor native subagents are available, the same assignments remain usable in the single coordinator chat, but that execution is not an independent LLM subagent workflow.
