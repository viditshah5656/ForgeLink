# Universal AI Connectors

## Cross-provider collaboration

After each AI client has independently connected and authorized the same ForgeLink MCP server, it can join a shared AI team using `ai_mesh_join`. The coordinator creates a room with `ai_mesh_create` and delegates work with `ai_mesh_task`. Active clients exchange messages with `ai_mesh_exchange`. See [Cross-Provider AI Mesh](./AI-MODEL-MESH.md) for the complete workflow and safety limits.

**Important:** MCP messaging does not wake a dormant Claude, Gemini or ChatGPT consumer chat; each host must actively invoke ForgeLink or use a separately authorized provider execution API.

ForgeLink exposes one MCP capability surface. Connectors reuse that endpoint rather than reimplementing filesystem, Git, terminal, permission, or audit logic for each AI platform.

## Endpoint modes

- Local MCP: http://127.0.0.1:24024/mcp
  - Use only for an AI client running on the same computer.
  - Do not publish the local no-auth endpoint to the internet.
- Remote HTTPS + OAuth: https://your-host.example/mcp
  - Required by remote web connectors such as ChatGPT and Claude.
  - The ForgeLink server must run in OAuth mode with an HTTPS public origin configured.
  - Users authorize ForgeLink through its consent flow. This avoids requiring an AI-provider model API key, but it does not remove connector authentication.

## Quick public development connection

1. Stop ForgeLink's currently running MCP runtime so port 24024 is free.
2. Open PowerShell in the ForgeLink source directory and run .\start-mcp.ps1 -QuickPublic.
3. Copy the printed HTTPS URL ending in /mcp into the AI Connectors page.
4. Complete the ForgeLink OAuth authorization flow when the remote client connects.

The Quick Tunnel hostname is temporary and the foreground process must remain running. Use that mode only for short development sessions. The public server must never run with NO_AUTH=1.

## Fixed public endpoint and editable OAuth password

For a stable Gemini or other remote-client setup, open **AI Connectors → Fixed endpoint & OAuth password** in ForgeLink.

1. In Cloudflare Zero Trust, create a **remotely managed named tunnel** and publish your chosen hostname to the local origin `http://127.0.0.1:24026`. Ensure the DNS hostname belongs to a domain in your Cloudflare account.
2. Copy the tunnel token from the tunnel's installation command. Paste only the token, not the entire command, into ForgeLink.
3. Enter the fixed HTTPS origin, such as `https://mcp.example.com`. ForgeLink appends `/mcp` automatically and rejects Quick Tunnel URLs.
4. Optionally enter a new OAuth password of at least 12 characters. Leave the password field blank to keep the saved password. The password is generated only during first setup if none has been saved.
5. Select **Save settings** to save the configuration without interrupting the running connector. Select **Save & Restart Connector** or **Save & Start Connector** when ready to apply it; this action restarts only the public connector, not the ForgeLink desktop app or the existing local MCP ports `24024` and `24025`.

The public hostname is stored as configuration, not generated at runtime. ForgeLink saves the tunnel token and OAuth password in the local connector data directory with Windows per-user file permissions. Status and connector APIs expose only whether secrets are configured, never their values. Changing the password requires applying the settings and then using the new password to re-authorize remote clients.

A stable URL requires a domain and a configured named tunnel; ForgeLink cannot reserve or stabilize a temporary `trycloudflare.com` URL automatically.

## Private video-share links

ForgeLink can share an approved local MP4 or WebM asset from an artifact without copying the video to a ForgeLink storage server. Use `presentation_artifact_video_share_create` with the artifact and video asset IDs after the public HTTPS connector is running. It returns a personal URL of this form:

`https://<ForgeLink-public-origin>/.../share/<share-id>#<secret>`

The secret is a 256-bit bearer token in the URL fragment. Fragments are not sent in HTTP requests; the ForgeLink viewer clears it from the address bar, verifies it against a local hash on the owner's computer, then receives a short-lived HttpOnly session cookie before the video stream is enabled. The owner can inspect metadata with `presentation_artifact_video_share_list` and stop future playback using `presentation_artifact_video_share_revoke`.

- The original video stays on the owner's approved local path. The Cloudflare relay forwards bytes only while the owner's ForgeLink desktop runtime is online; it does not persist the media.
- Links expire after the requested lifetime (five minutes to thirty days). Viewer sessions last at most one hour and are cleared when ForgeLink restarts or the link is revoked.
- Playback supports byte ranges and instructs browsers to use a short, private, device-local cache. Revocation cannot erase a video copy the recipient has already downloaded or cached.
- Shares currently accept approved `.mp4` and `.webm` files up to 20 MiB, matching the artifact viewer's video safety boundary. Give the bearer URL only to the intended recipient.

## Generated client configuration

The AI Connectors page generates URL-only setup for remote OAuth clients and standard HTTP MCP configuration snippets for local or remote-capable development clients. Generated profiles intentionally contain no model-provider API keys or OAuth tokens. All operations still pass through ForgeLink's local permission and safety enforcement.

## Compatibility notes

AI hosts differ in their supported MCP transport, account plans, workspace policies, OAuth requirements, and connector settings. The page generates configuration shapes; it does not claim that a client is installed, connected, or authorized. Verify a client connection using its native MCP controls after setup. An MCP-compatible host sees the same ForgeLink registry, but each host may expose or filter tools according to its own product policy.

### Gemini Web eligibility

Google's current Gemini Apps documentation says custom MCP apps require a personal Google Account in the United States, an account holder aged 18 or older, and Keep Activity enabled. In Gemini on the web, open **Settings → Connected Apps → Custom apps**, add the public HTTPS ForgeLink MCP URL, and complete Google's connection flow. Use `@` and choose ForgeLink in the prompt to invoke it. If **Custom apps** is unavailable, ForgeLink cannot bypass Google's account/region rollout; use Gemini CLI or another compatible MCP client meanwhile. Google can change availability, so check its current help article before troubleshooting a missing setting.

### OpenAI Codex CLI

The catalog includes Codex CLI's native registration command: `codex mcp add forgelink --url "<MCP endpoint>"`. Use `http://127.0.0.1:24024/mcp` when Codex CLI runs on this same computer, or the fixed public HTTPS `/mcp` endpoint when a remote OAuth flow is needed. Verify in Codex CLI with `codex mcp list`.

### What “universal” means

ForgeLink presents one protocol endpoint and one permission/safety policy; it does not automatically install or authorize every AI app. Web products need their own custom-connector feature and account eligibility; desktop apps and CLIs generally need their MCP settings configured once. If a provider does not support MCP/custom connectors, it cannot directly invoke ForgeLink tools from that product's chat UI without a separate provider-supported integration. The generic Streamable HTTP profile is intended for standards-compatible clients not listed individually.
