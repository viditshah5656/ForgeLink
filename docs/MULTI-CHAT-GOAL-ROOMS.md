# Multi-chat goal rooms

ForgeLink goal rooms are a durable coordination layer for separate ChatGPT Web conversations connected to the same ForgeLink backend.

They provide:

1. **Shared mission state.** Every joined chat sees the same objective, acceptance criteria, participants, work queue, completion votes, and bounded relay history.
2. **Cross-chat communication.** Chats explicitly post findings, questions, answers, decisions, checkpoints, blockers, handoffs, and completion evidence through ForgeLink.
3. **Restart-safe pursuit.** Rooms, participant cursors, tasks, messages, and completion state are saved under the private ForgeLink data directory and recover after backend or desktop restarts.
4. **Visible coordination.** The desktop **Goal Rooms** page shows joined chats, live presence, task state, completion votes, and the relay feed.

## Host boundary

ForgeLink is an MCP server, not the ChatGPT Web scheduler. It cannot:

- discover or scrape arbitrary browser tabs or private chat history;
- open a new ChatGPT conversation;
- inject a prompt into another ChatGPT conversation;
- start a new model turn in a dormant tab;
- bypass ChatGPT plan, rate, usage, or turn-duration limits;
- claim that a background room is still performing model inference when no ChatGPT turn is active.

Each conversation must explicitly join once. ForgeLink can then persist shared state for hours or days, keep the local bridge and tunnels alive, and let any later permitted turn resume exactly where the group stopped.

## Typical flow

### Coordinator chat

1. Call `goal_room_create` with an objective and concrete acceptance criteria.
2. Keep the returned `participantId` and `capabilityToken` in that conversation.
3. Give the returned handoff (`groupId` and, when needed, `joinCode`) to the other chats.
4. Create initial shared tasks with `goal_room_task(action="create")`.
5. Read the inbox, coordinate conflicts, review evidence, and complete the room only after the completion gate passes.

### Additional chats

1. Call `goal_room_list` to discover rooms on the same trusted ForgeLink connection, or receive the coordinator handoff.
2. Call `goal_room_join` with a descriptive label and role.
3. Keep that chat's returned `participantId` and `capabilityToken` private.
4. Call `goal_room_inbox` before starting work to avoid duplication.
5. Claim an open task, work with normal ForgeLink tools, post checkpoints and findings, and complete the task with evidence.
6. Call `goal_room_control(action="propose_complete")` only when the goal is genuinely satisfied from that participant's perspective.

## Pursuit protocol

An active room uses `pursuitMode: "until_goal_complete"`.

- Work does not become complete merely because one chat ended a turn.
- Claimed tasks carry renewable leases. If a chat disappears and its lease expires, ForgeLink returns that task to the open queue.
- A participant heartbeat refreshes live presence and its task leases.
- The default completion rule requires no unfinished tasks and a completion vote from every active non-observer participant.
- The coordinator can force completion only with an explicit override reason, retained in the event history.
- Paused, blocked, completed, and cancelled states stop new work until the coordinator resumes where applicable.

## Tool surface

| Tool | Purpose |
| --- | --- |
| `goal_room_create` | Create a room and coordinator capability. |
| `goal_room_join` | Add one ChatGPT conversation as a scoped participant. |
| `goal_room_list` | Discover rooms visible to the current ForgeLink connection. |
| `goal_room_status` | Read the room, work queue, participants, relay, and completion gate. |
| `goal_room_post` | Relay bounded information to all or selected participants. |
| `goal_room_inbox` | Read or briefly wait for new messages and work. |
| `goal_room_heartbeat` | Renew presence and claimed-task leases. |
| `goal_room_task` | Create, claim, advance, complete, fail, retry, or cancel tasks. |
| `goal_room_control` | Propose completion or coordinate goal-level state. |

## Security and privacy

- Participant capability tokens and room join codes are stored only as SHA-256 hashes.
- Every participant gets a distinct capability token.
- A connection with the same trusted ForgeLink principal can join a visible room without copying a join code; a different principal needs the room's join code.
- Direct messages are returned only to their sender and intended recipients.
- Relay payloads are bounded and reject credential-like content.
- ForgeLink stores explicit relay summaries, not hidden reasoning or complete ChatGPT transcripts.
- Local dashboard access can inspect bounded room state so the owner can supervise coordination.
- Goal-room tools do not expand filesystem, terminal, system-control, maintenance, or code-review permissions. Existing ForgeLink gates remain authoritative.

## Recovery model

Room state is written atomically to `conversation-groups/conversation-groups.json` under the ForgeLink private data directory. A restart preserves participant capabilities, cursors, tasks, messages, votes, and events. Expired task leases are reclaimed when the state loads or is next inspected.

This is coordination recovery, not hidden model-session recovery. A returning ChatGPT conversation calls `goal_room_inbox` with its existing participant capability and continues from its saved message sequence.
