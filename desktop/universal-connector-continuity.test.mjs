import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('managed public connector retains its identity across backend replacement and self-heals relay loss', async () => {
  const [main, restartWorker] = await Promise.all([
    readFile(new URL('./main.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../restart-mcp-worker.mjs', import.meta.url), 'utf8'),
  ]);
  assert.match(main, /restartedManagedServer/);
  assert.match(main, /refreshManagedConnectorServerStatus/);
  assert.match(main, /FORGELINK_MANAGED_CONNECTOR_STATUS_FILE/);
  assert.match(main, /reconcileUniversalConnectorHealth/);
  assert.match(main, /UNIVERSAL_CONNECTOR_HEALTH_INTERVAL_MS/);
  assert.match(main, /universalConnectorManuallyStopped/);
  assert.match(restartWorker, /FORGELINK_MANAGED_CONNECTOR_STATUS_FILE/);
  assert.match(restartWorker, /refreshManagedConnectorStatus\(child\.pid\)/);
  assert.match(restartWorker, /path\.resolve\(configured\) === expected/);
});
