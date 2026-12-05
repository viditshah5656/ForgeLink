import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const rendererPath = new URL('./renderer/src/main.js', import.meta.url);

test('Goal Rooms page uses the dedicated dashboard feed and refreshes on navigation', async () => {
  const source = await fs.readFile(rendererPath, 'utf8');
  assert.match(source, /api\('\/goal-rooms\?limit=50&messageLimit=50'\)/);
  assert.match(source, /if\(state\.page==='goals'\)refreshGoalRoomsPage\(\)/);
  assert.match(source, /state\.page==='goals'&&goalRoomsChanged/);
});

test('Goal Rooms page preserves a last-good snapshot and exposes page-local recovery states', async () => {
  const source = await fs.readFile(rendererPath, 'utf8');
  assert.match(source, /hasDedicatedSnapshot=Array\.isArray\(state\.goalRooms\)/);
  assert.match(source, /Showing the last successful snapshot/);
  assert.match(source, /id="retryGoalRooms"/);
  assert.match(source, /Goal Rooms are temporarily unavailable/);
});

test('Goal Rooms display cross-provider identities and provider-routed work', async () => {
  const source = await fs.readFile(rendererPath, 'utf8');
  assert.match(source, /JOINED AI PROVIDERS/);
  assert.match(source, /p\.provider\|\|'chatgpt'/);
  assert.match(source, /p\.model/);
  assert.match(source, /x\.targetProvider/);
  assert.match(source, /ai_mesh_create/);
  assert.match(source, /ai_mesh_join/);
});
