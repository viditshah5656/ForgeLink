import assert from "node:assert/strict";
import test from "node:test";
import gateway from "./_worker.js";

const UPSTREAM = "https://forgelink-relay.viditshah5656.workers.dev";
const PUBLIC = "https://forgelink-relay.pages.dev";

test("branded Pages gateway forwards per-installation favicon bytes without exposing upstream hostname", async () => {
  const previousFetch = globalThis.fetch;
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x46, 0x4c]);
  globalThis.fetch = async (request) => {
    const url = new URL(request.url);
    assert.equal(url.origin, UPSTREAM);
    assert.equal(url.pathname, "/i/abc/favicon.png");
    return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
  };
  try {
    const response = await gateway.fetch(new Request(PUBLIC + "/i/abc/favicon.png"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cache-control"), "public, max-age=86400");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
