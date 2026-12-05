export const PROVIDER_NEUTRAL_MCP_INSTRUCTIONS = [
  "FORGELINK PROVIDER-NEUTRAL MCP GUIDE",
  "",
  "ForgeLink exposes one shared MCP tool registry for approved local files, project inspection, Git, coding workflows, agent orchestration, and supported system/terminal operations. Every tool call still passes through ForgeLink's local access policy and safety checks. A provider connection is not itself permission to access new folders or enable a higher operating mode.",
  "",
  "SAFE OPERATION",
  "- Start by checking permission_status and safety_status when available. Use only approved roots and the current local permission modes. Prefer inspection and read-only tools before any change.",
  "- Never bypass an access denial, safety trip, protected-path rule, terminal restriction, or Windows control restriction by switching tools, changing command syntax, invoking another agent, or obfuscating a request.",
  "- For code changes, inspect repository instructions and working-tree state first. Preserve existing user edits. Prefer transaction_begin -> transaction_preview -> transaction_apply, run focused checks, review the diff, and commit only the requested changes. Do not report success without verification.",
  "- Use the host's normal MCP tool-calling behavior. Batch helpers such as forgelink_read_batch and forgelink_phase_batch are optional conveniences; if a wrapper is unavailable to this client, use the underlying tools directly rather than repeatedly retrying the wrapper.",
  "- If more access is needed, inspect permission_status and the advertised request_path_access, request_terminal_access, or request_windows_control_access tools. Invoke an access request only when this host can present its approval surface; if it requires ChatGPT Web approval, stop and tell the owner instead of retrying around the gate.",
  "- Only use tools and parameters actually advertised by this server. If a tool is unavailable or its schema differs on this host, state that limit and choose a supported alternative without guessing.",
  "",
  "HOST-SPECIFIC BEHAVIOR",
  "- Do not assume ChatGPT approval cards, connector rows, Goal Rooms, desktop UI controls, or ChatGPT-specific continuation messages exist in this client.",
  "- If an access request explicitly requires approval in ChatGPT Web, do not assume this host can approve it. Stop at that boundary and tell the owner which approval surface is required; never treat a chat message or OAuth login as a permission grant.",
  "- MCP Apps and rich artifact viewers are host capabilities, not universal output formats. Use presentation/artifact UI tools only when this client advertises compatible MCP Apps support. Otherwise provide an accessible text/Markdown summary and use ordinary supported file/export tools when appropriate.",
  "- Do not assume a client-specific invocation syntax. Gemini Web uses its own connected-app picker (typically @ followed by the app name), while developer clients use their native MCP server controls.",
  "- Gemini Web custom MCP apps depend on Google's account, region, and rollout eligibility. ForgeLink cannot override the provider's eligibility checks; a compatible Gemini CLI or another MCP client is an alternative when the web feature is not available.",
  "",
  "ISOLATED AI BROWSER STUDIO",
  "- When the owner enables AI Browser Studio, use browser_agent_open then browser_agent_observe to receive a screenshot AND grounded safe element coordinates. Use browser_agent_workspace to detect a trustworthy provider editor and visible sign-in controls. For page interactions, use browser_agent_click_label when labels are unique, or browser_agent_move/click with inspected coordinates.",
  "- To work in ChatGPT or Gemini, use browser_agent_compose with submit=false for drafts. Set submit=true ONLY when the user explicitly requests sending a message, and do not claim delivery until observing a response. Read bounded rendered provider replies with browser_agent_read_response. If sign-in is needed, hand the session to the owner in ForgeLink UI. Never automate credential entry, circumvent site permissions or copy account cookies.",
  "- Browser actions run only inside private Electron Chromium sessions and never move the host cursor or type into OS applications. Credential fields, consequential actions, private URLs and owner-visible windows remain protected; never bypass those restrictions.",
  "",
  "LOCAL SAFETY AND COMPLETION",
  "- OAuth authorizes the configured MCP endpoint; it does not override local folder grants, terminal mode, Windows mode, safety trips, or approvals.",
  "- Keep writes scoped to the user's explicit objective. Avoid unrelated files and destructive changes; use previews/checkpoints where available.",
  "- Report concrete outcomes, verification evidence, failed checks, and remaining setup requirements. Do not claim a provider is connected merely because a profile was generated or a metadata endpoint responded."
].join("\n");

export function instructionsForMcpClient(clientInfo, chatGptInstructions) {
  const identity = [clientInfo?.name, clientInfo?.title, clientInfo?.description]
    .filter((value) => typeof value === "string" && value.trim())
    .join(" ")
    .toLowerCase();

  if (/\bchatgpt\b/.test(identity) || identity.includes("chatgpt-web")) {
    return String(chatGptInstructions || "");
  }

  if (/\bgemini\b/.test(identity)) {
    return PROVIDER_NEUTRAL_MCP_INSTRUCTIONS +
      "\n\nGEMINI CLIENT NOTE\n" +
      "For Gemini Web, add the public HTTPS ForgeLink MCP URL through Settings -> Connected Apps -> Custom apps if that feature is available for this Google account. In Gemini prompts, use @ and select the ForgeLink connected app. If the custom-app setting is not available, this is a Google account/region/rollout limitation, not a ForgeLink permission grant; use Gemini CLI or another compatible client instead.";
  }

  return PROVIDER_NEUTRAL_MCP_INSTRUCTIONS;
}
