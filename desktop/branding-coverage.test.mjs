import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pngMagic = Buffer.from('89504e470d0a1a0a', 'hex');

test('branding sync generates favicon and installable icon variants from the canonical logo', () => {
  assert.deepEqual(fs.readFileSync(path.join(root, 'logo.png')).subarray(0, 8), pngMagic);
  for (const directory of [
    path.join(root, 'web', 'assets'),
    path.join(root, 'setup-web', 'assets'),
    path.join(root, 'desktop', 'renderer', 'public', 'assets'),
  ]) {
    for (const filename of ['favicon.png', 'apple-touch-icon.png', 'pwa-192.png', 'pwa-512.png']) {
      assert.deepEqual(fs.readFileSync(path.join(directory, filename)).subarray(0, 8), pngMagic, filename);
    }
    assert.deepEqual(fs.readFileSync(path.join(directory, 'favicon.ico')).subarray(0, 4), Buffer.from([0, 0, 1, 0]));
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.webmanifest'), 'utf8'));
    assert.equal(manifest.name, 'ForgeLink by Vidit Shah');
    assert.equal(manifest.icons.length, 2);
    for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(directory, icon.src)));
  }
});

test('all first-party HTML entrypoints advertise browser and install icons', () => {
  const files = [
    ...['index.html', 'files.html', 'security.html', 'setup.html', 'terminal.html', 'tools.html'].map((name) => path.join(root, 'web', name)),
    path.join(root, 'setup-web', 'index.html'),
    path.join(root, 'desktop', 'renderer', 'index.html'),
  ];
  for (const filename of files) {
    const html = fs.readFileSync(filename, 'utf8');
    assert.match(html, /rel="icon"/, filename);
    assert.match(html, /apple-touch-icon\.png/, filename);
    assert.match(html, /manifest\.webmanifest/, filename);
  }
});

test('MCP uses a compact icon and publishes canonical brand assets', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  for (const route of ['/logo.png', '/favicon.ico', '/favicon.png', '/apple-touch-icon.png', '/pwa-192.png', '/pwa-512.png', '/manifest.webmanifest']) assert.ok(server.includes(route), route);
  assert.match(server, /manifest\.start_url = "\.\/"/);
  assert.match(server, /manifest\.scope = "\.\/"/);
  assert.match(server, /FORGELINK_FULL_LOGO_BYTES/);
  assert.match(server, /FORGELINK_MCP_ICON_PATH/);
  assert.match(server, /FORGELINK_LOGO_BYTES\.length <= 128 \* 1024/);
  assert.match(server, /Array\.isArray\(tool\.icons\)/);
  const icon = fs.readFileSync(path.join(root, 'chatgpt-logo.png'));
  assert.deepEqual(icon.subarray(0, 8), pngMagic);
  assert.ok(icon.length <= 128 * 1024);
});

test('OAuth and public relay pages use the canonical ForgeLink logo', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const relay = fs.readFileSync(path.join(root, 'relay', 'worker.mjs'), 'utf8');
  assert.match(server, /brand-logo-image" src="\/logo\.png"/);
  assert.match(relay, /landingUrl/);
  assert.match(relay, /manifest\.webmanifest/);
  assert.match(relay, /logo\.png/);
});

test('desktop renderer and PDF exports use the canonical logo automatically', () => {
  const renderer = fs.readFileSync(path.join(root, 'desktop', 'renderer', 'src', 'main.js'), 'utf8');
  const pdf = fs.readFileSync(path.join(root, 'desktop', 'artifact-pdf-report.mjs'), 'utf8');
  assert.match(renderer, /src="\.\/logo\.png"/);
  assert.match(renderer, /\.\/assets\/favicon\.png/);
  assert.match(pdf, /FORGELINK_LOGO_DATA_URI/);
  assert.match(pdf, /let coverLogo = FORGELINK_LOGO_DATA_URI/);
});
