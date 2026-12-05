import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createBuildTarget } = require('./build-targets.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Windows installer bundles the minimal relay runtime rather than publisher deployment tooling', () => {
  const target = createBuildTarget({ platform: 'win32', arch: 'x64', root });
  const runtimeDirectory = path.resolve(root, 'desktop', 'relay-runtime', 'relay');
  const deploymentDirectory = path.resolve(root, 'relay');

  assert.ok(target.extraResource.includes(runtimeDirectory), 'Windows resources must include the staged runtime relay directory');
  assert.ok(target.extraResource.includes(path.resolve(root, 'desktop', 'windows-screenshot.ps1')), 'Windows resources must include the static screenshot helper');
  assert.ok(!target.extraResource.includes(deploymentDirectory), 'Windows resources must not copy the publisher deployment workspace');
  assert.deepEqual(fs.readdirSync(runtimeDirectory).sort(), ['agent.mjs', 'protocol.mjs', 'relay-public-config.json']);
  const config = JSON.parse(fs.readFileSync(path.join(runtimeDirectory, 'relay-public-config.json'), 'utf8'));
  const origin = new URL(config.relayOrigin);
  assert.equal(origin.protocol, 'https:');
  assert.equal(origin.origin, config.relayOrigin);
  assert.doesNotMatch(origin.hostname, /\.trycloudflare\.com$/i);
});
