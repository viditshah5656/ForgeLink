import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseByteRange, VideoShareManager } from './video-share-manager.mjs';
import { buildVideoShareViewerHtml } from './video-share-viewer.mjs';

test('video shares persist only a hash, authenticate once, and revoke active sessions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'forgelink-video-share-'));
  let now = Date.UTC(2026, 0, 1);
  try {
    const manager = new VideoShareManager({ dataDir: directory, now: () => now });
    const created = await manager.create({ artifactId: 'artifact_a', assetId: 'launch', title: 'Launch video', videoPath: '/tmp/launch.mp4', mimeType: 'video/mp4', ttlMs: 10 * 60_000 });
    assert.match(created.token, /^[A-Za-z0-9_-]{40,}$/);
    assert.equal(manager.get(created.share.id).title, 'Launch video');
    const saved = await readFile(join(directory, 'index.json'), 'utf8');
    assert.doesNotMatch(saved, new RegExp(created.token));
    assert.equal(await manager.createSession(created.share.id, 'wrong-token'), null);
    const session = await manager.createSession(created.share.id, created.token);
    assert.ok(session);
    assert.equal(manager.sessionShare(created.share.id, session.session)?.assetId, 'launch');
    await manager.revoke(created.share.id);
    assert.equal(manager.sessionShare(created.share.id, session.session), null);
    now += 20 * 60_000;
    assert.equal(await manager.createSession(created.share.id, created.token), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('parses safe HTTP byte ranges and viewer consumes fragment-only tokens', () => {
  assert.deepEqual(parseByteRange('bytes=4-9', 20), { start: 4, end: 9 });
  assert.deepEqual(parseByteRange('bytes=17-', 20), { start: 17, end: 19 });
  assert.deepEqual(parseByteRange('bytes=-4', 20), { start: 16, end: 19 });
  assert.equal(parseByteRange('bytes=20-25', 20), null);
  const page = buildVideoShareViewerHtml({ shareId: 'video_abcdefghijklmnop', title: 'Product <video>', nonce: 'nonce_test' });
  assert.match(page, /window\.location\.hash\.slice\(1\)/);
  assert.match(page, /history\.replaceState/);
  assert.match(page, /credentials:'same-origin'/);
  assert.match(page, /Product &lt;video&gt;/);
  assert.match(buildVideoShareViewerHtml({ shareId: 'video_abcdefghijklmnop', title: '</script><img>', nonce: 'nonce_test' }), /\\u003c\/script\\u003e/);
});
