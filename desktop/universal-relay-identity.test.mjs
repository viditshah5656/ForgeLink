import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildInstallationEndpoint,
  createInstallationIdentity,
  encodeCompactInstallationId,
  isInstallationId,
  isRelayAgentFresh,
  normalizeManagedRelayOrigin,
  validateInstallationIdentity,
} from "./universal-relay-identity.mjs";

const ORIGIN = "https://forgelink-relay.example.workers.dev";
const ID = "76d34d56-ea0e-45de-9c6a-0421c6fdcd41";

test("managed relay origin accepts HTTPS origins only and never a Quick Tunnel", () => {
  assert.equal(normalizeManagedRelayOrigin(ORIGIN + "/"), ORIGIN);
  assert.throws(() => normalizeManagedRelayOrigin("http://relay.example"), /stable HTTPS/);
  assert.throws(() => normalizeManagedRelayOrigin("https://random.trycloudflare.com"), /stable HTTPS/);
  assert.throws(() => normalizeManagedRelayOrigin(ORIGIN + "/i/abc"), /stable HTTPS/);
});

test("installation endpoint uses a compact reversible identity slug", () => {
  const compactId = encodeCompactInstallationId(ID);
  assert.equal(compactId.length, 22);
  assert.equal(buildInstallationEndpoint(ORIGIN, ID), ORIGIN + "/i/" + compactId + "/mcp");
  assert.equal(Buffer.from(compactId, "base64url").toString("hex"), ID.replace(/-/g, ""));
  assert.throws(() => buildInstallationEndpoint(ORIGIN, "../other"), /identity/);
  assert.equal(isInstallationId(ID), true);
  assert.equal(isInstallationId("not-an-id"), false);
});

test("identity creation uses separate stable ID and high-entropy agent credential", () => {
  const crypto = {
    randomUUID: () => ID,
    randomBytes: (length) => { assert.equal(length, 32); return Buffer.from("A".repeat(43).padEnd(44, "A").slice(0, 32)); },
  };
  const identity = createInstallationIdentity(crypto, ORIGIN, new Date("2026-10-23T00:00:00Z"));
  assert.equal(identity.installationId, ID);
  assert.equal(identity.relayOrigin, ORIGIN);
  assert.equal(identity.localPort, 24026);
  assert.equal(identity.version, 1);
  assert.equal(identity.createdAt, "2026-10-23T00:00:00.000Z");
});

test("saved identity keeps installation ID/credential while adopting a publisher relay-origin update", () => {
  const value = { version: 1, installationId: ID, agentToken: "A".repeat(43), relayOrigin: "https://old.example.workers.dev", localPort: 24026 };
  const updated = validateInstallationIdentity(value, ORIGIN);
  assert.equal(updated.installationId, ID);
  assert.equal(updated.agentToken, value.agentToken);
  assert.equal(updated.relayOrigin, ORIGIN);
  assert.throws(() => validateInstallationIdentity({version:1,installationId:"bad",agentToken:"A".repeat(43)}, ORIGIN), /identity/);
});

test("managed connector declares its identity before starting the local server or agent", async () => {
  const source = await readFile(new URL("./main.mjs", import.meta.url), "utf8");
  const startup = source.slice(source.indexOf("async function startUniversalConnector()"), source.indexOf("async function stopUniversalConnector()"));
  const identityDeclaration = startup.indexOf("const identity = await getOrCreateUniversalConnectorIdentity(relayOrigin, { create: true });");
  const localServerStart = startup.indexOf("await ensureUniversalConnectorLocalServer(identity)");
  const agentStart = startup.indexOf("await startManagedRelayAgent(identity)");
  assert.ok(identityDeclaration >= 0, "the connector must resolve/persist its identity");
  assert.ok(localServerStart > identityDeclaration, "the identity must be available before local-server setup");
  assert.ok(agentStart > identityDeclaration, "the identity must be available before the relay agent starts");
});

test("managed status advertises the same compact installation path used by the MCP endpoint", async () => {
  const source = await readFile(new URL("./main.mjs", import.meta.url), "utf8");
  assert.match(source, /const publicUrl = relayOrigin && identity\s*\?\s*relayOrigin \+ '\/i\/' \+ encodeCompactInstallationId\(identity\.installationId\)/);
});

test("only a recent connected heartbeat marks the relay agent online", () => {
  const now = Date.parse("2026-10-23T12:00:00Z");
  const status = { state:"connected", connected:true, installationId:ID, pid:1234, lastHeartbeatAt:"2026-10-23T11:59:50Z" };
  assert.equal(isRelayAgentFresh(status, ID, now), true);
  assert.equal(isRelayAgentFresh({...status,lastHeartbeatAt:"2026-10-23T11:50:00Z"}, ID, now), false);
  assert.equal(isRelayAgentFresh({...status,installationId:"bad"}, ID, now), false);
  assert.equal(isRelayAgentFresh({...status,state:"reconnecting"}, ID, now), false);
});
