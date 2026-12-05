/**
 * Package the isolated browser-agent edition without overwriting the main
 * development package or any currently running ForgeLink build.
 *
 * Usage: node scripts/package-isolated-browser.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from '@electron-forge/core';
const project=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
process.chdir(project);
const out=path.join(project,'out','isolated-browser-release');
const builds=await api.package({dir:project,arch:'x64',platform:'win32',outDir:out,interactive:false});
for(const build of builds)console.log('Prepared safe, separate build:',build.packagedPath);
