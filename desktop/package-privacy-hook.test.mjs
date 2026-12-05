import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { verifyPackagePrivacyHook } = require('./package-privacy.cjs');

test('beforeAsar hook accepts Electron Packager 20 options and blocks private staged state', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forgelink-privacy-hook-'));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'desktop-secrets.json'), '{"secret":"redacted"}');

    await assert.rejects(
      verifyPackagePrivacyHook({ buildPath: root }),
      /ForgeLink privacy guard blocked packaging.*desktop-secrets\.json/,
    );

    fs.rmSync(path.join(root, 'desktop-secrets.json'));
    await assert.doesNotReject(verifyPackagePrivacyHook({ buildPath: root }));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('beforeAsar hook fails closed when Electron Packager omits the build path', async () => {
  await assert.rejects(
    verifyPackagePrivacyHook({}),
    /did not provide a valid beforeAsar buildPath/,
  );
});
