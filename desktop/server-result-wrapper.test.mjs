import assert from "node:assert/strict";
import test from "node:test";
import { attachForgeLinkInteractionCheckpoint } from "./server-result-wrapper.mjs";

const hardSuspensionTools = new Set(["engineering_workflow_start_review"]);
const permissionRequestTools = new Set(["request_path_access"]);
const wrap = (name, result, options = {}) => attachForgeLinkInteractionCheckpoint(name, result, {
  hardSuspensionTools, permissionRequestTools, ...options,
});

test("ordinary results pass through without boundary text or injected metadata", () => {
  const result = { content: [{ type: "text", text: "real result" }], _meta: { existing: true } };
  assert.equal(wrap("read_file", result), result);
  assert.deepEqual(result, { content: [{ type: "text", text: "real result" }], _meta: { existing: true } });
});
test("preserves hard-suspension and internal-batch results exactly", () => {
  const result = { content: [{ type: "text", text: "approval card" }] };
  assert.equal(wrap("engineering_workflow_start_review", result), result);
  assert.equal(wrap("read_file", result, { internalBatchCall: true }), result);
});
test("preserves pending permission results from structured and text payloads", () => {
  const structured = { structuredContent: { permissionRequest: { status: "pending" } }, content: [] };
  const text = { content: [{ type: "text", text: JSON.stringify({ permissionRequest: { status: "pending" } }) }] };
  assert.equal(wrap("request_path_access", structured), structured);
  assert.equal(wrap("request_path_access", text), text);
});
test("normalizes primitive results through the supplied text result factory", () => {
  assert.deepEqual(wrap("read_file", "ok"), { content: [{ type: "text", text: "ok" }] });
});
