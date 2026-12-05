import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = path.join(repositoryRoot, 'relay');
const runtimeRoot = path.join(repositoryRoot, 'desktop', 'relay-runtime', 'relay');
const runtimeFiles = ['agent.mjs', 'protocol.mjs', 'relay-public-config.json'];

const config = JSON.parse(await fs.readFile(path.join(sourceRoot, 'relay-public-config.json'), 'utf8'));
let origin;
try {
  origin = new URL(String(config?.relayOrigin || ''));
} catch {
  throw new Error('Cannot package ForgeLink: relay-public-config.json needs the publisher relay HTTPS origin.');
}
if (config.version !== 1 || origin.protocol !== 'https:' || origin.origin !== config.relayOrigin
  || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
  || /\.trycloudflare\.com$/i.test(origin.hostname)) {
  throw new Error('Cannot package ForgeLink: relay origin must be a stable, publisher-configured HTTPS origin.');
}

await fs.rm(runtimeRoot, { recursive: true, force: true });
await fs.mkdir(runtimeRoot, { recursive: true });
for (const name of runtimeFiles) {
  await fs.copyFile(path.join(sourceRoot, name), path.join(runtimeRoot, name));
}
const staged = (await fs.readdir(runtimeRoot)).sort();
if (JSON.stringify(staged) !== JSON.stringify([...runtimeFiles].sort())) {
  throw new Error('Relay runtime staging produced unexpected files; refusing to package developer tooling.');
}
console.log(JSON.stringify({ ok: true, runtimeRoot, files: staged, relayOrigin: origin.origin }, null, 2));
