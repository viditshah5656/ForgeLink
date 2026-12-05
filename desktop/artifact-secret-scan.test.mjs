import assert from "node:assert/strict";
import test from "node:test";
import { scanArtifactSecrets, SECRET_SCAN_LIMITS } from "./artifact-secret-scan.mjs";
test("detects common credential formats without returning credential values", () => {
  const values = [
    { config: "api_key=ABCDEFGHIJKLMNOPQRST" },
    { nested: ["ghp_abcdefghijklmnopqrstuvwxyz123456"] },
    { token: "sk-abcdefghijklmnopqrstuvwxyz1234" },
    { header: "xoxb-12345678901234567890" },
    { privateKey: "-----BEGIN PRIVATE KEY-----" },
    { aws: "AKIA1234567890ABCDEF" },
    { google: "AIza" + "A".repeat(35) },
    { liveSecret: "sk_live_" + "a".repeat(24) },
    { jwt: "eyJ" + "a".repeat(12) + "." + "b".repeat(12) + "." + "c".repeat(12) },
  ];
  for (const value of values) {
    const findings = scanArtifactSecrets(value);
    assert.ok(findings.length > 0);
    assert.ok(findings.every((finding) => !JSON.stringify(value).includes(finding)));
  }
});
test("ignores benign lookalikes and ordinary prose", () => {
  assert.deepEqual(scanArtifactSecrets({
    title: "Password management policy",
    note: "The API key should be stored in a secure vault.",
    example: "api_key=short",
  }), []);
});
test("fails closed on aggregate character, node, and depth limits", () => {
  assert.deepEqual(scanArtifactSecrets("x".repeat(SECRET_SCAN_LIMITS.maxCharacters + 1)), ["scanner input bounds exceeded"]);
  assert.deepEqual(scanArtifactSecrets(Array.from({ length: SECRET_SCAN_LIMITS.maxNodes + 1 }, () => "x")), ["scanner input bounds exceeded"]);
  let deep = "leaf";
  for (let i = 0; i < SECRET_SCAN_LIMITS.maxDepth + 2; i += 1) deep = [deep];
  assert.deepEqual(scanArtifactSecrets(deep), ["scanner input bounds exceeded"]);
});
test("handles cyclic objects without recursion failure", () => {
  const value = { message: "ordinary text" }; value.self = value;
  assert.deepEqual(scanArtifactSecrets(value), []);
});
