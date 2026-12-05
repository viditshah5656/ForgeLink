# ForgeLink managed relay

This service provides one stable HTTPS origin and a unique persistent path for each ForgeLink installation:

`https://<publisher-workers-dev-host>/i/<installation-uuid>/mcp`

The desktop creates the UUID and a high-entropy agent credential once, stores them in the user's protected local application-data directory, and reconnects to the same installation route after restarts. End users do not create Cloudflare tunnels, buy domains, or paste tunnel tokens.

## Deployment (publisher only)

1. Sign in once with the publisher's Cloudflare account: `npx wrangler login`.
2. Run `npm install` in this directory.
3. Run `npm run test`.
4. Run `npm run deploy`. Cloudflare assigns a stable `workers.dev` hostname if Workers subdomains are enabled for that account.
5. Set that public origin in the packaged ForgeLink relay configuration and build the installer.

No Cloudflare API token is embedded in customer installers. Each local installation has its own cryptographic credential, and each request still passes through the existing ForgeLink OAuth policy at the local MCP server.

The relay intentionally returns 503 for a customer's route while that customer's desktop agent is offline; it never runs tools on the relay host itself.
