import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const main = await readFile(new URL('./main.mjs', import.meta.url), 'utf8');
const ui = await readFile(new URL('./renderer/src/main.js', import.meta.url), 'utf8');
const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
test('npm run dev isolates the installed ForgeLink desktop profile and ports', () => {
  assert.match(main, /IS_DEV_STANDALONE/);
  assert.match(main, /ForgeLink Development/);
  assert.match(main, /IS_DEV_STANDALONE \? 25024 : 24024/);
  assert.match(main, /IS_DEV_STANDALONE \? 25025 : 24025/);
  assert.match(main, /IS_DEV_STANDALONE \? 25127 : 24127/);
  assert.match(ui, /import\.meta\.env\.DEV \? 25025 : 24025/);
  assert.match(server, /FORGELINK_BROWSER_AGENT_PORT/);
});
test('dev startup never migrates installed account secrets or kills unrelated port owners', () => {
  assert.match(main, /if \(IS_DEV_STANDALONE\) \{[\s\S]*?browserAgentEnabled: false/);
  assert.match(main, /if \(!rawConfig \|\| config\.connections\.length\)/);
  assert.match(main, /secrets = normalizeSecrets\(null, \[\]\)/);
  assert.match(main, /Never terminate another process simply because it owns an endpoint/);
  assert.match(main, /if \(IS_DEV_STANDALONE\) return startDevLocalRuntime\(\)/);
});
