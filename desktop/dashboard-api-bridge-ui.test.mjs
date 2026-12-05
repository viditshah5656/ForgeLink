import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

const rendererPath = new URL("./renderer/src/main.js", import.meta.url);

test("renderer uses the main-process dashboard bridge when the preload exposes it", async () => {
  const source = await fs.readFile(rendererPath, "utf8");
  assert.match(source, /typeof bridge\.dashboardRequest==='function'/);
  assert.match(source, /bridge\.dashboardRequest\(\{path:path,method:opt\.method\|\|'GET',headers:headers,body:opt\.body\}\)/);
  assert.match(source, /fetch\(API\+path/);
});

test("Tool Control distinguishes an unavailable catalog from a confirmed zero", async () => {
  const source = await fs.readFile(rendererPath, "utf8");
  assert.match(source, /toolsStatus:'loading'/);
  assert.match(source, /toolsEverLoaded:false/);
  assert.match(source, /function toolCountDisplay\(\)/);
  assert.match(source, /state\.toolsEverLoaded\?String\(state\.tools\.length\)/);
  assert.match(source, /var toolBadge=document\.querySelector\('\.sidebar-nav \[data-nav="tools"\] em'\)/);
  assert.match(source, /toolBadge\.textContent=toolCountDisplay\(\)/);
  assert.match(source, /Tool catalog unavailable\./);
  assert.match(source, /catalog unavailable/);
});

test("renderer does not invent a server version when status has never loaded", async () => {
  const source = await fs.readFile(rendererPath, "utf8");
  assert.match(source, /version unavailable/);
  assert.doesNotMatch(source, /state\.server&&state\.server\.version\|\|'4\.1\.0'/);
});
